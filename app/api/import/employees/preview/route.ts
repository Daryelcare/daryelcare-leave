import { NextResponse } from "next/server"
import { v4 as uuidv4 } from "uuid"
import { requirePermission } from "@/lib/server-auth"
import { importBranch } from "@/lib/import-scope"
import { cellText, existingCodes, readEmployeeSheet, rowRightToWork } from "@/lib/employee-import"
import { CHECK_TYPE_LABELS } from "@/lib/document-import"

// POST /api/import/employees/preview (form data: file): what the import would
// do, row by row, including each person's right to work. Changes nothing.
export async function POST(request: Request) {
  try {
    const auth = await requirePermission(request, "employees_import")
    if (auth.response) return auth.response
    const file = (await request.formData()).get("file")
    if (!(file instanceof File)) return NextResponse.json({ error: "No file provided" }, { status: 400 })

    const rows = readEmployeeSheet(await file.arrayBuffer(), file.name)
    const known = await existingCodes(rows.map((r) => cellText(r["Employee Code"])))
    const previewRows = rows
      .slice(0, 500)
      .filter((row) => cellText(row["Full Name"]))
      .map((row) => {
        const code = cellText(row["Employee Code"])
        const isNew = !code || !known.has(code)
        const scoped = importBranch(auth.user, cellText(row["Branch"]))
        const rtw = rowRightToWork(row)
        return {
          name: cellText(row["Full Name"]),
          employeeCode: code || `DCYA-${uuidv4().substring(0, 8).toUpperCase()}`,
          isNew,
          jobTitle: cellText(row["Job Title"]) || "Unspecified",
          // For a manager, a branch that isn't theirs is shown as a problem
          branch: "error" in scoped ? `⚠ ${scoped.error}` : scoped.branch,
          daysTaken: cellText(row["Days Taken"]) !== "" ? Number(row["Days Taken"]) : 0,
          daysRemaining: cellText(row["Days Remaining"]) !== "" ? Number(row["Days Remaining"]) : 28,
          hours: cellText(row["Hours"]) !== "" ? Number(row["Hours"]) : undefined,
          rightToWork:
            "error" in rtw
              ? { ok: false, text: rtw.error }
              : rtw.rtw
                ? {
                    ok: true,
                    text: `${CHECK_TYPE_LABELS[rtw.rtw.basis]}${rtw.rtw.expiry ? ` · ${rtw.rtw.expiry}` : ""}`,
                  }
                : { ok: true, text: isNew ? "Not added (add later in Documents)" : "No change" },
        }
      })

    return NextResponse.json({ data: previewRows, total: rows.length })
  } catch (error) {
    console.error("Employee import preview failed:", error)
    return NextResponse.json({ error: "Couldn't read that file. Check it's the template." }, { status: 500 })
  }
}
