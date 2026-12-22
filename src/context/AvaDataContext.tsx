import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { ApiError, apiFetch, todayISO } from '../lib/api';
import {
  enqueueOfflineMutation,
  getOfflineQueue,
  loadSnapshot,
  removeOfflineMutation,
  saveSnapshot,
} from '../lib/offlineDb';
import type { BootstrapData, OfflineActionType, OfflineMutation } from '../types/ava';
import { isEpiItemName, isGloveItemName, USER_INVENTORY_LIST } from '../data/warehouseCatalog';
import {
  OFFICIAL_TEAM_ROSTER,
  TEAM_ROSTER_VERSION,
} from '../data/teamRoster';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  text: string;
}

interface AvaDataContextValue {
  data: BootstrapData | null;
  loading: boolean;
  accessDeniedMessage: string | null;
  loadError: string | null;
  selectedWorksiteId: number | null;
  setSelectedWorksiteId: (id: number | null) => void;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  isOnline: boolean;
  offlineQueue: OfflineMutation[];
  syncing: boolean;
  refresh: () => Promise<void>;
  syncOfflineQueue: () => Promise<void>;
  submitOperational: (
    action: OfflineActionType,
    endpoint: string,
    payload: Record<string, unknown>,
    label: string
  ) => Promise<{ queuedOffline: boolean; result?: unknown }>;
  notify: (type: ToastMessage['type'], text: string) => void;
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
}

const AvaDataContext = createContext<AvaDataContextValue | null>(null);

export const AvaDataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const isOnline = useOnlineStatus();
  const [data, setData] = useState<BootstrapData | null>(null);
  const [loading, setLoading] = useState(false);
  const [accessDeniedMessage, setAccessDeniedMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedWorksiteId, setSelectedWorksiteId] = useState<number | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(todayISO());
  const [offlineQueue, setOfflineQueue] = useState<OfflineMutation[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const syncingRef = useRef(false);
  const fridayCatalogSyncRef = useRef(false);
  const teamRosterSyncRef = useRef(false);
  const laserSyncRef = useRef(false);
  const glovesMinSyncRef = useRef(false);
  const recountSyncRef = useRef(false);

  const notify = useCallback((type: ToastMessage['type'], text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const loadQueueState = useCallback(async () => {
    const q = await getOfflineQueue();
    setOfflineQueue(q);
    return q;
  }, []);

  const refresh = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setLoadError(null);
    setAccessDeniedMessage(null);

    try {
      const fresh = await apiFetch<BootstrapData>('/api/bootstrap');
      setData(fresh);
      await saveSnapshot(user.uid, fresh);
      setSelectedWorksiteId((prev) => {
        if (prev && fresh.worksites.some((w) => w.id === prev)) return prev;
        const active = fresh.worksites.find((w) => w.status === 'em_andamento') || fresh.worksites[0];
        return active ? active.id : null;
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setAccessDeniedMessage(err.message);
        setData(null);
      } else {
        const cached = await loadSnapshot(user.uid);
        if (cached) {
          setData(cached);
          setSelectedWorksiteId((prev) => prev ?? cached.worksites[0]?.id ?? null);
          notify('warning', 'Sem conexão com o servidor. Operando com dados locais em cache.');
        } else {
          setLoadError(err instanceof Error ? err.message : 'Erro ao conectar ao servidor.');
        }
      }
    } finally {
      setLoading(false);
    }
  }, [user, notify]);

  const syncOfflineQueue = useCallback(async () => {
    if (!user || !navigator.onLine || syncingRef.current) return;
    const queue = await getOfflineQueue();
    if (queue.length === 0) return;

    syncingRef.current = true;
    setSyncing(true);
    try {
      const response = await apiFetch<{
        results: Array<{ id: string; ok: boolean; error?: string }>;
      }>('/api/sync/batch', {
        method: 'POST',
        body: JSON.stringify({
          items: queue.map((item) => ({
            id: item.id,
            action: item.action,
            payload: item.payload,
          })),
        }),
      });

      let synced = 0;
      let failed = 0;
      for (const r of response.results) {
        if (r.ok) {
          await removeOfflineMutation(r.id);
          synced++;
        } else {
          failed++;
        }
      }

      await loadQueueState();
      if (synced > 0) {
        notify('success', `${synced} registro(s) offline sincronizado(s) com o PostgreSQL.`);
        await refresh();
      }
      if (failed > 0) {
        notify('warning', `${failed} registro(s) pendente(s) exigem revisão antes da sincronização.`);
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Falha na sincronização offline.');
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [user, loadQueueState, notify, refresh]);

  const submitOperational = useCallback(
    async (
      action: OfflineActionType,
      endpoint: string,
      payload: Record<string, unknown>,
      label: string
    ) => {
      const mutationId = `mut-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const bodyWithId = { ...payload, clientMutationId: mutationId };

      if (navigator.onLine) {
        try {
          const result = await apiFetch(endpoint, {
            method: 'POST',
            body: JSON.stringify(bodyWithId),
          });
          await refresh();
          return { queuedOffline: false, result };
        } catch (err) {
          // Only queue offline on network error (TypeError / Failed to fetch), never on validation 400/409 errors
          if (err instanceof ApiError) {
            throw err;
          }
        }
      }

      // Queue for offline sync
      const mutation: OfflineMutation = {
        id: mutationId,
        action,
        label,
        payload: bodyWithId,
        createdAt: new Date().toISOString(),
      };
      await enqueueOfflineMutation(mutation);
      await loadQueueState();
      notify('info', `Salvo offline na fila de sincronização: ${label}`);
      return { queuedOffline: true };
    },
    [refresh, loadQueueState, notify]
  );

  // Initial load on login
  useEffect(() => {
    if (user) {
      loadQueueState();
      refresh();
    } else {
      setData(null);
      setSelectedWorksiteId(null);
      setAccessDeniedMessage(null);
    }
  }, [user, refresh, loadQueueState]);

  // Automatic sync when connection returns
  useEffect(() => {
    if (isOnline && user && offlineQueue.length > 0) {
      syncOfflineQueue();
    }
  }, [isOnline, user, offlineQueue.length, syncOfflineQueue]);

  // One-time automatic registration of Friday's warehouse sheets reconciled with today's counts
  useEffect(() => {
    if (!user || !isOnline || !data || fridayCatalogSyncRef.current) return;
    const targetSiteId = selectedWorksiteId ?? data.worksites[0]?.id ?? null;
    if (!targetSiteId) return;

    const storageKey = `ava_friday_catalog_synced_v1_${user.uid}_${targetSiteId}`;
    try {
      if (localStorage.getItem(storageKey) === '1') return;
    } catch {
      // ignore storage errors
    }

    const existingNames = new Set(
      (data.warehouseItems ?? [])
        .filter((i) => i.worksiteId === targetSiteId)
        .map((i) => i.name.trim().toLowerCase())
    );
    const missingItems = USER_INVENTORY_LIST.filter(
      (tpl) => !existingNames.has(tpl.name.trim().toLowerCase())
    );

    if (missingItems.length === 0) {
      try {
        localStorage.setItem(storageKey, '1');
      } catch {
        // ignore
      }
      return;
    }

    fridayCatalogSyncRef.current = true;
    (async () => {
      try {
        const res = await apiFetch<{ createdCount: number }>('/api/warehouse/items/bulk', {
          method: 'POST',
          body: JSON.stringify({
            worksiteId: targetSiteId,
            defaultTowers: ['Torre 1', 'Torre 2', 'Torre 3', 'Torre 4'],
            items: missingItems.map((tpl) => ({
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
        try {
          localStorage.setItem(storageKey, '1');
        } catch {
          // ignore
        }
        if (res.createdCount > 0) {
          notify(
            'success',
            `${res.createdCount} produto(s) da lista de sexta-feira cadastrado(s) no almoxarifado.`
          );
          await refresh();
        }
      } catch {
        // Leave unsynced so user can still trigger via one-click banner in Almoxarifado
      } finally {
        fridayCatalogSyncRef.current = false;
      }
    })();
  }, [user, isOnline, data, selectedWorksiteId, refresh, notify]);

  // One-time automatic adjustment: Nível a Laser Grande & Pequeno are 2 units per worksite (minQty 0)
  useEffect(() => {
    if (!user || !isOnline || !data || laserSyncRef.current) return;
    const targetSiteId = selectedWorksiteId ?? data.worksites[0]?.id ?? null;
    if (!targetSiteId) return;

    const storageKey = `ava_laser_qty_fix_v1_${user.uid}_${targetSiteId}`;
    try {
      if (localStorage.getItem(storageKey) === '1') return;
    } catch {
      // ignore storage errors
    }

    const siteItems = (data.warehouseItems ?? []).filter((i) => i.worksiteId === targetSiteId);
    const siteUnits = (data.warehouseItemUnits ?? []).filter((u) => u.worksiteId === targetSiteId);

    const laserItems = siteItems.filter((i) =>
      /n[ií]vel\s*(a\s*)?laser\s*(grande|pequeno)/i.test(i.name)
    );
    if (laserItems.length === 0) return;

    const needsUpdate = laserItems.some((item) => {
      const unitsCount = siteUnits.filter((u) => u.itemId === item.id).length;
      return item.minQty > 0 || (item.trackingMode === 'numerado' ? unitsCount < 2 : item.totalQty < 2);
    });

    if (!needsUpdate) {
      try {
        localStorage.setItem(storageKey, '1');
      } catch {
        // ignore
      }
      return;
    }

    laserSyncRef.current = true;
    (async () => {
      try {
        let changed = false;
        for (const item of laserItems) {
          const isGrande = /grande/i.test(item.name);
          const prefix = isGrande ? 'NVG' : 'NVP';
          const desiredNotes = 'Controle por Torre · 2 unidades por obra';

          if (item.minQty > 0 || (item.trackingMode === 'quantidade' && item.totalQty < 2)) {
            await apiFetch(`/api/warehouse/items/${item.id}`, {
              method: 'PATCH',
              body: JSON.stringify({
                minQty: 0,
                ...(item.trackingMode === 'quantidade' && item.totalQty < 2 ? { totalQty: 2 } : {}),
                notes: desiredNotes,
              }),
            });
            changed = true;
          }

          if (item.trackingMode === 'numerado') {
            const existingUnits = siteUnits.filter((u) => u.itemId === item.id);
            const existingCodes = new Set(existingUnits.map((u) => u.unitCode.toUpperCase()));
            for (let n = 1; n <= 2 && existingCodes.size < 2; n++) {
              const code = `${prefix}-${String(n).padStart(2, '0')}`;
              if (!existingCodes.has(code)) {
                await apiFetch('/api/warehouse/units', {
                  method: 'POST',
                  body: JSON.stringify({
                    itemId: item.id,
                    unitCode: code,
                    defaultTower: n === 1 ? 'Torre A' : 'Torre G',
                    condition: 'ok',
                    status: 'disponivel',
                  }),
                });
                existingCodes.add(code);
                changed = true;
              }
            }
          }
        }
        try {
          localStorage.setItem(storageKey, '1');
        } catch {
          // ignore
        }
        if (changed) {
          await refresh();
        }
      } catch {
        // ignore transient errors; will retry on next load
      } finally {
        laserSyncRef.current = false;
      }
    })();
  }, [user, isOnline, data, selectedWorksiteId, refresh]);

  // One-time automatic reconciliation: ensure all gloves & ear protection are classified as EPIs
  // (category = 'epi'), gloves default to minQty 250/week, and any missing core glove/auricular models are restored.
  useEffect(() => {
    if (!user || !isOnline || !data || glovesMinSyncRef.current) return;
    const targetSiteId = selectedWorksiteId ?? data.worksites[0]?.id ?? null;
    if (!targetSiteId) return;

    const storageKey = `ava_epi_gloves_restore_v2_${user.uid}_${targetSiteId}`;
    try {
      if (localStorage.getItem(storageKey) === '1') return;
    } catch {
      // ignore storage errors
    }

    const siteItems = (data.warehouseItems ?? []).filter((i) => i.worksiteId === targetSiteId);
    const norm = (s: string) =>
      s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();

    // 1. Existing EPI items that were saved under the wrong category or gloves with minQty < 250
    const itemsToPatch = siteItems.filter((item) => {
      const isEpi = isEpiItemName(item.name);
      const isGlove = isGloveItemName(item.name);
      if (isEpi && item.category !== 'epi') return true;
      if (isGlove && item.minQty < 250) return true;
      return false;
    });

    // 2. Core glove & ear-protection templates to restore if completely absent from this worksite
    const essentialEpiMatchers: Array<{ key: string; match: RegExp }> = [
      { key: 'user_luva_carp', match: /\bluvas?\b.*(carpint|infinity|pigment|tatil)/i },
      { key: 'user_luva_couro', match: /\bluvas?\b.*(couro|raspa|vaqueta|armador)/i },
      { key: 'user_luva_pvc', match: /\bluvas?\b.*\bpvc\b/i },
      { key: 'user_luva_latex', match: /\bluvas?\b.*\blatex\b/i },
      { key: 'user_protetor_auricular', match: /protetor\s*auricular|auricular.*plug/i },
      { key: 'user_abafador', match: /\babafador\b/i },
    ];

    const missingTemplates = essentialEpiMatchers
      .filter(({ match }) => !siteItems.some((it) => match.test(norm(it.name))))
      .map(({ key }) => USER_INVENTORY_LIST.find((tpl) => tpl.key === key))
      .filter((tpl): tpl is NonNullable<typeof tpl> => Boolean(tpl));

    if (itemsToPatch.length === 0 && missingTemplates.length === 0) {
      try {
        localStorage.setItem(storageKey, '1');
      } catch {
        // ignore
      }
      return;
    }

    glovesMinSyncRef.current = true;
    (async () => {
      try {
        for (const item of itemsToPatch) {
          const isGlove = isGloveItemName(item.name);
          const isReturnableEpi = /\b(cinto|abafador|concha)\b/i.test(norm(item.name));
          const patchPayload: Record<string, unknown> = {
            category: 'epi',
          };
          if (!isReturnableEpi) {
            patchPayload.requiresReturn = false;
          }
          if (isGlove && item.minQty < 250) {
            patchPayload.minQty = 250;
          }
          await apiFetch(`/api/warehouse/items/${item.id}`, {
            method: 'PATCH',
            body: JSON.stringify(patchPayload),
          });
        }

        if (missingTemplates.length > 0) {
          await apiFetch('/api/warehouse/items/bulk', {
            method: 'POST',
            body: JSON.stringify({
              worksiteId: targetSiteId,
              defaultTowers: ['Torre A', 'Torre B', 'Torre G', 'Torre H'],
              items: missingTemplates.map((tpl) => ({
                name: tpl.name,
                category: 'epi',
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
        }

        try {
          localStorage.setItem(storageKey, '1');
        } catch {
          // ignore
        }
        await refresh();
      } catch {
        // ignore transient error; will retry next load
      } finally {
        glovesMinSyncRef.current = false;
      }
    })();
  }, [user, isOnline, data, selectedWorksiteId, refresh]);

  // Atomic server-side reconciliation for the complete 41-item 10/12/26 recount
  // (also heals any EPI categories/quantities affected by the old partial-PATCH default bug)
  useEffect(() => {
    if (!user || !isOnline || !data || recountSyncRef.current) return;
    const targetSiteId = selectedWorksiteId ?? data.worksites[0]?.id ?? null;
    if (!targetSiteId) return;

    const storageKey = `ava_full_recount_2026_12_11_v5_${user.uid}_${targetSiteId}`;
    try {
      if (localStorage.getItem(storageKey) === '1') return;
    } catch {
      // ignore storage errors
    }

    const siteItems = (data.warehouseItems ?? []).filter((i) => i.worksiteId === targetSiteId);
    if (siteItems.length === 0) return;

    const alreadyInAudit = (data.auditLogs ?? []).some(
      (l) => l.action === 'FULL_RECOUNT_2026_12_11_V5' && l.entityId === targetSiteId
    );
    if (alreadyInAudit) {
      try {
        localStorage.setItem(storageKey, '1');
      } catch {
        // ignore
      }
      return;
    }

    recountSyncRef.current = true;
    (async () => {
      try {
        const res = await apiFetch<{
          skipped: boolean;
          updatedCount: number;
          createdCount: number;
          healedCount: number;
        }>('/api/warehouse/reconcile-recount', {
          method: 'POST',
          body: JSON.stringify({ worksiteId: targetSiteId }),
        });

        try {
          localStorage.setItem(storageKey, '1');
        } catch {
          // ignore
        }

        if (!res.skipped && res.updatedCount + res.createdCount + res.healedCount > 0) {
          notify(
            'success',
            `Catálogo revisado e atualizado (10/12/26): ${res.updatedCount} atualizado(s) e ${res.createdCount} incluído(s).`
          );
          await refresh();
        }
      } catch {
        // retry cleanly on next load
      } finally {
        recountSyncRef.current = false;
      }
    })();
  }, [user, isOnline, data, selectedWorksiteId, refresh, notify]);

  // One-time automatic registration of official teams only (workers are synced server-side from ASO Cadastro)
  useEffect(() => {
    if (!user || !isOnline || !data || teamRosterSyncRef.current) return;
    const targetSiteId = selectedWorksiteId ?? data.worksites[0]?.id ?? null;
    if (!targetSiteId) return;

    const storageKey = `ava_team_structure_synced_${TEAM_ROSTER_VERSION}_${user.uid}_${targetSiteId}`;
    try {
      if (localStorage.getItem(storageKey) === '1') return;
    } catch {
      // ignore storage errors
    }

    const existingTeamsByName = new Map(
      (data.teams ?? [])
        .filter((t) => t.worksiteId === targetSiteId)
        .map((t) => [t.name.trim().toLowerCase(), t])
    );

    const missingTeams = OFFICIAL_TEAM_ROSTER.filter(
      (team) => !existingTeamsByName.has(team.name.trim().toLowerCase())
    );

    if (missingTeams.length === 0) {
      try {
        localStorage.setItem(storageKey, '1');
      } catch {
        // ignore
      }
      return;
    }

    teamRosterSyncRef.current = true;
    (async () => {
      try {
        let teamsCreated = 0;

        for (const teamDef of missingTeams) {
          await apiFetch<{ id: number }>('/api/teams', {
            method: 'POST',
            body: JSON.stringify({
              worksiteId: targetSiteId,
              name: teamDef.name,
              leaderName: teamDef.leaderName,
              specialty: teamDef.specialty,
              active: true,
            }),
          });
          teamsCreated++;
        }

        try {
          localStorage.setItem(storageKey, '1');
        } catch {
          // ignore
        }

        if (teamsCreated > 0) {
          notify('success', `${teamsCreated} equipe(s) cadastrada(s) na obra.`);
          await refresh();
        }
      } catch {
        // Retry on next load if network failed
      } finally {
        teamRosterSyncRef.current = false;
      }
    })();
  }, [user, isOnline, data, selectedWorksiteId, refresh, notify]);

  return (
    <AvaDataContext.Provider
      value={{
        data,
        loading,
        accessDeniedMessage,
        loadError,
        selectedWorksiteId,
        setSelectedWorksiteId,
        selectedDate,
        setSelectedDate,
        isOnline,
        offlineQueue,
        syncing,
        refresh,
        syncOfflineQueue,
        submitOperational,
        notify,
        toasts,
        dismissToast,
      }}
    >
      {children}
    </AvaDataContext.Provider>
  );
};

export function useAvaData() {
  const ctx = useContext(AvaDataContext);
  if (!ctx) throw new Error('useAvaData must be used inside AvaDataProvider');
  return ctx;
}
