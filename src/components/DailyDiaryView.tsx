import React, { useMemo, useState } from 'react';
import {
  FileText,
  Lock,
  Plus,
  Printer,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import { apiFetch, formatDateBR } from '../lib/api';
import type { DailyDiary } from '../types/ava';

const WEATHER_LABELS: Record<DailyDiary['weatherMorning'], string> = {
  ensolarado: 'Ensolarado',
  nublado: 'Nublado',
  chuvoso: 'Chuvoso',
  chuva_forte: 'Chuva Forte',
};

const CONDITION_LABELS: Record<DailyDiary['workCondition'], string> = {
  praticavel: 'Praticável',
  parcialmente_impraticavel: 'Parcialmente Impraticável',
  impraticavel: 'Impraticável',
};

export const DailyDiaryView: React.FC = () => {
  const { data, selectedWorksiteId, selectedDate, submitOperational, refresh, notify } = useAvaData();
  const [showForm, setShowForm] = useState(false);
  const [viewingDiary, setViewingDiary] = useState<DailyDiary | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    date: selectedDate,
    weatherMorning: 'ensolarado' as DailyDiary['weatherMorning'],
    weatherAfternoon: 'ensolarado' as DailyDiary['weatherAfternoon'],
    workCondition: 'praticavel' as DailyDiary['workCondition'],
    summary: '',
    executedServices: '',
    observations: '',
  });

  const activeSite = (data?.worksites ?? []).find((w) => w.id === selectedWorksiteId) || null;
  const worksiteMap = new Map((data?.worksites ?? []).map((w) => [w.id, w]));

  const diaries = useMemo(
    () =>
      (data?.dailyDiaries ?? []).filter((d) =>
        selectedWorksiteId ? d.worksiteId === selectedWorksiteId : true
      ),
    [data?.dailyDiaries, selectedWorksiteId]
  );

  // Live consolidation preview for the selected form date
  const dayPreview = useMemo(() => {
    if (!data || !selectedWorksiteId) {
      return { present: 0, totalHours: 0, prods: [], occs: [] };
    }
    const atts = data.attendanceRecords.filter(
      (a) => a.worksiteId === selectedWorksiteId && a.date === form.date
    );
    const present = atts.filter((a) => a.status === 'presente' || a.status === 'meio_periodo').length;
    const totalHours = atts.reduce((s, a) => s + a.regularHours + a.overtimeHours, 0);
    const prods = data.productionLogs.filter(
      (p) => p.worksiteId === selectedWorksiteId && p.date === form.date
    );
    const occs = data.occurrences.filter(
      (o) => o.worksiteId === selectedWorksiteId && o.date === form.date
    );
    return { present, totalHours, prods, occs };
  }, [data, selectedWorksiteId, form.date]);

  const handleAiDraft = async () => {
    if (!selectedWorksiteId) {
      notify('error', 'Selecione uma obra ativa.');
      return;
    }
    setAiLoading(true);
    try {
      const draft = await apiFetch<{
        summary: string;
        executedServices: string;
        observations: string;
      }>('/api/ai/diary-draft', {
        method: 'POST',
        body: JSON.stringify({
          worksiteId: selectedWorksiteId,
          date: form.date,
          weatherMorning: form.weatherMorning,
          weatherAfternoon: form.weatherAfternoon,
          workCondition: form.workCondition,
        }),
      });
      setForm((prev) => ({
        ...prev,
        summary: draft.summary || prev.summary,
        executedServices: draft.executedServices || prev.executedServices,
        observations: draft.observations || prev.observations,
      }));
      notify('success', 'Texto técnico do RDO gerado a partir dos apontamentos reais do dia.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao gerar rascunho com IA.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSaveDiary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWorksiteId) {
      notify('error', 'Selecione uma obra ativa.');
      return;
    }
    setSaving(true);
    try {
      await submitOperational(
        'diary',
        '/api/diaries',
        {
          worksiteId: selectedWorksiteId,
          ...form,
        },
        `RDO ${activeSite?.code || ''} (${form.date})`
      );
      notify('success', 'Diário de Obra salvo como rascunho.');
      setShowForm(false);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao salvar RDO.');
    } finally {
      setSaving(false);
    }
  };

  const handleFinalize = async (diary: DailyDiary) => {
    setSaving(true);
    try {
      const updated = await apiFetch<DailyDiary>(`/api/diaries/${diary.id}/finalize`, {
        method: 'POST',
      });
      notify(
        'success',
        `RDO #${diary.diaryNumber} finalizado! Ponto, produção e ocorrências de ${formatDateBR(diary.date)} foram bloqueados para preservação histórica.`
      );
      if (viewingDiary?.id === diary.id) setViewingDiary(updated);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao finalizar RDO.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDraft = async (id: number) => {
    try {
      await apiFetch(`/api/diaries/${id}`, { method: 'DELETE' });
      notify('success', 'Rascunho de RDO excluído.');
      if (viewingDiary?.id === id) setViewingDiary(null);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Não foi possível excluir.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Diário de Obra (RDO)</h1>
          <p className="text-sm text-zinc-500">
            Relatório Diário de Obra oficial com consolidação automática, redação assistida por IA e bloqueio de histórico.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setForm((f) => ({ ...f, date: selectedDate, summary: '', executedServices: '', observations: '' }));
            setViewingDiary(null);
            setShowForm(true);
          }}
          className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 text-sm font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Novo RDO</span>
        </button>
      </div>

      {/* Create RDO Form */}
      {showForm && (
        <form onSubmit={handleSaveDiary} className="rounded-xl border border-zinc-300 bg-white p-6 space-y-5 no-print">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
            <div>
              <h2 className="text-base font-semibold text-zinc-900">
                Emitir Diário de Obra — {activeSite?.name || 'Selecione uma obra'}
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5 font-mono tabular-nums">
                Consolidado em {formatDateBR(form.date)}: {dayPreview.present} presentes · {dayPreview.totalHours.toFixed(1)}h trabalhadas · {dayPreview.prods.length} lanç. produção · {dayPreview.occs.length} ocorrência(s)
              </p>
            </div>
            <button type="button" onClick={() => setShowForm(false)} className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Data do RDO *</label>
              <input
                type="date"
                required
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Clima Manhã</label>
              <select
                value={form.weatherMorning}
                onChange={(e) => setForm({ ...form, weatherMorning: e.target.value as DailyDiary['weatherMorning'] })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm"
              >
                {Object.entries(WEATHER_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Clima Tarde</label>
              <select
                value={form.weatherAfternoon}
                onChange={(e) => setForm({ ...form, weatherAfternoon: e.target.value as DailyDiary['weatherAfternoon'] })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm"
              >
                {Object.entries(WEATHER_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Condição do Canteiro</label>
              <select
                value={form.workCondition}
                onChange={(e) => setForm({ ...form, workCondition: e.target.value as DailyDiary['workCondition'] })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm"
              >
                {Object.entries(CONDITION_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg bg-zinc-50 border border-zinc-200 px-4 py-3">
            <div className="text-xs text-zinc-600">
              Preencha manualmente ou consolide automaticamente os apontamentos reais do dia com IA.
            </div>
            <button
              type="button"
              disabled={aiLoading}
              onClick={handleAiDraft}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>{aiLoading ? 'Redigindo...' : 'Gerar Texto com IA'}</span>
            </button>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Resumo Geral do Dia *</label>
              <textarea
                required
                rows={3}
                value={form.summary}
                onChange={(e) => setForm({ ...form, summary: e.target.value })}
                placeholder="Descreva o andamento geral da obra nesta jornada..."
                className="w-full rounded-lg border border-zinc-300 p-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Serviços Executados</label>
              <textarea
                rows={4}
                value={form.executedServices}
                onChange={(e) => setForm({ ...form, executedServices: e.target.value })}
                placeholder="Relação de serviços e frentes executadas..."
                className="w-full rounded-lg border border-zinc-300 p-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Observações Técnicas / Visitas / Fiscalização</label>
              <textarea
                rows={3}
                value={form.observations}
                onChange={(e) => setForm({ ...form, observations: e.target.value })}
                placeholder="Pendências, solicitações de material, visitas técnicas..."
                className="w-full rounded-lg border border-zinc-300 p-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="min-h-[42px] rounded-lg border border-zinc-300 px-4 text-sm text-zinc-700 cursor-pointer">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="min-h-[42px] rounded-lg bg-amber-600 px-5 text-sm font-semibold text-white hover:bg-amber-700 cursor-pointer">
              {saving ? 'Salvando...' : 'Salvar Rascunho do RDO'}
            </button>
          </div>
        </form>
      )}

      {/* Printable Official RDO Document View */}
      {viewingDiary && (
        <section className="rounded-xl border border-zinc-300 bg-white p-6 sm:p-8 print-full">
          <div className="flex items-start justify-between gap-4 pb-5 border-b border-zinc-200">
            <div className="flex items-center gap-3.5">
              <img
                src="/assets/aistudio/IMG_8426_1452090c.jpeg"
                alt="AVA Construções"
                className="w-12 h-12 rounded-full object-cover border border-zinc-300"
              />
              <div>
                <div className="text-xs font-semibold tracking-wider text-zinc-500 uppercase">
                  AVA Construções · Relatório Diário de Obra
                </div>
                <h2 className="text-xl font-bold text-zinc-900">
                  RDO #{viewingDiary.diaryNumber} — {formatDateBR(viewingDiary.date)}
                </h2>
                <p className="text-xs text-zinc-600">
                  {worksiteMap.get(viewingDiary.worksiteId)?.code} · {worksiteMap.get(viewingDiary.worksiteId)?.name}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>Imprimir / PDF</span>
              </button>
              {viewingDiary.status === 'rascunho' && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleFinalize(viewingDiary)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  <span>Finalizar e Bloquear</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewingDiary(null)}
                className="p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-b border-zinc-100 text-xs">
            <div>
              <dt className="text-zinc-500">Clima (Manhã / Tarde)</dt>
              <dd className="mt-0.5 font-semibold text-zinc-900">
                {WEATHER_LABELS[viewingDiary.weatherMorning]} / {WEATHER_LABELS[viewingDiary.weatherAfternoon]}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500">Condição de Trabalho</dt>
              <dd className="mt-0.5 font-semibold text-zinc-900">
                {CONDITION_LABELS[viewingDiary.workCondition]}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500">Efetivo / Horas</dt>
              <dd className="mt-0.5 font-mono tabular-nums font-semibold text-zinc-900">
                {viewingDiary.presentCountSnapshot} presentes · {viewingDiary.totalHoursSnapshot.toFixed(1)}h
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500">Situação do Documento</dt>
              <dd className="mt-0.5 font-semibold text-zinc-900">
                {viewingDiary.status === 'finalizado' ? 'Finalizado e Preservado' : 'Rascunho'}
              </dd>
            </div>
          </dl>

          <div className="mt-5 space-y-4 text-sm">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Resumo Geral</h3>
              <p className="mt-1 text-zinc-800 whitespace-pre-line leading-relaxed">{viewingDiary.summary}</p>
            </div>
            {viewingDiary.executedServices && (
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Serviços Executados</h3>
                <p className="mt-1 text-zinc-800 whitespace-pre-line leading-relaxed">{viewingDiary.executedServices}</p>
              </div>
            )}
            {viewingDiary.observations && (
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Observações Técnicas</h3>
                <p className="mt-1 text-zinc-800 whitespace-pre-line leading-relaxed">{viewingDiary.observations}</p>
              </div>
            )}
          </div>

          <div className="mt-8 pt-6 border-t border-zinc-200 grid grid-cols-2 gap-8 text-xs text-zinc-500">
            <div className="pt-6 border-t border-zinc-300">
              Assinatura do Apontador / Responsável AVA Construções
            </div>
            <div className="pt-6 border-t border-zinc-300">
              Visto Engenharia / Fiscalização
            </div>
          </div>
        </section>
      )}

      {/* List of RDOs */}
      <div className="rounded-xl border border-zinc-200 bg-white overflow-hidden no-print">
        {diaries.length === 0 ? (
          <div className="p-10 text-center">
            <FileText className="w-8 h-8 text-zinc-300 mx-auto" />
            <p className="mt-3 text-sm font-medium text-zinc-800">Nenhum Diário de Obra emitido</p>
            <p className="mt-1 text-xs text-zinc-500">
              Clique em &ldquo;Novo RDO&rdquo; para consolidar o expediente do dia.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-100">
            {diaries.map((d) => (
              <div key={d.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-zinc-50/60">
                <div className="min-w-0">
                  <div className="text-xs text-zinc-500 flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-semibold text-zinc-900">RDO #{d.diaryNumber}</span>
                    <span>·</span>
                    <span className="font-mono">{formatDateBR(d.date)}</span>
                    <span>·</span>
                    <span>{worksiteMap.get(d.worksiteId)?.name || 'Obra'}</span>
                    <span>·</span>
                    <span className={d.status === 'finalizado' ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-medium'}>
                      {d.status === 'finalizado' ? 'Finalizado' : 'Rascunho'}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-zinc-800 line-clamp-2">{d.summary}</p>
                  <p className="mt-1 text-xs font-mono tabular-nums text-zinc-500">
                    {d.presentCountSnapshot} presentes · {d.totalHoursSnapshot.toFixed(1)}h · {d.occurrencesCountSnapshot} ocorr. · Clima {WEATHER_LABELS[d.weatherMorning]}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setShowForm(false);
                      setViewingDiary(d);
                    }}
                    className="min-h-[38px] rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 cursor-pointer"
                  >
                    Abrir / Imprimir
                  </button>
                  {d.status === 'rascunho' && (
                    <>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleFinalize(d)}
                        className="min-h-[38px] inline-flex items-center gap-1 rounded-lg bg-zinc-900 px-3 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer"
                      >
                        <Lock className="w-3.5 h-3.5 text-amber-400" />
                        <span>Finalizar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteDraft(d.id)}
                        className="p-2 rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
