// Changing the game ratings file. The app adds, changes and removes entries
// and leaves the rest of the file as it is: other columns, the order of the
// lines, and lines it cannot read. The file may still be edited by hand.

import { formatRow, formatTable, linesOf, parseRow } from '../record/csv.ts';

/** An entry as the app writes it: the day and the rating from your games. */
export interface RatingEntry {
  date: string;
  rating: number;
}

const COLUMNS = ['date', 'rating'];

/** The file's column names and rows. A file without column names gets them, and its lines become rows. */
function open(text: string | undefined): { columns: string[]; rows: string[][]; dateAt: number; ratingAt: number } {
  const lines = text === undefined ? [] : linesOf(text);
  const first = lines[0] === undefined ? [] : parseRow(lines[0]).map((name) => name.trim());
  const named = first.includes('date') && first.includes('rating');
  const columns = named ? first : COLUMNS;
  const rows = (named ? lines.slice(1) : lines).map(parseRow);
  return { columns, rows, dateAt: columns.indexOf('date'), ratingAt: columns.indexOf('rating') };
}

const write = (columns: string[], rows: string[][]): string => formatTable(columns, rows.map(formatRow));

/** The first row that holds an entry, or -1. */
function find(table: ReturnType<typeof open>, entry: RatingEntry): number {
  return table.rows.findIndex((row) => (row[table.dateAt] ?? '').trim() === entry.date && Number((row[table.ratingAt] ?? '').trim()) === entry.rating);
}

/** What is wrong with a date and a rating as typed, if anything. */
export function ratingProblem(date: string, rating: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return 'Choose a date.';
  const value = Number(rating.trim());
  if (rating.trim() === '' || !Number.isInteger(value) || value <= 0) return 'The rating is a whole number above zero.';
  return undefined;
}

/** The file with an entry added at the end. */
export function addRating(text: string | undefined, entry: RatingEntry): string {
  const table = open(text);
  table.rows.push(table.columns.map((column) => (column === 'date' ? entry.date : column === 'rating' ? String(entry.rating) : '')));
  return write(table.columns, table.rows);
}

/** The file with one entry's date and rating changed; what else its line holds stays. An entry that is not there is added. */
export function changeRating(text: string | undefined, was: RatingEntry, entry: RatingEntry): string {
  const table = open(text);
  const at = find(table, was);
  if (at < 0) return addRating(text, entry);
  const row = table.columns.map((_, index) => table.rows[at]![index] ?? '');
  row[table.dateAt] = entry.date;
  row[table.ratingAt] = String(entry.rating);
  table.rows[at] = row;
  return write(table.columns, table.rows);
}

/** The file without an entry. */
export function removeRating(text: string | undefined, was: RatingEntry): string {
  const table = open(text);
  const at = find(table, was);
  if (at >= 0) table.rows.splice(at, 1);
  return write(table.columns, table.rows);
}

/**
 * Combines this device's change with one made elsewhere meanwhile, line by
 * line: `base` is the file before this device's change, `theirs` the file as
 * it now is in the store, `mine` this device's file. The lines this device
 * removed are taken out of theirs and the ones it alone added are put at the end.
 */
export function mergeRatings(base: string, theirs: string, mine: string): string {
  const [was, their, my] = [base, theirs, mine].map((text) => linesOf(text));
  const header = their![0] ?? my![0];
  if (header === undefined) return mine;
  const without = (lines: string[], taken: string[]): string[] => {
    const left = [...lines];
    for (const line of taken) {
      const at = left.indexOf(line);
      if (at >= 0) left.splice(at, 1);
    }
    return left;
  };
  const [wasRows, theirRows, myRows] = [was!.slice(1), their!.slice(1), my!.slice(1)];
  const removed = without(wasRows, myRows);
  // An entry that was added in both places is there once.
  const added = without(without(myRows, wasRows), without(theirRows, wasRows));
  return [header, ...without(theirRows, removed), ...added].join('\n') + '\n';
}
