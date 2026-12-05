import { NextResponse } from "next/server"
import { requireUser } from "@/lib/server-auth"
import * as XLSX from "xlsx"

export async function GET(request: Request) {
  try {
    const auth = await requireUser(request)
    if (auth.response) return auth.response
    // Get query parameters
    const { searchParams } = new URL(request.url)
    const format = searchParams.get("format") || "csv"

    // Create template data
    // Sample rows: right to work is required for every new employee
    const templateData = [
      {
        "Full Name": "Sample Employee One",
        "Employee Code": "EMP001",
        "Job Title": "Carer",
        Branch: "Example Branch",
        "Days Taken": 0,
        "Days Remaining": 28,
        Hours: 37.5,
        "Check Type": "British or Irish citizen",
        "Right to Work Expiry": "",
        Sponsored: "no",
        "20 Hours": "no",
      },
      {
        "Full Name": "Sample Employee Two",
        "Employee Code": "EMP002",
        "Job Title": "Carer",
        Branch: "Example Branch",
        "Days Taken": 0,
        "Days Remaining": 28,
        Hours: 20,
        "Check Type": "Time-limited permission",
        "Right to Work Expiry": "31/03/2028",
        Sponsored: "yes",
        "20 Hours": "yes",
      },
      {
        "Full Name": "Sample Employee Three",
        "Employee Code": "EMP003",
        "Job Title": "Carer",
        Branch: "Example Branch",
        "Days Taken": 0,
        "Days Remaining": 28,
        Hours: 30,
        "Check Type": "Pending application",
        "Right to Work Expiry": "06/05/2027",
        Sponsored: "no",
        "20 Hours": "no",
      },
    ]

    // Create workbook and worksheet
    const workbook = XLSX.utils.book_new()
    const worksheet = XLSX.utils.json_to_sheet(templateData)

    // Add worksheet to workbook
    XLSX.utils.book_append_sheet(workbook, worksheet, "Employees")

    // Generate file content
    let fileContent: Buffer
    let contentType: string
    let fileName: string

    if (format === "csv") {
      // Generate CSV
      const csvContent = XLSX.utils.sheet_to_csv(worksheet)
      fileContent = Buffer.from(csvContent)
      contentType = "text/csv"
      fileName = "employee-import-template.csv"
    } else {
      // Generate Excel
      fileContent = Buffer.from(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }))
      contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      fileName = "employee-import-template.xlsx"
    }

    // Return file
    return new NextResponse(new Uint8Array(fileContent), {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Content-Length": fileContent.length.toString(),
      },
    })
  } catch (error) {
    console.error("Template generation error:", error)
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "An unexpected error occurred",
      },
      { status: 500 },
    )
  }
}
