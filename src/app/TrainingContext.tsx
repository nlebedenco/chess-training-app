// Training for every screen: the record this device holds and the state that
// follows from it, read again whenever a sync brought something new.

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { withTables } from '../core/drills/endingTables.ts';
import { lichessTablebase } from '../core/drills/tablebase.ts';
import type { Tablebase } from '../core/drills/tablebase.ts';
import { Training } from '../core/training/training.ts';
import { useStore } from './store/StoreContext.tsx';
import { deviceTables } from './tables/endingTables.ts';

interface TrainingApi {
  training: Training | undefined;
  tablebase: Tablebase;
}

const TrainingContext = createContext<TrainingApi | undefined>(undefined);
// The endings small enough for it are answered from tables built on the device; the rest by the Lichess tablebase.
const tablebase = withTables(deviceTables(), lichessTablebase());
const never = () => () => undefined;

export function TrainingProvider({ children }: { children: ReactNode }) {
  const { store, connection, state } = useStore();
  const label = connection?.label;
  const training = useMemo(() => (store && label !== undefined ? new Training({ store, label }) : undefined), [store, label]);
  const config = state?.config;
  const synced = state?.synced;
  useEffect(() => {
    void training?.load();
  }, [training, config, synced]);
  const api = useMemo(() => ({ training, tablebase }), [training]);
  return <TrainingContext.Provider value={api}>{children}</TrainingContext.Provider>;
}

/** Training, once the record was read and the config is in order. The component is drawn again when anything is recorded. */
export function useTraining(): { training: Training | undefined; tablebase: Tablebase } {
  const api = useContext(TrainingContext);
  if (!api) throw new Error('useTraining is used outside TrainingProvider');
  const { training } = api;
  useSyncExternalStore(training ? (listener) => training.subscribe(listener) : never, () => training?.revision ?? 0);
  return { training: training?.loaded && training.config ? training : undefined, tablebase: api.tablebase };
}
