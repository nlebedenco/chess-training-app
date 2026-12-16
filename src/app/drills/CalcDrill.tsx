// Calculation: the board is locked and nothing moves until you commit. You
// write your first move, one general answer and specific answers to single
// replies, each by tapping two squares; then every legal reply is checked:
// by the mate solver for a mate, by the engine for a win of material.
//
// A position calculated in full has nothing left to play: its line is shown on
// the board and stays there until Next is tapped. A solved position is off the
// clock from then on.
//
// Hint ends the writing: the solution can then only be found on the board.
// The position has no result until it was, so one that is left before that
// does not count and comes back.

import type { Position } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import type { NormalMove, Role } from 'chessops/types';
import { makeSquare, parseSquare } from 'chessops/util';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { checkPlan, emptyPlan, findStep, lineToShow, moveNumber, numberedLine, openMoveText, resolveHop } from '../../core/drills/calc.ts';
import type { FindTask, Hop, PlanCheck, PlanNode } from '../../core/drills/calc.ts';
import type { CalcResult } from '../../core/drills/grading.ts';
import { answerHolds, checkMaterial } from '../../core/drills/material.ts';
import type { Engine, MaterialLine, MaterialRules } from '../../core/drills/material.ts';
import { mainLine, solutionText, startOf } from '../../core/sets/solution.ts';
import type { PositionItem } from '../../core/training/queues.ts';
import { Board } from '../Board.tsx';
import type { DrawShape, Key } from '../Board.tsx';
import { CALC_RESULTS } from './calcText.ts';
import { useReplay } from './replay.ts';
import { positionSolved } from '../feedback.ts';
import { useMoveText } from '../moveText.ts';
import { AskedLine, PlayBoard, Stage, hintDrawing, sideName, useKeys, useTick } from './shared.tsx';
import type { HeadNote } from './shared.tsx';
import { Throbber } from '../Throbber.tsx';

export interface CalcAnswer {
  result: CalcResult;
  ms: number;
  note: string;
}

export interface CalcDrillProps {
  item: PositionItem;
  /** The moves of the mate: 2 or 3. A win of material has 2. */
  moves: number;
  /** Win material: the line wins material instead of mating, and the engine judges the answers. */
  material?: (MaterialRules & { engine: Engine }) | undefined;
  /** After this long a nudge to commit appears. */
  softLimitSeconds: number;
  /** What stands above the position, given the Next button for its right end. */
  head?: (next: ReactNode, note?: HeadNote) => ReactNode;
  onAnswer: (answer: CalcAnswer) => void;
  onNext: () => void;
  /** The position is solved: the time it stays on screen from now on is not the drill's. */
  onSolved?: () => void;
  /** Nothing is left to play or to show: only Next is. */
  onDone?: () => void;
}

/** How long each move of a line that is shown stands before the next one is made. */
const SHOW_MOVE_MS = 700;

/** The way to a place in the written line: the general answer, or the specific answer with this number. */
type Step = 'g' | number;
/** What the next two squares tapped will fill: a move of yours, or a new reply with its answer. */
interface Slot {
  kind: 'move' | 'reply';
  path: Step[];
}

const sameSlot = (a: Slot | undefined, b: Slot): boolean => a !== undefined && a.kind === b.kind && a.path.join() === b.path.join();

function nodeAt(plan: PlanNode, path: readonly Step[]): PlanNode | undefined {
  let node: PlanNode | undefined = plan;
  for (const step of path) node = step === 'g' ? node?.general : node?.specific[step]?.node;
  return node;
}

function update(node: PlanNode, path: readonly Step[], change: (node: PlanNode) => PlanNode): PlanNode {
  const [step, ...rest] = path;
  if (step === undefined) return change(node);
  if (step === 'g') return { ...node, general: update(node.general ?? emptyPlan(), rest, change), generalAt: node.general ? (node.generalAt ?? 0) : node.specific.length };
  return { ...node, specific: node.specific.map((item, index) => (index === step ? { ...item, node: update(item.node, rest, change) } : item)) };
}

/**
 * The position in which the move at `path` is played, when the moves that lead
 * there are all known. Beneath a general answer the reply is open, so it is not.
 */
function before(start: Position, plan: PlanNode, path: readonly Step[]): Position | undefined {
  let pos: Position | undefined = start;
  let node: PlanNode | undefined = plan;
  for (const step of path) {
    const after: Position | undefined = pos && node ? afterMove(pos, node) : undefined;
    if (step === 'g') {
      pos = undefined;
      node = node?.general;
    } else {
      const item: PlanNode['specific'][number] | undefined = node?.specific[step];
      const reply: NormalMove | undefined = after && item ? resolveHop(after, item.reply) : undefined;
      if (after && reply) after.play(reply);
      pos = reply ? after : undefined;
      node = item?.node;
    }
  }
  return pos;
}

/** The position after a node's own move. */
function afterMove(pos: Position, node: PlanNode): Position | undefined {
  const move = node.move && resolveHop(pos, node.move);
  if (!move) return undefined;
  const after = pos.clone();
  after.play(move);
  return after;
}

/** The moves that lead to the move at `path`, the two sides in turn, with nothing in the place of an open reply. */
function movesBefore(plan: PlanNode, path: readonly Step[]): (Hop | undefined)[] {
  const moves: (Hop | undefined)[] = [];
  let node: PlanNode | undefined = plan;
  for (const step of path) {
    moves.push(node?.move, step === 'g' ? undefined : node?.specific[step]?.reply);
    node = step === 'g' ? node?.general : node?.specific[step]?.node;
  }
  return moves;
}

const PIECES: [Role, string][] = [
  ['queen', 'Queen'],
  ['knight', 'Knight'],
  ['rook', 'Rook'],
  ['bishop', 'Bishop'],
];

export function CalcDrill({ item, moves, material, softLimitSeconds, head, onAnswer, onNext, onSolved, onDone }: CalcDrillProps) {
  const { position } = item;
  const written = useMoveText();
  const start = useMemo(() => startOf(position), [position]);
  // Win material: the puzzle's own line of your move, the reply and your second move.
  const puzzle = useMemo((): MaterialLine | undefined => {
    const [first, reply, second] = mainLine(position);
    return first && reply && second ? { first: first.move, reply: reply.move, second: second.move } : undefined;
  }, [position]);
  const [phase, setPhase] = useState<'write' | 'checking' | 'find' | 'hinted' | 'solution' | 'failed'>('write');
  const [progress, setProgress] = useState<{ done: number; of: number }>();
  const [judging, setJudging] = useState(false);
  const [plan, setPlan] = useState<PlanNode>(emptyPlan);
  const [slot, setSlot] = useState<Slot | undefined>({ kind: 'move', path: [] });
  const [pick, setPick] = useState<number>();
  const [reply, setReply] = useState<Hop>();
  const [promoting, setPromoting] = useState<Hop>();
  const [hint, setHint] = useState<string>();
  const [check, setCheck] = useState<PlanCheck>();
  const [result, setResult] = useState<CalcResult>();
  // Mates left to find on the board, and where the one in hand stands.
  const [finds, setFinds] = useState<FindTask[]>([]);
  const [found, setFound] = useState<{ pos: Position; moves: number; /** The moves that lead there. */ path: string[] }>();
  /**
   * A hint was asked for: the solution is played on the board, and the position is found there. At each of its moves
   * the first press of Hint marks the piece, the second shows the move as an arrow, and the third makes it.
   * `step` is the move of the solution the last hint was given at.
   */
  const [hinted, setHinted] = useState<{ step: number; whole: boolean }>();
  /** After a miss in a line: what was wrong or left out is being put right on the board, and no longer counts. */
  const [repairing, setRepairing] = useState(false);
  /** Calculated in full: how far its line is shown on the board. */
  const [showing, setShowing] = useState<Position>();
  /** Whether that line has come to its end. */
  const [shown, setShown] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);
  const gone = useRef(false);
  /** The next position is asked for once. */
  const goOn = () => {
    if (gone.current) return;
    gone.current = true;
    onNext();
  };
  const started = useRef(performance.now());
  const replay = useReplay(position);
  /** Only a wrong first move is answered by playing the solution through. */
  const mustReplay = result === 'missed' && !repairing;
  const done = phase === 'solution' && (mustReplay ? replay.done : result !== 'calculated' || shown);
  useEffect(() => {
    if (done) onDone?.();
    // Once, as it comes to that.
  }, [done]);
  useTick(1000, phase === 'write');
  useKeys((key) => {
    if ((key === 'Enter' || key === ' ') && phase === 'solution' && (!mustReplay || replay.done)) goOn();
  });

  /** The result is known: it is recorded now, whatever is still played on the board after it. */
  const record = (outcome: CalcResult, note: string) => {
    setResult(outcome);
    onAnswer({ result: outcome, ms: Math.round(performance.now() - started.current), note });
  };

  /**
   * The position has its result. A right answer leaves nothing to play. A written line that failed is put
   * right on the board where it went wrong; a wrong first move is answered by the solution.
   */
  const finish = (outcome: CalcResult, note: string, repair?: FindTask) => {
    record(outcome, note);
    setHint(undefined);
    if (outcome === 'calculated' || outcome === 'found') onSolved?.();
    // A position calculated in full is solved on the board only once its line was shown.
    if (outcome === 'found') positionSolved();
    if (!repair) return setPhase('solution');
    setRepairing(true);
    setFinds([repair]);
    setFound(repair);
    setPhase('find');
  };

  // After a hint the position has its result only here, where the solution stands on the board.
  useEffect(() => {
    if (phase === 'hinted' && replay.done) finish('found', 'hint');
  }, [phase, replay.done]);

  /** Shows the line of a position calculated in full, move by move. Its end stays on the board, and is what the beep waits for. */
  const show = () => {
    const line = lineToShow(start, plan, mainLine(position).map((entry) => entry.move), moves);
    setShowing(start);
    const later = (task: () => void, ms: number) => timers.current.push(window.setTimeout(task, ms));
    const at = start.clone();
    line.forEach((move, index) => {
      at.play(move);
      const after = at.clone();
      later(() => setShowing(after), (index + 1) * SHOW_MOVE_MS);
    });
    later(() => {
      setShown(true);
      positionSolved();
    }, line.length * SHOW_MOVE_MS);
  };

  // Writing the line

  const choose = (next: Slot) => {
    setSlot(next);
    setPick(undefined);
    setReply(undefined);
    setHint(undefined);
  };

  const enter = (hop: Hop) => {
    if (!slot) return;
    setHint(undefined);
    if (slot.kind === 'reply' && !reply) {
      const parent = before(start, plan, slot.path);
      const node = nodeAt(plan, slot.path);
      const after = parent && node ? afterMove(parent, node) : undefined;
      if (after && !resolveHop(after, hop)) return setHint('Not a legal reply.');
      // A reply that has its answer already: that answer is written anew, not a second one.
      const known = node?.specific.findIndex((entry) => entry.reply.from === hop.from && entry.reply.to === hop.to) ?? -1;
      if (known >= 0) return choose({ kind: 'move', path: [...slot.path, known] });
      return setReply(hop);
    }

    // A move of yours: where it is played is known unless a general answer stands above it.
    let where: Position | undefined;
    if (slot.kind === 'move') where = before(start, plan, slot.path);
    else {
      const parent = before(start, plan, slot.path);
      const node = nodeAt(plan, slot.path);
      const after = parent && node ? afterMove(parent, node) : undefined;
      const answered = after && reply ? resolveHop(after, reply) : undefined;
      if (after && answered) {
        where = after.clone();
        where.play(answered);
      }
    }
    if (where) {
      const move = resolveHop(where, hop);
      if (!move) return setHint('Not a legal move.');
      if (move.promotion !== undefined && hop.promotion === undefined) return setPromoting(hop);
    } else if (slot.kind === 'move' && slot.path.at(-1) === 'g') {
      // An answer to any other reply: the reply is open, so the position is not known. But it is a move of
      // yours, and the other side's reply moves none of your pieces: the piece has to be one of yours as they
      // stand after your move before it.
      const parentPath = slot.path.slice(0, -1);
      const parent = before(start, plan, parentPath);
      const node = nodeAt(plan, parentPath);
      const after = parent && node ? afterMove(parent, node) : undefined;
      if (after && after.board.get(hop.from)?.color !== start.turn) {
        return setHint('Not your piece.');
      }
    }

    const depth = moves - slot.path.length;
    if (slot.kind === 'move') {
      // A changed move takes the answers written beneath it away: they answered another move.
      setPlan(update(plan, slot.path, () => ({ move: hop, specific: [] })));
      // What comes next is a line for one reply: the other side's move, then your answer. The answer to any
      // other reply is written by tapping its place.
      setSlot(depth > 1 ? { kind: 'reply', path: slot.path } : { kind: 'reply', path: slot.path.slice(0, -1) });
    } else if (reply) {
      const count = nodeAt(plan, slot.path)?.specific.length ?? 0;
      setPlan(update(plan, slot.path, (node) => ({ ...node, specific: [...node.specific, { reply, node: { move: hop, specific: [] } }] })));
      setReply(undefined);
      // One move deeper, the same: the next reply and your answer to it.
      if (depth - 1 > 1) setSlot({ kind: 'reply', path: [...slot.path, count] });
    }
  };

  const tap = (key: Key) => {
    if (phase !== 'write' || !slot || promoting) return;
    const square = parseSquare(key)!;
    if (pick === undefined) return setPick(square);
    setPick(undefined);
    if (pick !== square) enter({ from: pick, to: square });
  };

  const remove = (path: readonly Step[], step: Step) => {
    setPlan(
      update(plan, path, (node) => {
        if (step === 'g') return { ...(node.move ? { move: node.move } : {}), specific: node.specific };
        const at = node.generalAt ?? 0;
        return { ...node, ...(node.general ? { generalAt: step < at ? at - 1 : at } : {}), specific: node.specific.filter((_, index) => index !== step) };
      }),
    );
    choose({ kind: 'reply', path: [...path] });
  };

  /** The engine could not be asked: the position is set aside without a result and comes back. */
  const fail = (error: unknown) => {
    setHint(error instanceof Error ? error.message : 'the engine could not be asked');
    setPhase('failed');
  };

  const commit = () => {
    if (!material) return settle(checkPlan(start, plan, moves));
    if (!puzzle) return finish('missed', 'the set gives no line of two moves for this position');
    setPhase('checking');
    checkMaterial(start, plan, puzzle, material.engine, material, (done, of) => setProgress({ done, of })).then(settle, fail);
  };

  const settle = (checked: PlanCheck) => {
    setCheck(checked);
    if (checked.missed) return finish('missed', `${checked.path.join(' ')}${checked.refutation ? `; refuted by ${checked.refutation}` : ''}`, checked.repair);
    if (checked.finds.length === 0) {
      finish('calculated', '');
      return show();
    }
    setFinds(checked.finds);
    setFound(checked.finds[0]);
    setPhase('find');
  };

  // Finding on the board what the written line left open

  const firstMove = plan.move && resolveHop(start, plan.move);
  const first = firstMove ? makeSan(start, firstMove) : '';
  const playFind = (move: NormalMove) => {
    if (!found || judging) return;
    const task = finds[0]!;
    const open = check && !check.missed ? check.finds.length : 0;
    const after = found.pos.clone();
    after.play(move);
    /** The line in hand is done: the next one, or the end, which leaves the board as it stands. */
    const nextTask = () => {
      const rest = finds.slice(1);
      setFinds(rest);
      setHint(undefined);
      if (rest.length > 0) return setFound(rest[0]);
      setFound({ pos: after, moves: 0, path: [...found.path, makeSan(found.pos, move)] });
      // Lines put right after a miss change nothing of the result; lines found without one make it Found.
      if (repairing) return setPhase('solution');
      finish('found', `${first}; ${open} ${open === 1 ? 'reply' : 'replies'} unanswered`);
    };
    /** A wrong move on the board: a miss the first time. The line stays to be put right, and from then on a wrong move only goes back. */
    const wrong = (san: string, why: string) => {
      setHint(`${san} ${why}.`);
      if (repairing) return;
      record('missed', `${[...found.path, san].join(' ')}; ${why}`);
      setRepairing(true);
    };
    if (material && puzzle) {
      // One move answers the reply; whether it keeps the advantage is the engine's to say.
      const san = makeSan(found.pos, move);
      setJudging(true);
      answerHolds(found.pos, move, task.puzzle === true, puzzle, material.engine, material).then((ok) => {
        setJudging(false);
        if (ok) nextTask();
        else wrong(san, 'does not keep the advantage');
      }, fail);
      return;
    }
    const step = findStep(found.pos, move, found.moves);
    if (!step.ok) return wrong(makeSan(found.pos, move), 'does not mate in time');
    if (step.mate || !step.reply) return nextTask();
    const path = [...found.path, makeSan(found.pos, move), makeSan(after, step.reply)];
    after.play(step.reply);
    setHint(undefined);
    setFound({ pos: after, moves: found.moves - 1, path });
  };

  /** The place the next two squares fill is in view, also where the lines need more room than the screen has under the board. */
  const planList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    planList.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }, [plan, slot, reply]);

  // What is drawn on the locked board: your first move, and the line being written. Your moves are green and the
  // other side's are blue.

  const shapes: DrawShape[] = [];
  const arrow = (hop: Hop | undefined, brush: string) => hop && shapes.push({ orig: makeSquare(hop.from), dest: makeSquare(hop.to), brush });
  if (phase === 'write') {
    arrow(plan.move, 'green');
    let node: PlanNode | undefined = plan;
    for (const step of slot?.path ?? []) {
      if (step !== 'g') arrow(node?.specific[step]?.reply, 'blue');
      node = step === 'g' ? node?.general : node?.specific[step]?.node;
      arrow(node?.move, 'green');
    }
    // The general answer stays in view while another line is written, paler since it is not part of that line.
    if (slot?.path[0] !== 'g') arrow(plan.general?.move, 'paleGreen');
    arrow(reply, 'blue');
    if (pick !== undefined) shapes.push({ orig: makeSquare(pick), brush: 'yellow' });
  }

  /**
   * A move of the plan as it is written: `pos` is where it is played, when that is known, and `before` what leads
   * there. Whether a move mates is yours to see, so a mate is written as the check it is.
   */
  const entered = (pos: Position | undefined, before: readonly (Hop | undefined)[], hop: Hop): string => {
    const move = pos && resolveHop(pos, hop);
    return written(pos && move ? makeSan(pos, move).replace('#', '+') : openMoveText(start, before, hop));
  };
  const isSlot = (other: Slot) => sameSlot(slot, other);

  /** The place of a move of yours: tapped, the next two squares fill it. */
  const answerCell = (path: Step[]): ReactNode => {
    const move = nodeAt(plan, path)?.move;
    return (
      <button type="button" className={`move-cell${isSlot({ kind: 'move', path }) ? ' active' : ''}${move ? '' : ' blank'}`} onClick={() => choose({ kind: 'move', path })}>
        {move ? entered(before(start, plan, path), movesBefore(plan, path), move) : 'your move'}
      </button>
    );
  };

  /** The replies to your move at `path`, a row for each with your answer to it, and a last row for the next one. */
  const replies = (path: Step[], depth: number): ReactNode => {
    const node = nodeAt(plan, path);
    if (depth <= 1 || !node?.move) return null;
    const where = before(start, plan, path);
    const after = where && afterMove(where, node);
    const ply = path.length * 2 + 1;
    const replyText = (hop: Hop) => entered(after, [...movesBefore(plan, path), node.move], hop);
    const row = (key: string, reply: ReactNode, answer: ReactNode, removal: { label: string; act: () => void }, beneath?: ReactNode) => (
      <li key={key}>
        <div className="plan-row">
          <span className="ply">{moveNumber(start, ply)}</span>
          <span className="reply">{reply}</span>
          <span className="ply">{moveNumber(start, ply + 1)}</span>
          {answer}
          <button type="button" className="remove" onClick={removal.act} aria-label={removal.label}>
            ×
          </button>
        </div>
        {beneath}
      </li>
    );
    const general: Step[] = [...path, 'g'];
    const next: Slot = { kind: 'reply', path };
    const anyOther = <span className="any">any other</span>;
    const cancel = { label: 'Cancel this line', act: () => choose(next) };
    const blankAnswer = (
      <button type="button" className="move-cell blank active">
        your move
      </button>
    );

    const rows = node.specific.map((entry, index) =>
      row(
        `${entry.reply.from}-${entry.reply.to}`,
        replyText(entry.reply),
        answerCell([...path, index]),
        { label: 'Remove this line', act: () => remove(path, index) },
        replies([...path, index], depth - 1),
      ),
    );
    if (node.general) {
      rows.splice(node.generalAt ?? 0, 0, row('g', anyOther, answerCell(general), { label: 'Remove this line', act: () => remove(path, 'g') }, replies(general, depth - 1)));
    }
    return (
      <ul className="plan-rows">
        {rows}
        {/* The line that is being written takes the place of the empty row, so that nothing moves. */}
        {isSlot(next) && reply ? (
          row('next', replyText(reply), blankAnswer, cancel)
        ) : !node.general && isSlot({ kind: 'move', path: general }) ? (
          row('next', anyOther, blankAnswer, cancel)
        ) : (
          <li key="next">
            <div className="plan-row">
              <span className="ply">{moveNumber(start, ply)}</span>
              <button type="button" className={`move-cell blank${isSlot(next) ? ' active' : ''}`} onClick={() => choose(next)}>
                reply
              </button>
              {!node.general && (
                <button type="button" className="move-cell other" onClick={() => choose({ kind: 'move', path: general })}>
                  any other
                </button>
              )}
            </div>
          </li>
        )}
      </ul>
    );
  };

  const turn = start.turn;
  const elapsed = (performance.now() - started.current) / 1000;
  const task = finds[0];

  /** The move a hint was given for, as long as it is the one to play: each new position starts without one. */
  const hintMove = hinted?.step === replay.step && !replay.waiting ? replay.next : undefined;
  /** Hint while the solution is played: the piece, then the move, then the move is made and the other side replies. */
  const nextHint = () => {
    if (!hintMove) setHinted({ step: replay.step, whole: false });
    else if (!hinted?.whole) setHinted({ step: replay.step, whole: true });
    else replay.play(hintMove);
  };

  const board =
    phase === 'write' ? (
      <div className="play-board">
        <Board fen={makeFen(start.toSetup())} orientation={turn} turn={turn} check={start.isCheck()} shapes={shapes} onSelect={tap} />
        {promoting && (
          <div className="promotion" role="dialog" aria-label="Promote to">
            {PIECES.map(([role, name]) => (
              <button
                type="button"
                key={role}
                onClick={() => {
                  setPromoting(undefined);
                  enter({ ...promoting, promotion: role });
                }}
              >
                {name}
              </button>
            ))}
          </div>
        )}
      </div>
    ) : showing ? (
      <PlayBoard pos={showing} orientation={turn} canMove={false} onPlay={() => undefined} />
    ) : hinted ? (
      <PlayBoard pos={replay.pos} orientation={turn} canMove={!replay.waiting && !replay.done} {...hintDrawing(hintMove, hinted.whole)} onPlay={replay.play} />
    ) : found && (phase === 'find' || (phase === 'solution' && !mustReplay)) ? (
      // Once the last line was found the board stays as it stands, with nothing more to play.
      <PlayBoard pos={found.pos} orientation={turn} canMove={phase === 'find' && !judging} onPlay={playFind} />
    ) : phase === 'checking' || phase === 'failed' || !mustReplay ? (
      // Nothing to play: while the engine checks, and when it could not.
      <Board fen={makeFen(start.toSetup())} orientation={turn} turn={turn} check={start.isCheck()} />
    ) : (
      <PlayBoard pos={replay.pos} orientation={turn} canMove={!replay.waiting && !replay.done} onPlay={replay.play} />
    );

  // Next stands at the right end of the line above once the position has its result. It waits only where the solution
  // has to be played.
  const nextButton =
    phase === 'failed' ? (
      <button type="button" onClick={onNext}>
        Next
      </button>
    ) : phase === 'solution' && result ? (
      <button type="button" onClick={goOn} disabled={mustReplay && !replay.done}>
        Next
      </button>
    ) : undefined;

  return (
    <Stage
      board={board}
      // What is asked stands in the line above the drill, beside its count or time.
      head={head?.(
        nextButton,
        phase === 'write' || phase === 'hinted' || phase === 'solution'
          ? { text: material ? `${sideName(turn)} wins material in ${moves}` : `${sideName(turn)} mates in ${moves}` }
          : phase === 'checking'
            ? { text: 'Checking your lines…' }
            : phase === 'failed'
              ? { text: 'No result' }
              : { text: material ? 'Find the move now' : `Find the mate in ${found?.moves ?? moves}` },
      )}
      // Nothing stands above the board: its room is kept, so that the board is where it is in the other drills.
      prompt={<AskedLine text="" />}
    >
      {phase === 'write' && (
        <section className="panel">
          {/* Right under the board, as in every drill: Hint at the right. Commit stands at the left of it, and between
              them what there is to say, so that the lines under the row never move. */}
          <div className="verdict-row">
            <button type="button" onClick={commit} disabled={!plan.move}>
              Commit
            </button>
            <p className={`row-note ${hint ? 'verdict-wrong' : 'nudge'}`} role="status">
              {hint ?? (elapsed > softLimitSeconds ? 'Time to commit' : '')}
            </p>
            {/* The way on without a first move: the solution is found on the board, with the piece to move marked. */}
            <button
              type="button"
              className="quiet to-end"
              onClick={() => {
                setHinted({ step: 0, whole: false });
                setHint(undefined);
                setPhase('hinted');
              }}
            >
              Hint
            </button>
          </div>
          <div className="plan" ref={planList}>
            <div className="plan-row">
              <span className="ply">{moveNumber(start, 0)}</span>
              {answerCell([])}
            </div>
            {replies([], moves)}
          </div>
        </section>
      )}
      {phase === 'checking' && (
        <section className="panel">
          {progress ? <p className="digits muted">{`${progress.done} of ${progress.of} replies`}</p> : <Throbber label="Starting the check" />}
        </section>
      )}
      {phase === 'failed' && (
        <section className="panel">
          <p className="problem">The engine could not judge this position: {hint}.</p>
          <p className="muted">It is set aside without a result and comes back.</p>
        </section>
      )}
      {phase === 'find' && task && found && (
        <section className="panel">
          {/* After a miss: why, and the line is put right on the board. */}
          {(result || (check && !check.missed && check.finds.length > 1)) && (
            <div className="verdict-row">
              {result && <p className="prompt verdict-wrong">{CALC_RESULTS[result]}</p>}
              {check && !check.missed && check.finds.length > 1 && (
                <p className="muted">
                  Open reply {check.finds.length - finds.length + 1} of {check.finds.length}
                </p>
              )}
            </div>
          )}
          {/* Why the line failed, and after a wrong try why that one did, in the same place. */}
          {hint ? <p>{written(hint)}</p> : result && check?.missed && <p>{written(explain(start, result, check, moves, material !== undefined))}</p>}
          {/* The line on the board, with the move to find. */}
          <p className="moves solution">{written(numberedLine(start, [...found.path, '?']))}</p>
          {judging && <p className="muted">The engine is judging your move…</p>}
        </section>
      )}
      {phase === 'hinted' && (
        <section className="panel">
          {/* More of the hint, move by move to the end of the solution. */}
          <div className="verdict-row">
            <button type="button" className="quiet to-end" onClick={nextHint} disabled={replay.waiting}>
              Hint
            </button>
          </div>
        </section>
      )}
      {phase === 'solution' && result && (
        <section className="panel">
          {/* How it went, under the board. */}
          <div className="verdict-row">
            <p className={`prompt ${result === 'calculated' ? 'verdict-right' : result === 'found' ? 'verdict-found' : 'verdict-wrong'}`}>
              {CALC_RESULTS[result]}
            </p>
          </div>
          {/* A right answer, and one whose lines were put right, leave nothing to play. */}
          {mustReplay && (
            <>
              <p>{written(explain(start, result, check, moves, material !== undefined))}</p>
              <p className="moves solution">{written(solutionText(position))}</p>
              <p className="muted">{replay.done ? 'Played through.' : 'Play the solution on the board.'}</p>
            </>
          )}
          {/* After a hint the solution is written out once it was found. */}
          {hinted && <p className="moves solution">{written(solutionText(position))}</p>}
        </section>
      )}
    </Stage>
  );
}

function explain(start: Position, result: CalcResult, check: PlanCheck | undefined, moves: number, material: boolean): string {
  if (material) {
    if (result === 'calculated') return 'Your first move is right and your written lines keep the winning advantage against every reply.';
    if (result === 'found') return 'Your first move is right, but at least one reply needed an answer you found only on the board.';
    if (!check || !check.missed) return 'Your first move is right, but the move you played on the board does not keep the winning advantage.';
    if (check.why === 'first') return check.path.length > 0 ? `${numberedLine(start, check.path)} is not the move that wins material here.` : 'No first move was written.';
    return `${numberedLine(start, check.path)} does not keep the winning advantage.`;
  }
  if (result === 'calculated') return 'Your first move is right and your written lines mate against every reply.';
  if (result === 'found') return 'Your first move is right, but at least one reply needed an answer you found only on the board.';
  if (!check || !check.missed) return 'Your first move is right, but the move you played on the board does not mate in time.';
  if (check.why === 'first') {
    return `${numberedLine(start, check.path)} does not force mate in ${moves}${check.refutation ? `: ${check.refutation} refutes it` : ''}.`;
  }
  return `${numberedLine(start, check.path)} does not mate in time${check.refutation ? `: ${check.refutation} holds` : ''}.`;
}
