// Settings: the one limit of each block, for each session type: which it is,
// minutes or positions, and its value. Vision has a row for each of its
// drills, with the minutes of one run. Saved to config/blocks.yaml in the data
// store, so that every device shares them.

import { useState } from 'react';
import { blocksText } from '../../core/config/blocks.ts';
import { readConfigFile } from '../../core/config/load.ts';
import { CONFIG_FILES } from '../../core/config/schema.ts';
import type { Blocks } from '../../core/config/schema.ts';
import { DRILL_NAMES, VISION_LEVELS } from '../../core/drills/vision.ts';
import { BLOCK_NAMES } from '../blocks/names.ts';
import { useStore } from '../store/StoreContext.tsx';

const TYPES = [
  ['standard', 'Standard session'],
  ['consolidation', 'Consolidation session'],
] as const;
type SessionType = (typeof TYPES)[number][0];

/** What is chosen and typed in the table, by session type, block and field: the kind of limit, and its value. */
type Typed = Record<string, string>;
type Entry = Blocks['standard'][number];
const keyOf = (type: SessionType, entry: Entry, field: 'kind' | 'value'): string => `${type} ${entry.block} ${entry.drill ?? ''} ${field}`;
/** A row's name: the block, or for Vision its drill. */
const nameOf = (entry: Entry): string => (entry.drill === undefined ? BLOCK_NAMES[entry.block]! : DRILL_NAMES[entry.drill]);
/** The Vision drills taken once from each side: their minutes come twice in a day. */
const TWO_SIDED = new Set(VISION_LEVELS.flat().filter((run) => run.side !== '').map((run) => run.drill));
/** The blocks that run on time alone. */
const TIME_ONLY = new Set(['vision']);

function typedFrom(blocks: Blocks): Typed {
  const typed: Typed = {};
  for (const [type] of TYPES) {
    for (const entry of blocks[type]) {
      typed[keyOf(type, entry, 'kind')] = entry.minutes === undefined ? 'positions' : 'minutes';
      typed[keyOf(type, entry, 'value')] = String(entry.minutes ?? entry.positions ?? '');
    }
  }
  return typed;
}

export function BlockLimits() {
  const { store, state } = useStore();
  const blocks = state?.config?.blocks;
  const [typed, setTyped] = useState<Typed>();
  const [problem, setProblem] = useState<string>();
  const [saved, setSaved] = useState(false);
  if (!store || !blocks) return null;

  const shown = typed ?? typedFrom(blocks);
  const change = (key: string, value: string) => {
    setTyped({ ...shown, [key]: value });
    setSaved(false);
    setProblem(undefined);
  };

  const save = async () => {
    const next: Blocks = structuredClone(blocks);
    for (const [type] of TYPES) {
      for (const entry of next[type]) {
        const value = Number(shown[keyOf(type, entry, 'value')]);
        delete entry.minutes;
        delete entry.positions;
        if (shown[keyOf(type, entry, 'kind')] === 'positions') entry.positions = value;
        else entry.minutes = value;
      }
    }
    // The same check the data store's config gets everywhere else.
    const text = blocksText(next);
    const checked = readConfigFile('blocks', text);
    if (!checked.value) {
      setProblem(checked.findings.map((finding) => finding.message).join('; '));
      return;
    }
    const before = await store.read(CONFIG_FILES.blocks);
    if (text === before) {
      setTyped(undefined);
      return;
    }
    await store.writeFile(CONFIG_FILES.blocks, text, 'Block limits changed in Settings', before);
    setTyped(undefined);
    setSaved(true);
    void store.push();
  };

  return (
    <section className="panel">
      <h2>Block limits</h2>
      <p className="muted small">
A block has one limit: its minutes, or its number of positions. The figures are for a day of standard length; other lengths scale them.
      </p>
      {TYPES.map(([type, title]) => (
        <table className="limits" key={type}>
          <thead>
            <tr>
              <th>{title}</th>
              <th>Limit</th>
              <th>Value</th>
            </tr>
          </thead>
          <tbody>
            {blocks[type].map((entry) => (
              <tr key={`${entry.block} ${entry.drill ?? ''}`}>
                <td>
                  {nameOf(entry)}
                  {entry.reviews_only ? <span className="muted"> · reviews only</span> : null}
                  {entry.drill !== undefined && TWO_SIDED.has(entry.drill) ? <span className="muted"> · each side</span> : null}
                </td>
                <td>
                  {TIME_ONLY.has(entry.block) ? (
                    <span className="muted">Minutes</span>
                  ) : (
                    <select aria-label={`${title}, ${nameOf(entry)}, kind of limit`} value={shown[keyOf(type, entry, 'kind')]} onChange={(event) => change(keyOf(type, entry, 'kind'), event.target.value)}>
                      <option value="minutes">Minutes</option>
                      <option value="positions">Positions</option>
                    </select>
                  )}
                </td>
                <td>
                  {/* Minutes may have a fraction; positions are whole. */}
                  <input
                    type="number"
                    min="1"
                    step={shown[keyOf(type, entry, 'kind')] === 'positions' ? '1' : 'any'}
                    inputMode={shown[keyOf(type, entry, 'kind')] === 'positions' ? 'numeric' : 'decimal'}
                    aria-label={`${title}, ${nameOf(entry)}, ${shown[keyOf(type, entry, 'kind')]}`}
                    value={shown[keyOf(type, entry, 'value')]}
                    onChange={(event) => change(keyOf(type, entry, 'value'), event.target.value)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {state.notice && <p className="banner">{state.notice}</p>}
      <div className="actions">
        <button type="button" onClick={() => void save()} disabled={typed === undefined}>
          Save
        </button>
        {typed !== undefined && (
          <button type="button" className="quiet" onClick={() => setTyped(undefined)}>
            Discard
          </button>
        )}
      </div>
      <p className="muted small">{saved ? 'Saved. Blocks not yet started today take the new limits; a block already started keeps the ones it began with.' : 'Saved to config/blocks.yaml in the data store.'}</p>
    </section>
  );
}
