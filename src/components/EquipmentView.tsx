import React, { useMemo, useState } from 'react';
import { Fuel, Plus, Trash2, Wrench, X } from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import { apiFetch, formatBRL, formatDateBR } from '../lib/api';
import type { Equipment } from '../types/ava';

const STATUS_LABELS: Record<Equipment['status'], string> = {
  operacional: 'Operacional',
  manutencao: 'Em Manutenção',
  parado: 'Parado',
  devolvido: 'Devolvido',
};

export const EquipmentView: React.FC = () => {
  const { data, selectedWorksiteId, selectedDate, submitOperational, refresh, notify } = useAvaData();
  const [showEqForm, setShowEqForm] = useState(false);
  const [showLogForm, setShowLogForm] = useState(false);
  const [saving, setSaving] = useState(false);

  const [eqForm, setEqForm] = useState({
    code: '',
    name: '',
    category: 'locado' as Equipment['category'],
    supplier: '',
    dailyCost: '0',
    hourmeter: '0',
    status: 'operacional' as Equipment['status'],
    nextMaintenanceDate: '',
    notes: '',
  });

  const [logForm, setLogForm] = useState({
    equipmentId: '',
    date: selectedDate,
    operatorName: '',
    hoursUsed: '4',
    fuelLiters: '0',
    maintenanceNote: '',
  });

  const siteEquipment = useMemo(
    () =>
      (data?.equipment ?? []).filter((e) =>
        selectedWorksiteId ? e.worksiteId === selectedWorksiteId : true
      ),
    [data?.equipment, selectedWorksiteId]
  );

  const siteLogs = useMemo(
    () =>
      (data?.equipmentLogs ?? []).filter((l) =>
        selectedWorksiteId ? l.worksiteId === selectedWorksiteId : true
      ),
    [data?.equipmentLogs, selectedWorksiteId]
  );

  const eqMap = new Map((data?.equipment ?? []).map((e) => [e.id, e]));

  const createEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWorksiteId) {
      notify('error', 'Selecione uma obra ativa.');
      return;
    }
    setSaving(true);
    try {
      await apiFetch('/api/equipment', {
        method: 'POST',
        body: JSON.stringify({
          worksiteId: selectedWorksiteId,
          ...eqForm,
          dailyCost: Number(eqForm.dailyCost) || 0,
          hourmeter: Number(eqForm.hourmeter) || 0,
        }),
      });
      notify('success', 'Equipamento cadastrado.');
      setShowEqForm(false);
      setEqForm({ code: '', name: '', category: 'locado', supplier: '', dailyCost: '0', hourmeter: '0', status: 'operacional', nextMaintenanceDate: '', notes: '' });
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao cadastrar equipamento.');
    } finally {
      setSaving(false);
    }
  };

  const createLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWorksiteId) return;
    const eq = eqMap.get(Number(logForm.equipmentId));
    if (!eq) {
      notify('error', 'Selecione um equipamento.');
      return;
    }
    setSaving(true);
    try {
      await submitOperational(
        'equipment_log',
        '/api/equipment-logs',
        {
          worksiteId: selectedWorksiteId,
          equipmentId: eq.id,
          date: logForm.date || selectedDate,
          operatorName: logForm.operatorName.trim(),
          hoursUsed: Number(logForm.hoursUsed) || 0,
          fuelLiters: Number(logForm.fuelLiters) || 0,
          maintenanceNote: logForm.maintenanceNote.trim(),
        },
        `Uso ${eq.name} (${logForm.hoursUsed}h)`
      );
      notify('success', 'Uso registrado e horímetro atualizado.');
      setShowLogForm(false);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao registrar uso.');
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (id: number, status: Equipment['status']) => {
    try {
      await apiFetch(`/api/equipment/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      notify('success', 'Status do equipamento atualizado.');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao atualizar status.');
    }
  };

  const deleteEquipment = async (id: number) => {
    try {
      await apiFetch(`/api/equipment/${id}`, { method: 'DELETE' });
      notify('success', 'Equipamento removido.');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao excluir.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Equipamentos e Máquinas</h1>
          <p className="text-sm text-zinc-500">
            Controle de equipamentos próprios e locados, horímetro, combustível e manutenções.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setShowEqForm(true)} className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50 cursor-pointer">
            <Plus className="w-4 h-4" />
            <span>Novo Equipamento</span>
          </button>
          <button
            type="button"
            disabled={siteEquipment.length === 0}
            onClick={() => {
              setLogForm((f) => ({ ...f, date: selectedDate, equipmentId: f.equipmentId || String(siteEquipment[0]?.id || '') }));
              setShowLogForm(true);
            }}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
          >
            <Fuel className="w-4 h-4" />
            <span>Apontar Uso</span>
          </button>
        </div>
      </div>

      {showEqForm && (
        <form onSubmit={createEquipment} className="rounded-xl border border-zinc-300 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
            <h2 className="text-base font-semibold text-zinc-900">Cadastrar Equipamento</h2>
            <button type="button" onClick={() => setShowEqForm(false)} className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer"><X className="w-4 h-4" /></button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Patrimônio / Código</label>
              <input type="text" value={eqForm.code} onChange={(e) => setEqForm({ ...eqForm, code: e.target.value })} placeholder="EQ-01" className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Nome / Modelo *</label>
              <input type="text" required value={eqForm.name} onChange={(e) => setEqForm({ ...eqForm, name: e.target.value })} placeholder="Ex: Betoneira 400L CSM / Retroescavadeira JCB" className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Modalidade</label>
              <select value={eqForm.category} onChange={(e) => setEqForm({ ...eqForm, category: e.target.value as Equipment['category'] })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm">
                <option value="proprio">Próprio</option>
                <option value="locado">Locado</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Locadora / Fornecedor</label>
              <input type="text" value={eqForm.supplier} onChange={(e) => setEqForm({ ...eqForm, supplier: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Custo Diário (R$)</label>
              <input type="number" min="0" step="0.01" value={eqForm.dailyCost} onChange={(e) => setEqForm({ ...eqForm, dailyCost: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Horímetro Atual (h)</label>
              <input type="number" min="0" step="0.1" value={eqForm.hourmeter} onChange={(e) => setEqForm({ ...eqForm, hourmeter: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Próxima Manutenção</label>
              <input type="date" value={eqForm.nextMaintenanceDate} onChange={(e) => setEqForm({ ...eqForm, nextMaintenanceDate: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowEqForm(false)} className="min-h-[42px] rounded-lg border border-zinc-300 px-4 text-sm text-zinc-700 cursor-pointer">Cancelar</button>
            <button type="submit" disabled={saving} className="min-h-[42px] rounded-lg bg-zinc-900 px-5 text-sm font-semibold text-white cursor-pointer">{saving ? 'Salvando...' : 'Salvar Equipamento'}</button>
          </div>
        </form>
      )}

      {showLogForm && (
        <form onSubmit={createLog} className="rounded-xl border border-zinc-300 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
            <h2 className="text-base font-semibold text-zinc-900">Apontar Uso e Abastecimento</h2>
            <button type="button" onClick={() => setShowLogForm(false)} className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer"><X className="w-4 h-4" /></button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Equipamento *</label>
              <select required value={logForm.equipmentId} onChange={(e) => setLogForm({ ...logForm, equipmentId: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm">
                <option value="">Selecione</option>
                {siteEquipment.map((eq) => (
                  <option key={eq.id} value={eq.id}>{eq.name} ({eq.hourmeter}h)</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Data *</label>
              <input type="date" required value={logForm.date} onChange={(e) => setLogForm({ ...logForm, date: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Operador</label>
              <input type="text" value={logForm.operatorName} onChange={(e) => setLogForm({ ...logForm, operatorName: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Horas Trabalhadas *</label>
              <input type="number" required min="0" step="0.5" value={logForm.hoursUsed} onChange={(e) => setLogForm({ ...logForm, hoursUsed: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Combustível (Litros)</label>
              <input type="number" min="0" step="0.1" value={logForm.fuelLiters} onChange={(e) => setLogForm({ ...logForm, fuelLiters: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Nota de Manutenção</label>
              <input type="text" value={logForm.maintenanceNote} onChange={(e) => setLogForm({ ...logForm, maintenanceNote: e.target.value })} placeholder="Lubrificação, revisão..." className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowLogForm(false)} className="min-h-[42px] rounded-lg border border-zinc-300 px-4 text-sm text-zinc-700 cursor-pointer">Cancelar</button>
            <button type="submit" disabled={saving} className="min-h-[42px] rounded-lg bg-amber-600 px-5 text-sm font-semibold text-white cursor-pointer">{saving ? 'Salvando...' : 'Registrar Uso'}</button>
          </div>
        </form>
      )}

      {siteEquipment.length === 0 ? (
        <div className="rounded-xl border border-zinc-200 bg-white p-10 text-center">
          <Wrench className="w-8 h-8 text-zinc-300 mx-auto" />
          <p className="mt-3 text-sm font-medium text-zinc-800">Nenhum equipamento cadastrado</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {siteEquipment.map((eq) => (
            <div key={eq.id} className="rounded-xl border border-zinc-200 bg-white p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs text-zinc-500 font-mono">
                    {eq.code || 'EQ'} · {eq.category === 'locado' ? `Locado (${eq.supplier || 'Externo'})` : 'Próprio'}
                  </div>
                  <h3 className="mt-1 text-base font-bold text-zinc-900">{eq.name}</h3>
                </div>
                <button type="button" onClick={() => deleteEquipment(eq.id)} className="p-1.5 rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <dl className="grid grid-cols-2 gap-3 text-xs pt-2 border-t border-zinc-100">
                <div>
                  <dt className="text-zinc-500">Horímetro</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-zinc-900 tabular-nums">{eq.hourmeter.toFixed(1)} h</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Diária</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-zinc-900 tabular-nums">{formatBRL(eq.dailyCost)}</dd>
                </div>
              </dl>

              <div className="pt-2 border-t border-zinc-100 flex items-center justify-between gap-2">
                <span className="text-xs text-zinc-500">
                  Manut.: {formatDateBR(eq.nextMaintenanceDate)}
                </span>
                <select
                  value={eq.status}
                  onChange={(e) => updateStatus(eq.id, e.target.value as Equipment['status'])}
                  className="rounded-lg border border-zinc-300 bg-white px-2 py-1 text-xs font-medium"
                >
                  {Object.entries(STATUS_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
            </div>
          ))}
        </div>
      )}

      {siteLogs.length > 0 && (
        <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-100">
            <h2 className="text-sm font-semibold text-zinc-900">Histórico de Utilização ({siteLogs.length})</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50/70 text-xs font-medium text-zinc-500">
                  <th className="px-4 py-3">Data</th>
                  <th className="px-4 py-3">Equipamento / Operador</th>
                  <th className="px-4 py-3 text-right">Horas</th>
                  <th className="px-4 py-3 text-right">Combustível</th>
                  <th className="px-4 py-3">Observação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {siteLogs.slice(0, 20).map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-3 font-mono text-xs text-zinc-600">{formatDateBR(l.date)}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-zinc-900">{eqMap.get(l.equipmentId)?.name || 'Equip.'}</div>
                      <div className="text-xs text-zinc-500">{l.operatorName || 'Operador não informado'}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">{l.hoursUsed}h</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-zinc-700">{l.fuelLiters} L</td>
                    <td className="px-4 py-3 text-xs text-zinc-600">{l.maintenanceNote || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
