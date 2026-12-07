// Reads a set file (PGN, one record per position) into its records and writes
// records back. A record's text is kept as it was found, so that a command
// which changes one record leaves every other byte of the file alone.

export interface Tag {
  name: string;
  value: string;
}

export interface FoundTag extends Tag {
  /** Line in the file, counted from 1. */
  line: number;
}

/** A record's text: `body` is the tags and move text, `trailing` the blank space after it. */
export interface Chunk {
  body: string;
  trailing: string;
}

export interface SetRecord extends Chunk {
  /** Place in the file, counted from 1. */
  number: number;
  /** Line of the record's first line, counted from 1. */
  line: number;
  tags: FoundTag[];
  /** The move text as written, or '' when the record has none. */
  movetext: string;
  /** Lines among the tags that could not be read. */
  problems: { line: number; message: string }[];
}

export type Eol = '\n' | '\r\n';

export interface SetFile {
  /** Anything in front of the first record: blank lines at most. */
  prelude: string;
  records: SetRecord[];
  eol: Eol;
}

const TAG_LINE = /^\[\s*([A-Za-z0-9_]+)\s*"((?:[^"\\]|\\.)*)"\s*\]$/;

export function parseSetFile(input: string): SetFile {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const eol: Eol = text.includes('\r\n') ? '\r\n' : '\n';
  const records: SetRecord[] = [];

  interface Open {
    start: number;
    line: number;
    bodyEnd: number;
    tags: FoundTag[];
    problems: { line: number; message: string }[];
    movetextStart: number;
    movetextEnd: number;
    blankAfterTags: boolean;
    inComment: boolean;
  }
  let open: Open | undefined;
  let firstStart = -1;

  const close = (nextStart: number) => {
    if (!open) return;
    records.push({
      number: records.length + 1,
      line: open.line,
      tags: open.tags,
      movetext: open.movetextStart < 0 ? '' : text.slice(open.movetextStart, open.movetextEnd).replace(/\r\n/g, '\n'),
      problems: open.problems,
      body: text.slice(open.start, open.bodyEnd),
      trailing: text.slice(open.bodyEnd, nextStart),
    });
    open = undefined;
  };
  const begin = (start: number, line: number): Open => {
    close(start);
    if (firstStart < 0) firstStart = start;
    open = {
      start,
      line,
      bodyEnd: start,
      tags: [],
      problems: [],
      movetextStart: -1,
      movetextEnd: -1,
      blankAfterTags: false,
      inComment: false,
    };
    return open;
  };

  let offset = 0;
  let lineNumber = 0;
  while (offset < text.length) {
    lineNumber += 1;
    const newline = text.indexOf('\n', offset);
    const next = newline < 0 ? text.length : newline + 1;
    let end = newline < 0 ? text.length : newline;
    if (end > offset && text[end - 1] === '\r') end -= 1;
    const line = text.slice(offset, end);
    const trimmed = line.trim();
    const start = offset;
    offset = next;

    if (open?.inComment) {
      open.inComment = commentStaysOpen(line, true);
      open.movetextEnd = open.bodyEnd = end;
      continue;
    }
    if (trimmed === '') {
      if (open && open.movetextStart < 0) open.blankAfterTags = true;
      continue;
    }
    if (line.startsWith('%')) {
      // An escape line: PGN readers skip it, and so does this one.
      if (open) open.bodyEnd = end;
      continue;
    }
    if (trimmed.startsWith('[')) {
      let record = open;
      if (!record || record.movetextStart >= 0 || record.blankAfterTags) record = begin(start, lineNumber);
      const match = TAG_LINE.exec(trimmed);
      if (match) {
        record.tags.push({ name: match[1]!, value: match[2]!.replace(/\\(.)/g, '$1'), line: lineNumber });
      } else {
        record.problems.push({ line: lineNumber, message: `this line is not a tag: ${trimmed}` });
      }
      record.bodyEnd = end;
      continue;
    }
    const record = open ?? begin(start, lineNumber);
    if (record.movetextStart < 0) record.movetextStart = start;
    record.movetextEnd = record.bodyEnd = end;
    record.inComment = commentStaysOpen(line, false);
  }
  close(text.length);

  return { prelude: firstStart < 0 ? text : text.slice(0, firstStart), records, eol };
}

/** Whether a brace comment is still open at the end of this line of move text. */
function commentStaysOpen(line: string, openAtStart: boolean): boolean {
  let inComment = openAtStart;
  for (const char of line) {
    if (inComment) {
      if (char === '}') inComment = false;
    } else if (char === '{') {
      inComment = true;
    } else if (char === ';') {
      break; // the rest of the line is a comment
    }
  }
  return inComment;
}

export const renderTag = (tag: Tag): string =>
  `[${tag.name} "${tag.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;

/** The text of one record: its tags, a blank line, its move text. */
export function renderBody(tags: readonly Tag[], movetext: string, eol: Eol): string {
  const lines = tags.map(renderTag);
  if (movetext !== '') {
    if (lines.length > 0) lines.push('');
    lines.push(...movetext.split('\n'));
  }
  return lines.join(eol);
}

export const renderChunks = (prelude: string, chunks: readonly Chunk[]): string =>
  prelude + chunks.map((chunk) => chunk.body + chunk.trailing).join('');

/**
 * Puts new records into a list of records, in front of the one at `index`
 * (counted from 0), or at the end when `index` is the list's length.
 */
export function insertBodies(chunks: Chunk[], index: number, bodies: readonly string[], eol: Eol): void {
  if (bodies.length === 0) return;
  const fresh: Chunk[] = bodies.map((body) => ({ body, trailing: eol + eol }));
  if (index >= chunks.length) {
    const last = chunks.at(-1);
    if (last && (last.trailing.match(/\n/g)?.length ?? 0) < 2) last.trailing = eol + eol;
    fresh.at(-1)!.trailing = eol;
  }
  chunks.splice(index, 0, ...fresh);
}

/** Takes the record at `index` (counted from 0) out of a list of records. */
export function removeChunk(chunks: Chunk[], index: number, eol: Eol): void {
  chunks.splice(index, 1);
  const last = chunks.at(-1);
  if (last && index === chunks.length) last.trailing = eol;
}
