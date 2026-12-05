// Server only: runs from the export API routes with the server's own database
// access (the public browser key can't read the locked tables)
import { supabase } from "@/lib/db"
import { fetchAllRows } from "@/lib/fetch-all"
import type { EmployeeRow, LeaveRequestRow } from "@/lib/database.types"
import { parseDateToUtc } from "@/lib/dates"
import type { LeaveRequest, Employee } from "@/lib/types"
import {
  convertToCSV,
  convertToExcel,
  formatEmployeesForExport,
  formatLeaveRequestsForExport,
} from "@/lib/export-utils"

// Export employees function
export async function exportEmployees(formData: FormData) {
  try {
    const format = formData.get("format") as string
    const branch = formData.get("branch") as string
    const search = formData.get("search") as string

    // Get sorting parameters
    const sortColumn = formData.get("sortColumn") as string
    const sortOrder = formData.get("sortOrder") as string

    // Map frontend column names to database column names
    const columnMapping: Record<string, string> = {
      name: "name",
      employeeCode: "employee_code",
      jobTitle: "job_title",
      branch: "branch",
      daysTaken: "days_taken",
      daysRemaining: "days_remaining",
      hours: "hours",
    }

    // Set by the API route from the signed-in user: managers only get their branches
    const limit = formData.get("allowedBranches")
    const allowed: string[] | null = typeof limit === "string" ? JSON.parse(limit) : null
    const term = (search || "").replace(/[,()%*\\]/g, " ").trim()

    // Every matching row, a page at a time (the database returns at most 1000 per request)
    const data = await fetchAllRows<EmployeeRow>((from, to) => {
      let query = supabase.from("employees").select("*")
      if (branch && branch !== "all") query = query.eq("branch", branch)
      if (allowed) query = query.in("branch", allowed.length ? allowed : ["\u0000"])
      if (term) query = query.or(`name.ilike.%${term}%,employee_code.ilike.%${term}%`)
      const dbColumn = (sortColumn && columnMapping[sortColumn]) || "name"
      const ascending = (sortOrder || "asc").toLowerCase() !== "desc"
      return query.order(dbColumn, { ascending }).order("id").range(from, to)
    })

    // Transform the data to match our frontend types
    const employees: Employee[] = data
      ? data.map((emp) => ({
          id: emp.id,
          name: emp.name,
          employeeCode: emp.employee_code,
          jobTitle: emp.job_title,
          branch: emp.branch,
          daysTaken: emp.days_taken,
          daysRemaining: emp.days_remaining,
          hours: emp.hours,
          email: emp.email || undefined,
          phone: emp.phone || undefined,
          status: emp.status,
        }))
      : []

    // Format the data for export
    const formattedData = formatEmployeesForExport(employees)

    // Generate the file content based on the format
    let fileContent = ""
    let fileName = ""
    let contentType = ""

    const currentDate = new Date().toISOString().split("T")[0]

    if (format === "csv") {
      fileContent = convertToCSV(formattedData)
      fileName = `employees-${currentDate}.csv`
      contentType = "text/csv"
    } else if (format === "excel") {
      fileContent = convertToExcel(formattedData)
      fileName = `employees-${currentDate}.xls`
      contentType = "application/vnd.ms-excel"
    } else {
      throw new Error("Unsupported export format")
    }

    return {
      success: true,
      fileContent,
      fileName,
      contentType,
    }
  } catch (error) {
    console.error("Error exporting employees:", error)
    return {
      success: false,
      message: error instanceof Error ? error.message : "Failed to export employees",
    }
  }
}

// Update the exportLeaveRequests function to handle sorting parameters
export async function exportLeaveRequests(formData: FormData) {
  try {
    const format = formData.get("format") as string
    const branch = formData.get("branch") as string
    const type = formData.get("type") as string
    const employee = formData.get("employee") as string
    const employeeId = formData.get("employeeId") as string
    const startDate = formData.get("startDate") as string
    const endDate = formData.get("endDate") as string
    const dateFilterMode = (formData.get("dateFilterMode") as string) || "overlap"

    // Get sorting parameters
    const sortColumn = formData.get("sortColumn") as string
    const sortDirection = formData.get("sortDirection") as string

    // Map frontend column names to database column names
    const columnMapping: Record<string, string> = {
      employee: "employee_name",
      branch: "branch",
      type: "type",
      startDate: "start_date",
      endDate: "end_date",
      duration: "duration",
      remaining: "remaining",
      status: "status",
      submittedDate: "submitted_date",
    }

    // Set by the API route from the signed-in user: managers only get their branches
    const limit = formData.get("allowedBranches")
    const allowed: string[] | null = typeof limit === "string" ? JSON.parse(limit) : null

    // Every matching row, a page at a time (the database returns at most 1000 per request)
    const allRows = await fetchAllRows<LeaveRequestRow>((from, to) => {
      let query = supabase.from("leave_requests").select("*")
      if (branch && branch !== "all") query = query.eq("branch", branch)
      if (allowed) query = query.in("branch", allowed.length ? allowed : ["\u0000"])
      if (type && type !== "all") query = query.eq("type", type)
      if (employee) query = query.ilike("employee_name", `%${employee}%`)
      if (employeeId) query = query.eq("employee_id", employeeId)
      const sorted =
        sortColumn && sortDirection && columnMapping[sortColumn]
          ? query.order(columnMapping[sortColumn], { ascending: sortDirection === "asc" })
          : query.order("submitted_date", { ascending: false }) // newest first
      return sorted.order("id").range(from, to)
    })

    // Date range: dates are stored as DD/MM/YYYY text, which doesn't sort by
    // date, so compare real dates here rather than in the query
    const rangeStart = startDate ? parseDateToUtc(startDate) : null
    const rangeEnd = endDate ? parseDateToUtc(endDate) : null
    const data =
      rangeStart !== null && rangeEnd !== null
        ? (allRows || []).filter((row) => {
            const s = parseDateToUtc(row.start_date)
            const e = parseDateToUtc(row.end_date)
            if (s === null || e === null) return false
            return dateFilterMode === "overlap"
              ? e >= rangeStart && s <= rangeEnd // overlaps the range
              : s >= rangeStart && e <= rangeEnd // wholly inside the range
          })
        : allRows

    // Get employee codes and hours for each leave request
    const employeeCodeMap = new Map()
    const employeeHoursMap = new Map()

    // Only attempt to fetch employee codes if there are leave requests
    if (data && data.length > 0) {
      try {
        // Fetch all employees and create a mapping
        const employees = await fetchAllRows<Pick<EmployeeRow, "id" | "employee_code" | "hours">>((from, to) =>
          supabase.from("employees").select("id, employee_code, hours").order("id").range(from, to),
        )

        if (employees) {
          // Create maps of employee IDs to employee codes and hours
          employees.forEach((emp) => {
            employeeCodeMap.set(emp.id, emp.employee_code)
            employeeHoursMap.set(emp.id, emp.hours)
          })
        }
      } catch (employeesError) {
        console.error("Error fetching employee data:", employeesError)
      }
    }

    // Transform the data to match our frontend types
    const leaveRequests: LeaveRequest[] = data
      ? data.map((req) => ({
          id: req.id,
          employeeId: req.employee_id,
          employeeCode: employeeCodeMap.get(req.employee_id) || req.employee_id,
          employee: req.employee_name,
          branch: req.branch,
          type: req.type,
          startDate: req.start_date,
          endDate: req.end_date,
          duration: req.duration,
          remaining: req.remaining,
          status: req.status,
          reason: req.reason || undefined,
          submittedDate: req.submitted_date,
          addedBy: req.added_by || "",
        }))
      : []

    // Format the data for export
    const formattedData = formatLeaveRequestsForExport(leaveRequests)

    // Generate the file content based on the format
    let fileContent = ""
    let fileName = ""
    let contentType = ""

    const currentDate = new Date().toISOString().split("T")[0]

    if (format === "csv") {
      fileContent = convertToCSV(formattedData)
      fileName = `leave-requests-${currentDate}.csv`
      contentType = "text/csv"
    } else if (format === "excel") {
      fileContent = convertToExcel(formattedData)
      fileName = `leave-requests-${currentDate}.xls`
      contentType = "application/vnd.ms-excel"
    } else {
      throw new Error("Unsupported export format")
    }

    return {
      success: true,
      fileContent,
      fileName,
      contentType,
    }
  } catch (error) {
    console.error("Error exporting leave requests:", error)
    return {
      success: false,
      message: error instanceof Error ? error.message : "Failed to export leave requests",
    }
  }
}
