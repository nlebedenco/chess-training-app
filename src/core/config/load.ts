// Reads the config files of a data store: YAML text in, checked values out,
// with every problem reported against the file and line it is on.

import { isMap, isNode, isScalar, isSeq, LineCounter, parseDocument } from 'yaml';
import type { Document } from 'yaml';
import type { Finding } from '../finding.ts';
import type { SetRules } from '../sets/checkRecord.ts';
import { CONFIG_FILES, CONFIG_SCHEMAS, DATA_FORMAT } from './schema.ts';
import type { Config } from './schema.ts';

type Path = readonly PropertyKey[];

export interface ConfigFile<K extends keyof Config> {
  /** Left out when the file has an error. */
  value?: Config[K];
  findings: Finding[];
}

/** Reads and checks one config file. */
export function readConfigFile<K extends keyof Config>(key: K, text: string): ConfigFile<K> {
  const path = CONFIG_FILES[key];
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, uniqueKeys: true, prettyErrors: false });
  const findings: Finding[] = [];
  const error = (message: string, line?: number) => findings.push({ level: 'error', path, line, message });

  for (const problem of doc.errors) error(problem.message, lineCounter.linePos(problem.pos[0]).line);
  if (findings.length > 0) return { findings };

  const parsed = CONFIG_SCHEMAS[key].safeParse(doc.toJS());
  if (parsed.success) return { value: parsed.data as Config[K], findings };

  const lineOf = (at: Path) => {
    const offset = offsetOf(doc, at);
    return offset === undefined ? undefined : lineCounter.linePos(offset).line;
  };
  for (const issue of parsed.error.issues) {
    if (issue.code === 'unrecognized_keys') {
      for (const unknown of issue.keys) {
        const at = [...issue.path, unknown];
        error(`${dotted(at)}: unknown setting`, lineOf(at));
      }
    } else if (issue.code === 'invalid_type' && issue.message.endsWith('received undefined')) {
      error(`${dotted(issue.path)}: missing`, lineOf(issue.path));
    } else {
      error(`${dotted(issue.path)}: ${issue.message.replace(/^Invalid input: /, '')}`, lineOf(issue.path));
    }
  }
  return { findings };
}

const dotted = (path: Path): string => (path.length === 0 ? 'the file' : path.map(String).join('.'));

/** Where a setting is in the file: its own key, or failing that the nearest setting around it. */
function offsetOf(doc: Document, path: Path): number | undefined {
  for (let length = path.length; length > 0; length--) {
    const parent = length === 1 ? doc.contents : doc.getIn(path.slice(0, length - 1), true);
    const last = path[length - 1];
    if (isMap(parent)) {
      const pair = parent.items.find((item) => isScalar(item.key) && item.key.value === last);
      if (pair && isNode(pair.key) && pair.key.range) return pair.key.range[0];
    } else if (isSeq(parent) && typeof last === 'number') {
      const item = parent.items[last];
      if (isNode(item) && item.range) return item.range[0];
    }
  }
  return doc.contents?.range?.[0];
}

export interface LoadedConfig {
  /** Left out when any of the four files is missing or has an error. */
  config?: Config;
  findings: Finding[];
}

/** Reads and checks all four config files. A file's text is left out when the file does not exist. */
export function loadConfig(texts: Partial<Record<keyof Config, string>>): LoadedConfig {
  const findings: Finding[] = [];
  const read = <K extends keyof Config>(key: K): Config[K] | undefined => {
    const text = texts[key];
    if (text === undefined) {
      findings.push({ level: 'error', path: CONFIG_FILES[key], message: 'the file is missing' });
      return undefined;
    }
    const file = readConfigFile(key, text);
    findings.push(...file.findings);
    return file.value;
  };

  const routine = read('routine');
  const blocks = read('blocks');
  const profile = read('profile');
  const scheduler = read('scheduler');

  if (profile && profile.format !== DATA_FORMAT) {
    findings.push({
      level: 'error',
      path: CONFIG_FILES.profile,
      message: `format: the data store has format ${profile.format}, and this version of the tools reads format ${DATA_FORMAT}`,
    });
  }
  if (routine && blocks && profile && scheduler && findings.length === 0) {
    return { config: { routine, blocks, profile, scheduler }, findings };
  }
  return { findings };
}

/** What the config says about set files. */
export const setRules = (config: Config): SetRules => ({
  themes: new Set(config.routine.sets.themes),
  ratingRangeWidth: config.routine.sets.rating_range_width,
});
