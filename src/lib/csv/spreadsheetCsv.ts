export type CsvCell = string | number | boolean | null | undefined;

const leadingControlOrApostrophe = new RegExp(String.raw`^[\s\p{Cf}]*['\t\r\n\0]`, "u");
const formulaStart = new RegExp(String.raw`^[\s\p{Cf}\p{Cc}]*[=+@＝＋－＠-]`, "u");

export function needsSpreadsheetEscape(value: string): boolean {
  // Spreadsheets can ignore leading whitespace or invisible characters.
  // Escape an existing initial apostrophe too, so a catalog export can be read back.
  return leadingControlOrApostrophe.test(value) || formulaStart.test(value);
}

export function encodeCsvCell(value: CsvCell): string {
  if (value == null) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return String(value);

  const escaped = needsSpreadsheetEscape(value);
  const text = escaped ? "'" + value : value;
  return escaped || /[",;\t\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function encodeCsvRow(values: readonly CsvCell[]): string {
  return values.map(encodeCsvCell).join(",");
}
