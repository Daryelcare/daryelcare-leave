// Reading the employee import file, shared by the preview and the import.
// Right to work is optional here (the product owner's choice): when Check Type
// is filled in, it's checked (lib/new-starter-rtw.ts) and saved with them.

import * as XLSX from "xlsx"
import { supabase } from "./db"
import { inBatches } from "./fetch-all"
import { newStarterRtw, type NewStarterRtw } from "./new-starter-rtw"

export const EMPLOYEE_COLUMNS = [
  "Full Name",
  "Employee Code",
  "Job Title",
  "Branch",
  "Days Taken",
  "Days Remaining",
  "Hours",
  "Check Type",
  "Right to Work Expiry",
  "Sponsored",
  "20 Hours",
] as const
export type EmployeeColumn = (typeof EMPLOYEE_COLUMNS)[number]
export type EmployeeRow = Record<EmployeeColumn, unknown>

const norm = (s: unknown) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[_\s]+/g, " ")
    .trim()
const ALIASES: Record<string, EmployeeColumn> = {
  ...Object.fromEntries(EMPLOYEE_COLUMNS.map((c) => [norm(c), c])),
  name: "Full Name",
  "employee name": "Full Name",
  code: "Employee Code",
  "rtw type": "Check Type",
  "right to work type": "Check Type",
  "rtw expiry": "Right to Work Expiry",
  "is sponsored": "Sponsored",
  "is 20 hrs": "20 Hours",
  "20 hrs": "20 Hours",
}

export const cellText = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim())

/**
 * The rows of the first sheet, keyed by our column names (any case). Dates
 * stay as Excel serial numbers or text, never guessed in US order.
 */
export function readEmployeeSheet(buffer: ArrayBuffer, fileName: string): EmployeeRow[] {
  const isCsv = fileName.toLowerCase().endsWith(".csv")
  const book = isCsv
    ? XLSX.read(new TextDecoder().decode(buffer).replace(/^﻿/, ""), { type: "string", raw: true })
    : XLSX.read(buffer, { type: "array" })
  const sheet = book.Sheets[book.SheetNames[0]]
  if (!sheet) return []
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "" })
  const header = (grid[0] ?? []).map((h) => ALIASES[norm(h)] ?? null)
  return grid
    .slice(1)
    .filter((line) => Array.isArray(line) && line.some((v) => cellText(v) !== ""))
    .map((line) => {
      const row = Object.fromEntries(EMPLOYEE_COLUMNS.map((c) => [c, ""])) as EmployeeRow
      header.forEach((col, i) => {
        if (col) row[col] = (line as unknown[])[i] ?? ""
      })
      return row
    })
}

/** Which of these employee codes are already in the app */
export async function existingCodes(codes: string[]): Promise<Set<string>> {
  const found = new Set<string>()
  const list = [...new Set(codes.filter(Boolean))]
  await inBatches(list, async (batch) => {
    const { data, error } = await supabase.from("employees").select("employee_code").in("employee_code", batch)
    if (error) throw error
    for (const e of data ?? []) if (e.employee_code) found.add(String(e.employee_code))
  })
  return found
}

/** The right to work on one row: optional; when filled in it must be valid */
export function rowRightToWork(row: EmployeeRow): { rtw: NewStarterRtw | null } | { error: string } {
  const filled = cellText(row["Check Type"]) !== "" || cellText(row["Right to Work Expiry"]) !== ""
  if (!filled) return { rtw: null }
  const rtw = newStarterRtw({
    checkType: row["Check Type"],
    rtwExpiry: row["Right to Work Expiry"],
    isSponsored: row["Sponsored"],
    is20Hours: row["20 Hours"],
  })
  return "error" in rtw ? { error: rtw.error } : { rtw }
}
