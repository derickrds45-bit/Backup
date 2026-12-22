import { openDB, IDBPDatabase } from 'idb';
import type { BootstrapData, OfflineMutation } from '../types/ava';

const DB_NAME = 'ava-control-offline-v1';
const DB_VERSION = 1;

interface AvaOfflineSchema {
  snapshots: {
    key: string;
    value: BootstrapData;
  };
  queue: {
    key: string;
    value: OfflineMutation;
  };
}

let dbPromise: Promise<IDBPDatabase<AvaOfflineSchema>> | null = null;

function getOfflineDb() {
  if (!dbPromise) {
    dbPromise = openDB<AvaOfflineSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('snapshots')) {
          db.createObjectStore('snapshots');
        }
        if (!db.objectStoreNames.contains('queue')) {
          db.createObjectStore('queue', { keyPath: 'id' });
        }
      },
    });
  }
  return dbPromise;
}

export async function saveSnapshot(uid: string, data: BootstrapData): Promise<void> {
  try {
    const db = await getOfflineDb();
    await db.put('snapshots', data, uid);
  } catch (err) {
    console.warn('Could not persist offline snapshot:', err);
  }
}

export async function loadSnapshot(uid: string): Promise<BootstrapData | null> {
  try {
    const db = await getOfflineDb();
    const res = await db.get('snapshots', uid);
    return res ?? null;
  } catch {
    return null;
  }
}

export async function enqueueOfflineMutation(item: OfflineMutation): Promise<void> {
  const db = await getOfflineDb();
  await db.put('queue', item);
}

export async function getOfflineQueue(): Promise<OfflineMutation[]> {
  try {
    const db = await getOfflineDb();
    const items = await db.getAll('queue');
    return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}

export async function removeOfflineMutation(id: string): Promise<void> {
  const db = await getOfflineDb();
  await db.delete('queue', id);
}

export async function clearOfflineQueue(): Promise<void> {
  const db = await getOfflineDb();
  await db.clear('queue');
}

export async function clearOfflineCache(): Promise<void> {
  try {
    const db = await getOfflineDb();
    await Promise.all([db.clear('snapshots'), db.clear('queue')]);
  } catch (err) {
    console.warn('Could not clear offline cache on sign-out:', err);
  }
}
