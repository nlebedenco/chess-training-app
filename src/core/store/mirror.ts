// The device's copy of the data store. A pull compares the fingerprints the
// store lists with the ones the device holds, looks only into folders whose
// fingerprint changed, and downloads only files that changed. A normal start
// downloads nothing or one or two files, however many years of records exist.

import type { Device } from './device.ts';
import { fingerprintOf } from './provider.ts';
import type { Entry, Head, Provider } from './provider.ts';

interface FolderRecord {
  fingerprint: string;
  entries: Entry[];
}

interface FileRecord {
  fingerprint: string;
  /** Left out for files whose text is not kept: set files, which are read into positions. */
  text?: string;
}

export interface PullOptions {
  /** Whether a folder is looked into at all. Paths have forward slashes and no leading one. */
  folder(path: string): boolean;
  /** Whether a file is downloaded when it is new or changed. */
  file(path: string): boolean;
  /**
   * Takes a downloaded file whose text the mirror should not keep. Returns false
   * to leave the file as not downloaded, so that the next pull offers it again.
   */
  take?(path: string, text: string, fingerprint: string): Promise<boolean | void>;
  /** Told when a file the device held is gone from the store. */
  gone?(path: string): Promise<void>;
}

export interface PullResult {
  head: Head;
  /** Files downloaded by this pull. */
  fetched: string[];
  /** Files that were on the device and are no longer in the store. */
  removed: string[];
}

const join = (folder: string, name: string): string => (folder === '' ? name : `${folder}/${name}`);

/** How many files are downloaded at the same time. */
const AT_ONCE = 4;

export class Mirror {
  private readonly device: Device;
  private readonly provider: Provider;

  constructor(device: Device, provider: Provider) {
    this.device = device;
    this.provider = provider;
  }

  /** The state of the store as this device last saw or wrote it. */
  head(): Promise<Head | undefined> {
    return this.device.get<Head>('meta', 'head');
  }

  /** The text of a file kept on the device. */
  async read(path: string): Promise<string | undefined> {
    return (await this.device.get<FileRecord>('files', path))?.text;
  }

  /** The fingerprint of a file as the device holds it. */
  async fingerprint(path: string): Promise<string | undefined> {
    return (await this.device.get<FileRecord>('files', path))?.fingerprint;
  }

  /** A folder's files and folders as last listed; undefined when the device never looked into it. */
  async listing(folder: string): Promise<Entry[] | undefined> {
    return (await this.device.get<FolderRecord>('folders', folder))?.entries;
  }

  /** Every file known under a folder from the listings held, whether downloaded or not. */
  async known(folder: string): Promise<string[]> {
    const found: string[] = [];
    const walk = async (path: string): Promise<void> => {
      for (const entry of (await this.listing(path)) ?? []) {
        if (entry.folder) await walk(join(path, entry.name));
        else found.push(join(path, entry.name));
      }
    };
    await walk(folder);
    return found;
  }

  /**
   * Every file under a folder that the device holds. A file this device itself committed is held before any
   * listing has it: the listings are those of the last pull.
   */
  held(folder: string): Promise<string[]> {
    return this.device.keys('files', `${folder}/`);
  }

  /** Brings the device's copy up to the store's current state, for the folders and files asked for. */
  async pull(options: PullOptions): Promise<PullResult> {
    const head = await this.provider.head();
    const wanted: { path: string; fingerprint: string }[] = [];
    const removed: string[] = [];

    const forget = async (path: string, folder: boolean): Promise<void> => {
      if (!folder) {
        if (await this.device.get('files', path)) {
          await this.device.delete('files', path);
          removed.push(path);
          await options.gone?.(path);
        }
        return;
      }
      for (const file of await this.device.keys('files', `${path}/`)) {
        await this.device.delete('files', file);
        removed.push(file);
        await options.gone?.(file);
      }
      await this.device.deletePrefix('folders', `${path}/`);
      await this.device.delete('folders', path);
    };

    const walk = async (path: string, fingerprint: string): Promise<void> => {
      let record = await this.device.get<FolderRecord>('folders', path);
      if (!record || record.fingerprint !== fingerprint) {
        const entries = await this.provider.list(fingerprint);
        for (const old of record?.entries ?? []) {
          const still = entries.find((entry) => entry.name === old.name);
          if (!still || still.folder !== old.folder) await forget(join(path, old.name), old.folder);
        }
        record = { fingerprint, entries };
        await this.device.put('folders', path, record);
      }
      for (const entry of record.entries) {
        const full = join(path, entry.name);
        if (entry.folder) {
          if (options.folder(full)) await walk(full, entry.fingerprint);
        } else if (options.file(full)) {
          const held = await this.device.get<FileRecord>('files', full);
          if (held?.fingerprint !== entry.fingerprint) wanted.push({ path: full, fingerprint: entry.fingerprint });
        }
      }
    };
    await walk('', head.root);

    const fetched: string[] = [];
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < wanted.length) {
        const item = wanted[next++]!;
        const text = await this.provider.fetch(item.fingerprint);
        if (options.take) {
          if ((await options.take(item.path, text, item.fingerprint)) === false) continue;
          await this.device.put('files', item.path, { fingerprint: item.fingerprint } satisfies FileRecord);
        } else {
          await this.device.put('files', item.path, { fingerprint: item.fingerprint, text } satisfies FileRecord);
        }
        fetched.push(item.path);
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, wanted.length) }, worker));

    await this.device.put('meta', 'head', head);
    return { head, fetched: fetched.sort(), removed };
  }

  /** Records what this device itself just committed, so that its own files are not downloaded again. */
  async wrote(head: Head, files: readonly { path: string; text: string }[]): Promise<void> {
    for (const file of files) {
      await this.device.put('files', file.path, { fingerprint: await fingerprintOf(file.text), text: file.text } satisfies FileRecord);
    }
    await this.device.put('meta', 'head', head);
  }

  /** Every file under the folders as the store has them at `head`, asked of the store itself: the device may not know all. */
  async filesAt(head: Head, folders: readonly string[]): Promise<string[]> {
    const found: string[] = [];
    const walk = async (path: string, fingerprint: string): Promise<void> => {
      for (const entry of await this.provider.list(fingerprint)) {
        const full = join(path, entry.name);
        const inside = folders.some((folder) => full.startsWith(`${folder}/`));
        if (!entry.folder) {
          if (inside) found.push(full);
        } else if (inside || folders.some((folder) => folder === full || folder.startsWith(`${full}/`))) {
          await walk(full, entry.fingerprint);
        }
      }
    };
    await walk('', head.root);
    return found.sort();
  }

  /** Forgets a folder with everything the device holds and knows of it. */
  async forgetFolder(path: string): Promise<void> {
    await this.device.deletePrefix('files', `${path}/`);
    await this.device.deletePrefix('folders', `${path}/`);
    await this.device.delete('folders', path);
  }

  /** Forgets that a file was downloaded, so that the next pull fetches it again. */
  async forget(path: string): Promise<void> {
    await this.device.delete('files', path);
  }
}
