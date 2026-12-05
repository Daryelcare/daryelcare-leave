import { NextResponse } from "next/server"
import { v4 as uuidv4 } from "uuid"
import { requirePermission } from "@/lib/server-auth"
import { importBranch } from "@/lib/import-scope"
import { inBatches } from "@/lib/fetch-all"
import { supabase } from "@/lib/db"
import { RTW_SETUP_MESSAGE, rtwColumnsExist } from "@/lib/document-api"
import { cellText, existingCodes, readEmployeeSheet, rowRightToWork } from "@/lib/employee-import"
import type { NewStarterRtw } from "@/lib/new-starter-rtw"

type ValidRow = {
  row: number
  isNew: boolean
  rtw: NewStarterRtw | null
  employee: {
    name: string
    employee_code: string
    job_title: string
    branch: string
    days_taken: number
    days_remaining: number
    hours: number | null
    status: "active"
  }
}

// POST /api/import/employees (form data: file): adds or updates employees.
// Right to work is optional here; when a row has a Check Type (and Right to
// Work Expiry for time-limited / pending) their documents record is saved too,
// and a new employee whose record can't be saved isn't kept.
export async function POST(request: Request) {
  try {
    // Admins and branch managers; managers only into their own branches
    const auth = await requirePermission(request, "employees_import")
    if (auth.response) return auth.response
    const file = (await request.formData()).get("file")
    if (!(file instanceof File)) return NextResponse.json({ error: "No file provided" }, { status: 400 })

    const rows = readEmployeeSheet(await file.arrayBuffer(), file.name)
    const errors: { row: number; message: string }[] = []
    const valid: ValidRow[] = []

    const { data: branches, error: branchError } = await supabase.from("branches").select("name")
    if (branchError) throw branchError
    const validBranches = (branches ?? []).map((b) => b.name)
    const known = await existingCodes(rows.map((r) => cellText(r["Employee Code"])))
    const rtwReady = await rtwColumnsExist()
    const seen = new Map<string, number>()

    rows.forEach((row, index) => {
      const rowNumber = index + 2 // header row + 1-based
      const name = cellText(row["Full Name"])
      if (!name) return void errors.push({ row: rowNumber, message: "Missing required field: Full Name" })

      const scoped = importBranch(auth.user, cellText(row["Branch"]))
      if ("error" in scoped) return void errors.push({ row: rowNumber, message: scoped.error })
      if (cellText(row["Branch"]) && !validBranches.includes(cellText(row["Branch"]))) {
        return void errors.push({
          row: rowNumber,
          message: `Invalid branch: ${cellText(row["Branch"])}. Must be one of: ${validBranches.join(", ")}`,
        })
      }
      for (const col of ["Days Taken", "Days Remaining", "Hours"] as const) {
        if (cellText(row[col]) !== "" && isNaN(Number(row[col])))
          return void errors.push({ row: rowNumber, message: `${col} must be a number` })
      }

      const code = cellText(row["Employee Code"]) || `DCYA-${uuidv4().substring(0, 8).toUpperCase()}`
      const first = seen.get(code)
      if (first) return void errors.push({ row: rowNumber, message: `Employee code ${code} is also on row ${first}` })
      seen.set(code, rowNumber)
      const isNew = !known.has(code)

      const rtw = rowRightToWork(row)
      if ("error" in rtw) return void errors.push({ row: rowNumber, message: rtw.error })
      if (rtw.rtw && !rtwReady) return void errors.push({ row: rowNumber, message: RTW_SETUP_MESSAGE })

      valid.push({
        row: rowNumber,
        isNew,
        rtw: rtw.rtw,
        employee: {
          name,
          employee_code: code,
          job_title: cellText(row["Job Title"]) || "Unspecified",
          branch: scoped.branch,
          days_taken: cellText(row["Days Taken"]) !== "" ? Number(row["Days Taken"]) : 0,
          days_remaining: cellText(row["Days Remaining"]) !== "" ? Number(row["Days Remaining"]) : 28,
          hours: cellText(row["Hours"]) !== "" ? Number(row["Hours"]) : null,
          status: "active",
        },
      })
    })

    // A manager can't change someone in another branch by reusing their
    // employee code (the import updates rows with a matching code)
    if (auth.user.role !== "admin" && valid.length > 0) {
      const elsewhere = new Map<string, string>()
      await inBatches(
        valid.map((r) => r.employee.employee_code),
        async (batch) => {
          const { data, error } = await supabase
            .from("employees")
            .select("employee_code, branch")
            .in("employee_code", batch)
          if (error) throw error
          for (const e of data ?? []) {
            if (!(auth.user.branches || []).includes(e.branch)) elsewhere.set(e.employee_code, e.branch)
          }
        },
      )
      for (let i = valid.length - 1; i >= 0; i--) {
        if (elsewhere.has(valid[i].employee.employee_code)) {
          errors.push({
            row: valid[i].row,
            message: `Employee code ${valid[i].employee.employee_code} belongs to someone in another branch`,
          })
          valid.splice(i, 1)
        }
      }
    }

    if (valid.length === 0) {
      return NextResponse.json({ error: "No valid rows found in the file", errors }, { status: 400 })
    }

    // Employees first (add or update by code)
    let successCount = 0
    const saved = new Set<string>()
    for (let i = 0; i < valid.length; i += 100) {
      const batch = valid.slice(i, i + 100)
      const { error } = await supabase.from("employees").upsert(
        batch.map((r) => r.employee),
        { onConflict: "employee_code", ignoreDuplicates: false },
      )
      if (error) {
        console.error("Employee import batch failed:", error)
        for (const r of batch) errors.push({ row: r.row, message: "Couldn't be saved" })
      } else {
        for (const r of batch) saved.add(r.employee.employee_code)
      }
    }

    // Then their right to work
    const withRtw = valid.filter((r) => r.rtw && saved.has(r.employee.employee_code))
    const ids = new Map<string, { id: string; name: string; branch: string }>()
    const docs = new Set<string>()
    await inBatches(
      withRtw.map((r) => r.employee.employee_code),
      async (batch) => {
        const { data, error } = await supabase
          .from("employees")
          .select("id, name, branch, employee_code")
          .in("employee_code", batch)
        if (error) throw error
        for (const e of data ?? []) ids.set(e.employee_code, e)
      },
    )
    await inBatches(
      [...ids.values()].map((e) => e.id),
      async (batch) => {
        const { data, error } = await supabase.from("documents").select("employee_id").in("employee_id", batch)
        if (error) throw error
        for (const d of data ?? []) docs.add(d.employee_id)
      },
    )
    let rtwSaved = 0
    for (const r of withRtw) {
      const emp = ids.get(r.employee.employee_code)
      const rtw = r.rtw as NewStarterRtw
      if (!emp) continue
      const result = docs.has(emp.id)
        ? await supabase
            .from("documents")
            .update({
              rtw_basis: rtw.columns.rtw_basis,
              right_to_work_expiry: rtw.columns.right_to_work_expiry,
              right_to_work_days_left: rtw.columns.right_to_work_days_left,
            } as never)
            .eq("employee_id", emp.id)
        : await supabase
            .from("documents")
            .insert({ employee_id: emp.id, employee_name: emp.name, branch: emp.branch, ...rtw.columns } as never)
      if (!result.error) {
        rtwSaved++
        continue
      }
      console.error(`Couldn't save right to work for import row ${r.row}:`, result.error)
      if (r.isNew) {
        // Nobody new without a right to work record
        await supabase.from("employees").delete().eq("id", emp.id)
        successCount--
        errors.push({ row: r.row, message: "Couldn't save their right to work, so they weren't added" })
      } else {
        errors.push({ row: r.row, message: "Updated, but their right to work couldn't be saved" })
      }
    }
    successCount += saved.size

    return NextResponse.json({ success: successCount, rightToWork: rtwSaved, errors, total: rows.length })
  } catch (error) {
    console.error("Employee import failed:", error)
    return NextResponse.json({ error: "Couldn't import that file. Please try again." }, { status: 500 })
  }
}
