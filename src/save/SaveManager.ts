const DB_NAME = 'transport-life-3d';
const STORE = 'saves';
const SAVE_VERSION = 1;

export interface SaveData {
  version: number;
  savedAt: number;
  playerPosition: { x: number; y: number; z: number };
  playerYaw: number;
  selectedVehicleId: string;
  economy: { currency: number; ownedVehicleIds: string[]; xp: number };
  completedMissionIds: string[];
  settings: { quality: string; cameraMode: string };
}

function isValidSave(data: any): data is SaveData {
  return !!data
    && typeof data.version === 'number'
    && data.playerPosition && typeof data.playerPosition.x === 'number'
    && data.economy && Array.isArray(data.economy.ownedVehicleIds);
}

/**
 * Reliable local persistence via IndexedDB (not just localStorage, per spec), with a slot
 * system, autosave, manual save, versioning and basic validation before trusting a save.
 */
export class SaveManager {
  private dbPromise: Promise<IDBDatabase>;

  constructor() {
    this.dbPromise = this.openDb();
  }

  private openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async save(slot: string, data: Omit<SaveData, 'version' | 'savedAt'>): Promise<void> {
    const db = await this.dbPromise;
    const full: SaveData = { ...data, version: SAVE_VERSION, savedAt: Date.now() };
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(full, slot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async load(slot: string): Promise<SaveData | null> {
    const db = await this.dbPromise;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(slot);
      req.onsuccess = () => {
        const data = req.result;
        resolve(isValidSave(data) ? data : null);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async hasSave(slot: string): Promise<boolean> {
    const data = await this.load(slot);
    return data !== null;
  }
}

export const SAVE_SLOTS = { AUTOSAVE: 'autosave', MANUAL_1: 'manual_1' };
