// The record's file format: CSV with a row of column names first, one line per
// row, LF line endings. A value is quoted only when it holds a comma, a quote
// or a line break.

export interface Table {
  columns: string[];
  rows: string[][];
}

const NEEDS_QUOTES = /[",\r\n]/;

export const formatRow = (values: readonly string[]): string =>
  values.map((value) => (NEEDS_QUOTES.test(value) ? `"${value.replaceAll('"', '""')}"` : value)).join(',');

/** Splits one line into its values. */
export function parseRow(line: string): string[] {
  const values: string[] = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index]!;
    if (quoted) {
      if (char !== '"') value += char;
      else if (line[index + 1] === '"') {
        value += '"';
        index += 1;
      } else quoted = false;
    } else if (char === '"' && value === '') quoted = true;
    else if (char === ',') {
      values.push(value);
      value = '';
    } else value += char;
  }
  values.push(value);
  return values;
}

/** The lines of a file, without the empty ones. A quoted value may not span lines: the app never writes one. */
export const linesOf = (text: string): string[] => text.split(/\r?\n/).filter((line) => line.trim() !== '');

export function parseTable(text: string): Table {
  const [header, ...lines] = linesOf(text);
  return { columns: header === undefined ? [] : parseRow(header), rows: lines.map(parseRow) };
}

/** A row as an object by column name; a column the file lacks reads as an empty value. */
export function rowsByName<K extends string>(text: string, columns: readonly K[]): Record<K, string>[] {
  const table = parseTable(text);
  const at = columns.map((column) => table.columns.indexOf(column));
  return table.rows.map((row) => Object.fromEntries(columns.map((column, index) => [column, (at[index]! >= 0 ? row[at[index]!] : undefined) ?? ''])) as Record<K, string>);
}

export const formatTable = (columns: readonly string[], lines: readonly string[]): string => [formatRow(columns), ...lines].join('\n') + '\n';
