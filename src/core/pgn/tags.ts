// The tags a set record may carry, and the order they are written in:
// Id, the Source tags, the other tags of our own, standard PGN tags, FEN last.

import type { Tag } from './setFile.ts';

/** Our own tags, in the order they are written. */
export const OWN_TAGS = ['Id', 'SourceName', 'SourceRef', 'Rating', 'RatingDeviation', 'Themes', 'LastMove'];

/** Tag names of the PGN standard (its sections 8.1 and 9). */
export const STANDARD_TAGS = new Set([
  'Event', 'Site', 'Date', 'Round', 'White', 'Black', 'Result',
  'WhiteTitle', 'BlackTitle', 'WhiteElo', 'BlackElo', 'WhiteUSCF', 'BlackUSCF', 'WhiteNA', 'BlackNA',
  'WhiteType', 'BlackType', 'EventDate', 'EventSponsor', 'Section', 'Stage', 'Board',
  'Opening', 'Variation', 'SubVariation', 'ECO', 'NIC', 'Time', 'UTCTime', 'UTCDate', 'TimeControl',
  'SetUp', 'FEN', 'Termination', 'Annotator', 'Mode', 'PlyCount',
]);

export const isKnownTag = (name: string): boolean => OWN_TAGS.includes(name) || STANDARD_TAGS.has(name);

function rank(name: string): number {
  const own = OWN_TAGS.indexOf(name);
  if (own >= 0) return own;
  if (name === 'FEN') return 102;
  if (name === 'SetUp') return 101;
  return 100;
}

/** The same tags in the agreed order. Standard tags keep the order they were found in. */
export function inAgreedOrder<T extends Tag>(tags: readonly T[]): T[] {
  return tags
    .map((tag, index) => ({ tag, index }))
    .sort((a, b) => rank(a.tag.name) - rank(b.tag.name) || a.index - b.index)
    .map((entry) => entry.tag);
}

export const tagValue = (tags: readonly Tag[], name: string): string | undefined =>
  tags.find((tag) => tag.name === name)?.value;

/**
 * The tags as `training add` and `training fix` write them: in the agreed
 * order, with SetUp "1" wherever there is a FEN, and with the given Id when
 * the record needs a new one.
 */
export function tidyTags(tags: readonly Tag[], newId?: string): Tag[] {
  let tidy: Tag[] = tags.map(({ name, value }) => ({ name, value }));
  if (newId !== undefined) tidy = [{ name: 'Id', value: newId }, ...tidy.filter((tag) => tag.name !== 'Id')];
  if (tidy.some((tag) => tag.name === 'FEN')) {
    const setUp = tidy.find((tag) => tag.name === 'SetUp');
    if (setUp) setUp.value = '1';
    else tidy.push({ name: 'SetUp', value: '1' });
  }
  return inAgreedOrder(tidy);
}
