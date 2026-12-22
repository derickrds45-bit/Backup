import React, { useState } from 'react';
import { Building2, Check, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import { apiFetch, formatBRL, formatDateBR, todayISO } from '../lib/api';
import type { Worksite } from '../types/ava';

const STATUS_LABELS: Record<Worksite['status'], string> = {
  planejamento: 'Planejamento',
  em_andamento: 'Em andamento',
  pausada: 'Pausada',
  concluida: 'Concluída',
};

const EMPTY_FORM = {
  code: '',
  name: '',
  clientName: '',
  address: '',
  city: '',
  engineerName: '',
  startDate: todayISO(),
  expectedEndDate: '',
  budget: '0',
  status: 'em_andamento' as Worksite['status'],
  notes: '',
};

export const WorksitesView: React.FC = () => {
  const { data, refresh, notify, selectedWorksiteId, setSelectedWorksiteId } = useAvaData();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('todos');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const worksites = data?.worksites ?? [];
  const filtered = worksites.filter((w) => {
    const matchesStatus = statusFilter === 'todos' || w.status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      w.name.toLowerCase().includes(q) ||
      w.code.toLowerCase().includes(q) ||
      w.clientName.toLowerCase().includes(q) ||
      (w.city || '').toLowerCase().includes(q);
    return matchesStatus && matchesSearch;
  });

  const openCreate = () => {
    setEditingId(null);
    const nextNum = String(worksites.length + 1).padStart(3, '0');
    setForm({ ...EMPTY_FORM, code: `OBR-${nextNum}` });
    setShowForm(true);
  };

  const openEdit = (site: Worksite) => {
    setEditingId(site.id);
    setForm({
      code: site.code,
      name: site.name,
      clientName: site.clientName,
      address: site.address,
      city: site.city || '',
      engineerName: site.engineerName || '',
      startDate: site.startDate,
      expectedEndDate: site.expectedEndDate || '',
      budget: String(site.budget ?? 0),
      status: site.status,
      notes: site.notes || '',
    });
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.code.trim() || !form.name.trim() || !form.clientName.trim() || !form.address.trim()) {
      notify('error', 'Preencha código, nome da obra, cliente e endereço.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        budget: Number(form.budget) || 0,
      };
      if (editingId) {
        await apiFetch(`/api/worksites/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('success', 'Obra atualizada com sucesso.');
      } else {
        const created = await apiFetch<Worksite>('/api/worksites', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setSelectedWorksiteId(created.id);
        notify('success', 'Nova obra cadastrada.');
      }
      setShowForm(false);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao salvar obra.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiFetch(`/api/worksites/${id}`, { method: 'DELETE' });
      notify('success', 'Obra removida.');
      setConfirmDeleteId(null);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Não foi possível excluir a obra.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Obras Cadastradas</h1>
          <p className="text-sm text-zinc-500">
            Gerencie múltiplas obras simultâneas e selecione a obra ativa para apontamento.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Nova Obra</span>
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por código, obra, cliente ou cidade..."
            className="w-full min-h-[42px] rounded-lg border border-zinc-200 bg-white pl-9 pr-3 text-sm text-zinc-900 focus:border-amber-600 focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-200/70 overflow-x-auto">
          {(['todos', 'em_andamento', 'planejamento', 'pausada', 'concluida'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === st
                  ? 'bg-white text-zinc-900 shadow-xs'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              {st === 'todos' ? 'Todas' : STATUS_LABELS[st]}
            </button>
          ))}
        </div>
      </div>

      {/* Create/Edit Form */}
      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-zinc-300 bg-white p-6 space-y-4"
        >
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
            <h2 className="text-base font-semibold text-zinc-900">
              {editingId ? 'Editar Obra' : 'Cadastrar Nova Obra'}
            </h2>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Código *</label>
              <input
                type="text"
                required
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="OBR-001"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Nome da Obra *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Ex: Residencial Parque das Flores — Torre A"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Cliente / Contratante *</label>
              <input
                type="text"
                required
                value={form.clientName}
                onChange={(e) => setForm({ ...form, clientName: e.target.value })}
                placeholder="Nome do cliente"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Endereço *</label>
              <input
                type="text"
                required
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="Rua, número e bairro"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Cidade / UF</label>
              <input
                type="text"
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                placeholder="Ex: São Paulo / SP"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Engenheiro Responsável</label>
              <input
                type="text"
                value={form.engineerName}
                onChange={(e) => setForm({ ...form, engineerName: e.target.value })}
                placeholder="Nome e CREA"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Data de Início *</label>
              <input
                type="date"
                required
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Previsão de Término</label>
              <input
                type="date"
                value={form.expectedEndDate}
                onChange={(e) => setForm({ ...form, expectedEndDate: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Orçamento Previsto (R$)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.budget}
                onChange={(e) => setForm({ ...form, budget: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as Worksite['status'] })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm focus:border-amber-600 focus:outline-none"
              >
                {Object.entries(STATUS_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Observações Contratuais</label>
              <textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Detalhes de contrato, ART ou restrições de horário do canteiro..."
                className="w-full rounded-lg border border-zinc-300 p-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="min-h-[42px] rounded-lg border border-zinc-300 px-4 text-sm font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] rounded-lg bg-zinc-900 px-5 text-sm font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Salvando...' : editingId ? 'Salvar Alterações' : 'Cadastrar Obra'}
            </button>
          </div>
        </form>
      )}

      {/* List */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-zinc-200 bg-white p-10 text-center">
          <Building2 className="w-8 h-8 text-zinc-300 mx-auto" />
          <p className="mt-3 text-sm font-medium text-zinc-800">Nenhuma obra encontrada</p>
          <p className="mt-1 text-xs text-zinc-500">
            Cadastre uma nova obra ou ajuste os filtros de busca.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filtered.map((site) => {
            const isSelected = selectedWorksiteId === site.id;
            const teamCount = (data?.teams ?? []).filter((t) => t.worksiteId === site.id).length;
            const workerCount = (data?.workers ?? []).filter(
              (w) => w.worksiteId === site.id && w.status === 'ativo'
            ).length;
            const diaryCount = (data?.dailyDiaries ?? []).filter((d) => d.worksiteId === site.id).length;

            return (
              <article
                key={site.id}
                className={`rounded-xl border bg-white p-5 transition-colors ${
                  isSelected ? 'border-amber-600' : 'border-zinc-200'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-zinc-500 font-mono">
                      {site.code} ·{' '}
                      <span
                        className={
                          site.status === 'em_andamento'
                            ? 'text-emerald-700 font-semibold'
                            : site.status === 'pausada'
                              ? 'text-amber-700 font-semibold'
                              : 'text-zinc-600 font-medium'
                        }
                      >
                        {STATUS_LABELS[site.status]}
                      </span>
                    </div>
                    <h3 className="mt-1 text-base font-bold text-zinc-900 truncate">{site.name}</h3>
                    <p className="mt-0.5 text-xs text-zinc-600">
                      Cliente: {site.clientName}
                      {site.engineerName ? ` · Eng. ${site.engineerName}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEdit(site)}
                      title="Editar obra"
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    {confirmDeleteId === site.id ? (
                      <button
                        type="button"
                        onClick={() => handleDelete(site.id)}
                        className="min-h-[38px] px-2.5 rounded-lg bg-red-600 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer"
                      >
                        Confirmar
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(site.id)}
                        title="Excluir obra"
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                <p className="mt-2 text-xs text-zinc-500">
                  {site.address}
                  {site.city ? ` — ${site.city}` : ''}
                </p>

                <dl className="mt-4 pt-4 border-t border-zinc-100 grid grid-cols-3 gap-3 text-xs">
                  <div>
                    <dt className="text-zinc-500">Prazo</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-zinc-800">
                      {formatDateBR(site.startDate)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Orçamento</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-zinc-800">
                      {formatBRL(site.budget)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Operação</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-zinc-800">
                      {workerCount} func · {teamCount} eq · {diaryCount} RDO
                    </dd>
                  </div>
                </dl>

                <div className="mt-4 pt-3 border-t border-zinc-100 flex items-center justify-between">
                  <span className="text-xs text-zinc-500">
                    {isSelected ? 'Obra selecionada no painel' : 'Clique para operar nesta obra'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedWorksiteId(site.id)}
                    className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-amber-600 text-white'
                        : 'border border-zinc-300 text-zinc-800 hover:bg-zinc-50'
                    }`}
                  >
                    {isSelected && <Check className="w-3.5 h-3.5" />}
                    <span>{isSelected ? 'Ativa' : 'Selecionar Obra'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
