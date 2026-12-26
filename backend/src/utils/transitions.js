/**
 * Registration lifecycle transition table matching Hackwarts_Business_Rule_Decisions.md Section 1.
 */
export const TERMINAL_STATUSES = new Set(["rejected", "cancelled", "withdrawn", "checked_in"]);

const NORMAL_TRANSITIONS = Object.freeze({
  submitted: new Set(["shortlisted", "rejected", "cancelled", "withdrawn"]),
  shortlisted: new Set(["approved", "rejected", "cancelled", "withdrawn"]),
  approved: new Set(["checked_in", "cancelled", "withdrawn"]),
  rejected: new Set([]),
  cancelled: new Set([]),
  withdrawn: new Set([]),
  checked_in: new Set([])
});

export const CONFIRMATION_REQUIRED_STATUSES = new Set(["approved", "rejected", "cancelled"]);

export function validateStatusTransition({
  fromStatus,
  toStatus,
  role,
  confirmed = false,
  exceptionalOverride = false,
  reason = ""
}) {
  if (fromStatus === toStatus) {
    return { ok: false, code: "SAME_STATUS", message: `Team is already in status '${toStatus}'` };
  }

  if (CONFIRMATION_REQUIRED_STATUSES.has(toStatus) && confirmed !== true) {
    return {
      ok: false,
      code: "CONFIRMATION_REQUIRED",
      message: `Explicit confirmation (confirmed: true) is required before marking a team as '${toStatus}'`
    };
  }

  const allowed = NORMAL_TRANSITIONS[fromStatus];
  if (allowed && allowed.has(toStatus)) {
    return { ok: true, isExceptional: false };
  }

  if (TERMINAL_STATUSES.has(fromStatus) || (allowed && !allowed.has(toStatus))) {
    return {
      ok: false,
      code: "INVALID_STATUS_TRANSITION",
      message: `Cannot transition team from '${fromStatus}' to '${toStatus}'`
    };
  }

  return { ok: false, code: "INVALID_STATUS_TRANSITION", message: "Unsupported status transition" };
}
