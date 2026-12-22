import React, { useMemo, useState } from 'react';
import { Hammer, Lock, Plus, Trash2, X } from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import { apiFetch, formatBRL, formatDateBR } from '../lib/api';

export const ProductionView: React.FC = () => {
  const { data, selectedWorksiteId, selectedDate, submitOperational, refresh, notify } = useAvaData();

  const [showActForm, setShowActForm] = useState(false);
  const [showProdForm, setShowProdForm] = useState(false);
  const [saving, setSaving] = useState(false);

  const [actForm, setActForm] = useState({
    code: '',
    name: '',
    unit: 'm²',
    plannedQty: '100',
    unitPrice: '0',
    teamId: '',
    dueDate: '',
  });

  const [prodForm, setProdForm] = useState({
    activityId: '',
    teamId: '',
    date: selectedDate,
    quantity: '',
    location: '',
    workersCount: '2',
    hoursSpent: '8',
    notes: '',
  });

  const siteTeams = useMemo(
    () => (data?.teams ?? []).filter((t) => !selectedWorksiteId || t.worksiteId === selectedWorksiteId),
    [data?.teams, selectedWorksiteId]
  );

  const siteActivities = useMemo(
    () =>
      (data?.activities ?? []).filter((a) =>
        selectedWorksiteId ? a.worksiteId === selectedWorksiteId : true
      ),
    [data?.activities, selectedWorksiteId]
  );

  const siteProduction = useMemo(
    () =>
      (data?.productionLogs ?? []).filter((p) =>
        selectedWorksiteId ? p.worksiteId === selectedWorksiteId : true
      ),
    [data?.productionLogs, selectedWorksiteId]
  );

  const actMap = new Map((data?.activities ?? []).map((a) => [a.id, a]));
  const teamMap = new Map((data?.teams ?? []).map((t) => [t.id, t]));

  const handleCreateActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWorksiteId) {
      notify('error', 'Selecione uma obra ativa antes de criar atividades.');
      return;
    }
    setSaving(true);
    try {
      await apiFetch('/api/activities', {
        method: 'POST',
        body: JSON.stringify({
          worksiteId: selectedWorksiteId,
          teamId: actForm.teamId ? Number(actForm.teamId) : null,
          code: actForm.code.trim(),
          name: actForm.name.trim(),
          unit: actForm.unit.trim(),
          plannedQty: Number(actForm.plannedQty),
          unitPrice: Number(actForm.unitPrice) || 0,
          dueDate: actForm.dueDate,
        }),
      });
      notify('success', 'Atividade cadastrada no plano físico.');
      setShowActForm(false);
      setActForm({ code: '', name: '', unit: 'm²', plannedQty: '100', unitPrice: '0', teamId: '', dueDate: '' });
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao criar atividade.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateProduction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWorksiteId) {
      notify('error', 'Selecione uma obra ativa.');
      return;
    }
    const act = actMap.get(Number(prodForm.activityId));
    if (!act) {
      notify('error', 'Selecione uma atividade válida.');
      return;
    }
    setSaving(true);
    try {
      await submitOperational(
        'production',
        '/api/production',
        {
          worksiteId: selectedWorksiteId,
          activityId: act.id,
          teamId: prodForm.teamId ? Number(prodForm.teamId) : act.teamId,
          date: prodForm.date || selectedDate,
          quantity: Number(prodForm.quantity),
          location: prodForm.location.trim(),
          workersCount: Number(prodForm.workersCount) || 1,
          hoursSpent: Number(prodForm.hoursSpent) || 8,
          notes: prodForm.notes.trim(),
        },
        `Produção ${act.name} (${prodForm.quantity} ${act.unit})`
      );
      notify('success', 'Produção diária registrada.');
      setShowProdForm(false);
      setProdForm({
        activityId: '',
        teamId: '',
        date: selectedDate,
        quantity: '',
        location: '',
        workersCount: '2',
        hoursSpent: '8',
        notes: '',
      });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao lançar produção.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProd = async (id: number) => {
    try {
      await apiFetch(`/api/production/${id}`, { method: 'DELETE' });
      notify('success', 'Lançamento removido e acumulado recalculado.');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao excluir.');
    }
  };

  const handleDeleteActivity = async (id: number) => {
    try {
      await apiFetch(`/api/activities/${id}`, { method: 'DELETE' });
      notify('success', 'Atividade removida.');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao remover atividade.');
    }
  };

  const totalFinancialExecuted = siteActivities.reduce(
    (s, a) => s + a.executedQty * a.unitPrice,
    0
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Produção e Atividades</h1>
          <p className="text-sm text-zinc-500">
            Planejamento físico (EAP), medição diária de serviços e produtividade por homem-hora.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowActForm(true)}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Nova Atividade</span>
          </button>
          <button
            type="button"
            disabled={siteActivities.length === 0}
            onClick={() => {
              setProdForm((f) => ({
                ...f,
                date: selectedDate,
                activityId: f.activityId || String(siteActivities[0]?.id || ''),
              }));
              setShowProdForm(true);
            }}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Apontar Produção</span>
          </button>
        </div>
      </div>

      {/* Activity Form */}
      {showActForm && (
        <form onSubmit={handleCreateActivity} className="rounded-xl border border-zinc-300 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
            <h2 className="text-base font-semibold text-zinc-900">Cadastrar Atividade / Serviço</h2>
            <button type="button" onClick={() => setShowActForm(false)} className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Item / Código EAP</label>
              <input
                type="text"
                value={actForm.code}
                onChange={(e) => setActForm({ ...actForm, code: e.target.value })}
                placeholder="Ex: 03.01"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Descrição do Serviço *</label>
              <input
                type="text"
                required
                value={actForm.name}
                onChange={(e) => setActForm({ ...actForm, name: e.target.value })}
                placeholder="Ex: Alvenaria de vedação bloco cerâmico 14cm"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Unidade *</label>
              <select
                value={actForm.unit}
                onChange={(e) => setActForm({ ...actForm, unit: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm focus:border-amber-600 focus:outline-none"
              >
                {['m²', 'm³', 'm', 'kg', 'un', 'vb', 'ponto', 'sc'].map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Quantidade Prevista *</label>
              <input
                type="number"
                required
                min="0.01"
                step="0.01"
                value={actForm.plannedQty}
                onChange={(e) => setActForm({ ...actForm, plannedQty: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Preço Unitário (R$)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={actForm.unitPrice}
                onChange={(e) => setActForm({ ...actForm, unitPrice: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Equipe Responsável</label>
              <select
                value={actForm.teamId}
                onChange={(e) => setActForm({ ...actForm, teamId: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm focus:border-amber-600 focus:outline-none"
              >
                <option value="">Opcional</option>
                {siteTeams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Prazo Limite</label>
              <input
                type="date"
                value={actForm.dueDate}
                onChange={(e) => setActForm({ ...actForm, dueDate: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono focus:border-amber-600 focus:outline-none"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowActForm(false)} className="min-h-[42px] rounded-lg border border-zinc-300 px-4 text-sm text-zinc-700 cursor-pointer">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="min-h-[42px] rounded-lg bg-zinc-900 px-5 text-sm font-semibold text-white cursor-pointer">
              {saving ? 'Salvando...' : 'Salvar Atividade'}
            </button>
          </div>
        </form>
      )}

      {/* Production Log Form */}
      {showProdForm && (
        <form onSubmit={handleCreateProduction} className="rounded-xl border border-zinc-300 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
            <h2 className="text-base font-semibold text-zinc-900">Apontamento de Produção Diária</h2>
            <button type="button" onClick={() => setShowProdForm(false)} className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Atividade *</label>
              <select
                required
                value={prodForm.activityId}
                onChange={(e) => setProdForm({ ...prodForm, activityId: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm focus:border-amber-600 focus:outline-none"
              >
                <option value="">Selecione o serviço</option>
                {siteActivities.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code ? `${a.code} — ` : ''}
                    {a.name} ({a.executedQty}/{a.plannedQty} {a.unit})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Data *</label>
              <input
                type="date"
                required
                value={prodForm.date}
                onChange={(e) => setProdForm({ ...prodForm, date: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Quantidade Executada ({actMap.get(Number(prodForm.activityId))?.unit || 'un'}) *
              </label>
              <input
                type="number"
                required
                min="0.01"
                step="0.01"
                value={prodForm.quantity}
                onChange={(e) => setProdForm({ ...prodForm, quantity: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Pavimento / Frente / Local</label>
              <input
                type="text"
                value={prodForm.location}
                onChange={(e) => setProdForm({ ...prodForm, location: e.target.value })}
                placeholder="Ex: 2º Pavimento — Eixo B"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Equipe</label>
              <select
                value={prodForm.teamId}
                onChange={(e) => setProdForm({ ...prodForm, teamId: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm focus:border-amber-600 focus:outline-none"
              >
                <option value="">Padrão da atividade</option>
                {siteTeams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Nº de Trabalhadores</label>
              <input
                type="number"
                min="1"
                value={prodForm.workersCount}
                onChange={(e) => setProdForm({ ...prodForm, workersCount: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Horas Dedicadas</label>
              <input
                type="number"
                min="0.5"
                step="0.5"
                value={prodForm.hoursSpent}
                onChange={(e) => setProdForm({ ...prodForm, hoursSpent: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Observações</label>
              <input
                type="text"
                value={prodForm.notes}
                onChange={(e) => setProdForm({ ...prodForm, notes: e.target.value })}
                placeholder="Detalhes de execução"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowProdForm(false)} className="min-h-[42px] rounded-lg border border-zinc-300 px-4 text-sm text-zinc-700 cursor-pointer">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="min-h-[42px] rounded-lg bg-amber-600 px-5 text-sm font-semibold text-white cursor-pointer">
              {saving ? 'Registrando...' : 'Registrar Produção'}
            </button>
          </div>
        </form>
      )}

      {/* Physical Progress Table */}
      <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
          <h2 className="text-sm font-semibold text-zinc-900">
            Atividades Planejadas ({siteActivities.length})
          </h2>
          <span className="text-xs font-mono tabular-nums text-zinc-600">
            Medido acumulado: {formatBRL(totalFinancialExecuted)}
          </span>
        </div>

        {siteActivities.length === 0 ? (
          <div className="p-10 text-center">
            <Hammer className="w-8 h-8 text-zinc-300 mx-auto" />
            <p className="mt-3 text-sm font-medium text-zinc-800">Nenhuma atividade cadastrada</p>
            <p className="mt-1 text-xs text-zinc-500">
              Cadastre os serviços da obra para acompanhar o avanço físico real.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-100">
            {siteActivities.map((act) => {
              const pct =
                act.plannedQty > 0 ? Math.min(100, (act.executedQty / act.plannedQty) * 100) : 0;
              return (
                <div key={act.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-zinc-500">
                      {act.code && <span className="font-mono font-medium text-zinc-700">{act.code}</span>}
                      {act.code && <span>·</span>}
                      <span>{act.teamId ? teamMap.get(act.teamId)?.name : 'Sem equipe fixa'}</span>
                      {act.dueDate && (
                        <>
                          <span>·</span>
                          <span className="font-mono">Prazo {formatDateBR(act.dueDate)}</span>
                        </>
                      )}
                    </div>
                    <h3 className="mt-1 text-sm font-semibold text-zinc-900">{act.name}</h3>
                    <div className="mt-2.5 flex items-center gap-3">
                      <div className="flex-1 h-2 rounded-full bg-zinc-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            pct >= 100 ? 'bg-emerald-600' : 'bg-amber-600'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="text-xs font-mono tabular-nums font-semibold text-zinc-800 w-14 text-right">
                        {pct.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between md:justify-end gap-5 shrink-0">
                    <div className="text-right font-mono tabular-nums text-xs">
                      <div className="font-semibold text-zinc-900">
                        {act.executedQty} / {act.plannedQty} {act.unit}
                      </div>
                      {act.unitPrice > 0 && (
                        <div className="text-zinc-500">
                          {formatBRL(act.executedQty * act.unitPrice)}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteActivity(act.id)}
                      className="p-2 rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent Production Logs */}
      <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-100">
          <h2 className="text-sm font-semibold text-zinc-900">
            Histórico de Apontamentos de Produção ({siteProduction.length})
          </h2>
        </div>
        {siteProduction.length === 0 ? (
          <div className="p-6 text-sm text-zinc-500">Nenhum apontamento de produção lançado ainda.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50/70 text-xs font-medium text-zinc-500">
                  <th className="px-4 py-3">Data</th>
                  <th className="px-4 py-3">Atividade / Local</th>
                  <th className="px-4 py-3 text-right">Qtd.</th>
                  <th className="px-4 py-3 text-right">Produtividade (un/H·h)</th>
                  <th className="px-4 py-3 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {siteProduction.slice(0, 30).map((log) => {
                  const act = actMap.get(log.activityId);
                  const manHours = Math.max(0.1, log.workersCount * log.hoursSpent);
                  const rate = log.quantity / manHours;
                  return (
                    <tr key={log.id}>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-zinc-600">
                        {formatDateBR(log.date)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-zinc-900 flex items-center gap-1.5">
                          <span>{act?.name || 'Atividade'}</span>
                          {log.isFinalized && <Lock className="w-3.5 h-3.5 text-zinc-400" />}
                        </div>
                        <div className="text-xs text-zinc-500">
                          {log.location || 'Geral'} · {log.workersCount} colab. × {log.hoursSpent}h
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-zinc-900">
                        {log.quantity} {act?.unit || ''}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-zinc-700">
                        {rate.toFixed(2)} {act?.unit || 'un'}/Hh
                      </td>
                      <td className="px-4 py-3 text-right">
                        {log.isFinalized ? (
                          <span className="text-xs text-zinc-400">RDO Fechado</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleDeleteProd(log.id)}
                            className="p-1.5 rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
