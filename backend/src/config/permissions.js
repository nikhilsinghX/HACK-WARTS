/**
 * Single authoritative administrative role permission matrix (`super_admin` only).
 */
export const ORGANIZER_ROLES = Object.freeze(["super_admin"]);

export const PERMISSIONS = Object.freeze({
  VIEW_DASHBOARD: "view_dashboard",
  VIEW_REGISTRATIONS: "view_registrations",
  RECORD_REMARKS: "record_remarks",
  SHORTLIST_TEAMS: "shortlist_teams",
  DECIDE_TEAMS: "decide_teams",
  MANAGE_PARTICIPANTS: "manage_participants",
  EXPORT_DATA: "export_data",
  MANAGE_EMAILS: "manage_emails",
  MANAGE_CONTACT: "manage_contact",
  MANAGE_SETTINGS: "manage_settings",
  MANAGE_ORGANIZERS: "manage_organizers",
  VIEW_AUDIT_LOGS: "view_audit_logs"
});

const ROLE_PERMISSION_MATRIX = Object.freeze({
  super_admin: new Set(Object.values(PERMISSIONS))
});

export function hasPermission(role, permission) {
  const perms = ROLE_PERMISSION_MATRIX[role];
  return Boolean(perms && perms.has(permission));
}

export function getPermissionsForRole(role) {
  const perms = ROLE_PERMISSION_MATRIX[role];
  return perms ? [...perms] : [];
}
