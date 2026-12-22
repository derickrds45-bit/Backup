import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  Database,
  Download,
  FileJson,
  RefreshCw,
  ShieldCheck,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import { apiFetch, downloadJSON, formatDateBR } from '../lib/api';
import { savePurchaseListPrefs, type PurchaseListPrefs } from '../lib/purchaseList';
import { PWAInstallButton } from './PWAInstallButton';

interface BackupPayload {
  format: string;
  exportedAt?: string;
  ownerEmail?: string;
  counts?: Record<string, number>;
  data?: Record<string, unknown[]>;
  clientPrefs?: {
    purchaseLists?: Record<string, PurchaseListPrefs>;
  };
}

interface RestoreResponse {
  ok: boolean;
  counts: Record<string, number>;
  idMaps?: {
    worksites?: Record<string, number>;
    warehouseItems?: Record<string, number>;
  };
}

function collectPurchaseListPrefs(): Record<string, PurchaseListPrefs> {
  const result: Record<string, PurchaseListPrefs> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith('ava_purchase_list_v1_')) continue;
      const suffix = key.slice('ava_purchase_list_v1_'.length);
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as PurchaseListPrefs;
      if (parsed && typeof parsed === 'object') {
        result[suffix] = parsed;
      }
    }
  } catch {
    // ignore storage read errors
  }
  return result;
}

function restorePurchaseListPrefs(
  purchaseLists: Record<string, PurchaseListPrefs> | undefined,
  worksiteMap: Record<string, number> | undefined,
  itemMap: Record<string, number> | undefined
): void {
  if (!purchaseLists || typeof purchaseLists !== 'object') return;
  const remapItemId = (oldId: number): number | null => {
    if (!itemMap) return oldId;
    const mapped = itemMap[String(oldId)];
    return typeof mapped === 'number' ? mapped : null;
  };

  for (const [oldSiteKey, prefs] of Object.entries(purchaseLists)) {
    let targetSiteId: number | null = null;
    if (oldSiteKey !== 'all') {
      const mappedSite = worksiteMap?.[oldSiteKey];
      if (typeof mappedSite !== 'number') continue;
      targetSiteId = mappedSite;
    }

    const nextExcluded = (Array.isArray(prefs.excludedIds) ? prefs.excludedIds : [])
      .map(remapItemId)
      .filter((n): n is number => n !== null);
    const nextManual = (Array.isArray(prefs.manualIds) ? prefs.manualIds : [])
      .map(remapItemId)
      .filter((n): n is number => n !== null);

    const nextQtyOverrides: Record<number, string> = {};
    if (prefs.qtyOverrides && typeof prefs.qtyOverrides === 'object') {
      for (const [oldItemId, val] of Object.entries(prefs.qtyOverrides)) {
        const mapped = remapItemId(Number(oldItemId));
        if (mapped !== null && typeof val === 'string') nextQtyOverrides[mapped] = val;
      }
    }

    const nextNoteOverrides: Record<number, string> = {};
    if (prefs.noteOverrides && typeof prefs.noteOverrides === 'object') {
      for (const [oldItemId, val] of Object.entries(prefs.noteOverrides)) {
        const mapped = remapItemId(Number(oldItemId));
        if (mapped !== null && typeof val === 'string') nextNoteOverrides[mapped] = val;
      }
    }

    const nextExtraItems = Array.isArray(prefs.extraItems)
      ? prefs.extraItems
          .filter(
            (item): item is PurchaseListPrefs['extraItems'][number] =>
              Boolean(item) &&
              typeof item === 'object' &&
              typeof item.name === 'string' &&
              item.name.trim().length > 0
          )
          .slice(0, 200)
          .map((item, idx) => {
            const parsedQty = Number(item.qty);
            return {
              id: typeof item.id === 'string' && item.id.trim() ? item.id.slice(0, 64) : `restored_${idx}`,
              name: item.name.trim().slice(0, 160),
              unit: typeof item.unit === 'string' && item.unit.trim() ? item.unit.trim().slice(0, 20) : 'un',
              qty: Number.isFinite(parsedQty) && parsedQty >= 0 ? parsedQty : 1,
              note: typeof item.note === 'string' ? item.note.trim().slice(0, 240) : '',
            };
          })
      : [];

    savePurchaseListPrefs(targetSiteId, {
      excludedIds: nextExcluded,
      manualIds: nextManual,
      extraItems: nextExtraItems,
      qtyOverrides: nextQtyOverrides,
      noteOverrides: nextNoteOverrides,
    });
  }
}

export const SystemBackupView: React.FC = () => {
  const { data, isOnline, offlineQueue, syncing, syncOfflineQueue, refresh, notify } = useAvaData();
  const [exporting, setExporting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [pendingBackup, setPendingBackup] = useState<{
    fileName: string;
    payload: BackupPayload;
  } | null>(null);
  const [restoreSuccess, setRestoreSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleExportBackup = async () => {
    setExporting(true);
    try {
      const snapshot = await apiFetch<BackupPayload>('/api/backup/export');
      const fullSnapshot: BackupPayload = {
        ...snapshot,
        clientPrefs: {
          purchaseLists: collectPurchaseListPrefs(),
        },
      };
      const stamp = new Date().toISOString().slice(0, 10);
      downloadJSON(`ava_control_backup_${stamp}.json`, fullSnapshot);
      notify('success', 'Backup completo exportado em formato JSON.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao exportar backup.');
    } finally {
      setExporting(false);
    }
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > 14 * 1024 * 1024) {
      notify('error', 'Arquivo muito grande (limite de 14 MB).');
      return;
    }

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as BackupPayload;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        parsed.format !== 'AVA_CONTROL_BACKUP_V1' ||
        !parsed.data ||
        typeof parsed.data !== 'object'
      ) {
        notify('error', 'Arquivo inválido. Selecione um backup .json gerado pelo AVA Control.');
        return;
      }
      setRestoreSuccess(null);
      setPendingBackup({ fileName: file.name, payload: parsed });
    } catch {
      notify('error', 'Não foi possível ler o arquivo JSON. Verifique se o arquivo está íntegro.');
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingBackup) return;
    setRestoring(true);
    try {
      const res = await apiFetch<RestoreResponse>('/api/backup/restore', {
        method: 'POST',
        body: JSON.stringify({
          format: pendingBackup.payload.format,
          data: pendingBackup.payload.data,
        }),
      });

      restorePurchaseListPrefs(
        pendingBackup.payload.clientPrefs?.purchaseLists,
        res.idMaps?.worksites,
        res.idMaps?.warehouseItems
      );

      setPendingBackup(null);
      await refresh();
      const summaryText = `${res.counts.worksites ?? 0} obra(s), ${res.counts.workers ?? 0} funcionário(s), ${res.counts.warehouseItems ?? 0} item(ns) no almoxarifado e ${res.counts.toolCheckouts ?? 0} retirada(s) restaurados.`;
      setRestoreSuccess(summaryText);
      notify('success', `Backup restaurado com sucesso! ${summaryText}`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao restaurar backup.');
    } finally {
      setRestoring(false);
    }
  };

  const previewCounts = pendingBackup?.payload.data
    ? {
        worksites: Array.isArray(pendingBackup.payload.data.worksites)
          ? pendingBackup.payload.data.worksites.length
          : 0,
        teams: Array.isArray(pendingBackup.payload.data.teams)
          ? pendingBackup.payload.data.teams.length
          : 0,
        workers: Array.isArray(pendingBackup.payload.data.workers)
          ? pendingBackup.payload.data.workers.length
          : 0,
        warehouseItems: Array.isArray(pendingBackup.payload.data.warehouseItems)
          ? pendingBackup.payload.data.warehouseItems.length
          : 0,
        toolCheckouts: Array.isArray(pendingBackup.payload.data.toolCheckouts)
          ? pendingBackup.payload.data.toolCheckouts.length
          : 0,
        dailyDiaries: Array.isArray(pendingBackup.payload.data.dailyDiaries)
          ? pendingBackup.payload.data.dailyDiaries.length
          : 0,
        occurrences: Array.isArray(pendingBackup.payload.data.occurrences)
          ? pendingBackup.payload.data.occurrences.length
          : 0,
        materials: Array.isArray(pendingBackup.payload.data.materials)
          ? pendingBackup.payload.data.materials.length
          : 0,
      }
    : null;

  const audits = data?.auditLogs ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900">Sistema, Offline e Backups</h1>
        <p className="text-sm text-zinc-500">
          Sincronização PWA offline, política de acesso do proprietário, backup integral (exportar e restaurar) e histórico de auditoria.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Connectivity & Offline Queue */}
        <section className="rounded-xl border border-zinc-200 bg-white p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
              <span>Modo Offline &amp; Sincronização</span>
              {isOnline ? (
                <Wifi className="w-4 h-4 text-emerald-600" />
              ) : (
                <CloudOff className="w-4 h-4 text-amber-600" />
              )}
            </div>
            <div className="mt-2 text-lg font-bold text-zinc-900">
              {isOnline ? 'Conectado' : 'Operando Offline'}
            </div>
            <p className="mt-1 text-xs text-zinc-600">
              {offlineQueue.length === 0
                ? 'Todos os apontamentos operacionais estão sincronizados com o servidor.'
                : `${offlineQueue.length} registro(s) na fila local aguardando sincronização.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!isOnline || offlineQueue.length === 0 || syncing}
              onClick={syncOfflineQueue}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Sincronizando...' : 'Sincronizar Fila'}</span>
            </button>
            <PWAInstallButton variant="inline" />
          </div>
        </section>

        {/* Access Policy */}
        <section className="rounded-xl border border-zinc-200 bg-white p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
              <span>Política de Acesso</span>
              <ShieldCheck className="w-4 h-4 text-amber-600" />
            </div>
            <div className="mt-2 text-lg font-bold text-zinc-900">Proprietário Único</div>
            <p className="mt-1 text-xs text-zinc-600 break-all">
              Conta autorizada: <strong className="text-zinc-900">{data?.owner?.email || '—'}</strong>
            </p>
          </div>
          <p className="text-xs text-zinc-500">
            Todas as rotas validam o token Firebase Auth no servidor e bloqueiam acessos de outras contas.
          </p>
        </section>

        {/* Backup Export & Restore */}
        <section className="rounded-xl border border-zinc-200 bg-white p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
              <span>Backup Integral de Dados</span>
              <Database className="w-4 h-4 text-zinc-400" />
            </div>
            <div className="mt-2 text-lg font-bold text-zinc-900">Exportar &amp; Restaurar</div>
            <p className="mt-1 text-xs text-zinc-600">
              Baixe todos os dados de hoje (obras, efetivo, almoxarifado, fichas, RDOs e lista de pedidos) em um arquivo e restaure em qualquer cópia com um clique.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              disabled={exporting || restoring || !isOnline}
              onClick={handleExportBackup}
              className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg bg-amber-600 px-3.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{exporting ? 'Gerando...' : 'Exportar (.json)'}</span>
            </button>
            <button
              type="button"
              disabled={restoring || exporting || !isOnline}
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg border border-zinc-300 bg-white px-3.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Importar Backup</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleSelectBackupFile}
              className="hidden"
            />
          </div>
        </section>
      </div>

      {/* Restore Confirmation Card */}
      {pendingBackup && previewCounts && (
        <section className="rounded-xl border-2 border-amber-400 bg-amber-50/50 p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <FileJson className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-bold text-zinc-900">
                  Confirmar Restauração de Backup
                </h2>
                <p className="text-xs text-zinc-700 mt-0.5">
                  Arquivo selecionado: <strong>{pendingBackup.fileName}</strong>
                  {pendingBackup.payload.exportedAt && (
                    <>
                      {' '}
                      · Gerado em{' '}
                      <strong>
                        {new Date(pendingBackup.payload.exportedAt).toLocaleString('pt-BR')}
                      </strong>
                    </>
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={restoring}
              onClick={() => setPendingBackup(null)}
              className="p-1.5 rounded-lg text-zinc-500 hover:bg-amber-100 hover:text-zinc-900 cursor-pointer"
              title="Cancelar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="rounded-lg border border-amber-200 bg-white px-3 py-2">
              <div className="text-zinc-500">Obras</div>
              <div className="font-mono font-bold text-base text-zinc-900">
                {previewCounts.worksites}
              </div>
            </div>
            <div className="rounded-lg border border-amber-200 bg-white px-3 py-2">
              <div className="text-zinc-500">Equipes / Efetivo</div>
              <div className="font-mono font-bold text-base text-zinc-900">
                {previewCounts.teams} / {previewCounts.workers}
              </div>
            </div>
            <div className="rounded-lg border border-amber-200 bg-white px-3 py-2">
              <div className="text-zinc-500">Itens Almoxarifado</div>
              <div className="font-mono font-bold text-base text-zinc-900">
                {previewCounts.warehouseItems}
              </div>
            </div>
            <div className="rounded-lg border border-amber-200 bg-white px-3 py-2">
              <div className="text-zinc-500">Retiradas / Fichas</div>
              <div className="font-mono font-bold text-base text-zinc-900">
                {previewCounts.toolCheckouts}
              </div>
            </div>
            <div className="rounded-lg border border-amber-200 bg-white px-3 py-2">
              <div className="text-zinc-500">Diários (RDOs)</div>
              <div className="font-mono font-bold text-base text-zinc-900">
                {previewCounts.dailyDiaries}
              </div>
            </div>
            <div className="rounded-lg border border-amber-200 bg-white px-3 py-2">
              <div className="text-zinc-500">Ocorrências</div>
              <div className="font-mono font-bold text-base text-zinc-900">
                {previewCounts.occurrences}
              </div>
            </div>
            <div className="rounded-lg border border-amber-200 bg-white px-3 py-2">
              <div className="text-zinc-500">Materiais</div>
              <div className="font-mono font-bold text-base text-zinc-900">
                {previewCounts.materials}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-100/60 px-3 py-2.5 text-xs text-amber-950">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              A restauração substitui os registros atuais desta plataforma pelos dados do arquivo selecionado de forma segura (se ocorrer qualquer erro, nada é perdido). Recomendamos exportar um backup atual antes de restaurar sobre uma base em uso.
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={restoring}
              onClick={() => setPendingBackup(null)}
              className="min-h-[40px] rounded-lg border border-zinc-300 bg-white px-4 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={restoring || !isOnline}
              onClick={handleConfirmRestore}
              className="min-h-[40px] inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{restoring ? 'Restaurando Dados...' : 'Confirmar e Restaurar Backup'}</span>
            </button>
          </div>
        </section>
      )}

      {/* Restore Success Banner */}
      {restoreSuccess && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 px-4 py-3 flex items-center justify-between gap-3 text-xs text-emerald-900">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              <strong>Restauração concluída:</strong> {restoreSuccess}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setRestoreSuccess(null)}
            className="p-1 rounded hover:bg-emerald-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Pending Offline Queue Items */}
      {offlineQueue.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-amber-50/40 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-amber-950">
            Fila Offline Pendente ({offlineQueue.length})
          </h2>
          <ul className="divide-y divide-amber-200/70 text-xs">
            {offlineQueue.map((item) => (
              <li key={item.id} className="py-2 flex items-center justify-between gap-3">
                <span className="font-medium text-amber-950">{item.label}</span>
                <span className="font-mono text-amber-800">{item.action} · {formatDateBR(item.createdAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Audit History */}
      <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-100">
          <h2 className="text-sm font-semibold text-zinc-900">
            Histórico de Auditoria e Preservação ({audits.length})
          </h2>
        </div>
        {audits.length === 0 ? (
          <div className="p-6 text-sm text-zinc-500">Nenhum evento registrado ainda.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50/70 text-xs font-medium text-zinc-500">
                  <th className="px-4 py-3">Data / Hora</th>
                  <th className="px-4 py-3">Ação</th>
                  <th className="px-4 py-3">Resumo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {audits.slice(0, 40).map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-2.5 font-mono text-xs text-zinc-500 whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString('pt-BR')}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs font-semibold text-zinc-700 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-zinc-800">{log.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
