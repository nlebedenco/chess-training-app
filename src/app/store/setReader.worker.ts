// Reads set files off the main thread: checking a large collection of mates
// takes seconds, and the screen must not freeze meanwhile.

import { readSetFile } from '../../core/sets/readSet.ts';
import type { SetRulesText } from '../../core/store/dataStore.ts';

export interface ReadRequest {
  id: number;
  path: string;
  text: string;
  rules: SetRulesText;
}

addEventListener('message', (event: MessageEvent<ReadRequest>) => {
  const { id, path, text, rules } = event.data;
  const read = readSetFile(path, text, { themes: new Set(rules.themes), ratingRangeWidth: rules.ratingRangeWidth }, { quick: true });
  postMessage({ id, read });
});
