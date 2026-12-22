import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Download,
  HardHat,
  Hash,
  History,
  ListPlus,
  Minus,
  PackageCheck,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldAlert,
  ShoppingCart,
  Trash2,
  UserCheck,
  Wrench,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import { apiFetch, downloadCSV, formatDateBR, todayISO } from '../lib/api';
import {
  getEffectivePurchaseItems,
  isAutoPurchaseItem,
  loadPurchaseListPrefs,
  savePurchaseListPrefs,
  type PurchaseListPrefs,
} from '../lib/purchaseList';
import {
  inferItemDefaultsFromName,
  isEffectiveEpi,
  STANDARD_WAREHOUSE_CATALOG,
  USER_INVENTORY_LIST,
} from '../data/warehouseCatalog';
import { collectDynamicTowers } from '../data/teamRoster';
import {
  findElectricToolTowerConflict,
  getActiveElectricToolsSummary,
  getElectricToolFamily,
  getWorkerRegisteredTowerLabel,
  isElectricToolForTowerRule,
  type ElectricToolTowerConflict,
} from '../data/warehouseRules';
import type {
  ToolCheckout,
  WarehouseCategory,
  WarehouseItem,
  WarehouseItemUnit,
} from '../types/ava';

const DEFAULT_TOWERS = ['Torre A', 'Torre B', 'Torre G', 'Torre H', 'Área Comum'];
const GENERAL_DESTINATION = 'Obra';

function isTowerTrackedItem(
  itemOrName: { name: string; category?: WarehouseCategory | null } | string | null | undefined
): boolean {
  if (!itemOrName) return false;
  if (typeof itemOrName !== 'string' && isElectricToolForTowerRule(itemOrName)) {
    return true;
  }
  const name = typeof itemOrName === 'string' ? itemOrName : itemOrName.name || '';
  return (
    /maquita|makita|serra\s*m[aá]rmore|n[ií]vel\s*(a\s*)?laser/i.test(name) ||
    isElectricToolForTowerRule({ name })
  );
}

function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const CATEGORY_LABELS: Record<WarehouseCategory, string> = {
  ferramenta_eletrica: 'Ferramenta Elétrica',
  ferramenta_manual: 'Ferramenta Manual',
  medicao: 'Medição / Alinhamento',
  epi: 'EPI (Segurança)',
  acessorio: 'Acessório / Apoio',
};

type WarehouseTab = 'retirada' | 'checklist' | 'epis' | 'relatorio' | 'numerados' | 'catalogo';

interface BasketEntry {
  key: string;
  itemId: number;
  itemName: string;
  unitId: number | null;
  unitCode?: string;
  quantity: number;
  unit: string;
  consumeDirectly: boolean;
}

export const WarehouseView: React.FC = () => {
  const { data, selectedWorksiteId, selectedDate, refresh, notify, submitOperational } = useAvaData();
  const [tab, setTab] = useState<WarehouseTab>('retirada');
  const [saving, setSaving] = useState(false);

  // ---- TAB 1: RETIRADA RÁPIDA STATE ----
  const [selectedTower, setSelectedTower] = useState<string>('');
  const [customTower, setCustomTower] = useState('');
  const [showAreaPicker, setShowAreaPicker] = useState(false);
  const [workerPickerOpen, setWorkerPickerOpen] = useState(false);
  const [workerStatusFilter, setWorkerStatusFilter] = useState<'todos' | 'com_ficha' | 'livres'>('todos');
  const [workerTeamFilter, setWorkerTeamFilter] = useState<string>('todas');
  const [workerSearch, setWorkerSearch] = useState('');
  const [selectedWorkerId, setSelectedWorkerId] = useState<number | null>(null);
  const [toolSearch, setToolSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<WarehouseCategory | 'all'>('all');
  const [showAllTools, setShowAllTools] = useState(false);
  const [basket, setBasket] = useState<BasketEntry[]>([]);
  const [checkoutNotes, setCheckoutNotes] = useState('');

  // ---- TAB 2: CHECKLIST DAS TORRES & FICHAS STATE ----
  const [checklistView, setChecklistView] = useState<'abertos' | 'dia' | 'ocorrencias'>('abertos');
  const [checklistGroupBy, setChecklistGroupBy] = useState<'torre' | 'ficha'>('ficha');
  const [towerFilter, setTowerFilter] = useState<string>('todas');
  const [fichaSearch, setFichaSearch] = useState('');
  const [quickAddKey, setQuickAddKey] = useState<string | null>(null);
  const [quickAddSearch, setQuickAddSearch] = useState('');
  const [quickAddBasket, setQuickAddBasket] = useState<BasketEntry[]>([]);
  const [quickAddNotes, setQuickAddNotes] = useState('');
  const [confirmCancelFichaKey, setConfirmCancelFichaKey] = useState<string | null>(null);
  const [confirmCancelCheckoutId, setConfirmCancelCheckoutId] = useState<number | null>(null);
  const [damageModalCheckoutId, setDamageModalCheckoutId] = useState<number | null>(null);
  const [damageOutcome, setDamageOutcome] = useState<
    'retirado' | 'devolvido_ok' | 'devolvido_avaria' | 'nao_devolvido'
  >('devolvido_avaria');
  const [damageCondition, setDamageCondition] = useState<
    'ok' | 'quebrou' | 'avaria_leve' | 'extraviado'
  >('quebrou');
  const [damageReturnedQty, setDamageReturnedQty] = useState<number>(1);
  const [damageNote, setDamageNote] = useState('');

  // ---- TAB: RELATÓRIO IMPRESSO (FIM DO DIA, INVENTÁRIO COMPLETO & PEDIDOS) ----
  const [reportType, setReportType] = useState<'dia' | 'inventario' | 'pedidos'>('dia');
  const [reportTowerFilter, setReportTowerFilter] = useState<string>('todas');
  const [reportIncludePrevOpen, setReportIncludePrevOpen] = useState(true);
  const [inventoryCatFilter, setInventoryCatFilter] = useState<WarehouseCategory | 'all'>('all');
  const [inventoryIncludeZero, setInventoryIncludeZero] = useState(false);
  const [restockCatFilter, setRestockCatFilter] = useState<WarehouseCategory | 'all'>('all');
  const [restockPickerSearch, setRestockPickerSearch] = useState('');
  const [restockPickerMode, setRestockPickerMode] = useState<'falta' | 'todos'>('falta');
  const [purchasePrefs, setPurchasePrefs] = useState<PurchaseListPrefs>(() =>
    loadPurchaseListPrefs(selectedWorksiteId ?? data?.worksites[0]?.id ?? null)
  );
  const [catalogAddItemId, setCatalogAddItemId] = useState('');
  const [catalogAddQty, setCatalogAddQty] = useState('10');
  const [showExtraItemForm, setShowExtraItemForm] = useState(false);
  const [extraItemName, setExtraItemName] = useState('');
  const [extraItemQty, setExtraItemQty] = useState('10');
  const [extraItemUnit, setExtraItemUnit] = useState('un');
  const [extraItemNote, setExtraItemNote] = useState('');

  // ---- TAB: EPIs & CONTABILIDADE STATE ----
  const [epiExitTarget, setEpiExitTarget] = useState<'funcionario' | 'direto'>('funcionario');
  const [epiWorkerId, setEpiWorkerId] = useState<string>('');
  const epiTower = 'Almoxarifado / EPI';
  const [epiItemId, setEpiItemId] = useState<string>('');
  const [epiQty, setEpiQty] = useState<string>('1');
  const [epiReason, setEpiReason] = useState<string>('');
  const [epiIncludeConsumables, setEpiIncludeConsumables] = useState<boolean>(false);
  const [epiSearch, setEpiSearch] = useState<string>('');
  const [epiHistoryScope, setEpiHistoryScope] = useState<'dia' | 'todos'>('dia');
  const [epiAdjustItemId, setEpiAdjustItemId] = useState<number | null>(null);
  const [epiAdjustMode, setEpiAdjustMode] = useState<'saida' | 'entrada' | 'acerto'>('acerto');
  const [epiAdjustQty, setEpiAdjustQty] = useState<string>('');
  const [epiAdjustReason, setEpiAdjustReason] = useState<string>('');
  const [dismissPendingUpdate, setDismissPendingUpdate] = useState(false);
  const [mixedCarpQty, setMixedCarpQty] = useState<string>('8');
  const [mixedRaspaQty, setMixedRaspaQty] = useState<string>('7');

  // ---- TAB 3: NUMERADOS STATE ----
  const [expandedUnitId, setExpandedUnitId] = useState<number | null>(null);
  const [showAddUnitForm, setShowAddUnitForm] = useState<number | null>(null);
  const [newUnitForm, setNewUnitForm] = useState({
    unitCode: '',
    serialOrBrand: '',
    defaultTower: 'Torre 1',
  });
  const [editingUnit, setEditingUnit] = useState<WarehouseItemUnit | null>(null);

  // ---- TAB 4: CATÁLOGO & LOTE STATE ----
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogCatFilter, setCatalogCatFilter] = useState<WarehouseCategory | 'all'>('all');
  const [inlineCatalogDrafts, setInlineCatalogDrafts] = useState<
    Record<number, { qty?: string; minQty?: string }>
  >({});
  const [savingInlineId, setSavingInlineId] = useState<number | null>(null);
  const [editingCatalogItemId, setEditingCatalogItemId] = useState<number | null>(null);
  const [catalogStockMode, setCatalogStockMode] = useState<'entrada' | 'acerto' | 'saida'>('entrada');
  const [catalogStockQty, setCatalogStockQty] = useState('1');
  const [catalogStockReason, setCatalogStockReason] = useState('');
  const [catalogEditForm, setCatalogEditForm] = useState({
    name: '',
    category: 'ferramenta_manual' as WarehouseCategory,
    unit: 'un',
    minQty: '0',
    requiresReturn: true,
    notes: '',
  });
  const [showItemForm, setShowItemForm] = useState(false);
  const [itemFormCatTouched, setItemFormCatTouched] = useState(false);
  const [confirmDeleteItemId, setConfirmDeleteItemId] = useState<number | null>(null);
  const [itemForm, setItemForm] = useState({
    name: '',
    category: 'ferramenta_manual' as WarehouseCategory,
    trackingMode: 'quantidade' as 'quantidade' | 'numerado',
    totalQty: '10',
    minQty: '2',
    unit: 'un',
    requiresReturn: true,
    unitPrefix: '',
    towersText: 'Torre A, Torre B, Torre G, Torre H',
    notes: '',
  });
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkMode, setBulkMode] = useState<'catalogo' | 'texto'>('catalogo');
  const [bulkCatFilter, setBulkCatFilter] = useState<WarehouseCategory | 'all'>('all');
  const [selectedCatalog, setSelectedCatalog] = useState<
    Record<string, { checked: boolean; qty: number; numerado: boolean }>
  >(() => {
    const initial: Record<string, { checked: boolean; qty: number; numerado: boolean }> = {};
    for (const item of STANDARD_WAREHOUSE_CATALOG) {
      initial[item.key] = {
        checked: Boolean(item.fromUserList),
        qty: item.defaultQty,
        numerado: item.trackingMode === 'numerado',
      };
    }
    return initial;
  });
  const [quickSiteName, setQuickSiteName] = useState('Obra Atmosphere — AVA');
  const [bulkText, setBulkText] = useState('');
  const [bulkTowersText, setBulkTowersText] = useState('Torre A, Torre B, Torre G, Torre H');

  const worksites = data?.worksites ?? [];
  const activeSiteId = selectedWorksiteId ?? worksites[0]?.id ?? null;

  useEffect(() => {
    setPurchasePrefs(loadPurchaseListPrefs(activeSiteId));
  }, [activeSiteId]);

  const updatePurchasePrefs = (updater: (prev: PurchaseListPrefs) => PurchaseListPrefs) => {
    setPurchasePrefs((prev) => {
      const next = updater(prev);
      savePurchaseListPrefs(activeSiteId, next);
      return next;
    });
  };

  const orderQtyOverrides = purchasePrefs.qtyOverrides;
  const orderNoteOverrides = purchasePrefs.noteOverrides;
  const extraOrderItems = purchasePrefs.extraItems;

  const workers = useMemo(
    () =>
      (data?.workers ?? [])
        .filter(
          (w) => w.status === 'ativo' && (!activeSiteId || !w.worksiteId || w.worksiteId === activeSiteId)
        )
        .sort((a, b) => a.fullName.localeCompare(b.fullName, 'pt-BR', { sensitivity: 'base' })),
    [data?.workers, activeSiteId]
  );

  const workerMap = useMemo(() => new Map((data?.workers ?? []).map((w) => [w.id, w])), [data?.workers]);

  const siteTeams = useMemo(
    () =>
      (data?.teams ?? [])
        .filter((t) => (!activeSiteId ? true : t.worksiteId === activeSiteId))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })),
    [data?.teams, activeSiteId]
  );

  const teamMap = useMemo(() => new Map((data?.teams ?? []).map((t) => [t.id, t])), [data?.teams]);

  const items = useMemo(
    () =>
      (data?.warehouseItems ?? [])
        .filter((i) => (selectedWorksiteId ? i.worksiteId === selectedWorksiteId : true))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })),
    [data?.warehouseItems, selectedWorksiteId]
  );

  const itemMap = useMemo(() => new Map((data?.warehouseItems ?? []).map((i) => [i.id, i])), [data?.warehouseItems]);

  const units = useMemo(
    () =>
      (data?.warehouseItemUnits ?? []).filter((u) =>
        selectedWorksiteId ? u.worksiteId === selectedWorksiteId : true
      ),
    [data?.warehouseItemUnits, selectedWorksiteId]
  );

  const unitMap = useMemo(() => new Map((data?.warehouseItemUnits ?? []).map((u) => [u.id, u])), [data?.warehouseItemUnits]);

  const unitsByItemId = useMemo(() => {
    const map = new Map<number, WarehouseItemUnit[]>();
    for (const u of units) {
      const list = map.get(u.itemId);
      if (list) list.push(u);
      else map.set(u.itemId, [u]);
    }
    return map;
  }, [units]);

  const basketByKey = useMemo(() => new Map(basket.map((b) => [b.key, b])), [basket]);

  const checkouts = useMemo(
    () =>
      (data?.toolCheckouts ?? []).filter((c) =>
        selectedWorksiteId ? c.worksiteId === selectedWorksiteId : true
      ),
    [data?.toolCheckouts, selectedWorksiteId]
  );

  // Known towers dynamically combining live Equipes towers + defaults + any registered tower
  const towerOptions = useMemo(() => {
    const set = new Set<string>();
    for (const tw of collectDynamicTowers(siteTeams)) {
      if (!/^adm\b/i.test(tw)) set.add(tw);
    }
    for (const tw of DEFAULT_TOWERS) {
      set.add(tw);
    }
    for (const u of units) {
      if (u.defaultTower) set.add(u.defaultTower);
    }
    for (const c of checkouts) {
      if (c.tower && c.tower !== GENERAL_DESTINATION) set.add(c.tower);
    }
    return Array.from(set);
  }, [siteTeams, units, checkouts]);

  // KPIs
  const openCheckouts = useMemo(() => checkouts.filter((c) => c.status === 'retirado'), [checkouts]);
  const missingCheckouts = useMemo(() => checkouts.filter((c) => c.status === 'nao_devolvido'), [checkouts]);
  const activeFieldCheckouts = useMemo(
    () => checkouts.filter((c) => c.status === 'retirado' || c.status === 'nao_devolvido'),
    [checkouts]
  );
  const activeElectricByFamily = useMemo(() => {
    const summary = getActiveElectricToolsSummary({
      worksiteId: activeSiteId,
      checkouts: activeFieldCheckouts,
      itemMap,
      workerMap,
      teamMap,
      unitMap,
    });
    const map = new Map<string, typeof summary>();
    for (const entry of summary) {
      const it = itemMap.get(entry.itemId);
      if (!it) continue;
      const fam = getElectricToolFamily(it);
      const list = map.get(fam);
      if (list) list.push(entry);
      else map.set(fam, [entry]);
    }
    return map;
  }, [activeSiteId, activeFieldCheckouts, itemMap, workerMap, teamMap, unitMap]);

  const damagedUnits = useMemo(
    () => units.filter((u) => u.condition === 'danificada' || u.status === 'manutencao'),
    [units]
  );

  // Unified Open Ficha map per worker (pending returnables + today's delivered EPIs)
  const openFichasByWorker = useMemo(() => {
    const map = new Map<
      number,
      {
        workerId: number;
        worksiteId: number;
        tower: string;
        openCount: number;
        items: ToolCheckout[];
      }
    >();
    const sorted = [...checkouts].sort((a, b) => b.id - a.id);
    for (const c of sorted) {
      const isPending = c.status === 'retirado' || c.status === 'nao_devolvido';
      const isTodayEpi = c.date === selectedDate && c.status === 'consumido_epi';
      if (!isPending && !isTodayEpi) continue;
      const existing = map.get(c.workerId);
      if (!existing) {
        map.set(c.workerId, {
          workerId: c.workerId,
          worksiteId: c.worksiteId,
          tower: c.tower,
          openCount: isPending ? 1 : 0,
          items: [c],
        });
      } else {
        existing.items.push(c);
        if (isPending) {
          existing.openCount += 1;
          // Prefer the tower of a pending returnable tool over a standalone EPI
          if (existing.items[0]?.status === 'consumido_epi') {
            existing.tower = c.tower;
            existing.worksiteId = c.worksiteId;
          }
        }
      }
    }
    return map;
  }, [checkouts, selectedDate]);

  const openFichasList = useMemo(
    () =>
      Array.from(openFichasByWorker.values()).sort((a, b) =>
        (workerMap.get(a.workerId)?.fullName || '').localeCompare(
          workerMap.get(b.workerId)?.fullName || '',
          'pt-BR'
        )
      ),
    [openFichasByWorker, workerMap]
  );

  const selectedWorkerFicha = selectedWorkerId
    ? openFichasByWorker.get(selectedWorkerId) ?? null
    : null;

  const selectedWorkerRegisteredTower = useMemo(() => {
    if (!selectedWorkerId) return '';
    const w = workerMap.get(selectedWorkerId);
    const team = w?.teamId ? teamMap.get(w.teamId) : null;
    return getWorkerRegisteredTowerLabel(team);
  }, [selectedWorkerId, workerMap, teamMap]);

  const selectWorkerForCheckout = (workerId: number) => {
    setSelectedWorkerId(workerId);
    setWorkerPickerOpen(false);
    setConfirmCancelFichaKey(null);
    setConfirmCancelCheckoutId(null);
    const existingFicha = openFichasByWorker.get(workerId);
    if (existingFicha && existingFicha.tower && existingFicha.tower !== GENERAL_DESTINATION) {
      setSelectedTower(existingFicha.tower);
      setCustomTower('');
      return;
    }
    // Auto-sync the worker's registered tower from Equipes so all modules stay connected
    const w = workerMap.get(workerId);
    const team = w?.teamId ? teamMap.get(w.teamId) : null;
    const regTower = getWorkerRegisteredTowerLabel(team);
    setSelectedTower(regTower);
    setCustomTower('');
  };

  // Tower selection is shown when the basket contains an electric tool or Nível a Laser
  const basketRequiresTower = useMemo(
    () =>
      basket.some((b) => {
        const it = itemMap.get(b.itemId);
        return isTowerTrackedItem(it ?? b.itemName);
      }),
    [basket, itemMap]
  );

  const selectedFichaHasSpecificTower = Boolean(
    selectedWorkerFicha &&
      selectedWorkerFicha.tower &&
      selectedWorkerFicha.tower !== GENERAL_DESTINATION
  );

  const chosenOptionalArea = customTower.trim() || selectedTower.trim();

  const effectiveTower = selectedFichaHasSpecificTower
    ? selectedWorkerFicha!.tower
    : chosenOptionalArea || selectedWorkerRegisteredTower || GENERAL_DESTINATION;

  const getElectricConflictFor = (
    workerId: number | null,
    tower: string | null | undefined,
    item: WarehouseItem | undefined,
    worksiteIdOverride?: number | null
  ): ElectricToolTowerConflict | null => {
    if (!workerId || !item) return null;
    const siteId = worksiteIdOverride ?? activeSiteId;
    if (!siteId) return null;
    return findElectricToolTowerConflict({
      worksiteId: siteId,
      requestingWorkerId: workerId,
      requestedTower: tower,
      requestedItem: item,
      openCheckouts: activeFieldCheckouts,
      itemMap,
      workerMap,
      teamMap,
      unitMap,
    });
  };

  const basketElectricConflicts = useMemo(() => {
    if (!selectedWorkerId || basket.length === 0) return [] as Array<{ entry: BasketEntry; conflict: ElectricToolTowerConflict }>;
    const targetSiteId = selectedWorkerFicha?.worksiteId ?? activeSiteId;
    const list: Array<{ entry: BasketEntry; conflict: ElectricToolTowerConflict }> = [];
    for (const entry of basket) {
      const it = itemMap.get(entry.itemId);
      const conflict = getElectricConflictFor(selectedWorkerId, effectiveTower, it, targetSiteId);
      if (conflict) {
        list.push({ entry, conflict });
      }
    }
    return list;
  }, [selectedWorkerId, selectedWorkerFicha, activeSiteId, basket, effectiveTower, activeFieldCheckouts, itemMap, workerMap, teamMap, unitMap]);

  const workerStatusCounts = useMemo(() => {
    let withFicha = 0;
    for (const w of workers) {
      if (openFichasByWorker.has(w.id)) withFicha++;
    }
    return {
      total: workers.length,
      withFicha,
      free: workers.length - withFicha,
    };
  }, [workers, openFichasByWorker]);

  // Filtered workers & tools for Retirada Rápida (always alphabetical A–Z, accent-insensitive)
  const filteredWorkers = useMemo(() => {
    const q = normalizeSearch(workerSearch.trim());
    return workers.filter((w) => {
      const hasFicha = openFichasByWorker.has(w.id);
      if (workerStatusFilter === 'com_ficha' && !hasFicha) return false;
      if (workerStatusFilter === 'livres' && hasFicha) return false;
      if (workerTeamFilter !== 'todas' && String(w.teamId ?? '') !== workerTeamFilter) return false;
      if (!q) return true;
      const teamName = w.teamId ? teamMap.get(w.teamId)?.name || '' : '';
      return (
        normalizeSearch(w.fullName).includes(q) ||
        normalizeSearch(w.role).includes(q) ||
        normalizeSearch(teamName).includes(q)
      );
    });
  }, [workers, workerSearch, workerStatusFilter, workerTeamFilter, openFichasByWorker, teamMap]);

  const filteredTools = useMemo(() => {
    const q = normalizeSearch(toolSearch.trim());
    return items.filter((item) => {
      if (categoryFilter === 'epi') {
        if (!isEffectiveEpi(item)) return false;
      } else if (categoryFilter !== 'all' && item.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      const itemUnits = unitsByItemId.get(item.id) ?? [];
      return (
        normalizeSearch(item.name).includes(q) ||
        itemUnits.some((u) => normalizeSearch(u.unitCode).includes(q))
      );
    });
  }, [items, unitsByItemId, categoryFilter, toolSearch]);

  const visibleTools = useMemo(() => {
    if (showAllTools || categoryFilter !== 'all' || toolSearch.trim().length > 0) {
      return filteredTools;
    }
    return filteredTools.slice(0, 24);
  }, [filteredTools, showAllTools, categoryFilter, toolSearch]);

  // Basket helpers
  const toggleUnitInBasket = (item: WarehouseItem, unit: WarehouseItemUnit) => {
    if (unit.status !== 'disponivel') return;
    const key = `u-${unit.id}`;
    const alreadyInBasket = basket.some((b) => b.key === key);
    if (!alreadyInBasket && selectedWorkerId) {
      const conflict = getElectricConflictFor(
        selectedWorkerId,
        effectiveTower,
        item,
        selectedWorkerFicha?.worksiteId ?? activeSiteId
      );
      if (conflict) {
        notify('warning', conflict.message);
        return;
      }
    }
    setBasket((prev) => {
      if (prev.some((b) => b.key === key)) {
        return prev.filter((b) => b.key !== key);
      }
      return [
        ...prev,
        {
          key,
          itemId: item.id,
          itemName: item.name,
          unitId: unit.id,
          unitCode: unit.unitCode,
          quantity: 1,
          unit: item.unit,
          consumeDirectly: false,
        },
      ];
    });
  };

  const adjustQtyInBasket = (item: WarehouseItem, delta: number) => {
    const key = `i-${item.id}`;
    if (delta > 0 && selectedWorkerId) {
      const conflict = getElectricConflictFor(
        selectedWorkerId,
        effectiveTower,
        item,
        selectedWorkerFicha?.worksiteId ?? activeSiteId
      );
      if (conflict) {
        notify('warning', conflict.message);
        return;
      }
    }
    setBasket((prev) => {
      const existing = prev.find((b) => b.key === key);
      const nextQty = (existing?.quantity ?? 0) + delta;
      if (nextQty <= 0) {
        return prev.filter((b) => b.key !== key);
      }
      if (nextQty > item.availableQty) {
        notify('warning', `Máximo disponível de "${item.name}": ${item.availableQty} ${item.unit}.`);
        return prev;
      }
      if (existing) {
        return prev.map((b) => (b.key === key ? { ...b, quantity: nextQty } : b));
      }
      return [
        ...prev,
        {
          key,
          itemId: item.id,
          itemName: item.name,
          unitId: null,
          quantity: nextQty,
          unit: item.unit,
          consumeDirectly: !item.requiresReturn,
        },
      ];
    });
  };

  const confirmCheckout = async () => {
    const existingFicha = selectedWorkerId ? openFichasByWorker.get(selectedWorkerId) ?? null : null;
    const targetSiteId = existingFicha?.worksiteId ?? activeSiteId;
    const targetTower = selectedFichaHasSpecificTower
      ? existingFicha!.tower
      : chosenOptionalArea || existingFicha?.tower || selectedWorkerRegisteredTower || GENERAL_DESTINATION;

    if (!targetSiteId) {
      notify('error', 'Cadastre e selecione uma obra antes de registrar retiradas.');
      return;
    }
    if (!selectedWorkerId) {
      notify('error', 'Selecione o funcionário que está retirando as ferramentas.');
      return;
    }
    if (basket.length === 0) {
      notify('error', 'Marque ao menos uma ferramenta, maquita numerada ou EPI.');
      return;
    }
    if (basketElectricConflicts.length > 0) {
      notify('error', basketElectricConflicts[0].conflict.message);
      return;
    }

    setSaving(true);
    try {
      const workerName = workerMap.get(selectedWorkerId)?.fullName || 'Funcionário';
      const hadOpenFicha = Boolean(existingFicha);
      if (navigator.onLine) {
        await apiFetch('/api/warehouse/checkouts/batch', {
          method: 'POST',
          body: JSON.stringify({
            worksiteId: targetSiteId,
            workerId: selectedWorkerId,
            tower: targetTower,
            date: selectedDate,
            notes: checkoutNotes.trim(),
            appendToOpenFicha: true,
            entries: basket.map((b) => ({
              itemId: b.itemId,
              unitId: b.unitId,
              quantity: b.quantity,
              consumeDirectly: b.consumeDirectly,
            })),
          }),
        });
        notify(
          'success',
          hadOpenFicha
            ? `Incluído na ficha aberta de ${workerName}: +${basket.length} item(ns) → ${targetTower}.`
            : `Ficha aberta para ${workerName}: ${basket.length} item(ns) → ${targetTower}.`
        );
        await refresh();
      } else {
        for (const b of basket) {
          await submitOperational(
            'tool_checkout',
            '/api/warehouse/checkouts',
            {
              worksiteId: targetSiteId,
              workerId: selectedWorkerId,
              tower: targetTower,
              date: selectedDate,
              notes: checkoutNotes.trim(),
              appendToOpenFicha: true,
              itemId: b.itemId,
              unitId: b.unitId,
              quantity: b.quantity,
              consumeDirectly: b.consumeDirectly,
            },
            `Retirada ${b.itemName}${b.unitCode ? ` [${b.unitCode}]` : ''} → ${targetTower}`
          );
        }
      }
      setBasket([]);
      setCheckoutNotes('');
      setSelectedTower('');
      setCustomTower('');
      setShowAreaPicker(false);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao registrar retirada.');
    } finally {
      setSaving(false);
    }
  };

  // ---- INLINE QUICK-ADD TO EXISTING WORKER FICHA ----
  const toggleQuickAddPanel = (key: string) => {
    if (quickAddKey === key) {
      setQuickAddKey(null);
      setQuickAddBasket([]);
      setQuickAddSearch('');
      setQuickAddNotes('');
    } else {
      setQuickAddKey(key);
      setQuickAddBasket([]);
      setQuickAddSearch('');
      setQuickAddNotes('');
    }
  };

  const toggleUnitInQuickAdd = (item: WarehouseItem, unit: WarehouseItemUnit) => {
    if (unit.status !== 'disponivel') return;
    const key = `u-${unit.id}`;
    setQuickAddBasket((prev) => {
      if (prev.some((b) => b.key === key)) {
        return prev.filter((b) => b.key !== key);
      }
      return [
        ...prev,
        {
          key,
          itemId: item.id,
          itemName: item.name,
          unitId: unit.id,
          unitCode: unit.unitCode,
          quantity: 1,
          unit: item.unit,
          consumeDirectly: false,
        },
      ];
    });
  };

  const adjustQtyInQuickAdd = (item: WarehouseItem, delta: number) => {
    const key = `i-${item.id}`;
    setQuickAddBasket((prev) => {
      const existing = prev.find((b) => b.key === key);
      const nextQty = (existing?.quantity ?? 0) + delta;
      if (nextQty <= 0) {
        return prev.filter((b) => b.key !== key);
      }
      if (nextQty > item.availableQty) {
        notify('warning', `Máximo disponível de "${item.name}": ${item.availableQty} ${item.unit}.`);
        return prev;
      }
      if (existing) {
        return prev.map((b) => (b.key === key ? { ...b, quantity: nextQty } : b));
      }
      return [
        ...prev,
        {
          key,
          itemId: item.id,
          itemName: item.name,
          unitId: null,
          quantity: nextQty,
          unit: item.unit,
          consumeDirectly: !item.requiresReturn,
        },
      ];
    });
  };

  const submitQuickAddToFicha = async (
    workerId: number,
    tower: string,
    worksiteIdOverride?: number
  ) => {
    const targetSiteId = worksiteIdOverride ?? activeSiteId;
    if (!targetSiteId) {
      notify('error', 'Selecione uma obra antes de incluir itens na ficha.');
      return;
    }
    if (quickAddBasket.length === 0) {
      notify('error', 'Selecione ao menos uma ferramenta ou EPI para incluir na ficha.');
      return;
    }
    for (const b of quickAddBasket) {
      const conflict = getElectricConflictFor(workerId, tower, itemMap.get(b.itemId), targetSiteId);
      if (conflict) {
        notify('error', conflict.message);
        return;
      }
    }
    setSaving(true);
    try {
      const workerName = workerMap.get(workerId)?.fullName || 'Funcionário';
      if (navigator.onLine) {
        await apiFetch('/api/warehouse/checkouts/batch', {
          method: 'POST',
          body: JSON.stringify({
            worksiteId: targetSiteId,
            workerId,
            tower,
            date: selectedDate,
            notes: quickAddNotes.trim(),
            appendToOpenFicha: true,
            entries: quickAddBasket.map((b) => ({
              itemId: b.itemId,
              unitId: b.unitId,
              quantity: b.quantity,
              consumeDirectly: b.consumeDirectly,
            })),
          }),
        });
        notify(
          'success',
          `Incluído na ficha de ${workerName}: +${quickAddBasket.length} item(ns) (${tower}).`
        );
        await refresh();
      } else {
        for (const b of quickAddBasket) {
          await submitOperational(
            'tool_checkout',
            '/api/warehouse/checkouts',
            {
              worksiteId: targetSiteId,
              workerId,
              tower,
              date: selectedDate,
              notes: quickAddNotes.trim(),
              appendToOpenFicha: true,
              itemId: b.itemId,
              unitId: b.unitId,
              quantity: b.quantity,
              consumeDirectly: b.consumeDirectly,
            },
            `Inclusão na ficha de ${workerName}: ${b.itemName}${b.unitCode ? ` [${b.unitCode}]` : ''}`
          );
        }
      }
      setQuickAddKey(null);
      setQuickAddBasket([]);
      setQuickAddSearch('');
      setQuickAddNotes('');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao incluir item na ficha.');
    } finally {
      setSaving(false);
    }
  };

  const returnAllWorkerFichaOk = async (workerName: string, fichaCheckouts: ToolCheckout[]) => {
    const ids = fichaCheckouts.filter((c) => c.status === 'retirado').map((c) => c.id);
    if (ids.length === 0) return;
    setSaving(true);
    try {
      await apiFetch('/api/warehouse/checkouts/return-tower', {
        method: 'POST',
        body: JSON.stringify({ checkoutIds: ids }),
      });
      notify('success', `Ficha de ${workerName}: ${ids.length} item(ns) devolvido(s) OK.`);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao encerrar ficha do funcionário.');
    } finally {
      setSaving(false);
    }
  };

  const cancelSingleCheckout = async (checkoutId: number, itemLabel: string) => {
    setSaving(true);
    try {
      await apiFetch(`/api/warehouse/checkouts/${checkoutId}`, {
        method: 'DELETE',
      });
      setConfirmCancelCheckoutId(null);
      notify(
        'success',
        `Retirada de "${itemLabel}" cancelada por engano e devolvida ao saldo do almoxarifado.`
      );
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao cancelar retirada.');
    } finally {
      setSaving(false);
    }
  };

  const cancelWholeFicha = async (workerName: string, fichaCheckouts: ToolCheckout[]) => {
    const ids = fichaCheckouts.map((c) => c.id);
    if (ids.length === 0) return;
    setSaving(true);
    try {
      await apiFetch('/api/warehouse/checkouts/cancel-ficha', {
        method: 'POST',
        body: JSON.stringify({
          checkoutIds: ids,
          reason: 'Ficha feita por engano',
        }),
      });
      setConfirmCancelFichaKey(null);
      setConfirmCancelCheckoutId(null);
      notify(
        'success',
        `Ficha de ${workerName} fechada e cancelada por engano (${ids.length} item(ns) estornados ao estoque).`
      );
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao fechar ficha feita por engano.');
    } finally {
      setSaving(false);
    }
  };

  // ---- CHECKLIST RETURN ACTIONS ----
  const returnItemOk = async (checkoutId: number) => {
    setSaving(true);
    try {
      await apiFetch(`/api/warehouse/checkouts/${checkoutId}/return`, {
        method: 'POST',
        body: JSON.stringify({
          outcome: 'devolvido_ok',
          returnCondition: 'ok',
          damageNote: '',
          createOccurrence: false,
        }),
      });
      notify('success', 'Devolução OK confirmada no checklist.');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao confirmar devolução.');
    } finally {
      setSaving(false);
    }
  };

  const returnAllTowerOk = async (tower: string, towerCheckouts: ToolCheckout[]) => {
    const ids = towerCheckouts.filter((c) => c.status === 'retirado').map((c) => c.id);
    if (ids.length === 0) return;
    setSaving(true);
    try {
      await apiFetch('/api/warehouse/checkouts/return-tower', {
        method: 'POST',
        body: JSON.stringify({ checkoutIds: ids }),
      });
      notify('success', `${ids.length} item(ns) da ${tower} confirmados como devolvidos OK.`);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao confirmar devolução da torre.');
    } finally {
      setSaving(false);
    }
  };

  const openReturnEditor = (
    checkout: ToolCheckout,
    initialOutcome?: 'retirado' | 'devolvido_ok' | 'devolvido_avaria' | 'nao_devolvido'
  ) => {
    const mode =
      initialOutcome ??
      (checkout.status === 'consumido_epi' ? 'devolvido_ok' : checkout.status);
    setDamageModalCheckoutId(checkout.id);
    setDamageOutcome(mode);
    setDamageCondition(
      mode === 'nao_devolvido'
        ? 'extraviado'
        : mode === 'devolvido_avaria'
          ? checkout.returnCondition === 'avaria_leve'
            ? 'avaria_leve'
            : 'quebrou'
          : 'ok'
    );
    setDamageReturnedQty(
      mode === 'nao_devolvido' || mode === 'retirado'
        ? checkout.returnedQty ?? 0
        : checkout.returnedQty && checkout.returnedQty > 0
          ? checkout.returnedQty
          : checkout.quantity
    );
    setDamageNote(checkout.damageNote || '');
  };

  const submitReturnUpdate = async (checkout: ToolCheckout) => {
    if (damageOutcome === 'devolvido_avaria' && !damageNote.trim()) {
      notify('error', 'Descreva o que quebrou ou apresentou defeito para ficar registrado.');
      return;
    }
    setSaving(true);
    try {
      await apiFetch(`/api/warehouse/checkouts/${checkout.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          outcome: damageOutcome,
          returnedQty: checkout.unitId
            ? damageOutcome === 'devolvido_ok' || damageOutcome === 'devolvido_avaria'
              ? 1
              : 0
            : Math.max(0, Math.min(checkout.quantity, damageReturnedQty)),
          returnCondition:
            damageOutcome === 'devolvido_ok'
              ? 'ok'
              : damageOutcome === 'nao_devolvido'
                ? 'extraviado'
                : damageCondition,
          damageNote: damageNote.trim(),
          createOccurrence: false,
        }),
      });
      notify(
        damageOutcome === 'nao_devolvido' ? 'warning' : 'success',
        damageOutcome === 'nao_devolvido'
          ? 'Atualizado como NÃO DEVOLVIDO no checklist.'
          : damageOutcome === 'devolvido_avaria'
            ? 'Retorno atualizado com avaria/quebra no histórico da ferramenta.'
            : damageOutcome === 'retirado'
              ? 'Status atualizado: ferramenta em uso na torre.'
              : 'Retorno da ferramenta atualizado com sucesso.'
      );
      setDamageModalCheckoutId(null);
      setDamageNote('');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao atualizar retorno da ferramenta.');
    } finally {
      setSaving(false);
    }
  };

  // ---- ITEM & BULK CATALOG ACTIONS ----
  const saveSingleItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSiteId) {
      notify('error', 'Cadastre uma obra primeiro.');
      return;
    }
    setSaving(true);
    try {
      const towers = itemForm.towersText
        .split(/[,;\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const parsedTotal = parseInt(itemForm.totalQty, 10);
      const safeTotalQty =
        itemForm.trackingMode === 'numerado'
          ? Math.max(1, Number.isFinite(parsedTotal) ? parsedTotal : 1)
          : Math.max(0, Number.isFinite(parsedTotal) ? parsedTotal : 0);
      const parsedMin = parseInt(itemForm.minQty, 10);
      await apiFetch('/api/warehouse/items', {
        method: 'POST',
        body: JSON.stringify({
          worksiteId: activeSiteId,
          name: itemForm.name.trim(),
          category: itemForm.category,
          trackingMode: itemForm.trackingMode,
          totalQty: safeTotalQty,
          minQty: Math.max(0, Number.isFinite(parsedMin) ? parsedMin : 0),
          unit: itemForm.unit.trim() || 'un',
          requiresReturn: itemForm.requiresReturn,
          unitPrefix: itemForm.unitPrefix.trim(),
          defaultTowers: towers,
          notes: itemForm.notes.trim(),
        }),
      });
      notify('success', `"${itemForm.name.trim()}" cadastrado no catálogo.`);
      setShowItemForm(false);
      setItemFormCatTouched(false);
      setItemForm({
        name: '',
        category: 'ferramenta_manual',
        trackingMode: 'quantidade',
        totalQty: '10',
        minQty: '2',
        unit: 'un',
        requiresReturn: true,
        unitPrefix: '',
        towersText: 'Torre A, Torre B, Torre G, Torre H',
        notes: '',
      });
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao cadastrar item.');
    } finally {
      setSaving(false);
    }
  };

  const openCatalogItemEditor = (item: WarehouseItem) => {
    if (editingCatalogItemId === item.id) {
      setEditingCatalogItemId(null);
      return;
    }
    setEditingCatalogItemId(item.id);
    setCatalogEditForm({
      name: item.name,
      category: item.category,
      unit: item.unit,
      minQty: String(item.minQty),
      requiresReturn: item.requiresReturn,
      notes: item.notes || '',
    });
    setCatalogStockMode('entrada');
    setCatalogStockQty(item.trackingMode === 'quantidade' ? '10' : '1');
    setCatalogStockReason('');
  };

  const getInlineDraftQty = (item: WarehouseItem): string =>
    inlineCatalogDrafts[item.id]?.qty ?? String(item.availableQty);

  const getInlineDraftMin = (item: WarehouseItem): string =>
    inlineCatalogDrafts[item.id]?.minQty ?? String(item.minQty);

  const isInlineRowDirty = (item: WarehouseItem): boolean => {
    const draft = inlineCatalogDrafts[item.id];
    if (!draft) return false;
    const qtyChanged = draft.qty !== undefined && draft.qty !== String(item.availableQty);
    const minChanged = draft.minQty !== undefined && draft.minQty !== String(item.minQty);
    return qtyChanged || minChanged;
  };

  const updateInlineDraft = (item: WarehouseItem, patch: { qty?: string; minQty?: string }) => {
    setInlineCatalogDrafts((prev) => {
      const current = prev[item.id] ?? {};
      const nextEntry = { ...current, ...patch };
      const qtySame = nextEntry.qty === undefined || nextEntry.qty === String(item.availableQty);
      const minSame = nextEntry.minQty === undefined || nextEntry.minQty === String(item.minQty);
      if (qtySame && minSame) {
        const clone = { ...prev };
        delete clone[item.id];
        return clone;
      }
      return { ...prev, [item.id]: nextEntry };
    });
  };

  const stepInlineQty = (item: WarehouseItem, delta: number) => {
    const curr = parseInt(getInlineDraftQty(item), 10);
    const base = Number.isFinite(curr) ? curr : item.availableQty;
    const next = Math.max(0, base + delta);
    updateInlineDraft(item, { qty: String(next) });
  };

  const dirtyInlineItems = useMemo(
    () =>
      items.filter((item) => {
        const draft = inlineCatalogDrafts[item.id];
        if (!draft) return false;
        const qtyChanged = draft.qty !== undefined && draft.qty !== String(item.availableQty);
        const minChanged = draft.minQty !== undefined && draft.minQty !== String(item.minQty);
        return qtyChanged || minChanged;
      }),
    [items, inlineCatalogDrafts]
  );

  const persistSingleInlineRow = async (item: WarehouseItem) => {
    const draft = inlineCatalogDrafts[item.id];
    if (!draft) return;
    const nextQtyRaw = draft.qty !== undefined ? parseInt(draft.qty, 10) : item.availableQty;
    const nextMinRaw = draft.minQty !== undefined ? parseInt(draft.minQty, 10) : item.minQty;
    const nextQty = Number.isFinite(nextQtyRaw) ? Math.max(0, nextQtyRaw) : item.availableQty;
    const nextMin = Number.isFinite(nextMinRaw) ? Math.max(0, nextMinRaw) : item.minQty;

    const qtyChanged = nextQty !== item.availableQty;
    const minChanged = nextMin !== item.minQty;
    if (!qtyChanged && !minChanged) return;

    if (qtyChanged) {
      await apiFetch(`/api/warehouse/items/${item.id}/adjust-stock`, {
        method: 'POST',
        body: JSON.stringify({
          mode: 'acerto',
          quantity: nextQty,
          minQty: minChanged ? nextMin : undefined,
          date: selectedDate,
          reason: 'Alteração direta no catálogo',
        }),
      });
    } else if (minChanged) {
      await apiFetch(`/api/warehouse/items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ minQty: nextMin }),
      });
    }
  };

  const saveInlineCatalogRow = async (item: WarehouseItem) => {
    if (!isInlineRowDirty(item)) return;
    setSavingInlineId(item.id);
    try {
      await persistSingleInlineRow(item);
      setInlineCatalogDrafts((prev) => {
        const clone = { ...prev };
        delete clone[item.id];
        return clone;
      });
      notify('success', `"${item.name}" atualizado.`);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao salvar alteração.');
    } finally {
      setSavingInlineId(null);
    }
  };

  const saveAllInlineCatalogChanges = async () => {
    if (dirtyInlineItems.length === 0) return;
    setSaving(true);
    let savedCount = 0;
    const failedNames: string[] = [];
    const savedIds = new Set<number>();
    try {
      for (const item of dirtyInlineItems) {
        try {
          await persistSingleInlineRow(item);
          savedIds.add(item.id);
          savedCount++;
        } catch {
          failedNames.push(item.name);
        }
      }
      if (savedIds.size > 0) {
        setInlineCatalogDrafts((prev) => {
          const next = { ...prev };
          for (const id of savedIds) delete next[id];
          return next;
        });
        await refresh();
      }
      if (failedNames.length > 0) {
        notify(
          'error',
          `${savedCount} salvo(s). Erro em: ${failedNames.slice(0, 2).join(', ')}.`
        );
      } else {
        notify('success', `${savedCount} item(ns) atualizado(s) no catálogo.`);
      }
    } finally {
      setSaving(false);
    }
  };

  const existingItemMatchingNewName = useMemo(() => {
    const norm = (s: string) =>
      s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
    const typed = norm(itemForm.name);
    if (typed.length < 3) return null;
    return items.find((i) => norm(i.name) === typed) || null;
  }, [itemForm.name, items]);

  const addQtyToExistingFromNewForm = async (existing: WarehouseItem) => {
    const qty = Math.max(1, parseInt(itemForm.totalQty, 10) || 1);
    const parsedMin = parseInt(itemForm.minQty, 10);
    setSaving(true);
    try {
      await apiFetch(`/api/warehouse/items/${existing.id}/adjust-stock`, {
        method: 'POST',
        body: JSON.stringify({
          mode: 'entrada',
          quantity: qty,
          minQty: Number.isFinite(parsedMin) && parsedMin >= 0 ? parsedMin : undefined,
          date: selectedDate,
          reason: 'Quantidade incluída pelo catálogo',
        }),
      });
      notify('success', `+${qty} ${existing.unit} adicionado(s) em "${existing.name}".`);
      setShowItemForm(false);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao atualizar quantidade.');
    } finally {
      setSaving(false);
    }
  };

  const saveCatalogStockAdjust = async (item: WarehouseItem) => {
    setSaving(true);
    try {
      const parsedQty = parseInt(catalogStockQty, 10);
      if (
        !Number.isFinite(parsedQty) ||
        parsedQty < 0 ||
        (catalogStockMode !== 'acerto' && parsedQty < 1)
      ) {
        notify('error', 'Informe uma quantidade válida.');
        setSaving(false);
        return;
      }
      await apiFetch(`/api/warehouse/items/${item.id}/adjust-stock`, {
        method: 'POST',
        body: JSON.stringify({
          mode: catalogStockMode,
          quantity: parsedQty,
          date: selectedDate,
          reason:
            catalogStockReason.trim() ||
            (catalogStockMode === 'entrada'
              ? 'Entrada no catálogo'
              : catalogStockMode === 'saida'
                ? 'Saída manual no catálogo'
                : 'Acerto de saldo no catálogo'),
        }),
      });
      notify('success', `Quantidade de "${item.name}" atualizada.`);
      setCatalogStockReason('');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao atualizar quantidade.');
    } finally {
      setSaving(false);
    }
  };

  const saveCatalogItemDetails = async (item: WarehouseItem) => {
    if (catalogEditForm.name.trim().length < 2) {
      notify('error', 'Informe o nome do item.');
      return;
    }
    setSaving(true);
    try {
      const parsedMin = parseInt(catalogEditForm.minQty, 10);
      await apiFetch(`/api/warehouse/items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: catalogEditForm.name.trim(),
          category: catalogEditForm.category,
          unit: catalogEditForm.unit.trim() || 'un',
          minQty: Math.max(0, Number.isFinite(parsedMin) ? parsedMin : 0),
          requiresReturn: catalogEditForm.requiresReturn,
          notes: catalogEditForm.notes.trim(),
        }),
      });
      notify('success', `"${catalogEditForm.name.trim()}" atualizado.`);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao atualizar item.');
    } finally {
      setSaving(false);
    }
  };

  const catalogFilteredItems = useMemo(() => {
    const norm = (s: string) =>
      s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    const q = norm(catalogSearch.trim());
    return items.filter((item) => {
      if (catalogCatFilter === 'epi') {
        if (!isEffectiveEpi(item)) return false;
      } else if (catalogCatFilter !== 'all' && item.category !== catalogCatFilter) {
        return false;
      }
      if (!q) return true;
      const unitCodes = (unitsByItemId.get(item.id) ?? []).map((u) => u.unitCode).join(' ');
      return (
        norm(item.name).includes(q) ||
        norm(item.notes || '').includes(q) ||
        norm(unitCodes).includes(q)
      );
    });
  }, [items, catalogSearch, catalogCatFilter, unitsByItemId]);

  const deleteItem = async (id: number) => {
    try {
      await apiFetch(`/api/warehouse/items/${id}`, { method: 'DELETE' });
      setConfirmDeleteItemId(null);
      notify('success', 'Item removido do almoxarifado.');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao excluir item.');
    }
  };

  const parseBulkTextLines = useMemo(() => {
    return bulkText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split(/[;|,\t]/).map((p) => p.trim());
        const name = parts[0] || '';
        const qty = Math.max(1, parseInt(parts[1] || '1', 10) || 1);
        const modeRaw = (parts[2] || '').toLowerCase();
        const catRaw = (parts[3] || '').toLowerCase();
        const isEpi =
          catRaw.includes('epi') ||
          /capacete|luva|oculos|óculos|botina|bota|auricular|mascara|máscara|cinto|colete/i.test(name);
        const isElectric =
          catRaw.includes('eletr') ||
          /makita|maquita|serra|furadeira|martelete|esmerilhadeira|parafusadeira|lixadeira|misturador/i.test(name);
        const trackingMode: 'quantidade' | 'numerado' =
          modeRaw.includes('num') || isElectric ? 'numerado' : 'quantidade';
        const category: WarehouseCategory = isEpi
          ? 'epi'
          : isElectric
            ? 'ferramenta_eletrica'
            : /trena|nivel|nível|prumo|esquadro|regua|régua/i.test(name)
              ? 'medicao'
              : /extens|refletor|escada|disco|broca/i.test(name)
                ? 'acessorio'
                : 'ferramenta_manual';
        return {
          name,
          totalQty: qty,
          trackingMode,
          category,
          unit: /luva|botina|bota|auricular/i.test(name) ? 'par' : 'un',
          requiresReturn: !isEpi || /cinto|concha/i.test(name),
        };
      })
      .filter((r) => r.name.length >= 2);
  }, [bulkText]);

  const selectedCatalogCount = useMemo(
    () => Object.values(selectedCatalog).filter((v) => v.checked).length,
    [selectedCatalog]
  );

  const selectAllVisibleCatalog = (checked: boolean) => {
    setSelectedCatalog((prev) => {
      const next = { ...prev };
      for (const tpl of STANDARD_WAREHOUSE_CATALOG) {
        if (bulkCatFilter === 'all' || tpl.category === bulkCatFilter) {
          next[tpl.key] = { ...next[tpl.key], checked };
        }
      }
      return next;
    });
  };

  const importUserRealInventory = async () => {
    setSaving(true);
    try {
      let targetSiteId = activeSiteId;
      if (!targetSiteId) {
        const siteName = quickSiteName.trim() || 'Obra Principal — 4 Torres';
        const createdSite = await apiFetch<{ id: number }>('/api/worksites', {
          method: 'POST',
          body: JSON.stringify({
            code: 'OBRA-01',
            name: siteName,
            clientName: 'AVA Construções',
            address: 'Canteiro Principal (4 Torres)',
            city: '',
            engineerName: '',
            startDate: todayISO(),
            expectedEndDate: '',
            budget: 0,
            status: 'em_andamento',
            notes: '',
          }),
        });
        targetSiteId = createdSite.id;
      }

      const res = await apiFetch<{
        createdCount: number;
        skippedCount: number;
        unitsCreated: number;
        items: WarehouseItem[];
      }>('/api/warehouse/items/bulk', {
        method: 'POST',
        body: JSON.stringify({
          worksiteId: targetSiteId,
          defaultTowers: ['Torre 1', 'Torre 2', 'Torre 3', 'Torre 4'],
          items: USER_INVENTORY_LIST.map((tpl) => ({
            name: tpl.name,
            category: tpl.category,
            trackingMode: tpl.trackingMode,
            totalQty: tpl.defaultQty,
            inUseCount: tpl.inUseCount || 0,
            minQty: tpl.minQty,
            unit: tpl.unit,
            requiresReturn: tpl.requiresReturn,
            unitPrefix: tpl.unitPrefix || '',
            notes: tpl.notes || '',
          })),
        }),
      });

      // Registrar automaticamente a saída de hoje: 15 luvas mistas (carpinteiro + raspa/couro)
      const createdList = res.items ?? [];
      const carpItem = createdList.find((i) => /luva.*carpinteiro/i.test(i.name));
      const raspaItem = createdList.find((i) => /luva.*(raspa|couro)/i.test(i.name));
      const carpOut = Math.max(0, parseInt(mixedCarpQty, 10) || 8);
      const raspaOut = Math.max(0, parseInt(mixedRaspaQty, 10) || 7);
      const reasonText = `Produção hoje — ${carpOut + raspaOut} luvas mistas (${carpOut} carpinteiro + ${raspaOut} raspa/couro)`;
      if (carpItem && carpOut > 0) {
        await apiFetch(`/api/warehouse/items/${carpItem.id}/adjust-stock`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'saida', quantity: carpOut, date: selectedDate, reason: reasonText }),
        });
      }
      if (raspaItem && raspaOut > 0) {
        await apiFetch(`/api/warehouse/items/${raspaItem.id}/adjust-stock`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'saida', quantity: raspaOut, date: selectedDate, reason: reasonText }),
        });
      }

      notify(
        'success',
        `${res.createdCount} itens da sua lista cadastrados (incluindo Óculos Escuro 130, Óculos Claro 130, Broca para Martelete, Disco Pequeno e saída de ${carpOut + raspaOut} luvas mistas de hoje).`
      );
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao importar lista do almoxarifado.');
    } finally {
      setSaving(false);
    }
  };

  const pendingInventoryAdditions = useMemo(() => {
    const existingNames = new Set(items.map((i) => i.name.trim().toLowerCase()));
    return USER_INVENTORY_LIST.filter(
      (tpl) => !existingNames.has(tpl.name.trim().toLowerCase())
    );
  }, [items]);

  const hasMixedGlovesExitLogged = useMemo(
    () =>
      (data?.auditLogs ?? []).some(
        (l) => l.action === 'EPI_STOCK_OUT' && /luvas mistas/i.test(l.summary)
      ),
    [data?.auditLogs]
  );

  const needsPendingBatchSync =
    items.length >= 5 &&
    !dismissPendingUpdate &&
    (pendingInventoryAdditions.length > 0 || !hasMixedGlovesExitLogged);

  const applyPendingInventoryUpdate = async () => {
    if (!activeSiteId) {
      notify('error', 'Selecione uma obra antes de aplicar a atualização.');
      return;
    }
    const carpOut = Math.max(0, parseInt(mixedCarpQty, 10) || 0);
    const raspaOut = Math.max(0, parseInt(mixedRaspaQty, 10) || 0);

    setSaving(true);
    try {
      let addedCount = 0;
      if (pendingInventoryAdditions.length > 0) {
        const bulkRes = await apiFetch<{ createdCount: number }>('/api/warehouse/items/bulk', {
          method: 'POST',
          body: JSON.stringify({
            worksiteId: activeSiteId,
            defaultTowers: ['Torre 1', 'Torre 2', 'Torre 3', 'Torre 4'],
            items: pendingInventoryAdditions.map((tpl) => ({
              name: tpl.name,
              category: tpl.category,
              trackingMode: tpl.trackingMode,
              totalQty: tpl.defaultQty,
              inUseCount: tpl.inUseCount || 0,
              minQty: tpl.minQty,
              unit: tpl.unit,
              requiresReturn: tpl.requiresReturn,
              unitPrefix: tpl.unitPrefix || '',
              notes: tpl.notes || '',
            })),
          }),
        });
        addedCount = bulkRes.createdCount;
      }

      let glovesLogged = 0;
      if (!hasMixedGlovesExitLogged && carpOut + raspaOut > 0) {
        const carpItem = items.find((i) => /luva.*carpinteiro/i.test(i.name));
        const raspaItem = items.find((i) => /luva.*(raspa|couro)/i.test(i.name));
        const reasonText = `Produção hoje — ${carpOut + raspaOut} luvas mistas (${carpOut} carpinteiro + ${raspaOut} raspa/couro)`;
        if (carpItem && carpOut > 0) {
          await apiFetch(`/api/warehouse/items/${carpItem.id}/adjust-stock`, {
            method: 'POST',
            body: JSON.stringify({
              mode: 'saida',
              quantity: Math.min(carpOut, carpItem.availableQty),
              date: selectedDate,
              reason: reasonText,
            }),
          });
          glovesLogged += Math.min(carpOut, carpItem.availableQty);
        }
        if (raspaItem && raspaOut > 0) {
          await apiFetch(`/api/warehouse/items/${raspaItem.id}/adjust-stock`, {
            method: 'POST',
            body: JSON.stringify({
              mode: 'saida',
              quantity: Math.min(raspaOut, raspaItem.availableQty),
              date: selectedDate,
              reason: reasonText,
            }),
          });
          glovesLogged += Math.min(raspaOut, raspaItem.availableQty);
        }
      }

      const parts: string[] = [];
      if (addedCount > 0) parts.push(`${addedCount} item(ns) novo(s) gravado(s)`);
      if (glovesLogged > 0) parts.push(`saída de ${glovesLogged} luvas mistas registrada`);
      notify('success', parts.length > 0 ? `Almoxarifado atualizado: ${parts.join(' + ')}.` : 'Nenhuma pendência restante.');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao gravar atualização do almoxarifado.');
    } finally {
      setSaving(false);
    }
  };

  const submitBulkCatalog = async () => {
    if (!activeSiteId) {
      notify('error', 'Cadastre uma obra primeiro.');
      return;
    }
    const defaultTowers = bulkTowersText
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean);

    const payloadItems =
      bulkMode === 'catalogo'
        ? STANDARD_WAREHOUSE_CATALOG.filter((tpl) => selectedCatalog[tpl.key]?.checked).map(
            (tpl) => {
              const cfg = selectedCatalog[tpl.key];
              return {
                name: tpl.name,
                category: tpl.category,
                trackingMode: cfg.numerado ? 'numerado' : 'quantidade',
                totalQty: Math.max(0, Number.isFinite(cfg.qty) ? cfg.qty : 0),
                inUseCount: tpl.inUseCount || 0,
                minQty: tpl.minQty,
                unit: tpl.unit,
                requiresReturn: tpl.requiresReturn,
                unitPrefix: tpl.unitPrefix || '',
                notes: tpl.notes || '',
              };
            }
          )
        : parseBulkTextLines.map((row) => ({
            name: row.name,
            category: row.category,
            trackingMode: row.trackingMode,
            totalQty: row.totalQty,
            inUseCount: 0,
            minQty: 1,
            unit: row.unit,
            requiresReturn: row.requiresReturn,
            unitPrefix: '',
            notes: '',
          }));

    if (payloadItems.length === 0) {
      notify('error', 'Marque ao menos um item ou cole sua lista de ferramentas.');
      return;
    }

    setSaving(true);
    try {
      const res = await apiFetch<{ createdCount: number; unitsCreated: number }>(
        '/api/warehouse/items/bulk',
        {
          method: 'POST',
          body: JSON.stringify({
            worksiteId: activeSiteId,
            defaultTowers,
            items: payloadItems,
          }),
        }
      );
      notify(
        'success',
        `${res.createdCount} item(ns) cadastrado(s) no almoxarifado${
          res.unitsCreated > 0 ? ` (${res.unitsCreated} unidades numeradas geradas)` : ''
        }.`
      );
      setShowBulkModal(false);
      setBulkText('');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro no cadastro em lote.');
    } finally {
      setSaving(false);
    }
  };

  // ---- NUMBERED UNIT ACTIONS ----
  const addNumberedUnit = async (e: React.FormEvent, itemId: number) => {
    e.preventDefault();
    if (!newUnitForm.unitCode.trim()) return;
    setSaving(true);
    try {
      await apiFetch('/api/warehouse/units', {
        method: 'POST',
        body: JSON.stringify({
          itemId,
          unitCode: newUnitForm.unitCode.trim().toUpperCase(),
          serialOrBrand: newUnitForm.serialOrBrand.trim(),
          defaultTower: newUnitForm.defaultTower.trim(),
          condition: 'ok',
          status: 'disponivel',
        }),
      });
      notify('success', `Unidade ${newUnitForm.unitCode.toUpperCase()} adicionada.`);
      setShowAddUnitForm(null);
      setNewUnitForm({ unitCode: '', serialOrBrand: '', defaultTower: 'Torre 1' });
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao adicionar unidade.');
    } finally {
      setSaving(false);
    }
  };

  const updateUnitQuick = async (
    unitId: number,
    patch: Partial<{
      unitCode: string;
      serialOrBrand: string;
      defaultTower: string;
      condition: WarehouseItemUnit['condition'];
      status: WarehouseItemUnit['status'];
      lastDamageNote: string;
    }>
  ) => {
    setSaving(true);
    try {
      await apiFetch(`/api/warehouse/units/${unitId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      notify('success', 'Unidade atualizada.');
      setEditingUnit(null);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao atualizar unidade.');
    } finally {
      setSaving(false);
    }
  };

  // ---- CHECKLIST GROUPING BY TOWER & BY WORKER FICHA ----
  const checklistFiltered = useMemo(() => {
    const q = fichaSearch.trim().toLowerCase();
    const workersWithPendingOpen = new Set(
      checkouts
        .filter((c) => c.status === 'retirado' || c.status === 'nao_devolvido')
        .map((c) => c.workerId)
    );
    return checkouts.filter((c) => {
      if (towerFilter !== 'todas' && c.tower !== towerFilter) return false;
      if (q) {
        const w = workerMap.get(c.workerId);
        const item = itemMap.get(c.itemId);
        const unit = c.unitId ? unitMap.get(c.unitId) : null;
        const match =
          (w?.fullName || '').toLowerCase().includes(q) ||
          (w?.role || '').toLowerCase().includes(q) ||
          (item?.name || '').toLowerCase().includes(q) ||
          (unit?.unitCode || '').toLowerCase().includes(q) ||
          c.tower.toLowerCase().includes(q);
        if (!match) return false;
      }
      if (checklistView === 'abertos') {
        if (c.status === 'retirado' || c.status === 'nao_devolvido') return true;
        // Also display today's EPI/consumables attached to a worker who already has an open ficha
        return (
          c.status === 'consumido_epi' &&
          c.date === selectedDate &&
          workersWithPendingOpen.has(c.workerId)
        );
      }
      if (checklistView === 'dia') {
        return c.date === selectedDate;
      }
      return c.status === 'devolvido_avaria' || c.status === 'nao_devolvido';
    });
  }, [checkouts, checklistView, towerFilter, fichaSearch, selectedDate, workerMap, itemMap, unitMap]);

  const checkoutsByTower = useMemo(() => {
    const groups = new Map<string, ToolCheckout[]>();
    for (const c of checklistFiltered) {
      const list = groups.get(c.tower) ?? [];
      list.push(c);
      groups.set(c.tower, list);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b, 'pt-BR'));
  }, [checklistFiltered]);

  const checkoutsByWorkerFicha = useMemo(() => {
    const groups = new Map<
      number,
      { workerId: number; workerName: string; primaryTower: string; list: ToolCheckout[] }
    >();
    const sorted = [...checklistFiltered].sort((a, b) => b.id - a.id);
    for (const c of sorted) {
      const existing = groups.get(c.workerId);
      if (!existing) {
        groups.set(c.workerId, {
          workerId: c.workerId,
          workerName: workerMap.get(c.workerId)?.fullName || 'Colaborador',
          primaryTower: c.tower,
          list: [c],
        });
      } else {
        existing.list.push(c);
      }
    }
    return Array.from(groups.values()).sort((a, b) =>
      a.workerName.localeCompare(b.workerName, 'pt-BR')
    );
  }, [checklistFiltered, workerMap]);

  const quickAddFilteredItems = useMemo(() => {
    const q = normalizeSearch(quickAddSearch.trim());
    return items.filter((item) => {
      const itemUnits = unitsByItemId.get(item.id) ?? [];
      const isNumbered = item.trackingMode === 'numerado' || itemUnits.length > 0;
      const hasStock = isNumbered
        ? itemUnits.some((u) => u.status === 'disponivel')
        : item.availableQty > 0;
      if (!hasStock) return false;
      if (!q) return true;
      return (
        normalizeSearch(item.name).includes(q) ||
        itemUnits.some((u) => normalizeSearch(u.unitCode).includes(q))
      );
    });
  }, [items, unitsByItemId, quickAddSearch]);

  // Numbered units currently marked em_uso on-site without an open tool_checkout (e.g. initial inventory in obra)
  const fieldUnitsWithoutCheckout = useMemo(() => {
    const openUnitIds = new Set(
      checkouts
        .filter((c) => c.unitId && (c.status === 'retirado' || c.status === 'nao_devolvido'))
        .map((c) => c.unitId as number)
    );
    return units.filter(
      (u) =>
        u.status === 'em_uso' &&
        !openUnitIds.has(u.id) &&
        (towerFilter === 'todas' || (u.lastTower || u.defaultTower || 'Obra') === towerFilter)
    );
  }, [units, checkouts, towerFilter]);

  const activeWorksite = useMemo(
    () => worksites.find((w) => w.id === activeSiteId) ?? null,
    [worksites, activeSiteId]
  );

  // ---- END-OF-DAY PRINTABLE REPORT DATA ----
  const reportData = useMemo(() => {
    const matchesTower = (tw: string) =>
      reportTowerFilter === 'todas' || tw === reportTowerFilter;

    // Everything that went out on selectedDate
    const dayOuts = checkouts
      .filter((c) => c.date === selectedDate && matchesTower(c.tower))
      .sort((a, b) => a.tower.localeCompare(b.tower, 'pt-BR') || a.id - b.id);

    // Everything returned on selectedDate (or checked out on selectedDate and returned)
    const returnedOk = checkouts.filter(
      (c) =>
        matchesTower(c.tower) &&
        c.status === 'devolvido_ok' &&
        (c.date === selectedDate || (c.returnedAt && c.returnedAt.slice(0, 10) === selectedDate))
    );

    const returnedDamaged = checkouts.filter(
      (c) =>
        matchesTower(c.tower) &&
        c.status === 'devolvido_avaria' &&
        (c.date === selectedDate || (c.returnedAt && c.returnedAt.slice(0, 10) === selectedDate))
    );

    // Not returned / still open on towers (including partial returns where returnedQty < quantity)
    const notReturnedCheckouts = checkouts.filter((c) => {
      if (!matchesTower(c.tower)) return false;
      const isPending = c.status === 'retirado' || c.status === 'nao_devolvido';
      if (!isPending) return false;
      if (!reportIncludePrevOpen && c.date !== selectedDate) return false;
      return true;
    });

    // Numbered units marked em_uso without an open checkout
    const openUnitIds = new Set(
      checkouts
        .filter((c) => c.unitId && (c.status === 'retirado' || c.status === 'nao_devolvido'))
        .map((c) => c.unitId as number)
    );
    const untrackedInFieldUnits = units.filter((u) => {
      if (u.status !== 'em_uso' || openUnitIds.has(u.id)) return false;
      const tw = u.lastTower || u.defaultTower || 'Obra';
      return matchesTower(tw);
    });

    // Per-tower summary table
    const towerMap = new Map<
      string,
      { tower: string; saiu: number; voltouOk: number; avaria: number; naoVoltou: number }
    >();
    const ensureTower = (tw: string) => {
      const key = tw || 'Sem Torre';
      if (!towerMap.has(key)) {
        towerMap.set(key, { tower: key, saiu: 0, voltouOk: 0, avaria: 0, naoVoltou: 0 });
      }
      return towerMap.get(key)!;
    };

    for (const c of dayOuts) {
      ensureTower(c.tower).saiu += c.quantity;
    }
    for (const c of returnedOk) {
      ensureTower(c.tower).voltouOk += c.returnedQty || c.quantity;
    }
    for (const c of returnedDamaged) {
      ensureTower(c.tower).avaria += c.returnedQty || c.quantity;
    }
    for (const c of notReturnedCheckouts) {
      const pendingQty = Math.max(1, c.quantity - (c.returnedQty ?? 0));
      ensureTower(c.tower).naoVoltou += pendingQty;
    }
    for (const u of untrackedInFieldUnits) {
      ensureTower(u.lastTower || u.defaultTower || 'Obra').naoVoltou += 1;
    }

    const byTower = Array.from(towerMap.values()).sort((a, b) =>
      a.tower.localeCompare(b.tower, 'pt-BR')
    );

    const totalSaiuQty = dayOuts.reduce((sum, c) => sum + c.quantity, 0);
    const totalVoltouOkQty = returnedOk.reduce((sum, c) => sum + (c.returnedQty || c.quantity), 0);
    const totalAvariaQty = returnedDamaged.reduce(
      (sum, c) => sum + (c.returnedQty || c.quantity),
      0
    );
    const totalNaoVoltouQty =
      notReturnedCheckouts.reduce(
        (sum, c) => sum + Math.max(1, c.quantity - (c.returnedQty ?? 0)),
        0
      ) + untrackedInFieldUnits.length;

    return {
      dayOuts,
      returnedOk,
      returnedDamaged,
      notReturnedCheckouts,
      untrackedInFieldUnits,
      byTower,
      totalSaiuQty,
      totalVoltouOkQty,
      totalAvariaQty,
      totalNaoVoltouQty,
    };
  }, [checkouts, units, selectedDate, reportTowerFilter, reportIncludePrevOpen]);

  const exportDailyReportCSV = () => {
    const rows: Array<Array<string | number>> = [];
    for (const c of reportData.notReturnedCheckouts) {
      const item = itemMap.get(c.itemId);
      const unit = c.unitId ? unitMap.get(c.unitId) : null;
      const worker = workerMap.get(c.workerId);
      const pendingQty = Math.max(1, c.quantity - (c.returnedQty ?? 0));
      rows.push([
        'NAO_VOLTOU',
        c.tower,
        worker?.fullName || '—',
        item?.name || 'Item',
        unit?.unitCode || '—',
        c.quantity,
        c.returnedQty ?? 0,
        pendingQty,
        formatDateBR(c.date),
        c.damageNote || c.notes || '',
      ]);
    }
    for (const u of reportData.untrackedInFieldUnits) {
      const item = itemMap.get(u.itemId);
      const worker = u.lastWorkerId ? workerMap.get(u.lastWorkerId) : null;
      rows.push([
        'EM_USO_OBRA',
        u.lastTower || u.defaultTower || 'Obra',
        worker?.fullName || 'Sem ficha',
        item?.name || 'Máquina',
        u.unitCode,
        1,
        0,
        1,
        formatDateBR(selectedDate),
        u.lastDamageNote || '',
      ]);
    }
    for (const c of reportData.returnedDamaged) {
      const item = itemMap.get(c.itemId);
      const unit = c.unitId ? unitMap.get(c.unitId) : null;
      const worker = workerMap.get(c.workerId);
      rows.push([
        'VOLTOU_AVARIA',
        c.tower,
        worker?.fullName || '—',
        item?.name || 'Item',
        unit?.unitCode || '—',
        c.quantity,
        c.returnedQty || c.quantity,
        0,
        formatDateBR(c.date),
        `${c.returnCondition || 'avaria'}: ${c.damageNote || ''}`,
      ]);
    }
    for (const c of reportData.returnedOk) {
      const item = itemMap.get(c.itemId);
      const unit = c.unitId ? unitMap.get(c.unitId) : null;
      const worker = workerMap.get(c.workerId);
      rows.push([
        'VOLTOU_OK',
        c.tower,
        worker?.fullName || '—',
        item?.name || 'Item',
        unit?.unitCode || '—',
        c.quantity,
        c.returnedQty || c.quantity,
        0,
        formatDateBR(c.date),
        c.notes || '',
      ]);
    }
    for (const c of reportData.dayOuts.filter((x) => x.status === 'consumido_epi')) {
      const item = itemMap.get(c.itemId);
      const worker = workerMap.get(c.workerId);
      rows.push([
        'EPI_ENTREGUE',
        c.tower,
        worker?.fullName || '—',
        item?.name || 'EPI',
        '—',
        c.quantity,
        0,
        0,
        formatDateBR(c.date),
        c.notes || '',
      ]);
    }

    downloadCSV(
      `almoxarifado-${selectedDate}.csv`,
      [
        'Situacao',
        'Torre',
        'Funcionario',
        'Item',
        'Numeracao',
        'Qtd_Saiu',
        'Qtd_Voltou',
        'Qtd_Pendente',
        'Data_Saida',
        'Observacao',
      ],
      rows
    );
    notify('success', 'Relatório CSV exportado.');
  };

  // ---- RELATÓRIO IMPRESSO DE PEDIDOS / ITENS EM FALTA ----
  const allRestockItems = useMemo(
    () => getEffectivePurchaseItems(items, purchasePrefs),
    [items, purchasePrefs]
  );

  const restockIdSet = useMemo(
    () => new Set(allRestockItems.map((i) => i.id)),
    [allRestockItems]
  );

  const manualOrderIdSet = useMemo(
    () => new Set(purchasePrefs.manualIds),
    [purchasePrefs.manualIds]
  );

  const excludedRestockItems = useMemo(() => {
    const excludedSet = new Set(purchasePrefs.excludedIds);
    return items.filter((i) => excludedSet.has(i.id) && isAutoPurchaseItem(i));
  }, [items, purchasePrefs.excludedIds]);

  const addableCatalogItems = useMemo(
    () => items.filter((i) => !restockIdSet.has(i.id)),
    [items, restockIdSet]
  );

  const allAutoShortageItems = useMemo(() => {
    return items
      .filter((i) => isAutoPurchaseItem(i))
      .sort((a, b) => {
        const aZero = a.availableQty === 0 && a.totalQty === 0 ? 0 : a.availableQty === 0 ? 1 : 2;
        const bZero = b.availableQty === 0 && b.totalQty === 0 ? 0 : b.availableQty === 0 ? 1 : 2;
        if (aZero !== bZero) return aZero - bZero;
        return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base', numeric: true });
      });
  }, [items]);

  const restockPickerItems = useMemo(() => {
    const base =
      restockPickerMode === 'falta'
        ? allAutoShortageItems
        : [...items].sort((a, b) =>
            a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base', numeric: true })
          );
    const byCat =
      restockCatFilter === 'all'
        ? base
        : restockCatFilter === 'epi'
          ? base.filter((i) => isEffectiveEpi(i))
          : base.filter((i) => i.category === restockCatFilter);
    const q = restockPickerSearch
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (!q) return byCat;
    return byCat.filter((i) =>
      i.name
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .includes(q)
    );
  }, [allAutoShortageItems, items, restockPickerMode, restockCatFilter, restockPickerSearch]);

  const restockReportItems = useMemo(() => {
    if (restockCatFilter === 'all') return allRestockItems;
    if (restockCatFilter === 'epi') return allRestockItems.filter((i) => isEffectiveEpi(i));
    return allRestockItems.filter((i) => i.category === restockCatFilter);
  }, [allRestockItems, restockCatFilter]);

  const restockOrderByCategory = useMemo(() => {
    const order: WarehouseCategory[] = [
      'epi',
      'ferramenta_eletrica',
      'ferramenta_manual',
      'medicao',
      'acessorio',
    ];
    type OrderEntry =
      | { kind: 'catalog'; item: WarehouseItem; name: string; seq: number }
      | { kind: 'extra'; extra: (typeof extraOrderItems)[number]; name: string; seq: number };

    const groups = new Map<WarehouseCategory, OrderEntry[]>();
    for (const cat of order) groups.set(cat, []);

    for (const item of restockReportItems) {
      const effectiveCat: WarehouseCategory = isEffectiveEpi(item) ? 'epi' : item.category;
      const list = groups.get(effectiveCat);
      const entry: OrderEntry = { kind: 'catalog', item, name: item.name, seq: 0 };
      if (list) list.push(entry);
      else groups.set(effectiveCat, [entry]);
    }

    for (const ex of extraOrderItems) {
      const inferredCat: WarehouseCategory = inferItemDefaultsFromName(ex.name).category;
      if (restockCatFilter !== 'all' && restockCatFilter !== inferredCat) continue;
      const list = groups.get(inferredCat);
      const entry: OrderEntry = { kind: 'extra', extra: ex, name: ex.name, seq: 0 };
      if (list) list.push(entry);
      else groups.set(inferredCat, [entry]);
    }

    let runningSeq = 0;
    return order
      .map((cat) => {
        const sorted = (groups.get(cat) ?? [])
          .sort((a, b) =>
            a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base', numeric: true })
          )
          .map((entry) => ({ ...entry, seq: ++runningSeq }));
        return {
          category: cat,
          label: CATEGORY_LABELS[cat],
          entries: sorted,
        };
      })
      .filter((g) => g.entries.length > 0);
  }, [restockReportItems, extraOrderItems, restockCatFilter]);

  const getSuggestedOrderQty = (item: WarehouseItem): number => {
    const raw = orderQtyOverrides[item.id];
    if (raw !== undefined) {
      const parsed = parseInt(raw, 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return Math.max(item.minQty - item.availableQty, item.minQty, 10);
  };

  const getOrderNote = (item: WarehouseItem): string => {
    if (orderNoteOverrides[item.id] !== undefined) return orderNoteOverrides[item.id];
    if (item.notes && item.notes.trim()) return item.notes.trim();
    if (manualOrderIdSet.has(item.id) && !isAutoPurchaseItem(item)) {
      return 'Incluído manualmente no pedido';
    }
    return item.availableQty === 0 ? 'Reposição urgente' : 'Reposição de estoque';
  };

  const addCatalogItemToOrder = (itemId: number, qtyStr?: string) => {
    const item = itemMap.get(itemId);
    if (!item) return;
    const parsedQty = qtyStr ? parseInt(qtyStr, 10) : NaN;
    updatePurchasePrefs((prev) => ({
      ...prev,
      excludedIds: prev.excludedIds.filter((id) => id !== itemId),
      manualIds: prev.manualIds.includes(itemId) ? prev.manualIds : [...prev.manualIds, itemId],
      qtyOverrides:
        Number.isFinite(parsedQty) && parsedQty > 0
          ? { ...prev.qtyOverrides, [itemId]: String(parsedQty) }
          : prev.qtyOverrides,
    }));
    notify('success', `"${item.name}" adicionado ao relatório de pedidos.`);
  };

  const handleAddCatalogItemSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const id = Number(catalogAddItemId);
    if (!id) return;
    addCatalogItemToOrder(id, catalogAddQty);
    setCatalogAddItemId('');
    setCatalogAddQty('10');
  };

  const removeCatalogItemFromOrder = (item: WarehouseItem) => {
    updatePurchasePrefs((prev) => ({
      ...prev,
      manualIds: prev.manualIds.filter((id) => id !== item.id),
      excludedIds:
        isAutoPurchaseItem(item) && !prev.excludedIds.includes(item.id)
          ? [...prev.excludedIds, item.id]
          : prev.excludedIds,
    }));
    notify('info', `"${item.name}" removido do relatório de pedidos.`);
  };

  const restoreAllExcludedOrderItems = () => {
    updatePurchasePrefs((prev) => ({ ...prev, excludedIds: [] }));
    notify('success', 'Itens em falta marcados para o pedido.');
  };

  const clearEntireOrderSelection = () => {
    const allAutoIds = items.filter((i) => isAutoPurchaseItem(i)).map((i) => i.id);
    updatePurchasePrefs((prev) => ({
      ...prev,
      excludedIds: allAutoIds,
      manualIds: [],
      extraItems: [],
    }));
    notify('info', 'Seleção do pedido limpa. Marque apenas os itens que deseja pedir.');
  };

  const toggleItemInPurchaseList = (item: WarehouseItem) => {
    if (restockIdSet.has(item.id)) {
      removeCatalogItemFromOrder(item);
    } else {
      addCatalogItemToOrder(item.id);
    }
  };

  const addExtraOrderItem = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = extraItemName.trim();
    if (!cleanName) return;
    const qty = Math.max(1, parseInt(extraItemQty, 10) || 1);
    updatePurchasePrefs((prev) => ({
      ...prev,
      extraItems: [
        ...prev.extraItems,
        {
          id: `extra-${Date.now()}`,
          name: cleanName,
          unit: extraItemUnit.trim() || 'un',
          qty,
          note: extraItemNote.trim() || 'Item avulso em falta',
        },
      ],
    }));
    setExtraItemName('');
    setExtraItemQty('10');
    setExtraItemNote('');
    notify('success', `"${cleanName}" adicionado ao relatório de pedidos.`);
  };

  const exportRestockReportCSV = () => {
    const rows: (string | number)[][] = restockOrderByCategory.flatMap((group) =>
      group.entries.map((entry) =>
        entry.kind === 'catalog'
          ? [group.label, entry.item.name, getSuggestedOrderQty(entry.item), entry.item.unit]
          : [group.label, entry.extra.name, entry.extra.qty, entry.extra.unit]
      )
    );
    downloadCSV(
      `pedido-reposicao-${selectedDate}.csv`,
      ['Categoria', 'Item', 'Quantidade', 'Unidade'],
      rows
    );
    notify('success', 'Lista de pedidos em CSV exportada.');
  };

  // ---- FULL INVENTORY REPORT DATA & EXPORT ----
  const itemsInStockCount = useMemo(
    () => items.filter((i) => i.totalQty > 0 || i.availableQty > 0).length,
    [items]
  );

  const zeroStockCount = useMemo(
    () => items.filter((i) => i.totalQty === 0 && i.availableQty === 0).length,
    [items]
  );

  const inventoryReportItems = useMemo(() => {
    return items
      .filter((i) => {
        if (!inventoryIncludeZero && i.totalQty === 0 && i.availableQty === 0) return false;
        if (inventoryCatFilter === 'epi') return isEffectiveEpi(i);
        if (inventoryCatFilter !== 'all' && i.category !== inventoryCatFilter) return false;
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));
  }, [items, inventoryCatFilter, inventoryIncludeZero]);

  const inventoryByCategory = useMemo(() => {
    const order: WarehouseCategory[] = [
      'ferramenta_eletrica',
      'ferramenta_manual',
      'medicao',
      'epi',
      'acessorio',
    ];
    const groups = new Map<WarehouseCategory, WarehouseItem[]>();
    for (const cat of order) groups.set(cat, []);
    for (const item of inventoryReportItems) {
      const effectiveCat: WarehouseCategory = isEffectiveEpi(item) ? 'epi' : item.category;
      const list = groups.get(effectiveCat);
      if (list) list.push(item);
      else groups.set(effectiveCat, [item]);
    }
    return order
      .map((cat) => ({
        category: cat,
        label: CATEGORY_LABELS[cat],
        items: groups.get(cat) ?? [],
      }))
      .filter((g) => g.items.length > 0);
  }, [inventoryReportItems]);

  const inventoryTotals = useMemo(() => {
    let available = 0;
    let inField = 0;
    let total = 0;
    for (const item of inventoryReportItems) {
      available += item.availableQty;
      inField += Math.max(0, item.totalQty - item.availableQty);
      total += item.totalQty;
    }
    return { available, inField, total };
  }, [inventoryReportItems]);

  const buildInventoryObservation = (item: WarehouseItem): string => {
    const itemUnits = unitsByItemId.get(item.id) ?? [];
    const brokenUnits = itemUnits.filter(
      (u) => u.condition === 'danificada' || u.condition === 'manutencao' || u.status === 'manutencao'
    );
    const parts: string[] = [];
    if (brokenUnits.length > 0) {
      const details = brokenUnits
        .map((u) => (u.lastDamageNote ? `${u.unitCode}: ${u.lastDamageNote}` : u.unitCode))
        .join(', ');
      parts.push(
        `${brokenUnits.length} quebrado(s)/manutenção${details ? ` (${details})` : ''}`
      );
    }
    const cleanNote = (item.notes || '')
      .replace(/\s*·?\s*contagem\s+\d{2}\/\d{2}\/\d{2,4}/gi, '')
      .replace(/^contagem\s+\d{2}\/\d{2}\/\d{2,4}\s*$/gi, '')
      .trim();
    if (cleanNote) parts.push(cleanNote);
    return parts.join(' · ');
  };

  const exportFullInventoryCSV = () => {
    const rows: (string | number)[][] = [];
    for (const group of inventoryByCategory) {
      for (const item of group.items) {
        rows.push([
          group.label,
          item.name,
          item.totalQty,
          item.unit,
          buildInventoryObservation(item),
        ]);
      }
    }
    downloadCSV(
      `inventario-obra-${selectedDate}.csv`,
      ['Categoria', 'Item', 'Total_na_Obra', 'Unidade', 'Observacoes'],
      rows
    );
    notify('success', 'Inventário completo do almoxarifado exportado em CSV.');
  };

  const numberedItems = useMemo(
    () => items.filter((i) => i.trackingMode === 'numerado' || units.some((u) => u.itemId === i.id)),
    [items, units]
  );

  // ---- EPIs & CONTABILIDADE DATA & HANDLERS ----
  const epiItems = useMemo(() => {
    const q = normalizeSearch(epiSearch.trim());
    return items
      .filter((i) => {
        const isEpiOrConsumable =
          isEffectiveEpi(i) || (epiIncludeConsumables && !i.requiresReturn);
        if (!isEpiOrConsumable) return false;
        if (!q) return true;
        return (
          normalizeSearch(i.name).includes(q) ||
          normalizeSearch(i.notes || '').includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));
  }, [items, epiIncludeConsumables, epiSearch]);

  const epiQuantityItems = useMemo(
    () => epiItems.filter((i) => i.trackingMode === 'quantidade'),
    [epiItems]
  );

  const selectedEpiItem = useMemo(() => {
    const idNum = Number(epiItemId);
    if (idNum > 0) {
      const found = epiQuantityItems.find((i) => i.id === idNum);
      if (found) return found;
    }
    return epiQuantityItems[0] ?? null;
  }, [epiItemId, epiQuantityItems]);

  const epiItemIdsSet = useMemo(() => new Set(epiItems.map((i) => i.id)), [epiItems]);

  const epiAuditLogs = useMemo(() => {
    const allLogs = data?.auditLogs ?? [];
    const actions = new Set(['EPI_STOCK_OUT', 'EPI_STOCK_IN', 'EPI_STOCK_AUDIT']);
    return allLogs.filter(
      (l) =>
        actions.has(l.action) &&
        l.entityType === 'warehouse_item' &&
        (l.entityId === null || epiItemIdsSet.has(l.entityId) || itemMap.has(l.entityId))
    );
  }, [data?.auditLogs, epiItemIdsSet, itemMap]);

  const epiCheckoutsAll = useMemo(
    () =>
      checkouts
        .filter((c) => {
          const it = itemMap.get(c.itemId);
          if (!it) return false;
          const matchesScope =
            isEffectiveEpi(it) || (epiIncludeConsumables && !it.requiresReturn);
          return matchesScope && (c.status === 'consumido_epi' || c.status === 'retirado');
        })
        .sort((a, b) => b.id - a.id),
    [checkouts, itemMap, epiIncludeConsumables]
  );

  const epiStatsByItem = useMemo(() => {
    const map = new Map<number, { outToday: number; outTotal: number }>();
    const addOut = (itemId: number, qty: number, isToday: boolean) => {
      const cur = map.get(itemId) ?? { outToday: 0, outTotal: 0 };
      cur.outTotal += qty;
      if (isToday) cur.outToday += qty;
      map.set(itemId, cur);
    };

    for (const c of checkouts) {
      if (c.status !== 'consumido_epi') continue;
      addOut(c.itemId, c.quantity, c.date === selectedDate);
    }

    for (const log of epiAuditLogs) {
      if (log.action !== 'EPI_STOCK_OUT' || !log.entityId) continue;
      const dateMatch = log.summary.match(/^\[(\d{4}-\d{2}-\d{2})\]/);
      const qtyMatch = log.summary.match(/-(\d+)\s+/);
      const qty = qtyMatch ? Number(qtyMatch[1]) : 0;
      const logDate = dateMatch ? dateMatch[1] : log.createdAt.slice(0, 10);
      if (qty > 0) {
        addOut(log.entityId, qty, logDate === selectedDate);
      }
    }

    return map;
  }, [checkouts, epiAuditLogs, selectedDate]);

  const epiSummary = useMemo(() => {
    let totalStock = 0;
    let totalOutToday = 0;
    let totalOutAll = 0;
    let lowStockCount = 0;
    for (const item of epiItems) {
      totalStock += item.availableQty;
      if (isAutoPurchaseItem(item)) lowStockCount += 1;
      const st = epiStatsByItem.get(item.id);
      if (st) {
        totalOutToday += st.outToday;
        totalOutAll += st.outTotal;
      }
    }
    return { totalStock, totalOutToday, totalOutAll, lowStockCount };
  }, [epiItems, epiStatsByItem]);

  const epiLedgerEntries = useMemo(() => {
    const q = normalizeSearch(epiSearch.trim());
    const workerDeliveries = epiCheckoutsAll
      .filter((c) => c.status === 'consumido_epi')
      .filter((c) => (epiHistoryScope === 'dia' ? c.date === selectedDate : true))
      .filter((c) => {
        if (!q) return true;
        const w = workerMap.get(c.workerId);
        const it = itemMap.get(c.itemId);
        return (
          normalizeSearch(w?.fullName || '').includes(q) ||
          normalizeSearch(it?.name || '').includes(q) ||
          normalizeSearch(c.notes || '').includes(q)
        );
      });

    const stockAdjusts = epiAuditLogs
      .filter((l) => {
        if (l.entityId && !epiItemIdsSet.has(l.entityId)) return false;
        const dateMatch = l.summary.match(/^\[(\d{4}-\d{2}-\d{2})\]/);
        const logDate = dateMatch ? dateMatch[1] : l.createdAt.slice(0, 10);
        if (epiHistoryScope === 'dia' && logDate !== selectedDate) return false;
        if (!q) return true;
        return normalizeSearch(l.summary).includes(q);
      });

    return { workerDeliveries, stockAdjusts };
  }, [
    epiCheckoutsAll,
    epiAuditLogs,
    epiHistoryScope,
    selectedDate,
    epiSearch,
    workerMap,
    itemMap,
    epiItemIdsSet,
  ]);

  const submitEpiExit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEpiItem) {
      notify('error', 'Cadastre ou selecione um EPI antes de registrar saída.');
      return;
    }
    const qtyNum = Math.max(1, parseInt(epiQty, 10) || 1);
    if (qtyNum > selectedEpiItem.availableQty) {
      notify(
        'error',
        `Saldo insuficiente para "${selectedEpiItem.name}": disponível ${selectedEpiItem.availableQty} ${selectedEpiItem.unit}.`
      );
      return;
    }

    setSaving(true);
    try {
      if (epiExitTarget === 'funcionario') {
        const wId = Number(epiWorkerId);
        if (!wId) {
          notify('error', 'Selecione o funcionário que recebeu o EPI (ou mude para Baixa Direta).');
          setSaving(false);
          return;
        }
        const workerName = workerMap.get(wId)?.fullName || 'Funcionário';
        await apiFetch('/api/warehouse/checkouts', {
          method: 'POST',
          body: JSON.stringify({
            worksiteId: selectedEpiItem.worksiteId || activeSiteId,
            itemId: selectedEpiItem.id,
            unitId: null,
            workerId: wId,
            tower: epiTower.trim() || 'Almoxarifado / EPI',
            date: selectedDate,
            quantity: qtyNum,
            notes: epiReason.trim() || 'Saída de EPI',
            consumeDirectly: true,
            appendToOpenFicha: false,
          }),
        });
        notify(
          'success',
          `Saída registrada: -${qtyNum} ${selectedEpiItem.unit} de ${selectedEpiItem.name} para ${workerName}.`
        );
      } else {
        await apiFetch(`/api/warehouse/items/${selectedEpiItem.id}/adjust-stock`, {
          method: 'POST',
          body: JSON.stringify({
            mode: 'saida',
            quantity: qtyNum,
            date: selectedDate,
            reason: epiReason.trim() || 'Saída direta de EPI do estoque',
          }),
        });
        notify(
          'success',
          `Baixa direta registrada: -${qtyNum} ${selectedEpiItem.unit} de ${selectedEpiItem.name} abatido do estoque.`
        );
      }
      setEpiQty('1');
      setEpiReason('');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao registrar saída de EPI.');
    } finally {
      setSaving(false);
    }
  };

  const openEpiRowAdjust = (item: WarehouseItem, mode: 'saida' | 'entrada' | 'acerto') => {
    if (epiAdjustItemId === item.id && epiAdjustMode === mode) {
      setEpiAdjustItemId(null);
      return;
    }
    setEpiAdjustItemId(item.id);
    setEpiAdjustMode(mode);
    setEpiAdjustQty(mode === 'acerto' ? String(item.availableQty) : '1');
    setEpiAdjustReason('');
  };

  const submitEpiStockAdjust = async (item: WarehouseItem) => {
    const qtyNum = parseInt(epiAdjustQty, 10);
    if (Number.isNaN(qtyNum) || qtyNum < (epiAdjustMode === 'acerto' ? 0 : 1)) {
      notify('error', 'Informe uma quantidade válida.');
      return;
    }
    setSaving(true);
    try {
      await apiFetch(`/api/warehouse/items/${item.id}/adjust-stock`, {
        method: 'POST',
        body: JSON.stringify({
          mode: epiAdjustMode,
          quantity: qtyNum,
          date: selectedDate,
          reason:
            epiAdjustReason.trim() ||
            (epiAdjustMode === 'entrada'
              ? 'Reposição de estoque'
              : epiAdjustMode === 'saida'
                ? 'Saída direta de EPI'
                : 'Conferência física / Contabilidade'),
        }),
      });
      notify(
        'success',
        epiAdjustMode === 'entrada'
          ? `Entrada registrada: +${qtyNum} ${item.unit} de ${item.name}.`
          : epiAdjustMode === 'saida'
            ? `Saída registrada: -${qtyNum} ${item.unit} de ${item.name}.`
            : `Saldo conferido e atualizado: ${item.name} agora com ${qtyNum} ${item.unit}.`
      );
      setEpiAdjustItemId(null);
      setEpiAdjustReason('');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao atualizar saldo do EPI.');
    } finally {
      setSaving(false);
    }
  };

  const exportEpiAccountingCSV = () => {
    const rows = epiItems.map((item) => {
      const st = epiStatsByItem.get(item.id) ?? { outToday: 0, outTotal: 0 };
      const statusLabel =
        item.availableQty === 0 && item.totalQty === 0
          ? 'ZERADO'
          : isAutoPurchaseItem(item)
            ? 'ABAIXO_MINIMO'
            : 'OK';
      return [
        item.name,
        CATEGORY_LABELS[item.category],
        item.unit,
        item.availableQty,
        item.minQty,
        st.outToday,
        st.outTotal,
        statusLabel,
        item.notes || '',
      ];
    });
    downloadCSV(
      `contabilidade-epis-${selectedDate}.csv`,
      [
        'Item',
        'Categoria',
        'Unidade',
        'Saldo_Atual',
        'Estoque_Minimo',
        'Saidas_Hoje',
        'Saidas_Acumuladas',
        'Situacao',
        'Observacoes',
      ],
      rows
    );
    notify('success', 'Planilha de contabilidade de EPIs exportada em CSV.');
  };

  return (
    <div className="space-y-5">
      {/* Clean Header — Single Primary CTA */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900">Almoxarifado & EPIs</h1>
          <p className="text-sm text-zinc-500">
            Retirada por ficha, devoluções, saída de EPIs e relatórios impressos.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setTab('relatorio')}
          className="min-h-[40px] inline-flex items-center justify-center gap-2 rounded-lg bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Printer className="w-4 h-4 text-amber-400" />
          <span>Relatórios Impressos</span>
        </button>
      </div>

      {/* Slim Hairline-Divided Summary Bar */}
      <div className="rounded-xl border border-zinc-200 bg-white grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-zinc-100 overflow-hidden no-print">
        <button
          type="button"
          onClick={() => setTab('checklist')}
          className="text-left px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-zinc-50/80 transition-colors cursor-pointer"
        >
          <span className="text-xs text-zinc-500">Em campo</span>
          <span className="text-base font-bold font-mono tabular-nums text-amber-700">
            {openCheckouts.length + fieldUnitsWithoutCheckout.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setTab('checklist');
            setChecklistView('ocorrencias');
          }}
          className="text-left px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-zinc-50/80 transition-colors cursor-pointer"
        >
          <span className="text-xs text-zinc-500">Pendentes / avarias</span>
          <span
            className={`text-base font-bold font-mono tabular-nums ${
              missingCheckouts.length + damagedUnits.length > 0 ? 'text-red-600' : 'text-zinc-900'
            }`}
          >
            {missingCheckouts.length + damagedUnits.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setReportType('pedidos');
            setTab('relatorio');
          }}
          className="text-left px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-zinc-50/80 transition-colors cursor-pointer"
        >
          <span className="text-xs text-zinc-500">Para pedido</span>
          <span
            className={`text-base font-bold font-mono tabular-nums ${
              allRestockItems.length + extraOrderItems.length > 0 ? 'text-red-600' : 'text-zinc-900'
            }`}
          >
            {allRestockItems.length + extraOrderItems.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setTab('numerados')}
          className="text-left px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-zinc-50/80 transition-colors cursor-pointer"
        >
          <span className="text-xs text-zinc-500">Numerados</span>
          <span className="text-base font-bold font-mono tabular-nums text-zinc-900">
            {units.length}
          </span>
        </button>
      </div>

      {/* Clean Underline Navigation Tabs */}
      <div className="border-b border-zinc-200 flex items-center gap-1 overflow-x-auto no-print">
        {(
          [
            { id: 'retirada', label: 'Retirada', icon: PackageCheck },
            {
              id: 'checklist',
              label: 'Fichas',
              count: openCheckouts.length + missingCheckouts.length + fieldUnitsWithoutCheckout.length,
              icon: ClipboardCheck,
            },
            {
              id: 'epis',
              label: 'EPIs',
              count: epiSummary.totalOutToday > 0 ? epiSummary.totalOutToday : undefined,
              icon: HardHat,
            },
            {
              id: 'relatorio',
              label: 'Relatórios',
              count: allRestockItems.length || undefined,
              alert: allRestockItems.length > 0,
              icon: Printer,
            },
            { id: 'numerados', label: 'Numerados', count: units.length || undefined, icon: Hash },
            { id: 'catalogo', label: 'Catálogo', count: items.length || undefined, icon: Box },
          ] as Array<{
            id: WarehouseTab;
            label: string;
            count?: number;
            alert?: boolean;
            icon: React.ComponentType<{ className?: string }>;
          }>
        ).map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[40px] px-3.5 py-2 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 -mb-px transition-colors cursor-pointer ${
                active
                  ? 'border-amber-600 text-zinc-900'
                  : 'border-transparent text-zinc-500 hover:text-zinc-800 hover:border-zinc-300'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-amber-600' : 'text-zinc-400'}`} />
              <span>{t.label}</span>
              {t.count !== undefined && t.count > 0 && (
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    t.alert ? 'text-red-600 font-bold' : active ? 'text-amber-700' : 'text-zinc-400'
                  }`}
                >
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* One-Click Import Banner for User's Real Inventory when not yet imported */}
      {items.length < 5 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-amber-950">
              Lista completa do almoxarifado pronta para gravar ({USER_INVENTORY_LIST.length} itens + saída de 15 luvas)
            </h2>
            <p className="text-xs text-amber-900">
              Inclui todos os materiais e EPIs das duas folhas de sexta-feira (botas de couro/borracha 39–44, uniformes M/G/GG, plugs 20A, brocas, discos, ferramentas manuais, capacetes) já reconciliados com as quantidades e baixas de hoje.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
            {!activeSiteId && (
              <input
                type="text"
                value={quickSiteName}
                onChange={(e) => setQuickSiteName(e.target.value)}
                placeholder="Nome da Obra"
                className="min-h-[42px] w-56 rounded-lg border border-amber-300 bg-white px-3 text-xs font-medium text-zinc-900"
              />
            )}
            <button
              type="button"
              disabled={saving}
              onClick={importUserRealInventory}
              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <ListPlus className="w-4 h-4" />
              <span>
                {saving
                  ? 'Gravando no banco...'
                  : activeSiteId
                    ? `Gravar Minha Lista (${USER_INVENTORY_LIST.length} itens)`
                    : `Criar Obra e Gravar (${USER_INVENTORY_LIST.length} itens)`}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* One-Click Sync Banner for Existing Catalogs */}
      {needsPendingBatchSync && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3 no-print">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-amber-950">
                Atualização pendente do almoxarifado pronta para gravar
              </h2>
              <p className="text-xs text-amber-900">
                {pendingInventoryAdditions.length > 0 && (
                  <>
                    {pendingInventoryAdditions.length} novo(s) item(ns) da lista de sexta-feira:{' '}
                    <strong>
                      {pendingInventoryAdditions
                        .slice(0, 6)
                        .map((i) => (i.defaultQty === 0 ? `${i.name} (0)` : `${i.name} (${i.defaultQty})`))
                        .join(', ')}
                      {pendingInventoryAdditions.length > 6
                        ? ` e mais ${pendingInventoryAdditions.length - 6} itens`
                        : ''}
                    </strong>
                    .{' '}
                  </>
                )}
                {!hasMixedGlovesExitLogged && (
                  <>
                    Saída de produção hoje:{' '}
                    <strong>
                      {(parseInt(mixedCarpQty, 10) || 0) + (parseInt(mixedRaspaQty, 10) || 0)} luvas mistas
                    </strong>{' '}
                    (Luva Carpinteiro + Luva de Raspa/Couro).
                  </>
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDismissPendingUpdate(true)}
              className="p-1.5 rounded-lg text-amber-800 hover:bg-amber-100 cursor-pointer"
              title="Ocultar aviso"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            {!hasMixedGlovesExitLogged ? (
              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-amber-950 mb-0.5">
                    Luva Carpinteiro (pares)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={mixedCarpQty}
                    onChange={(e) => setMixedCarpQty(e.target.value)}
                    className="w-28 min-h-[36px] rounded-lg border border-amber-300 bg-white px-2.5 font-mono text-xs font-bold text-zinc-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-amber-950 mb-0.5">
                    Luva de Raspa / Couro (pares)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={mixedRaspaQty}
                    onChange={(e) => setMixedRaspaQty(e.target.value)}
                    className="w-28 min-h-[36px] rounded-lg border border-amber-300 bg-white px-2.5 font-mono text-xs font-bold text-zinc-900"
                  />
                </div>
                <div className="text-xs font-mono font-bold text-amber-950 pt-4">
                  Total: {(parseInt(mixedCarpQty, 10) || 0) + (parseInt(mixedRaspaQty, 10) || 0)} pares
                </div>
              </div>
            ) : (
              <div />
            )}

            <button
              type="button"
              disabled={saving}
              onClick={applyPendingInventoryUpdate}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{saving ? 'Gravando...' : 'Gravar Atualização Agora'}</span>
            </button>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 1: RETIRADA RÁPIDA (DINÂMICA) */}
      {/* ============================================================ */}
      {tab === 'retirada' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          <div className="lg:col-span-2 space-y-5">
            {/* Step 1: Smart Expandable Worker Picker (Alphabetical + Open/Free Filters) */}
            <section className="rounded-xl border border-zinc-200 bg-white p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-zinc-900">
                  1. Quem está pegando?
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-zinc-500">
                  {workerStatusCounts.withFicha} com ficha · {workerStatusCounts.free} livres
                </span>
              </div>

              {workers.length === 0 ? (
                <div className="rounded-lg border border-dashed border-zinc-200 p-4 text-xs text-zinc-500">
                  Nenhum funcionário ativo cadastrado ainda. Cadastre em <strong>Funcionários</strong>.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {/* Compact Expandable Trigger Bar */}
                  <button
                    type="button"
                    onClick={() => setWorkerPickerOpen((prev) => !prev)}
                    className={`w-full min-h-[48px] rounded-lg border px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                      workerPickerOpen
                        ? 'border-amber-600 bg-amber-50/40'
                        : selectedWorkerId
                          ? 'border-zinc-300 bg-zinc-50/70 hover:border-amber-500'
                          : 'border-zinc-300 bg-white hover:border-amber-500'
                    }`}
                  >
                    <div className="min-w-0">
                      {selectedWorkerId && workerMap.get(selectedWorkerId) ? (
                        <>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-zinc-900 truncate">
                              {workerMap.get(selectedWorkerId)!.fullName}
                            </span>
                            {selectedWorkerFicha ? (
                              <span className="text-[11px] font-semibold text-amber-700 shrink-0">
                                · Ficha aberta ({selectedWorkerFicha.items.length})
                              </span>
                            ) : (
                              <span className="text-[11px] text-emerald-700 shrink-0">· Livre</span>
                            )}
                          </div>
                          <div className="text-xs text-zinc-500 truncate">
                            {workerMap.get(selectedWorkerId)!.role}
                            {workerMap.get(selectedWorkerId)!.teamId &&
                            teamMap.get(workerMap.get(selectedWorkerId)!.teamId!)
                              ? ` · ${teamMap.get(workerMap.get(selectedWorkerId)!.teamId!)!.name}`
                              : ''}
                          </div>
                        </>
                      ) : (
                        <span className="text-sm text-zinc-500">
                          Selecionar funcionário (ordem alfabética A–Z)...
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 shrink-0">
                      <span>{workerPickerOpen ? 'Fechar' : selectedWorkerId ? 'Trocar' : 'Abrir lista'}</span>
                      {workerPickerOpen ? (
                        <ChevronUp className="w-4 h-4 text-zinc-500" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-zinc-500" />
                      )}
                    </span>
                  </button>

                  {/* Compact 1-Line Shortcut for Open Fichas (only when picker is closed) */}
                  {!workerPickerOpen && openFichasList.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-[11px] font-medium text-amber-800 mr-1">
                        Com ficha aberta ({openFichasList.length}):
                      </span>
                      {openFichasList.slice(0, 5).map((f) => {
                        const w = workerMap.get(f.workerId);
                        const isSel = selectedWorkerId === f.workerId;
                        return (
                          <button
                            key={f.workerId}
                            type="button"
                            onClick={() => selectWorkerForCheckout(f.workerId)}
                            className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                              isSel
                                ? 'bg-amber-600 text-white border-amber-600'
                                : 'bg-amber-50/70 text-amber-950 border-amber-200 hover:bg-amber-100'
                            }`}
                          >
                            {w?.fullName || 'Colaborador'} ({f.items.length})
                          </button>
                        );
                      })}
                      {openFichasList.length > 5 && (
                        <button
                          type="button"
                          onClick={() => {
                            setWorkerStatusFilter('com_ficha');
                            setWorkerPickerOpen(true);
                          }}
                          className="text-xs font-medium text-amber-700 hover:text-amber-900 underline px-1.5 cursor-pointer"
                        >
                          +{openFichasList.length - 5} ver todos
                        </button>
                      )}
                    </div>
                  )}

                  {/* Expandable Search & Filter Drawer */}
                  {workerPickerOpen && (
                    <div className="rounded-xl border border-zinc-200 bg-zinc-50/50 p-3 space-y-2.5">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <div className="relative flex-1">
                          <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            autoFocus
                            value={workerSearch}
                            onChange={(e) => setWorkerSearch(e.target.value)}
                            placeholder="Digitar nome, função ou torre..."
                            className="w-full min-h-[36px] rounded-lg border border-zinc-200 bg-white pl-8 pr-8 text-xs text-zinc-900 focus:border-amber-600 focus:outline-none"
                          />
                          {workerSearch && (
                            <button
                              type="button"
                              onClick={() => setWorkerSearch('')}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        {siteTeams.length > 0 && (
                          <select
                            aria-label="Filtrar por equipe ou torre"
                            value={workerTeamFilter}
                            onChange={(e) => setWorkerTeamFilter(e.target.value)}
                            className="min-h-[36px] sm:max-w-[230px] rounded-lg border border-zinc-200 bg-white px-2.5 text-xs text-zinc-700 focus:border-amber-600 focus:outline-none"
                          >
                            <option value="todas">Todas as equipes / torres</option>
                            {siteTeams.map((t) => (
                              <option key={t.id} value={String(t.id)}>
                                {t.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>

                      {/* Smart Status Filter: Todos / Já pegaram / Livres */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(
                          [
                            ['todos', `Todos (${workerStatusCounts.total})`],
                            ['com_ficha', `Já pegaram (${workerStatusCounts.withFicha})`],
                            ['livres', `Livres (${workerStatusCounts.free})`],
                          ] as Array<['todos' | 'com_ficha' | 'livres', string]>
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => setWorkerStatusFilter(mode)}
                            className={`px-3 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                              workerStatusFilter === mode
                                ? 'bg-zinc-900 text-white border-zinc-900'
                                : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-100'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      {/* Fast Alphabetical List */}
                      {filteredWorkers.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-zinc-200 bg-white p-4 text-center text-xs text-zinc-500">
                          Nenhum funcionário encontrado com esse filtro.
                        </div>
                      ) : (
                        <div className="rounded-lg border border-zinc-200 bg-white divide-y divide-zinc-100 max-h-64 overflow-y-auto">
                          {filteredWorkers.map((w) => {
                            const active = selectedWorkerId === w.id;
                            const ficha = openFichasByWorker.get(w.id);
                            const teamName = w.teamId ? teamMap.get(w.teamId)?.name : '';
                            return (
                              <button
                                key={w.id}
                                type="button"
                                onClick={() => selectWorkerForCheckout(w.id)}
                                className={`w-full px-3 py-2 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-amber-50 text-zinc-900'
                                    : 'hover:bg-zinc-50 text-zinc-800'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold truncate">{w.fullName}</div>
                                  <div className="text-[11px] text-zinc-500 truncate">
                                    {w.role}
                                    {teamName ? ` · ${teamName}` : ''}
                                  </div>
                                </div>
                                <div className="shrink-0 text-right">
                                  {ficha ? (
                                    <span className="text-[11px] font-semibold text-amber-700 font-mono tabular-nums">
                                      Ficha ({ficha.items.length})
                                    </span>
                                  ) : (
                                    <span className="text-[11px] text-zinc-400">Livre</span>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Open Ficha Banner when selected worker already holds items */}
              {selectedWorkerId && selectedWorkerFicha && (
                <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
                      <UserCheck className="w-4 h-4 text-amber-700 shrink-0" />
                      <span>
                        Ficha já aberta ({selectedWorkerFicha.tower}) — as próximas ferramentas entram nesta mesma ficha
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setTab('checklist');
                          setChecklistGroupBy('ficha');
                          setTowerFilter('todas');
                          setChecklistView(selectedWorkerFicha.openCount > 0 ? 'abertos' : 'dia');
                          setFichaSearch(workerMap.get(selectedWorkerId)?.fullName || '');
                        }}
                        className="text-[11px] font-semibold text-amber-900 underline hover:text-amber-950 cursor-pointer"
                      >
                        Ver ficha completa
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          setConfirmCancelFichaKey(
                            confirmCancelFichaKey === `retirada::${selectedWorkerId}`
                              ? null
                              : `retirada::${selectedWorkerId}`
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Fechar Ficha (Engano)</span>
                      </button>
                    </div>
                  </div>

                  {confirmCancelFichaKey === `retirada::${selectedWorkerId}` && (
                    <div className="rounded-lg border border-red-300 bg-red-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <span className="text-xs text-red-900">
                        Cancelar esta ficha feita por engano? Os{' '}
                        <strong>{selectedWorkerFicha.items.length}</strong> item(ns) voltam ao saldo disponível do almoxarifado.
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setConfirmCancelFichaKey(null)}
                          className="px-2.5 py-1.5 rounded border border-zinc-300 bg-white text-xs font-medium text-zinc-700 cursor-pointer"
                        >
                          Voltar
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() =>
                            cancelWholeFicha(
                              workerMap.get(selectedWorkerId)?.fullName || 'Funcionário',
                              selectedWorkerFicha.items
                            )
                          }
                          className="px-3 py-1.5 rounded bg-red-600 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer"
                        >
                          Sim, cancelar ficha
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-1.5">
                    {selectedWorkerFicha.items.map((c) => {
                      const it = itemMap.get(c.itemId);
                      const un = c.unitId ? unitMap.get(c.unitId) : null;
                      const label = `${it?.name || 'Item'}${un ? ` [${un.unitCode}]` : ''}`;
                      const confirmingItem = confirmCancelCheckoutId === c.id;
                      return (
                        <span
                          key={c.id}
                          className="inline-flex items-center gap-1.5 rounded bg-white border border-amber-200 px-2 py-1 text-[11px] font-medium text-zinc-800"
                        >
                          <span>{it?.name || 'Item'}</span>
                          {un ? (
                            <strong className="font-mono text-amber-800">[{un.unitCode}]</strong>
                          ) : (
                            <strong className="font-mono text-zinc-600">×{c.quantity}</strong>
                          )}
                          {confirmingItem ? (
                            <span className="inline-flex items-center gap-1 ml-1 pl-1.5 border-l border-zinc-200">
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => cancelSingleCheckout(c.id, label)}
                                className="text-[10px] font-bold text-red-600 hover:underline cursor-pointer"
                              >
                                Cancelar?
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmCancelCheckoutId(null)}
                                className="text-[10px] text-zinc-500 hover:text-zinc-800 cursor-pointer"
                              >
                                Não
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              title="Cancelar item feito por engano"
                              onClick={() => setConfirmCancelCheckoutId(c.id)}
                              className="text-zinc-400 hover:text-red-600 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* Step 2: Pick Tools, Numbered Makitas & EPIs */}
            <section className="rounded-xl border border-zinc-200 bg-white p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-zinc-900">2. Marque as Ferramentas e EPIs</h2>
                  <p className="text-[11px] text-zinc-500 mt-0.5">
                    Regra de bloqueio por torre ativa para <strong>Ferramentas Elétricas</strong> (1 igual por torre entre funcionários da mesma torre).
                  </p>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={toolSearch}
                    onChange={(e) => setToolSearch(e.target.value)}
                    placeholder="Buscar maquita, furadeira, MAQ-01, luva..."
                    className="w-full min-h-[36px] rounded-lg border border-zinc-200 pl-8 pr-3 text-xs focus:border-amber-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ['all', 'Todos'],
                    ['ferramenta_eletrica', 'Elétricas'],
                    ['ferramenta_manual', 'Manuais'],
                    ['medicao', 'Medição'],
                    ['epi', 'EPIs'],
                    ['acessorio', 'Acessórios'],
                  ] as Array<[WarehouseCategory | 'all', string]>
                ).map(([cat, lbl]) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                      categoryFilter === cat
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-300 p-8 text-center">
                  <HardHat className="w-8 h-8 text-zinc-300 mx-auto" />
                  <p className="mt-2 text-sm font-semibold text-zinc-800">
                    Almoxarifado ainda sem ferramentas ou EPIs cadastrados
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">
                    Use a Lista Padrão para cadastrar suas ferramentas, maquitas numeradas e EPIs de uma vez.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setTab('catalogo');
                      setShowBulkModal(true);
                    }}
                    className="mt-4 min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
                  >
                    <ListPlus className="w-4 h-4" />
                    <span>Abrir Lista Padrão de Ferramentas & EPIs</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {visibleTools.map((item) => {
                    const itemUnits = unitsByItemId.get(item.id) ?? [];
                    const isNumbered = item.trackingMode === 'numerado' || itemUnits.length > 0;
                    const basketEntry = basketByKey.get(`i-${item.id}`);
                    const isElectric = isElectricToolForTowerRule(item);
                    const electricConflict = isElectric
                      ? getElectricConflictFor(
                          selectedWorkerId,
                          effectiveTower,
                          item,
                          selectedWorkerFicha?.worksiteId ?? activeSiteId
                        )
                      : null;
                    const activeFamilyHolders = isElectric
                      ? activeElectricByFamily.get(getElectricToolFamily(item)) ?? []
                      : [];

                    return (
                      <div
                        key={item.id}
                        className={`rounded-lg border p-3.5 transition-colors ${
                          electricConflict
                            ? 'border-red-200 bg-red-50/35'
                            : 'border-zinc-200 hover:border-zinc-300'
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-zinc-900">{item.name}</span>
                              <span className="text-[11px] font-medium text-zinc-500">
                                {CATEGORY_LABELS[item.category]}
                              </span>
                              {isElectric ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
                                  <Zap className="w-3 h-3 shrink-0" />
                                  <span>1 por torre</span>
                                </span>
                              ) : isTowerTrackedItem(item) ? (
                                <span className="text-[11px] font-semibold text-amber-700">
                                  · Controle por Torre
                                </span>
                              ) : null}
                              {!item.requiresReturn && (
                                <span className="text-[11px] font-medium text-sky-700">
                                  · Entrega EPI
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-mono tabular-nums text-zinc-500 mt-0.5">
                              Disponível: <strong className="text-zinc-900">{item.availableQty}</strong> / {item.totalQty} {item.unit}
                            </div>
                            {electricConflict ? (
                              <div className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-red-700">
                                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-600" />
                                <span>
                                  Bloqueado para <strong>{electricConflict.sharedTowersLabel}</strong>: já está com{' '}
                                  <strong>{electricConflict.holderName}</strong>
                                  {electricConflict.unitCode ? ` [${electricConflict.unitCode}]` : ''}.
                                </span>
                              </div>
                            ) : activeFamilyHolders.length > 0 ? (
                              <div className="mt-1 text-[11px] text-zinc-500 truncate">
                                Em campo:{' '}
                                {activeFamilyHolders
                                  .slice(0, 3)
                                  .map(
                                    (h) =>
                                      `${h.towerLabel} (${h.workerName.split(' ')[0]}${h.unitCode ? ` · ${h.unitCode}` : ''})`
                                  )
                                  .join(', ')}
                                {activeFamilyHolders.length > 3 ? ` +${activeFamilyHolders.length - 3}` : ''}
                              </div>
                            ) : null}
                          </div>

                          {!isNumbered && (
                            <div className="flex items-center gap-2 self-end sm:self-center">
                              <button
                                type="button"
                                disabled={!basketEntry}
                                onClick={() => adjustQtyInBasket(item, -1)}
                                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 disabled:opacity-30 cursor-pointer"
                              >
                                <Minus className="w-4 h-4" />
                              </button>
                              <span className="w-8 text-center font-mono text-sm font-bold tabular-nums text-zinc-900">
                                {basketEntry?.quantity ?? 0}
                              </span>
                              <button
                                type="button"
                                disabled={
                                  Boolean(electricConflict) ||
                                  item.availableQty <= (basketEntry?.quantity ?? 0)
                                }
                                onClick={() => adjustQtyInBasket(item, 1)}
                                title={electricConflict ? electricConflict.message : undefined}
                                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                              >
                                <Plus className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Numbered Units Picker */}
                        {isNumbered && (
                          <div className="mt-3 pt-2.5 border-t border-zinc-100 flex flex-wrap gap-2">
                            {itemUnits.map((u) => {
                              const itemTracksTower = isTowerTrackedItem(item);
                              const inBasket = basketByKey.has(`u-${u.id}`);
                              const matchesTower =
                                itemTracksTower &&
                                u.defaultTower &&
                                u.defaultTower.toLowerCase() === effectiveTower.toLowerCase();
                              const unavailable =
                                u.status !== 'disponivel' || (!inBasket && Boolean(electricConflict));
                              const holderName = u.lastWorkerId
                                ? workerMap.get(u.lastWorkerId)?.fullName?.split(' ')[0]
                                : '';

                              return (
                                <button
                                  key={u.id}
                                  type="button"
                                  disabled={unavailable}
                                  title={!inBasket && electricConflict ? electricConflict.message : undefined}
                                  onClick={() => toggleUnitInBasket(item, u)}
                                  className={`min-h-[42px] px-3 py-1.5 rounded-lg border text-left transition-colors ${
                                    inBasket
                                      ? 'border-amber-600 bg-amber-600 text-white cursor-pointer'
                                      : u.status === 'disponivel'
                                        ? electricConflict
                                          ? 'border-red-200 bg-red-50/70 text-red-700 opacity-70 cursor-not-allowed'
                                          : matchesTower
                                            ? 'border-emerald-500 bg-emerald-50 text-emerald-950 hover:bg-emerald-100 cursor-pointer'
                                            : 'border-zinc-200 bg-zinc-50 text-zinc-800 hover:bg-zinc-100 cursor-pointer'
                                        : u.status === 'em_uso'
                                          ? 'border-amber-200 bg-amber-50/60 text-amber-900 opacity-75 cursor-not-allowed'
                                          : 'border-red-200 bg-red-50 text-red-800 opacity-75 cursor-not-allowed'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 text-xs font-bold font-mono">
                                    {inBasket && <Check className="w-3.5 h-3.5" />}
                                    <span>{u.unitCode}</span>
                                  </div>
                                  <div
                                    className={`text-[10px] ${
                                      inBasket ? 'text-amber-100' : 'text-zinc-500'
                                    }`}
                                  >
                                    {u.status === 'disponivel'
                                      ? electricConflict
                                        ? `Bloqueado (${electricConflict.sharedTowersLabel})`
                                        : itemTracksTower && u.defaultTower
                                          ? u.defaultTower
                                          : 'Disponível'
                                      : u.status === 'em_uso'
                                        ? itemTracksTower
                                          ? `Em uso: ${u.lastTower || '?'}${holderName ? ` (${holderName})` : ''}`
                                          : `Em uso${holderName ? ` (${holderName})` : ''}`
                                        : 'Manutenção'}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {visibleTools.length < filteredTools.length && (
                    <button
                      type="button"
                      onClick={() => setShowAllTools(true)}
                      className="w-full min-h-[40px] rounded-lg border border-zinc-200 bg-zinc-50 text-xs font-medium text-zinc-700 hover:bg-zinc-100 transition-colors cursor-pointer"
                    >
                      Mostrar todos os {filteredTools.length} itens (exibindo {visibleTools.length})
                    </button>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* Sticky Summary Basket */}
          <aside className="rounded-xl border border-zinc-200 bg-white p-5 lg:sticky lg:top-20 space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
              <h2 className="text-sm font-bold text-zinc-900">Resumo da Retirada</h2>
              {basket.length > 0 && (
                <button
                  type="button"
                  onClick={() => setBasket([])}
                  className="text-xs text-zinc-500 hover:text-red-600 cursor-pointer"
                >
                  Limpar
                </button>
              )}
            </div>

            <div className="space-y-2 text-xs">
              {(basketRequiresTower || chosenOptionalArea || selectedFichaHasSpecificTower || selectedWorkerRegisteredTower) && (
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500">Torre / Área:</span>
                  <span className="font-semibold text-amber-800 text-right">
                    {effectiveTower === GENERAL_DESTINATION ? 'Obra (sem área específica)' : effectiveTower}
                  </span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-zinc-500">Funcionário:</span>
                <span className="font-semibold text-zinc-900 truncate max-w-[175px]">
                  {selectedWorkerId ? workerMap.get(selectedWorkerId)?.fullName : 'Não selecionado'}
                </span>
              </div>
              {selectedWorkerRegisteredTower && (
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500">Cadastro (Equipe):</span>
                  <span className="font-medium text-zinc-700">{selectedWorkerRegisteredTower}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-zinc-500">Data:</span>
                <span className="font-mono text-zinc-900">{formatDateBR(selectedDate)}</span>
              </div>
              {selectedWorkerId && (
                <div className="flex justify-between">
                  <span className="text-zinc-500">Modo da Ficha:</span>
                  <span
                    className={`font-semibold ${
                      selectedWorkerFicha ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    {selectedWorkerFicha
                      ? `Incluir na ficha (${selectedWorkerFicha.items.length} atual)`
                      : 'Abrir nova ficha'}
                  </span>
                </div>
              )}
            </div>

            {/* Optional Specific Area / Tower Section */}
            {!basketRequiresTower && !showAreaPicker && !chosenOptionalArea ? (
              <button
                type="button"
                onClick={() => setShowAreaPicker(true)}
                className="w-full min-h-[34px] rounded-lg border border-dashed border-zinc-300 px-3 text-xs font-medium text-zinc-600 hover:border-amber-400 hover:text-amber-800 hover:bg-amber-50/40 transition-colors cursor-pointer text-left"
              >
                + Informar área / torre específica (opcional)
              </button>
            ) : (
              <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-amber-950">
                    {basketRequiresTower
                      ? 'Torre de destino (Ferramenta Elétrica / Laser)'
                      : 'Área / Torre específica'}
                  </div>
                  {!basketRequiresTower && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowAreaPicker(false);
                        setSelectedTower('');
                        setCustomTower('');
                      }}
                      className="text-[11px] font-medium text-amber-800 hover:text-zinc-900 cursor-pointer"
                    >
                      Ocultar
                    </button>
                  )}
                </div>
                {selectedFichaHasSpecificTower ? (
                  <div className="text-[11px] text-amber-900">
                    Vinculada à ficha aberta em <strong>{selectedWorkerFicha!.tower}</strong>.
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTower('');
                          setCustomTower('');
                        }}
                        className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                          !chosenOptionalArea
                            ? 'bg-zinc-900 text-white border-zinc-900'
                            : 'bg-white text-zinc-700 border-amber-200 hover:bg-amber-100/60'
                        }`}
                      >
                        {selectedWorkerRegisteredTower ? `Padrão (${selectedWorkerRegisteredTower})` : 'Não informar'}
                      </button>
                      {towerOptions.map((tw) => {
                        const active = !customTower.trim() && selectedTower === tw;
                        return (
                          <button
                            key={tw}
                            type="button"
                            onClick={() => {
                              setSelectedTower(tw);
                              setCustomTower('');
                            }}
                            className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                              active
                                ? 'bg-zinc-900 text-white border-zinc-900'
                                : 'bg-white text-zinc-700 border-amber-200 hover:bg-amber-100/60'
                            }`}
                          >
                            {tw}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      value={customTower}
                      onChange={(e) => {
                        setCustomTower(e.target.value);
                        if (e.target.value.trim()) setSelectedTower('');
                      }}
                      placeholder="Ou digite outra área específica (ex: Subsolo, Serra)..."
                      className="w-full min-h-[34px] rounded-lg border border-amber-200 bg-white px-2.5 text-xs focus:border-amber-600 focus:outline-none"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Live Electric Tool Tower Conflict Block Banner */}
            {basketElectricConflicts.length > 0 && (
              <div className="rounded-lg border border-red-300 bg-red-50 p-3 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-red-900">
                  <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                  <span>Retirada bloqueada pela regra da torre</span>
                </div>
                <ul className="space-y-1 text-[11px] text-red-800">
                  {basketElectricConflicts.map(({ entry, conflict }) => (
                    <li key={entry.key}>
                      <strong>{entry.itemName}</strong>: {conflict.holderName} já está com esta ferramenta elétrica em{' '}
                      <strong>{conflict.sharedTowersLabel}</strong>
                      {conflict.unitCode ? ` [${conflict.unitCode}]` : ''}.
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {basket.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-200 p-5 text-center text-xs text-zinc-500">
                Toque nas ferramentas, maquitas numeradas ou EPIs ao lado para{' '}
                {selectedWorkerFicha ? 'incluir na ficha aberta.' : 'montar a retirada.'}
              </div>
            ) : (
              <ul className="divide-y divide-zinc-100 max-h-64 overflow-y-auto">
                {basket.map((entry) => {
                  const hasConflict = basketElectricConflicts.some((c) => c.entry.key === entry.key);
                  return (
                    <li key={entry.key} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className={`font-semibold truncate ${hasConflict ? 'text-red-700' : 'text-zinc-900'}`}>
                          {entry.itemName}
                          {entry.unitCode && (
                            <span className="ml-1.5 font-mono text-amber-700">[{entry.unitCode}]</span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          {entry.quantity} {entry.unit}
                          {hasConflict
                            ? ' · Bloqueado nesta torre'
                            : entry.consumeDirectly
                              ? ' · Entrega definitiva EPI'
                              : ' · Volta no checklist'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setBasket((prev) => prev.filter((b) => b.key !== entry.key))}
                        className="p-1 text-zinc-400 hover:text-red-600 cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            <div>
              <label className="block text-xs font-medium text-zinc-600 mb-1">Observação (opcional)</label>
              <input
                type="text"
                value={checkoutNotes}
                onChange={(e) => setCheckoutNotes(e.target.value)}
                placeholder="Ex: 5º andar, corte de bloco..."
                className="w-full min-h-[38px] rounded-lg border border-zinc-200 px-3 text-xs focus:border-amber-600 focus:outline-none"
              />
            </div>

            <button
              type="button"
              disabled={saving || basket.length === 0 || !selectedWorkerId || basketElectricConflicts.length > 0}
              onClick={confirmCheckout}
              className="w-full min-h-[46px] rounded-lg bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 disabled:opacity-40 cursor-pointer flex items-center justify-center gap-2"
            >
              <PackageCheck className="w-4 h-4" />
              <span>
                {saving
                  ? 'Registrando...'
                  : basketElectricConflicts.length > 0
                    ? 'Remova ferramenta bloqueada'
                    : selectedWorkerFicha
                      ? `Incluir na Ficha (+${basket.length})`
                      : `Abrir Ficha e Retirar (${basket.length})`}
              </span>
            </button>
          </aside>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 2: CHECKLIST DE FIM DO DIA DAS TORRES & FICHAS ÚNICAS */}
      {/* ============================================================ */}
      {tab === 'checklist' && (() => {
        const renderWorkerFichaBlock = (
          fichaKey: string,
          workerId: number,
          primaryTower: string,
          fichaList: ToolCheckout[],
          showTowerBadge: boolean
        ) => {
          const worker = workerMap.get(workerId);
          const workerName = worker?.fullName || 'Colaborador';
          const workerRole = worker?.role || '—';
          const pendingInFicha = fichaList.filter((c) => c.status === 'retirado').length;
          const isQuickAddOpen = quickAddKey === fichaKey;

          return (
            <div
              key={fichaKey}
              className="rounded-xl border border-zinc-200 bg-white overflow-hidden"
            >
              {/* Unified Worker Ficha Header */}
              <div className="px-4 py-3 bg-zinc-50/90 border-b border-zinc-200 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <UserCheck className="w-4 h-4 text-amber-600 shrink-0" />
                    <span className="text-sm font-bold text-zinc-900">{workerName}</span>
                    <span className="text-xs text-zinc-500">({workerRole})</span>
                    {showTowerBadge && (
                      <span className="rounded bg-zinc-900 px-2 py-0.5 text-[11px] font-semibold text-white">
                        {primaryTower}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-zinc-500 mt-0.5">
                    Ficha com <strong>{fichaList.length}</strong> item(ns) ·{' '}
                    <strong className={pendingInFicha > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                      {pendingInFicha > 0
                        ? `${pendingInFicha} pendente(s) de devolução`
                        : 'Sem devolução pendente'}
                    </strong>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => toggleQuickAddPanel(fichaKey)}
                    className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg px-3 text-xs font-semibold border transition-colors cursor-pointer ${
                      isQuickAddOpen
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                    }`}
                  >
                    {isQuickAddOpen ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>{isQuickAddOpen ? 'Fechar Inclusão' : 'Incluir na Ficha'}</span>
                  </button>

                  {pendingInFicha > 0 && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => returnAllWorkerFichaOk(workerName, fichaList)}
                      className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Devolver Ficha OK ({pendingInFicha})</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      setConfirmCancelFichaKey(
                        confirmCancelFichaKey === fichaKey ? null : fichaKey
                      )
                    }
                    className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Fechar (Engano)</span>
                  </button>
                </div>
              </div>

              {/* Inline Confirmation Bar for Cancelling an Accidental Ficha */}
              {confirmCancelFichaKey === fichaKey && (
                <div className="px-4 py-3 bg-red-50 border-b border-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="text-xs text-red-900">
                    <strong>Fechar e cancelar esta ficha feita por engano?</strong> Os{' '}
                    <strong>{fichaList.length}</strong> item(ns) voltarão automaticamente ao saldo do almoxarifado e não entrarão no relatório do dia.
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmCancelFichaKey(null)}
                      className="min-h-[34px] rounded-lg border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-700 cursor-pointer"
                    >
                      Voltar
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => cancelWholeFicha(workerName, fichaList)}
                      className="min-h-[34px] rounded-lg bg-red-600 px-3.5 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer"
                    >
                      {saving ? 'Cancelando...' : 'Confirmar Cancelamento'}
                    </button>
                  </div>
                </div>
              )}

              {/* Inline Quick-Add Drawer — include extra items directly on this worker's ficha */}
              {isQuickAddOpen && (
                <div className="p-4 bg-amber-50/60 border-b border-amber-200 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-amber-950">
                        Incluir mais ferramentas ou EPIs na ficha de {workerName} ({primaryTower})
                      </h4>
                      <p className="text-[11px] text-amber-900/80">
                        Não abre outra ficha — itens por quantidade somam automaticamente e máquinas numeradas entram nesta mesma ficha.
                      </p>
                    </div>
                    <div className="relative w-full sm:w-64">
                      <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={quickAddSearch}
                        onChange={(e) => setQuickAddSearch(e.target.value)}
                        placeholder="Buscar ferramenta, MAQ-02, luva..."
                        className="w-full min-h-[36px] rounded-lg border border-amber-300 bg-white pl-8 pr-3 text-xs focus:border-amber-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  {quickAddFilteredItems.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-amber-300 bg-white/80 p-3 text-xs text-zinc-500 text-center">
                      Nenhum item disponível encontrado com esse filtro.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
                      {quickAddFilteredItems.map((item) => {
                        const availUnits = units.filter(
                          (u) => u.itemId === item.id && u.status === 'disponivel'
                        );
                        const isNumbered =
                          item.trackingMode === 'numerado' ||
                          units.some((u) => u.itemId === item.id);
                        const qEntry = quickAddBasket.find((b) => b.key === `i-${item.id}`);
                        const quickConflict = getElectricConflictFor(
                          workerId,
                          primaryTower,
                          item,
                          fichaList[0]?.worksiteId ?? activeSiteId
                        );

                        return (
                          <div
                            key={item.id}
                            className={`rounded-lg border p-2.5 space-y-2 ${
                              quickConflict
                                ? 'border-red-200 bg-red-50/40'
                                : 'border-amber-200/80 bg-white'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-zinc-900 truncate">
                                  {item.name}
                                </div>
                                <div className="text-[11px] font-mono text-zinc-500">
                                  Disp.: {item.availableQty} {item.unit}
                                  {!item.requiresReturn ? ' · EPI' : ''}
                                </div>
                                {quickConflict && (
                                  <div className="mt-1 text-[11px] font-medium text-red-700">
                                    Bloqueado ({quickConflict.sharedTowersLabel}): já com {quickConflict.holderName}
                                  </div>
                                )}
                              </div>

                              {!isNumbered && (
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={!qEntry}
                                    onClick={() => adjustQtyInQuickAdd(item, -1)}
                                    className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded border border-zinc-200 bg-white text-zinc-700 disabled:opacity-30 cursor-pointer"
                                  >
                                    <Minus className="w-3.5 h-3.5" />
                                  </button>
                                  <span className="w-6 text-center font-mono text-xs font-bold text-zinc-900">
                                    {qEntry?.quantity ?? 0}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={
                                      Boolean(quickConflict) ||
                                      item.availableQty <= (qEntry?.quantity ?? 0)
                                    }
                                    onClick={() => adjustQtyInQuickAdd(item, 1)}
                                    className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>

                            {isNumbered && availUnits.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {availUnits.map((u) => {
                                  const selected = quickAddBasket.some(
                                    (b) => b.key === `u-${u.id}`
                                  );
                                  return (
                                    <button
                                      key={u.id}
                                      type="button"
                                      disabled={!selected && Boolean(quickConflict)}
                                      onClick={() => toggleUnitInQuickAdd(item, u)}
                                      className={`px-2 py-1 rounded text-[11px] font-mono font-bold border transition-colors ${
                                        selected
                                          ? 'bg-amber-600 text-white border-amber-600 cursor-pointer'
                                          : quickConflict
                                            ? 'bg-red-50 text-red-600 border-red-200 opacity-60 cursor-not-allowed'
                                            : 'bg-zinc-50 text-zinc-800 border-zinc-200 hover:bg-zinc-100 cursor-pointer'
                                      }`}
                                    >
                                      {selected ? '✓ ' : ''}
                                      {u.unitCode}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={quickAddNotes}
                      onChange={(e) => setQuickAddNotes(e.target.value)}
                      placeholder="Observação opcional (ex: pegou depois do almoço)..."
                      className="flex-1 min-h-[38px] rounded-lg border border-amber-300 bg-white px-3 text-xs focus:border-amber-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={saving || quickAddBasket.length === 0}
                      onClick={() =>
                        submitQuickAddToFicha(workerId, primaryTower, fichaList[0]?.worksiteId)
                      }
                      className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      <PackageCheck className="w-4 h-4" />
                      <span>
                        {saving
                          ? 'Incluindo...'
                          : `Confirmar Inclusão (+${quickAddBasket.length})`}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Items inside this worker's unified ficha */}
              <div className="divide-y divide-zinc-100">
                {fichaList.map((c) => {
                  const item = itemMap.get(c.itemId);
                  const unit = c.unitId ? unitMap.get(c.unitId) : null;
                  const isOpen = c.status === 'retirado' || c.status === 'nao_devolvido';
                  const isModalOpen = damageModalCheckoutId === c.id;

                  return (
                    <div key={c.id} className="p-4 space-y-3">
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-zinc-900">
                              {item?.name || 'Ferramenta'}
                            </span>
                            {unit && (
                              <span className="rounded bg-zinc-900 px-2 py-0.5 font-mono text-xs font-bold text-amber-400">
                                {unit.unitCode}
                              </span>
                            )}
                            {!unit && (
                              <span className="font-mono text-xs font-semibold text-zinc-700">
                                ×{c.quantity} {item?.unit || 'un'}
                                {c.returnedQty > 0 && c.returnedQty < c.quantity && (
                                  <span className="ml-1.5 text-amber-700">
                                    ({c.returnedQty}/{c.quantity} voltaram · faltam {c.quantity - c.returnedQty})
                                  </span>
                                )}
                              </span>
                            )}
                            {c.status === 'devolvido_ok' && (
                              <span className="text-xs font-semibold text-emerald-700">
                                · Voltou OK
                              </span>
                            )}
                            {c.status === 'devolvido_avaria' && (
                              <span className="text-xs font-semibold text-red-700">
                                · Voltou c/ Avaria ({c.returnCondition})
                              </span>
                            )}
                            {c.status === 'nao_devolvido' && (
                              <span className="text-xs font-semibold text-red-600">
                                · NÃO VOLTOU
                              </span>
                            )}
                            {c.status === 'consumido_epi' && (
                              <span className="text-xs font-semibold text-sky-700">
                                · EPI Entregue
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-zinc-500 mt-0.5">
                            {formatDateBR(c.date)}
                            {showTowerBadge && c.tower !== primaryTower ? ` · ${c.tower}` : ''}
                            {c.notes ? ` · ${c.notes}` : ''}
                          </div>
                          {c.damageNote && (
                            <div className="mt-1.5 rounded-lg bg-red-50 border border-red-200 px-3 py-1.5 text-xs text-red-800">
                              <strong>Registro de avaria/pendência:</strong> {c.damageNote}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {c.status !== 'consumido_epi' && isOpen && (
                            <>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => returnItemOk(c.id)}
                                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Voltou OK</span>
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => openReturnEditor(c, 'devolvido_avaria')}
                                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                              >
                                <AlertTriangle className="w-3.5 h-3.5" />
                                <span>Quebrou / Avaria</span>
                              </button>
                              {c.status !== 'nao_devolvido' && (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => openReturnEditor(c, 'nao_devolvido')}
                                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                  <span>Não Voltou</span>
                                </button>
                              )}
                            </>
                          )}
                          {c.status !== 'consumido_epi' && (!isOpen || (!unit && c.quantity > 1)) && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => openReturnEditor(c)}
                              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Atualizar Retorno</span>
                            </button>
                          )}

                          {confirmCancelCheckoutId === c.id ? (
                            <div className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1">
                              <span className="text-[11px] font-semibold text-red-900">
                                Cancelar item?
                              </span>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() =>
                                  cancelSingleCheckout(
                                    c.id,
                                    `${item?.name || 'Item'}${unit ? ` [${unit.unitCode}]` : ''}`
                                  )
                                }
                                className="rounded bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-700 cursor-pointer"
                              >
                                Sim
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmCancelCheckoutId(null)}
                                className="rounded border border-zinc-300 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 cursor-pointer"
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={saving}
                              title="Cancelar este lançamento feito por engano"
                              onClick={() => setConfirmCancelCheckoutId(c.id)}
                              className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Engano</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Inline Update Return / Partial Return / Damage Form */}
                      {isModalOpen && (
                        <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold text-zinc-900">
                              Atualizar Retorno — {item?.name || 'Ferramenta'}
                              {unit ? ` [${unit.unitCode}]` : ''} ({c.tower})
                            </h4>
                            <button
                              type="button"
                              onClick={() => setDamageModalCheckoutId(null)}
                              className="p-1 text-zinc-500 hover:text-zinc-900 cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>

                          {/* Status Selector */}
                          <div className="flex flex-wrap gap-1.5">
                            {(
                              [
                                ['devolvido_ok', 'Voltou OK'],
                                ['devolvido_avaria', 'Voltou c/ Avaria'],
                                ['nao_devolvido', 'Não Voltou'],
                                ['retirado', 'Reabrir (Na Torre)'],
                              ] as const
                            ).map(([st, lbl]) => (
                              <button
                                key={st}
                                type="button"
                                onClick={() => {
                                  setDamageOutcome(st);
                                  if (st === 'devolvido_ok') {
                                    setDamageCondition('ok');
                                    if (!unit && damageReturnedQty === 0) {
                                      setDamageReturnedQty(c.quantity);
                                    }
                                  } else if (st === 'devolvido_avaria') {
                                    setDamageCondition('quebrou');
                                    if (!unit && damageReturnedQty === 0) {
                                      setDamageReturnedQty(c.quantity);
                                    }
                                  } else if (st === 'nao_devolvido') {
                                    setDamageCondition('extraviado');
                                    setDamageReturnedQty(0);
                                  } else {
                                    setDamageCondition('ok');
                                    setDamageReturnedQty(0);
                                  }
                                }}
                                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                                  damageOutcome === st
                                    ? st === 'devolvido_ok'
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : st === 'nao_devolvido'
                                        ? 'bg-red-600 text-white border-red-600'
                                        : st === 'devolvido_avaria'
                                          ? 'bg-amber-600 text-white border-amber-600'
                                          : 'bg-zinc-900 text-white border-zinc-900'
                                    : 'bg-white text-zinc-700 border-zinc-300'
                                }`}
                              >
                                {lbl}
                              </button>
                            ))}
                          </div>

                          {/* Partial Return Quantity Stepper for multi-quantity items */}
                          {!unit && c.quantity > 1 && (damageOutcome === 'devolvido_ok' || damageOutcome === 'devolvido_avaria' || damageOutcome === 'retirado') && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2">
                              <div>
                                <div className="text-xs font-semibold text-zinc-900">
                                  Quantidade que voltou da torre
                                </div>
                                <div className="text-[11px] text-zinc-500">
                                  Saiu: {c.quantity} {item?.unit || 'un'} · Faltarão:{' '}
                                  <strong>{Math.max(0, c.quantity - damageReturnedQty)}</strong> na torre
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={damageReturnedQty <= 0}
                                  onClick={() => setDamageReturnedQty((q) => Math.max(0, q - 1))}
                                  className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-zinc-300 bg-white text-zinc-700 disabled:opacity-30 cursor-pointer"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <span className="w-10 text-center font-mono text-sm font-bold text-zinc-900">
                                  {damageReturnedQty}
                                </span>
                                <button
                                  type="button"
                                  disabled={damageReturnedQty >= c.quantity}
                                  onClick={() => setDamageReturnedQty((q) => Math.min(c.quantity, q + 1))}
                                  className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg bg-zinc-900 text-white disabled:opacity-30 cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}

                          {damageOutcome === 'devolvido_avaria' && (
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => setDamageCondition('quebrou')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                                  damageCondition === 'quebrou'
                                    ? 'bg-red-600 text-white border-red-600'
                                    : 'bg-white text-zinc-700 border-zinc-300'
                                }`}
                              >
                                Quebrou (Enviar p/ Manutenção)
                              </button>
                              <button
                                type="button"
                                onClick={() => setDamageCondition('avaria_leve')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                                  damageCondition === 'avaria_leve'
                                    ? 'bg-amber-600 text-white border-amber-600'
                                    : 'bg-white text-zinc-700 border-zinc-300'
                                }`}
                              >
                                Avaria Leve (Ainda Funciona)
                              </button>
                            </div>
                          )}

                          {damageOutcome !== 'retirado' && (
                            <div>
                              <label className="block text-xs font-medium text-zinc-700 mb-1">
                                {damageOutcome === 'nao_devolvido'
                                  ? 'Observação sobre a pendência'
                                  : damageOutcome === 'devolvido_avaria'
                                    ? 'O que aconteceu / onde quebrou? *'
                                    : 'Observação do retorno (opcional)'}
                              </label>
                              <input
                                type="text"
                                value={damageNote}
                                onChange={(e) => setDamageNote(e.target.value)}
                                placeholder={
                                  damageOutcome === 'nao_devolvido'
                                    ? 'Ex: Ficou trancada na sala da Torre 2, cobrar amanhã cedo'
                                    : damageOutcome === 'devolvido_avaria'
                                      ? 'Ex: Queimou o induzido cortando bloco na Torre 3 / cabo partido'
                                      : 'Ex: Devolvida limpa e conferida'
                                }
                                className="w-full min-h-[40px] rounded-lg border border-zinc-300 bg-white px-3 text-xs focus:border-amber-600 focus:outline-none"
                              />
                            </div>
                          )}

                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setDamageModalCheckoutId(null)}
                              className="min-h-[36px] rounded-lg border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-700 cursor-pointer"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => submitReturnUpdate(c)}
                              className="min-h-[36px] rounded-lg bg-zinc-900 px-4 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer"
                            >
                              Salvar Atualização
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        };

        return (
          <div className="space-y-4">
            {/* Filters & Grouping Bar */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['abertos', `Pendentes nas Torres (${openCheckouts.length + missingCheckouts.length})`],
                    ['dia', `Movimento de ${formatDateBR(selectedDate)}`],
                    ['ocorrencias', 'Avarias & Não Devolvidos'],
                  ] as const
                ).map(([mode, lbl]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setChecklistView(mode)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                      checklistView === mode
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setChecklistGroupBy('torre')}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                      checklistGroupBy === 'torre'
                        ? 'bg-white text-zinc-900 shadow-xs'
                        : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    Por Torre
                  </button>
                  <button
                    type="button"
                    onClick={() => setChecklistGroupBy('ficha')}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                      checklistGroupBy === 'ficha'
                        ? 'bg-white text-zinc-900 shadow-xs'
                        : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    Por Ficha ({checkoutsByWorkerFicha.length})
                  </button>
                </div>

                <div className="relative w-full sm:w-52">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={fichaSearch}
                    onChange={(e) => setFichaSearch(e.target.value)}
                    placeholder="Buscar funcionário ou item..."
                    className="w-full min-h-[36px] rounded-lg border border-zinc-200 bg-white pl-8 pr-3 text-xs focus:border-amber-600 focus:outline-none"
                  />
                </div>

                <select
                  value={towerFilter}
                  onChange={(e) => setTowerFilter(e.target.value)}
                  className="min-h-[36px] rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800"
                >
                  <option value="todas">Todas as Torres</option>
                  {towerOptions.map((tw) => (
                    <option key={tw} value={tw}>
                      {tw}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Machines already on-site (em_uso) without an open daily ficha — 1-tap return from tower */}
            {checklistView === 'abertos' && fieldUnitsWithoutCheckout.length > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50/60 overflow-hidden">
                <div className="px-5 py-3.5 bg-amber-50 border-b border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-amber-950">
                      Ferramentas que já estavam na obra ({fieldUnitsWithoutCheckout.length})
                    </h3>
                    <p className="text-xs text-amber-900/80">
                      Atualize rapidamente assim que voltarem das torres para o almoxarifado.
                    </p>
                  </div>
                </div>
                <div className="divide-y divide-amber-200/60">
                  {fieldUnitsWithoutCheckout.map((u) => {
                    const item = itemMap.get(u.itemId);
                    const tw = u.lastTower || u.defaultTower || 'Obra';
                    return (
                      <div
                        key={u.id}
                        className="px-5 py-3 bg-white/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-zinc-900">
                              {item?.name || 'Ferramenta'}
                            </span>
                            <span className="rounded bg-zinc-900 px-2 py-0.5 font-mono text-xs font-bold text-amber-400">
                              {u.unitCode}
                            </span>
                            <span className="text-xs font-medium text-amber-800">· {tw}</span>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() =>
                              updateUnitQuick(u.id, {
                                status: 'disponivel',
                                condition: 'ok',
                              })
                            }
                            className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Voltou OK p/ Almoxarifado</span>
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() =>
                              updateUnitQuick(u.id, {
                                status: 'manutencao',
                                condition: 'danificada',
                                lastDamageNote: `${formatDateBR(selectedDate)} · Retornou da ${tw} com defeito`,
                              })
                            }
                            className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Voltou c/ Defeito</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {checklistFiltered.length === 0 &&
            (checklistView !== 'abertos' || fieldUnitsWithoutCheckout.length === 0) ? (
              <div className="rounded-xl border border-zinc-200 bg-white p-10 text-center">
                <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
                <p className="mt-3 text-sm font-semibold text-zinc-900">
                  {checklistView === 'abertos'
                    ? 'Tudo devolvido! Nenhuma ferramenta pendente nas torres.'
                    : 'Nenhum lançamento encontrado neste filtro.'}
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  Registre novas retiradas na aba Retirada Rápida ou abra o Relatório do Dia para imprimir o fechamento.
                </p>
              </div>
            ) : checklistFiltered.length === 0 ? null : checklistGroupBy === 'ficha' ? (
              <div className="space-y-4">
                {checkoutsByWorkerFicha.map((group) =>
                  renderWorkerFichaBlock(
                    `ficha::${group.workerId}`,
                    group.workerId,
                    group.primaryTower,
                    group.list,
                    true
                  )
                )}
              </div>
            ) : (
              <div className="space-y-5">
                {checkoutsByTower.map(([towerName, list]) => {
                  const pendingCount = list.filter((c) => c.status === 'retirado').length;
                  // Group tower checkouts into unified worker fichas
                  const towerWorkerMap = new Map<number, ToolCheckout[]>();
                  for (const c of list) {
                    const arr = towerWorkerMap.get(c.workerId) ?? [];
                    arr.push(c);
                    towerWorkerMap.set(c.workerId, arr);
                  }
                  const towerFichas = Array.from(towerWorkerMap.entries()).sort(([idA], [idB]) =>
                    (workerMap.get(idA)?.fullName || '').localeCompare(
                      workerMap.get(idB)?.fullName || '',
                      'pt-BR'
                    )
                  );

                  return (
                    <div
                      key={towerName}
                      className="rounded-xl border border-zinc-200 bg-zinc-50/60 overflow-hidden"
                    >
                      <div className="px-5 py-3.5 bg-white border-b border-zinc-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <h3 className="text-base font-bold text-zinc-900">{towerName}</h3>
                          <p className="text-xs text-zinc-500">
                            {towerFichas.length} ficha(s) · {list.length} item(ns) ·{' '}
                            <strong className={pendingCount > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                              {pendingCount} aguardando conferência
                            </strong>
                          </p>
                        </div>
                        {pendingCount > 0 && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => returnAllTowerOk(towerName, list)}
                            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer self-start sm:self-center"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Confirmar Torre Toda OK ({pendingCount})</span>
                          </button>
                        )}
                      </div>

                      <div className="p-3.5 space-y-3">
                        {towerFichas.map(([wId, wList]) =>
                          renderWorkerFichaBlock(
                            `${towerName}::${wId}`,
                            wId,
                            towerName,
                            wList,
                            false
                          )
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* ============================================================ */}
      {/* TAB: EPIs & CONTABILIDADE (SAÍDA, REPOSIÇÃO E BATER SALDO) */}
      {/* ============================================================ */}
      {tab === 'epis' && (
        <div className="space-y-5">
          {/* EPI Accounting Counters */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 no-print">
            <div className="rounded-xl border border-zinc-200 bg-white p-4">
              <div className="text-xs font-medium text-zinc-500">Saldo Atual em Estoque</div>
              <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-zinc-900">
                {epiSummary.totalStock}
              </div>
              <div className="text-[11px] text-zinc-500">{epiItems.length} tipo(s) monitorado(s)</div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-4">
              <div className="text-xs font-medium text-amber-900">Saídas Hoje ({formatDateBR(selectedDate)})</div>
              <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-amber-800">
                {epiSummary.totalOutToday}
              </div>
              <div className="text-[11px] text-amber-800/80">abatidos do almoxarifado</div>
            </div>
            <div className="rounded-xl border border-zinc-200 bg-white p-4">
              <div className="text-xs font-medium text-zinc-500">Saídas Acumuladas</div>
              <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-zinc-900">
                {epiSummary.totalOutAll}
              </div>
              <div className="text-[11px] text-zinc-500">total entregue/baixado</div>
            </div>
            <div className="rounded-xl border border-zinc-200 bg-white p-4">
              <div className="text-xs font-medium text-zinc-500">Itens no Mínimo / Alerta</div>
              <div
                className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
                  epiSummary.lowStockCount > 0 ? 'text-red-600' : 'text-emerald-700'
                }`}
              >
                {epiSummary.lowStockCount}
              </div>
              <div className="text-[11px] text-zinc-500">
                {epiSummary.lowStockCount > 0 ? 'repor em breve' : 'estoque saudável'}
              </div>
            </div>
          </div>

          {/* Quick EPI Exit Form (Deducts from stock immediately) */}
          <form
            onSubmit={submitEpiExit}
            className="rounded-xl border border-zinc-200 bg-white p-5 space-y-4 no-print"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-zinc-100 pb-3">
              <div>
                <h2 className="text-sm font-bold text-zinc-900">
                  Registrar Saída de EPI do Estoque
                </h2>
                <p className="text-xs text-zinc-500">
                  Diminui automaticamente o saldo do almoxarifado e registra no extrato para bater a contabilidade.
                </p>
              </div>
              <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-100 p-0.5 self-start">
                <button
                  type="button"
                  onClick={() => setEpiExitTarget('funcionario')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    epiExitTarget === 'funcionario'
                      ? 'bg-white text-zinc-900 shadow-xs'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  Para Funcionário
                </button>
                <button
                  type="button"
                  onClick={() => setEpiExitTarget('direto')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    epiExitTarget === 'direto'
                      ? 'bg-white text-zinc-900 shadow-xs'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  Baixa Direta (Sem Funcionário)
                </button>
              </div>
            </div>

            {epiQuantityItems.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-300 p-6 text-center text-xs text-zinc-500">
                Nenhum EPI por quantidade cadastrado ainda. Cadastre na aba <strong>Catálogo & Estoque</strong>.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-4">
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    EPI / Item
                  </label>
                  <select
                    value={selectedEpiItem?.id ?? ''}
                    onChange={(e) => setEpiItemId(e.target.value)}
                    className="w-full min-h-[40px] rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-900 focus:border-amber-600 focus:outline-none"
                  >
                    {epiQuantityItems.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name} — Saldo: {it.availableQty} {it.unit}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-3">
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Quantidade ({selectedEpiItem?.unit || 'un'})
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEpiQty(String(Math.max(1, (parseInt(epiQty, 10) || 1) - 1)))}
                      className="min-h-[40px] min-w-[38px] flex items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, selectedEpiItem?.availableQty ?? 1)}
                      value={epiQty}
                      onChange={(e) => setEpiQty(e.target.value)}
                      className="w-full min-h-[40px] rounded-lg border border-zinc-200 px-2.5 text-center font-mono text-sm font-bold text-zinc-900 focus:border-amber-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEpiQty(
                          String(
                            Math.min(
                              Math.max(1, selectedEpiItem?.availableQty ?? 1),
                              (parseInt(epiQty, 10) || 0) + 1
                            )
                          )
                        )
                      }
                      className="min-h-[40px] min-w-[38px] flex items-center justify-center rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {epiExitTarget === 'funcionario' ? (
                  <>
                    <div className="md:col-span-5">
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Funcionário que retirou
                      </label>
                      <select
                        value={epiWorkerId}
                        onChange={(e) => setEpiWorkerId(e.target.value)}
                        className="w-full min-h-[40px] rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-900 focus:border-amber-600 focus:outline-none"
                      >
                        <option value="">Selecione o funcionário...</option>
                        {workers.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.fullName} ({w.role})
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                ) : (
                  <div className="md:col-span-5">
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Motivo / Destino da Baixa Direta
                    </label>
                    <input
                      type="text"
                      value={epiReason}
                      onChange={(e) => setEpiReason(e.target.value)}
                      placeholder="Ex: Terceirizados Torre 2, visitante, troca por desgaste..."
                      className="w-full min-h-[40px] rounded-lg border border-zinc-200 px-3 text-xs focus:border-amber-600 focus:outline-none"
                    />
                  </div>
                )}

                {epiExitTarget === 'funcionario' && (
                  <div className="md:col-span-8">
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Observação (opcional)
                    </label>
                    <input
                      type="text"
                      value={epiReason}
                      onChange={(e) => setEpiReason(e.target.value)}
                      placeholder="Ex: Troca de luva rasgada, entrega inicial..."
                      className="w-full min-h-[40px] rounded-lg border border-zinc-200 px-3 text-xs focus:border-amber-600 focus:outline-none"
                    />
                  </div>
                )}

                <div className={epiExitTarget === 'funcionario' ? 'md:col-span-4' : 'md:col-span-12 flex justify-end'}>
                  <button
                    type="submit"
                    disabled={saving || !selectedEpiItem || selectedEpiItem.availableQty <= 0}
                    className="w-full md:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg bg-amber-600 px-5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40 cursor-pointer"
                  >
                    <HardHat className="w-4 h-4" />
                    <span>{saving ? 'Registrando...' : 'Registrar Saída e Abater Estoque'}</span>
                  </button>
                </div>
              </div>
            )}
          </form>

          {/* EPI Accounting & Stock Reconciliation Table */}
          <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-zinc-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-zinc-900">
                  Contabilidade de EPIs — Saldo Atual & Conferência de Estoque
                </h2>
                <p className="text-xs text-zinc-500">
                  Use <strong>+ Entrada</strong> quando chegar compra nova ou <strong>Bater Saldo</strong> para conferir a contagem física.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 no-print">
                <div className="relative w-full sm:w-52">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={epiSearch}
                    onChange={(e) => setEpiSearch(e.target.value)}
                    placeholder="Filtrar EPI ou funcionário..."
                    className="w-full min-h-[36px] rounded-lg border border-zinc-200 bg-white pl-8 pr-3 text-xs focus:border-amber-600 focus:outline-none"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs text-zinc-700 cursor-pointer px-2">
                  <input
                    type="checkbox"
                    checked={epiIncludeConsumables}
                    onChange={(e) => setEpiIncludeConsumables(e.target.checked)}
                    className="rounded border-zinc-300"
                  />
                  <span>Incluir discos e consumíveis</span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setItemForm({
                      name: '',
                      category: 'epi',
                      trackingMode: 'quantidade',
                      totalQty: '50',
                      minQty: '20',
                      unit: 'un',
                      requiresReturn: false,
                      unitPrefix: '',
                      towersText: 'Torre A, Torre B, Torre G, Torre H',
                      notes: '',
                    });
                    setItemFormCatTouched(false);
                    setShowBulkModal(false);
                    setShowItemForm(true);
                    setTab('catalogo');
                  }}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Novo EPI</span>
                </button>
                <button
                  type="button"
                  onClick={exportEpiAccountingCSV}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Exportar CSV</span>
                </button>
              </div>
            </div>

            {epiItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-500">
                Nenhum EPI encontrado com esse filtro.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-zinc-50 border-b border-zinc-200 text-zinc-600 font-semibold">
                      <th className="px-4 py-2.5">EPI / Item</th>
                      <th className="px-3 py-2.5 text-right">Saldo Atual</th>
                      <th className="px-3 py-2.5 text-right">Saídas Hoje</th>
                      <th className="px-3 py-2.5 text-right">Saídas Totais</th>
                      <th className="px-3 py-2.5 text-right">Mínimo</th>
                      <th className="px-4 py-2.5 text-right no-print">Movimentar / Bater Saldo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {epiItems.map((item) => {
                      const st = epiStatsByItem.get(item.id) ?? { outToday: 0, outTotal: 0 };
                      const isLow = isAutoPurchaseItem(item);
                      const isNumbered = item.trackingMode === 'numerado';
                      const isAdjusting = epiAdjustItemId === item.id;
                      const parsedCount = parseInt(epiAdjustQty, 10);
                      const liveDelta =
                        !Number.isNaN(parsedCount) && epiAdjustMode === 'acerto'
                          ? parsedCount - item.availableQty
                          : null;

                      return (
                        <React.Fragment key={item.id}>
                          <tr className="hover:bg-zinc-50/70">
                            <td className="px-4 py-3">
                              <div className="font-semibold text-zinc-900">{item.name}</div>
                              <div className="text-[11px] text-zinc-500">
                                {CATEGORY_LABELS[isEffectiveEpi(item) ? 'epi' : item.category]} · {item.unit}
                                {isNumbered ? ' · Numerado' : ''}
                              </div>
                              {item.notes && (
                                <div
                                  className={`text-[11px] mt-0.5 ${
                                    isLow || /pedido/i.test(item.notes)
                                      ? 'font-semibold text-red-700'
                                      : 'text-zinc-500'
                                  }`}
                                >
                                  {item.notes}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums">
                              <span
                                className={`text-sm font-bold ${
                                  item.availableQty === 0
                                    ? 'text-red-600'
                                    : isLow
                                      ? 'text-amber-700'
                                      : 'text-zinc-900'
                                }`}
                              >
                                {item.availableQty}
                              </span>{' '}
                              <span className="text-zinc-500">{item.unit}</span>
                              {isLow && (
                                <div className="text-[10px] font-sans font-semibold text-red-600">
                                  {item.availableQty === 0 ? 'Zerado' : 'Abaixo do mínimo'}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-amber-800">
                              {st.outToday > 0 ? `-${st.outToday}` : '0'}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-zinc-700">
                              {st.outTotal}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-zinc-500">
                              {item.minQty}
                            </td>
                            <td className="px-4 py-3 text-right no-print">
                              {isNumbered ? (
                                <button
                                  type="button"
                                  onClick={() => setTab('numerados')}
                                  className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                                >
                                  Ver Numerados
                                </button>
                              ) : (
                                <div className="inline-flex flex-wrap justify-end gap-1.5">
                                  <button
                                    type="button"
                                    disabled={saving || item.availableQty <= 0}
                                    onClick={() => openEpiRowAdjust(item, 'saida')}
                                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer disabled:opacity-40 ${
                                      isAdjusting && epiAdjustMode === 'saida'
                                        ? 'bg-amber-600 text-white border-amber-600'
                                        : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                                    }`}
                                  >
                                    - Saída
                                  </button>
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => openEpiRowAdjust(item, 'entrada')}
                                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                                      isAdjusting && epiAdjustMode === 'entrada'
                                        ? 'bg-emerald-600 text-white border-emerald-600'
                                        : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                    }`}
                                  >
                                    + Entrada
                                  </button>
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => openEpiRowAdjust(item, 'acerto')}
                                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                                      isAdjusting && epiAdjustMode === 'acerto'
                                        ? 'bg-zinc-900 text-white border-zinc-900'
                                        : 'bg-white text-zinc-800 border-zinc-300 hover:bg-zinc-50'
                                    }`}
                                  >
                                    Bater Saldo
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>

                          {isAdjusting && !isNumbered && (
                            <tr className="bg-amber-50/60 no-print">
                              <td colSpan={6} className="px-4 py-3">
                                <div className="flex flex-col md:flex-row md:items-end gap-3">
                                  <div className="md:w-48">
                                    <label className="block text-[11px] font-bold text-zinc-800 mb-1">
                                      {epiAdjustMode === 'saida'
                                        ? `Qtd que saiu (${item.unit})`
                                        : epiAdjustMode === 'entrada'
                                          ? `Qtd que entrou (${item.unit})`
                                          : `Contagem física real (${item.unit})`}
                                    </label>
                                    <input
                                      type="number"
                                      min={epiAdjustMode === 'acerto' ? 0 : 1}
                                      max={epiAdjustMode === 'saida' ? item.availableQty : undefined}
                                      value={epiAdjustQty}
                                      onChange={(e) => setEpiAdjustQty(e.target.value)}
                                      className="w-full min-h-[36px] rounded-lg border border-amber-300 bg-white px-3 font-mono text-xs font-bold text-zinc-900 focus:border-amber-600 focus:outline-none"
                                    />
                                    {liveDelta !== null && (
                                      <div
                                        className={`mt-1 text-[11px] font-mono font-semibold ${
                                          liveDelta < 0
                                            ? 'text-red-600'
                                            : liveDelta > 0
                                              ? 'text-emerald-700'
                                              : 'text-zinc-500'
                                        }`}
                                      >
                                        Diferença: {liveDelta >= 0 ? `+${liveDelta}` : liveDelta} {item.unit}
                                      </div>
                                    )}
                                  </div>
                                  <div className="flex-1">
                                    <label className="block text-[11px] font-bold text-zinc-800 mb-1">
                                      Motivo / Referência (opcional)
                                    </label>
                                    <input
                                      type="text"
                                      value={epiAdjustReason}
                                      onChange={(e) => setEpiAdjustReason(e.target.value)}
                                      placeholder={
                                        epiAdjustMode === 'entrada'
                                          ? 'Ex: Compra NF 4521, reposição fornecedor...'
                                          : epiAdjustMode === 'saida'
                                            ? 'Ex: Equipe Torre 3, terceirizado...'
                                            : 'Ex: Balanço semanal do almoxarifado...'
                                      }
                                      className="w-full min-h-[36px] rounded-lg border border-amber-300 bg-white px-3 text-xs focus:border-amber-600 focus:outline-none"
                                    />
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => setEpiAdjustItemId(null)}
                                      className="min-h-[36px] rounded-lg border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-700 cursor-pointer"
                                    >
                                      Cancelar
                                    </button>
                                    <button
                                      type="button"
                                      disabled={saving}
                                      onClick={() => submitEpiStockAdjust(item)}
                                      className="min-h-[36px] rounded-lg bg-zinc-900 px-4 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer"
                                    >
                                      {saving ? 'Salvando...' : 'Confirmar'}
                                    </button>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* EPI Exits & Stock Reconciliation History Ledger */}
          <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-zinc-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-zinc-500" />
                <h2 className="text-sm font-bold text-zinc-900">
                  Extrato de Saídas e Conferências de EPI
                </h2>
              </div>
              <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-100 p-0.5 self-start no-print">
                <button
                  type="button"
                  onClick={() => setEpiHistoryScope('dia')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                    epiHistoryScope === 'dia'
                      ? 'bg-white text-zinc-900 shadow-xs'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  Hoje ({formatDateBR(selectedDate)})
                </button>
                <button
                  type="button"
                  onClick={() => setEpiHistoryScope('todos')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                    epiHistoryScope === 'todos'
                      ? 'bg-white text-zinc-900 shadow-xs'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  Todo o Histórico
                </button>
              </div>
            </div>

            {epiLedgerEntries.workerDeliveries.length === 0 &&
            epiLedgerEntries.stockAdjusts.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-500">
                Nenhuma saída ou ajuste de EPI registrado neste período.
              </div>
            ) : (
              <div className="divide-y divide-zinc-100">
                {epiLedgerEntries.workerDeliveries.map((c) => {
                  const it = itemMap.get(c.itemId);
                  const w = workerMap.get(c.workerId);
                  return (
                    <div
                      key={`epi-del-${c.id}`}
                      className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-bold text-amber-800">
                            -{c.quantity} {it?.unit || 'un'}
                          </span>
                          <span className="font-semibold text-zinc-900">{it?.name || 'EPI'}</span>
                          <span className="text-zinc-500">→</span>
                          <span className="font-medium text-zinc-800">{w?.fullName || 'Funcionário'}</span>
                          <span className="text-[11px] text-zinc-500">({c.tower})</span>
                        </div>
                        <div className="text-[11px] text-zinc-500 mt-0.5">
                          {formatDateBR(c.date)}
                          {c.notes ? ` · ${c.notes}` : ''}
                        </div>
                      </div>
                      <div className="shrink-0 no-print">
                        {confirmCancelCheckoutId === c.id ? (
                          <div className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1">
                            <span className="text-[11px] font-semibold text-red-900">Estornar?</span>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => cancelSingleCheckout(c.id, it?.name || 'EPI')}
                              className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white cursor-pointer"
                            >
                              Sim
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmCancelCheckoutId(null)}
                              className="rounded border border-zinc-300 bg-white px-2 py-0.5 text-[11px] text-zinc-700 cursor-pointer"
                            >
                              Não
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => setConfirmCancelCheckoutId(c.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Engano (Estornar)</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                {epiLedgerEntries.stockAdjusts.map((log) => (
                  <div
                    key={`epi-log-${log.id}`}
                    className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-zinc-50/40"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`font-semibold text-[11px] ${
                            log.action === 'EPI_STOCK_IN'
                              ? 'text-emerald-700'
                              : log.action === 'EPI_STOCK_OUT'
                                ? 'text-amber-800'
                                : 'text-zinc-800'
                          }`}
                        >
                          {log.action === 'EPI_STOCK_IN'
                            ? 'ENTRADA'
                            : log.action === 'EPI_STOCK_OUT'
                              ? 'BAIXA DIRETA'
                              : 'CONFERÊNCIA'}
                        </span>
                        <span className="text-zinc-800 font-medium">{log.summary}</span>
                      </div>
                    </div>
                    <span className="text-[11px] font-mono text-zinc-400 shrink-0">
                      {new Date(log.createdAt).toLocaleString('pt-BR', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB: RELATÓRIOS IMPRESSOS (FIM DO DIA & PEDIDOS EM FALTA) */}
      {/* ============================================================ */}
      {tab === 'relatorio' && (
        <div className="space-y-4">
          {/* Report Type Switcher (hidden when printing) */}
          <div className="rounded-xl border border-zinc-200 bg-white p-3 flex flex-wrap items-center justify-between gap-2 no-print">
            <div className="inline-flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setReportType('dia')}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  reportType === 'dia'
                    ? 'bg-zinc-900 text-white border-zinc-900'
                    : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                }`}
              >
                Fim do Dia (Saiu / Voltou)
              </button>
              <button
                type="button"
                onClick={() => setReportType('inventario')}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                  reportType === 'inventario'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-amber-50/70 text-amber-950 border-amber-200 hover:bg-amber-100/70'
                }`}
              >
                <Box className="w-3.5 h-3.5" />
                <span>Inventário Completo ({itemsInStockCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setReportType('pedidos')}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                  reportType === 'pedidos'
                    ? 'bg-red-700 text-white border-red-700'
                    : 'bg-red-50/70 text-red-900 border-red-200 hover:bg-red-100/70'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>
                  Pedidos / Itens em Falta ({allRestockItems.length + extraOrderItems.length})
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={
                  reportType === 'dia'
                    ? exportDailyReportCSV
                    : reportType === 'inventario'
                      ? exportFullInventoryCSV
                      : exportRestockReportCSV
                }
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Exportar CSV</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer"
              >
                <Printer className="w-4 h-4 text-amber-400" />
                <span>Imprimir / Salvar PDF</span>
              </button>
            </div>
          </div>

          {reportType === 'inventario' ? (
            <>
              {/* Full Inventory Filters (hidden when printing) */}
              <div className="rounded-xl border border-zinc-200 bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-zinc-700">Categoria:</span>
                    <select
                      value={inventoryCatFilter}
                      onChange={(e) =>
                        setInventoryCatFilter(e.target.value as WarehouseCategory | 'all')
                      }
                      className="min-h-[36px] rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800"
                    >
                      <option value="all">Todas as Categorias</option>
                      <option value="ferramenta_eletrica">Ferramentas Elétricas</option>
                      <option value="ferramenta_manual">Ferramentas Manuais</option>
                      <option value="medicao">Medição / Alinhamento</option>
                      <option value="epi">EPI (Segurança)</option>
                      <option value="acessorio">Acessórios / Discos / Brocas</option>
                    </select>
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inventoryIncludeZero}
                      onChange={(e) => setInventoryIncludeZero(e.target.checked)}
                      className="rounded border-zinc-300"
                    />
                    <span>Incluir itens zerados ({zeroStockCount})</span>
                  </label>
                </div>

                <div className="text-xs text-zinc-500">
                  Exibindo <strong>{inventoryReportItems.length}</strong> item(ns) para impressão
                </div>
              </div>

              {/* Printable Full Inventory A4 Sheet — Clean Total da Obra Layout */}
              <article className="rounded-xl border border-zinc-200 bg-white p-6 space-y-5 print-full print-portrait-a4">
                <header className="border-b-2 border-zinc-900 pb-4 flex flex-col sm:flex-row print:flex-row sm:items-end print:items-end justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                      AVA Control · Inventário Geral da Obra
                    </div>
                    <h1 className="text-xl font-bold text-zinc-900 mt-0.5">
                      Total de Itens na Obra (Ferramentas, Materiais &amp; EPIs)
                    </h1>
                    <p className="text-xs text-zinc-600 mt-1">
                      Obra:{' '}
                      <strong>
                        {worksites.find((w) => w.id === activeSiteId)?.name || 'Todas as Obras'}
                      </strong>{' '}
                      · Categoria:{' '}
                      <strong>
                        {inventoryCatFilter === 'all'
                          ? 'Todas as Categorias'
                          : CATEGORY_LABELS[inventoryCatFilter]}
                      </strong>
                    </p>
                  </div>
                  <div className="text-left sm:text-right text-xs font-mono">
                    <div>
                      Data: <strong>{formatDateBR(selectedDate)}</strong>
                    </div>
                    <div className="text-zinc-500">
                      Emitido:{' '}
                      {new Date().toLocaleString('pt-BR', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </div>
                  </div>
                </header>

                {/* Clean 2-Card Summary */}
                <section className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg border border-zinc-300 p-3.5">
                    <div className="text-[11px] font-semibold uppercase text-zinc-500">
                      Itens no Inventário
                    </div>
                    <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-zinc-900">
                      {inventoryReportItems.length}
                    </div>
                    <div className="text-[11px] text-zinc-500">itens listados</div>
                  </div>
                  <div className="rounded-lg border border-zinc-900 bg-zinc-50 p-3.5">
                    <div className="text-[11px] font-semibold uppercase text-zinc-700">
                      Total Geral na Obra
                    </div>
                    <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-zinc-900">
                      {inventoryTotals.total}
                    </div>
                    <div className="text-[11px] text-zinc-600">
                      {inventoryTotals.inField > 0
                        ? `${inventoryTotals.available} no almoxarifado · ${inventoryTotals.inField} em uso`
                        : 'unidades no total da obra'}
                    </div>
                  </div>
                </section>

                {/* Simple & Easy-to-Read Inventory Table */}
                {inventoryByCategory.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-zinc-300 p-8 text-center text-xs text-zinc-500">
                    Nenhum item encontrado com esse filtro.
                  </div>
                ) : (
                  <div className="space-y-5">
                    {inventoryByCategory.map((group) => {
                      const groupTotal = group.items.reduce((sum, it) => sum + it.totalQty, 0);
                      return (
                        <section key={group.category} className="space-y-1.5">
                          <div className="flex items-center justify-between border-b border-zinc-400 pb-1">
                            <h2 className="text-xs font-bold uppercase tracking-wide text-zinc-900">
                              {group.label} ({group.items.length})
                            </h2>
                            <span className="text-xs font-mono font-semibold text-zinc-700">
                              Total da categoria: {groupTotal}
                            </span>
                          </div>
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-sm border-collapse">
                              <thead>
                                <tr className="bg-zinc-100 border-y border-zinc-300 text-xs text-zinc-700 font-semibold">
                                  <th className="px-2.5 py-2 w-10 text-center">#</th>
                                  <th className="px-2.5 py-2">Item</th>
                                  <th className="px-2.5 py-2 w-36 text-right whitespace-nowrap">
                                    Total na Obra
                                  </th>
                                  <th className="px-2.5 py-2">Observações</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-zinc-200">
                                {group.items.map((item, idx) => {
                                  const obs = buildInventoryObservation(item);
                                  const hasBrokenNote = /quebrad|manuten|danific|pneu|defeit/i.test(
                                    obs
                                  );

                                  return (
                                    <tr key={item.id} className="align-top odd:bg-white even:bg-zinc-50/40">
                                      <td className="px-2.5 py-2 text-center text-xs font-mono text-zinc-400">
                                        {idx + 1}
                                      </td>
                                      <td className="px-2.5 py-2 font-semibold text-zinc-900">
                                        {item.name}
                                      </td>
                                      <td className="px-2.5 py-2 text-right font-mono font-bold tabular-nums text-zinc-900 whitespace-nowrap">
                                        {item.totalQty}{' '}
                                        <span className="text-xs font-normal text-zinc-500">
                                          {item.unit}
                                        </span>
                                      </td>
                                      <td
                                        className={`px-2.5 py-2 text-xs ${
                                          hasBrokenNote
                                            ? 'font-semibold text-red-700'
                                            : 'text-zinc-600'
                                        }`}
                                      >
                                        {obs || '—'}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </section>
                      );
                    })}
                  </div>
                )}

                {/* Sign-off Footer */}
                <footer className="pt-8 grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-8 border-t border-zinc-200 text-xs">
                  <div className="pt-6 border-t border-zinc-400 text-center">
                    <div className="font-semibold text-zinc-900">
                      Almoxarife / Apontador
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      Conferência do Inventário da Obra
                    </div>
                  </div>
                  <div className="pt-6 border-t border-zinc-400 text-center">
                    <div className="font-semibold text-zinc-900">
                      Mestre / Responsável da Obra
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      Visto do Inventário Geral
                    </div>
                  </div>
                </footer>
              </article>
            </>
          ) : reportType === 'pedidos' ? (
            <>
              {/* On-Screen Order Builder: Show Shortage & Live Stock BEFORE Printing (hidden when printing) */}
              <div className="rounded-xl border border-zinc-200 bg-white p-4 space-y-4 no-print">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-zinc-900">
                      Montar Pedido — Conferência de Estoque & Itens em Falta
                    </h3>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Veja o estoque atual aqui na tela e marque os itens para o pedido. Ao imprimir, sairá apenas o item e a quantidade pedida (sem estoque).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={restoreAllExcludedOrderItems}
                      disabled={excludedRestockItems.length === 0}
                      className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Marcar todos em falta</span>
                    </button>
                    <button
                      type="button"
                      onClick={clearEntireOrderSelection}
                      disabled={allRestockItems.length === 0 && extraOrderItems.length === 0}
                      className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-zinc-500" />
                      <span>Limpar pedido</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowExtraItemForm((v) => !v)}
                      className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{showExtraItemForm ? 'Fechar avulso' : 'Item avulso'}</span>
                    </button>
                  </div>
                </div>

                {/* Picker Scope Tabs, Category Filter & Search */}
                <div className="flex flex-col md:flex-row md:items-center gap-2.5 pt-3 border-t border-zinc-100">
                  <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-zinc-100 self-start">
                    <button
                      type="button"
                      onClick={() => setRestockPickerMode('falta')}
                      className={`min-h-[30px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        restockPickerMode === 'falta'
                          ? 'bg-white text-zinc-900 shadow-2xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Em Falta / Baixo ({allAutoShortageItems.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setRestockPickerMode('todos')}
                      className={`min-h-[30px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        restockPickerMode === 'todos'
                          ? 'bg-white text-zinc-900 shadow-2xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Todo o Almoxarifado ({items.length})
                    </button>
                  </div>

                  <select
                    value={restockCatFilter}
                    onChange={(e) =>
                      setRestockCatFilter(e.target.value as WarehouseCategory | 'all')
                    }
                    className="min-h-[36px] rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800"
                  >
                    <option value="all">Todas as Categorias</option>
                    <option value="epi">EPI (Segurança)</option>
                    <option value="acessorio">Acessórios / Discos / Brocas</option>
                    <option value="ferramenta_eletrica">Ferramentas Elétricas</option>
                    <option value="ferramenta_manual">Ferramentas Manuais</option>
                    <option value="medicao">Medição / Nível</option>
                  </select>

                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={restockPickerSearch}
                      onChange={(e) => setRestockPickerSearch(e.target.value)}
                      placeholder="Buscar item para conferir estoque e selecionar..."
                      className="w-full min-h-[36px] rounded-lg border border-zinc-200 bg-white pl-8 pr-3 text-xs text-zinc-900 focus:border-amber-600 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Interactive Shortage & Stock Selection List */}
                <div className="rounded-lg border border-zinc-200 overflow-hidden">
                  <div className="px-3.5 py-2 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between text-[11px] font-semibold text-zinc-600">
                    <span>Item (clique para incluir ou tirar do pedido)</span>
                    <div className="flex items-center gap-6">
                      <span>Estoque Atual (só tela)</span>
                      <span className="w-28 text-right">Qtd a Pedir</span>
                    </div>
                  </div>
                  {restockPickerItems.length === 0 ? (
                    <div className="p-6 text-center text-xs text-zinc-500">
                      {restockPickerMode === 'falta'
                        ? 'Nenhum item em falta ou abaixo do estoque mínimo nesta categoria.'
                        : 'Nenhum item encontrado para esta busca.'}
                    </div>
                  ) : (
                    <ul className="max-h-[320px] overflow-y-auto divide-y divide-zinc-100">
                      {restockPickerItems.map((it) => {
                        const isSelected = restockIdSet.has(it.id);
                        const isZero = it.availableQty === 0;
                        const isLow = isAutoPurchaseItem(it);
                        const suggestedQty = getSuggestedOrderQty(it);
                        const effectiveCat: WarehouseCategory = isEffectiveEpi(it)
                          ? 'epi'
                          : it.category;

                        return (
                          <li
                            key={it.id}
                            className={`px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors ${
                              isSelected ? 'bg-amber-50/45 hover:bg-amber-50/75' : 'hover:bg-zinc-50'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleItemInPurchaseList(it)}
                              className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <span
                                className={`w-4.5 h-4.5 rounded border flex items-center justify-center shrink-0 transition-colors ${
                                  isSelected
                                    ? 'border-amber-600 bg-amber-600 text-white'
                                    : 'border-zinc-300 bg-white text-transparent'
                                }`}
                              >
                                <Check className="w-3 h-3" />
                              </span>
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-zinc-900 truncate">
                                  {it.name}
                                </div>
                                <div className="text-[11px] text-zinc-500 truncate">
                                  {CATEGORY_LABELS[effectiveCat]}
                                  {it.minQty > 0 ? ` · Mín.: ${it.minQty} ${it.unit}` : ''}
                                </div>
                              </div>
                            </button>

                            <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0 pl-7 sm:pl-0">
                              <div className="text-left sm:text-right font-mono tabular-nums whitespace-nowrap">
                                <span
                                  className={`text-xs font-bold ${
                                    isZero
                                      ? 'text-red-600'
                                      : isLow
                                        ? 'text-amber-700'
                                        : 'text-zinc-700'
                                  }`}
                                >
                                  {isZero
                                    ? it.totalQty === 0
                                      ? `Em falta (0 ${it.unit})`
                                      : `0 disp. / ${it.totalQty} ${it.unit}`
                                    : `${it.availableQty} ${it.unit} em estoque`}
                                </span>
                              </div>

                              <div className="w-28 flex items-center justify-end gap-1.5">
                                {isSelected ? (
                                  <>
                                    <input
                                      type="number"
                                      min={1}
                                      value={orderQtyOverrides[it.id] ?? String(suggestedQty)}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        updatePurchasePrefs((prev) => ({
                                          ...prev,
                                          qtyOverrides: { ...prev.qtyOverrides, [it.id]: val },
                                        }));
                                      }}
                                      aria-label={`Quantidade a pedir de ${it.name}`}
                                      className="w-16 min-h-[28px] rounded border border-amber-400 bg-white px-2 text-right font-mono text-xs font-bold text-zinc-900 focus:border-amber-600 focus:outline-none"
                                    />
                                    <span className="text-[11px] text-zinc-600 font-mono">
                                      {it.unit}
                                    </span>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => addCatalogItemToOrder(it.id)}
                                    className="min-h-[28px] px-2.5 rounded-md border border-zinc-200 bg-white text-[11px] font-semibold text-zinc-700 hover:border-amber-400 hover:bg-amber-50 hover:text-amber-900 cursor-pointer whitespace-nowrap"
                                  >
                                    + Pedir
                                  </button>
                                )}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* Quick Add by Select (optional fast picker for any catalog item not yet selected) */}
                {addableCatalogItems.length > 0 && (
                  <form
                    onSubmit={handleAddCatalogItemSubmit}
                    className="pt-3 border-t border-zinc-100 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
                  >
                    <div className="sm:col-span-7">
                      <label className="block text-[11px] font-semibold text-zinc-700 mb-1">
                        Ou escolha rapidamente qualquer produto do catálogo
                      </label>
                      <select
                        value={catalogAddItemId}
                        onChange={(e) => setCatalogAddItemId(e.target.value)}
                        className="w-full min-h-[36px] rounded-lg border border-zinc-200 bg-white px-3 text-xs text-zinc-800 focus:border-amber-600 focus:outline-none"
                      >
                        <option value="">Selecione um item do almoxarifado...</option>
                        {addableCatalogItems.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.name} — Em estoque: {it.availableQty} {it.unit}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-zinc-700 mb-1">
                        Qtd a Pedir
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={catalogAddQty}
                        onChange={(e) => setCatalogAddQty(e.target.value)}
                        className="w-full min-h-[36px] rounded-lg border border-zinc-200 px-2.5 text-xs font-mono font-bold text-center"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <button
                        type="submit"
                        disabled={!catalogAddItemId}
                        className="w-full min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Adicionar ao Pedido</span>
                      </button>
                    </div>
                  </form>
                )}

                {/* Optional ad-hoc item form */}
                {showExtraItemForm && (
                  <form
                    onSubmit={addExtraOrderItem}
                    className="pt-3 border-t border-zinc-100 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
                  >
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-semibold text-zinc-700 mb-1">
                        Item avulso (não cadastrado no catálogo)
                      </label>
                      <input
                        type="text"
                        value={extraItemName}
                        onChange={(e) => setExtraItemName(e.target.value)}
                        placeholder="Ex: Broca SDS 10mm, Fita isolante..."
                        className="w-full min-h-[36px] rounded-lg border border-zinc-200 px-3 text-xs focus:border-amber-600 focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-zinc-700 mb-1">Qtd</label>
                      <input
                        type="number"
                        min={1}
                        value={extraItemQty}
                        onChange={(e) => setExtraItemQty(e.target.value)}
                        className="w-full min-h-[36px] rounded-lg border border-zinc-200 px-2.5 text-xs font-mono font-bold text-center"
                      />
                    </div>
                    <div className="sm:col-span-1">
                      <label className="block text-[11px] font-semibold text-zinc-700 mb-1">Un.</label>
                      <input
                        type="text"
                        value={extraItemUnit}
                        onChange={(e) => setExtraItemUnit(e.target.value)}
                        className="w-full min-h-[36px] rounded-lg border border-zinc-200 px-2 text-xs text-center"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-zinc-700 mb-1">
                        Motivo / Especificação
                      </label>
                      <input
                        type="text"
                        value={extraItemNote}
                        onChange={(e) => setExtraItemNote(e.target.value)}
                        placeholder="Ex: Para marteletes da obra"
                        className="w-full min-h-[36px] rounded-lg border border-zinc-200 px-3 text-xs focus:border-amber-600 focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <button
                        type="submit"
                        disabled={!extraItemName.trim()}
                        className="w-full min-h-[36px] rounded-lg bg-zinc-900 px-3 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
                      >
                        + Incluir Avulso
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Printable A4 Replenishment Order Sheet (ONLY requested items & quantities print — zero stock info on paper!) */}
              <article className="print-full print-portrait-a4 rounded-xl border border-zinc-300 bg-white p-6 sm:p-8 space-y-6 text-zinc-900">
                <header className="border-b-2 border-zinc-900 pb-4 flex flex-col sm:flex-row print:flex-row sm:items-start print:items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                      AVA CONSTRUÇÕES · PEDIDO DE REPOSIÇÃO
                    </div>
                    <h2 className="text-xl font-bold text-zinc-900 mt-0.5">
                      Itens do Pedido para Reposição
                    </h2>
                    <p className="text-xs text-zinc-600 mt-1">
                      Obra:{' '}
                      <strong>
                        {activeWorksite
                          ? `${activeWorksite.code} — ${activeWorksite.name}`
                          : 'Todas as Obras'}
                      </strong>
                      {restockCatFilter !== 'all' && (
                        <>
                          {' '}
                          · Categoria: <strong>{CATEGORY_LABELS[restockCatFilter]}</strong>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="text-left sm:text-right text-xs font-mono">
                    <div>
                      Data: <strong>{formatDateBR(selectedDate)}</strong>
                    </div>
                    <div className="text-zinc-500">
                      Emitido:{' '}
                      {new Date().toLocaleString('pt-BR', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </div>
                  </div>
                </header>

                {/* Subtle on-screen confirmation that stock is hidden on print */}
                <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 py-2 text-[11px] text-zinc-600 flex items-center justify-between gap-2 no-print">
                  <span>
                    A coluna <strong>Estoque Atual</strong> aparece apenas aqui na tela para conferência — na impressão/PDF sairá somente o item e a quantidade pedida.
                  </span>
                  <span className="font-mono font-semibold text-zinc-900 shrink-0">
                    {restockReportItems.length + extraOrderItems.length} item(ns) no pedido
                  </span>
                </div>

                {/* Printable Order Table Grouped by Category */}
                <section>
                  {restockOrderByCategory.length === 0 ? (
                    <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-6 text-center text-xs font-medium text-zinc-600">
                      Nenhum item selecionado para o pedido. Marque os itens desejados na lista acima.
                    </div>
                  ) : (
                    <div className="space-y-5">
                      {restockOrderByCategory.map((group) => (
                        <div key={group.category} className="space-y-1.5">
                          <div className="border-b border-zinc-400 pb-1">
                            <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-900">
                              {group.label}
                            </h3>
                          </div>
                          <div className="overflow-x-auto border border-zinc-300 rounded-lg">
                            <table className="w-full text-left text-xs">
                              <thead>
                                <tr className="bg-zinc-100 border-b border-zinc-300 font-bold text-zinc-800">
                                  <th className="px-3 py-2.5 w-10">#</th>
                                  <th className="px-3 py-2.5">Item para Reposição</th>
                                  <th className="px-3 py-2.5 text-right w-36 text-zinc-500 no-print">
                                    Estoque Atual
                                  </th>
                                  <th className="px-3 py-2.5 text-right w-40">Quantidade</th>
                                  <th className="px-2 py-2.5 text-right w-10 no-print"></th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-zinc-200">
                                {group.entries.map((entry) => {
                                  if (entry.kind === 'catalog') {
                                    const { item } = entry;
                                    const suggestedQty = getSuggestedOrderQty(item);
                                    const isZero = item.availableQty === 0;
                                    return (
                                      <tr key={item.id} className="odd:bg-white even:bg-zinc-50/40">
                                        <td className="px-3 py-2.5 font-mono text-zinc-500">
                                          {entry.seq}
                                        </td>
                                        <td className="px-3 py-2.5 font-semibold text-zinc-900">
                                          {item.name}
                                        </td>
                                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap no-print">
                                          <span
                                            className={
                                              isZero
                                                ? 'font-bold text-red-600'
                                                : isAutoPurchaseItem(item)
                                                  ? 'font-semibold text-amber-700'
                                                  : 'text-zinc-600'
                                            }
                                          >
                                            {item.availableQty} {item.unit}
                                          </span>
                                        </td>
                                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                          <input
                                            type="number"
                                            min={1}
                                            value={orderQtyOverrides[item.id] ?? String(suggestedQty)}
                                            onChange={(e) => {
                                              const val = e.target.value;
                                              updatePurchasePrefs((prev) => ({
                                                ...prev,
                                                qtyOverrides: { ...prev.qtyOverrides, [item.id]: val },
                                              }));
                                            }}
                                            className="w-20 min-h-[30px] rounded border border-zinc-300 bg-white px-2 text-right font-mono text-xs font-bold text-zinc-900 no-print"
                                          />
                                          <span className="ml-1.5 text-zinc-600 no-print">{item.unit}</span>
                                          <span className="hidden print:inline font-bold text-zinc-900">
                                            {suggestedQty} {item.unit}
                                          </span>
                                        </td>
                                        <td className="px-2 py-2.5 text-right no-print">
                                          <button
                                            type="button"
                                            onClick={() => removeCatalogItemFromOrder(item)}
                                            className="p-1.5 rounded text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                                            title="Tirar item do pedido"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        </td>
                                      </tr>
                                    );
                                  }

                                  const ex = entry.extra;
                                  return (
                                    <tr key={ex.id} className="odd:bg-white even:bg-zinc-50/40">
                                      <td className="px-3 py-2.5 font-mono text-zinc-500">
                                        {entry.seq}
                                      </td>
                                      <td className="px-3 py-2.5 font-semibold text-zinc-900">
                                        {ex.name}
                                      </td>
                                      <td className="px-3 py-2.5 text-right text-[11px] text-zinc-400 no-print">
                                        Avulso
                                      </td>
                                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                        <input
                                          type="number"
                                          min={1}
                                          value={String(ex.qty)}
                                          onChange={(e) => {
                                            const parsed = Math.max(1, Number(e.target.value) || 1);
                                            updatePurchasePrefs((prev) => ({
                                              ...prev,
                                              extraItems: prev.extraItems.map((item) =>
                                                item.id === ex.id ? { ...item, qty: parsed } : item
                                              ),
                                            }));
                                          }}
                                          className="w-20 min-h-[30px] rounded border border-zinc-300 bg-white px-2 text-right font-mono text-xs font-bold text-zinc-900 no-print"
                                        />
                                        <span className="ml-1.5 text-zinc-600 no-print">{ex.unit}</span>
                                        <span className="hidden print:inline font-bold text-zinc-900">
                                          {ex.qty} {ex.unit}
                                        </span>
                                      </td>
                                      <td className="px-2 py-2.5 text-right no-print">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            updatePurchasePrefs((prev) => ({
                                              ...prev,
                                              extraItems: prev.extraItems.filter(
                                                (item) => item.id !== ex.id
                                              ),
                                            }))
                                          }
                                          className="p-1.5 rounded text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                                          title="Remover item do pedido"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Sign-off Footer */}
                <footer className="pt-8 grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-8 border-t border-zinc-200 text-xs">
                  <div className="pt-6 border-t border-zinc-400 text-center">
                    <div className="font-semibold text-zinc-900">
                      Solicitante (Almoxarifado)
                    </div>
                  </div>
                  <div className="pt-6 border-t border-zinc-400 text-center">
                    <div className="font-semibold text-zinc-900">
                      Aprovação (Compras / Engenharia)
                    </div>
                  </div>
                </footer>
              </article>
            </>
          ) : (
            <>
              {/* Screen Controls for Daily Report (hidden when printing) */}
              <div className="rounded-xl border border-zinc-200 bg-white p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 no-print">
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={reportTowerFilter}
                    onChange={(e) => setReportTowerFilter(e.target.value)}
                    className="min-h-[38px] rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800"
                  >
                    <option value="todas">Todas as Torres / Áreas</option>
                    {towerOptions.map((tw) => (
                      <option key={tw} value={tw}>
                        {tw}
                      </option>
                    ))}
                  </select>

                  <label className="inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={reportIncludePrevOpen}
                      onChange={(e) => setReportIncludePrevOpen(e.target.checked)}
                      className="rounded border-zinc-300"
                    />
                    <span>Incluir pendentes de dias anteriores</span>
                  </label>
                </div>
              </div>

              {/* Printable A4 Sheet */}
              <article className="print-full print-portrait-a4 rounded-xl border border-zinc-300 bg-white p-6 sm:p-8 space-y-6 text-zinc-900">
            {/* Official Document Header */}
            <header className="border-b-2 border-zinc-900 pb-4 flex flex-col sm:flex-row print:flex-row sm:items-start print:items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  AVA CONSTRUÇÕES · CONTROLE DE ALMOXARIFADO
                </div>
                <h2 className="text-xl font-bold text-zinc-900 mt-0.5">
                  Relatório Diário de Ferramentas e EPIs — Fim de Expediente
                </h2>
                <p className="text-xs text-zinc-600 mt-1">
                  Obra: <strong>{activeWorksite ? `${activeWorksite.code} — ${activeWorksite.name}` : 'Todas as Obras'}</strong> · Filtro:{' '}
                  <strong>{reportTowerFilter === 'todas' ? 'Todas as Torres' : reportTowerFilter}</strong>
                </p>
              </div>
              <div className="text-left sm:text-right print:text-right text-xs font-mono">
                <div>
                  Data Ref.: <strong>{formatDateBR(selectedDate)}</strong>
                </div>
                <div className="text-zinc-500">
                  Emitido: {new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
                </div>
              </div>
            </header>

            {/* Executive Counters */}
            <section className="grid grid-cols-2 sm:grid-cols-4 print:grid-cols-4 gap-3">
              <div className="rounded-lg border border-zinc-300 p-3">
                <div className="text-[11px] font-semibold uppercase text-zinc-500">Total que Saiu</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-zinc-900">
                  {reportData.totalSaiuQty}
                </div>
                <div className="text-[11px] text-zinc-500">{reportData.dayOuts.length} registro(s) no dia</div>
              </div>
              <div className="rounded-lg border border-emerald-300 bg-emerald-50/40 p-3">
                <div className="text-[11px] font-semibold uppercase text-emerald-800">Voltou OK</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                  {reportData.totalVoltouOkQty}
                </div>
                <div className="text-[11px] text-emerald-800/80">
                  {reportData.returnedOk.length} conferido(s)
                </div>
              </div>
              <div className="rounded-lg border border-amber-300 bg-amber-50/40 p-3">
                <div className="text-[11px] font-semibold uppercase text-amber-800">Voltou c/ Avaria</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-700">
                  {reportData.totalAvariaQty}
                </div>
                <div className="text-[11px] text-amber-800/80">
                  {reportData.returnedDamaged.length} registro(s)
                </div>
              </div>
              <div className="rounded-lg border-2 border-red-400 bg-red-50/50 p-3">
                <div className="text-[11px] font-bold uppercase text-red-800">NÃO VOLTOU</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-red-700">
                  {reportData.totalNaoVoltouQty}
                </div>
                <div className="text-[11px] text-red-800/80">
                  {reportData.notReturnedCheckouts.length + reportData.untrackedInFieldUnits.length} pendência(s)
                </div>
              </div>
            </section>

            {/* Summary By Tower */}
            {reportData.byTower.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-700">
                  Resumo por Torre
                </h3>
                <div className="overflow-x-auto border border-zinc-300 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-zinc-100 border-b border-zinc-300 font-bold text-zinc-700">
                        <th className="px-3 py-2">Torre / Frente</th>
                        <th className="px-3 py-2 text-right">Saiu (Dia)</th>
                        <th className="px-3 py-2 text-right">Voltou OK</th>
                        <th className="px-3 py-2 text-right">Voltou c/ Avaria</th>
                        <th className="px-3 py-2 text-right">Não Voltou</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200 font-mono tabular-nums">
                      {reportData.byTower.map((row) => (
                        <tr key={row.tower}>
                          <td className="px-3 py-2 font-sans font-semibold text-zinc-900">{row.tower}</td>
                          <td className="px-3 py-2 text-right">{row.saiu}</td>
                          <td className="px-3 py-2 text-right text-emerald-700 font-semibold">{row.voltouOk}</td>
                          <td className="px-3 py-2 text-right text-amber-700 font-semibold">{row.avaria}</td>
                          <td className={`px-3 py-2 text-right font-bold ${row.naoVoltou > 0 ? 'text-red-700' : 'text-zinc-500'}`}>
                            {row.naoVoltou}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* SECTION 1: NÃO VOLTOU / PENDENTES */}
            <section className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-red-700">
                1. Não Voltou / Pendentes nas Torres ({reportData.notReturnedCheckouts.length + reportData.untrackedInFieldUnits.length})
              </h3>
              {reportData.notReturnedCheckouts.length === 0 &&
              reportData.untrackedInFieldUnits.length === 0 ? (
                <div className="rounded-lg border border-zinc-200 p-3 text-xs text-emerald-800 bg-emerald-50/40">
                  Nenhuma ferramenta pendente nas torres. Tudo conferido!
                </div>
              ) : (
                <div className="overflow-x-auto border border-red-300 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-red-50 border-b border-red-200 font-bold text-red-900">
                        <th className="px-3 py-2">Torre</th>
                        <th className="px-3 py-2">Funcionário</th>
                        <th className="px-3 py-2">Ferramenta / Numeração</th>
                        <th className="px-3 py-2 text-right">Pendente</th>
                        <th className="px-3 py-2">Data Saída</th>
                        <th className="px-3 py-2">Situação / Obs.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-red-100">
                      {reportData.notReturnedCheckouts.map((c) => {
                        const item = itemMap.get(c.itemId);
                        const unit = c.unitId ? unitMap.get(c.unitId) : null;
                        const worker = workerMap.get(c.workerId);
                        const pendingQty = Math.max(1, c.quantity - (c.returnedQty ?? 0));
                        return (
                          <tr key={`nr-${c.id}`}>
                            <td className="px-3 py-2 font-semibold">{c.tower}</td>
                            <td className="px-3 py-2">{worker?.fullName || '—'}</td>
                            <td className="px-3 py-2 font-medium">
                              {item?.name || 'Item'}
                              {unit && (
                                <span className="ml-1.5 font-mono font-bold text-zinc-900">
                                  [{unit.unitCode}]
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-red-700">
                              {pendingQty} {item?.unit || 'un'}
                              {c.returnedQty > 0 && (
                                <span className="block text-[10px] font-normal text-zinc-500">
                                  ({c.returnedQty}/{c.quantity} voltou)
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 font-mono">{formatDateBR(c.date)}</td>
                            <td className="px-3 py-2 text-red-800">
                              {c.status === 'nao_devolvido' ? 'NÃO VOLTOU' : 'Em uso na torre'}
                              {c.damageNote || c.notes ? ` · ${c.damageNote || c.notes}` : ''}
                            </td>
                          </tr>
                        );
                      })}
                      {reportData.untrackedInFieldUnits.map((u) => {
                        const item = itemMap.get(u.itemId);
                        const worker = u.lastWorkerId ? workerMap.get(u.lastWorkerId) : null;
                        return (
                          <tr key={`nu-${u.id}`}>
                            <td className="px-3 py-2 font-semibold">
                              {u.lastTower || u.defaultTower || 'Obra'}
                            </td>
                            <td className="px-3 py-2 text-zinc-500">
                              {worker?.fullName || 'Sem ficha vinculada'}
                            </td>
                            <td className="px-3 py-2 font-medium">
                              {item?.name || 'Máquina'}{' '}
                              <span className="font-mono font-bold">[{u.unitCode}]</span>
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-red-700">
                              1 un
                            </td>
                            <td className="px-3 py-2 font-mono">—</td>
                            <td className="px-3 py-2 text-amber-800">
                              Em uso na obra (estoque inicial)
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* SECTION 2: VOLTOU COM AVARIA / QUEBRA */}
            {reportData.returnedDamaged.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-800">
                  2. Voltou com Avaria / Quebra ({reportData.returnedDamaged.length})
                </h3>
                <div className="overflow-x-auto border border-amber-300 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-amber-50 border-b border-amber-200 font-bold text-amber-950">
                        <th className="px-3 py-2">Torre</th>
                        <th className="px-3 py-2">Funcionário</th>
                        <th className="px-3 py-2">Ferramenta / Numeração</th>
                        <th className="px-3 py-2">Condição</th>
                        <th className="px-3 py-2">Relato da Avaria</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100">
                      {reportData.returnedDamaged.map((c) => {
                        const item = itemMap.get(c.itemId);
                        const unit = c.unitId ? unitMap.get(c.unitId) : null;
                        const worker = workerMap.get(c.workerId);
                        return (
                          <tr key={`av-${c.id}`}>
                            <td className="px-3 py-2 font-semibold">{c.tower}</td>
                            <td className="px-3 py-2">{worker?.fullName || '—'}</td>
                            <td className="px-3 py-2 font-medium">
                              {item?.name || 'Item'}
                              {unit && <span className="ml-1.5 font-mono font-bold">[{unit.unitCode}]</span>}
                            </td>
                            <td className="px-3 py-2 font-semibold text-red-700">
                              {c.returnCondition === 'quebrou' ? 'QUEBROU (Manutenção)' : 'Avaria leve'}
                            </td>
                            <td className="px-3 py-2">{c.damageNote || '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* SECTION 3: VOLTOU OK */}
            <section className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                {reportData.returnedDamaged.length > 0 ? '3' : '2'}. Ferramentas que Voltaram OK ({reportData.returnedOk.length})
              </h3>
              {reportData.returnedOk.length === 0 ? (
                <div className="rounded-lg border border-zinc-200 p-3 text-xs text-zinc-500">
                  Nenhuma devolução OK registrada nesta data.
                </div>
              ) : (
                <div className="overflow-x-auto border border-zinc-300 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-zinc-100 border-b border-zinc-300 font-bold text-zinc-700">
                        <th className="px-3 py-2">Torre</th>
                        <th className="px-3 py-2">Funcionário</th>
                        <th className="px-3 py-2">Ferramenta / Numeração</th>
                        <th className="px-3 py-2 text-right">Qtd Voltou</th>
                        <th className="px-3 py-2">Obs.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200">
                      {reportData.returnedOk.map((c) => {
                        const item = itemMap.get(c.itemId);
                        const unit = c.unitId ? unitMap.get(c.unitId) : null;
                        const worker = workerMap.get(c.workerId);
                        return (
                          <tr key={`ok-${c.id}`}>
                            <td className="px-3 py-2 font-semibold">{c.tower}</td>
                            <td className="px-3 py-2">{worker?.fullName || '—'}</td>
                            <td className="px-3 py-2 font-medium">
                              {item?.name || 'Item'}
                              {unit && <span className="ml-1.5 font-mono font-bold">[{unit.unitCode}]</span>}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-700">
                              {c.returnedQty || c.quantity} {item?.unit || 'un'}
                            </td>
                            <td className="px-3 py-2 text-zinc-600">{c.damageNote || c.notes || '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* SECTION 4: TUDO QUE SAIU NO DIA */}
            <section className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-700">
                {reportData.returnedDamaged.length > 0 ? '4' : '3'}. Todas as Saídas de {formatDateBR(selectedDate)} ({reportData.dayOuts.length})
              </h3>
              {reportData.dayOuts.length === 0 ? (
                <div className="rounded-lg border border-zinc-200 p-3 text-xs text-zinc-500">
                  Nenhuma retirada registrada nesta data.
                </div>
              ) : (
                <div className="overflow-x-auto border border-zinc-300 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-zinc-100 border-b border-zinc-300 font-bold text-zinc-700">
                        <th className="px-3 py-2">Torre</th>
                        <th className="px-3 py-2">Funcionário</th>
                        <th className="px-3 py-2">Item / Numeração</th>
                        <th className="px-3 py-2 text-right">Qtd Saiu</th>
                        <th className="px-3 py-2">Status Final</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200">
                      {reportData.dayOuts.map((c) => {
                        const item = itemMap.get(c.itemId);
                        const unit = c.unitId ? unitMap.get(c.unitId) : null;
                        const worker = workerMap.get(c.workerId);
                        const statusText =
                          c.status === 'devolvido_ok'
                            ? 'Voltou OK'
                            : c.status === 'devolvido_avaria'
                              ? 'Voltou c/ Avaria'
                              : c.status === 'nao_devolvido'
                                ? 'NÃO VOLTOU'
                                : c.status === 'consumido_epi'
                                  ? 'EPI / Consumível Entregue'
                                  : c.returnedQty > 0
                                    ? `Parcial (${c.returnedQty}/${c.quantity} voltou)`
                                    : 'Pendente na Torre';
                        return (
                          <tr key={`out-${c.id}`}>
                            <td className="px-3 py-2 font-semibold">{c.tower}</td>
                            <td className="px-3 py-2">{worker?.fullName || '—'}</td>
                            <td className="px-3 py-2 font-medium">
                              {item?.name || 'Item'}
                              {unit && <span className="ml-1.5 font-mono font-bold">[{unit.unitCode}]</span>}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">
                              {c.quantity} {item?.unit || 'un'}
                            </td>
                            <td
                              className={`px-3 py-2 font-semibold ${
                                c.status === 'devolvido_ok'
                                  ? 'text-emerald-700'
                                  : c.status === 'consumido_epi'
                                    ? 'text-sky-700'
                                    : 'text-red-700'
                              }`}
                            >
                              {statusText}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Sign-off Footer */}
            <footer className="pt-8 grid grid-cols-1 sm:grid-cols-2 gap-8 border-t border-zinc-200 text-xs">
              <div className="pt-6 border-t border-zinc-400 text-center">
                <div className="font-semibold text-zinc-900">Responsável pelo Almoxarifado</div>
                <div className="text-[11px] text-zinc-500">Conferência de Saída e Retorno</div>
              </div>
              <div className="pt-6 border-t border-zinc-400 text-center">
                <div className="font-semibold text-zinc-900">Encarregado / Engenheiro da Obra</div>
                <div className="text-[11px] text-zinc-500">Ciência das Pendências e Avarias</div>
              </div>
              </footer>
              </article>
            </>
          )}
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 3: UNIDADES NUMERADAS (MAQUITAS POR TORRE E HISTÓRICO) */}
      {/* ============================================================ */}
      {tab === 'numerados' && (
        <div className="space-y-5">
          {numberedItems.length === 0 ? (
            <div className="rounded-xl border border-zinc-200 bg-white p-10 text-center">
              <Hash className="w-9 h-9 text-zinc-300 mx-auto" />
              <p className="mt-3 text-sm font-semibold text-zinc-900">
                Nenhuma ferramenta numerada cadastrada
              </p>
              <p className="mt-1 text-xs text-zinc-500 max-w-md mx-auto">
                Cadastre suas Maquitas, Marteletes ou Furadeiras com <strong>Controle por Numeração</strong> para atribuir cada número a uma torre (Torre 1 a 4) e rastrear exatamente onde quebrou.
              </p>
              <button
                type="button"
                onClick={() => {
                  setTab('catalogo');
                  setShowItemForm(true);
                }}
                className="mt-4 min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Cadastrar Maquitas Numeradas</span>
              </button>
            </div>
          ) : (
            numberedItems.map((item) => {
              const itemUnits = units.filter((u) => u.itemId === item.id);
              return (
                <div
                  key={item.id}
                  className="rounded-xl border border-zinc-200 bg-white overflow-hidden"
                >
                  <div className="px-5 py-3.5 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-zinc-900">{item.name}</h3>
                      <p className="text-xs text-zinc-500">
                        {itemUnits.length} unidade(s) numerada(s) ·{' '}
                        {itemUnits.filter((u) => u.status === 'disponivel').length} disponíveis ·{' '}
                        {itemUnits.filter((u) => u.status === 'em_uso').length} em uso ·{' '}
                        {itemUnits.filter((u) => u.status === 'manutencao').length} manutenção
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddUnitForm(showAddUnitForm === item.id ? null : item.id);
                        const nextNum = String(itemUnits.length + 1).padStart(2, '0');
                        const samplePrefix = itemUnits[0]?.unitCode.split('-')[0] || 'MAQ';
                        setNewUnitForm({
                          unitCode: `${samplePrefix}-${nextNum}`,
                          serialOrBrand: '',
                          defaultTower: isTowerTrackedItem(item)
                            ? `Torre ${((itemUnits.length) % 4) + 1}`
                            : '',
                        });
                      }}
                      className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar Nº</span>
                    </button>
                  </div>

                  {showAddUnitForm === item.id && (
                    <form
                      onSubmit={(e) => addNumberedUnit(e, item.id)}
                      className={`p-4 bg-amber-50/50 border-b border-zinc-200 grid grid-cols-1 ${
                        isTowerTrackedItem(item) ? 'sm:grid-cols-4' : 'sm:grid-cols-3'
                      } gap-3 items-end`}
                    >
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 mb-1">
                          Numeração / Código *
                        </label>
                        <input
                          type="text"
                          required
                          value={newUnitForm.unitCode}
                          onChange={(e) =>
                            setNewUnitForm({ ...newUnitForm, unitCode: e.target.value })
                          }
                          placeholder="Ex: MAQ-05"
                          className="w-full min-h-[38px] rounded-lg border border-zinc-300 bg-white px-3 text-xs font-mono"
                        />
                      </div>
                      {isTowerTrackedItem(item) && (
                        <div>
                          <label className="block text-xs font-medium text-zinc-700 mb-1">
                            Torre Padrão
                          </label>
                          <input
                            type="text"
                            value={newUnitForm.defaultTower}
                            onChange={(e) =>
                              setNewUnitForm({ ...newUnitForm, defaultTower: e.target.value })
                            }
                            placeholder="Torre 1"
                            className="w-full min-h-[38px] rounded-lg border border-zinc-300 bg-white px-3 text-xs"
                          />
                        </div>
                      )}
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 mb-1">
                          Marca / Nº Série
                        </label>
                        <input
                          type="text"
                          value={newUnitForm.serialOrBrand}
                          onChange={(e) =>
                            setNewUnitForm({ ...newUnitForm, serialOrBrand: e.target.value })
                          }
                          placeholder="Ex: Makita 4100NH3"
                          className="w-full min-h-[38px] rounded-lg border border-zinc-300 bg-white px-3 text-xs"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={saving}
                        className="min-h-[38px] rounded-lg bg-zinc-900 px-4 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer"
                      >
                        Salvar Unidade
                      </button>
                    </form>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-4">
                    {itemUnits.map((u) => {
                      const itemTracksTower = isTowerTrackedItem(item);
                      const unitHistory = checkouts.filter((c) => c.unitId === u.id);
                      const damageCount = unitHistory.filter(
                        (c) => c.status === 'devolvido_avaria'
                      ).length;
                      const isExpanded = expandedUnitId === u.id;
                      const lastWorker = u.lastWorkerId ? workerMap.get(u.lastWorkerId) : null;

                      return (
                        <div
                          key={u.id}
                          className={`rounded-xl border p-4 space-y-2.5 ${
                            u.status === 'manutencao' || u.condition === 'danificada'
                              ? 'border-red-200 bg-red-50/40'
                              : u.status === 'em_uso'
                                ? 'border-amber-200 bg-amber-50/40'
                                : 'border-zinc-200 bg-white'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="rounded bg-zinc-900 px-2 py-0.5 font-mono text-xs font-bold text-amber-400">
                                  {u.unitCode}
                                </span>
                                {itemTracksTower && (
                                  <span className="text-xs font-semibold text-zinc-700">
                                    {u.defaultTower || 'Sem torre fixa'}
                                  </span>
                                )}
                                {u.serialOrBrand && (
                                  <span className="text-[11px] text-zinc-500">
                                    · {u.serialOrBrand}
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 text-xs">
                                Status:{' '}
                                <strong
                                  className={
                                    u.status === 'disponivel'
                                      ? 'text-emerald-700'
                                      : u.status === 'em_uso'
                                        ? 'text-amber-700'
                                        : 'text-red-700'
                                  }
                                >
                                  {u.status === 'disponivel'
                                    ? 'Disponível no Almoxarifado'
                                    : u.status === 'em_uso'
                                      ? itemTracksTower
                                        ? `Em uso (${u.lastTower || 'Torre'}${
                                            lastWorker ? ` · ${lastWorker.fullName}` : ''
                                          })`
                                        : `Em uso${lastWorker ? ` (${lastWorker.fullName})` : ''}`
                                      : u.status === 'manutencao'
                                        ? 'Em Manutenção / Quebrada'
                                        : 'Baixada'}
                                </strong>
                              </div>
                            </div>

                            <div className="flex items-center gap-1">
                              {(u.status === 'manutencao' || u.status === 'em_uso') && (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() =>
                                    updateUnitQuick(u.id, {
                                      status: 'disponivel',
                                      condition: 'ok',
                                    })
                                  }
                                  title={
                                    u.status === 'manutencao'
                                      ? 'Liberar da manutenção'
                                      : 'Confirmar retorno ao almoxarifado'
                                  }
                                  className="min-h-[32px] inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>{u.status === 'manutencao' ? 'Liberar OK' : 'Voltou OK'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setEditingUnit(editingUnit?.id === u.id ? null : u)}
                                className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200/70 cursor-pointer"
                                title={itemTracksTower ? 'Editar torre / status' : 'Editar status'}
                              >
                                <Wrench className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {u.lastDamageNote && (
                            <div className="rounded-lg border border-red-200 bg-white px-3 py-2 text-xs text-red-800">
                              <strong>Última ocorrência:</strong> {u.lastDamageNote}
                            </div>
                          )}

                          {editingUnit?.id === u.id && (
                            <div className="rounded-lg border border-zinc-200 bg-white p-3 space-y-2">
                              <div className={`grid ${itemTracksTower ? 'grid-cols-2' : 'grid-cols-1'} gap-2`}>
                                {itemTracksTower && (
                                  <div>
                                    <label className="block text-[11px] text-zinc-500 mb-0.5">
                                      Torre Padrão
                                    </label>
                                    <input
                                      type="text"
                                      value={editingUnit.defaultTower || ''}
                                      onChange={(e) =>
                                        setEditingUnit({
                                          ...editingUnit,
                                          defaultTower: e.target.value,
                                        })
                                      }
                                      className="w-full min-h-[34px] rounded border border-zinc-300 px-2 text-xs"
                                    />
                                  </div>
                                )}
                                <div>
                                  <label className="block text-[11px] text-zinc-500 mb-0.5">
                                    Status
                                  </label>
                                  <select
                                    value={editingUnit.status}
                                    onChange={(e) =>
                                      setEditingUnit({
                                        ...editingUnit,
                                        status: e.target.value as WarehouseItemUnit['status'],
                                      })
                                    }
                                    className="w-full min-h-[34px] rounded border border-zinc-300 bg-white px-2 text-xs"
                                  >
                                    <option value="disponivel">Disponível</option>
                                    <option value="manutencao">Manutenção</option>
                                    <option value="baixada">Baixada</option>
                                  </select>
                                </div>
                              </div>
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingUnit(null)}
                                  className="px-2.5 py-1 text-xs text-zinc-600 cursor-pointer"
                                >
                                  Cancelar
                                </button>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() =>
                                    updateUnitQuick(u.id, {
                                      defaultTower: editingUnit.defaultTower || '',
                                      status: editingUnit.status,
                                      condition:
                                        editingUnit.status === 'disponivel'
                                          ? 'ok'
                                          : editingUnit.condition,
                                    })
                                  }
                                  className="rounded bg-zinc-900 px-3 py-1 text-xs font-semibold text-white cursor-pointer"
                                >
                                  Salvar
                                </button>
                              </div>
                            </div>
                          )}

                          <div className="flex items-center justify-between pt-1 border-t border-zinc-200/70 text-[11px] text-zinc-500">
                            <span>
                              {unitHistory.length} saída(s) · {damageCount} avaria(s)
                            </span>
                            <button
                              type="button"
                              onClick={() => setExpandedUnitId(isExpanded ? null : u.id)}
                              className="inline-flex items-center gap-1 font-semibold text-zinc-700 hover:text-amber-700 cursor-pointer"
                            >
                              <History className="w-3.5 h-3.5" />
                              <span>{isExpanded ? 'Ocultar histórico' : 'Ver histórico'}</span>
                            </button>
                          </div>

                          {isExpanded && (
                            <div className="pt-2 space-y-1.5 max-h-44 overflow-y-auto">
                              {unitHistory.length === 0 ? (
                                <p className="text-[11px] text-zinc-400">
                                  Sem movimentações registradas ainda.
                                </p>
                              ) : (
                                unitHistory.map((h) => {
                                  const w = workerMap.get(h.workerId);
                                  return (
                                    <div
                                      key={h.id}
                                      className="rounded border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px]"
                                    >
                                      <div className="flex items-center justify-between">
                                        <span className="font-semibold text-zinc-900">
                                          {formatDateBR(h.date)} · {h.tower}
                                        </span>
                                        <span
                                          className={
                                            h.status === 'devolvido_avaria' ||
                                            h.status === 'nao_devolvido'
                                              ? 'text-red-600 font-semibold'
                                              : h.status === 'devolvido_ok'
                                                ? 'text-emerald-700 font-semibold'
                                                : 'text-amber-700 font-semibold'
                                          }
                                        >
                                          {h.status === 'devolvido_ok'
                                            ? 'OK'
                                            : h.status === 'devolvido_avaria'
                                              ? 'QUEBROU / AVARIA'
                                              : h.status === 'nao_devolvido'
                                                ? 'NÃO VOLTOU'
                                                : 'EM USO'}
                                        </span>
                                      </div>
                                      <div className="text-zinc-600">
                                        {w?.fullName || 'Funcionário'}
                                        {h.damageNote ? ` — ${h.damageNote}` : ''}
                                      </div>
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 4: CATÁLOGO & CADASTRO EM LOTE */}
      {/* ============================================================ */}
      {tab === 'catalogo' && (
        <div className="space-y-5">
          {/* Contextual Catalog Actions (moved from top page header to keep other tabs clean) */}
          <div className="flex flex-wrap items-center justify-between gap-3 no-print">
            <div>
              <h2 className="text-sm font-semibold text-zinc-900">
                Catálogo de Ferramentas & EPIs ({items.length})
              </h2>
              <p className="text-xs text-zinc-500">
                Cadastre novos itens, edite quantidades/mínimos ou imprima o catálogo atualizado.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={items.length === 0}
                onClick={() => {
                  setInventoryCatFilter(catalogCatFilter);
                  setReportType('inventario');
                  setTab('relatorio');
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                <Printer className="w-4 h-4 text-amber-400" />
                <span>Imprimir Inventário Completo</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowBulkModal((prev) => !prev);
                  setShowItemForm(false);
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3.5 text-xs font-medium text-zinc-800 hover:bg-zinc-50 whitespace-nowrap cursor-pointer"
              >
                <ListPlus className="w-4 h-4 text-amber-600" />
                <span>Lista Padrão / Lote</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowItemForm((prev) => !prev);
                  setItemFormCatTouched(false);
                  setShowBulkModal(false);
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Incluir Novo Item</span>
              </button>
            </div>
          </div>

          {/* Bulk Catalog / Paste Panel */}
          {showBulkModal && (
            <div className="rounded-xl border border-zinc-300 bg-white p-6 space-y-4 no-print">
              <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
                <div>
                  <h2 className="text-base font-bold text-zinc-900">
                    Cadastrar Ferramentas e EPIs em Lote
                  </h2>
                  <p className="text-xs text-zinc-500">
                    Marque os itens que existem no seu almoxarifado, ajuste a quantidade ou cole sua lista pronta.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBulkModal(false)}
                  className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-100 w-fit">
                  <button
                    type="button"
                    onClick={() => setBulkMode('catalogo')}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                      bulkMode === 'catalogo' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
                    }`}
                  >
                    Lista Padrão de Almoxarifado ({selectedCatalogCount} marcados)
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkMode('texto')}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                      bulkMode === 'texto' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
                    }`}
                  >
                    Colar Minha Lista ({parseBulkTextLines.length})
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-zinc-600 whitespace-nowrap">
                    Torres padrão (apenas Maquitas e Níveis a Laser):
                  </label>
                  <input
                    type="text"
                    value={bulkTowersText}
                    onChange={(e) => setBulkTowersText(e.target.value)}
                    className="min-h-[36px] w-64 rounded-lg border border-zinc-300 px-2.5 text-xs"
                  />
                </div>
              </div>

              {bulkMode === 'catalogo' ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          ['all', 'Todos'],
                          ['ferramenta_eletrica', 'Elétricas (Numeradas)'],
                          ['ferramenta_manual', 'Manuais'],
                          ['medicao', 'Medição'],
                          ['epi', 'EPIs'],
                          ['acessorio', 'Acessórios'],
                        ] as Array<[WarehouseCategory | 'all', string]>
                      ).map(([cat, lbl]) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setBulkCatFilter(cat)}
                          className={`px-2.5 py-1 rounded text-xs font-medium border cursor-pointer ${
                            bulkCatFilter === cat
                              ? 'bg-zinc-900 text-white border-zinc-900'
                              : 'bg-zinc-50 text-zinc-600 border-zinc-200'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => selectAllVisibleCatalog(true)}
                        className="text-amber-700 font-semibold hover:underline cursor-pointer"
                      >
                        Marcar visíveis
                      </button>
                      <span className="text-zinc-300">|</span>
                      <button
                        type="button"
                        onClick={() => selectAllVisibleCatalog(false)}
                        className="text-zinc-500 hover:underline cursor-pointer"
                      >
                        Desmarcar
                      </button>
                    </div>
                  </div>

                  <div className="max-h-80 overflow-y-auto border border-zinc-200 rounded-lg divide-y divide-zinc-100">
                    {STANDARD_WAREHOUSE_CATALOG.filter(
                      (tpl) => bulkCatFilter === 'all' || tpl.category === bulkCatFilter
                    ).map((tpl) => {
                      const state = selectedCatalog[tpl.key];
                      return (
                        <div
                          key={tpl.key}
                          className={`px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 ${
                            state.checked ? 'bg-amber-50/50' : 'bg-white'
                          }`}
                        >
                          <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={state.checked}
                              onChange={(e) =>
                                setSelectedCatalog((prev) => ({
                                  ...prev,
                                  [tpl.key]: { ...prev[tpl.key], checked: e.target.checked },
                                }))
                              }
                              className="w-4 h-4 rounded border-zinc-300"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-zinc-900 truncate">
                                {tpl.name}
                              </div>
                              <div className="text-[11px] text-zinc-500">
                                {CATEGORY_LABELS[tpl.category]} ·{' '}
                                {tpl.requiresReturn ? 'Retorna fim do dia' : 'Entrega EPI'}
                              </div>
                            </div>
                          </label>

                          <div className="flex items-center gap-3 shrink-0">
                            <label className="flex items-center gap-1 text-[11px] text-zinc-600 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={state.numerado}
                                onChange={(e) =>
                                  setSelectedCatalog((prev) => ({
                                    ...prev,
                                    [tpl.key]: { ...prev[tpl.key], numerado: e.target.checked },
                                  }))
                                }
                                className="rounded border-zinc-300"
                              />
                              <span>Numerar</span>
                            </label>
                            <div className="flex items-center gap-1">
                              <span className="text-[11px] text-zinc-500">Qtd:</span>
                              <input
                                type="number"
                                min={1}
                                value={state.qty}
                                onChange={(e) =>
                                  setSelectedCatalog((prev) => ({
                                    ...prev,
                                    [tpl.key]: {
                                      ...prev[tpl.key],
                                      checked: true,
                                      qty: Math.max(1, parseInt(e.target.value, 10) || 1),
                                    },
                                  }))
                                }
                                className="w-16 min-h-[32px] rounded border border-zinc-300 px-2 text-xs font-mono text-center"
                              />
                              <span className="text-[11px] text-zinc-500 w-6">{tpl.unit}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-zinc-600">
                    Cole 1 item por linha no formato <code className="font-mono bg-zinc-100 px-1">Nome; Quantidade</code> (ou <code className="font-mono bg-zinc-100 px-1">Nome; Quantidade; numerado</code>). Ferramentas elétricas (Makita, Furadeira, Martelete) são detectadas automaticamente como numeradas.
                  </p>
                  <textarea
                    rows={6}
                    value={bulkText}
                    onChange={(e) => setBulkText(e.target.value)}
                    placeholder={`Serra Mármore Makita; 4; numerado\nMartelete Bosch; 4; numerado\nCapacete de Segurança; 30\nLuva Pigmentada; 50\nTrena 5m; 10`}
                    className="w-full rounded-lg border border-zinc-300 p-3 text-xs font-mono focus:border-amber-600 focus:outline-none"
                  />
                  {parseBulkTextLines.length > 0 && (
                    <div className="text-xs text-zinc-600">
                      Prévia detectada: <strong>{parseBulkTextLines.length}</strong> item(ns) (
                      {parseBulkTextLines.filter((r) => r.trackingMode === 'numerado').length}{' '}
                      numerados automaticamente para as torres).
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={() => setShowBulkModal(false)}
                  className="min-h-[40px] rounded-lg border border-zinc-300 px-4 text-xs font-medium text-zinc-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={
                    saving ||
                    (bulkMode === 'catalogo'
                      ? selectedCatalogCount === 0
                      : parseBulkTextLines.length === 0)
                  }
                  onClick={submitBulkCatalog}
                  className="min-h-[40px] rounded-lg bg-amber-600 px-5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40 cursor-pointer"
                >
                  {saving ? 'Cadastrando...' : 'Cadastrar Itens no Almoxarifado'}
                </button>
              </div>
            </div>
          )}

          {/* Single Item Registration Form */}
          {showItemForm && (
            <form
              onSubmit={saveSingleItem}
              className="rounded-xl border border-zinc-300 bg-white p-6 space-y-4 no-print"
            >
              <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
                <h2 className="text-base font-semibold text-zinc-900">
                  Cadastrar Nova Ferramenta ou EPI
                </h2>
                <button
                  type="button"
                  onClick={() => setShowItemForm(false)}
                  className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Nome da Ferramenta / EPI *
                  </label>
                  <input
                    type="text"
                    required
                    value={itemForm.name}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      if (!itemFormCatTouched && nextName.trim().length >= 3) {
                        const inferred = inferItemDefaultsFromName(nextName);
                        setItemForm((prev) => ({
                          ...prev,
                          name: nextName,
                          category: inferred.category,
                          trackingMode: inferred.trackingMode,
                          requiresReturn: inferred.requiresReturn,
                          unit: inferred.unit,
                          minQty: inferred.minQty,
                        }));
                      } else {
                        setItemForm({ ...itemForm, name: nextName });
                      }
                    }}
                    placeholder="Ex: Luva Pigmentada, Protetor Auricular, Serra Mármore (Makita)..."
                    className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
                  />
                  {existingItemMatchingNewName && (
                    <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                      <span>
                        <strong>{existingItemMatchingNewName.name}</strong> já está no catálogo (saldo:{' '}
                        <strong className="font-mono">
                          {existingItemMatchingNewName.availableQty} {existingItemMatchingNewName.unit}
                        </strong>
                        ).
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => addQtyToExistingFromNewForm(existingItemMatchingNewName)}
                          className="px-2.5 py-1 rounded-md bg-amber-600 text-white font-semibold hover:bg-amber-700 cursor-pointer"
                        >
                          Somar +{Math.max(1, parseInt(itemForm.totalQty, 10) || 1)} nele
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowItemForm(false);
                            setCatalogSearch(existingItemMatchingNewName.name);
                          }}
                          className="px-2.5 py-1 rounded-md border border-amber-300 bg-white text-amber-900 font-semibold hover:bg-amber-100 cursor-pointer"
                        >
                          Abrir item
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Categoria</label>
                  <select
                    value={itemForm.category}
                    onChange={(e) => {
                      const cat = e.target.value as WarehouseCategory;
                      setItemFormCatTouched(true);
                      setItemForm({
                        ...itemForm,
                        category: cat,
                        requiresReturn: cat !== 'epi',
                        trackingMode: cat === 'ferramenta_eletrica' ? 'numerado' : 'quantidade',
                      });
                    }}
                    className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm"
                  >
                    {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Tipo de Controle
                  </label>
                  <select
                    value={itemForm.trackingMode}
                    onChange={(e) =>
                      setItemForm({
                        ...itemForm,
                        trackingMode: e.target.value as 'quantidade' | 'numerado',
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm"
                  >
                    <option value="numerado">Numerado Individual (ex: MAQ-01, MAQ-02...)</option>
                    <option value="quantidade">Por Quantidade (lote)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Quantidade Inicial *
                  </label>
                  <input
                    type="number"
                    min={itemForm.trackingMode === 'numerado' ? 1 : 0}
                    required
                    value={itemForm.totalQty}
                    onChange={(e) => setItemForm({ ...itemForm, totalQty: e.target.value })}
                    className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Estoque Mínimo (para alerta de pedido)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={itemForm.minQty}
                    onChange={(e) => setItemForm({ ...itemForm, minQty: e.target.value })}
                    className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Unidade</label>
                  <input
                    type="text"
                    value={itemForm.unit}
                    onChange={(e) => setItemForm({ ...itemForm, unit: e.target.value })}
                    placeholder="un, par, cx, rolo..."
                    className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm"
                  />
                </div>

                {itemForm.trackingMode === 'numerado' && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-zinc-700 mb-1">
                        Prefixo da Numeração
                      </label>
                      <input
                        type="text"
                        value={itemForm.unitPrefix}
                        onChange={(e) =>
                          setItemForm({ ...itemForm, unitPrefix: e.target.value.toUpperCase() })
                        }
                        placeholder="Ex: MAQ (gera MAQ-01, MAQ-02...)"
                        className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono"
                      />
                    </div>
                    {isTowerTrackedItem(itemForm.name) && (
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-zinc-700 mb-1">
                          Torres Padrão (1 por unidade — Maquitas e Níveis a Laser)
                        </label>
                        <input
                          type="text"
                          value={itemForm.towersText}
                          onChange={(e) => setItemForm({ ...itemForm, towersText: e.target.value })}
                          placeholder="Torre A, Torre B, Torre G, Torre H"
                          className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm"
                        />
                      </div>
                    )}
                  </>
                )}

                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Observação (opcional)
                  </label>
                  <input
                    type="text"
                    value={itemForm.notes}
                    onChange={(e) => setItemForm({ ...itemForm, notes: e.target.value })}
                    placeholder="Ex: Especificação, marca, tamanho..."
                    className="w-full min-h-[40px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="flex items-center gap-2 text-xs text-zinc-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={itemForm.requiresReturn}
                      onChange={(e) =>
                        setItemForm({ ...itemForm, requiresReturn: e.target.checked })
                      }
                      className="rounded border-zinc-300"
                    />
                    <span>
                      Exige devolução no checklist de fim do dia (desmarque para EPIs descartáveis/entregues ao funcionário)
                    </span>
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowItemForm(false)}
                  className="min-h-[40px] rounded-lg border border-zinc-300 px-4 text-xs text-zinc-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[40px] rounded-lg bg-zinc-900 px-5 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer"
                >
                  {saving ? 'Salvando...' : 'Salvar Item'}
                </button>
              </div>
            </form>
          )}

          {/* Purchase / Restock Order Alert Strip */}
          {allRestockItems.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 space-y-2.5 no-print">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-red-900">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>Itens para Fazer Pedido / Reposição ({allRestockItems.length})</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReportType('pedidos');
                    setTab('relatorio');
                  }}
                  className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3 text-xs font-semibold text-white hover:bg-red-800 cursor-pointer"
                >
                  <ShoppingCart className="w-3.5 h-3.5" />
                  <span>Ver Relatório de Pedidos</span>
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {allRestockItems.map((i) => (
                    <div
                      key={i.id}
                      className="rounded-lg border border-red-200 bg-white px-3 py-2.5 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-zinc-900 truncate">{i.name}</div>
                        <div className="text-[11px] text-red-700 font-medium mt-0.5">
                          {getOrderNote(i)}
                        </div>
                      </div>
                      <div className="flex items-start gap-2 shrink-0">
                        <div className="text-right font-mono tabular-nums">
                          <div className="text-xs font-bold text-red-700">
                            {i.availableQty} {i.unit}
                          </div>
                          <div className="text-[10px] text-zinc-500">mín. {i.minQty}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeCatalogItemFromOrder(i)}
                          title="Tirar da lista de compra"
                          className="p-1 rounded text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {/* Catalog Search & Category Filter */}
          {items.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 no-print">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder="Buscar item no catálogo para editar ou incluir quantidade..."
                  className="w-full min-h-[38px] rounded-lg border border-zinc-200 bg-white pl-9 pr-3 text-xs focus:border-amber-600 focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={catalogCatFilter}
                  onChange={(e) =>
                    setCatalogCatFilter(e.target.value as WarehouseCategory | 'all')
                  }
                  className="min-h-[38px] rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 focus:border-amber-600 focus:outline-none cursor-pointer"
                >
                  <option value="all">Todas as categorias ({items.length})</option>
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* Unsaved Inline Edits Bar */}
          {dirtyInlineItems.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 no-print">
              <div className="text-xs font-semibold text-amber-950">
                {dirtyInlineItems.length} item(ns) com quantidade ou mínimo alterado(s) — pronto para salvar.
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setInlineCatalogDrafts({})}
                  className="min-h-[34px] px-3 rounded-lg border border-amber-300 bg-white text-xs font-medium text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  Descartar
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={saveAllInlineCatalogChanges}
                  className="min-h-[34px] px-4 rounded-lg bg-amber-600 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40 cursor-pointer"
                >
                  {saving ? 'Salvando...' : `Salvar Alterações (${dirtyInlineItems.length})`}
                </button>
              </div>
            </div>
          )}

          {/* Inventory Table (with Print Sheet Header & Footer) */}
          <div className="rounded-xl border border-zinc-200 bg-white overflow-hidden print-full">
            <header className="hidden print:flex items-end justify-between gap-4 border-b-2 border-zinc-900 pb-3 mb-4">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  AVA Control · Almoxarifado &amp; EPIs
                </div>
                <h1 className="text-lg font-bold text-zinc-900">
                  Catálogo de Estoque — Ferramentas &amp; EPIs
                </h1>
                <p className="text-xs text-zinc-700 mt-0.5">
                  Obra:{' '}
                  <strong>
                    {worksites.find((w) => w.id === activeSiteId)?.name || 'Todas as Obras'}
                  </strong>{' '}
                  · Filtro:{' '}
                  <strong>
                    {catalogCatFilter === 'all'
                      ? 'Todas as Categorias'
                      : CATEGORY_LABELS[catalogCatFilter]}
                  </strong>{' '}
                  · Total: <strong>{catalogFilteredItems.length} item(ns)</strong>
                </p>
              </div>
              <div className="text-right text-xs font-mono">
                <div>
                  Data: <strong>{formatDateBR(selectedDate)}</strong>
                </div>
                <div className="text-zinc-500">
                  Emitido:{' '}
                  {new Date().toLocaleString('pt-BR', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </div>
              </div>
            </header>
            {items.length === 0 ? (
              <div className="p-10 text-center">
                <Box className="w-8 h-8 text-zinc-300 mx-auto" />
                <p className="mt-3 text-sm font-semibold text-zinc-800">
                  Nenhuma ferramenta ou EPI cadastrado ainda
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  Clique em <strong>Incluir Novo Item</strong> ou <strong>Lista Padrão / Lote</strong> para cadastrar os itens do almoxarifado.
                </p>
              </div>
            ) : catalogFilteredItems.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="text-sm font-medium text-zinc-700">
                  Nenhum item encontrado para &ldquo;{catalogSearch.trim()}&rdquo; no catálogo.
                </p>
                {catalogSearch.trim().length >= 2 && (
                  <button
                    type="button"
                    onClick={() => {
                      const typed = catalogSearch.trim();
                      const inferred = inferItemDefaultsFromName(typed);
                      setItemForm((prev) => ({
                        ...prev,
                        name: typed,
                        category: inferred.category,
                        trackingMode: inferred.trackingMode,
                        requiresReturn: inferred.requiresReturn,
                        unit: inferred.unit,
                        minQty: inferred.minQty,
                        totalQty: '10',
                      }));
                      setItemFormCatTouched(false);
                      setShowItemForm(true);
                      setShowBulkModal(false);
                    }}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Cadastrar &ldquo;{catalogSearch.trim()}&rdquo; agora</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-zinc-100 bg-zinc-50/70 text-xs font-medium text-zinc-500">
                      <th className="px-4 py-3">Item</th>
                      <th className="px-4 py-3">Categoria</th>
                      <th className="px-4 py-3 text-center">Saldo no Almoxarifado</th>
                      <th className="px-4 py-3 text-center">Mínimo</th>
                      <th className="px-4 py-3 text-right no-print">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {catalogFilteredItems.map((item) => {
                      const itemUnits = unitsByItemId.get(item.id) ?? [];
                      const inPurchaseList = restockIdSet.has(item.id);
                      const lowStock = isAutoPurchaseItem(item);
                      const isEditing = editingCatalogItemId === item.id;
                      const isDirty = isInlineRowDirty(item);
                      const isRowSaving = savingInlineId === item.id;
                      const inFieldCount = Math.max(0, item.totalQty - item.availableQty);
                      return (
                        <React.Fragment key={item.id}>
                          <tr
                            className={
                              isDirty
                                ? 'bg-amber-50/50'
                                : isEditing
                                  ? 'bg-zinc-50'
                                  : 'hover:bg-zinc-50/60'
                            }
                          >
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-zinc-900">{item.name}</span>
                                {item.trackingMode === 'numerado' && (
                                  <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                    Numerado
                                  </span>
                                )}
                              </div>
                              {item.notes && (
                                <div
                                  className={`text-[11px] mt-0.5 ${
                                    inPurchaseList
                                      ? 'font-semibold text-red-700'
                                      : 'text-zinc-500'
                                  }`}
                                >
                                  {item.notes}
                                </div>
                              )}
                              {itemUnits.length > 0 && (
                                <div className="text-[11px] font-mono text-zinc-500 mt-0.5">
                                  {itemUnits.map((u) => u.unitCode).join(', ')}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-xs text-zinc-600 whitespace-nowrap">
                              {CATEGORY_LABELS[isEffectiveEpi(item) ? 'epi' : item.category]}
                            </td>
                            <td className="px-3 py-2.5 text-center whitespace-nowrap">
                              <div className="inline-flex items-center gap-1 no-print">
                                <button
                                  type="button"
                                  onClick={() => stepInlineQty(item, -1)}
                                  className="w-7 h-8 rounded-md border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 flex items-center justify-center cursor-pointer"
                                  title="Diminuir 1"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <input
                                  type="number"
                                  min={0}
                                  value={getInlineDraftQty(item)}
                                  onChange={(e) => updateInlineDraft(item, { qty: e.target.value })}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      saveInlineCatalogRow(item);
                                    }
                                  }}
                                  aria-label={`Saldo de ${item.name}`}
                                  className={`w-20 h-8 rounded-md border px-2 text-center font-mono text-xs font-bold focus:border-amber-600 focus:outline-none ${
                                    isDirty
                                      ? 'border-amber-500 bg-white text-zinc-900'
                                      : lowStock
                                        ? 'border-red-200 bg-red-50/40 text-red-700'
                                        : 'border-zinc-200 bg-white text-zinc-900'
                                  }`}
                                />
                                <button
                                  type="button"
                                  onClick={() => stepInlineQty(item, 1)}
                                  className="w-7 h-8 rounded-md border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 flex items-center justify-center cursor-pointer"
                                  title="Somar 1"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <div className="hidden print:block font-mono text-xs font-bold text-zinc-900">
                                {item.availableQty} {item.unit}
                                {inFieldCount > 0 ? ` (${inFieldCount} em campo)` : ''}
                              </div>
                              <div className="mt-0.5 text-[10px] font-mono text-zinc-500 no-print">
                                {item.unit}
                                {inFieldCount > 0
                                  ? ` · ${inFieldCount} em uso (total ${item.totalQty})`
                                  : ''}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-center whitespace-nowrap">
                              <input
                                type="number"
                                min={0}
                                value={getInlineDraftMin(item)}
                                onChange={(e) =>
                                  updateInlineDraft(item, { minQty: e.target.value })
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    saveInlineCatalogRow(item);
                                  }
                                }}
                                aria-label={`Estoque mínimo de ${item.name}`}
                                className={`w-20 h-8 rounded-md border px-2 text-center font-mono text-xs font-semibold focus:border-amber-600 focus:outline-none no-print ${
                                  inlineCatalogDrafts[item.id]?.minQty !== undefined
                                    ? 'border-amber-500 bg-white text-zinc-900'
                                    : 'border-zinc-200 bg-white text-zinc-700'
                                }`}
                              />
                              <span className="hidden print:inline font-mono text-xs text-zinc-700">
                                {item.minQty} {item.unit}
                              </span>
                              <div className="mt-0.5 text-[10px] text-zinc-400 no-print">mín.</div>
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap no-print">
                              <div className="inline-flex items-center gap-1">
                                {isDirty && (
                                  <button
                                    type="button"
                                    disabled={isRowSaving || saving}
                                    onClick={() => saveInlineCatalogRow(item)}
                                    className="min-h-[32px] px-2.5 rounded-lg bg-amber-600 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    <span>{isRowSaving ? '...' : 'Salvar'}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openCatalogItemEditor(item)}
                                  className={`p-2 rounded-lg transition-colors cursor-pointer ${
                                    isEditing
                                      ? 'bg-zinc-900 text-white'
                                      : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900'
                                  }`}
                                  title="Movimentar entrada/saída ou editar nome/detalhes"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleItemInPurchaseList(item)}
                                  className={`p-2 rounded-lg transition-colors cursor-pointer ${
                                    inPurchaseList
                                      ? 'text-red-600 bg-red-50 hover:bg-red-100'
                                      : 'text-zinc-400 hover:bg-amber-50 hover:text-amber-700'
                                  }`}
                                  title={
                                    inPurchaseList
                                      ? 'No relatório de pedidos (clique para tirar)'
                                      : 'Adicionar ao relatório de pedidos'
                                  }
                                >
                                  <ShoppingCart className="w-4 h-4" />
                                </button>
                                {confirmDeleteItemId === item.id ? (
                                  <span className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => deleteItem(item.id)}
                                      className="px-2 py-1 rounded-md bg-red-600 text-[11px] font-semibold text-white hover:bg-red-700 cursor-pointer"
                                    >
                                      Excluir
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteItemId(null)}
                                      className="px-1.5 py-1 rounded-md border border-zinc-200 bg-white text-[11px] text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                                    >
                                      Não
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteItemId(item.id)}
                                    className="p-2 rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                                    title="Excluir item do catálogo"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>

                          {isEditing && (
                            <tr className="bg-zinc-50/90 no-print">
                              <td colSpan={5} className="px-4 py-4">
                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                                  {/* Left panel: Unified Quantity / Units Adjustment */}
                                  <div className="rounded-lg border border-zinc-200 bg-white p-4 space-y-3">
                                    <div className="flex items-center justify-between gap-2">
                                      <h4 className="text-xs font-bold text-zinc-900 uppercase tracking-wide">
                                        Somar Entrada ou Ajustar Estoque
                                      </h4>
                                      <span className="text-xs font-mono text-zinc-500">
                                        Atual: <strong>{item.availableQty}</strong> / {item.totalQty}{' '}
                                        {item.unit}
                                      </span>
                                    </div>

                                    <div className="space-y-3">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-zinc-100">
                                          {(
                                            [
                                              { id: 'entrada', label: '+ Somar Entrada' },
                                              { id: 'acerto', label: 'Definir Saldo' },
                                              { id: 'saida', label: '- Baixar Saída' },
                                            ] as const
                                          ).map((m) => (
                                            <button
                                              key={m.id}
                                              type="button"
                                              onClick={() => {
                                                setCatalogStockMode(m.id);
                                                setCatalogStockQty(
                                                  m.id === 'acerto'
                                                    ? String(item.availableQty)
                                                    : item.trackingMode === 'numerado'
                                                      ? '1'
                                                      : '10'
                                                );
                                              }}
                                              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                                                catalogStockMode === m.id
                                                  ? 'bg-white text-zinc-900 shadow-2xs'
                                                  : 'text-zinc-600 hover:text-zinc-900'
                                              }`}
                                            >
                                              {m.label}
                                            </button>
                                          ))}
                                        </div>

                                        {item.trackingMode === 'numerado' && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setExpandedUnitId(item.id);
                                              setTab('numerados');
                                            }}
                                            className="text-xs font-medium text-amber-700 hover:text-amber-800 cursor-pointer"
                                          >
                                            Ver códigos numerados
                                          </button>
                                        )}
                                      </div>

                                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                                        <div className="sm:col-span-4">
                                          <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                                            {catalogStockMode === 'entrada'
                                              ? `Qtd a somar (${item.unit})`
                                              : catalogStockMode === 'saida'
                                                ? `Qtd a baixar (${item.unit})`
                                                : `Novo saldo (${item.unit})`}
                                          </label>
                                          <input
                                            type="number"
                                            min={catalogStockMode === 'acerto' ? 0 : 1}
                                            value={catalogStockQty}
                                            onChange={(e) => setCatalogStockQty(e.target.value)}
                                            className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-2.5 text-sm font-mono font-bold text-center"
                                          />
                                        </div>
                                        <div className="sm:col-span-5">
                                          <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                                            Motivo (opcional)
                                          </label>
                                          <input
                                            type="text"
                                            value={catalogStockReason}
                                            onChange={(e) => setCatalogStockReason(e.target.value)}
                                            placeholder="Ex: Chegou material, conferência..."
                                            className="w-full min-h-[38px] rounded-lg border border-zinc-200 px-2.5 text-xs focus:border-amber-600 focus:outline-none"
                                          />
                                        </div>
                                        <div className="sm:col-span-3">
                                          <button
                                            type="button"
                                            disabled={saving}
                                            onClick={() => saveCatalogStockAdjust(item)}
                                            className="w-full min-h-[38px] rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40 cursor-pointer"
                                          >
                                            {saving ? 'Salvando...' : 'Aplicar'}
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  </div>

                                  {/* Right panel: Item Details */}
                                  <div className="rounded-lg border border-zinc-200 bg-white p-4 space-y-3">
                                    <h4 className="text-xs font-bold text-zinc-900 uppercase tracking-wide">
                                      Editar Dados do Item
                                    </h4>
                                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                                      <div className="sm:col-span-7">
                                        <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                                          Nome
                                        </label>
                                        <input
                                          type="text"
                                          value={catalogEditForm.name}
                                          onChange={(e) =>
                                            setCatalogEditForm({
                                              ...catalogEditForm,
                                              name: e.target.value,
                                            })
                                          }
                                          className="w-full min-h-[36px] rounded-lg border border-zinc-200 px-2.5 text-xs focus:border-amber-600 focus:outline-none"
                                        />
                                      </div>
                                      <div className="sm:col-span-5">
                                        <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                                          Categoria
                                        </label>
                                        <select
                                          value={catalogEditForm.category}
                                          onChange={(e) =>
                                            setCatalogEditForm({
                                              ...catalogEditForm,
                                              category: e.target.value as WarehouseCategory,
                                            })
                                          }
                                          className="w-full min-h-[36px] rounded-lg border border-zinc-200 bg-white px-2.5 text-xs"
                                        >
                                          {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                                            <option key={k} value={k}>
                                              {v}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                      <div className="sm:col-span-3">
                                        <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                                          Mínimo
                                        </label>
                                        <input
                                          type="number"
                                          min={0}
                                          value={catalogEditForm.minQty}
                                          onChange={(e) =>
                                            setCatalogEditForm({
                                              ...catalogEditForm,
                                              minQty: e.target.value,
                                            })
                                          }
                                          className="w-full min-h-[36px] rounded-lg border border-zinc-200 px-2 text-xs font-mono text-center"
                                        />
                                      </div>
                                      <div className="sm:col-span-3">
                                        <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                                          Unidade
                                        </label>
                                        <input
                                          type="text"
                                          value={catalogEditForm.unit}
                                          onChange={(e) =>
                                            setCatalogEditForm({
                                              ...catalogEditForm,
                                              unit: e.target.value,
                                            })
                                          }
                                          className="w-full min-h-[36px] rounded-lg border border-zinc-200 px-2 text-xs text-center"
                                        />
                                      </div>
                                      <div className="sm:col-span-6">
                                        <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                                          Observação
                                        </label>
                                        <input
                                          type="text"
                                          value={catalogEditForm.notes}
                                          onChange={(e) =>
                                            setCatalogEditForm({
                                              ...catalogEditForm,
                                              notes: e.target.value,
                                            })
                                          }
                                          className="w-full min-h-[36px] rounded-lg border border-zinc-200 px-2.5 text-xs focus:border-amber-600 focus:outline-none"
                                        />
                                      </div>
                                    </div>
                                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                      <label className="flex items-center gap-1.5 text-xs text-zinc-600 cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={catalogEditForm.requiresReturn}
                                          onChange={(e) =>
                                            setCatalogEditForm({
                                              ...catalogEditForm,
                                              requiresReturn: e.target.checked,
                                            })
                                          }
                                          className="rounded border-zinc-300"
                                        />
                                        <span>Exige devolução no fim do dia</span>
                                      </label>
                                      <button
                                        type="button"
                                        disabled={saving}
                                        onClick={() => saveCatalogItemDetails(item)}
                                        className="min-h-[34px] px-3.5 rounded-lg bg-zinc-900 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
                                      >
                                        {saving ? 'Salvando...' : 'Salvar Dados'}
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Print-only Signature Footer */}
            {catalogFilteredItems.length > 0 && (
              <footer className="hidden print:grid grid-cols-2 gap-10 pt-10 mt-6 border-t border-zinc-300 text-xs text-zinc-600">
                <div className="text-center">
                  <div className="border-t border-zinc-500 pt-1.5 font-medium text-zinc-800">
                    Almoxarife / Apontador
                  </div>
                </div>
                <div className="text-center">
                  <div className="border-t border-zinc-500 pt-1.5 font-medium text-zinc-800">
                    Mestre / Responsável da Obra
                  </div>
                </div>
              </footer>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
