import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Lock, Plus, Trash2, X } from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import { apiFetch, formatDateBR } from '../lib/api';
import type { Occurrence } from '../types/ava';

const CATEGORY_LABELS: Record<Occurrence['category'], string> = {
  clima: 'Clima / Chuva',
  seguranca: 'Segurança / SST',
  material: 'Falta de Material',
  equipamento: 'Quebra de Equipamento',
  qualidade: 'Qualidade / Retrabalho',
  mao_de_obra: 'Mão de Obra',
  outros: 'Outros',
};

const SEVERITY_LABELS: Record<Occurrence['severity'], string> = {
  baixa: 'Baixa',
  media: 'Média',
  alta: 'Alta',
  critica: 'Crítica',
};

export const OccurrencesView: React.FC = () => {
  const { data, selectedWorksiteId, selectedDate, submitOperational, refresh, notify } = useAvaData();
  const [showForm, setShowForm] = useState(false);
  const [filterStatus, setFilterStatus] = useState<string>('todos');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    date: selectedDate,
    time: '09:00',
    category: 'clima' as Occurrence['category'],
    severity: 'media' as Occurrence['severity'],
    title: '',
    description: '',
    impactHours: '0',
    actionTaken: '',
  });

  const list = useMemo(() => {
    return (data?.occurrences ?? [])
      .filter((o) => (!selectedWorksiteId ? true : o.worksiteId === selectedWorksiteId))
      .filter((o) => filterStatus === 'todos' || o.status === filterStatus);
  }, [data?.occurrences, selectedWorksiteId, filterStatus]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWorksiteId) {
      notify('error', 'Selecione uma obra ativa.');
      return;
    }
    setSaving(true);
    try {
      await submitOperational(
        'occurrence',
        '/api/occurrences',
        {
          worksiteId: selectedWorksiteId,
          date: form.date || selectedDate,
          time: form.time,
          category: form.category,
          severity: form.severity,
          title: form.title.trim(),
          description: form.description.trim(),
          impactHours: Number(form.impactHours) || 0,
          actionTaken: form.actionTaken.trim(),
          status: 'aberta',
        },
        `Ocorrência: ${form.title.trim()}`
      );
      notify('success', 'Ocorrência registrada.');
      setShowForm(false);
      setForm({
        date: selectedDate,
        time: '09:00',
        category: 'clima',
        severity: 'media',
        title: '',
        description: '',
        impactHours: '0',
        actionTaken: '',
      });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao registrar ocorrência.');
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (occ: Occurrence, status: Occurrence['status']) => {
    try {
      await apiFetch(`/api/occurrences/${occ.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify('success', 'Status da ocorrência atualizado.');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao atualizar ocorrência.');
    }
  };

  const removeOccurrence = async (id: number) => {
    try {
      await apiFetch(`/api/occurrences/${id}`, { method: 'DELETE' });
      notify('success', 'Ocorrência removida.');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Não foi possível excluir.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Ocorrências de Obra</h1>
          <p className="text-sm text-zinc-500">
            Registro de imprevistos climáticos, segurança, atrasos de material e horas paradas.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setForm((f) => ({ ...f, date: selectedDate }));
            setShowForm(true);
          }}
          className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 text-sm font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Registrar Ocorrência</span>
        </button>
      </div>

      <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-200/70 w-fit">
        {(['todos', 'aberta', 'em_tratativa', 'resolvida'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setFilterStatus(st)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              filterStatus === st ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
            }`}
          >
            {st === 'todos'
              ? 'Todas'
              : st === 'aberta'
                ? 'Abertas'
                : st === 'em_tratativa'
                  ? 'Em Tratativa'
                  : 'Resolvidas'}
          </button>
        ))}
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="rounded-xl border border-zinc-300 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
            <h2 className="text-base font-semibold text-zinc-900">Nova Ocorrência</h2>
            <button type="button" onClick={() => setShowForm(false)} className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Data *</label>
              <input
                type="date"
                required
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Horário</label>
              <input
                type="time"
                value={form.time}
                onChange={(e) => setForm({ ...form, time: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Categoria *</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as Occurrence['category'] })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm focus:border-amber-600 focus:outline-none"
              >
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Severidade *</label>
              <select
                value={form.severity}
                onChange={(e) => setForm({ ...form, severity: e.target.value as Occurrence['severity'] })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm focus:border-amber-600 focus:outline-none"
              >
                {Object.entries(SEVERITY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Título *</label>
              <input
                type="text"
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="Ex: Paralisação da concretagem por chuva intensa"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Impacto (horas paradas)</label>
              <input
                type="number"
                min="0"
                step="0.5"
                value={form.impactHours}
                onChange={(e) => setForm({ ...form, impactHours: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Descrição Detalhada *</label>
              <textarea
                required
                rows={3}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Relate o ocorrido, frentes afetadas e responsáveis envolvidos..."
                className="w-full rounded-lg border border-zinc-300 p-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Ação Imediata / Tratativa</label>
              <input
                type="text"
                value={form.actionTaken}
                onChange={(e) => setForm({ ...form, actionTaken: e.target.value })}
                placeholder="Ex: Equipe realocada para serviços internos de reboco"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="min-h-[42px] rounded-lg border border-zinc-300 px-4 text-sm text-zinc-700 cursor-pointer">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="min-h-[42px] rounded-lg bg-zinc-900 px-5 text-sm font-semibold text-white cursor-pointer">
              {saving ? 'Salvando...' : 'Registrar Ocorrência'}
            </button>
          </div>
        </form>
      )}

      {list.length === 0 ? (
        <div className="rounded-xl border border-zinc-200 bg-white p-10 text-center">
          <AlertTriangle className="w-8 h-8 text-zinc-300 mx-auto" />
          <p className="mt-3 text-sm font-medium text-zinc-800">Nenhuma ocorrência registrada</p>
        </div>
      ) : (
        <div className="space-y-3">
          {list.map((occ) => (
            <article key={occ.id} className="rounded-xl border border-zinc-200 bg-white p-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs text-zinc-500 flex flex-wrap items-center gap-1.5">
                    <span className="font-mono">{formatDateBR(occ.date)} {occ.time || ''}</span>
                    <span>·</span>
                    <span>{CATEGORY_LABELS[occ.category]}</span>
                    <span>·</span>
                    <span
                      className={
                        occ.severity === 'critica' || occ.severity === 'alta'
                          ? 'text-red-700 font-semibold'
                          : occ.severity === 'media'
                            ? 'text-amber-700 font-medium'
                            : 'text-zinc-600'
                      }
                    >
                      Severidade {SEVERITY_LABELS[occ.severity]}
                    </span>
                    {occ.impactHours > 0 && (
                      <>
                        <span>·</span>
                        <span className="font-mono text-zinc-800">{occ.impactHours}h impacto</span>
                      </>
                    )}
                    {occ.isFinalized && (
                      <>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1 text-zinc-500">
                          <Lock className="w-3 h-3" /> RDO Finalizado
                        </span>
                      </>
                    )}
                  </div>
                  <h3 className="mt-1.5 text-base font-bold text-zinc-900">{occ.title}</h3>
                  <p className="mt-1 text-sm text-zinc-700 whitespace-pre-line">{occ.description}</p>
                  {occ.actionTaken && (
                    <p className="mt-2 text-xs text-zinc-600">
                      <strong className="text-zinc-800">Tratativa:</strong> {occ.actionTaken}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {occ.status !== 'resolvida' ? (
                    <button
                      type="button"
                      onClick={() => updateStatus(occ, 'resolvida')}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Marcar Resolvida</span>
                    </button>
                  ) : (
                    <span className="text-xs font-semibold text-emerald-700">Resolvida</span>
                  )}
                  {!occ.isFinalized && (
                    <button
                      type="button"
                      onClick={() => removeOccurrence(occ.id)}
                      className="p-2 rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
