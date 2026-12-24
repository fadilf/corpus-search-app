/** Parses comma-separated values: quoted cells may hold commas, line breaks and doubled quotes. Blank lines are left out. */
export function parseCsv(text: string): { line: number; cells: string[] }[] {
  const rows: { line: number; cells: string[] }[] = [];
  const cell = /(?:"((?:[^"]|"")*)"([^,\r\n]*)|([^",\r\n][^,\r\n]*)?)(,|\r\n|\n|\r|$)/y;
  let line = 1, start = 1, cells: string[] = [];
  while (cell.lastIndex < text.length || cells.length) {
    const m = cell.exec(text);
    if (!m) throw new Error(`CSV line ${line}: a quoted cell is never closed`);
    cells.push(m[1] !== undefined ? m[1].replaceAll('""', '"') + m[2] : m[3] ?? "");
    line += (m[0].match(/\r\n|\n|\r/g) ?? []).length;
    if (m[4] === ",") continue;
    if (cells.length > 1 || cells[0]) rows.push({ line: start, cells });
    cells = [];
    start = line;
  }
  return rows;
}
