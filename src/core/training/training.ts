// Training as the screens use it: the record lines this device holds, the
// state that follows from them, and the one way an answer gets into the record.

import type { Config } from '../config/schema.ts';
import { rowsByName } from '../record/csv.ts';
import {
  ATTEMPT_COLUMNS,
  SESSION_COLUMNS,
  VISION_COLUMNS,
  addDays,
  attemptsPath,
  dayOf,
  formatLine,
  sessionsPath,
  visionPath,
} from '../record/files.ts';
import type { AttemptLine, SessionLine, VisionLine } from '../record/files.ts';
import { applyAttempt, applySession, applyVision, emptyState, replay, rulesOf } from '../state/state.ts';
import type { Rules, TrainingState } from '../state/state.ts';
import type { DataStore } from '../store/dataStore.ts';

/** What a drill reports about an attempt; the time, the day and the device are added here. */
export type AttemptFields = Omit<AttemptLine, 'time' | 'day' | 'device'> & { time?: string };
export type VisionFields = Omit<VisionLine, 'day' | 'device'>;

export interface TrainingOptions {
  store: DataStore;
  /** This device's label, written into every line. */
  label: string;
  now?: () => Date;
  random?: () => number;
  /** How many days of the record the device holds. */
  recordDays?: number;
}

export class Training {
  readonly store: DataStore;
  readonly label: string;
  readonly now: () => Date;
  readonly random: () => number;
  state: TrainingState = emptyState();
  /** The record lines of the last weeks, each list in time order. */
  attempts: AttemptLine[] = [];
  vision: VisionLine[] = [];
  sessions: SessionLine[] = [];
  /** Whether the record was read at least once. */
  loaded = false;
  /** Counts up with every change, for screens that follow it. */
  revision = 0;

  private readonly recordDays: number;
  private readonly listeners = new Set<() => void>();
  private rules: Rules | undefined;
  private rulesFor: Config | undefined;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(options: TrainingOptions) {
    this.store = options.store;
    this.label = options.label;
    this.now = options.now ?? (() => new Date());
    this.random = options.random ?? Math.random;
    this.recordDays = options.recordDays ?? 30;
  }

  get config(): Config | undefined {
    return this.store.state.config;
  }

  today(): string {
    return dayOf(this.now());
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Reads the record files the device holds and works out the state from them. */
  load(): Promise<void> {
    return this.inTurn(() => this.read());
  }

  private async read(): Promise<void> {
    const rules = this.currentRules();
    if (!rules) return;
    const today = this.today();
    const attempts: AttemptLine[] = [];
    const vision: VisionLine[] = [];
    const sessions: SessionLine[] = [];
    const months = new Set<string>();
    for (let back = this.recordDays; back >= 0; back--) {
      const day = addDays(today, -back);
      months.add(sessionsPath(day));
      const [attemptText, visionText] = await Promise.all([this.store.read(attemptsPath(day)), this.store.read(visionPath(day))]);
      if (attemptText !== undefined) attempts.push(...rowsByName(attemptText, ATTEMPT_COLUMNS));
      if (visionText !== undefined) vision.push(...rowsByName(visionText, VISION_COLUMNS));
    }
    for (const path of months) {
      const text = await this.store.read(path);
      if (text !== undefined) sessions.push(...rowsByName(text, SESSION_COLUMNS));
    }
    const byTime = <T extends { time: string }>(lines: T[]): T[] => lines.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    this.attempts = byTime(attempts);
    this.vision = byTime(vision);
    this.sessions = sessions.sort((a, b) => (a.started < b.started ? -1 : a.started > b.started ? 1 : 0));
    this.state = replay(this, rules);
    this.loaded = true;
    this.changed();
  }

  /** Records an attempt on a position: on the device at once, in the store with the push that follows. */
  attempt(fields: AttemptFields, message: string): Promise<AttemptLine> {
    return this.inTurn(() => this.writeAttempt(fields, message));
  }

  private async writeAttempt(fields: AttemptFields, message: string): Promise<AttemptLine> {
    const rules = this.currentRules();
    if (!rules) throw new Error('the config is not loaded');
    const time = fields.time ?? this.now().toISOString();
    const day = this.today();
    const line: AttemptLine = { ...fields, time, day, device: this.label };
    await this.store.addLine(attemptsPath(day), formatLine(ATTEMPT_COLUMNS, line), `${day} ${message}`);
    this.attempts.push(line);
    applyAttempt(this.state, line, rules);
    this.changed();
    void this.store.push();
    return line;
  }

  /** Records the answers of a Vision run or one knight route. */
  visionAnswers(answers: readonly VisionFields[], message: string): Promise<void> {
    return this.inTurn(() => this.writeVision(answers, message));
  }

  private async writeVision(answers: readonly VisionFields[], message: string): Promise<void> {
    const rules = this.currentRules();
    if (!rules) throw new Error('the config is not loaded');
    const day = this.today();
    for (const fields of answers) {
      const line: VisionLine = { ...fields, day, device: this.label };
      await this.store.addLine(visionPath(day), formatLine(VISION_COLUMNS, line), `${day} ${message}`);
      this.vision.push(line);
      applyVision(this.state, line, rules);
    }
    this.changed();
    void this.store.push();
  }

  /** Writes a line of the session file, or puts it in place of the same line written earlier. */
  sessionLine(line: SessionLine, message: string): Promise<void> {
    return this.inTurn(() => this.writeSession(line, message));
  }

  private async writeSession(line: SessionLine, message: string): Promise<void> {
    const rules = this.currentRules();
    if (!rules) throw new Error('the config is not loaded');
    await this.store.addLine(sessionsPath(line.day), formatLine(SESSION_COLUMNS, line), `${line.day} ${message}`);
    const same = (other: SessionLine) =>
      other.day === line.day && other.session === line.session && other.block === line.block && other.started === line.started && other.device === line.device;
    const at = this.sessions.findIndex(same);
    if (at >= 0) this.sessions[at] = line;
    else this.sessions.push(line);
    applySession(this.state, line, rules);
    this.changed();
  }

  private currentRules(): Rules | undefined {
    const { config } = this;
    if (!config) return undefined;
    if (this.rulesFor !== config) {
      this.rules = rulesOf(config);
      this.rulesFor = config;
    }
    return this.rules;
  }

  /** Reading and writing take turns, so that a read never misses a line being written. */
  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private changed(): void {
    this.revision += 1;
    for (const listener of this.listeners) listener();
  }
}
