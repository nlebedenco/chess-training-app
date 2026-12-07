// Reads one set file into what the app trains on and what `training check`
// reports: the usable positions, and every finding about the file and its
// records. A record with an error is reported and not used.

import type { Finding } from '../finding.ts';
import { parseMovetext } from '../pgn/movetext.ts';
import type { GameResult, MoveNode } from '../pgn/movetext.ts';
import { parseSetFile } from '../pgn/setFile.ts';
import { checkRecord } from './checkRecord.ts';
import type { RecordFinding, SetRules } from './checkRecord.ts';
import { classifySetFile } from './layout.ts';
import type { SetFileInfo, SetKind } from './layout.ts';

/** A position as the drills use it. */
export interface StoredPosition {
  id: string;
  /** The set file it is in, as a path under sets/. */
  file: string;
  /** Its place in that file, counted from 1. */
  number: number;
  kind: SetKind;
  /** Tactics: the theme folder it is filed under. */
  theme?: string;
  /** The position, with the solver to move. Opening lines have none: they start from the starting position. */
  fen?: string;
  /** The solution. */
  moves: MoveNode[];
  /** Comments written in front of the first move. */
  comments: string[];
  /** How the move text ends. */
  result?: GameResult;
  rating?: number;
  ratingDeviation?: number;
  themes: string[];
  /** The opponent's last move, as two squares. */
  lastMove?: string;
  sourceName?: string;
  sourceRef?: string;
  /** The other tags, such as Result, Opening and ECO. */
  tags: Record<string, string>;
}

/** One record of a set file, usable or not. */
export interface SetEntry {
  number: number;
  line: number;
  ref?: string;
  /** The record's Id, when it has a valid one. */
  id?: string;
  /** The record's FEN, when it is a legal position. */
  fen?: string;
  findings: RecordFinding[];
}

export interface SetFileRead {
  /** Path under sets/. */
  path: string;
  /** What kind of set file this is; left out when its place or name is wrong. */
  info?: SetFileInfo;
  /** Findings about the file itself. */
  findings: Finding[];
  entries: SetEntry[];
  positions: StoredPosition[];
}

const OWN = new Set(['Id', 'SourceName', 'SourceRef', 'Rating', 'RatingDeviation', 'Themes', 'LastMove', 'SetUp', 'FEN']);

export interface ReadOptions {
  /** Skips the search for other mating moves, which only produces notes and takes most of the time. */
  quick?: boolean;
}

/** `path` is relative to sets/, with forward slashes. Leave `rules` out when the config could not be read. */
export function readSetFile(path: string, text: string, rules: SetRules | undefined, options: ReadOptions = {}): SetFileRead {
  const storePath = `sets/${path}`;
  const read: SetFileRead = { path, findings: [], entries: [], positions: [] };
  const classified = classifySetFile(path);
  if (classified.error !== undefined) {
    read.findings.push({ level: 'error', path: storePath, message: classified.error });
    return read;
  }
  const info = classified.info;
  read.info = info;
  let range = info.range;
  if (range && rules) {
    const width = rules.ratingRangeWidth;
    if (range.low % width !== 0 || range.high !== range.low + width - 1) {
      read.findings.push({
        level: 'error',
        path: storePath,
        message: `the file name is not a rating range of ${width} points, such as ${width * 12}-${width * 13 - 1}.pgn`,
      });
      range = undefined;
    }
  }
  if (info.theme !== undefined && rules && !rules.themes.has(info.theme)) {
    read.findings.push({ level: 'error', path: storePath, message: `the folder ${info.theme} is not a known theme` });
  }

  for (const record of parseSetFile(text).records) {
    const values = new Map(record.tags.map((tag) => [tag.name, tag.value]));
    const check = checkRecord(record, { kind: info.kind, theme: info.theme, range, rules, quick: options.quick });
    const ref = values.get('SourceRef');
    read.entries.push({
      number: record.number,
      line: record.line,
      findings: check.findings,
      ...(ref === undefined ? {} : { ref }),
      ...(check.id === undefined ? {} : { id: check.id }),
      ...(check.fen === undefined ? {} : { fen: check.fen }),
    });

    const usable = check.id !== undefined && !check.findings.some((finding) => finding.level === 'error') && read.findings.length === 0;
    if (!usable) continue;
    const { movetext } = parseMovetext(record.movetext);
    const rating = values.get('Rating');
    const deviation = values.get('RatingDeviation');
    const themes = values.get('Themes');
    const lastMove = values.get('LastMove');
    const sourceName = values.get('SourceName');
    read.positions.push({
      id: check.id!,
      file: path,
      number: record.number,
      kind: info.kind,
      ...(info.theme === undefined ? {} : { theme: info.theme }),
      ...(check.fen === undefined ? {} : { fen: check.fen }),
      moves: movetext.moves,
      comments: movetext.comments,
      ...(movetext.result === undefined ? {} : { result: movetext.result }),
      ...(rating === undefined ? {} : { rating: Number(rating) }),
      ...(deviation === undefined ? {} : { ratingDeviation: Number(deviation) }),
      themes: themes === undefined ? [] : themes.split(/\s+/).filter(Boolean),
      ...(lastMove === undefined ? {} : { lastMove }),
      ...(sourceName === undefined ? {} : { sourceName }),
      ...(ref === undefined ? {} : { sourceRef: ref }),
      tags: Object.fromEntries([...values].filter(([name]) => !OWN.has(name))),
    });
  }
  return read;
}
