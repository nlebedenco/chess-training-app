// What a device remembers about its data store, in the browser's own storage:
// which store, the token for it, and this device's label. Typed in once per
// device; the token is sent only to the store's provider.

import { GitHubProvider } from '../../core/store/github.ts';
import type { Provider } from '../../core/store/provider.ts';

export interface Connection {
  /** `sample` exists only when the app is served for development: a made-up store kept in this browser. */
  provider: 'github' | 'sample';
  /** Owner and name, such as nlebedenco/chess-training-data. */
  repository: string;
  token: string;
  /** This device's label, used in the record and in commit authors. */
  label: string;
}

/** Settings that belong to the device, not to the data store. */
export interface DeviceSettings {
  /** Whether set files no session needs yet are fetched in the background. */
  backgroundSets: boolean;
  /** Whether Find square says the square's name aloud. */
  voice: boolean;
  /** Whether a piece can be dragged to its square. Off, a move is two taps: the piece, then the square. */
  dragPieces: boolean;
  /** Whether the squares a picked piece may go to are marked. */
  showLegalMoves: boolean;
  /** Whether moves are written with the pieces' symbols instead of their English initials. */
  figurines: boolean;
  /** Whether the end of a drill is signaled with a sound and a vibration. */
  signals: boolean;
}

const CONNECTION = 'chess-training.connection';
const SETTINGS = 'chess-training.settings';
const DEFAULTS: DeviceSettings = { backgroundSets: true, voice: false, dragPieces: false, showLegalMoves: false, figurines: false, signals: true };

/** The name of the device's database. */
export const DEVICE_DATABASE = 'chess-training';

/** Whether the made-up store is offered: only when the app is served for development. */
export const SAMPLE_STORE = import.meta.env.DEV;

function load<T>(key: string): T | undefined {
  try {
    const saved = localStorage.getItem(key);
    return saved === null ? undefined : (JSON.parse(saved) as T);
  } catch {
    return undefined;
  }
}

export const savedConnection = (): Connection | undefined => load<Connection>(CONNECTION);
export const saveConnection = (connection: Connection): void => localStorage.setItem(CONNECTION, JSON.stringify(connection));
export const forgetConnection = (): void => localStorage.removeItem(CONNECTION);

export const deviceSettings = (): DeviceSettings => ({ ...DEFAULTS, ...load<Partial<DeviceSettings>>(SETTINGS) });
export const saveDeviceSettings = (settings: DeviceSettings): void => localStorage.setItem(SETTINGS, JSON.stringify(settings));

export async function providerFor(connection: Pick<Connection, 'provider' | 'repository' | 'token'>): Promise<Provider> {
  if (connection.provider === 'sample' && import.meta.env.DEV) {
    return (await import('./sampleStore.ts')).sampleProvider();
  }
  return new GitHubProvider(connection.repository, connection.token);
}
