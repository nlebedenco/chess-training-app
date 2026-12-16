// Rebuild: the whole record replayed from its first line, giving the state and
// the history that the checkpoint should hold.

import type { Config } from '../config/schema.ts';
import { rowsByName } from '../record/csv.ts';
import { ATTEMPT_COLUMNS, SESSION_COLUMNS, VISION_COLUMNS, recordFile } from '../record/files.ts';
import type { AttemptLine, SessionLine, VisionLine } from '../record/files.ts';
import { historyLine } from '../session/history.ts';
import { HISTORY_PATH, SCHEDULE_FOLDER, STATUS_PATH, historyText, itemsBySet, readStatus, schedulePath, scheduleText, statusText } from './checkpoint.ts';
import type { HistoryLine } from './checkpoint.ts';
import { replay } from './apply.ts';
import { rulesOf } from './state.ts';
import type { TrainingState } from './state.ts';

export interface RecordLines {
  attempts: AttemptLine[];
  vision: VisionLine[];
  sessions: SessionLine[];
}

const inOrder = <T,>(lines: T[], key: (line: T) => string): T[] => [...lines].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));

/** The state and the session history that follow from the whole record. `removed` holds the Ids of positions deleted from the sets. */
export function rebuild(lines: RecordLines, config: Config, removed: ReadonlySet<string> = new Set()): { state: TrainingState; history: HistoryLine[] } {
  const attempts = inOrder(lines.attempts, (line) => line.time);
  const vision = inOrder(lines.vision, (line) => line.time);
  const sessions = inOrder(lines.sessions, (line) => line.started);

  const attemptsOf = new Map<string, AttemptLine[]>();
  for (const line of attempts) attemptsOf.set(line.day, [...(attemptsOf.get(line.day) ?? []), line]);
  const sessionsOf = new Map<string, SessionLine[]>();
  for (const line of sessions) sessionsOf.set(line.day, [...(sessionsOf.get(line.day) ?? []), line]);

  const history: HistoryLine[] = [];
  const state = replay({ attempts, vision, sessions }, rulesOf(config, removed), (day, now) => {
    const line = historyLine(day, sessionsOf.get(day) ?? [], attemptsOf.get(day) ?? [], now, config.routine);
    if (line) history.push(line);
  });
  return { state, history };
}

/** The lines of a record's files, each path under log/ with its text. */
export function recordLines(files: Iterable<readonly [string, string]>): RecordLines {
  const lines: RecordLines = { attempts: [], vision: [], sessions: [] };
  for (const [path, text] of files) {
    const kind = recordFile(path)?.kind;
    if (kind === 'attempts') lines.attempts.push(...rowsByName(text, ATTEMPT_COLUMNS));
    else if (kind === 'vision') lines.vision.push(...rowsByName(text, VISION_COLUMNS));
    else if (kind === 'sessions') lines.sessions.push(...rowsByName(text, SESSION_COLUMNS));
  }
  return lines;
}

/** Every file of the checkpoint that the whole record gives, by its path. */
export function checkpointFiles(lines: RecordLines, config: Config, written: string, removed: ReadonlySet<string> = new Set()): Map<string, string> {
  const { state, history } = rebuild(lines, config, removed);
  const files = new Map<string, string>();
  for (const [set, items] of itemsBySet(state)) files.set(schedulePath(set), scheduleText(items));
  files.set(HISTORY_PATH, historyText(history));
  files.set(STATUS_PATH, statusText(state, { written, sessions: history.filter((line) => line.counted === '1').length }));
  return files;
}

/** What of a status says where training stands, without when and how far it was written. */
const standing = (state: TrainingState): string => statusText({ ...state, through: new Map(), day: '', dayEnds: [] }, { written: '', sessions: 0 });

const EMPTY_SCHEDULE = scheduleText([]);

/**
 * The checkpoint files that do not hold what the record gives. The record is
 * replayed as far as the checkpoint says it was applied, so lines written
 * after the checkpoint make no difference. Nothing when there is no checkpoint.
 */
export function checkpointDrift(lines: RecordLines, config: Config, stored: ReadonlyMap<string, string>, removed: ReadonlySet<string> = new Set()): string[] {
  const status = stored.get(STATUS_PATH);
  const known = status === undefined ? undefined : readStatus(status);
  if (!known) return status === undefined ? [] : [STATUS_PATH];
  const through = known.state.through;
  const covered = <T extends { time: string; device: string }>(all: T[]): T[] => all.filter((line) => line.time <= (through.get(line.device) ?? ''));
  // A sitting belongs to the checkpoint if it had begun when the checkpoint was written.
  const { written } = known.status;
  const { state } = rebuild({ attempts: covered(lines.attempts), vision: covered(lines.vision), sessions: lines.sessions.filter((line) => line.started <= written) }, config, removed);

  const differing: string[] = [];
  const expected = new Map([...itemsBySet(state)].map(([set, items]) => [schedulePath(set), scheduleText(items)]));
  const paths = new Set([...expected.keys(), ...[...stored.keys()].filter((path) => path.startsWith(`${SCHEDULE_FOLDER}/`))]);
  const same = (a: string, b: string) => a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');
  for (const path of [...paths].sort()) {
    if (!same(stored.get(path) ?? EMPTY_SCHEDULE, expected.get(path) ?? EMPTY_SCHEDULE)) differing.push(path);
  }
  if (standing(known.state) !== standing(state)) differing.push(STATUS_PATH);
  return differing;
}
