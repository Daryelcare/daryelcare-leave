// Right to work for a new employee: required when someone is added (by hand
// or by the employee import), so nobody starts without a check on file.
// Same rules as the documents import (lib/document-import.ts):
// - British or Irish citizen / Permanent permission: no date, never due again
// - Time-limited permission: the date their permission ends
// - Pending application: the date to check again by (6 months after the check)
// A new starter can't already be out of date, so the date must be in the future.

import { daysLeftFromExpiry } from "./document-status"
import { CHECK_TYPE_LABELS, parseCheckType, parseDateCell } from "./document-import"
import { isOneOff, type RtwBasis } from "./rtw"

export type NewStarterRtw = {
  basis: RtwBasis
  expiry: string | null
  /** documents columns for the new record (without employee_id / name / branch) */
  columns: Record<string, string | number | boolean | null>
}

const yesNo = (v: unknown): boolean | null | "invalid" => {
  if (v === true || v === false) return v
  const s = String(v ?? "")
    .trim()
    .toLowerCase()
  if (!s) return null
  if (["yes", "y", "true", "1"].includes(s)) return true
  if (["no", "n", "false", "0"].includes(s)) return false
  return "invalid"
}

/** Checks a new starter's right to work and builds their documents record, or says what's wrong */
export function newStarterRtw(input: {
  checkType?: unknown
  rtwExpiry?: unknown
  isSponsored?: unknown
  is20Hours?: unknown
}): NewStarterRtw | { error: string } {
  const basis = parseCheckType(input.checkType)
  if (basis === null) return { error: "Choose their right to work check type" }
  if (basis === "invalid")
    return { error: `Right to work check type should be one of: ${Object.values(CHECK_TYPE_LABELS).join(", ")}` }

  let expiry: string | null = null
  if (!isOneOff(basis)) {
    const parsed = parseDateCell(input.rtwExpiry)
    if ("error" in parsed) return { error: "The right to work date isn't a real date (use dd/mm/yyyy)" }
    expiry = parsed.date
    if (!expiry)
      return {
        error:
          basis === "time_limited"
            ? "Enter when their permission to work ends"
            : "Enter the date to check their right to work again (6 months after the check)",
      }
    if ((daysLeftFromExpiry(expiry) ?? 0) <= 0)
      return { error: `Their right to work date (${expiry}) has already passed. Check it before adding them.` }
  }

  const sponsored = yesNo(input.isSponsored)
  const twenty = yesNo(input.is20Hours)
  if (sponsored === "invalid" || twenty === "invalid") return { error: "Sponsored and 20 hours should be yes or no" }

  return {
    basis,
    expiry,
    columns: {
      rtw_basis: basis,
      right_to_work_expiry: expiry,
      right_to_work_days_left: expiry ? daysLeftFromExpiry(expiry) : null,
      status: basis === "british_irish" ? "BRITISH" : "NON-EU",
      country: basis === "british_irish" ? "United Kingdom" : "",
      is_sponsored: sponsored ?? false,
      is_20_hours: twenty ?? false,
    },
  }
}
