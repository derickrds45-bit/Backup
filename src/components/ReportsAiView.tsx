import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Printer, Send, Sparkles } from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import { apiFetch, downloadCSV, formatDateBR } from '../lib/api';
import type { WarehouseCategory } from '../types/ava';

const CATEGORY_LABELS: Record<WarehouseCategory, string> = {
  ferramenta_eletrica: 'Ferr. Elétricas',
  ferramenta_manual: 'Ferr. Manuais',
  medicao: 'Medição',
  epi: 'EPIs',
  acessorio: 'Acessórios',
};

const STATUS_LABELS: Record<string, string> = {
  retirado: 'Em uso (Torre)',
  devolvido_ok: 'Devolvido OK',
  devolvido_avaria: 'Devolvido c/ Avaria',
  nao_devolvido: 'Não devolvido',
  consumido_epi: 'Saída EPI',
};

export const ReportsAiView: React.FC = () => {
  const { data, selectedWorksiteId, notify } = useAvaData();
  const [question, setQuestion] = useState('');
  const [aiResponse, setAiResponse] = useState<string>('');
  const [aiLoading, setAiLoading] = useState(false);

  const activeSite = (data?.worksites ?? []).find((w) => w.id === selectedWorksiteId) || null;

  const scoped = useMemo(() => {
    if (!data) {
      return {
        items: [],
        units: [],
        checkouts: [],
        equips: [],
        workers: [],
      };
    }
    const f = <T extends { worksiteId?: number | null }>(arr: T[]) =>
      selectedWorksiteId ? arr.filter((i) => !i.worksiteId || i.worksiteId === selectedWorksiteId) : arr;
    return {
      items: f(data.warehouseItems),
      units: f(data.warehouseItemUnits),
      checkouts: f(data.toolCheckouts),
      equips: selectedWorksiteId
        ? data.equipment.filter((e) => e.worksiteId === selectedWorksiteId)
        : data.equipment,
      workers: selectedWorksiteId
        ? data.workers.filter((w) => w.status === 'ativo' && (!w.worksiteId || w.worksiteId === selectedWorksiteId))
        : data.workers.filter((w) => w.status === 'ativo'),
    };
  }, [data, selectedWorksiteId]);

  const checkoutsByDay = useMemo(() => {
    const map = new Map<string, { date: string; devolvidos: number; pendentes: number; epis: number }>();
    for (const c of scoped.checkouts) {
      const dateKey = c.date;
      const cur = map.get(dateKey) || {
        date: formatDateBR(dateKey).slice(0, 5),
        devolvidos: 0,
        pendentes: 0,
        epis: 0,
      };
      if (c.status === 'consumido_epi') {
        cur.epis += c.quantity;
      } else {
        const ret = Math.min(c.quantity, c.returnedQty || 0);
        const pend = Math.max(0, c.quantity - ret);
        cur.devolvidos += ret;
        cur.pendentes += pend;
      }
      map.set(dateKey, cur);
    }
    return Array.from(map.entries())
      .sort(([d1], [d2]) => d1.localeCompare(d2))
      .slice(-14)
      .map(([, v]) => v);
  }, [scoped.checkouts]);

  const stockByCategory = useMemo(() => {
    const map = new Map<WarehouseCategory, { name: string; disponivel: number; emprestado: number }>();
    for (const item of scoped.items) {
      const key = item.category;
      const cur = map.get(key) || {
        name: CATEGORY_LABELS[key] || key,
        disponivel: 0,
        emprestado: 0,
      };
      cur.disponivel += Math.max(0, item.availableQty);
      cur.emprestado += Math.max(0, item.totalQty - item.availableQty);
      map.set(key, cur);
    }
    return Array.from(map.values());
  }, [scoped.items]);

  const kpis = useMemo(() => {
    const lowStockCount = scoped.items.filter((i) => i.availableQty <= i.minQty).length;
    const epiStockTotal = scoped.items
      .filter((i) => i.category === 'epi')
      .reduce((s, i) => s + i.availableQty, 0);
    const epiDispatchedTotal = scoped.checkouts
      .filter((c) => c.status === 'consumido_epi')
      .reduce((s, c) => s + c.quantity, 0);
    const pendingCheckouts = scoped.checkouts.filter(
      (c) => c.status === 'retirado' || c.status === 'nao_devolvido'
    );
    const pendingUnits = pendingCheckouts.reduce(
      (s, c) => s + Math.max(0, c.quantity - (c.returnedQty || 0)),
      0
    );
    const equipsMaintenance = scoped.equips.filter((e) => e.status === 'manutencao').length;

    return {
      lowStockCount,
      epiStockTotal,
      epiDispatchedTotal,
      pendingUnits,
      pendingLoansCount: pendingCheckouts.length,
      equipsMaintenance,
    };
  }, [scoped]);

  const runAnalysis = async (customQuestion?: string) => {
    setAiLoading(true);
    try {
      const res = await apiFetch<{ analysis: string }>('/api/ai/analyze', {
        method: 'POST',
        body: JSON.stringify({
          worksiteId: selectedWorksiteId,
          question: customQuestion || undefined,
        }),
      });
      setAiResponse(res.analysis);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao consultar análise de IA.');
    } finally {
      setAiLoading(false);
    }
  };

  const exportWarehouseStockCSV = () => {
    const headers = [
      'Item',
      'Categoria',
      'Controle',
      'Unidade',
      'Qtd Total',
      'Disponível',
      'Em Uso / Saída',
      'Estoque Mínimo',
      'Status',
      'Observações',
    ];
    const rows = scoped.items.map((item) => [
      item.name,
      CATEGORY_LABELS[item.category] || item.category,
      item.trackingMode === 'numerado' ? 'Numerado' : 'Quantidade',
      item.unit,
      item.totalQty,
      item.availableQty,
      Math.max(0, item.totalQty - item.availableQty),
      item.minQty,
      item.availableQty <= item.minQty ? 'Abaixo do mínimo' : 'Normal',
      item.notes || '',
    ]);
    downloadCSV(`almoxarifado_saldo_${activeSite?.code || 'geral'}.csv`, headers, rows);
  };

  const exportCheckoutsCSV = () => {
    const workerMap = new Map((data?.workers ?? []).map((w) => [w.id, w.fullName]));
    const itemMap = new Map((data?.warehouseItems ?? []).map((i) => [i.id, i]));
    const unitMap = new Map((data?.warehouseItemUnits ?? []).map((u) => [u.id, u.unitCode]));

    const headers = [
      'Data',
      'Funcionário',
      'Torre / Local',
      'Item',
      'Categoria',
      'Código Unidade',
      'Qtd Retirada',
      'Qtd Devolvida',
      'Pendente',
      'Status',
      'Observações',
    ];
    const rows = scoped.checkouts.map((c) => {
      const item = itemMap.get(c.itemId);
      const returned = c.status === 'consumido_epi' ? 0 : c.returnedQty || 0;
      const pending = c.status === 'consumido_epi' ? 0 : Math.max(0, c.quantity - returned);
      return [
        c.date,
        workerMap.get(c.workerId) || `#${c.workerId}`,
        c.tower,
        item?.name || `#${c.itemId}`,
        item ? CATEGORY_LABELS[item.category] || item.category : '',
        c.unitId ? unitMap.get(c.unitId) || '' : '',
        c.quantity,
        returned,
        pending,
        STATUS_LABELS[c.status] || c.status,
        c.damageNote || c.notes || '',
      ];
    });
    downloadCSV(`movimentacoes_almoxarifado_${activeSite?.code || 'geral'}.csv`, headers, rows);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Relatórios, Indicadores e IA</h1>
          <p className="text-sm text-zinc-500">
            {activeSite ? `${activeSite.code} · ${activeSite.name}` : 'Consolidado de todas as obras'} — Indicadores de almoxarifado, ferramentas, EPIs e equipamentos.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={exportWarehouseStockCSV}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV Saldo Almoxarifado</span>
          </button>
          <button
            type="button"
            onClick={exportCheckoutsCSV}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV Retiradas &amp; EPIs</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-amber-400" />
            <span>Imprimir Relatório</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <div className="text-xs text-zinc-500">Ferramentas em Uso (Torre)</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-zinc-900">
            {kpis.pendingUnits}
          </div>
          <div className="text-xs text-amber-700 font-mono tabular-nums">
            {kpis.pendingLoansCount} registro(s) em aberto
          </div>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <div className="text-xs text-zinc-500">Saldo de EPIs em Estoque</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-zinc-900">
            {kpis.epiStockTotal}
          </div>
          <div className="text-xs text-zinc-500 font-mono tabular-nums">
            {kpis.epiDispatchedTotal} entregue(s) no histórico
          </div>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <div className="text-xs text-zinc-500">Itens no Almoxarifado</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-zinc-900">
            {scoped.items.length}
          </div>
          <div className={`text-xs font-mono tabular-nums ${kpis.lowStockCount > 0 ? 'text-red-700' : 'text-zinc-500'}`}>
            {kpis.lowStockCount} abaixo do mínimo
          </div>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <div className="text-xs text-zinc-500">Equipamentos &amp; Equipe</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-zinc-900">
            {scoped.equips.length} equip. · {scoped.workers.length} Colab.
          </div>
          <div className="text-xs text-zinc-500 font-mono tabular-nums">
            {kpis.equipsMaintenance} em manutenção
          </div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-zinc-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-zinc-900 mb-4">
            Movimentações por Dia (Devolvidos, Pendentes e EPIs)
          </h2>
          {checkoutsByDay.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-zinc-500">
              Registre retiradas no Almoxarifado para visualizar o histórico diário.
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={checkoutsByDay}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e4e4e7" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#52525b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#52525b' }} />
                  <Tooltip />
                  <Bar dataKey="devolvidos" name="Devolvidos" stackId="a" fill="#10b981" />
                  <Bar dataKey="pendentes" name="Em Uso / Pendente" stackId="a" fill="#d97706" />
                  <Bar dataKey="epis" name="EPIs Entregues" stackId="a" fill="#18181b" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-zinc-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-zinc-900 mb-4">
            Saldo do Almoxarifado por Categoria
          </h2>
          {stockByCategory.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-zinc-500">
              Cadastre ferramentas e EPIs no Almoxarifado para acompanhar o saldo.
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stockByCategory} layout="vertical" margin={{ left: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e4e4e7" />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#52525b' }} />
                  <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 11, fill: '#27272a' }} />
                  <Tooltip />
                  <Bar dataKey="disponivel" name="Disponível" stackId="s" fill="#18181b" />
                  <Bar dataKey="emprestado" name="Em Uso / Saída" stackId="s" fill="#d97706" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>

      {/* AI Analysis Panel */}
      <section className="rounded-xl border border-zinc-800 bg-[#14171A] text-zinc-100 p-6 space-y-4 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-amber-400 text-xs font-semibold uppercase tracking-wider">
              <Sparkles className="w-4 h-4" />
              <span>Inteligência Artificial Operacional</span>
            </div>
            <h2 className="mt-1 text-lg font-bold text-white">
              Diagnóstico Técnico Baseado em Dados Reais
            </h2>
          </div>
          <button
            type="button"
            disabled={aiLoading}
            onClick={() => runAnalysis()}
            className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 text-sm font-semibold text-white hover:bg-amber-500 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>{aiLoading ? 'Analisando...' : 'Gerar Diagnóstico Executivo'}</span>
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (question.trim()) runAnalysis(question.trim());
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Faça uma pergunta sobre o almoxarifado (ex: quais EPIs ou ferramentas precisam de reposição?)..."
            className="flex-1 min-h-[44px] rounded-lg border border-zinc-700 bg-zinc-900/90 px-3.5 text-sm text-white placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={aiLoading || !question.trim()}
            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-4 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span>Perguntar</span>
          </button>
        </form>

        {aiResponse && (
          <div className="rounded-lg border border-zinc-700/80 bg-zinc-900/70 p-4 text-sm text-zinc-200 whitespace-pre-line leading-relaxed">
            {aiResponse}
          </div>
        )}
      </section>
    </div>
  );
};
