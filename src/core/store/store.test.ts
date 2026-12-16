import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addRating, changeRating, removeRating } from '../progress/ratings.ts';
import { attemptsPath, formatLine, ATTEMPT_COLUMNS, RATINGS_PATH, RESET_PATH, sessionsPath, SESSION_COLUMNS } from '../record/files.ts';
import type { AttemptLine, SessionLine } from '../record/files.ts';
import { checkStore, freeLabel, guessLabel, labelProblem } from './connect.ts';
import { DataStore } from './dataStore.ts';
import { MemoryDevice } from './device.ts';
import { GitHubProvider } from './github.ts';
import { MemoryProvider } from './memoryProvider.ts';
import { Mirror } from './mirror.ts';
import { fingerprintOf } from './provider.ts';

/** The made-up data store of the app repo, as a map of path to text. */
function sampleFiles(): Record<string, string> {
  const root = join(import.meta.dirname, '../../../sample-data');
  const files: Record<string, string> = {};
  const walk = (folder: string, prefix: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(join(folder, entry.name), path);
      else files[path] = readFileSync(join(folder, entry.name), 'utf8').replaceAll('\r\n', '\n');
    }
  };
  walk(root, '');
  return files;
}

const NOW = new Date(2026, 11, 7, 18, 0, 0);
const DAY = '2026-12-07';

const attempt = (time: string, item: string, device: string, result = 'right'): string =>
  formatLine(ATTEMPT_COLUMNS, { time, day: DAY, block: 'mates1', kind: 'new', set: 'mates-in-1/1-sample.pgn', item, form: '', result, grade: 'good', ms: '5000', moves: '', par: '', rating: '', rd: '', note: '', device } satisfies AttemptLine);

function open(provider: MemoryProvider, label = 'PC', device = new MemoryDevice()): DataStore {
  return new DataStore({ device, provider, label, now: () => NOW });
}

describe('fingerprints', () => {
  it('are the ones git gives a file', async () => {
    // `git hash-object` of a file holding "hello\n".
    expect(await fingerprintOf('hello\n')).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
    expect(await fingerprintOf('')).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
  });
});

describe('the device copy', () => {
  it('downloads only what changed, and looks only into folders that changed', async () => {
    const provider = new MemoryProvider({ 'config/a.yaml': 'a: 1\n', 'config/b.yaml': 'b: 1\n', 'log/x/1.csv': 'one\n', 'log/y/2.csv': 'two\n' });
    const mirror = new Mirror(new MemoryDevice(), provider);
    const everything = { folder: () => true, file: () => true };

    const first = await mirror.pull(everything);
    expect(first.fetched).toEqual(['config/a.yaml', 'config/b.yaml', 'log/x/1.csv', 'log/y/2.csv']);
    expect(provider.requests.list).toBe(5); // the root, config, log, log/x, log/y

    provider.requests.list = provider.requests.fetch = 0;
    await mirror.pull(everything);
    expect(provider.requests).toMatchObject({ list: 0, fetch: 0 });

    await provider.write({ 'log/y/2.csv': 'two\nthree\n' });
    const third = await mirror.pull(everything);
    expect(third.fetched).toEqual(['log/y/2.csv']);
    expect(provider.requests).toMatchObject({ list: 3, fetch: 1 }); // the root, log, log/y
    expect(await mirror.read('log/y/2.csv')).toBe('two\nthree\n');
  });

  it('downloads a file left out before once it is wanted, without listing again', async () => {
    const provider = new MemoryProvider({ 'sets/a.pgn': 'a', 'sets/b.pgn': 'b' });
    const mirror = new Mirror(new MemoryDevice(), provider);
    await mirror.pull({ folder: () => true, file: (path) => path === 'sets/a.pgn' });
    expect(await mirror.known('sets')).toEqual(['sets/a.pgn', 'sets/b.pgn']);
    provider.requests.list = 0;
    const second = await mirror.pull({ folder: () => true, file: () => true });
    expect(second.fetched).toEqual(['sets/b.pgn']);
    expect(provider.requests.list).toBe(0);
  });

  it('drops what is gone from the store', async () => {
    const provider = new MemoryProvider({ 'sets/a.pgn': 'a', 'sets/old/b.pgn': 'b', 'keep.txt': 'k' });
    const mirror = new Mirror(new MemoryDevice(), provider);
    const everything = { folder: () => true, file: () => true };
    await mirror.pull(everything);
    await provider.write({ 'sets/a.pgn': undefined, 'sets/old/b.pgn': undefined });
    const pulled = await mirror.pull(everything);
    expect(pulled.removed.sort()).toEqual(['sets/a.pgn', 'sets/old/b.pgn']);
    expect(await mirror.read('sets/a.pgn')).toBeUndefined();
    expect(await mirror.read('keep.txt')).toBe('k');
  });
});

describe('the data store', () => {
  it('reads the config and every set file of the sample store', async () => {
    const store = open(new MemoryProvider(sampleFiles()));
    await store.open();
    await store.sync();
    expect(store.state.problem).toBeUndefined();
    expect(store.state.format).toBe('ok');
    expect(store.state.config?.routine.mates1.target_seconds).toBe(10);
    expect(store.state.sets).toEqual({ known: 16, read: 16 });
    expect((await store.sets()).reduce((sum, set) => sum + set.usable, 0)).toBe(35);
    expect(await store.findings()).toEqual([]);

    const mates = await store.positions('mates-in-1/1-sample.pgn');
    expect(mates.map((position) => position.number)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(await store.position(mates[2]!.id)).toEqual(mates[2]);
  });

  it('starts from the device alone when the store cannot be reached', async () => {
    const provider = new MemoryProvider(sampleFiles());
    const device = new MemoryDevice();
    await open(provider, 'PC', device).sync();

    provider.offline = true;
    const again = open(provider, 'PC', device);
    await again.open();
    expect(again.state.config).toBeDefined();
    expect((await again.positions('mates-in-2/1-sample.pgn')).length).toBe(4);
    await again.sync();
    expect(again.state.problem).toBe('offline');
    expect(again.state.config).toBeDefined();
  });

  it('reports a record with an error and does not use it', async () => {
    const files = sampleFiles();
    files['sets/mates-in-1/1-sample.pgn'] = files['sets/mates-in-1/1-sample.pgn']!.replace(/\[FEN "[^"]*"\]/, '[FEN "not a position"]');
    files['sets/notes.txt'] = 'not a set';
    const provider = new MemoryProvider(files);
    const device = new MemoryDevice();
    const store = open(provider, 'PC', device);
    await store.sync();
    const findings = await store.findings();
    expect(findings).toHaveLength(2);
    expect(store.state.setErrors).toBe(2);
    expect(findings.map((finding) => finding.path)).toContain('sets/notes.txt');
    expect(findings.map((finding) => finding.path)).toContain('sets/mates-in-1/1-sample.pgn');
    const set = (await store.sets()).find((one) => one.path === 'mates-in-1/1-sample.pgn')!;
    expect(set.usable).toBe(set.entries.length - 1);

    // The count is kept for the next start, and goes down as the files are put right.
    const later = open(provider, 'PC', device);
    await later.open();
    expect(later.state.setErrors).toBe(2);
    await provider.write({ 'sets/notes.txt': undefined });
    await later.sync();
    expect(later.state.setErrors).toBe(1);
    await provider.write({ 'sets/mates-in-1/1-sample.pgn': sampleFiles()['sets/mates-in-1/1-sample.pgn']! });
    await later.sync();
    expect(later.state.setErrors).toBe(0);
  });

  it('reads a set file again only when it changed', async () => {
    const provider = new MemoryProvider(sampleFiles());
    const read: string[] = [];
    const store = new DataStore({
      device: new MemoryDevice(),
      provider,
      label: 'PC',
      now: () => NOW,
      readSet: async (path, text, rules) => {
        read.push(path);
        const { readSetFile } = await import('../sets/readSet.ts');
        return readSetFile(path, text, { themes: new Set(rules.themes), ratingRangeWidth: rules.ratingRangeWidth }, { quick: true });
      },
    });
    await store.sync();
    expect(read.length).toBe(16);
    read.length = 0;
    await store.sync();
    expect(read).toEqual([]);

    const changed = provider.files.get('sets/openings/1-sample.pgn')! + '\n';
    await provider.write({ 'sets/openings/1-sample.pgn': changed });
    await store.sync();
    expect(read).toEqual(['openings/1-sample.pgn']);
  });

  it('reads a set file again when an earlier version of the app read it', async () => {
    const provider = new MemoryProvider(sampleFiles());
    const device = new MemoryDevice();
    const path = 'mates-in-1/1-sample.pgn';
    const before = new DataStore({ device, provider, label: 'PC', now: () => NOW });
    await before.sync();
    // As an app left it that did not know the layout: the key has no reading, the file is reported and nothing is usable.
    const held = (await device.get<{ rules: string }>('sets', path))!;
    const finding = { level: 'error', path: `sets/${path}`, message: 'left by an earlier version' };
    await device.put('sets', path, { ...held, rules: held.rules.slice(held.rules.indexOf('|') + 1), findings: [finding], usable: 0 });

    const after = new DataStore({ device, provider, label: 'PC', now: () => NOW });
    expect((await after.findings()).map((found) => found.message)).toContain(finding.message);
    await after.sync();
    expect((await after.findings()).map((found) => found.message)).not.toContain(finding.message);
    expect((await after.sets()).find((set) => set.path === path)!.usable).toBeGreaterThan(0);
  });

  it('reads the set files with an error again when asked to', async () => {
    const files = sampleFiles();
    files['sets/mates-in-1/1-sample.pgn'] = files['sets/mates-in-1/1-sample.pgn']!.replace(/\[FEN "[^"]*"\]/, '[FEN "not a position"]');
    const read: string[] = [];
    const store = new DataStore({
      device: new MemoryDevice(),
      provider: new MemoryProvider(files),
      label: 'PC',
      now: () => NOW,
      readSet: async (path, text, rules) => {
        read.push(path);
        const { readSetFile } = await import('../sets/readSet.ts');
        return readSetFile(path, text, { themes: new Set(rules.themes), ratingRangeWidth: rules.ratingRangeWidth }, { quick: true });
      },
    });
    await store.sync();
    read.length = 0;
    await store.sync();
    expect(read).toEqual([]);
    await store.sync('all', { errorsAgain: true });
    expect(read).toEqual(['mates-in-1/1-sample.pgn']);
  });

  it('pushes what is waiting in one commit, under the app’s own name', async () => {
    const provider = new MemoryProvider(sampleFiles());
    const store = open(provider, 'iPad');
    await store.sync();
    await store.addLine(attemptsPath(DAY), attempt('2026-12-07T18:21:40.000Z', 'a', 'iPad'), '2026-12-07 #1 Mate in 1: no. 1 right');
    await store.addLine(attemptsPath(DAY), attempt('2026-12-07T18:22:05.000Z', 'b', 'iPad'), '2026-12-07 #1 Mate in 1: no. 2 right');
    expect(store.state.waiting).toBe(2);
    // The device sees its own lines at once, before any push.
    expect((await store.read(attemptsPath(DAY)))!.trim().split('\n').length).toBe(3);

    await store.push();
    expect(store.state.waiting).toBe(0);
    const commit = provider.commits.at(-1)!;
    expect(commit.paths).toEqual(['log/attempts/2026-12/07.csv']);
    expect(commit.message).toBe('2026-12-07 #1 Mate in 1: no. 2 right (and 1 earlier)');
    expect(commit.author).toEqual({ name: 'Chess Training (iPad)', email: 'app@chess-training.invalid' });
    expect(provider.files.get('log/attempts/2026-12/07.csv')!.trim().split('\n').length).toBe(3);
  });

  it('keeps every line of both devices when both wrote', async () => {
    const provider = new MemoryProvider(sampleFiles());
    const pad = open(provider, 'iPad');
    const pc = open(provider, 'PC');
    await pad.sync();
    await pc.sync();

    await pad.addLine(attemptsPath(DAY), attempt('2026-12-07T18:00:02.000Z', 'b', 'iPad'), 'iPad second');
    await pad.push();
    // The PC does not know of the iPad's push: its own is refused, then merged and sent again.
    await pc.addLine(attemptsPath(DAY), attempt('2026-12-07T18:00:01.000Z', 'a', 'PC'), 'PC first');
    await pc.addLine(attemptsPath(DAY), attempt('2026-12-07T18:00:03.000Z', 'c', 'PC'), 'PC third');
    await pc.push();
    expect(pc.state.problem).toBeUndefined();
    expect(pc.state.waiting).toBe(0);

    const lines = provider.files.get('log/attempts/2026-12/07.csv')!.trim().split('\n');
    expect(lines.slice(1).map((line) => line.split(',')[5])).toEqual(['a', 'b', 'c']);

    // Pushing the same lines again, as after a lost answer from the store, adds nothing twice.
    await pc.addLine(attemptsPath(DAY), attempt('2026-12-07T18:00:03.000Z', 'c', 'PC'), 'PC third again');
    await pc.push();
    expect(provider.files.get('log/attempts/2026-12/07.csv')!.trim().split('\n').length).toBe(4);
  });

  it('keeps the game ratings entered on two devices', async () => {
    const provider = new MemoryProvider(sampleFiles());
    await provider.write({ [RATINGS_PATH]: 'date,rating\n2026-06-01,1480\n2026-09-02,1512\n' });
    const pad = open(provider, 'iPad');
    const pc = open(provider, 'PC');
    await pad.sync();
    await pc.sync();

    const before = (await pad.read(RATINGS_PATH))!;
    await pad.writeFile(RATINGS_PATH, addRating(before, { date: '2026-12-07', rating: 1530 }), 'Game rating added', before);
    await pad.push();
    // The PC does not know of the iPad's entry: it removes one of its own and corrects another.
    const was = (await pc.read(RATINGS_PATH))!;
    const removed = removeRating(was, { date: '2026-06-01', rating: 1480 });
    await pc.writeFile(RATINGS_PATH, removed, 'Game rating removed', was);
    await pc.writeFile(RATINGS_PATH, changeRating(removed, { date: '2026-09-02', rating: 1512 }, { date: '2026-09-03', rating: 1515 }), 'Game rating changed', removed);
    // The device sees its own changes at once.
    expect(await pc.read(RATINGS_PATH)).toBe('date,rating\n2026-09-03,1515\n');
    await pc.push();
    expect(pc.state.waiting).toBe(0);
    expect(provider.files.get(RATINGS_PATH)).toBe('date,rating\n2026-12-07,1530\n2026-09-03,1515\n');
  });

  it('replaces a device’s own session line and leaves the other device’s alone', async () => {
    const provider = new MemoryProvider(sampleFiles());
    const store = open(provider, 'PC');
    await store.sync();
    const line = (device: string, ended: string, block = 'mates1'): string =>
      formatLine(SESSION_COLUMNS, {
        day: DAY,
        session: '1',
        type: 'standard',
        length: '120',
        block,
        planned_s: '900',
        planned_items: '30',
        active_s: ended === '' ? '0' : '600',
        started: '2026-12-07T18:00:00.000Z',
        ended,
        items: '0',
        ended_by: ended === '' ? '' : 'time',
        device,
        app: '0.2.0',
      } satisfies SessionLine);
    await provider.write({ [sessionsPath(DAY)]: `${SESSION_COLUMNS.join(',')}\n${line('iPad', '')}\n` });
    await store.addLine(sessionsPath(DAY), line('PC', ''), 'opened');
    await store.addLine(sessionsPath(DAY), line('PC', '2026-12-07T18:10:00.000Z'), 'closed');
    await store.push();
    const lines = provider.files.get(sessionsPath(DAY))!.trim().split('\n');
    expect(lines.length).toBe(3);
    expect(lines.filter((text) => text.includes(',PC,'))).toEqual([line('PC', '2026-12-07T18:10:00.000Z')]);
    expect(await store.labels()).toEqual(new Set(['iPad', 'PC']));
  });

  it('keeps answers on the device while the store cannot be reached', async () => {
    const provider = new MemoryProvider(sampleFiles());
    const device = new MemoryDevice();
    const store = open(provider, 'PC', device);
    await store.sync();
    provider.offline = true;
    await store.addLine(attemptsPath(DAY), attempt('2026-12-07T18:00:01.000Z', 'a', 'PC'), 'first');
    await store.push();
    expect(store.state).toMatchObject({ waiting: 1, problem: 'offline' });

    // The app is closed and opened again: the answer is still waiting, and goes with the next push.
    const later = open(provider, 'PC', device);
    await later.open();
    expect(later.state.waiting).toBe(1);
    provider.offline = false;
    await later.sync();
    expect(later.state).toMatchObject({ waiting: 0, problem: undefined });
    expect(provider.files.has('log/attempts/2026-12/07.csv')).toBe(true);
  });

  it('erases the record and the checkpoint in one commit, and nothing else', async () => {
    const provider = new MemoryProvider({
      ...sampleFiles(),
      [attemptsPath('2025-03-04')]: 'an old day the device does not hold\n',
      'state/status.yaml': 'version: 1\n',
      'state/schedule/mates-in-1/1-sample.csv': 'item\n',
      [RATINGS_PATH]: 'date,rating,note\n2026-06-01,1480,\n',
      'log/removed.csv': 'day,item,set\n2026-12-01,x,mates-in-1/1-sample.pgn\n',
    });
    const kept = Object.keys(sampleFiles()).concat(RATINGS_PATH, 'log/removed.csv');
    const pc = open(provider);
    await pc.open();
    await pc.sync();
    await pc.addLine(attemptsPath(DAY), attempt('2026-12-07T17:00:00.000Z', 'a', 'PC'), 'one');
    await pc.push();
    await pc.addLine(attemptsPath(DAY), attempt('2026-12-07T17:01:00.000Z', 'b', 'PC'), 'not sent yet');
    const commits = provider.commits.length;

    await pc.resetRecord('Record reset');
    expect(pc.state).toMatchObject({ problem: undefined, waiting: 0 });
    expect(provider.commits).toHaveLength(commits + 1);
    expect([...provider.files.keys()].sort()).toEqual([...kept, RESET_PATH].sort());
    expect(provider.files.get(RESET_PATH)).toBe(`time,device\n${NOW.toISOString()},PC\n`);
    expect(await pc.read(attemptsPath(DAY))).toBeUndefined();
    expect(await pc.files('state')).toEqual([]);
    expect(await pc.recordMonths()).toEqual([]);

    // The record goes on from there, and a later sync does not erase it again.
    await pc.addLine(attemptsPath(DAY), attempt('2026-12-07T18:00:00.000Z', 'c', 'PC'), 'after');
    await pc.sync();
    expect(provider.files.get(attemptsPath(DAY))!.trim().split('\n')).toHaveLength(2);
    expect(await pc.read(attemptsPath(DAY))).toContain(',c,');
  });

  it('erases nothing while the store cannot be reached', async () => {
    const provider = new MemoryProvider(sampleFiles());
    const pc = open(provider);
    await pc.open();
    await pc.sync();
    await pc.addLine(attemptsPath(DAY), attempt('2026-12-07T17:00:00.000Z', 'a', 'PC'), 'one');
    provider.offline = true;
    await pc.resetRecord('Record reset');
    expect(pc.state).toMatchObject({ problem: 'offline', waiting: 1 });
    expect(await pc.read(attemptsPath(DAY))).toContain(',a,');
  });

  it('does not let another device bring the erased record back', async () => {
    const provider = new MemoryProvider(sampleFiles());
    const pc = open(provider);
    const phone = open(provider, 'iPhone');
    for (const device of [pc, phone]) {
      await device.open();
      await device.sync();
    }
    await phone.addLine(attemptsPath(DAY), attempt('2026-12-07T17:00:00.000Z', 'a', 'iPhone'), 'sent');
    await phone.push();
    await phone.addLine(attemptsPath(DAY), attempt('2026-12-07T17:01:00.000Z', 'b', 'iPhone'), 'not sent');
    await phone.writeFile('state/status.yaml', 'old\n', 'checkpoint');
    const limits = `${provider.files.get('config/blocks.yaml')!}# a change\n`;
    await phone.writeFile('config/blocks.yaml', limits, 'limits');
    await pc.resetRecord('Record reset');
    await pc.addLine(attemptsPath(DAY), attempt('2026-12-07T18:00:00.000Z', 'c', 'PC'), 'after');
    await pc.push();

    // The push is refused, the device finds the reset, and only its change to the config goes.
    await phone.push();
    expect(phone.state).toMatchObject({ problem: undefined, waiting: 0 });
    expect(provider.files.get(attemptsPath(DAY))!.trim().split('\n')).toHaveLength(2);
    expect(await phone.read(attemptsPath(DAY))).toBe(provider.files.get(attemptsPath(DAY)));
    expect(provider.files.has('state/status.yaml')).toBe(false);
    expect(provider.files.get('config/blocks.yaml')).toBe(limits);
  });

  it('keeps what others wrote after a reset when the connection fails just as a device learns of it', async () => {
    const provider = new MemoryProvider(sampleFiles());
    const pc = open(provider);
    const phone = open(provider, 'iPhone');
    for (const device of [pc, phone]) {
      await device.open();
      await device.sync();
    }
    await pc.resetRecord('Record reset');
    await pc.addLine(attemptsPath(DAY), attempt('2026-12-07T18:00:00.000Z', 'c', 'PC'), 'after');
    await pc.push();

    // The connection goes as soon as the phone has dropped its copy, before the new files are here.
    const stop = phone.subscribe(() => {
      if (phone.state.resets === 1) provider.offline = true;
    });
    await phone.sync();
    stop();
    expect(phone.state).toMatchObject({ problem: 'offline', resets: 1 });
    await phone.addLine(attemptsPath(DAY), attempt('2026-12-07T18:05:00.000Z', 'd', 'iPhone'), 'new');
    provider.offline = false;
    await phone.push();
    expect(phone.state).toMatchObject({ problem: undefined, waiting: 0, resets: 1 });
    expect(provider.files.get(attemptsPath(DAY))!.trim().split('\n')).toHaveLength(3);
  });

  it('lists a file it created itself all the while: waiting, pushed, and after the next pull', async () => {
    const path = 'state/schedule/mates-in-1/1-sample.csv';
    for (const how of ['push', 'sync'] as const) {
      const provider = new MemoryProvider(sampleFiles());
      const store = open(provider);
      await store.open();
      await store.sync();
      expect(await store.files('state')).toEqual([]);
      await store.writeFile(path, 'a,b\n1,2\n', 'Checkpoint');
      expect(await store.files('state')).toEqual([path]);
      // Its own commit is no pull: the listings are still those from before the file existed.
      if (how === 'push') await store.push();
      else await store.sync();
      expect(store.state.waiting).toBe(0);
      expect(await store.files('state')).toEqual([path]);
      await store.sync();
      expect(await store.files('state')).toEqual([path]);
    }
  });

  it('fetches the attempts of a month from before the days it keeps, once', async () => {
    const old = (day: string, item: string) => `${ATTEMPT_COLUMNS.join(',')}\n${attempt(`2026-09-${day}T18:00:00.000Z`, item, 'PC', 'wrong')}\n`;
    const provider = new MemoryProvider({ ...sampleFiles(), 'log/attempts/2026-09/03.csv': old('03', 'a'), 'log/attempts/2026-09/20.csv': old('20', 'b'), 'log/attempts/2026-08/11.csv': old('11', 'c'), 'log/attempts/2026-11/02.csv': old('02', 'd'), 'log/attempts/2026-11/20.csv': old('20', 'e') });
    const device = new MemoryDevice();
    const store = open(provider, 'PC', device);
    await store.open();
    await store.sync();
    expect(await store.recordMonths()).toEqual(['2026-08', '2026-09', '2026-11']);
    // The device keeps the last weeks only.
    expect(await store.read('log/attempts/2026-09/03.csv')).toBeUndefined();

    const month = await store.attemptsOfMonth('2026-09');
    expect(month!.map(([path, text]) => [path, text.trim().split('\n').length])).toEqual([['log/attempts/2026-09/03.csv', 2], ['log/attempts/2026-09/20.csv', 2]]);
    // The other month was left alone.
    expect(await store.read('log/attempts/2026-08/11.csv')).toBeUndefined();

    // A month the device holds the last days of is completed.
    expect(await store.read('log/attempts/2026-11/20.csv')).toBeDefined();
    expect(await store.read('log/attempts/2026-11/02.csv')).toBeUndefined();
    expect((await store.attemptsOfMonth('2026-11'))!.map(([path]) => path)).toEqual(['log/attempts/2026-11/02.csv', 'log/attempts/2026-11/20.csv']);

    // Kept from then on: no connection is needed for it again, but one is for a month not fetched yet.
    provider.offline = true;
    expect((await store.attemptsOfMonth('2026-09'))!.length).toBe(2);
    expect(await store.attemptsOfMonth('2026-08')).toBeUndefined();
    provider.offline = false;
    expect((await store.attemptsOfMonth('2026-08'))!.length).toBe(1);
    expect(store.state.problem).toBeUndefined();
  });

  it('refuses a store in a newer format and only reads one in an older format', async () => {
    const newer = sampleFiles();
    newer['config/profile.yaml'] = newer['config/profile.yaml']!.replace('format: 1', 'format: 2');
    const ahead = open(new MemoryProvider(newer));
    await ahead.sync();
    expect(ahead.state.format).toBe('app-older');
    expect(ahead.state.sets.read).toBe(0);

    const older = sampleFiles();
    older['config/profile.yaml'] = older['config/profile.yaml']!.replace('format: 1', 'format: 0');
    // Format 0 never existed; the schema asks for a number above 0, so the nearest older format is tested with the reader only.
    const behind = open(new MemoryProvider(older));
    await behind.sync();
    expect(behind.state.format).not.toBe('ok');
  });
});

describe('connecting', () => {
  it('accepts the sample store', async () => {
    expect(await checkStore(new MemoryProvider(sampleFiles()))).toBeUndefined();
  });

  it('gives each failure its own message', async () => {
    expect(await checkStore(new MemoryProvider())).toMatch(/empty/);
    const readOnly = new MemoryProvider(sampleFiles());
    readOnly.readOnly = true;
    expect(await checkStore(readOnly)).toMatch(/not write/);
    expect(await checkStore(new MemoryProvider({ 'README.md': '# data' }))).toMatch(/config\/routine\.yaml.*are missing/);
    const offline = new MemoryProvider(sampleFiles());
    offline.offline = true;
    expect(await checkStore(offline)).toMatch(/cannot be reached/);
  });

  it('guesses a label from what the browser reveals', () => {
    expect(guessLabel({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1' })).toBe('iPhone');
    expect(guessLabel({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', maxTouchPoints: 5 })).toBe('iPad');
    expect(guessLabel({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', maxTouchPoints: 0 })).toBe('Mac');
    expect(guessLabel({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 9) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36' })).toBe('Pixel 9');
    expect(guessLabel({ userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36' })).toBe('Android phone');
    expect(guessLabel({ userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/130.0 Safari/537.36' })).toBe('Android tablet');
    expect(guessLabel({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36' })).toBe('Windows PC');
    expect(guessLabel({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36' })).toBe('Linux PC');
  });

  it('keeps labels apart', () => {
    expect(freeLabel('iPhone', new Set(['iPad']))).toBe('iPhone');
    expect(freeLabel('iPhone', new Set(['iPhone', 'iPhone 2']))).toBe('iPhone 3');
    expect(labelProblem('iPad', new Set(['iPad']))).toMatch(/must differ/);
    expect(labelProblem('my, pad', new Set())).toMatch(/commas/);
    expect(labelProblem('Windows PC', new Set(['iPad']))).toBeUndefined();
  });
});

describe('the GitHub store', () => {
  type Call = { method: string; path: string; body: unknown; headers: Record<string, string> };

  function fake(answers: Record<string, { status?: number; body?: unknown; text?: string }>) {
    const calls: Call[] = [];
    const request = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace('https://api.github.com/repos/someone/data', '');
      const method = init?.method ?? 'GET';
      calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: init?.headers as Record<string, string> });
      const answer = answers[`${method} ${path}`];
      if (!answer) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      return new Response(answer.text ?? JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200 });
    }) as typeof fetch;
    return { calls, provider: new GitHubProvider('someone/data', 'the-token', request) };
  }

  const repo = { default_branch: 'main', size: 120, created_at: '2026-12-06T22:00:00Z' };
  const branch = { commit: { sha: 'c1', commit: { tree: { sha: 't1' }, committer: { date: '2026-12-07T10:00:00Z' } } } };

  it('asks for the default branch and reads its state, files and folders', async () => {
    const { calls, provider } = fake({
      'GET ': { body: repo },
      'GET /branches/main': { body: branch },
      'GET /git/trees/t1': { body: { truncated: false, tree: [{ path: 'config', type: 'tree', sha: 't2' }, { path: 'README.md', type: 'blob', sha: 'b1' }, { path: 'sub', type: 'commit', sha: 'x' }] } },
      'GET /git/blobs/b1': { text: '# data\n' },
    });
    expect(await provider.head()).toEqual({ commit: 'c1', root: 't1', date: '2026-12-07T10:00:00Z' });
    expect(await provider.list('t1')).toEqual([
      { name: 'config', folder: true, fingerprint: 't2' },
      { name: 'README.md', folder: false, fingerprint: 'b1' },
    ]);
    expect(await provider.fetch('b1')).toBe('# data\n');
    expect(calls[0]!.headers.Authorization).toBe('Bearer the-token');
    expect(calls.at(-1)!.headers.Accept).toBe('application/vnd.github.raw+json');
    expect(await provider.info()).toEqual({ sizeKb: 120, createdAt: '2026-12-06T22:00:00Z' });
  });

  it('commits in three requests and moves the branch without force', async () => {
    const { calls, provider } = fake({
      'GET ': { body: repo },
      'POST /git/trees': { status: 201, body: { sha: 't9' } },
      'POST /git/commits': { status: 201, body: { sha: 'c9' } },
      'PATCH /git/refs/heads/main': { body: {} },
    });
    const head = await provider.commit({ commit: 'c1', root: 't1', date: '' }, [{ path: 'log/a.csv', text: 'x\n' }], 'a message', { name: 'Chess Training (PC)', email: 'app@chess-training.invalid' });
    expect(head).toMatchObject({ commit: 'c9', root: 't9' });
    const [, tree, commit, ref] = calls;
    expect(tree!.body).toEqual({ base_tree: 't1', tree: [{ path: 'log/a.csv', mode: '100644', type: 'blob', content: 'x\n' }] });
    expect(commit!.body).toMatchObject({ message: 'a message', tree: 't9', parents: ['c1'], author: { name: 'Chess Training (PC)', email: 'app@chess-training.invalid' } });
    expect(ref!.body).toEqual({ sha: 'c9', force: false });
  });

  it('deletes a file by naming it without content', async () => {
    const { provider, calls } = fake({
      'GET ': { body: repo },
      'POST /git/trees': { status: 201, body: { sha: 't9' } },
      'POST /git/commits': { status: 201, body: { sha: 'c9' } },
      'PATCH /git/refs/heads/main': { body: {} },
    });
    await provider.commit({ commit: 'c1', root: 't1', date: '' }, [{ path: 'log/a.csv', text: undefined }], 'm', { name: 'n', email: 'e' });
    expect(calls[1]!.body).toEqual({ base_tree: 't1', tree: [{ path: 'log/a.csv', mode: '100644', type: 'blob', sha: null }] });
  });

  it('says when a commit was refused, the token rejected or the repo missing', async () => {
    const refused = fake({
      'GET ': { body: repo },
      'POST /git/trees': { status: 201, body: { sha: 't9' } },
      'POST /git/commits': { status: 201, body: { sha: 'c9' } },
      'PATCH /git/refs/heads/main': { status: 422, body: { message: 'Update is not a fast forward' } },
    });
    await expect(refused.provider.commit({ commit: 'c1', root: 't1', date: '' }, [], 'm', { name: 'n', email: 'e' })).rejects.toMatchObject({ kind: 'refused' });

    await expect(fake({ 'GET ': { status: 401, body: { message: 'Bad credentials' } } }).provider.head()).rejects.toMatchObject({ kind: 'token' });
    // The same answer for a token GitHub accepts when asked without a repository: the repository is what is wrong.
    const wrongName = fake({ 'GET ': { status: 401, body: { message: 'Bad credentials' } }, 'GET https://api.github.com/rate_limit': { body: {} } });
    await expect(wrongName.provider.head()).rejects.toMatchObject({ kind: 'not-found' });
    expect(wrongName.calls.at(-1)!.headers.Authorization).toBe('Bearer the-token');
    expect(await checkStore(wrongName.provider)).toMatch(/^No such repository/);
    await expect(fake({}).provider.head()).rejects.toMatchObject({ kind: 'not-found' });
    await expect(fake({ 'GET ': { body: repo } }).provider.head()).rejects.toMatchObject({ kind: 'empty' });
    expect(await fake({ 'POST /git/blobs': { status: 403, body: { message: 'Resource not accessible by personal access token' } } }).provider.canWrite()).toBe(false);
    expect(await fake({ 'POST /git/blobs': { status: 201, body: { sha: 'e69de29' } } }).provider.canWrite()).toBe(true);
  });
});
