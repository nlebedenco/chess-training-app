// Calculation: positions that come back first, then new ones. The new ones
// come from the level Calculation is at, in the sequence of its set; once the
// first level's gate is met, every nth block takes win-material positions
// instead, judged by the engine.

import { useRef } from 'react';
import type { ReactNode } from 'react';
import type { HeadNote } from '../drills/shared.tsx';
import { CalcNew, MaterialNew, calcLevel, calcMoves, calcReturning, fetchSets, isMaterial, materialDue } from '../../core/training/queues.ts';
import type { PositionItem } from '../../core/training/queues.ts';
import type { Training } from '../../core/training/training.ts';
import { CalcDrill } from '../drills/CalcDrill.tsx';
import type { CalcAnswer } from '../drills/CalcDrill.tsx';
import { engine } from '../engine/stockfish.ts';
import { BLOCK_NAMES, BlockHead, BlockWait, countText, useRunner } from './runner.tsx';
import { Throbber } from '../Throbber.tsx';
import type { BlockProps, Next } from './runner.tsx';

interface Run {
  returning: PositionItem[];
  fresh: { next(): Promise<PositionItem | undefined> };
  done: number;
  /** Whether this is a win-material block. */
  material: boolean;
  /** Why a block that was to use win-material positions does not. */
  note?: string;
}

export function CalcBlock({ training, limits, total, clock, paused, controls, onEnd }: BlockProps & { training: Training }) {
  const routine = training.config!.routine;
  const run = useRef<Run | undefined>(undefined);

  const next = async (): Promise<Next<PositionItem>> => {
    if (!run.current) {
      const standing = training.standing;
      const level = calcLevel(standing, routine);
      const mates = new CalcNew(training, level);
      let material = materialDue(standing, routine);
      let fresh: Run['fresh'] = mates;
      let note: string | undefined;
      await fetchSets(training, [level.set, ...(material ? [routine.calc.win_material.set] : [])], 'calc');
      if (material) {
        // A win-material block needs the engine and positions near the wanted rating; without either it runs on mates.
        const source = new MaterialNew(training);
        const first = await engine()
          .start()
          .then(
            () => source.next(),
            (error: unknown) => {
              note = `Today's block was to use win-material positions, but ${error instanceof Error ? error.message : 'the engine could not be started'}.`;
              return undefined;
            },
          );
        if (first) {
          let given = false;
          fresh = {
            next: async () => {
              if (!given) {
                given = true;
                return first;
              }
              return (await source.next()) ?? mates.next();
            },
          };
        } else {
          material = false;
          note ??= `Today's block was to use win-material positions, but ${routine.calc.win_material.set} has none left that were not shown: add more with training import.`;
        }
      }
      run.current = {
        returning: await calcReturning(training),
        fresh,
        done: training.itemsOn('calc', training.today()),
        material,
        ...(note === undefined ? {} : { note }),
      };
    }
    const now = run.current;
    if (clock.expired()) return { end: 'time' };
    if (limits.positions !== undefined && now.done >= limits.positions) return { end: 'count' };
    const item = now.returning.shift() ?? (await now.fresh.next());
    if (item) at.current = now.done + 1;
    return item ? { item } : { end: 'empty' };
  };

  /** The number of the position on screen among the block's positions: the line above counts from 1. */
  const at = useRef<number | undefined>(undefined);
  const runner = useRunner<PositionItem>({ clock, paused, next, onEnd });

  const answer = (item: PositionItem, given: CalcAnswer) => {
    runner.answered();
    run.current!.done += 1;
    const { position } = item;
    void training.attempt(
      {
        block: 'calc',
        kind: item.kind,
        set: item.set,
        item: item.id,
        form: item.form,
        result: given.result,
        grade: '',
        ms: String(given.ms),
        moves: '',
        par: '',
        rating: position.rating === undefined ? '' : String(position.rating),
        rd: position.ratingDeviation === undefined ? '' : String(position.ratingDeviation),
        note: given.note,
      },
      `Calculation: no. ${position.number} ${given.result === 'unknown' ? 'missed' : given.result}`,
    );
  };

  // Before the first position is there, the number is what the record has.
  const done = run.current?.done ?? training.itemsOn('calc', training.today());
  const count = limits.positions === undefined ? undefined : countText(at.current ?? done + 1, total ?? limits.positions);
  const head = (next?: ReactNode, note?: HeadNote) => (
    <>
      <BlockHead title={run.current?.material ? `${BLOCK_NAMES.calc} · win material` : BLOCK_NAMES.calc!} clock={clock} count={count} note={note} controls={controls} next={next} />
      {run.current?.note && <p className="problem small">{run.current.note}</p>}
    </>
  );

  if (!runner.current) return <BlockWait head={head()}>{paused ? <p>Paused. Lines not yet committed are lost; the position comes back.</p> : <Throbber label="Getting the next position" />}</BlockWait>;
  const item = runner.current.item;
  // A position that returns from another level keeps its own depth and its own kind.
  const moves = calcMoves(item.set);
  const level = calcLevel(training.standing, routine);
  const own = routine.calc.levels.find((entry) => entry.moves === moves) ?? level;
  const { engine: budget } = routine.calc.win_material;
  return (
    <CalcDrill
      key={runner.current.key}
      item={item}
      moves={moves}
      material={isMaterial(item.set) ? { engine: engine(), seconds: budget.seconds_per_reply, minPawns: budget.min_advantage_pawns } : undefined}
      softLimitSeconds={own.soft_limit_minutes * 60}
      head={head}
      onAnswer={(given) => answer(item, given)}
      onNext={runner.advance}
      // The clock stands still while a solved position is on screen; the next one starts it again.
      onSolved={() => clock.stop()}
    />
  );
}
