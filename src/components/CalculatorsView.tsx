import React, { useMemo, useState } from 'react';
import { Calculator, Save, Trash2 } from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import { apiFetch, formatDateBR } from '../lib/api';
import {
  calcConcrete,
  calcExcavation,
  calcMasonry,
  calcMortar,
  calcPaint,
  calcSteel,
  type ConcreteInput,
  type MasonryInput,
  type MortarInput,
  type SteelInput,
} from '../server/calculations';

type CalcTab = 'concreto' | 'alvenaria' | 'argamassa' | 'aco' | 'pintura' | 'escavacao';

const TABS: Array<{ id: CalcTab; label: string }> = [
  { id: 'concreto', label: 'Concreto' },
  { id: 'alvenaria', label: 'Alvenaria' },
  { id: 'argamassa', label: 'Argamassa' },
  { id: 'aco', label: 'Aço (NBR 7480)' },
  { id: 'pintura', label: 'Pintura' },
  { id: 'escavacao', label: 'Escavação' },
];

export const CalculatorsView: React.FC = () => {
  const { data, selectedWorksiteId, refresh, notify } = useAvaData();
  const [activeTab, setActiveTab] = useState<CalcTab>('concreto');
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);

  const [concrete, setConcrete] = useState<ConcreteInput>({
    lengthM: 10,
    widthM: 6,
    thicknessCm: 12,
    fck: '25',
    wastePct: 10,
  });

  const [masonry, setMasonry] = useState<MasonryInput>({
    wallLengthM: 12,
    wallHeightM: 2.8,
    openingsAreaM2: 3.6,
    blockType: 'bloco_14x19x39',
    wastePct: 10,
  });

  const [mortar, setMortar] = useState<MortarInput>({
    areaM2: 80,
    thicknessCm: 2.5,
    purpose: 'emboco_1_2_8',
    wastePct: 10,
  });

  const [steel, setSteel] = useState<SteelInput>({
    diameterMm: 10,
    totalLengthM: 180,
    wastePct: 10,
  });

  const [paint, setPaint] = useState({
    areaM2: 120,
    coats: 2,
    yieldM2PerLiter: 10,
    wastePct: 10,
  });

  const [excavation, setExcavation] = useState({
    lengthM: 15,
    widthM: 8,
    depthM: 1.5,
    swellPct: 25,
    truckCapacityM3: 12,
  });

  const concreteRes = useMemo(() => calcConcrete(concrete), [concrete]);
  const masonryRes = useMemo(() => calcMasonry(masonry), [masonry]);
  const mortarRes = useMemo(() => calcMortar(mortar), [mortar]);
  const steelRes = useMemo(() => calcSteel(steel), [steel]);
  const paintRes = useMemo(() => calcPaint(paint), [paint]);
  const excavationRes = useMemo(() => calcExcavation(excavation), [excavation]);

  const handleSaveCalculation = async () => {
    const map: Record<CalcTab, { inputs: unknown; results: unknown; defaultTitle: string }> = {
      concreto: { inputs: concrete, results: concreteRes, defaultTitle: `Concreto FCK ${concrete.fck} (${concreteRes.volumeWithWasteM3} m³)` },
      alvenaria: { inputs: masonry, results: masonryRes, defaultTitle: `Alvenaria (${masonryRes.netAreaM2} m²)` },
      argamassa: { inputs: mortar, results: mortarRes, defaultTitle: `Argamassa (${mortarRes.volumeM3} m³)` },
      aco: { inputs: steel, results: steelRes, defaultTitle: `Aço Ø${steel.diameterMm}mm (${steelRes.totalWeightKg} kg)` },
      pintura: { inputs: paint, results: paintRes, defaultTitle: `Pintura (${paint.areaM2} m² · ${paint.coats} demãos)` },
      escavacao: { inputs: excavation, results: excavationRes, defaultTitle: `Escavação (${excavationRes.looseVolumeM3} m³ solto)` },
    };

    const current = map[activeTab];
    setSaving(true);
    try {
      await apiFetch('/api/calculations', {
        method: 'POST',
        body: JSON.stringify({
          worksiteId: selectedWorksiteId,
          calcType: activeTab,
          title: title.trim() || current.defaultTitle,
          inputsJson: JSON.stringify(current.inputs),
          resultsJson: JSON.stringify(current.results),
        }),
      });
      notify('success', 'Memória de cálculo salva no histórico.');
      setTitle('');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao salvar cálculo.');
    } finally {
      setSaving(false);
    }
  };

  const deleteCalc = async (id: number) => {
    try {
      await apiFetch(`/api/calculations/${id}`, { method: 'DELETE' });
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao excluir.');
    }
  };

  const history = data?.calculationHistory ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900">Calculadoras Técnicas de Obra</h1>
        <p className="text-sm text-zinc-500">
          Estimativas verificáveis baseadas em traços TCPO / NBR para pedidos de compra e conferência em campo.
        </p>
      </div>

      <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-200/70 overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === t.id ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Input Form */}
        <div className="lg:col-span-7 rounded-xl border border-zinc-200 bg-white p-6 space-y-4">
          <h2 className="text-base font-semibold text-zinc-900">
            Parâmetros — {TABS.find((t) => t.id === activeTab)?.label}
          </h2>

          {activeTab === 'concreto' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Comprimento (m)</label>
                <input type="number" min="0.1" step="0.1" value={concrete.lengthM} onChange={(e) => setConcrete({ ...concrete, lengthM: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Largura (m)</label>
                <input type="number" min="0.1" step="0.1" value={concrete.widthM} onChange={(e) => setConcrete({ ...concrete, widthM: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Espessura / Altura (cm)</label>
                <input type="number" min="1" step="0.5" value={concrete.thicknessCm} onChange={(e) => setConcrete({ ...concrete, thicknessCm: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Resistência (FCK)</label>
                <select value={concrete.fck} onChange={(e) => setConcrete({ ...concrete, fck: e.target.value as ConcreteInput['fck'] })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm">
                  <option value="15">15 MPa (Contrapiso / Calçada)</option>
                  <option value="20">20 MPa (Vigas / Pilares leves)</option>
                  <option value="25">25 MPa (Estrutural Padrão)</option>
                  <option value="30">30 MPa (Estrutural Pesado)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Margem de Perda (%)</label>
                <input type="number" min="0" max="30" value={concrete.wastePct} onChange={(e) => setConcrete({ ...concrete, wastePct: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
            </div>
          )}

          {activeTab === 'alvenaria' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Comprimento da Parede (m)</label>
                <input type="number" min="0.1" step="0.1" value={masonry.wallLengthM} onChange={(e) => setMasonry({ ...masonry, wallLengthM: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Pé-Direito / Altura (m)</label>
                <input type="number" min="0.1" step="0.1" value={masonry.wallHeightM} onChange={(e) => setMasonry({ ...masonry, wallHeightM: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Desconto Vãos / Portas / Janelas (m²)</label>
                <input type="number" min="0" step="0.1" value={masonry.openingsAreaM2} onChange={(e) => setMasonry({ ...masonry, openingsAreaM2: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Tipo de Bloco / Tijolo</label>
                <select value={masonry.blockType} onChange={(e) => setMasonry({ ...masonry, blockType: e.target.value as MasonryInput['blockType'] })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm">
                  <option value="bloco_14x19x39">Bloco 14×19×39 cm (12,5 un/m²)</option>
                  <option value="bloco_9x19x39">Bloco 9×19×39 cm (12,5 un/m²)</option>
                  <option value="tijolo_8f_9x19x19">Tijolo 8 furos 9×19×19 (25 un/m²)</option>
                  <option value="tijolo_6f_9x14x19">Tijolo 6 furos 9×14×19 (33,3 un/m²)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Perda / Quebra (%)</label>
                <input type="number" min="0" max="30" value={masonry.wastePct} onChange={(e) => setMasonry({ ...masonry, wastePct: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
            </div>
          )}

          {activeTab === 'argamassa' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Área Total (m²)</label>
                <input type="number" min="0.1" step="0.5" value={mortar.areaM2} onChange={(e) => setMortar({ ...mortar, areaM2: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Espessura Média (cm)</label>
                <input type="number" min="0.5" step="0.5" value={mortar.thicknessCm} onChange={(e) => setMortar({ ...mortar, thicknessCm: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Aplicação / Traço</label>
                <select value={mortar.purpose} onChange={(e) => setMortar({ ...mortar, purpose: e.target.value as MortarInput['purpose'] })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm">
                  <option value="chapisco_1_3">Chapisco (1:3 cimento:areia)</option>
                  <option value="emboco_1_2_8">Emboço / Reboco (1:2:8 cimento:cal:areia)</option>
                  <option value="contrapiso_1_4">Contrapiso (1:4 farofa)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Perda (%)</label>
                <input type="number" min="0" max="30" value={mortar.wastePct} onChange={(e) => setMortar({ ...mortar, wastePct: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
            </div>
          )}

          {activeTab === 'aco' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Bitola (mm)</label>
                <select value={steel.diameterMm} onChange={(e) => setSteel({ ...steel, diameterMm: Number(e.target.value) as SteelInput['diameterMm'] })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm font-mono">
                  {[5, 6.3, 8, 10, 12.5, 16, 20, 25].map((d) => <option key={d} value={d}>Ø {d} mm</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Comprimento Total (m)</label>
                <input type="number" min="1" step="1" value={steel.totalLengthM} onChange={(e) => setSteel({ ...steel, totalLengthM: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Perda / Cortes (%)</label>
                <input type="number" min="0" max="25" value={steel.wastePct} onChange={(e) => setSteel({ ...steel, wastePct: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
            </div>
          )}

          {activeTab === 'pintura' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Área Líquida (m²)</label>
                <input type="number" min="1" value={paint.areaM2} onChange={(e) => setPaint({ ...paint, areaM2: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Nº de Demãos</label>
                <input type="number" min="1" max="5" value={paint.coats} onChange={(e) => setPaint({ ...paint, coats: Number(e.target.value) || 1 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Rendimento (m²/L por demão)</label>
                <input type="number" min="1" step="0.5" value={paint.yieldM2PerLiter} onChange={(e) => setPaint({ ...paint, yieldM2PerLiter: Number(e.target.value) || 10 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Perda (%)</label>
                <input type="number" min="0" max="25" value={paint.wastePct} onChange={(e) => setPaint({ ...paint, wastePct: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
            </div>
          )}

          {activeTab === 'escavacao' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Comprimento (m)</label>
                <input type="number" min="0.1" step="0.1" value={excavation.lengthM} onChange={(e) => setExcavation({ ...excavation, lengthM: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Largura (m)</label>
                <input type="number" min="0.1" step="0.1" value={excavation.widthM} onChange={(e) => setExcavation({ ...excavation, widthM: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Profundidade (m)</label>
                <input type="number" min="0.1" step="0.1" value={excavation.depthM} onChange={(e) => setExcavation({ ...excavation, depthM: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Empolamento do Solo (%)</label>
                <input type="number" min="0" max="60" value={excavation.swellPct} onChange={(e) => setExcavation({ ...excavation, swellPct: Number(e.target.value) || 0 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Caçamba / Caminhão (m³)</label>
                <input type="number" min="1" value={excavation.truckCapacityM3} onChange={(e) => setExcavation({ ...excavation, truckCapacityM3: Number(e.target.value) || 12 })} className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono tabular-nums" />
              </div>
            </div>
          )}

          {/* Save memory bar */}
          <div className="pt-4 border-t border-zinc-100 flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Identificação opcional (ex: Laje 2º Pavimento)..."
              className="flex-1 min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm"
            />
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveCalculation}
              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-4 text-sm font-semibold text-white hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Save className="w-4 h-4 text-amber-400" />
              <span>{saving ? 'Salvando...' : 'Salvar Memória'}</span>
            </button>
          </div>
        </div>

        {/* Verified Result Card */}
        <div className="lg:col-span-5 rounded-xl border border-zinc-800 bg-[#14171A] text-zinc-100 p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Resultado Verificável</span>
              <Calculator className="w-4 h-4 text-amber-500" />
            </div>

            {activeTab === 'concreto' && (
              <dl className="mt-4 space-y-3 text-sm">
                <div className="pb-3 border-b border-zinc-800">
                  <dt className="text-xs text-zinc-400">Volume Total com Perda ({concrete.wastePct}%)</dt>
                  <dd className="text-3xl font-bold font-mono tabular-nums text-amber-400 mt-1">
                    {concreteRes.volumeWithWasteM3} m³
                  </dd>
                  <div className="text-xs text-zinc-400 mt-0.5">
                    Volume geométrico: {concreteRes.volumeM3} m³ · Traço {concreteRes.mixRatio}
                  </div>
                </div>
                <div className="flex justify-between"><dt className="text-zinc-400">Cimento (sacos 50 kg)</dt><dd className="font-mono font-semibold tabular-nums">{concreteRes.cementBags50kg} sc</dd></div>
                <div className="flex justify-between"><dt className="text-zinc-400">Areia Média</dt><dd className="font-mono font-semibold tabular-nums">{concreteRes.sandM3} m³</dd></div>
                <div className="flex justify-between"><dt className="text-zinc-400">Brita 1</dt><dd className="font-mono font-semibold tabular-nums">{concreteRes.gravelM3} m³</dd></div>
                <div className="flex justify-between"><dt className="text-zinc-400">Água de Amassamento</dt><dd className="font-mono font-semibold tabular-nums">{concreteRes.waterLiters} L</dd></div>
              </dl>
            )}

            {activeTab === 'alvenaria' && (
              <dl className="mt-4 space-y-3 text-sm">
                <div className="pb-3 border-b border-zinc-800">
                  <dt className="text-xs text-zinc-400">Blocos / Tijolos (com {masonry.wastePct}% perda)</dt>
                  <dd className="text-3xl font-bold font-mono tabular-nums text-amber-400 mt-1">
                    {masonryRes.blocksWithWaste} un
                  </dd>
                  <div className="text-xs text-zinc-400 mt-0.5">Área líquida: {masonryRes.netAreaM2} m² ({masonryRes.blocksNet} un líquidos)</div>
                </div>
                <div className="flex justify-between"><dt className="text-zinc-400">Argamassa Assentamento</dt><dd className="font-mono font-semibold tabular-nums">{masonryRes.mortarVolumeM3} m³</dd></div>
                <div className="flex justify-between"><dt className="text-zinc-400">Cimento (50 kg)</dt><dd className="font-mono font-semibold tabular-nums">{masonryRes.cementBags50kg} sc</dd></div>
                <div className="flex justify-between"><dt className="text-zinc-400">Areia</dt><dd className="font-mono font-semibold tabular-nums">{masonryRes.sandM3} m³</dd></div>
              </dl>
            )}

            {activeTab === 'argamassa' && (
              <dl className="mt-4 space-y-3 text-sm">
                <div className="pb-3 border-b border-zinc-800">
                  <dt className="text-xs text-zinc-400">Volume de Argamassa</dt>
                  <dd className="text-3xl font-bold font-mono tabular-nums text-amber-400 mt-1">{mortarRes.volumeM3} m³</dd>
                </div>
                <div className="flex justify-between"><dt className="text-zinc-400">Cimento (50 kg)</dt><dd className="font-mono font-semibold tabular-nums">{mortarRes.cementBags50kg} sc</dd></div>
                <div className="flex justify-between"><dt className="text-zinc-400">Cal Hidratada (20 kg)</dt><dd className="font-mono font-semibold tabular-nums">{mortarRes.limeBags20kg} sc</dd></div>
                <div className="flex justify-between"><dt className="text-zinc-400">Areia</dt><dd className="font-mono font-semibold tabular-nums">{mortarRes.sandM3} m³</dd></div>
              </dl>
            )}

            {activeTab === 'aco' && (
              <dl className="mt-4 space-y-3 text-sm">
                <div className="pb-3 border-b border-zinc-800">
                  <dt className="text-xs text-zinc-400">Peso Total Estimado (NBR 7480)</dt>
                  <dd className="text-3xl font-bold font-mono tabular-nums text-amber-400 mt-1">{steelRes.totalWeightKg} kg</dd>
                  <div className="text-xs text-zinc-400 mt-0.5">Massa linear Ø{steel.diameterMm}mm: {steelRes.linearMassKgPerM} kg/m</div>
                </div>
                <div className="flex justify-between"><dt className="text-zinc-400">Comprimento c/ Perda</dt><dd className="font-mono font-semibold tabular-nums">{steelRes.lengthWithWasteM} m</dd></div>
                <div className="flex justify-between"><dt className="text-zinc-400">Barras Comerciais (12m)</dt><dd className="font-mono font-semibold tabular-nums">{steelRes.bars12m} barras</dd></div>
              </dl>
            )}

            {activeTab === 'pintura' && (
              <dl className="mt-4 space-y-3 text-sm">
                <div className="pb-3 border-b border-zinc-800">
                  <dt className="text-xs text-zinc-400">Volume de Tinta Necessário</dt>
                  <dd className="text-3xl font-bold font-mono tabular-nums text-amber-400 mt-1">{paintRes.litersNeeded} L</dd>
                  <div className="text-xs text-zinc-400 mt-0.5">Área total pintada ({paint.coats} demãos): {paintRes.totalPaintedAreaM2} m²</div>
                </div>
                <div className="flex justify-between"><dt className="text-zinc-400">Latas 18 Litros</dt><dd className="font-mono font-semibold tabular-nums">{paintRes.cans18L} un</dd></div>
                <div className="flex justify-between"><dt className="text-zinc-400">Galões 3,6 Litros (complemento)</dt><dd className="font-mono font-semibold tabular-nums">{paintRes.gallons36L} un</dd></div>
              </dl>
            )}

            {activeTab === 'escavacao' && (
              <dl className="mt-4 space-y-3 text-sm">
                <div className="pb-3 border-b border-zinc-800">
                  <dt className="text-xs text-zinc-400">Volume Empolado (Solto)</dt>
                  <dd className="text-3xl font-bold font-mono tabular-nums text-amber-400 mt-1">{excavationRes.looseVolumeM3} m³</dd>
                  <div className="text-xs text-zinc-400 mt-0.5">Volume de corte (no banco): {excavationRes.bankVolumeM3} m³</div>
                </div>
                <div className="flex justify-between"><dt className="text-zinc-400">Viagens de Caminhão ({excavation.truckCapacityM3} m³)</dt><dd className="font-mono font-semibold tabular-nums">{excavationRes.truckLoads} viagens</dd></div>
              </dl>
            )}
          </div>

          <p className="mt-6 pt-4 border-t border-zinc-800 text-[11px] text-zinc-500">
            Fórmulas determinísticas conferíveis. Ajuste o percentual de perda conforme o canteiro.
          </p>
        </div>
      </div>

      {/* Saved Calculation History */}
      {history.length > 0 && (
        <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-100">
            <h2 className="text-sm font-semibold text-zinc-900">Memórias de Cálculo Salvas ({history.length})</h2>
          </div>
          <div className="divide-y divide-zinc-100">
            {history.map((rec) => {
              let parsedRes: Record<string, unknown> = {};
              try {
                parsedRes = JSON.parse(rec.resultsJson);
              } catch {
                parsedRes = {};
              }
              return (
                <div key={rec.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-zinc-900">{rec.title}</div>
                    <div className="text-xs text-zinc-500 font-mono truncate">
                      {formatDateBR(rec.createdAt)} · {rec.calcType.toUpperCase()} ·{' '}
                      {Object.entries(parsedRes)
                        .slice(0, 4)
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(' | ')}
                    </div>
                  </div>
                  <button type="button" onClick={() => deleteCalc(rec.id)} className="p-2 rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer shrink-0">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
