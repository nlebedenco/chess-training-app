// config/blocks.yaml is the one config file the app writes: the Settings
// screen edits the limits of each block. When two devices both changed it,
// settings changed on one side only are kept, and where both changed the same
// setting the later change wins and the app says so.

import type { Blocks } from './schema.ts';

type Entry = Blocks['standard'][number];
const TYPES = ['standard', 'consolidation'] as const;
const FIELDS = ['minutes', 'positions', 'reviews_only'] as const;

const HEADER = `# The blocks of each session type, in order, each with its one limit for a
# standard day: its minutes or its number of positions, never both. Vision has
# an entry for each of its drills, with the minutes of one run: a drill done
# from White's and from Black's side takes them twice. The app's Settings
# screen edits this file; it can also be edited by hand.
`;

function entryText(entry: Entry): string {
  const parts = [`block: ${entry.block}`, ...(entry.drill === undefined ? [] : [`drill: ${entry.drill}`])];
  if (entry.minutes !== undefined) parts.push(`minutes: ${entry.minutes}`);
  if (entry.positions !== undefined) parts.push(`positions: ${entry.positions}`);
  if (entry.reviews_only !== undefined) parts.push(`reviews_only: ${entry.reviews_only}`);
  return `  - { ${parts.join(', ')} }`;
}

/** The file's text for these blocks. */
export function blocksText(blocks: Blocks): string {
  return `${HEADER}version: ${blocks.version}\n\n${TYPES.map((type) => `${type}:\n${blocks[type].map(entryText).join('\n')}\n`).join('\n')}`;
}

/**
 * Our changes since `base`, applied on top of the file as the store now has
 * it. Returns what each side had changed alike, in words, as conflicts.
 */
/** What tells one entry from the others: its block, and for Vision its drill. */
const same = (a: Entry, b: Entry): boolean => a.block === b.block && a.drill === b.drill;

export function mergeBlocks(base: Blocks, theirs: Blocks, ours: Blocks): { merged: Blocks; conflicts: string[] } {
  const conflicts: string[] = [];
  const merged: Blocks = { version: theirs.version, standard: [], consolidation: [] };
  for (const type of TYPES) {
    merged[type] = theirs[type].map((their) => {
      const was = base[type].find((entry) => same(entry, their));
      const our = ours[type].find((entry) => same(entry, their));
      if (!was || !our) return their;
      const entry: Record<string, unknown> = { ...their };
      for (const field of FIELDS) {
        if (our[field] === was[field]) continue;
        if (their[field] !== was[field] && their[field] !== our[field]) conflicts.push(`${type}, ${their.drill === undefined ? their.block : `${their.block} ${their.drill}`}, ${field.replace('_', ' ')}`);
        if (our[field] === undefined) delete entry[field];
        else entry[field] = our[field];
      }
      return entry as Entry;
    });
  }
  return { merged, conflicts };
}
