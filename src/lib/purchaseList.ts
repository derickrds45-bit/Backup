import type { WarehouseItem } from '../types/ava';

export interface ExtraOrderItem {
  id: string;
  name: string;
  unit: string;
  qty: number;
  note: string;
}

export interface PurchaseListPrefs {
  excludedIds: number[];
  manualIds: number[];
  extraItems: ExtraOrderItem[];
  qtyOverrides: Record<number, string>;
  noteOverrides: Record<number, string>;
}

const EMPTY_PREFS: PurchaseListPrefs = {
  excludedIds: [],
  manualIds: [],
  extraItems: [],
  qtyOverrides: {},
  noteOverrides: {},
};

const STORAGE_PREFIX = 'ava_purchase_list_v1_';

export function getPurchaseListStorageKey(worksiteId: number | null): string {
  return `${STORAGE_PREFIX}${worksiteId ?? 'all'}`;
}

export function loadPurchaseListPrefs(worksiteId: number | null): PurchaseListPrefs {
  try {
    const raw = localStorage.getItem(getPurchaseListStorageKey(worksiteId));
    if (!raw) return { ...EMPTY_PREFS };
    const parsed = JSON.parse(raw) as Partial<PurchaseListPrefs>;
    return {
      excludedIds: Array.isArray(parsed.excludedIds)
        ? parsed.excludedIds.filter((n): n is number => typeof n === 'number')
        : [],
      manualIds: Array.isArray(parsed.manualIds)
        ? parsed.manualIds.filter((n): n is number => typeof n === 'number')
        : [],
      extraItems: Array.isArray(parsed.extraItems) ? parsed.extraItems : [],
      qtyOverrides:
        parsed.qtyOverrides && typeof parsed.qtyOverrides === 'object' ? parsed.qtyOverrides : {},
      noteOverrides:
        parsed.noteOverrides && typeof parsed.noteOverrides === 'object' ? parsed.noteOverrides : {},
    };
  } catch {
    return { ...EMPTY_PREFS };
  }
}

export function savePurchaseListPrefs(worksiteId: number | null, prefs: PurchaseListPrefs): void {
  try {
    localStorage.setItem(getPurchaseListStorageKey(worksiteId), JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Determines whether a catalog item is automatically flagged for purchase/restock.
 * Fixed-allocation returnable equipment with minQty === 0 (e.g., 2 Níveis a Laser per site)
 * is NOT flagged as out of stock when units are simply checked out in use.
 */
export function isAutoPurchaseItem(item: WarehouseItem): boolean {
  if (item.totalQty === 0) return true;
  if (item.minQty > 0 && item.availableQty <= item.minQty) return true;
  return false;
}

/**
 * Computes the effective purchase list combining automatic low-stock items
 * (minus user-excluded items) plus user-added catalog items.
 */
export function getEffectivePurchaseItems(
  items: WarehouseItem[],
  prefs: PurchaseListPrefs
): WarehouseItem[] {
  const excludedSet = new Set(prefs.excludedIds);
  const manualSet = new Set(prefs.manualIds);

  return items
    .filter((i) => {
      if (manualSet.has(i.id)) return true;
      if (excludedSet.has(i.id)) return false;
      return isAutoPurchaseItem(i);
    })
    .sort((a, b) => {
      const aZero = a.availableQty === 0 && a.totalQty === 0 ? 0 : 1;
      const bZero = b.availableQty === 0 && b.totalQty === 0 ? 0 : 1;
      if (aZero !== bZero) return aZero - bZero;
      return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
    });
}
