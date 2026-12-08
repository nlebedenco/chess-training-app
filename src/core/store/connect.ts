// Connecting a device to a data store: the check made before anything is
// saved, and the device's label.

import { CONFIG_FILES } from '../config/schema.ts';
import { isStoreError } from './provider.ts';
import type { Provider } from './provider.ts';

/**
 * A token as it was typed or pasted, without what a keyboard or a paste adds
 * to it: spaces and line breaks, anywhere in it, and characters that cannot
 * be seen.
 */
export const cleanToken = (token: string): string => token.replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, '');

/**
 * Reads the store with the token and confirms that the token may write to it
 * and that the config files are there. Returns what is wrong, in words for the
 * connect screen, or undefined when the store can be used.
 */
export async function checkStore(provider: Provider): Promise<string | undefined> {
  try {
    const head = await provider.head();
    if (!(await provider.canWrite())) {
      return 'The token can read this repository but not write to it. It needs the permission "Contents: read and write".';
    }
    const root = await provider.list(head.root);
    const config = root.find((entry) => entry.folder && entry.name === 'config');
    const present = new Set(config ? (await provider.list(config.fingerprint)).filter((entry) => !entry.folder).map((entry) => `config/${entry.name}`) : []);
    const missing = Object.values(CONFIG_FILES).filter((path) => !present.has(path));
    if (missing.length > 0) {
      return `This repository is not a data store yet: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing.`;
    }
    return undefined;
  } catch (error) {
    if (!isStoreError(error)) throw error;
    switch (error.kind) {
      case 'not-found':
        return 'No such repository, or the token is not allowed to see it. Check the owner and name, and that the token was made for this repository.';
      case 'token':
        return `The token was rejected. ${error.hint ?? 'It may be mistyped, expired or revoked. Look for characters that are easily taken for one another: O and 0, and I, l and 1.'}`;
      case 'empty':
        return 'The repository is empty. Push the config files to it first.';
      case 'no-write':
        return 'The token is not allowed to read this repository. It needs the permission "Contents: read and write".';
      case 'offline':
        return 'The data store cannot be reached. Check the connection and try again.';
      case 'slow-down':
        return 'The data store asked for fewer requests. Wait a few minutes and try again.';
      default:
        return `The data store could not be read: ${error.message}.`;
    }
  }
}

/** What a browser reveals about its device. */
export interface DeviceHints {
  userAgent: string;
  /** Touch points the screen reports; an iPad that calls itself a Mac is told apart by them. */
  maxTouchPoints?: number;
}

/** A first guess at the device's label: the phone or tablet model, or the operating system followed by "PC". */
export function guessLabel(hints: DeviceHints): string {
  const agent = hints.userAgent;
  if (/iPhone|iPod/.test(agent)) return 'iPhone';
  if (/iPad/.test(agent) || (/Macintosh/.test(agent) && (hints.maxTouchPoints ?? 0) > 1)) return 'iPad';
  if (/Android/.test(agent)) {
    // "Android 14; Pixel 9" names the model; newer browsers put a bare "K" there, which says nothing.
    const model = /Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(agent)?.[1]?.trim();
    if (model && model.length > 1 && !/^(?:K|wv|Mobile|Tablet)$/i.test(model)) return model;
    return /Mobile/.test(agent) ? 'Android phone' : 'Android tablet';
  }
  if (/Windows/.test(agent)) return 'Windows PC';
  if (/Macintosh|Mac OS X/.test(agent)) return 'Mac';
  if (/Linux|X11|CrOS/.test(agent)) return 'Linux PC';
  return 'Device';
}

/** The label itself if no other device uses it, otherwise the label with the first free number: iPhone 2. */
export function freeLabel(label: string, used: ReadonlySet<string>): string {
  if (!used.has(label)) return label;
  for (let number = 2; ; number++) {
    if (!used.has(`${label} ${number}`)) return `${label} ${number}`;
  }
}

/** What is wrong with a label, or undefined. A label goes into the record's lines, so it may not break them. */
export function labelProblem(label: string, used: ReadonlySet<string>): string | undefined {
  const trimmed = label.trim();
  if (trimmed === '') return 'Give this device a label.';
  if (trimmed.length > 30) return 'A label has at most 30 characters.';
  if (/[",\r\n()]/.test(trimmed)) return 'A label has no commas, quotes or brackets.';
  if (used.has(trimmed)) return `Another device in the record is already called ${trimmed}. Labels must differ.`;
  return undefined;
}
