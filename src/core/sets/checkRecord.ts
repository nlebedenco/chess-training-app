// Everything that can be verified about one set record on its own: its tags,
// its position, its solution, and what its kind of set asks of it.

import { Chess } from 'chessops/chess';
import type { Position } from 'chessops/chess';
import { makeSan, parseSan } from 'chessops/san';
import { isNormal } from 'chessops/types';
import type { NormalMove } from 'chessops/types';
import { opposite, parseSquare } from 'chessops/util';
import { matesWithin, matingMoves, refutation } from '../chess/mate.ts';
import { positionFromFen } from '../chess/position.ts';
import { parseMovetext } from '../pgn/movetext.ts';
import type { MoveNode } from '../pgn/movetext.ts';
import type { SetRecord } from '../pgn/setFile.ts';
import { inAgreedOrder, isKnownTag } from '../pgn/tags.ts';
import { isUuidV7 } from '../uuid.ts';
import { isRated, mateMoves } from './layout.ts';
import type { RatingRange, SetKind } from './layout.ts';

/** What the config says about set files. */
export interface SetRules {
  themes: ReadonlySet<string>;
  ratingRangeWidth: number;
}

export interface RecordContext {
  kind: SetKind;
  /** Tactics: the theme folder the record is in or goes into. */
  theme?: string;
  /** Rated sets: the rating range of the record's file. */
  range?: RatingRange;
  /** Left out when the config could not be read: the checks that need it are then skipped. */
  rules: SetRules | undefined;
  /** A record handed to `training add`, which stamps the Id, orders the tags and adds SetUp itself. */
  incoming?: boolean;
  /** Skips the search for quicker mates and other mating first moves: it only produces notes, and takes most of the time. */
  quick?: boolean;
}

export interface RecordFinding {
  level: 'error' | 'note';
  line: number;
  message: string;
}

export interface RecordCheck {
  findings: RecordFinding[];
  /** The record's Id, when it has a valid one. */
  id?: string;
  /** The record's FEN, when it is a legal position. */
  fen?: string;
}

/** The largest number of pieces the Lichess tablebase answers for. */
const TABLEBASE_PIECES = 7;
const RESULTS = ['1-0', '0-1', '1/2-1/2', '*'];

export function checkRecord(record: Pick<SetRecord, 'line' | 'tags' | 'movetext' | 'problems'>, context: RecordContext): RecordCheck {
  const { kind, rules, incoming } = context;
  const findings: RecordFinding[] = [];
  const check: RecordCheck = { findings };
  const lineOf = (name: string) => record.tags.find((tag) => tag.name === name)?.line ?? record.line;
  const error = (message: string, line = record.line) => findings.push({ level: 'error', line, message });
  const note = (message: string) => findings.push({ level: 'note', line: record.line, message });

  for (const problem of record.problems) error(problem.message, problem.line);

  // Tag names and order.
  const values = new Map<string, string>();
  for (const tag of record.tags) {
    if (values.has(tag.name)) error(`the tag ${tag.name} is given twice`, tag.line);
    else values.set(tag.name, tag.value);
    if (!isKnownTag(tag.name)) error(`unknown tag ${tag.name}: only the format's own tags and standard PGN tags are allowed`, tag.line);
  }
  if (!incoming && inAgreedOrder(record.tags).some((tag, index) => tag !== record.tags[index])) {
    error('the tags are not in the agreed order (run: training fix)');
  }

  // Id.
  const id = values.get('Id');
  if (id === undefined) {
    if (!incoming) error('the record has no Id (run: training fix)');
  } else if (isUuidV7(id)) {
    check.id = id;
  } else if (!incoming) {
    error(`the Id is not a UUID version 7: ${id} (run: training fix)`, lineOf('Id'));
  }

  // Rating and its deviation.
  const ratingText = values.get('Rating');
  let rating: number | undefined;
  if (ratingText !== undefined) {
    if (/^[1-9]\d*$/.test(ratingText)) rating = Number(ratingText);
    else error(`the Rating must be a whole number above 0, not ${ratingText}`, lineOf('Rating'));
  } else if (isRated(kind)) {
    error(kind === 'tactics' ? 'the record has no Rating (give an estimate with: training add --rating)' : 'the record has no Rating');
  }
  const deviation = values.get('RatingDeviation');
  if (deviation !== undefined && !(/^\d+(\.\d+)?$/.test(deviation) && Number(deviation) > 0)) {
    error(`the RatingDeviation must be a number above 0, not ${deviation}`, lineOf('RatingDeviation'));
  }
  if (rating !== undefined && context.range && (rating < context.range.low || rating > context.range.high)) {
    error(
      `the Rating ${rating} is outside its file's range ${context.range.low}-${context.range.high}` + (incoming ? '' : ' (run: training fix)'),
      lineOf('Rating'),
    );
  }

  // Themes.
  const themesText = values.get('Themes');
  const themes = themesText === undefined ? [] : themesText.split(/\s+/).filter(Boolean);
  if (themesText !== undefined) {
    if (themes.length === 0) error('the Themes tag is empty', lineOf('Themes'));
    for (const theme of new Set(themes.filter((theme, index) => themes.indexOf(theme) !== index))) {
      error(`the theme ${theme} is listed twice`, lineOf('Themes'));
    }
    if (rules) {
      for (const theme of new Set(themes)) {
        if (!rules.themes.has(theme)) error(`unknown theme ${theme}`, lineOf('Themes'));
      }
    }
  }
  if (context.theme !== undefined && !themes.includes(context.theme)) {
    error(`the record is filed under the theme ${context.theme}, which its Themes tag does not list`, lineOf('Themes'));
  }

  // Result tag.
  const result = values.get('Result');
  if (result !== undefined && !RESULTS.includes(result)) {
    error(`the Result must be 1-0, 0-1, 1/2-1/2 or *, not ${result}`, lineOf('Result'));
  }

  // Position.
  const fen = values.get('FEN');
  let start: Position | undefined;
  if (kind === 'opening') {
    if (fen !== undefined) error('an opening line starts from the starting position and has no FEN', lineOf('FEN'));
    else if (values.has('SetUp')) error('an opening line has no SetUp tag', lineOf('SetUp'));
    else start = Chess.default();
  } else if (fen === undefined) {
    error('the record has no FEN');
  } else {
    const parsed = positionFromFen(fen);
    if (parsed.error !== undefined) {
      error(`the FEN is not a legal position: ${parsed.error}`, lineOf('FEN'));
    } else {
      start = parsed.pos;
      check.fen = fen;
    }
    const setUp = values.get('SetUp');
    if (!incoming && setUp !== '1') {
      error(setUp === undefined ? 'the record has a FEN but no SetUp "1" (run: training fix)' : 'SetUp must be "1" (run: training fix)');
    }
  }

  // The opponent's last move.
  const lastMove = values.get('LastMove');
  if (lastMove !== undefined) {
    if (!/^[a-h][1-8][a-h][1-8]$/.test(lastMove)) {
      error(`the LastMove must be two squares such as e8d7, not ${lastMove}`, lineOf('LastMove'));
    } else if (start && kind !== 'opening') {
      const from = parseSquare(lastMove.slice(0, 2))!;
      const to = parseSquare(lastMove.slice(2))!;
      if (start.board.get(from) || start.board.get(to)?.color !== opposite(start.turn)) {
        error(`the LastMove ${lastMove} does not fit the position: the opponent has no piece that just arrived on ${lastMove.slice(2)}`, lineOf('LastMove'));
      }
    }
  }

  // Solution.
  const { movetext, problems } = parseMovetext(record.movetext);
  for (const problem of problems) error(`move text: ${problem}`);
  if (!start || problems.length > 0) return check;

  const illegal: string[] = [];
  playLine(start, movetext.moves, illegal);
  for (const message of illegal) error(message);
  if (illegal.length > 0) return check;

  const first = movetext.moves[0];
  const mate = mateMoves(kind);
  if (kind === 'opening') {
    if (movetext.moves.length < 4) error('an opening line is at least 2 moves long: two turns of each side');
  } else if (kind === 'ending') {
    const winner = result === '1-0' ? 'white' : result === '0-1' ? 'black' : undefined;
    if (winner && winner !== start.turn) {
      error(`the Result says ${winner} wins, but the solver is to move and the FEN has ${start.turn} to move`, lineOf('Result'));
    }
    const pieces = start.board.occupied.size();
    if (pieces > TABLEBASE_PIECES) {
      error(`the position has ${pieces} pieces; the tablebase that plays the defence knows at most ${TABLEBASE_PIECES}`, lineOf('FEN'));
    }
  } else if (!first) {
    error('the record has no solution: its move text has no moves');
  } else if (mate !== undefined) {
    const move = readMove(start, first.san)!;
    const label = numbered(start, first.san);
    if (!matesWithin(start, move, mate)) {
      if (mate === 1) {
        error(`${label} does not mate`);
      } else {
        const next = start.clone();
        next.play(move);
        const reply = refutation(next, mate - 1);
        error(`${label} does not force mate in ${mate}` + (reply ? `: no mate follows ${numbered(next, makeSan(next, reply))}` : ''));
      }
    } else if (mate > 1 && !context.quick) {
      const quicker = matingMoves(start, mate - 1);
      if (quicker.length > 0) {
        note(`the position has a mate in fewer than ${mate} moves: ${quicker.map((other) => makeSan(start!, other)).join(', ')}`);
      }
      const written = new Set([first.san, ...first.variations.map((line) => line[0]?.san)].map((san) => san && sanKey(start!, san)));
      const others = matingMoves(start, mate)
        .map((other) => makeSan(start!, other))
        .filter((san) => !written.has(sanKey(start!, san)));
      if (others.length > 0) note(`other first moves also force mate in ${mate}: ${others.join(', ')}`);
    }
  }
  return check;
}

/** Plays a line and the variations inside it, collecting the moves that are not legal. */
function playLine(start: Position, moves: readonly MoveNode[], illegal: string[]): void {
  const pos = start.clone();
  for (const node of moves) {
    for (const variation of node.variations) playLine(pos, variation, illegal);
    const move = readMove(pos, node.san);
    if (!move) {
      illegal.push(`${numbered(pos, node.san)} is not a legal move`);
      return;
    }
    pos.play(move);
  }
}

const numbered = (pos: Position, san: string): string => `${pos.fullmoves}${pos.turn === 'white' ? '.' : '...'} ${san}`;

/** A move's notation as chessops writes it, so that Rd8 and Rd8# compare equal. */
function sanKey(pos: Position, san: string): string {
  const move = readMove(pos, san);
  return move ? makeSan(pos, move) : san;
}

/** The legal move that this notation means in this position, if there is one. */
function readMove(pos: Position, san: string): NormalMove | undefined {
  const move = parseSan(pos, san);
  return move && isNormal(move) ? move : undefined;
}
