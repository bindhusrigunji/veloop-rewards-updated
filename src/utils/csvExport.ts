const FORMULA_TRIGGER_REGEX = /^[\t\r ]*[=+\-@]/;

/**
 * Neutralize CSV/spreadsheet formula injection payloads (OWASP CSV Injection)
 * while preserving numeric values (including legitimate negative metrics such as net flow).
 */
export function sanitizeCsvValue(val: string | number | null | undefined): string {
  if (val === null || val === undefined) {
    return '';
  }
  if (typeof val === 'number') {
    return Number.isFinite(val) ? String(val) : '';
  }

  const str = String(val);
  if (str.length === 0) return '';

  if (
    FORMULA_TRIGGER_REGEX.test(str) ||
    str.startsWith('\t') ||
    str.startsWith('\r')
  ) {
    return `'${str}`;
  }

  return str;
}

export function escapeCsvCell(val: string | number | null | undefined): string {
  const safe = sanitizeCsvValue(val);
  if (
    safe.includes(',') ||
    safe.includes('"') ||
    safe.includes('\n') ||
    safe.includes('\r')
  ) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsvContent(
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): string {
  return [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(','))
  ].join('\n');
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): void {
  const csvContent = buildCsvContent(headers, rows);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
