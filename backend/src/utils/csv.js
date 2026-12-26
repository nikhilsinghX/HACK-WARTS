const FORMULA_TRIGGER = /^[\s\u0000-\u001f]*[=+\-@\t\r]/;

/**
 * Escapes a value cleanly for RFC-4180 CSV while neutralizing Excel/Sheets formula injection.
 */
export function escapeCsvCell(raw) {
  if (raw === null || raw === undefined) return "";
  let str = String(raw);
  if (FORMULA_TRIGGER.test(str)) {
    str = "'" + str;
  }
  if (/[",\r\n]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

export function buildCsvDocument(headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
