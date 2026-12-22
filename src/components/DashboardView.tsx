import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Bus,
  CalendarCheck,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  HardHat,
  MapPin,
  Package,
  Stethoscope,
  Users,
  Wrench,
  Zap,
} from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import {
  collectDynamicTowerFilters,
  extractTeamTower,
  matchesTeamTowerFilter,
  type TeamTowerFilter,
} from '../data/teamRoster';
import { computeAsoStatus } from '../data/asoRoster';
import { getTripLifecycleMeta } from '../data/travelData';
import { formatBRL, formatDateBR, todayISO } from '../lib/api';
import { getEffectivePurchaseItems, loadPurchaseListPrefs } from '../lib/purchaseList';
import { isEffectiveEpi } from '../data/warehouseCatalog';
import { getActiveElectricToolsSummary } from '../data/warehouseRules';
import type { NavSection, Worker } from '../types/ava';

interface Props {
  onNavigate: (section: NavSection) => void;
}

export const DashboardView: React.FC<Props> = ({ onNavigate }) => {
  const { data, selectedWorksiteId, selectedDate } = useAvaData();
  const [towerFilter, setTowerFilter] = useState<TeamTowerFilter>('Todas');
  const [expandedTeamId, setExpandedTeamId] = useState<number | null>(null);

  const worksites = data?.worksites ?? [];
  const activeSite = worksites.find((w) => w.id === selectedWorksiteId) || null;

  const stats = useMemo(() => {
    if (!data) {
      return {
        activeWorkers: 0,
        teamsCount: 0,
        toolsInField: 0,
        warehouseItemsCount: 0,
        missingOrDamagedCount: 0,
        numberedUnitsCount: 0,
        epiStockTotal: 0,
        lowWarehouseCount: 0,
        presentToday: 0,
        attendanceLoggedToday: 0,
      };
    }

    const filterSite = <T extends { worksiteId?: number | null }>(items: T[]) =>
      selectedWorksiteId ? items.filter((i) => i.worksiteId === selectedWorksiteId) : items;

    const siteWorkers = filterSite(data.workers).filter((w) => w.status === 'ativo');
    const siteTeams = filterSite(data.teams);

    const todayAttendance = filterSite(data.attendanceRecords ?? []).filter(
      (a) => a.date === selectedDate
    );
    const presentToday = todayAttendance.filter(
      (a) =>
        a.status === 'presente' ||
        a.status === 'meio_periodo' ||
        a.status === 'declaracao_horas'
    ).length;

    const siteWarehouseItems = filterSite(data.warehouseItems ?? []);
    const siteUnits = filterSite(data.warehouseItemUnits ?? []);
    const siteUnitsInUse = siteUnits.filter((u) => u.status === 'em_uso').length;
    const siteCheckouts = filterSite(data.toolCheckouts ?? []);
    const siteOpenQtyCheckouts = siteCheckouts.filter(
      (c) => (c.status === 'retirado' || c.status === 'nao_devolvido') && !c.unitId
    ).length;
    const toolsInField = siteUnitsInUse + siteOpenQtyCheckouts;

    const missingCount = siteCheckouts.filter((c) => c.status === 'nao_devolvido').length;
    const damagedCount = siteUnits.filter(
      (u) => u.condition === 'danificada' || u.status === 'manutencao'
    ).length;

    const epiStockTotal = siteWarehouseItems
      .filter((i) => isEffectiveEpi(i))
      .reduce((s, i) => s + i.availableQty, 0);
    const prefs = loadPurchaseListPrefs(selectedWorksiteId ?? worksites[0]?.id ?? null);
    const lowWarehouseCount =
      getEffectivePurchaseItems(siteWarehouseItems, prefs).length + prefs.extraItems.length;

    return {
      activeWorkers: siteWorkers.length,
      teamsCount: siteTeams.length,
      toolsInField,
      warehouseItemsCount: siteWarehouseItems.length,
      missingOrDamagedCount: missingCount + damagedCount,
      numberedUnitsCount: siteUnits.length,
      epiStockTotal,
      lowWarehouseCount,
      presentToday,
      attendanceLoggedToday: todayAttendance.length,
    };
  }, [data, selectedWorksiteId, selectedDate, worksites]);

  const workerMap = useMemo(
    () => new Map((data?.workers ?? []).map((w) => [w.id, w])),
    [data?.workers]
  );
  const teamMap = useMemo(
    () => new Map((data?.teams ?? []).map((t) => [t.id, t])),
    [data?.teams]
  );
  const itemMap = useMemo(
    () => new Map((data?.warehouseItems ?? []).map((i) => [i.id, i])),
    [data?.warehouseItems]
  );
  const unitMap = useMemo(
    () => new Map((data?.warehouseItemUnits ?? []).map((u) => [u.id, u])),
    [data?.warehouseItemUnits]
  );

  const openCheckoutCountByWorker = useMemo(() => {
    const map = new Map<number, number>();
    for (const c of data?.toolCheckouts ?? []) {
      if (selectedWorksiteId && c.worksiteId !== selectedWorksiteId) continue;
      if (c.status !== 'retirado' && c.status !== 'nao_devolvido') continue;
      map.set(c.workerId, (map.get(c.workerId) ?? 0) + 1);
    }
    return map;
  }, [data?.toolCheckouts, selectedWorksiteId]);

  const activeElectricTools = useMemo(
    () =>
      getActiveElectricToolsSummary({
        worksiteId: selectedWorksiteId,
        checkouts: data?.toolCheckouts ?? [],
        itemMap,
        workerMap,
        teamMap,
        unitMap,
      }),
    [selectedWorksiteId, data?.toolCheckouts, itemMap, workerMap, teamMap, unitMap]
  );

  const pendingCheckouts = useMemo(
    () =>
      (data?.toolCheckouts ?? [])
        .filter((c) => (!selectedWorksiteId ? true : c.worksiteId === selectedWorksiteId))
        .filter((c) => c.status === 'retirado' || c.status === 'nao_devolvido')
        .slice(0, 6),
    [data?.toolCheckouts, selectedWorksiteId]
  );

  const lowWarehouseItems = useMemo(() => {
    const siteItems = (data?.warehouseItems ?? []).filter((i) =>
      !selectedWorksiteId ? true : i.worksiteId === selectedWorksiteId
    );
    const prefs = loadPurchaseListPrefs(selectedWorksiteId ?? worksites[0]?.id ?? null);
    return getEffectivePurchaseItems(siteItems, prefs).slice(0, 6);
  }, [data?.warehouseItems, selectedWorksiteId, worksites]);

  const urgentAsoAlerts = useMemo(() => {
    const refToday = todayISO();
    return (data?.asoRecords ?? [])
      .filter((r) => (!selectedWorksiteId ? true : r.worksiteId === selectedWorksiteId))
      .filter((r) => r.situation !== 'desligado' && !r.scheduledDate?.trim())
      .map((rec) => ({ rec, status: computeAsoStatus(rec, refToday) }))
      .filter(
        ({ status }) =>
          status.level === 'vencido' ||
          status.level === 'critico' ||
          status.level === 'atencao'
      )
      .sort((a, b) => (a.status.daysRemaining ?? 9999) - (b.status.daysRemaining ?? 9999));
  }, [data?.asoRecords, selectedWorksiteId]);

  const urgentAsoWorkerIds = useMemo(() => {
    const set = new Set<number>();
    for (const { rec } of urgentAsoAlerts) {
      if (rec.workerId != null) set.add(rec.workerId);
    }
    return set;
  }, [urgentAsoAlerts]);

  const scheduledAsoRecords = useMemo(() => {
    return (data?.asoRecords ?? [])
      .filter((r) => (!selectedWorksiteId ? true : r.worksiteId === selectedWorksiteId))
      .filter((r) => r.situation !== 'desligado' && Boolean(r.scheduledDate?.trim()))
      .sort((a, b) => (a.scheduledDate || '').localeCompare(b.scheduledDate || ''));
  }, [data?.asoRecords, selectedWorksiteId]);

  const siteTripsSummary = useMemo(() => {
    const passengersByTrip = new Map<number, { id: number }[]>();
    for (const p of data?.travelPassengers ?? []) {
      const list = passengersByTrip.get(p.tripId);
      if (list) list.push({ id: p.id });
      else passengersByTrip.set(p.tripId, [{ id: p.id }]);
    }

    const trips = (data?.travelTrips ?? [])
      .filter((t) => (!selectedWorksiteId ? true : t.worksiteId === selectedWorksiteId))
      .map((trip) => {
        const tripPassengers = passengersByTrip.get(trip.id) ?? [];
        const lifecycle = getTripLifecycleMeta(trip, tripPassengers);
        return {
          trip,
          passengerCount: tripPassengers.length,
          lifecycle,
        };
      })
      .sort((a, b) => {
        const aDone = a.lifecycle.isCompleted ? 1 : 0;
        const bDone = b.lifecycle.isCompleted ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        if (aDone === 1) return b.trip.departureDate.localeCompare(a.trip.departureDate);
        return a.trip.departureDate.localeCompare(b.trip.departureDate);
      });

    return trips.slice(0, 4);
  }, [data?.travelTrips, data?.travelPassengers, selectedWorksiteId]);

  const siteTeams = useMemo(
    () =>
      (data?.teams ?? [])
        .filter((t) => (!selectedWorksiteId ? true : t.worksiteId === selectedWorksiteId))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })),
    [data?.teams, selectedWorksiteId]
  );

  const workersByTeamId = useMemo(() => {
    const map = new Map<number, Worker[]>();
    const sorted = (data?.workers ?? [])
      .filter((w) => (!selectedWorksiteId ? true : w.worksiteId === selectedWorksiteId))
      .filter((w) => w.status === 'ativo')
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'pt-BR', { sensitivity: 'base' }));

    for (const w of sorted) {
      if (w.teamId != null) {
        const list = map.get(w.teamId);
        if (list) list.push(w);
        else map.set(w.teamId, [w]);
      }
    }
    return map;
  }, [data?.workers, selectedWorksiteId]);

  const dashboardTowerFilters = useMemo(
    () => collectDynamicTowerFilters(siteTeams),
    [siteTeams]
  );

  const filteredDashboardTeams = useMemo(
    () => siteTeams.filter((t) => matchesTeamTowerFilter(extractTeamTower(t), towerFilter)),
    [siteTeams, towerFilter]
  );

  if (worksites.length === 0) {
    return (
      <div className="rounded-xl border border-zinc-200 bg-white p-8 sm:p-12 text-center max-w-2xl mx-auto mt-6">
        <div className="w-12 h-12 rounded-xl bg-zinc-900 text-amber-500 flex items-center justify-center mx-auto">
          <Building2 className="w-6 h-6" />
        </div>
        <h2 className="mt-4 text-xl font-bold text-zinc-900">
          Bem-vindo ao AVA Control
        </h2>
        <p className="mt-2 text-sm text-zinc-600 max-w-md mx-auto">
          Nenhuma obra cadastrada ainda. Cadastre sua primeira obra para gerenciar almoxarifado, ferramentas, EPIs e funcionários.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('obras')}
          className="mt-6 min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-amber-700 transition-colors cursor-pointer"
        >
          <span>Cadastrar primeira obra</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Clean Header with Single Primary CTA */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs text-zinc-500">
            {activeSite ? `${activeSite.code} · ${activeSite.clientName}` : 'Visão Geral'} · {formatDateBR(selectedDate)}
          </p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-zinc-900">
            {activeSite ? activeSite.name : worksites.length === 1 ? worksites[0].name : `Painel Geral (${worksites.length} obras)`}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('apontamentos')}
            className="min-h-[40px] inline-flex items-center justify-center gap-2 rounded-lg border border-zinc-300 bg-white px-3.5 py-2 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <CalendarCheck className="w-4 h-4 text-amber-600" />
            <span>Apontamentos</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('almoxarifado')}
            className="min-h-[40px] inline-flex items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <HardHat className="w-4 h-4" />
            <span>Abrir Almoxarifado</span>
          </button>
        </div>
      </div>

      {/* Unified Flat Metric Strip */}
      <div className="rounded-xl border border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] grid grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-zinc-200/80 overflow-hidden">
        <button
          type="button"
          onClick={() => onNavigate('apontamentos')}
          className="text-left px-5 py-4 hover:bg-zinc-50/80 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Ponto ({formatDateBR(selectedDate).slice(0, 5)})</span>
            <CalendarCheck className="w-3.5 h-3.5 text-zinc-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-emerald-700 font-mono tabular-nums">
            {stats.presentToday}
            <span className="text-sm font-normal text-zinc-400">/{stats.activeWorkers}</span>
          </div>
          <p className="mt-0.5 text-xs text-zinc-500">
            {stats.attendanceLoggedToday > 0
              ? `${stats.attendanceLoggedToday} lançados no dia`
              : 'Abrir controle de ponto'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('almoxarifado')}
          className="text-left px-5 py-4 hover:bg-zinc-50/80 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Em Campo</span>
            <Wrench className="w-3.5 h-3.5 text-zinc-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-amber-700 font-mono tabular-nums">
            {stats.toolsInField}
          </div>
          <p className="mt-0.5 text-xs text-zinc-500">
            {activeElectricTools.length > 0
              ? `${activeElectricTools.length} elétrica(s) alocada(s)`
              : `${stats.warehouseItemsCount} itens no catálogo`}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('almoxarifado')}
          className="text-left px-5 py-4 hover:bg-zinc-50/80 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Pendentes / Avarias</span>
            <AlertTriangle className="w-3.5 h-3.5 text-zinc-400" />
          </div>
          <div
            className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
              stats.missingOrDamagedCount > 0 ? 'text-red-600' : 'text-zinc-900'
            }`}
          >
            {stats.missingOrDamagedCount}
          </div>
          <p className="mt-0.5 text-xs text-zinc-500">
            {stats.numberedUnitsCount} numerados ativos
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('equipes')}
          className="text-left px-5 py-4 hover:bg-zinc-50/80 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Funcionários</span>
            <Users className="w-3.5 h-3.5 text-zinc-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-zinc-900 font-mono tabular-nums">
            {stats.activeWorkers}
          </div>
          <p className="mt-0.5 text-xs text-zinc-500">
            {stats.teamsCount} equipe(s) por torre
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('almoxarifado')}
          className="col-span-2 lg:col-span-1 text-left px-5 py-4 hover:bg-zinc-50/80 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Saldo de EPIs</span>
            <Package className="w-3.5 h-3.5 text-zinc-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-zinc-900 font-mono tabular-nums">
            {stats.epiStockTotal}
          </div>
          <p
            className={`mt-0.5 text-xs ${
              stats.lowWarehouseCount > 0 ? 'text-red-600 font-medium' : 'text-zinc-500'
            }`}
          >
            {stats.lowWarehouseCount > 0
              ? `${stats.lowWarehouseCount} para pedido`
              : 'Estoque em dia'}
          </p>
        </button>
      </div>

      {/* Live Electric Tools per Tower Strip (shows active electric tool rule allocations) */}
      {activeElectricTools.length > 0 && (
        <section className="rounded-xl border border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-zinc-100">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-amber-600 shrink-0" />
              <h2 className="text-sm font-semibold text-zinc-900">
                Ferramentas Elétricas em Campo por Torre ({activeElectricTools.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('almoxarifado')}
              className="text-xs font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
            >
              Gerenciar fichas
            </button>
          </div>
          <div className="divide-y divide-zinc-100">
            {activeElectricTools.slice(0, 6).map((el) => (
              <div
                key={el.checkoutId}
                className="px-5 py-2.5 flex items-center justify-between gap-4 hover:bg-zinc-50/60 transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-zinc-900 truncate">
                    {el.itemName}
                    {el.unitCode && (
                      <span className="ml-1.5 font-mono text-xs font-semibold text-amber-700">
                        [{el.unitCode}]
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-zinc-500 truncate">
                    {el.workerName} · {formatDateBR(el.date)}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-900">
                    <MapPin className="w-3 h-3 text-amber-600 shrink-0" />
                    {el.towerLabel}
                  </span>
                  <div className="text-[11px] text-amber-700 font-medium">
                    Bloqueado p/ outra igual
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ASO Expiration Alerts Strip on Dashboard */}
      {urgentAsoAlerts.length > 0 && (
        <section className="rounded-xl border border-red-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-red-100 bg-red-50/50">
            <div className="flex items-center gap-2">
              <Stethoscope className="w-4 h-4 text-red-600 shrink-0" />
              <h2 className="text-sm font-semibold text-zinc-900">
                Alertas de ASO — Agendar Clínica ({urgentAsoAlerts.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('aso')}
              className="text-xs font-semibold text-red-700 hover:text-red-900 cursor-pointer"
            >
              Abrir Controle de ASO
            </button>
          </div>
          <ul className="divide-y divide-zinc-100">
            {urgentAsoAlerts.slice(0, 5).map(({ rec, status }) => (
              <li key={rec.id} className="px-5 py-2.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-zinc-900 truncate">{rec.workerName}</p>
                  <p className="text-xs text-zinc-500 truncate">
                    {rec.role || 'Colaborador'} · Vencimento:{' '}
                    {rec.expirationDate ? formatDateBR(rec.expirationDate) : '—'}
                  </p>
                </div>
                <span
                  className={`text-xs font-semibold shrink-0 ${
                    status.level === 'vencido'
                      ? 'text-red-600'
                      : status.level === 'critico'
                        ? 'text-orange-600'
                        : status.level === 'atencao'
                          ? 'text-amber-700'
                          : 'text-sky-700'
                  }`}
                >
                  {status.shortLabel}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Scheduled ASO Exams Card */}
      {scheduledAsoRecords.length > 0 && (
        <section className="rounded-xl border border-sky-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-sky-100 bg-sky-50/50">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-sky-700 shrink-0" />
              <h2 className="text-sm font-semibold text-zinc-900">
                Exames ASO Agendados ({scheduledAsoRecords.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('aso')}
              className="text-xs font-semibold text-sky-800 hover:text-sky-950 cursor-pointer"
            >
              Ver agendamentos
            </button>
          </div>
          <ul className="divide-y divide-zinc-100">
            {scheduledAsoRecords.slice(0, 5).map((rec) => (
              <li key={rec.id} className="px-5 py-2.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-zinc-900 truncate">{rec.workerName}</p>
                  <p className="text-xs text-zinc-500 truncate">
                    {rec.role || 'Colaborador'}
                    {rec.clinicName ? ` · ${rec.clinicName}` : ''}
                    {rec.expirationDate ? ` · Venc. atual: ${formatDateBR(rec.expirationDate)}` : ''}
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums font-semibold text-sky-700 shrink-0">
                  {formatDateBR(rec.scheduledDate)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Scheduled Travels & Weekend Meals Strip */}
      {siteTripsSummary.length > 0 && (
        <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-zinc-100">
            <div className="flex items-center gap-2">
              <Bus className="w-4 h-4 text-sky-700 shrink-0" />
              <h2 className="text-sm font-semibold text-zinc-900">
                Viagens Programadas & Alimentação ({siteTripsSummary.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('viagens')}
              className="text-xs font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
            >
              Abrir Viagens & Alimentação
            </button>
          </div>
          <ul className="divide-y divide-zinc-100">
            {siteTripsSummary.map(({ trip, passengerCount, lifecycle }) => (
              <li key={trip.id} className="px-5 py-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-zinc-900 truncate">{trip.title}</p>
                  <p className="mt-0.5 text-xs text-zinc-500 truncate">
                    {trip.towers || (trip.tripType === 'recesso' ? 'Todas as equipes' : 'Escala semanal')}{' '}
                    · Saída {formatDateBR(trip.departureDate)} → Retorno {formatDateBR(trip.returnDate)}
                  </p>
                </div>
                <span
                  className={`text-xs font-mono tabular-nums font-semibold shrink-0 ${
                    lifecycle.isCompleted
                      ? 'text-emerald-700'
                      : trip.tripType === 'recesso'
                        ? 'text-amber-700'
                        : 'text-sky-700'
                  }`}
                >
                  {lifecycle.isCompleted
                    ? `Concluída · ${passengerCount} liberados`
                    : trip.tripType === 'recesso'
                      ? 'Agendada · Recesso geral'
                      : lifecycle.returnedCount > 0
                        ? `${lifecycle.returnedCount}/${passengerCount} retornaram`
                        : `Agendada · ${passengerCount} viajando`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Two-Column Operational Watchlists */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-zinc-200 bg-white">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-100">
            <h2 className="text-sm font-semibold text-zinc-900">Em Campo / Pendentes</h2>
            <button
              type="button"
              onClick={() => onNavigate('almoxarifado')}
              className="text-xs font-medium text-amber-700 hover:text-amber-800 cursor-pointer"
            >
              Ver fichas
            </button>
          </div>
          {pendingCheckouts.length === 0 ? (
            <div className="p-6 text-sm text-zinc-500">
              Nenhuma ficha com devolução pendente.
            </div>
          ) : (
            <ul className="divide-y divide-zinc-100">
              {pendingCheckouts.map((c) => {
                const it = itemMap.get(c.itemId);
                const un = c.unitId ? unitMap.get(c.unitId) : null;
                const wk = workerMap.get(c.workerId);
                return (
                  <li key={c.id} className="px-5 py-3 flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-zinc-900 truncate">
                        {it?.name || 'Ferramenta'}
                        {un && (
                          <span className="ml-1.5 font-mono text-xs font-semibold text-amber-700">
                            [{un.unitCode}]
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 text-xs text-zinc-500">
                        {wk?.fullName || 'Funcionário'}
                        {c.tower && c.tower !== 'Obra' ? ` · ${c.tower}` : ''} · {formatDateBR(c.date)}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span
                        className={`text-xs font-semibold ${
                          c.status === 'nao_devolvido' ? 'text-red-600' : 'text-amber-700'
                        }`}
                      >
                        {c.status === 'nao_devolvido' ? 'Não voltou' : 'Em campo'}
                      </span>
                      {!un && (
                        <div className="text-xs font-mono text-zinc-500">
                          ×{Math.max(1, c.quantity - (c.returnedQty ?? 0))} {it?.unit || 'un'}
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-zinc-200 bg-white">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-100">
            <h2 className="text-sm font-semibold text-zinc-900">Itens para Pedido / Estoque Baixo</h2>
            <button
              type="button"
              onClick={() => onNavigate('almoxarifado')}
              className="text-xs font-medium text-amber-700 hover:text-amber-800 cursor-pointer"
            >
              Ver estoque
            </button>
          </div>
          {lowWarehouseItems.length === 0 ? (
            <div className="p-6 text-sm text-zinc-500">
              Nenhum item abaixo do mínimo no almoxarifado.
            </div>
          ) : (
            <ul className="divide-y divide-zinc-100">
              {lowWarehouseItems.map((item) => (
                <li key={item.id} className="px-5 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-zinc-900 truncate">{item.name}</p>
                    <p className="mt-0.5 text-xs text-zinc-500 truncate">
                      {item.notes || `Mínimo: ${item.minQty} ${item.unit}`}
                    </p>
                  </div>
                  <div className="text-right shrink-0 font-mono tabular-nums">
                    <span className="text-sm font-semibold text-red-600">
                      {item.availableQty} {item.unit}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Teams & Tower Allocation Overview */}
      {siteTeams.length > 0 && (
        <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
          <div className="px-5 py-3.5 border-b border-zinc-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-zinc-900">
                Equipes & Funcionários por Torre
              </h2>
              <p className="text-xs text-zinc-500">
                Clique em uma equipe para ver todos os funcionários alocados em ordem alfabética.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-zinc-100">
                {dashboardTowerFilters.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => setTowerFilter(tf)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      towerFilter === tf
                        ? 'bg-white text-zinc-900 shadow-2xs'
                        : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('equipes')}
                className="text-xs font-medium text-amber-700 hover:text-amber-800 whitespace-nowrap cursor-pointer"
              >
                Gerenciar equipes
              </button>
            </div>
          </div>

          {filteredDashboardTeams.length === 0 ? (
            <div className="p-6 text-sm text-zinc-500">
              Nenhuma equipe cadastrada para {towerFilter}.
            </div>
          ) : (
            <ul className="divide-y divide-zinc-100">
              {filteredDashboardTeams.map((team) => {
                const members = workersByTeamId.get(team.id) ?? [];
                const towerLabel = extractTeamTower(team);
                const isOpen = expandedTeamId === team.id;

                return (
                  <li key={team.id}>
                    <button
                      type="button"
                      onClick={() => setExpandedTeamId(isOpen ? null : team.id)}
                      className="w-full px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-zinc-50/70 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-sm font-medium text-zinc-900">{team.name}</span>
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                            <MapPin className="w-3 h-3 shrink-0" />
                            {towerLabel}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-zinc-500 truncate">
                          Encarregado: {team.leaderName || 'Não definido'} · {team.specialty}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-xs font-mono tabular-nums text-zinc-600">
                          {members.length} func.
                        </span>
                        {isOpen ? (
                          <ChevronUp className="w-4 h-4 text-zinc-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-zinc-400" />
                        )}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="border-t border-zinc-100 bg-zinc-50/60 px-5 py-3.5">
                        {members.length === 0 ? (
                          <p className="text-xs text-zinc-500">
                            Nenhum funcionário ativo vinculado a esta equipe.
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2">
                            {members.map((m) => {
                              const openToolsCount = openCheckoutCountByWorker.get(m.id) ?? 0;
                              const hasUrgentAso = urgentAsoWorkerIds.has(m.id);
                              return (
                                <div
                                  key={m.id}
                                  className="flex items-baseline justify-between gap-2 py-1 border-b border-zinc-200/60 last:border-b-0 sm:border-b-0"
                                >
                                  <span className="text-sm text-zinc-900 truncate">
                                    {m.fullName}
                                    {openToolsCount > 0 && (
                                      <span className="ml-1.5 text-[11px] font-medium text-amber-700 font-mono tabular-nums">
                                        · Ficha ({openToolsCount})
                                      </span>
                                    )}
                                    {hasUrgentAso && (
                                      <span className="ml-1.5 text-[11px] font-medium text-red-600">
                                        · ASO
                                      </span>
                                    )}
                                  </span>
                                  <span className="text-xs text-zinc-500 shrink-0">{m.role}</span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Worksites Summary Table (only shown when managing multiple worksites) */}
      {worksites.length > 1 && (
        <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-100">
            <h2 className="text-sm font-semibold text-zinc-900">Obras Cadastradas</h2>
            <button
              type="button"
              onClick={() => onNavigate('obras')}
              className="text-xs font-medium text-amber-700 hover:text-amber-800 cursor-pointer"
            >
              Gerenciar obras
            </button>
          </div>
          <ul className="divide-y divide-zinc-100">
            {worksites.map((site) => (
              <li
                key={site.id}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-zinc-50/60 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-zinc-900 truncate">{site.name}</div>
                  <div className="mt-0.5 text-xs text-zinc-500">
                    <span className="font-mono">{site.code}</span> · {site.clientName}
                    {site.city || site.address ? ` · ${site.city || site.address}` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-5 shrink-0 text-xs">
                  <span className="font-mono tabular-nums text-zinc-500">
                    {formatDateBR(site.startDate)} → {formatDateBR(site.expectedEndDate)}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-zinc-800">
                    {formatBRL(site.budget)}
                  </span>
                  <span
                    className={`font-semibold ${
                      site.status === 'em_andamento'
                        ? 'text-emerald-700'
                        : site.status === 'pausada'
                          ? 'text-amber-700'
                          : site.status === 'concluida'
                            ? 'text-zinc-600'
                            : 'text-sky-700'
                    }`}
                  >
                    {site.status === 'em_andamento'
                      ? 'Em andamento'
                      : site.status === 'planejamento'
                        ? 'Planejamento'
                        : site.status === 'pausada'
                          ? 'Pausada'
                          : 'Concluída'}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};
