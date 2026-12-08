// The app's connection to its data store, for every screen: whether a store
// is connected, its state, and the few things a screen may ask of it.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { checkStore, cleanToken, labelProblem } from '../../core/store/connect.ts';
import { DataStore } from '../../core/store/dataStore.ts';
import type { StoreState } from '../../core/store/dataStore.ts';
import { isStoreError } from '../../core/store/provider.ts';
import { DEVICE_DATABASE, deviceSettings, forgetConnection, providerFor, saveConnection, saveDeviceSettings, savedConnection } from './connection.ts';
import type { Connection, DeviceSettings } from './connection.ts';
import { BrowserDevice } from './indexedDb.ts';
import { backgroundSetReader } from './setReader.ts';

export interface StoreApi {
  /** `starting` until the device's own storage was read. */
  phase: 'starting' | 'disconnected' | 'connected';
  connection?: Connection;
  store?: DataStore;
  state?: StoreState;
  settings: DeviceSettings;
  /** Checks the store and, if it can be used, connects this device. Returns what is wrong otherwise. */
  connect(connection: Connection): Promise<string | undefined>;
  /** Puts a new token in place of a rejected one. Returns what is wrong otherwise. */
  replaceToken(token: string): Promise<string | undefined>;
  /**
   * Forgets the token and removes the device's copy of the data. What is not
   * pushed yet is pushed first; if that fails, nothing is removed and the number
   * of changes that would be lost is returned, unless `evenIfLost` is set.
   */
  disconnect(evenIfLost?: boolean): Promise<number>;
  /** Pulls and pushes now. With `allSets`, every set file is fetched whatever the device's setting. */
  sync(allSets?: boolean): Promise<void>;
  changeSettings(settings: DeviceSettings): void;
}

const StoreContext = createContext<StoreApi | undefined>(undefined);

export function useStore(): StoreApi {
  const api = useContext(StoreContext);
  if (!api) throw new Error('useStore is used outside StoreProvider');
  return api;
}

interface Open {
  connection: Connection;
  device: BrowserDevice;
  store: DataStore;
}

const readSet = backgroundSetReader();

async function openStore(connection: Connection): Promise<Open> {
  const device = await BrowserDevice.open(DEVICE_DATABASE);
  const store = new DataStore({ device, provider: await providerFor(connection), label: connection.label, readSet });
  await store.open();
  return { connection, device, store };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<StoreApi['phase']>('starting');
  const [open, setOpen] = useState<Open>();
  const [state, setState] = useState<StoreState>();
  const [settings, setSettings] = useState(deviceSettings);
  const current = useRef<Open>(undefined);
  const settingsNow = useRef(settings);
  settingsNow.current = settings;

  const adopt = useCallback((next: Open | undefined) => {
    current.current = next;
    setOpen(next);
    setState(next?.store.state);
    setPhase(next ? 'connected' : 'disconnected');
  }, []);

  const sync = useCallback(async (allSets = false) => {
    const store = current.current?.store;
    if (store) await store.sync(allSets || settingsNow.current.backgroundSets ? 'all' : 'none');
  }, []);

  // At the start: the device's own copy first, so that the app works offline, then the store.
  useEffect(() => {
    let canceled = false;
    const saved = savedConnection();
    if (!saved) {
      setPhase('disconnected');
      return;
    }
    void openStore(saved).then((opened) => {
      if (canceled) return;
      adopt(opened);
      void sync();
    });
    return () => {
      canceled = true;
    };
  }, [adopt, sync]);

  useEffect(() => {
    if (!open) return;
    return open.store.subscribe(() => setState(open.store.state));
  }, [open]);

  // Back online, or the app is leaving the foreground: try to send what is waiting.
  useEffect(() => {
    const online = () => void sync();
    const hidden = () => {
      if (document.visibilityState === 'hidden' && (current.current?.store.state.waiting ?? 0) > 0) void current.current?.store.push();
    };
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [sync]);

  const api = useMemo<StoreApi>(
    () => ({
      phase,
      ...(open ? { connection: open.connection, store: open.store } : {}),
      ...(state ? { state } : {}),
      settings,

      async connect(connection) {
        const details = { ...connection, repository: connection.repository.trim(), token: cleanToken(connection.token), label: connection.label.trim() };
        try {
          const problem = await checkStore(await providerFor(details));
          if (problem) return problem;
          const opened = await openStore(details);
          // The record says which labels other devices use; a device is connected only with a label of its own.
          await opened.store.sync('none');
          const used = labelProblem(details.label, await opened.store.labels());
          if (used || opened.store.state.problem) {
            await opened.device.clear();
            opened.device.close();
            return used ?? 'The data store could not be read. Check the connection and try again.';
          }
          saveConnection(details);
          adopt(opened);
          void sync();
          return undefined;
        } catch (error) {
          return isStoreError(error) ? error.message : `The device's storage could not be used: ${error instanceof Error ? error.message : String(error)}.`;
        }
      },

      async replaceToken(token) {
        const now = current.current;
        if (!now) return 'No data store is connected.';
        const connection = { ...now.connection, token: cleanToken(token) };
        const problem = await checkStore(await providerFor(connection));
        if (problem) return problem;
        now.device.close();
        saveConnection(connection);
        adopt(await openStore(connection));
        void sync();
        return undefined;
      },

      async disconnect(evenIfLost = false) {
        const now = current.current;
        if (!now) return 0;
        if (now.store.state.waiting > 0 && !evenIfLost) {
          await now.store.push();
          if (now.store.state.waiting > 0) return now.store.state.waiting;
        }
        await now.device.clear();
        now.device.close();
        forgetConnection();
        adopt(undefined);
        return 0;
      },

      sync,

      changeSettings(next) {
        saveDeviceSettings(next);
        setSettings(next);
      },
    }),
    [phase, open, state, settings, adopt, sync],
  );

  return <StoreContext.Provider value={api}>{children}</StoreContext.Provider>;
}
