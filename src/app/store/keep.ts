// The app's data on the device: the copy of the data store, and the answers
// that wait to be pushed. A browser may delete a site's storage when the
// device runs short of space, unless the site has asked for it to be kept.

/** The part of the browser's storage manager that is used here. */
export interface StorageKeeper {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
}

/**
 * Asks the browser to keep the app's storage until the user clears it. True
 * when it is kept, false when the browser said no, and nothing when the
 * browser cannot be asked. It is asked again at each start until it is kept.
 */
export async function keepStorage(storage: StorageKeeper | undefined = globalThis.navigator?.storage): Promise<boolean | undefined> {
  if (!storage?.persist) return undefined;
  try {
    if (await storage.persisted?.()) return true;
    return await storage.persist();
  } catch {
    return undefined;
  }
}
