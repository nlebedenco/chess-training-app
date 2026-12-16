/** One thing `training check` has to say about a file of the data store. */
export interface Finding {
  /** An error fails the check; a note is only worth knowing. */
  level: 'error' | 'note';
  /** Path in the data store, with forward slashes. */
  path: string;
  /** Set files: the record's place in its file, counted from 1. */
  record?: number;
  /** Set files: the record's SourceRef, to recognize it by. */
  ref?: string;
  line?: number;
  message: string;
}

/** One line per finding, as the `training` command and, for errors, the Sets screen show it. */
export function formatFinding(finding: Finding): string {
  let place = finding.path;
  if (finding.record !== undefined) place += ` no. ${finding.record}`;
  if (finding.ref !== undefined) place += ` [${finding.ref}]`;
  if (finding.line !== undefined) place += ` (line ${finding.line})`;
  return `${place}: ${finding.level}: ${finding.message}`;
}
