import React, { useMemo, useState } from 'react';
import { ArrowDownCircle, ArrowUpCircle, Download, Package, Plus, Trash2, X } from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import { apiFetch, downloadCSV, formatBRL, formatDateBR } from '../lib/api';

const CATEGORIES = [
  'Cimento e Argamassa',
  'Aço e Ferragem',
  'Agregados (Areia/Brita)',
  'Blocos e Tijolos',
  'Madeira e Formas',
  'Hidráulica',
  'Elétrica',
  'Acabamento',
  'EPI e Segurança',
  'Outros',
];

export const MaterialsView: React.FC = () => {
  const { data, selectedWorksiteId, selectedDate, submitOperational, refresh, notify } = useAvaData();
  const [showMatForm, setShowMatForm] = useState(false);
  const [showMoveForm, setShowMoveForm] = useState(false);
  const [saving, setSaving] = useState(false);

  const [matForm, setMatForm] = useState({
    code: '',
    name: '',
    category: CATEGORIES[0],
    unit: 'sc',
    currentStock: '0',
    minStock: '10',
    unitCost: '0',
    supplier: '',
  });

  const [moveForm, setMoveForm] = useState({
    materialId: '',
    date: selectedDate,
    type: 'entrada' as 'entrada' | 'saida' | 'ajuste',
    quantity: '',
    unitCost: '',
    documentRef: '',
    destination: '',
    notes: '',
  });

  const siteMaterials = useMemo(
    () =>
      (data?.materials ?? []).filter((m) =>
        selectedWorksiteId ? m.worksiteId === selectedWorksiteId : true
      ),
    [data?.materials, selectedWorksiteId]
  );

  const siteMovements = useMemo(
    () =>
      (data?.stockMovements ?? []).filter((m) =>
        selectedWorksiteId ? m.worksiteId === selectedWorksiteId : true
      ),
    [data?.stockMovements, selectedWorksiteId]
  );

  const matMap = new Map((data?.materials ?? []).map((m) => [m.id, m]));

  const createMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWorksiteId) {
      notify('error', 'Selecione uma obra ativa.');
      return;
    }
    setSaving(true);
    try {
      await apiFetch('/api/materials', {
        method: 'POST',
        body: JSON.stringify({
          worksiteId: selectedWorksiteId,
          code: matForm.code.trim(),
          name: matForm.name.trim(),
          category: matForm.category,
          unit: matForm.unit,
          currentStock: Number(matForm.currentStock) || 0,
          minStock: Number(matForm.minStock) || 0,
          unitCost: Number(matForm.unitCost) || 0,
          supplier: matForm.supplier.trim(),
        }),
      });
      notify('success', 'Material cadastrado no estoque.');
      setShowMatForm(false);
      setMatForm({ code: '', name: '', category: CATEGORIES[0], unit: 'sc', currentStock: '0', minStock: '10', unitCost: '0', supplier: '' });
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao cadastrar material.');
    } finally {
      setSaving(false);
    }
  };

  const createMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWorksiteId) {
      notify('error', 'Selecione uma obra ativa.');
      return;
    }
    const mat = matMap.get(Number(moveForm.materialId));
    if (!mat) {
      notify('error', 'Selecione um material.');
      return;
    }
    setSaving(true);
    try {
      await submitOperational(
        'stock_movement',
        '/api/stock-movements',
        {
          worksiteId: selectedWorksiteId,
          materialId: mat.id,
          date: moveForm.date || selectedDate,
          type: moveForm.type,
          quantity: Number(moveForm.quantity),
          unitCost: moveForm.unitCost ? Number(moveForm.unitCost) : undefined,
          documentRef: moveForm.documentRef.trim(),
          destination: moveForm.destination.trim(),
          notes: moveForm.notes.trim(),
        },
        `${moveForm.type.toUpperCase()} ${moveForm.quantity} ${mat.unit} ${mat.name}`
      );
      notify('success', 'Movimentação de estoque registrada.');
      setShowMoveForm(false);
      setMoveForm({
        materialId: '',
        date: selectedDate,
        type: 'entrada',
        quantity: '',
        unitCost: '',
        documentRef: '',
        destination: '',
        notes: '',
      });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro na movimentação.');
    } finally {
      setSaving(false);
    }
  };

  const deleteMaterial = async (id: number) => {
    try {
      await apiFetch(`/api/materials/${id}`, { method: 'DELETE' });
      notify('success', 'Material removido.');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao excluir material.');
    }
  };

  const exportStockCSV = () => {
    const headers = ['Código', 'Material', 'Categoria', 'Saldo', 'Unidade', 'Mínimo', 'Custo Unit. (R$)', 'Valor Total (R$)', 'Fornecedor'];
    const rows = siteMaterials.map((m) => [
      m.code || '',
      m.name,
      m.category,
      m.currentStock,
      m.unit,
      m.minStock,
      m.unitCost,
      (m.currentStock * m.unitCost).toFixed(2),
      m.supplier || '',
    ]);
    downloadCSV(`estoque_ava_${selectedDate}.csv`, headers, rows);
  };

  const totalInventoryValue = siteMaterials.reduce(
    (s, m) => s + m.currentStock * m.unitCost,
    0
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Materiais e Estoque</h1>
          <p className="text-sm text-zinc-500">
            Controle de almoxarifado de obra com saldo auditável, custo unitário e alertas de reposição.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={exportStockCSV}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => setShowMatForm(true)}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Novo Material</span>
          </button>
          <button
            type="button"
            disabled={siteMaterials.length === 0}
            onClick={() => {
              setMoveForm((f) => ({
                ...f,
                date: selectedDate,
                materialId: f.materialId || String(siteMaterials[0]?.id || ''),
              }));
              setShowMoveForm(true);
            }}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
          >
            <span>Movimentar Estoque</span>
          </button>
        </div>
      </div>

      {/* Forms */}
      {showMatForm && (
        <form onSubmit={createMaterial} className="rounded-xl border border-zinc-300 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
            <h2 className="text-base font-semibold text-zinc-900">Cadastrar Insumo / Material</h2>
            <button type="button" onClick={() => setShowMatForm(false)} className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Código</label>
              <input type="text" value={matForm.code} onChange={(e) => setMatForm({ ...matForm, code: e.target.value })} placeholder="MAT-01" className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Descrição do Material *</label>
              <input type="text" required value={matForm.name} onChange={(e) => setMatForm({ ...matForm, name: e.target.value })} placeholder="Ex: Cimento CP II-E-32 50kg" className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Categoria</label>
              <select value={matForm.category} onChange={(e) => setMatForm({ ...matForm, category: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm">
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Unidade</label>
              <select value={matForm.unit} onChange={(e) => setMatForm({ ...matForm, unit: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm">
                {['sc', 'kg', 'm³', 'm²', 'm', 'un', 'barra', 'l', 'cx', 'milheiro'].map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Saldo Inicial</label>
              <input type="number" min="0" step="0.01" value={matForm.currentStock} onChange={(e) => setMatForm({ ...matForm, currentStock: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Estoque Mínimo</label>
              <input type="number" min="0" step="0.01" value={matForm.minStock} onChange={(e) => setMatForm({ ...matForm, minStock: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Custo Unitário (R$)</label>
              <input type="number" min="0" step="0.01" value={matForm.unitCost} onChange={(e) => setMatForm({ ...matForm, unitCost: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Fornecedor Principal</label>
              <input type="text" value={matForm.supplier} onChange={(e) => setMatForm({ ...matForm, supplier: e.target.value })} placeholder="Nome da loja / distribuidora" className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowMatForm(false)} className="min-h-[42px] rounded-lg border border-zinc-300 px-4 text-sm text-zinc-700 cursor-pointer">Cancelar</button>
            <button type="submit" disabled={saving} className="min-h-[42px] rounded-lg bg-zinc-900 px-5 text-sm font-semibold text-white cursor-pointer">{saving ? 'Salvando...' : 'Cadastrar'}</button>
          </div>
        </form>
      )}

      {showMoveForm && (
        <form onSubmit={createMovement} className="rounded-xl border border-zinc-300 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
            <h2 className="text-base font-semibold text-zinc-900">Movimentar Estoque (Entrada / Saída / Ajuste)</h2>
            <button type="button" onClick={() => setShowMoveForm(false)} className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Material *</label>
              <select required value={moveForm.materialId} onChange={(e) => setMoveForm({ ...moveForm, materialId: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm">
                <option value="">Selecione o insumo</option>
                {siteMaterials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} (Saldo atual: {m.currentStock} {m.unit})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Tipo *</label>
              <select value={moveForm.type} onChange={(e) => setMoveForm({ ...moveForm, type: e.target.value as 'entrada' | 'saida' | 'ajuste' })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm">
                <option value="entrada">Entrada (Compra / Entrega)</option>
                <option value="saida">Saída (Consumo na Obra)</option>
                <option value="ajuste">Ajuste de Inventário (Novo Saldo)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Data *</label>
              <input type="date" required value={moveForm.date} onChange={(e) => setMoveForm({ ...moveForm, date: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Quantidade *</label>
              <input type="number" required min="0.01" step="0.01" value={moveForm.quantity} onChange={(e) => setMoveForm({ ...moveForm, quantity: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">NF / Requisição</label>
              <input type="text" value={moveForm.documentRef} onChange={(e) => setMoveForm({ ...moveForm, documentRef: e.target.value })} placeholder="Ex: NF 14820" className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Destino / Frente</label>
              <input type="text" value={moveForm.destination} onChange={(e) => setMoveForm({ ...moveForm, destination: e.target.value })} placeholder="Ex: Betoneira / Laje 1º Pav" className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Novo Custo Unit. (opcional)</label>
              <input type="number" min="0" step="0.01" value={moveForm.unitCost} onChange={(e) => setMoveForm({ ...moveForm, unitCost: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Observações</label>
              <input type="text" value={moveForm.notes} onChange={(e) => setMoveForm({ ...moveForm, notes: e.target.value })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowMoveForm(false)} className="min-h-[42px] rounded-lg border border-zinc-300 px-4 text-sm text-zinc-700 cursor-pointer">Cancelar</button>
            <button type="submit" disabled={saving} className="min-h-[42px] rounded-lg bg-amber-600 px-5 text-sm font-semibold text-white cursor-pointer">{saving ? 'Registrando...' : 'Confirmar Movimentação'}</button>
          </div>
        </form>
      )}

      {/* Inventory Table */}
      <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
          <h2 className="text-sm font-semibold text-zinc-900">Posição de Estoque ({siteMaterials.length})</h2>
          <span className="text-xs font-mono tabular-nums font-semibold text-zinc-800">
            Valor em estoque: {formatBRL(totalInventoryValue)}
          </span>
        </div>
        {siteMaterials.length === 0 ? (
          <div className="p-10 text-center">
            <Package className="w-8 h-8 text-zinc-300 mx-auto" />
            <p className="mt-3 text-sm font-medium text-zinc-800">Nenhum material cadastrado</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50/70 text-xs font-medium text-zinc-500">
                  <th className="px-4 py-3">Material</th>
                  <th className="px-4 py-3">Categoria</th>
                  <th className="px-4 py-3 text-right">Saldo Atual</th>
                  <th className="px-4 py-3 text-right">Mínimo</th>
                  <th className="px-4 py-3 text-right">Valor Total</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {siteMaterials.map((mat) => {
                  const low = mat.currentStock <= mat.minStock;
                  return (
                    <tr key={mat.id} className="hover:bg-zinc-50/60">
                      <td className="px-4 py-3">
                        <div className="font-medium text-zinc-900">{mat.name}</div>
                        <div className="text-xs text-zinc-500">
                          {mat.code ? `${mat.code} · ` : ''}{mat.supplier || 'Fornecedor não informado'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-zinc-600">{mat.category}</td>
                      <td className={`px-4 py-3 text-right font-mono tabular-nums font-semibold ${low ? 'text-red-700' : 'text-zinc-900'}`}>
                        {mat.currentStock} {mat.unit}
                        {low && <div className="text-[11px] font-sans font-medium text-red-600">Repor estoque</div>}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-zinc-500">
                        {mat.minStock} {mat.unit}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-zinc-800">
                        {formatBRL(mat.currentStock * mat.unitCost)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button type="button" onClick={() => deleteMaterial(mat.id)} className="p-2 rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Movements Log */}
      <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-100">
          <h2 className="text-sm font-semibold text-zinc-900">Últimas Movimentações ({siteMovements.length})</h2>
        </div>
        {siteMovements.length === 0 ? (
          <div className="p-6 text-sm text-zinc-500">Nenhuma movimentação registrada.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50/70 text-xs font-medium text-zinc-500">
                  <th className="px-4 py-3">Data</th>
                  <th className="px-4 py-3">Material / Doc.</th>
                  <th className="px-4 py-3">Tipo / Destino</th>
                  <th className="px-4 py-3 text-right">Qtd.</th>
                  <th className="px-4 py-3 text-right">Saldo Após</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {siteMovements.slice(0, 25).map((mv) => {
                  const mat = matMap.get(mv.materialId);
                  return (
                    <tr key={mv.id}>
                      <td className="px-4 py-3 font-mono text-xs text-zinc-600">{formatDateBR(mv.date)}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-zinc-900">{mat?.name || 'Material'}</div>
                        <div className="text-xs text-zinc-500 font-mono">{mv.documentRef || 'Sem doc.'}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span className={`inline-flex items-center gap-1 font-semibold ${mv.type === 'entrada' ? 'text-emerald-700' : mv.type === 'saida' ? 'text-amber-700' : 'text-zinc-700'}`}>
                          {mv.type === 'entrada' ? <ArrowDownCircle className="w-3.5 h-3.5" /> : <ArrowUpCircle className="w-3.5 h-3.5" />}
                          {mv.type === 'entrada' ? 'Entrada' : mv.type === 'saida' ? 'Saída' : 'Ajuste'}
                        </span>
                        {mv.destination && <span className="text-zinc-500"> · {mv.destination}</span>}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-zinc-900">
                        {mv.type === 'saida' ? '-' : '+'}{mv.quantity} {mat?.unit || ''}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-zinc-600">
                        {mv.balanceAfter} {mat?.unit || ''}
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
