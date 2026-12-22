import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bus,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Minus,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import { apiFetch, formatDateBR, todayISO } from '../lib/api';
import {
  exportStyledTravelMealsWorkbook,
  type StyledExcelCell,
} from '../lib/attendanceExcel';
import { exportMealOrderPdf } from '../lib/mealOrderPdf';
import {
  collectDynamicTowers,
  extractTeamTower,
  matchesTeamTowerFilter,
  type TeamTowerFilter,
} from '../data/teamRoster';
import { findCanonicalAsoEntry, formatCpf } from '../data/asoRoster';
import { findMatchingDec2026RosterEntry } from '../data/attendanceCodes';
import {
  addDaysISO,
  computeWeekendMealPlan,
  getTripLifecycleMeta,
  isTravelDepartureScheduleOpen,
  matchesTravelPassengerToWorker,
  parseMealOverrides,
  TOWER_ROTATION_OPTIONS,
  TRAVEL_STATUS_LABELS,
  TRAVEL_TRIP_TYPE_LABELS,
} from '../data/travelData';
import type {
  TravelMealOverrides,
  TravelPassenger,
  TravelPassengerStatus,
  TravelTrip,
  TravelTripType,
  Worker,
} from '../types/ava';

type SubTab = 'viagem' | 'retorno' | 'alimentacao';
type PrintMode = 'single' | 'all' | 'meals';
type PrintLegFilter = 'todos' | 'ida' | 'volta';

function matchesPrintLegFilter(status: TravelPassengerStatus, leg: PrintLegFilter): boolean {
  if (leg === 'todos') return true;
  if (leg === 'ida') return status === 'ida_volta' || status === 'ida';
  return status === 'ida_volta' || status === 'volta';
}

function normSearch(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function getNextFridayISO(): string {
  const now = new Date();
  const day = now.getDay(); // 0=Sun..5=Fri..6=Sat
  const diff = (5 - day + 7) % 7 || 7;
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
  const y = target.getFullYear();
  const m = String(target.getMonth() + 1).padStart(2, '0');
  const d = String(target.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const TravelMealsView: React.FC = () => {
  const { data, selectedWorksiteId, refresh, notify } = useAvaData();

  const [subTab, setSubTab] = useState<SubTab>('viagem');
  const [tripListFilter, setTripListFilter] = useState<'todas' | 'agendada' | 'concluida'>('todas');
  const [selectedTripId, setSelectedTripId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todos' | TravelPassengerStatus>('todos');
  const [stayingSearch, setStayingSearch] = useState('');
  const [stayingFilter, setStayingFilter] = useState<'todos' | 'jantam' | 'nao_jantam' | 'fora'>('todos');
  const [returnSearch, setReturnSearch] = useState('');
  const [returnFilter, setReturnFilter] = useState<'todos' | 'pendentes' | 'retornaram'>('todos');
  const [returnDateInput, setReturnDateInput] = useState(() => todayISO());
  const [returnNotesInput, setReturnNotesInput] = useState('');

  // Menus & print mode
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const [printMode, setPrintMode] = useState<PrintMode>('single');
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [printModalScope, setPrintModalScope] = useState<'single' | 'all'>('single');
  const [printLegFilter, setPrintLegFilter] = useState<PrintLegFilter>('todos');

  // Loading states
  const [seedingInitial, setSeedingInitial] = useState(false);
  const [savingOverrides, setSavingOverrides] = useState(false);
  const [savingChecklist, setSavingChecklist] = useState(false);
  const [busyPassengerId, setBusyPassengerId] = useState<number | null>(null);

  // Modals
  const [tripModalOpen, setTripModalOpen] = useState(false);
  const [editingTrip, setEditingTrip] = useState<TravelTrip | null>(null);
  const [addPassengerOpen, setAddPassengerOpen] = useState(false);

  // New / Edit Trip Form state
  const [formTitle, setFormTitle] = useState('');
  const [formType, setFormType] = useState<TravelTripType>('rotacao_semanal');
  const [formSelectedTowers, setFormSelectedTowers] = useState<string[]>(['Torre A', 'Torre B']);
  const [formDepartureDate, setFormDepartureDate] = useState(() => getNextFridayISO());
  const [formReturnDate, setFormReturnDate] = useState(() => addDaysISO(getNextFridayISO(), 2));
  const [formAbsentDates, setFormAbsentDates] = useState(() => addDaysISO(getNextFridayISO(), 1));
  const [formNotes, setFormNotes] = useState('');
  const [formSelectedWorkerIds, setFormSelectedWorkerIds] = useState<number[]>([]);
  const [formWorkerSearch, setFormWorkerSearch] = useState('');
  const [savingTrip, setSavingTrip] = useState(false);

  // Add Passenger Modal state
  const [addPickSearch, setAddPickSearch] = useState('');
  const [addPickWorkerIds, setAddPickWorkerIds] = useState<number[]>([]);
  const [addPickStatus, setAddPickStatus] = useState<TravelPassengerStatus>('ida_volta');
  const [customPassengerName, setCustomPassengerName] = useState('');
  const [customPassengerCpf, setCustomPassengerCpf] = useState('');
  const [customPassengerTower, setCustomPassengerTower] = useState('');
  const [savingPassengers, setSavingPassengers] = useState(false);

  // Local editable meal overrides (synced with selected trip)
  const [mealDraft, setMealDraft] = useState<TravelMealOverrides>({});
  const [mealDirty, setMealDirty] = useState(false);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const activeSite = useMemo(() => {
    const sites = data?.worksites ?? [];
    if (selectedWorksiteId) {
      return sites.find((w) => w.id === selectedWorksiteId) || sites[0] || null;
    }
    return sites[0] || null;
  }, [data?.worksites, selectedWorksiteId]);

  const effectiveSiteId = activeSite?.id ?? null;

  const siteTeams = useMemo(() => {
    if (!effectiveSiteId) return [];
    return (data?.teams ?? []).filter((t) => t.worksiteId === effectiveSiteId);
  }, [data?.teams, effectiveSiteId]);

  const teamMap = useMemo(() => new Map(siteTeams.map((t) => [t.id, t])), [siteTeams]);

  const towerRotationOptions = useMemo(() => {
    const dynamic = collectDynamicTowers(siteTeams).filter((t) => !/^adm/i.test(t));
    const merged = Array.from(new Set([...TOWER_ROTATION_OPTIONS, ...dynamic]));
    return merged.sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' }));
  }, [siteTeams]);

  const siteWorkers = useMemo(() => {
    if (!effectiveSiteId) return [];
    const list = (data?.workers ?? []).filter(
      (w) =>
        (w.worksiteId === effectiveSiteId || w.worksiteId === null) &&
        w.status === 'ativo' &&
        (findMatchingDec2026RosterEntry(w.fullName) !== null ||
          Boolean(w.hireDate && /^\d{4}-\d{2}-\d{2}$/.test(w.hireDate) && w.hireDate >= '2027-01-01'))
    );
    return [...list].sort((a, b) => a.fullName.localeCompare(b.fullName, 'pt-BR', { sensitivity: 'base' }));
  }, [data?.workers, effectiveSiteId]);

  const asoCpfByWorker = useMemo(() => {
    const byId = new Map<number, string>();
    const byName = new Map<string, string>();
    for (const a of data?.asoRecords ?? []) {
      if (a.cpf) {
        if (a.workerId) byId.set(a.workerId, a.cpf);
        byName.set(normSearch(a.workerName), a.cpf);
      }
    }
    return { byId, byName };
  }, [data?.asoRecords]);

  const getWorkerTower = (w: Worker): string => {
    if (w.teamId) {
      const tm = teamMap.get(w.teamId);
      if (tm) return extractTeamTower(tm);
    }
    return 'Obra Geral';
  };

  const getWorkerCpf = (w: Worker): string => {
    const fromAso = asoCpfByWorker.byId.get(w.id) || asoCpfByWorker.byName.get(normSearch(w.fullName));
    if (fromAso) return fromAso;
    const docDigits = (w.document || '').replace(/\D/g, '');
    if (docDigits.length === 11) return formatCpf(docDigits);
    const canonical = findCanonicalAsoEntry(w.fullName, w.document);
    if (canonical?.cpf) return formatCpf(canonical.cpf);
    return '';
  };

  const siteTrips = useMemo(() => {
    const all = data?.travelTrips ?? [];
    const filtered = effectiveSiteId ? all.filter((t) => t.worksiteId === effectiveSiteId) : all;
    return [...filtered].sort((a, b) => a.departureDate.localeCompare(b.departureDate));
  }, [data?.travelTrips, effectiveSiteId]);

  const allPassengers = useMemo(() => data?.travelPassengers ?? [], [data?.travelPassengers]);

  const passengersByTripId = useMemo(() => {
    const map = new Map<number, TravelPassenger[]>();
    for (const p of allPassengers) {
      const arr = map.get(p.tripId);
      if (arr) arr.push(p);
      else map.set(p.tripId, [p]);
    }
    return map;
  }, [allPassengers]);

  const lifecycleByTripId = useMemo(() => {
    const map = new Map<number, ReturnType<typeof getTripLifecycleMeta>>();
    for (const trip of siteTrips) {
      map.set(trip.id, getTripLifecycleMeta(trip, passengersByTripId.get(trip.id) ?? []));
    }
    return map;
  }, [siteTrips, passengersByTripId]);

  const tripFilterCounts = useMemo(() => {
    let agendada = 0;
    let concluida = 0;
    for (const trip of siteTrips) {
      const meta = lifecycleByTripId.get(trip.id);
      if (meta?.isCompleted) concluida++;
      else agendada++;
    }
    return { todas: siteTrips.length, agendada, concluida };
  }, [siteTrips, lifecycleByTripId]);

  const filteredSiteTrips = useMemo(() => {
    const filtered = siteTrips.filter((trip) => {
      if (tripListFilter === 'todas') return true;
      const meta = lifecycleByTripId.get(trip.id);
      return tripListFilter === 'concluida' ? Boolean(meta?.isCompleted) : !meta?.isCompleted;
    });
    return [...filtered].sort((a, b) => {
      const aDone = lifecycleByTripId.get(a.id)?.isCompleted ? 1 : 0;
      const bDone = lifecycleByTripId.get(b.id)?.isCompleted ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      if (aDone === 1) return b.departureDate.localeCompare(a.departureDate);
      return a.departureDate.localeCompare(b.departureDate);
    });
  }, [siteTrips, tripListFilter, lifecycleByTripId]);

  // Auto-select first relevant trip (prefer active/scheduled trip when available)
  useEffect(() => {
    if (siteTrips.length === 0) {
      setSelectedTripId(null);
      return;
    }
    if (selectedTripId && filteredSiteTrips.some((t) => t.id === selectedTripId)) {
      return;
    }
    if (filteredSiteTrips.length > 0) {
      setSelectedTripId(filteredSiteTrips[0].id);
      return;
    }
    if (selectedTripId && siteTrips.some((t) => t.id === selectedTripId)) {
      return;
    }
    const firstScheduled = siteTrips.find((t) => !lifecycleByTripId.get(t.id)?.isCompleted);
    setSelectedTripId((firstScheduled ?? siteTrips[0]).id);
  }, [siteTrips, filteredSiteTrips, selectedTripId, lifecycleByTripId]);

  const selectedTrip = useMemo(
    () => siteTrips.find((t) => t.id === selectedTripId) || null,
    [siteTrips, selectedTripId]
  );

  const tripPassengers = useMemo(() => {
    if (!selectedTrip) return [];
    return passengersByTripId.get(selectedTrip.id) ?? [];
  }, [selectedTrip, passengersByTripId]);

  const selectedLifecycle = useMemo(() => {
    if (!selectedTrip) return null;
    return getTripLifecycleMeta(selectedTrip, tripPassengers);
  }, [selectedTrip, tripPassengers]);

  useEffect(() => {
    if (!selectedTrip) {
      setMealDraft({});
      setMealDirty(false);
      setReturnDateInput(todayISO());
      setReturnNotesInput('');
      return;
    }
    const parsed = parseMealOverrides(selectedTrip.mealOverridesJson);
    setMealDraft(parsed);
    setMealDirty(false);
    const meta = getTripLifecycleMeta(selectedTrip, passengersByTripId.get(selectedTrip.id) ?? []);
    setReturnDateInput(meta.completedDate || todayISO());
    setReturnNotesInput(meta.completedNotes || '');
  }, [selectedTrip?.id, selectedTrip?.mealOverridesJson, passengersByTripId]);

  // Match traveling passengers to active site workers so we know exactly who stays
  const { travelingWorkerIdSet, stayingWorkers } = useMemo(() => {
    const travelingSet = new Set<number>();
    for (const w of siteWorkers) {
      if (tripPassengers.some((p) => matchesTravelPassengerToWorker(p, w))) {
        travelingSet.add(w.id);
      }
    }
    const staying = siteWorkers.filter((w) => !travelingSet.has(w.id));
    return { travelingWorkerIdSet: travelingSet, stayingWorkers: staying };
  }, [siteWorkers, tripPassengers]);

  const excludedIdSet = useMemo(
    () => new Set<number>(mealDraft.excludedWorkerIds ?? []),
    [mealDraft.excludedWorkerIds]
  );
  const noDinnerIdSet = useMemo(
    () => new Set<number>(mealDraft.noDinnerWorkerIds ?? []),
    [mealDraft.noDinnerWorkerIds]
  );

  const eatingStayingWorkers = useMemo(
    () => stayingWorkers.filter((w) => !excludedIdSet.has(w.id)),
    [stayingWorkers, excludedIdSet]
  );

  const mealPlan = useMemo(() => {
    if (!selectedTrip) return null;
    return computeWeekendMealPlan(selectedTrip, eatingStayingWorkers.length, tripPassengers, mealDraft);
  }, [selectedTrip, eatingStayingWorkers.length, tripPassengers, mealDraft]);

  const passengerStatusCounts = useMemo(() => {
    let idaVolta = 0;
    let volta = 0;
    let ida = 0;
    let naoInformado = 0;
    for (const p of tripPassengers) {
      if (p.travelStatus === 'ida_volta') idaVolta++;
      else if (p.travelStatus === 'volta') volta++;
      else if (p.travelStatus === 'ida') ida++;
      else naoInformado++;
    }
    return { idaVolta, volta, ida, naoInformado };
  }, [tripPassengers]);

  const filteredPassengers = useMemo(() => {
    const q = normSearch(searchQuery);
    return tripPassengers.filter((p) => {
      if (statusFilter !== 'todos' && p.travelStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        normSearch(p.workerName).includes(q) ||
        normSearch(p.cpf || '').includes(q) ||
        normSearch(p.tower || '').includes(q) ||
        normSearch(p.role || '').includes(q)
      );
    });
  }, [tripPassengers, searchQuery, statusFilter]);

  const filteredReturnPassengers = useMemo(() => {
    const q = normSearch(returnSearch);
    const returnedSet = selectedLifecycle?.returnedPassengerIdSet ?? new Set<number>();
    const isTripDone = Boolean(selectedLifecycle?.isCompleted);
    return tripPassengers.filter((p) => {
      const isReturned = isTripDone || returnedSet.has(p.id);
      if (returnFilter === 'pendentes' && isReturned) return false;
      if (returnFilter === 'retornaram' && !isReturned) return false;
      if (!q) return true;
      return (
        normSearch(p.workerName).includes(q) ||
        normSearch(p.cpf || '').includes(q) ||
        normSearch(p.tower || '').includes(q) ||
        normSearch(p.role || '').includes(q)
      );
    });
  }, [tripPassengers, returnSearch, returnFilter, selectedLifecycle]);

  const filteredStayingWorkers = useMemo(() => {
    const q = normSearch(stayingSearch);
    return stayingWorkers.filter((w) => {
      const isExcluded = excludedIdSet.has(w.id);
      const isNoDinner = noDinnerIdSet.has(w.id);
      if (stayingFilter === 'fora' && !isExcluded) return false;
      if (stayingFilter === 'nao_jantam' && (!isNoDinner || isExcluded)) return false;
      if (stayingFilter === 'jantam' && (isNoDinner || isExcluded)) return false;
      if (!q) return true;
      return (
        normSearch(w.fullName).includes(q) ||
        normSearch(w.role).includes(q) ||
        normSearch(getWorkerTower(w)).includes(q)
      );
    });
  }, [stayingWorkers, stayingSearch, stayingFilter, excludedIdSet, noDinnerIdSet]);

  // Open print modal pre-synced with screen filter if Ida or Volta is active
  const openPrintListModal = (scope: 'single' | 'all') => {
    setExportMenuOpen(false);
    setPrintModalScope(scope);
    if (scope === 'single' && statusFilter === 'ida') {
      setPrintLegFilter('ida');
    } else if (scope === 'single' && statusFilter === 'volta') {
      setPrintLegFilter('volta');
    } else {
      setPrintLegFilter('todos');
    }
    setPrintModalOpen(true);
  };

  // Trigger vertical (portrait) A4 PDF print cleanly across all browsers
  const triggerPortraitPdfPrint = (mode: PrintMode) => {
    setPrintMode(mode);
    setExportMenuOpen(false);
    setPrintModalOpen(false);

    const styleId = 'ava-portrait-print-override';
    const existingStyle = document.getElementById(styleId);
    if (existingStyle) existingStyle.remove();

    const styleEl = document.createElement('style');
    styleEl.id = styleId;
    styleEl.textContent = `@media print { @page { size: A4 portrait !important; margin: 10mm !important; } }`;
    document.head.appendChild(styleEl);

    const cleanup = () => {
      const el = document.getElementById(styleId);
      if (el) el.remove();
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);

    setTimeout(() => {
      window.print();
      // Fallback cleanup in case afterprint doesn't fire in some iframe previews
      setTimeout(cleanup, 3000);
    }, 150);
  };

  const handleExportMealsPdf = () => {
    if (!selectedTrip || !mealPlan) return;
    setExportMenuOpen(false);
    try {
      const filename = exportMealOrderPdf({
        siteName: activeSite?.name || 'ATMOSPHERE',
        tripTitle: selectedTrip.title,
        departureDate: selectedTrip.departureDate,
        returnDate: selectedTrip.returnDate,
        fridayDate: mealPlan.fridayDate,
        saturdayDate: mealPlan.saturdayDate,
        sundayDate: mealPlan.sundayDate,
        stayingBaseCount: mealPlan.stayingBaseCount,
        noDinnerCount: mealPlan.noDinnerCount,
        dinnerBaseCount: mealPlan.dinnerBaseCount,
        fridayDinner: mealPlan.fridayDinner,
        satBreakfast: mealPlan.satBreakfast,
        satLunch: mealPlan.satLunch,
        satDinner: mealPlan.satDinner,
        sunBreakfast: mealPlan.sunBreakfast,
        sunLunch: mealPlan.sunLunch,
        sunDinner: mealPlan.sunDinner,
        mealNotes: mealDraft.mealNotes,
        workers: stayingWorkers.map((w) => ({
          fullName: w.fullName,
          tower: getWorkerTower(w),
          role: w.role,
          statusLabel: excludedIdSet.has(w.id)
            ? 'Fora do FDS'
            : noDinnerIdSet.has(w.id)
              ? 'Não janta'
              : 'Completo',
        })),
      });
      notify('success', `PDF exportado: ${filename}`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao gerar o PDF do pedido.');
    }
  };

  // Update meal draft helper
  const patchMealDraft = (patch: Partial<TravelMealOverrides>) => {
    setMealDraft((prev) => ({ ...prev, ...patch }));
    setMealDirty(true);
  };

  const toggleWorkerNoDinner = (workerId: number) => {
    const next = new Set(mealDraft.noDinnerWorkerIds ?? []);
    if (next.has(workerId)) next.delete(workerId);
    else next.add(workerId);
    patchMealDraft({ noDinnerWorkerIds: Array.from(next) });
  };

  const toggleWorkerExcluded = (workerId: number) => {
    const next = new Set(mealDraft.excludedWorkerIds ?? []);
    if (next.has(workerId)) next.delete(workerId);
    else next.add(workerId);
    patchMealDraft({ excludedWorkerIds: Array.from(next) });
  };

  const handleSaveMealOverrides = async () => {
    if (!selectedTrip) return;
    setSavingOverrides(true);
    try {
      const currentPersisted = parseMealOverrides(selectedTrip.mealOverridesJson);
      const mergedPayload: TravelMealOverrides = {
        ...mealDraft,
        tripStatus: currentPersisted.tripStatus,
        completedAt: currentPersisted.completedAt,
        completedNotes: currentPersisted.completedNotes,
        returnedPassengerIds: currentPersisted.returnedPassengerIds,
        returnedDates: currentPersisted.returnedDates,
      };
      await apiFetch(`/api/travels/${selectedTrip.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ mealOverridesJson: JSON.stringify(mergedPayload) }),
      });
      setMealDirty(false);
      await refresh();
      notify('success', 'Pedido de alimentação atualizado.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao salvar pedido de alimentação.');
    } finally {
      setSavingOverrides(false);
    }
  };

  const handleTogglePassengerReturned = async (passenger: TravelPassenger) => {
    if (!selectedTrip || !selectedLifecycle) return;
    const nextSet = new Set<number>(
      selectedLifecycle.isCompleted
        ? tripPassengers.map((p) => p.id)
        : Array.from(selectedLifecycle.returnedPassengerIdSet)
    );
    const wasReturned = nextSet.has(passenger.id);
    if (wasReturned) nextSet.delete(passenger.id);
    else nextSet.add(passenger.id);

    setBusyPassengerId(passenger.id);
    try {
      await apiFetch(`/api/travels/${selectedTrip.id}/return-checklist`, {
        method: 'POST',
        body: JSON.stringify({
          returnedPassengerIds: Array.from(nextSet),
          returnDate: /^\d{4}-\d{2}-\d{2}$/.test(returnDateInput) ? returnDateInput : undefined,
        }),
      });
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao atualizar checklist de retorno.');
    } finally {
      setBusyPassengerId(null);
    }
  };

  const handleMarkAllReturned = async (markAll: boolean) => {
    if (!selectedTrip) return;
    setSavingChecklist(true);
    try {
      const res = await apiFetch<{ returnedCount: number; totalPassengers: number }>(
        `/api/travels/${selectedTrip.id}/return-checklist`,
        {
          method: 'POST',
          body: JSON.stringify({
            markAllReturned: markAll,
            returnDate: /^\d{4}-\d{2}-\d{2}$/.test(returnDateInput) ? returnDateInput : undefined,
          }),
        }
      );
      await refresh();
      notify(
        'success',
        markAll
          ? `Todos os ${res.returnedCount} colaboradores marcados como retornados.`
          : 'Marcações de retorno limpas.'
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao atualizar checklist.');
    } finally {
      setSavingChecklist(false);
    }
  };

  const handleCompleteTrip = async () => {
    if (!selectedTrip) return;
    setSavingChecklist(true);
    try {
      const effectiveDate = /^\d{4}-\d{2}-\d{2}$/.test(returnDateInput)
        ? returnDateInput
        : todayISO();
      const res = await apiFetch<{ returnedCount: number; totalPassengers: number }>(
        `/api/travels/${selectedTrip.id}/return-checklist`,
        {
          method: 'POST',
          body: JSON.stringify({
            completeTrip: true,
            markAllReturned: true,
            returnDate: effectiveDate,
            completedAt: `${effectiveDate}T05:00:00`,
            completedNotes: returnNotesInput.trim(),
          }),
        }
      );
      await refresh();
      notify(
        'success',
        `Viagem concluída — ${res.returnedCount} colaborador(es) liberados na obra.`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao concluir viagem.');
    } finally {
      setSavingChecklist(false);
    }
  };

  const handleReopenTrip = async () => {
    if (!selectedTrip) return;
    setSavingChecklist(true);
    try {
      await apiFetch(`/api/travels/${selectedTrip.id}/return-checklist`, {
        method: 'POST',
        body: JSON.stringify({ reopenTrip: true }),
      });
      await refresh();
      notify('success', 'Viagem reaberta como agendada para acompanhamento.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao reabrir viagem.');
    } finally {
      setSavingChecklist(false);
    }
  };

  const handleSeedInitial = async () => {
    if (!effectiveSiteId) return;
    setSeedingInitial(true);
    try {
      const res = await apiFetch<{ createdTrips: number; createdPassengers: number }>(
        '/api/travels/seed-initial',
        {
          method: 'POST',
          body: JSON.stringify({ worksiteId: effectiveSiteId }),
        }
      );
      await refresh();
      notify(
        'success',
        res.createdTrips > 0
          ? `Programação lançada: ${res.createdTrips} viagem(ns) e ${res.createdPassengers} passageiro(s).`
          : 'As viagens iniciais já estão registradas no sistema.'
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao carregar viagens iniciais.');
    } finally {
      setSeedingInitial(false);
    }
  };

  const handleUpdatePassenger = async (
    passenger: TravelPassenger,
    patch: Partial<{ travelStatus: TravelPassengerStatus; stayingForFridayDinner: boolean }>
  ) => {
    setBusyPassengerId(passenger.id);
    try {
      await apiFetch(`/api/travels/passengers/${passenger.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao atualizar passageiro.');
    } finally {
      setBusyPassengerId(null);
    }
  };

  const handleRemovePassenger = async (passenger: TravelPassenger) => {
    setBusyPassengerId(passenger.id);
    try {
      await apiFetch(`/api/travels/passengers/${passenger.id}`, { method: 'DELETE' });
      await refresh();
      notify('success', `${passenger.workerName} removido da lista de viagem.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao remover colaborador.');
    } finally {
      setBusyPassengerId(null);
    }
  };

  const handleDeleteTrip = async (trip: TravelTrip) => {
    try {
      await apiFetch(`/api/travels/${trip.id}`, { method: 'DELETE' });
      setSelectedTripId(null);
      await refresh();
      notify('success', `Viagem "${trip.title}" excluída.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao excluir viagem.');
    }
  };

  // Open Create Trip Modal
  const openCreateTripModal = (preset?: 'ab' | 'gh' | 'recesso') => {
    setEditingTrip(null);
    const nextFri = getNextFridayISO();
    if (preset === 'recesso') {
      setFormTitle('Recesso de Fim de Ano — Todas as Equipes');
      setFormType('recesso');
      setFormSelectedTowers([...towerRotationOptions]);
      setFormDepartureDate('2026-12-18');
      setFormReturnDate('2027-01-04');
      setFormAbsentDates('');
      setFormNotes(
        'Parada geral para recesso de fim de ano. Saída em 18/12/2026 (sexta-feira — expediente reduzido até 16h) e retorno em 04/01/2027.'
      );
      setFormSelectedWorkerIds(siteWorkers.map((w) => w.id));
    } else if (preset === 'ab') {
      setFormTitle('Viagem da Semana — Torres A e B');
      setFormType('rotacao_semanal');
      setFormSelectedTowers(['Torre A', 'Torre B']);
      setFormDepartureDate(nextFri);
      setFormReturnDate(addDaysISO(nextFri, 2));
      setFormAbsentDates(addDaysISO(nextFri, 1));
      setFormNotes('Rodízio semanal — equipes das Torres A e B.');
      const matched = siteWorkers
        .filter((w) => {
          const tw = getWorkerTower(w);
          return (
            matchesTeamTowerFilter(tw, 'Torre A' as TeamTowerFilter) ||
            matchesTeamTowerFilter(tw, 'Torre B' as TeamTowerFilter)
          );
        })
        .map((w) => w.id);
      setFormSelectedWorkerIds(matched);
    } else {
      const towers = preset === 'gh' ? ['Torre G', 'Torre H'] : ['Torre A', 'Torre B'];
      setFormTitle(
        preset === 'gh' ? 'Viagem da Semana — Torres G e H' : 'Viagem da Semana — Torres A e B'
      );
      setFormType('rotacao_semanal');
      setFormSelectedTowers(towers);
      setFormDepartureDate(nextFri);
      setFormReturnDate(addDaysISO(nextFri, 2));
      setFormAbsentDates(addDaysISO(nextFri, 1));
      setFormNotes('');
      const matched = siteWorkers
        .filter((w) => {
          const tw = getWorkerTower(w);
          return towers.some((t) => matchesTeamTowerFilter(tw, t as TeamTowerFilter));
        })
        .map((w) => w.id);
      setFormSelectedWorkerIds(matched);
    }
    setFormWorkerSearch('');
    setTripModalOpen(true);
  };

  const openEditTripModal = (trip: TravelTrip) => {
    setEditingTrip(trip);
    setFormTitle(trip.title);
    setFormType(trip.tripType);
    setFormSelectedTowers(
      trip.towers
        ? trip.towers
            .split(/[,/]| e /i)
            .map((s) => s.trim())
            .filter(Boolean)
        : []
    );
    setFormDepartureDate(trip.departureDate);
    setFormReturnDate(trip.returnDate);
    setFormAbsentDates(trip.absentDates || '');
    setFormNotes(trip.notes || '');
    setFormSelectedWorkerIds([]);
    setTripModalOpen(true);
  };

  const toggleFormTower = (tower: string) => {
    setFormSelectedTowers((prev) => {
      const next = prev.includes(tower) ? prev.filter((t) => t !== tower) : [...prev, tower];
      if (!editingTrip) {
        // Auto-select active workers in selected towers
        const matched = siteWorkers
          .filter((w) => {
            const tw = getWorkerTower(w);
            return next.some((t) => matchesTeamTowerFilter(tw, t as TeamTowerFilter));
          })
          .map((w) => w.id);
        setFormSelectedWorkerIds(matched);
        if (next.length > 0 && formType === 'rotacao_semanal') {
          const allTorres = next.every((t) => /^Torre\s+/i.test(t));
          const cleanNames = next.map((t) => t.replace(/^Torre\s+/i, ''));
          const label =
            next.length === towerRotationOptions.length
              ? 'Todas as Áreas'
              : next.length === 1
                ? next[0]
                : allTorres
                  ? `Torres ${cleanNames.join(' e ')}`
                  : next.join(' e ');
          setFormTitle(`Viagem da Semana — ${label}`);
        }
      }
      return next;
    });
  };

  const handleSubmitTripForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveSiteId) return;
    if (!formTitle.trim()) {
      notify('warning', 'Informe o título da viagem.');
      return;
    }

    const towersLabel =
      formType === 'recesso'
        ? 'Todas as Torres'
        : formSelectedTowers.length === 0
          ? 'Personalizada'
          : formSelectedTowers.length === towerRotationOptions.length
            ? 'Todas as Torres'
            : formSelectedTowers.join(', ');

    setSavingTrip(true);
    try {
      if (editingTrip) {
        await apiFetch(`/api/travels/${editingTrip.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: formTitle.trim(),
            tripType: formType,
            towers: towersLabel,
            departureDate: formDepartureDate,
            returnDate: formReturnDate,
            absentDates: formAbsentDates.trim(),
            notes: formNotes.trim(),
          }),
        });
        notify('success', 'Viagem atualizada.');
      } else {
        const chosenSet = new Set(formSelectedWorkerIds);
        const passengersPayload = siteWorkers
          .filter((w) => chosenSet.has(w.id))
          .map((w) => ({
            workerId: w.id,
            workerName: w.fullName,
            cpf: getWorkerCpf(w),
            role: w.role,
            tower: getWorkerTower(w),
            travelStatus: 'ida_volta' as const,
            stayingForFridayDinner: false,
            notes: '',
          }));

        const computedAbsent =
          formAbsentDates.trim() ||
          (formType === 'rotacao_semanal' ? addDaysISO(formDepartureDate, 1) : '');

        const created = await apiFetch<TravelTrip>('/api/travels', {
          method: 'POST',
          body: JSON.stringify({
            worksiteId: effectiveSiteId,
            title: formTitle.trim(),
            tripType: formType,
            towers: towersLabel,
            departureDate: formDepartureDate,
            returnDate: formReturnDate,
            absentDates: computedAbsent,
            notes: formNotes.trim(),
            mealOverridesJson: '{}',
            passengers: passengersPayload,
          }),
        });
        setSelectedTripId(created.id);
        notify(
          'success',
          `Viagem criada com ${passengersPayload.length} colaborador(es) selecionado(s).`
        );
      }
      setTripModalOpen(false);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao salvar viagem.');
    } finally {
      setSavingTrip(false);
    }
  };

  const handleAddPassengers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTrip) return;

    const payload: Array<{
      workerId: number | null;
      workerName: string;
      cpf: string;
      role: string;
      tower: string;
      travelStatus: TravelPassengerStatus;
      stayingForFridayDinner: boolean;
      notes: string;
    }> = [];

    const pickedSet = new Set(addPickWorkerIds);
    for (const w of siteWorkers) {
      if (pickedSet.has(w.id)) {
        payload.push({
          workerId: w.id,
          workerName: w.fullName,
          cpf: getWorkerCpf(w),
          role: w.role,
          tower: getWorkerTower(w),
          travelStatus: addPickStatus,
          stayingForFridayDinner: false,
          notes: '',
        });
      }
    }

    if (customPassengerName.trim().length >= 2) {
      payload.push({
        workerId: null,
        workerName: customPassengerName.trim(),
        cpf: customPassengerCpf.trim(),
        role: '',
        tower: customPassengerTower.trim() || selectedTrip.towers || '',
        travelStatus: addPickStatus,
        stayingForFridayDinner: false,
        notes: '',
      });
    }

    if (payload.length === 0) {
      notify('warning', 'Selecione ao menos um colaborador ou informe um nome.');
      return;
    }

    setSavingPassengers(true);
    try {
      const res = await apiFetch<{ inserted: number }>(
        `/api/travels/${selectedTrip.id}/passengers`,
        {
          method: 'POST',
          body: JSON.stringify({ passengers: payload }),
        }
      );
      setAddPassengerOpen(false);
      setAddPickWorkerIds([]);
      setCustomPassengerName('');
      setCustomPassengerCpf('');
      setCustomPassengerTower('');
      await refresh();
      notify('success', `${res.inserted} colaborador(es) adicionado(s) à lista de viagem.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao adicionar colaborador.');
    } finally {
      setSavingPassengers(false);
    }
  };

  // Copy Travel List for WhatsApp (respects active status filter if applied)
  const handleCopyTravelWhatsApp = async () => {
    if (!selectedTrip) return;
    const listToCopy =
      statusFilter === 'todos'
        ? tripPassengers
        : tripPassengers.filter((p) => p.travelStatus === statusFilter);
    const filterLine =
      statusFilter !== 'todos' ? [`Filtro: ${TRAVEL_STATUS_LABELS[statusFilter]}`] : [];
    const lines = [
      `*${selectedTrip.title.toUpperCase()}*`,
      `Obra: ${activeSite?.name || 'ATMOSPHERE'}`,
      `Saída: ${formatDateBR(selectedTrip.departureDate)} · Retorno: ${formatDateBR(selectedTrip.returnDate)}`,
      ...filterLine,
      `Total: ${listToCopy.length} colaborador(es)`,
      '',
      ...listToCopy.map(
        (p, idx) =>
          `${String(idx + 1).padStart(2, '0')}. ${p.workerName}${p.cpf ? ` — CPF: ${p.cpf}` : ''} (${TRAVEL_STATUS_LABELS[p.travelStatus]})`
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      notify(
        'success',
        statusFilter !== 'todos'
          ? `Lista filtrada (${TRAVEL_STATUS_LABELS[statusFilter]}) copiada para o WhatsApp.`
          : 'Lista de viagem copiada para o WhatsApp.'
      );
    } catch {
      notify('error', 'Não foi possível copiar automaticamente.');
    }
  };

  // Copy Weekend Meal Order for WhatsApp
  const handleCopyMealsWhatsApp = async () => {
    if (!selectedTrip || !mealPlan) return;
    const noDinnerNames = stayingWorkers
      .filter((w) => noDinnerIdSet.has(w.id) && !excludedIdSet.has(w.id))
      .map((w) => w.fullName);

    const lines = [
      `*PEDIDO DE ALIMENTAÇÃO — FIM DE SEMANA*`,
      `Obra: ${activeSite?.name || 'ATMOSPHERE'}`,
      `Referência: ${selectedTrip.title}`,
      `Colaboradores que ficam: ${mealPlan.stayingBaseCount}${mealPlan.noDinnerCount > 0 ? ` (${mealPlan.noDinnerCount} não jantam → ${mealPlan.dinnerBaseCount} jantas)` : ''}`,
      '',
      `*Sexta-feira (${formatDateBR(mealPlan.fridayDate)}):*`,
      `• Janta: ${mealPlan.fridayDinner}`,
      '',
      `*Sábado (${formatDateBR(mealPlan.saturdayDate)}):*`,
      `• Café da manhã: ${mealPlan.satBreakfast}`,
      `• Almoço: ${mealPlan.satLunch}`,
      `• Janta: ${mealPlan.satDinner}`,
      '',
      `*Domingo (${formatDateBR(mealPlan.sundayDate)}):*`,
      `• Café da manhã: ${mealPlan.sunBreakfast}`,
      `• Almoço: ${mealPlan.sunLunch}`,
      `• Janta: ${mealPlan.sunDinner}`,
    ];

    if (mealDraft.supplierName?.trim()) {
      lines.push('', `Fornecedor: ${mealDraft.supplierName.trim()}`);
    }
    if (mealDraft.mealNotes?.trim()) {
      lines.push(`Obs.: ${mealDraft.mealNotes.trim()}`);
    }
    if (noDinnerNames.length > 0) {
      lines.push('', `Marcados como "Não janta" (${noDinnerNames.length}): ${noDinnerNames.join(', ')}`);
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      notify('success', 'Pedido de alimentação copiado para o WhatsApp.');
    } catch {
      notify('error', 'Não foi possível copiar automaticamente.');
    }
  };

  // Export Multi-Tab Styled Excel (.xlsx) — strictly inside Exportar menu
  const handleExportExcel = () => {
    if (!selectedTrip || !mealPlan) return;
    const navyHeader = (value: string, align: 'left' | 'center' = 'left'): StyledExcelCell => ({
      value,
      bgHex: '#1E3A5F',
      textHex: '#FFFFFF',
      bold: true,
      align,
    });

    const travelingRows: StyledExcelCell[][] = tripPassengers.map((p, idx) => [
      { value: idx + 1, align: 'center' },
      { value: p.workerName, bold: true },
      { value: p.cpf || 'Não informado', align: 'center' },
      { value: p.tower || selectedTrip.towers || '', align: 'center' },
      { value: p.role || '' },
      {
        value: TRAVEL_STATUS_LABELS[p.travelStatus],
        align: 'center',
        bold: true,
        bgHex:
          p.travelStatus === 'ida_volta'
            ? '#DBEAFE'
            : p.travelStatus === 'volta'
              ? '#FEF3C7'
              : '#F3F4F6',
      },
    ]);

    const stayingRows: StyledExcelCell[][] = stayingWorkers.map((w, idx) => {
      const isExcluded = excludedIdSet.has(w.id);
      const isNoDinner = noDinnerIdSet.has(w.id);
      return [
        { value: idx + 1, align: 'center' },
        { value: w.fullName, bold: true },
        { value: getWorkerTower(w), align: 'center' },
        { value: w.role },
        { value: isExcluded ? 'Fora do pedido' : 'Sim', align: 'center' },
        {
          value: isExcluded ? '—' : isNoDinner ? 'Não janta' : 'Janta normal',
          align: 'center',
          bgHex: isExcluded ? '#F3F4F6' : isNoDinner ? '#FEF3C7' : '#DCFCE7',
        },
      ];
    });

    const mealRows: StyledExcelCell[][] = [
      [{ value: 'Sexta-feira', bold: true }, { value: formatDateBR(mealPlan.fridayDate), align: 'center' }, { value: 'Janta' }, { value: mealPlan.fridayDinner, align: 'center', bold: true }],
      [{ value: 'Sábado', bold: true }, { value: formatDateBR(mealPlan.saturdayDate), align: 'center' }, { value: 'Café da Manhã' }, { value: mealPlan.satBreakfast, align: 'center', bold: true }],
      [{ value: 'Sábado', bold: true }, { value: formatDateBR(mealPlan.saturdayDate), align: 'center' }, { value: 'Almoço' }, { value: mealPlan.satLunch, align: 'center', bold: true }],
      [{ value: 'Sábado', bold: true }, { value: formatDateBR(mealPlan.saturdayDate), align: 'center' }, { value: 'Janta' }, { value: mealPlan.satDinner, align: 'center', bold: true }],
      [{ value: 'Domingo', bold: true }, { value: formatDateBR(mealPlan.sundayDate), align: 'center' }, { value: 'Café da Manhã' }, { value: mealPlan.sunBreakfast, align: 'center', bold: true }],
      [{ value: 'Domingo', bold: true }, { value: formatDateBR(mealPlan.sundayDate), align: 'center' }, { value: 'Almoço' }, { value: mealPlan.sunLunch, align: 'center', bold: true }],
      [{ value: 'Domingo', bold: true }, { value: formatDateBR(mealPlan.sundayDate), align: 'center' }, { value: 'Janta' }, { value: mealPlan.sunDinner, align: 'center', bold: true }],
      [
        { value: 'TOTAL REFEIÇÕES', bold: true, bgHex: '#F1F5F9' },
        { value: `${mealPlan.stayingBaseCount} ficam · ${mealPlan.noDinnerCount} não jantam`, bgHex: '#F1F5F9' },
        { value: 'Fim de Semana', bgHex: '#F1F5F9' },
        { value: mealPlan.totalMeals, align: 'center', bold: true, bgHex: '#F1F5F9' },
      ],
    ];

    exportStyledTravelMealsWorkbook({
      tripTitle: selectedTrip.title,
      worksiteCode: activeSite?.code || 'OBRA',
      sheets: [
        {
          name: 'Lista de Viagem',
          headerCells: [
            navyHeader('Nº', 'center'),
            navyHeader('Nome do Funcionário'),
            navyHeader('CPF', 'center'),
            navyHeader('Torre', 'center'),
            navyHeader('Função'),
            navyHeader('Status', 'center'),
          ],
          dataRows: travelingRows,
          colWidths: [6, 38, 18, 16, 22, 16],
        },
        {
          name: 'Quem Fica',
          headerCells: [
            navyHeader('Nº', 'center'),
            navyHeader('Nome do Funcionário'),
            navyHeader('Torre', 'center'),
            navyHeader('Função'),
            navyHeader('Refeições FDS', 'center'),
            navyHeader('Janta', 'center'),
          ],
          dataRows: stayingRows,
          colWidths: [6, 38, 16, 22, 16, 16],
        },
        {
          name: 'Pedido Alimentacao',
          headerCells: [
            navyHeader('Dia'),
            navyHeader('Data', 'center'),
            navyHeader('Refeição'),
            navyHeader('Quantidade', 'center'),
          ],
          dataRows: mealRows,
          colWidths: [18, 28, 22, 14],
        },
      ],
    });
    notify('success', 'Planilha de viagem e alimentação exportada em Excel (.xlsx).');
  };

  // Trips to render in the vertical A4 PDF print layout
  const tripsForPrint = useMemo(() => {
    if (printMode === 'all') return siteTrips;
    return selectedTrip ? [selectedTrip] : [];
  }, [printMode, siteTrips, selectedTrip]);

  // Live counts inside the print filter modal (Ida, Volta, Completa)
  const printModalCounts = useMemo(() => {
    const scopeTrips = printModalScope === 'all' ? siteTrips : selectedTrip ? [selectedTrip] : [];
    let totalAll = 0;
    let totalIda = 0;
    let totalVolta = 0;
    let totalMatched = 0;
    let matchedTripsCount = 0;

    for (const trip of scopeTrips) {
      const list = passengersByTripId.get(trip.id) ?? [];
      let tripMatched = 0;
      for (const p of list) {
        totalAll++;
        if (matchesPrintLegFilter(p.travelStatus, 'ida')) totalIda++;
        if (matchesPrintLegFilter(p.travelStatus, 'volta')) totalVolta++;
        if (matchesPrintLegFilter(p.travelStatus, printLegFilter)) {
          totalMatched++;
          tripMatched++;
        }
      }
      if (tripMatched > 0) matchedTripsCount++;
    }

    return {
      totalAll,
      totalIda,
      totalVolta,
      totalMatched,
      matchedTripsCount,
    };
  }, [printModalScope, siteTrips, selectedTrip, passengersByTripId, printLegFilter]);

  const availableWorkersToAdd = useMemo(() => {
    const q = normSearch(addPickSearch);
    return siteWorkers.filter((w) => {
      if (travelingWorkerIdSet.has(w.id)) return false;
      if (!q) return true;
      return (
        normSearch(w.fullName).includes(q) ||
        normSearch(w.role).includes(q) ||
        normSearch(getWorkerTower(w)).includes(q)
      );
    });
  }, [siteWorkers, travelingWorkerIdSet, addPickSearch]);

  const modalFilteredWorkers = useMemo(() => {
    const q = normSearch(formWorkerSearch);
    return siteWorkers.filter((w) => {
      if (!q) return true;
      return (
        normSearch(w.fullName).includes(q) ||
        normSearch(w.role).includes(q) ||
        normSearch(getWorkerTower(w)).includes(q)
      );
    });
  }, [siteWorkers, formWorkerSearch]);

  return (
    <div className="space-y-6">
      {/* ============================================================
          SCREEN UI (NO-PRINT) — CLEAN APP-NATIVE, ZERO SPREADSHEET GRID
          ============================================================ */}
      <div className="space-y-6 no-print">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <p className="text-xs text-zinc-500">
              {activeSite ? `${activeSite.code} · ${activeSite.name}` : 'Selecione uma obra'} · Rodízio semanal por torres, recesso e pedido de refeições
            </p>
            <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-zinc-900">
              Viagens & Alimentação
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!effectiveSiteId}
              onClick={() => openCreateTripModal('ab')}
              className="min-h-[40px] inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nova Viagem</span>
            </button>

            {/* Exportar Dropdown — Vertical A4 PDFs, WhatsApp & Excel */}
            <div className="relative" ref={exportMenuRef}>
              <button
                type="button"
                disabled={siteTrips.length === 0}
                onClick={() => setExportMenuOpen((v) => !v)}
                className="min-h-[40px] inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-4 h-4 text-zinc-600" />
                <span>Exportar</span>
                <ChevronDown className="w-3.5 h-3.5 text-zinc-500" />
              </button>

              {exportMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-72 rounded-xl border border-zinc-200 bg-white shadow-lg py-1.5 z-40">
                  <button
                    type="button"
                    disabled={!selectedTrip}
                    onClick={() => openPrintListModal('single')}
                    className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                  >
                    <Printer className="w-4 h-4 text-amber-700 shrink-0" />
                    <div>
                      <div className="font-semibold text-zinc-900">Imprimir / PDF — Esta Viagem (A4)</div>
                      <div className="text-[11px] text-zinc-500">Escolha Lista de Ida, Lista de Volta ou Completa</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={siteTrips.length === 0}
                    onClick={() => openPrintListModal('all')}
                    className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                  >
                    <FileText className="w-4 h-4 text-zinc-700 shrink-0" />
                    <div>
                      <div className="font-semibold text-zinc-900">
                        Imprimir / PDF — Todas as Viagens ({siteTrips.length})
                      </div>
                      <div className="text-[11px] text-zinc-500">Consolidado A4 retrato (Ida, Volta ou Completa)</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={!selectedTrip || !mealPlan}
                    onClick={handleExportMealsPdf}
                    className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                  >
                    <UtensilsCrossed className="w-4 h-4 text-emerald-700 shrink-0" />
                    <div>
                      <div className="font-semibold text-zinc-900">PDF Vertical — Pedido de Alimentação</div>
                      <div className="text-[11px] text-zinc-500">Baixar PDF com refeições Sex/Sáb/Dom + lista</div>
                    </div>
                  </button>

                  <div className="my-1 border-t border-zinc-100" />

                  <button
                    type="button"
                    disabled={!selectedTrip}
                    onClick={() => {
                      setExportMenuOpen(false);
                      void handleCopyTravelWhatsApp();
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                  >
                    <Copy className="w-4 h-4 text-zinc-600 shrink-0" />
                    <div>
                      <div className="font-semibold text-zinc-900">Copiar Lista de Viagem (WhatsApp)</div>
                      <div className="text-[11px] text-zinc-500">Nomes, CPFs e Ida/Volta prontos</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={!selectedTrip || !mealPlan}
                    onClick={() => {
                      setExportMenuOpen(false);
                      void handleCopyMealsWhatsApp();
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                  >
                    <Copy className="w-4 h-4 text-emerald-700 shrink-0" />
                    <div>
                      <div className="font-semibold text-zinc-900">Copiar Pedido de Alimentação</div>
                      <div className="text-[11px] text-zinc-500">Quantidades de Sex/Sáb/Dom para cozinha</div>
                    </div>
                  </button>

                  <div className="my-1 border-t border-zinc-100" />

                  <button
                    type="button"
                    disabled={!selectedTrip || !mealPlan}
                    onClick={() => {
                      setExportMenuOpen(false);
                      handleExportExcel();
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
                    <div>
                      <div className="font-semibold text-zinc-900">Exportar Planilha Excel (.xlsx)</div>
                      <div className="text-[11px] text-zinc-500">3 abas: Viajando, Quem Fica e Refeições</div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Empty State / Initial Loader */}
        {siteTrips.length === 0 ? (
          <div className="rounded-xl border border-zinc-200 bg-white p-10 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-zinc-900 text-amber-500 flex items-center justify-center mx-auto">
              <Bus className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-zinc-900">Nenhuma viagem cadastrada ainda</h2>
              <p className="mt-1 text-sm text-zinc-600 max-w-lg mx-auto">
                Carregue a lista atual das Torres G e H (41 colaboradores) + o Recesso de Fim de Ano (18/12 a 04/01), ou monte uma nova viagem por torre.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                disabled={seedingInitial || !effectiveSiteId}
                onClick={() => void handleSeedInitial()}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-amber-400" />
                <span>{seedingInitial ? 'Carregando...' : 'Lançar Torres G e H (41) + Recesso (18/12)'}</span>
              </button>
              <button
                type="button"
                disabled={!effectiveSiteId}
                onClick={() => openCreateTripModal('ab')}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-lg border border-zinc-300 bg-white px-4 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Criar Viagem Manual</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Trip Status Filter Bar (Todas / Agendadas / Concluídas) */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-zinc-200/70">
                {(
                  [
                    { id: 'todas', label: `Todas (${tripFilterCounts.todas})` },
                    { id: 'agendada', label: `Agendadas (${tripFilterCounts.agendada})` },
                    { id: 'concluida', label: `Concluídas (${tripFilterCounts.concluida})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTripListFilter(tab.id)}
                    className={`min-h-[32px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      tripListFilter === tab.id
                        ? 'bg-white text-zinc-900 shadow-2xs'
                        : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-zinc-500">
                Conclua a viagem no checklist de retorno para liberar todos os funcionários no apontamento do dia.
              </p>
            </div>

            {/* Trip Selector Bar */}
            <div className="flex items-stretch gap-3 overflow-x-auto pb-1">
              {filteredSiteTrips.length === 0 ? (
                <div className="rounded-xl border border-zinc-200 bg-white px-5 py-4 text-xs text-zinc-500">
                  Nenhuma viagem {tripListFilter === 'concluida' ? 'concluída' : 'agendada'} nesta obra.
                </div>
              ) : (
                filteredSiteTrips.map((trip) => {
                  const isSelected = trip.id === selectedTrip?.id;
                  const count = (passengersByTripId.get(trip.id) ?? []).length;
                  const meta = lifecycleByTripId.get(trip.id);
                  const isCompleted = Boolean(meta?.isCompleted);
                  const returnedCount = meta?.returnedCount ?? 0;
                  return (
                    <button
                      key={trip.id}
                      type="button"
                      onClick={() => setSelectedTripId(trip.id)}
                      className={`min-w-[275px] text-left rounded-xl border px-4 py-3 transition-all shrink-0 cursor-pointer ${
                        isSelected
                          ? 'border-zinc-900 bg-zinc-900 text-white shadow-xs'
                          : isCompleted
                            ? 'border-emerald-200 bg-emerald-50/35 text-zinc-900 hover:border-emerald-400'
                            : 'border-zinc-200 bg-white text-zinc-900 hover:border-zinc-400'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-[11px] font-semibold ${
                            isCompleted
                              ? isSelected
                                ? 'text-emerald-400'
                                : 'text-emerald-700'
                              : isSelected
                                ? 'text-amber-400'
                                : trip.tripType === 'recesso'
                                  ? 'text-sky-700'
                                  : 'text-amber-700'
                          }`}
                        >
                          {isCompleted ? 'Concluída' : 'Agendada'} · {TRAVEL_TRIP_TYPE_LABELS[trip.tripType]}
                        </span>
                        <span
                          className={`text-xs font-mono tabular-nums font-semibold ${
                            isCompleted
                              ? isSelected
                                ? 'text-emerald-300'
                                : 'text-emerald-700'
                              : isSelected
                                ? 'text-zinc-200'
                                : 'text-zinc-700'
                          }`}
                        >
                          {isCompleted
                            ? `${count} liberados`
                            : returnedCount > 0
                              ? `${returnedCount}/${count} ret.`
                              : `${count} fora`}
                        </span>
                      </div>
                      <div className="mt-1 text-sm font-semibold truncate">{trip.title}</div>
                      <div
                        className={`mt-1 text-xs font-mono tabular-nums ${
                          isSelected ? 'text-zinc-400' : 'text-zinc-500'
                        }`}
                      >
                        Saída {formatDateBR(trip.departureDate)} → Retorno {formatDateBR(trip.returnDate)}
                      </div>
                    </button>
                  );
                })
              )}

              <button
                type="button"
                onClick={() => openCreateTripModal('ab')}
                className="min-w-[160px] rounded-xl border border-dashed border-zinc-300 bg-white/60 hover:bg-white hover:border-zinc-400 px-4 py-3 flex flex-col items-center justify-center gap-1 text-xs font-semibold text-zinc-600 hover:text-zinc-900 shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4 text-amber-600" />
                <span>Programar Próxima</span>
              </button>
            </div>

            {selectedTrip && mealPlan && selectedLifecycle && (
              <>
                {/* Trip Return Status & Quick Completion Banner */}
                {selectedLifecycle.isCompleted ? (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-emerald-950">
                          Viagem Concluída — Retorno confirmado em{' '}
                          {formatDateBR(selectedLifecycle.completedDate || selectedTrip.returnDate)}
                        </div>
                        <p className="mt-0.5 text-xs text-emerald-900/80">
                          Todos os {tripPassengers.length} colaborador(es) retornaram e estão liberados para trabalhar na obra.
                          {selectedLifecycle.completedNotes ? ` · ${selectedLifecycle.completedNotes}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSubTab('retorno')}
                        className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 text-xs font-semibold text-emerald-900 hover:bg-emerald-50 whitespace-nowrap cursor-pointer"
                      >
                        <ClipboardCheck className="w-3.5 h-3.5" />
                        <span>Ver Checklist</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingChecklist}
                        onClick={() => void handleReopenTrip()}
                        className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reabrir Viagem</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/55 px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <ClipboardCheck className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-zinc-900">
                          Viagem Agendada — Checklist de Retorno ({selectedLifecycle.returnedCount}/
                          {tripPassengers.length} confirmados)
                        </div>
                        <p className="mt-0.5 text-xs text-zinc-600">
                          Marque quem já retornou ou conclua a viagem assim que todos chegarem para liberá-los no apontamento.
                        </p>
                        {tripPassengers.length > 0 && (
                          <div className="mt-2 h-1.5 w-full max-w-sm rounded-full bg-amber-200/70 overflow-hidden">
                            <div
                              className="h-full bg-emerald-600 transition-all"
                              style={{
                                width: `${Math.round(
                                  (selectedLifecycle.returnedCount / tripPassengers.length) * 100
                                )}%`,
                              }}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSubTab('retorno')}
                        className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 whitespace-nowrap cursor-pointer"
                      >
                        <ClipboardCheck className="w-3.5 h-3.5 text-amber-700" />
                        <span>Abrir Checklist</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingChecklist}
                        onClick={() => void handleCompleteTrip()}
                        className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>
                          {savingChecklist
                            ? 'Concluindo...'
                            : 'Concluir Viagem (Todos Retornaram)'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Unified 4-Metric Flat Strip */}
                <div className="rounded-xl border border-zinc-200 bg-white grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-zinc-200/80 overflow-hidden">
                  <div className="px-5 py-4">
                    <div className="flex items-center justify-between text-xs text-zinc-500">
                      <span>{selectedLifecycle.isCompleted ? 'Retornaram / Liberados' : 'Viajando'}</span>
                      {selectedLifecycle.isCompleted ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Bus className="w-3.5 h-3.5 text-zinc-400" />
                      )}
                    </div>
                    <div
                      className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
                        selectedLifecycle.isCompleted ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {selectedLifecycle.isCompleted
                        ? `${selectedLifecycle.returnedCount}/${tripPassengers.length}`
                        : tripPassengers.length}
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-500 truncate">
                      {selectedLifecycle.isCompleted
                        ? 'Viagem concluída · 100% na obra'
                        : selectedLifecycle.returnedCount > 0
                          ? `${selectedLifecycle.returnedCount} retornaram · ${Math.max(
                              0,
                              tripPassengers.length - selectedLifecycle.returnedCount
                            )} pendente(s)`
                          : passengerStatusCounts.volta === 0 &&
                              passengerStatusCounts.ida === 0 &&
                              passengerStatusCounts.naoInformado === 0
                            ? `Todos Ida / Volta (${passengerStatusCounts.idaVolta})`
                            : [
                                passengerStatusCounts.idaVolta > 0
                                  ? `${passengerStatusCounts.idaVolta} ida/volta`
                                  : '',
                                passengerStatusCounts.ida > 0
                                  ? `${passengerStatusCounts.ida} ida`
                                  : '',
                                passengerStatusCounts.volta > 0
                                  ? `${passengerStatusCounts.volta} volta`
                                  : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                    </p>
                  </div>

                  <div className="px-5 py-4">
                    <div className="flex items-center justify-between text-xs text-zinc-500">
                      <span>Ficam na Obra</span>
                      <Users className="w-3.5 h-3.5 text-zinc-400" />
                    </div>
                    <div className="mt-1.5 text-2xl font-bold text-emerald-700 font-mono tabular-nums">
                      {mealPlan.stayingBaseCount}
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-500 truncate">
                      Base para café e almoço (Sáb/Dom)
                    </p>
                  </div>

                  <div className="px-5 py-4">
                    <div className="flex items-center justify-between text-xs text-zinc-500">
                      <span>Não Jantam</span>
                      <UtensilsCrossed className="w-3.5 h-3.5 text-zinc-400" />
                    </div>
                    <div className="mt-1.5 text-2xl font-bold text-zinc-900 font-mono tabular-nums">
                      {mealPlan.noDinnerCount}
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-500 truncate">
                      Pedido de janta: {mealPlan.dinnerBaseCount} por noite
                    </p>
                  </div>

                  <div className="px-5 py-4">
                    <div className="flex items-center justify-between text-xs text-zinc-500">
                      <span>Período da Viagem</span>
                      <Calendar className="w-3.5 h-3.5 text-zinc-400" />
                    </div>
                    <div className="mt-1.5 text-base font-bold text-zinc-900 font-mono tabular-nums">
                      {formatDateBR(selectedTrip.departureDate)} → {formatDateBR(selectedTrip.returnDate)}
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-500 truncate">
                      {selectedTrip.towers || 'Equipes selecionadas'} ·{' '}
                      {selectedLifecycle.isCompleted
                        ? 'Concluída'
                        : isTravelDepartureScheduleOpen(selectedTrip)
                          ? 'Horário de saída em aberto'
                          : 'Saída após 16h'}
                    </p>
                  </div>
                </div>

                {/* Sub-Tab Switcher + Trip Quick Actions */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-zinc-200/70 self-start">
                    <button
                      type="button"
                      onClick={() => setSubTab('viagem')}
                      className={`min-h-[34px] px-3.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        subTab === 'viagem'
                          ? 'bg-white text-zinc-900 shadow-xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Lista de Viagem ({tripPassengers.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubTab('retorno')}
                      className={`min-h-[34px] px-3.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5 ${
                        subTab === 'retorno'
                          ? 'bg-white text-zinc-900 shadow-xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      <ClipboardCheck className="w-3.5 h-3.5 text-emerald-700" />
                      <span>
                        Checklist de Retorno ({selectedLifecycle.returnedCount}/{tripPassengers.length})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubTab('alimentacao')}
                      className={`min-h-[34px] px-3.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        subTab === 'alimentacao'
                          ? 'bg-white text-zinc-900 shadow-xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Alimentação · Quem Fica ({mealPlan.stayingBaseCount})
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openPrintListModal('single')}
                      className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5 text-amber-700" />
                      <span>Imprimir Lista</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditTripModal(selectedTrip)}
                      className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 text-zinc-500" />
                      <span>Editar Viagem</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteTrip(selectedTrip)}
                      className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-red-600 hover:bg-red-50 whitespace-nowrap cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Excluir</span>
                    </button>
                  </div>
                </div>

                {/* ====================================================
                    SUB-TAB 1: PASSENGERS LIST (CLEAN HAIRLINE LIST)
                    ==================================================== */}
                {subTab === 'viagem' && (
                  <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
                    <div className="px-5 py-4 border-b border-zinc-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="text-sm font-bold text-zinc-900">{selectedTrip.title}</h2>
                        {selectedTrip.notes && (
                          <p className="mt-0.5 text-xs text-zinc-500">{selectedTrip.notes}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAddPickSearch('');
                          setAddPickWorkerIds([]);
                          setAddPassengerOpen(true);
                        }}
                        className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-xs font-semibold text-white hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <UserPlus className="w-3.5 h-3.5 text-amber-400" />
                        <span>Adicionar Colaborador</span>
                      </button>
                    </div>

                    {/* Search & Filter */}
                    <div className="px-5 py-3 bg-zinc-50/70 border-b border-zinc-100 flex flex-wrap items-center gap-2.5">
                      <div className="relative flex-1 min-w-[200px]">
                        <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Buscar por nome, CPF, torre ou função..."
                          className="w-full min-h-[36px] rounded-lg border border-zinc-200 bg-white pl-8 pr-3 text-xs text-zinc-900 focus:border-amber-600 focus:outline-none"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-zinc-200/70">
                          {(
                            [
                              { id: 'todos', label: `Todos (${tripPassengers.length})` },
                              { id: 'ida_volta', label: `Ida / Volta (${passengerStatusCounts.idaVolta})` },
                              ...(passengerStatusCounts.ida > 0
                                ? [{ id: 'ida' as const, label: `Somente Ida (${passengerStatusCounts.ida})` }]
                                : []),
                              ...(passengerStatusCounts.volta > 0
                                ? [{ id: 'volta' as const, label: `Somente Volta (${passengerStatusCounts.volta})` }]
                                : []),
                              ...(passengerStatusCounts.naoInformado > 0
                                ? [{ id: 'nao_informado' as const, label: `Pend. (${passengerStatusCounts.naoInformado})` }]
                                : []),
                            ] as const
                          ).map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setStatusFilter(tab.id)}
                              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                                statusFilter === tab.id
                                  ? 'bg-white text-zinc-900 shadow-2xs'
                                  : 'text-zinc-600 hover:text-zinc-900'
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>

                        {tripPassengers.length > 0 &&
                          passengerStatusCounts.idaVolta < tripPassengers.length && (
                            <button
                              type="button"
                              disabled={busyPassengerId !== null}
                              onClick={async () => {
                                if (!selectedTrip) return;
                                setBusyPassengerId(-1);
                                try {
                                  const res = await apiFetch<{ ok: boolean; updatedCount: number }>(
                                    `/api/travels/${selectedTrip.id}/set-all-status`,
                                    {
                                      method: 'POST',
                                      body: JSON.stringify({ travelStatus: 'ida_volta' }),
                                    }
                                  );
                                  await refresh();
                                  setStatusFilter('todos');
                                  notify(
                                    'success',
                                    `Todos os ${res.updatedCount} colaboradores definidos como Ida / Volta.`
                                  );
                                } catch (err) {
                                  notify(
                                    'error',
                                    err instanceof Error
                                      ? err.message
                                      : 'Erro ao atualizar lista para Ida / Volta.'
                                  );
                                } finally {
                                  setBusyPassengerId(null);
                                }
                              }}
                              className="min-h-[32px] px-2.5 rounded-lg border border-zinc-300 bg-white text-xs font-semibold text-zinc-800 hover:bg-zinc-50 whitespace-nowrap cursor-pointer"
                            >
                              Definir todos Ida / Volta
                            </button>
                          )}
                      </div>
                    </div>

                    {filteredPassengers.length === 0 ? (
                      <div className="p-10 text-center text-sm text-zinc-500">
                        Nenhum colaborador encontrado nesta lista de viagem.
                      </div>
                    ) : (
                      <ul className="divide-y divide-zinc-100">
                        {filteredPassengers.map((p, index) => {
                          const isBusy = busyPassengerId === p.id;
                          return (
                            <li
                              key={p.id}
                              className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-zinc-50/70 transition-colors"
                            >
                              <div className="min-w-0 flex items-baseline gap-3">
                                <span className="text-xs font-mono tabular-nums text-zinc-400 w-6 shrink-0">
                                  {String(index + 1).padStart(2, '0')}
                                </span>
                                <div className="min-w-0">
                                  <div className="text-sm font-semibold text-zinc-900 truncate">
                                    {p.workerName}
                                  </div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500">
                                    <span className="font-mono text-[11px]">
                                      {p.cpf ? `CPF ${p.cpf}` : 'CPF não informado'}
                                    </span>
                                    {p.tower && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>{p.tower}</span>
                                      </>
                                    )}
                                    {p.role && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>{p.role}</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0 pl-9 sm:pl-0">
                                <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-zinc-100">
                                  {(
                                    [
                                      { id: 'ida_volta', label: 'Ida / Volta' },
                                      { id: 'volta', label: 'Volta' },
                                      { id: 'ida', label: 'Ida' },
                                    ] as const
                                  ).map((opt) => (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        void handleUpdatePassenger(p, { travelStatus: opt.id })
                                      }
                                      className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                                        p.travelStatus === opt.id
                                          ? 'bg-zinc-900 text-white'
                                          : 'text-zinc-600 hover:text-zinc-900'
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  ))}
                                </div>

                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleRemovePassenger(p)}
                                  title="Retirar da lista de viagem"
                                  aria-label={`Retirar ${p.workerName} da lista de viagem`}
                                  className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-lg border border-zinc-200 text-zinc-400 hover:text-red-600 hover:border-red-200 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                )}

                {/* ====================================================
                    SUB-TAB 2: CHECKLIST DE RETORNO & CONCLUSÃO DA VIAGEM
                    ==================================================== */}
                {subTab === 'retorno' && (
                  <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
                    <div className="px-5 py-4 border-b border-zinc-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-sm font-bold text-zinc-900">
                            Checklist de Retorno — Liberação na Obra
                          </h2>
                          <span
                            className={`text-xs font-mono tabular-nums font-semibold ${
                              selectedLifecycle.isCompleted ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {selectedLifecycle.returnedCount}/{tripPassengers.length} confirmados
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-zinc-500">
                          Ao marcar um funcionário como retornado (ou concluir a viagem), ele é liberado imediatamente no apontamento diário a partir da data do retorno.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {!selectedLifecycle.isCompleted && (
                          <>
                            {selectedLifecycle.returnedCount < tripPassengers.length ? (
                              <button
                                type="button"
                                disabled={savingChecklist || tripPassengers.length === 0}
                                onClick={() => void handleMarkAllReturned(true)}
                                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5 text-emerald-700" />
                                <span>Marcar Todos</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={savingChecklist}
                                onClick={() => void handleMarkAllReturned(false)}
                                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Limpar Marcações</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={savingChecklist}
                              onClick={() => void handleCompleteTrip()}
                              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>
                                {savingChecklist
                                  ? 'Salvando...'
                                  : 'Confirmar Retorno de Todos & Concluir Viagem'}
                              </span>
                            </button>
                          </>
                        )}

                        {selectedLifecycle.isCompleted && (
                          <>
                            <button
                              type="button"
                              disabled={savingChecklist}
                              onClick={() => void handleCompleteTrip()}
                              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                            >
                              <Save className="w-3.5 h-3.5 text-amber-400" />
                              <span>Salvar Data / Observação</span>
                            </button>
                            <button
                              type="button"
                              disabled={savingChecklist}
                              onClick={() => void handleReopenTrip()}
                              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Reabrir Viagem</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Return Date & Observation Controls */}
                    <div className="px-5 py-3.5 bg-zinc-50/60 border-b border-zinc-100 grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-zinc-600 mb-1">
                          Data efetiva do retorno (liberação na obra)
                        </label>
                        <input
                          type="date"
                          value={returnDateInput}
                          onChange={(e) => setReturnDateInput(e.target.value)}
                          className="w-full min-h-[36px] rounded-lg border border-zinc-200 bg-white px-3 text-xs font-mono text-zinc-900 focus:border-emerald-600 focus:outline-none"
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="block text-[11px] font-semibold text-zinc-600 mb-1">
                          Observação do retorno
                        </label>
                        <input
                          type="text"
                          value={returnNotesInput}
                          onChange={(e) => setReturnNotesInput(e.target.value)}
                          placeholder="Ex: Chegaram de madrugada do dia 14 — todos liberados na obra"
                          className="w-full min-h-[36px] rounded-lg border border-zinc-200 bg-white px-3 text-xs text-zinc-900 focus:border-emerald-600 focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Search & Checklist Filter */}
                    <div className="px-5 py-3 bg-white border-b border-zinc-100 flex flex-wrap items-center gap-2.5">
                      <div className="relative flex-1 min-w-[200px]">
                        <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={returnSearch}
                          onChange={(e) => setReturnSearch(e.target.value)}
                          placeholder="Buscar colaborador no checklist..."
                          className="w-full min-h-[36px] rounded-lg border border-zinc-200 bg-white pl-8 pr-3 text-xs text-zinc-900 focus:border-amber-600 focus:outline-none"
                        />
                      </div>

                      <div className="flex items-center gap-1 p-0.5 rounded-lg bg-zinc-200/70">
                        {(
                          [
                            { id: 'todos', label: `Todos (${tripPassengers.length})` },
                            {
                              id: 'pendentes',
                              label: `Pendentes (${Math.max(
                                0,
                                tripPassengers.length - selectedLifecycle.returnedCount
                              )})`,
                            },
                            {
                              id: 'retornaram',
                              label: `Retornaram (${selectedLifecycle.returnedCount})`,
                            },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setReturnFilter(tab.id)}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                              returnFilter === tab.id
                                ? 'bg-white text-zinc-900 shadow-2xs'
                                : 'text-zinc-600 hover:text-zinc-900'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {filteredReturnPassengers.length === 0 ? (
                      <div className="p-10 text-center text-sm text-zinc-500">
                        Nenhum colaborador encontrado neste filtro.
                      </div>
                    ) : (
                      <ul className="divide-y divide-zinc-100">
                        {filteredReturnPassengers.map((p, index) => {
                          const isReturned =
                            selectedLifecycle.isCompleted ||
                            selectedLifecycle.returnedPassengerIdSet.has(p.id);
                          const returnedOn =
                            selectedLifecycle.returnedDates[String(p.id)] ||
                            selectedLifecycle.completedDate ||
                            '';
                          const isBusy = busyPassengerId === p.id || savingChecklist;
                          return (
                            <li
                              key={p.id}
                              className={`px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                                isReturned ? 'bg-emerald-50/30 hover:bg-emerald-50/55' : 'hover:bg-zinc-50/70'
                              }`}
                            >
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleTogglePassengerReturned(p)}
                                className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer disabled:opacity-50"
                              >
                                <span
                                  className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                    isReturned
                                      ? 'border-emerald-600 bg-emerald-600 text-white'
                                      : 'border-zinc-300 bg-white text-transparent'
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </span>
                                <span className="text-xs font-mono tabular-nums text-zinc-400 w-6 shrink-0">
                                  {String(index + 1).padStart(2, '0')}
                                </span>
                                <div className="min-w-0">
                                  <div className="text-sm font-semibold text-zinc-900 truncate">
                                    {p.workerName}
                                  </div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500">
                                    <span className="font-mono text-[11px]">
                                      {p.cpf ? `CPF ${p.cpf}` : 'CPF não informado'}
                                    </span>
                                    {p.tower && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>{p.tower}</span>
                                      </>
                                    )}
                                    {p.role && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>{p.role}</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </button>

                              <div className="flex items-center gap-2 shrink-0 pl-8 sm:pl-0">
                                <span
                                  className={`text-xs font-semibold ${
                                    isReturned ? 'text-emerald-700' : 'text-amber-700'
                                  }`}
                                >
                                  {isReturned
                                    ? `Retornou · Liberado${returnedOn ? ` (${formatDateBR(returnedOn)})` : ''}`
                                    : 'Aguardando retorno'}
                                </span>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                )}

                {/* ====================================================
                    SUB-TAB 3: WEEKEND MEALS (ALIMENTAÇÃO DE QUEM FICA)
                    ==================================================== */}
                {subTab === 'alimentacao' && (
                  <div className="space-y-5">
                    {/* 3-Day Meal Order Grid */}
                    <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
                      <div className="px-5 py-4 border-b border-zinc-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <h2 className="text-sm font-bold text-zinc-900">
                            Pedido de Refeições — Fim de Semana
                          </h2>
                          <p className="mt-0.5 text-xs text-zinc-500">
                            Calculado automaticamente: {mealPlan.stayingBaseCount} ficam na obra · {mealPlan.noDinnerCount} não jantam ({mealPlan.dinnerBaseCount} jantas/noite).
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {mealDirty && (
                            <button
                              type="button"
                              disabled={savingOverrides}
                              onClick={() => void handleSaveMealOverrides()}
                              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer"
                            >
                              <Save className="w-3.5 h-3.5 text-amber-400" />
                              <span>{savingOverrides ? 'Salvando...' : 'Salvar Ajustes'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={handleExportMealsPdf}
                            className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Exportar PDF</span>
                          </button>
                        </div>
                      </div>

                      {/* 3 Day Columns */}
                      <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-zinc-200/80">
                        {/* Sexta-feira */}
                        <div className="p-5 space-y-3">
                          <div>
                            <div className="text-xs font-medium text-amber-700">Sexta-feira</div>
                            <div className="text-sm font-bold text-zinc-900 font-mono tabular-nums">
                              {formatDateBR(mealPlan.fridayDate)}
                            </div>
                          </div>
                          <div className="pt-2 border-t border-zinc-100 space-y-2.5">
                            <MealCounterRow
                              label="Janta"
                              sublabel={
                                mealPlan.noDinnerCount > 0
                                  ? `${mealPlan.stayingBaseCount} − ${mealPlan.noDinnerCount} não jantam`
                                  : 'Quem fica na obra'
                              }
                              value={mealPlan.fridayDinner}
                              onDelta={(d) =>
                                patchMealDraft({
                                  fridayDinnerDelta: Number(mealDraft.fridayDinnerDelta || 0) + d,
                                })
                              }
                            />
                          </div>
                        </div>

                        {/* Sábado */}
                        <div className="p-5 space-y-3">
                          <div>
                            <div className="text-xs font-medium text-emerald-700">Sábado</div>
                            <div className="text-sm font-bold text-zinc-900 font-mono tabular-nums">
                              {formatDateBR(mealPlan.saturdayDate)}
                            </div>
                          </div>
                          <div className="pt-2 border-t border-zinc-100 space-y-2.5">
                            <MealCounterRow
                              label="Café da manhã"
                              value={mealPlan.satBreakfast}
                              onDelta={(d) =>
                                patchMealDraft({
                                  satBreakfastDelta: Number(mealDraft.satBreakfastDelta || 0) + d,
                                })
                              }
                            />
                            <MealCounterRow
                              label="Almoço"
                              value={mealPlan.satLunch}
                              onDelta={(d) =>
                                patchMealDraft({
                                  satLunchDelta: Number(mealDraft.satLunchDelta || 0) + d,
                                })
                              }
                            />
                            <MealCounterRow
                              label="Janta"
                              value={mealPlan.satDinner}
                              onDelta={(d) =>
                                patchMealDraft({
                                  satDinnerDelta: Number(mealDraft.satDinnerDelta || 0) + d,
                                })
                              }
                            />
                          </div>
                        </div>

                        {/* Domingo */}
                        <div className="p-5 space-y-3">
                          <div>
                            <div className="text-xs font-medium text-sky-700">Domingo</div>
                            <div className="text-sm font-bold text-zinc-900 font-mono tabular-nums">
                              {formatDateBR(mealPlan.sundayDate)}
                            </div>
                          </div>
                          <div className="pt-2 border-t border-zinc-100 space-y-2.5">
                            <MealCounterRow
                              label="Café da manhã"
                              value={mealPlan.sunBreakfast}
                              onDelta={(d) =>
                                patchMealDraft({
                                  sunBreakfastDelta: Number(mealDraft.sunBreakfastDelta || 0) + d,
                                })
                              }
                            />
                            <MealCounterRow
                              label="Almoço"
                              value={mealPlan.sunLunch}
                              onDelta={(d) =>
                                patchMealDraft({
                                  sunLunchDelta: Number(mealDraft.sunLunchDelta || 0) + d,
                                })
                              }
                            />
                            <MealCounterRow
                              label="Janta"
                              value={mealPlan.sunDinner}
                              onDelta={(d) =>
                                patchMealDraft({
                                  sunDinnerDelta: Number(mealDraft.sunDinnerDelta || 0) + d,
                                })
                              }
                            />
                          </div>
                        </div>
                      </div>

                      {/* Quick Dinner Discount & Notes Bar */}
                      <div className="px-5 py-4 bg-zinc-50/70 border-t border-zinc-200/80 grid grid-cols-1 md:grid-cols-4 gap-4">
                        <div>
                          <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                            Não jantam (desconto rápido)
                          </label>
                          <div className="inline-flex items-center rounded-lg border border-zinc-200 bg-white overflow-hidden">
                            <button
                              type="button"
                              onClick={() =>
                                patchMealDraft({
                                  noDinnerExtraCount: Math.max(
                                    0,
                                    Number(mealDraft.noDinnerExtraCount || 0) - 1
                                  ),
                                })
                              }
                              className="min-h-[34px] px-2.5 text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="px-3 text-xs font-mono font-bold tabular-nums text-zinc-900">
                              {Number(mealDraft.noDinnerExtraCount || 0)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                patchMealDraft({
                                  noDinnerExtraCount: Number(mealDraft.noDinnerExtraCount || 0) + 1,
                                })
                              }
                              className="min-h-[34px] px-2.5 text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          {noDinnerIdSet.size > 0 && (
                            <p className="mt-1 text-[11px] text-zinc-500">
                              + {noDinnerIdSet.size} marcado(s) na lista abaixo
                            </p>
                          )}
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                            Ajuste de base (extras / + ou −)
                          </label>
                          <div className="inline-flex items-center rounded-lg border border-zinc-200 bg-white overflow-hidden">
                            <button
                              type="button"
                              onClick={() =>
                                patchMealDraft({
                                  extraCount: Number(mealDraft.extraCount || 0) - 1,
                                })
                              }
                              className="min-h-[34px] px-2.5 text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="px-3 text-xs font-mono font-bold tabular-nums text-zinc-900">
                              {Number(mealDraft.extraCount || 0) > 0
                                ? `+${Number(mealDraft.extraCount || 0)}`
                                : Number(mealDraft.extraCount || 0)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                patchMealDraft({
                                  extraCount: Number(mealDraft.extraCount || 0) + 1,
                                })
                              }
                              className="min-h-[34px] px-2.5 text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                            Restaurante / Marmitaria
                          </label>
                          <input
                            type="text"
                            value={mealDraft.supplierName || ''}
                            onChange={(e) => patchMealDraft({ supplierName: e.target.value })}
                            placeholder="Ex: Cozinha Central"
                            className="w-full min-h-[34px] rounded-lg border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-amber-600 focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                            Observações do pedido
                          </label>
                          <input
                            type="text"
                            value={mealDraft.mealNotes || ''}
                            onChange={(e) => patchMealDraft({ mealNotes: e.target.value })}
                            placeholder="Ex: Entregar às 18h30"
                            className="w-full min-h-[34px] rounded-lg border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-amber-600 focus:outline-none"
                          />
                        </div>
                      </div>
                    </section>

                    {/* Staying Workers List with Individual "Não janta" / "Fora" Toggles */}
                    <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
                      <div className="px-5 py-4 border-b border-zinc-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <h2 className="text-sm font-bold text-zinc-900">
                            Colaboradores que Ficam na Obra ({stayingWorkers.length})
                          </h2>
                          <p className="mt-0.5 text-xs text-zinc-500">
                            Marque individualmente quem não janta ou quem não faz refeições no fim de semana.
                          </p>
                        </div>
                        {mealDirty && (
                          <button
                            type="button"
                            disabled={savingOverrides}
                            onClick={() => void handleSaveMealOverrides()}
                            className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer shrink-0"
                          >
                            <Save className="w-3.5 h-3.5 text-amber-400" />
                            <span>{savingOverrides ? 'Salvando...' : 'Salvar lista'}</span>
                          </button>
                        )}
                      </div>

                      <div className="px-5 py-3 bg-zinc-50/70 border-b border-zinc-100 flex flex-wrap items-center gap-2.5">
                        <div className="relative flex-1 min-w-[200px]">
                          <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={stayingSearch}
                            onChange={(e) => setStayingSearch(e.target.value)}
                            placeholder="Buscar quem fica por nome, função ou torre..."
                            className="w-full min-h-[36px] rounded-lg border border-zinc-200 bg-white pl-8 pr-3 text-xs text-zinc-900 focus:border-amber-600 focus:outline-none"
                          />
                        </div>

                        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-zinc-200/70">
                          {(
                            [
                              { id: 'todos', label: `Todos (${stayingWorkers.length})` },
                              { id: 'jantam', label: 'Jantam' },
                              { id: 'nao_jantam', label: `Não jantam (${noDinnerIdSet.size})` },
                              { id: 'fora', label: `Fora (${excludedIdSet.size})` },
                            ] as const
                          ).map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setStayingFilter(tab.id)}
                              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                                stayingFilter === tab.id
                                  ? 'bg-white text-zinc-900 shadow-2xs'
                                  : 'text-zinc-600 hover:text-zinc-900'
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {filteredStayingWorkers.length === 0 ? (
                        <div className="p-8 text-center text-sm text-zinc-500">
                          Nenhum colaborador neste filtro.
                        </div>
                      ) : (
                        <ul className="divide-y divide-zinc-100">
                          {filteredStayingWorkers.map((w, idx) => {
                            const isExcluded = excludedIdSet.has(w.id);
                            const isNoDinner = noDinnerIdSet.has(w.id);
                            return (
                              <li
                                key={w.id}
                                className={`px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors ${
                                  isExcluded ? 'bg-zinc-50/80 opacity-65' : 'hover:bg-zinc-50/70'
                                }`}
                              >
                                <div className="min-w-0 flex items-baseline gap-3">
                                  <span className="text-xs font-mono tabular-nums text-zinc-400 w-6 shrink-0">
                                    {String(idx + 1).padStart(2, '0')}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="text-sm font-semibold text-zinc-900 truncate">
                                      {w.fullName}
                                    </div>
                                    <div className="mt-0.5 text-xs text-zinc-500">
                                      {w.role} · {getWorkerTower(w)}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0 pl-9 sm:pl-0">
                                  {!isExcluded && (
                                    <button
                                      type="button"
                                      onClick={() => toggleWorkerNoDinner(w.id)}
                                      className={`min-h-[30px] px-2.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                                        isNoDinner
                                          ? 'border-amber-600 bg-amber-50 text-amber-800'
                                          : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-400'
                                      }`}
                                    >
                                      {isNoDinner ? 'Não janta' : 'Janta normal'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => toggleWorkerExcluded(w.id)}
                                    className={`min-h-[30px] px-2.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                                      isExcluded
                                        ? 'border-zinc-800 bg-zinc-800 text-white'
                                        : 'border-zinc-200 bg-white text-zinc-500 hover:border-zinc-400'
                                    }`}
                                  >
                                    {isExcluded ? 'Fora do FDS' : 'Come no FDS'}
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </section>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>

      {/* ============================================================
          CREATE / EDIT TRIP MODAL
          ============================================================ */}
      {tripModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-2xl border border-zinc-200 shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-zinc-900">
                  {editingTrip ? 'Editar Viagem' : 'Nova Viagem por Torre'}
                </h2>
                <p className="text-xs text-zinc-500">
                  Selecione as torres do rodízio semanal ou programe o recesso geral.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTripModalOpen(false)}
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitTripForm} className="flex-1 overflow-y-auto p-6 space-y-4">
              {!editingTrip && (
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                    Modelo rápido
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => openCreateTripModal('ab')}
                      className="px-3 py-1.5 rounded-lg border border-zinc-200 bg-zinc-50 text-xs font-medium text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                    >
                      Torres A e B
                    </button>
                    <button
                      type="button"
                      onClick={() => openCreateTripModal('gh')}
                      className="px-3 py-1.5 rounded-lg border border-zinc-200 bg-zinc-50 text-xs font-medium text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                    >
                      Torres G e H
                    </button>
                    <button
                      type="button"
                      onClick={() => openCreateTripModal('recesso')}
                      className="px-3 py-1.5 rounded-lg border border-sky-200 bg-sky-50 text-xs font-medium text-sky-800 hover:bg-sky-100 cursor-pointer"
                    >
                      Recesso Geral (18/12 → 04/01)
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Título da Viagem
                  </label>
                  <input
                    type="text"
                    required
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder="Ex: Viagem da Semana — Torres A e B"
                    className="w-full min-h-[38px] rounded-lg border border-zinc-200 px-3 text-xs text-zinc-900 focus:border-amber-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Tipo</label>
                  <select
                    value={formType}
                    onChange={(e) => setFormType(e.target.value as TravelTripType)}
                    className="w-full min-h-[38px] rounded-lg border border-zinc-200 px-2.5 text-xs text-zinc-900 bg-white"
                  >
                    <option value="rotacao_semanal">Rodízio Semanal</option>
                    <option value="recesso">Recesso Geral</option>
                    <option value="extra">Viagem Extra</option>
                  </select>
                </div>
              </div>

              {/* Tower Multi-Select */}
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  Torres / Equipes na viagem
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {towerRotationOptions.map((tw) => {
                    const active = formSelectedTowers.includes(tw);
                    return (
                      <button
                        key={tw}
                        type="button"
                        onClick={() => toggleFormTower(tw)}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'border-zinc-900 bg-zinc-900 text-white'
                            : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                        }`}
                      >
                        {tw}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Data de Saída
                  </label>
                  <input
                    type="date"
                    required
                    value={formDepartureDate}
                    onChange={(e) => {
                      const v = e.target.value;
                      setFormDepartureDate(v);
                      if (!editingTrip && formType === 'rotacao_semanal' && v) {
                        setFormReturnDate(addDaysISO(v, 2));
                        setFormAbsentDates(addDaysISO(v, 1));
                      }
                    }}
                    className="w-full min-h-[38px] rounded-lg border border-zinc-200 px-2.5 text-xs font-mono text-zinc-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Data de Retorno
                  </label>
                  <input
                    type="date"
                    required
                    value={formReturnDate}
                    onChange={(e) => setFormReturnDate(e.target.value)}
                    className="w-full min-h-[38px] rounded-lg border border-zinc-200 px-2.5 text-xs font-mono text-zinc-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Dia(s) ausente no ponto
                  </label>
                  <input
                    type="text"
                    value={formAbsentDates}
                    onChange={(e) => setFormAbsentDates(e.target.value)}
                    placeholder="YYYY-MM-DD (a partir do dia seguinte)"
                    className="w-full min-h-[38px] rounded-lg border border-zinc-200 px-2.5 text-xs font-mono text-zinc-900"
                  />
                </div>
              </div>
              <p className="text-[11px] text-zinc-500 -mt-2">
                Nas sextas-feiras o expediente é reduzido até às 16h para todos; a ausência ou recesso no ponto vale a partir do dia seguinte até o retorno.
              </p>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Observações</label>
                <input
                  type="text"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="Ex: Sexta-feira com expediente reduzido até 16h — embarque após o expediente"
                  className="w-full min-h-[38px] rounded-lg border border-zinc-200 px-3 text-xs text-zinc-900"
                />
              </div>

              {/* Worker Checklist (for new trips) */}
              {!editingTrip && (
                <div className="border border-zinc-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 bg-zinc-50 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-800">
                      Colaboradores selecionados ({formSelectedWorkerIds.length} de {siteWorkers.length})
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setFormSelectedWorkerIds(siteWorkers.map((w) => w.id))}
                        className="text-[11px] font-semibold text-amber-700 hover:underline cursor-pointer"
                      >
                        Todos
                      </button>
                      <span className="text-zinc-300">·</span>
                      <button
                        type="button"
                        onClick={() => setFormSelectedWorkerIds([])}
                        className="text-[11px] font-semibold text-zinc-500 hover:underline cursor-pointer"
                      >
                        Limpar
                      </button>
                    </div>
                  </div>
                  <div className="p-2.5 border-b border-zinc-100">
                    <input
                      type="text"
                      value={formWorkerSearch}
                      onChange={(e) => setFormWorkerSearch(e.target.value)}
                      placeholder="Filtrar colaboradores..."
                      className="w-full min-h-[32px] rounded-lg border border-zinc-200 px-2.5 text-xs text-zinc-900"
                    />
                  </div>
                  <div className="max-h-52 overflow-y-auto divide-y divide-zinc-100">
                    {modalFilteredWorkers.map((w) => {
                      const checked = formSelectedWorkerIds.includes(w.id);
                      return (
                        <label
                          key={w.id}
                          className="px-4 py-2 flex items-center justify-between gap-3 hover:bg-zinc-50 cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setFormSelectedWorkerIds((prev) =>
                                  prev.includes(w.id)
                                    ? prev.filter((id) => id !== w.id)
                                    : [...prev, w.id]
                                )
                              }
                              className="rounded border-zinc-300 text-amber-600 focus:ring-amber-600"
                            />
                            <span className="text-xs font-medium text-zinc-900 truncate">
                              {w.fullName}
                            </span>
                          </div>
                          <span className="text-[11px] text-zinc-500 shrink-0">
                            {getWorkerTower(w)} · {w.role}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTripModalOpen(false)}
                  className="min-h-[38px] rounded-lg border border-zinc-200 px-4 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingTrip}
                  className="min-h-[38px] inline-flex items-center gap-2 rounded-lg bg-amber-600 px-5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>{savingTrip ? 'Salvando...' : editingTrip ? 'Salvar Alterações' : 'Criar Viagem'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================
          ADD PASSENGERS MODAL
          ============================================================ */}
      {addPassengerOpen && selectedTrip && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-2xl border border-zinc-200 shadow-2xl max-w-xl w-full max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-zinc-900">Adicionar à Viagem</h2>
                <p className="text-xs text-zinc-500 truncate">{selectedTrip.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setAddPassengerOpen(false)}
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddPassengers} className="flex-1 overflow-y-auto p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Tipo de passagem
                </label>
                <select
                  value={addPickStatus}
                  onChange={(e) => setAddPickStatus(e.target.value as TravelPassengerStatus)}
                  className="w-full min-h-[36px] rounded-lg border border-zinc-200 px-2.5 text-xs bg-white text-zinc-900"
                >
                  <option value="ida_volta">Ida / Volta</option>
                  <option value="volta">Somente Volta</option>
                  <option value="ida">Somente Ida</option>
                </select>
              </div>

              <div className="border border-zinc-200 rounded-xl overflow-hidden">
                <div className="p-2.5 bg-zinc-50 border-b border-zinc-200">
                  <input
                    type="text"
                    value={addPickSearch}
                    onChange={(e) => setAddPickSearch(e.target.value)}
                    placeholder="Buscar colaborador da obra..."
                    className="w-full min-h-[34px] rounded-lg border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900"
                  />
                </div>
                <div className="max-h-52 overflow-y-auto divide-y divide-zinc-100">
                  {availableWorkersToAdd.length === 0 ? (
                    <div className="p-4 text-center text-xs text-zinc-500">
                      Todos os colaboradores encontrados já estão na lista.
                    </div>
                  ) : (
                    availableWorkersToAdd.map((w) => {
                      const checked = addPickWorkerIds.includes(w.id);
                      return (
                        <label
                          key={w.id}
                          className="px-4 py-2 flex items-center justify-between gap-3 hover:bg-zinc-50 cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setAddPickWorkerIds((prev) =>
                                  prev.includes(w.id)
                                    ? prev.filter((id) => id !== w.id)
                                    : [...prev, w.id]
                                )
                              }
                              className="rounded border-zinc-300 text-amber-600 focus:ring-amber-600"
                            />
                            <span className="text-xs font-medium text-zinc-900 truncate">
                              {w.fullName}
                            </span>
                          </div>
                          <span className="text-[11px] text-zinc-500 shrink-0">
                            {getWorkerTower(w)}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-zinc-100 space-y-2.5">
                <div className="text-xs font-semibold text-zinc-700">
                  Ou adicionar nome avulso (opcional)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={customPassengerName}
                    onChange={(e) => setCustomPassengerName(e.target.value)}
                    placeholder="Nome completo"
                    className="sm:col-span-2 min-h-[36px] rounded-lg border border-zinc-200 px-2.5 text-xs text-zinc-900"
                  />
                  <input
                    type="text"
                    value={customPassengerCpf}
                    onChange={(e) => setCustomPassengerCpf(e.target.value)}
                    placeholder="CPF (opcional)"
                    className="min-h-[36px] rounded-lg border border-zinc-200 px-2.5 text-xs font-mono text-zinc-900"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAddPassengerOpen(false)}
                  className="min-h-[38px] rounded-lg border border-zinc-200 px-4 text-xs font-semibold text-zinc-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingPassengers}
                  className="min-h-[38px] inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4 text-amber-400" />
                  <span>{savingPassengers ? 'Adicionando...' : 'Adicionar à Viagem'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================
          PRINT TRAVEL LIST FILTER MODAL
          ============================================================ */}
      {printModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-2xl border border-zinc-200 shadow-2xl max-w-md w-full overflow-hidden">
            <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-zinc-900">Imprimir Lista de Viagem</h2>
                <p className="text-xs text-zinc-500">
                  Escolha qual lista gerar em um único PDF (A4 retrato).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPrintModalOpen(false)}
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {/* Scope Selector (This Trip vs All Trips) */}
              {siteTrips.length > 1 && (
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                    Viagens incluídas
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!selectedTrip}
                      onClick={() => setPrintModalScope('single')}
                      className={`min-h-[38px] px-3 rounded-lg border text-xs font-semibold text-left transition-colors cursor-pointer ${
                        printModalScope === 'single'
                          ? 'border-zinc-900 bg-zinc-900 text-white'
                          : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                      }`}
                    >
                      <div className="truncate">Esta viagem</div>
                      {selectedTrip && (
                        <div
                          className={`text-[10px] font-normal truncate ${
                            printModalScope === 'single' ? 'text-zinc-300' : 'text-zinc-500'
                          }`}
                        >
                          {selectedTrip.title}
                        </div>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintModalScope('all')}
                      className={`min-h-[38px] px-3 rounded-lg border text-xs font-semibold text-left transition-colors cursor-pointer ${
                        printModalScope === 'all'
                          ? 'border-zinc-900 bg-zinc-900 text-white'
                          : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                      }`}
                    >
                      <div>Todas as viagens ({siteTrips.length})</div>
                      <div
                        className={`text-[10px] font-normal ${
                          printModalScope === 'all' ? 'text-zinc-300' : 'text-zinc-500'
                        }`}
                      >
                        1 viagem por página
                      </div>
                    </button>
                  </div>
                </div>
              )}

              {/* 3 Clear Print List Options */}
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                  Qual lista imprimir?
                </label>
                <div className="space-y-2">
                  {(
                    [
                      {
                        id: 'ida' as const,
                        title: 'Lista de Ida',
                        desc: 'Todos que vão na saída (Ida/Volta + Somente Ida)',
                        count: printModalCounts.totalIda,
                      },
                      {
                        id: 'volta' as const,
                        title: 'Lista de Volta',
                        desc: 'Todos que retornam na volta (Ida/Volta + Somente Volta)',
                        count: printModalCounts.totalVolta,
                      },
                      {
                        id: 'todos' as const,
                        title: 'Lista Completa',
                        desc: 'Todos os colaboradores cadastrados na viagem',
                        count: printModalCounts.totalAll,
                      },
                    ] as const
                  ).map((opt) => {
                    const active = printLegFilter === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPrintLegFilter(opt.id)}
                        className={`w-full px-3.5 py-3 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                          active
                            ? 'border-amber-600 bg-amber-50/70 text-zinc-900'
                            : 'border-zinc-200 bg-white text-zinc-800 hover:border-zinc-400'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-zinc-900">{opt.title}</div>
                          <div className="mt-0.5 text-[11px] text-zinc-600">{opt.desc}</div>
                        </div>
                        <span
                          className={`text-xs font-mono tabular-nums font-bold px-2 py-0.5 rounded-md shrink-0 ${
                            active ? 'bg-amber-600 text-white' : 'bg-zinc-100 text-zinc-700'
                          }`}
                        >
                          {opt.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {printModalCounts.totalMatched === 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                  Nenhum colaborador encontrado nesta seleção.
                </div>
              )}

              <div className="pt-1 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPrintModalOpen(false)}
                  className="min-h-[38px] rounded-lg border border-zinc-200 px-4 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={printModalCounts.totalMatched === 0}
                  onClick={() => triggerPortraitPdfPrint(printModalScope)}
                  className="min-h-[38px] inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
                >
                  <Printer className="w-4 h-4 text-amber-400" />
                  <span>
                    Imprimir{' '}
                    {printLegFilter === 'ida'
                      ? 'Lista de Ida'
                      : printLegFilter === 'volta'
                        ? 'Lista de Volta'
                        : 'Lista Completa'}{' '}
                    ({printModalCounts.totalMatched})
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          PRINT-ONLY A4 VERTICAL (PORTRAIT) PDF LAYOUT
          ============================================================ */}
      <div className="hidden print:block print-portrait-a4 text-zinc-900">
        {printMode === 'meals' && selectedTrip && mealPlan ? (
          <div className="space-y-4">
            <div className="border-b-2 border-[#1E3A5F] pb-3 flex items-end justify-between gap-4">
              <div>
                <div className="text-[10px] font-bold tracking-wider uppercase text-zinc-500">
                  AVA CONSTRUÇÕES · {activeSite?.name || 'ATMOSPHERE'}
                </div>
                <h1 className="text-lg font-bold text-[#1E3A5F]">
                  PEDIDO DE ALIMENTAÇÃO — FIM DE SEMANA
                </h1>
                <p className="text-xs text-zinc-600">
                  Referência: {selectedTrip.title} · Saída {formatDateBR(selectedTrip.departureDate)} → Retorno {formatDateBR(selectedTrip.returnDate)}
                </p>
              </div>
              <div className="text-right text-xs font-mono tabular-nums">
                <div>Ficam na obra: <strong>{mealPlan.stayingBaseCount}</strong></div>
                <div>Não jantam: <strong>{mealPlan.noDinnerCount}</strong></div>
              </div>
            </div>

            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#1E3A5F] text-white">
                  <th className="py-2 px-3 text-left font-semibold border border-[#1E3A5F]">Dia</th>
                  <th className="py-2 px-3 text-center font-semibold border border-[#1E3A5F]">Data</th>
                  <th className="py-2 px-3 text-left font-semibold border border-[#1E3A5F]">Refeição</th>
                  <th className="py-2 px-3 text-center font-semibold border border-[#1E3A5F]">Quantidade</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { day: 'Sexta-feira', date: mealPlan.fridayDate, meal: 'Janta', qty: mealPlan.fridayDinner },
                  { day: 'Sábado', date: mealPlan.saturdayDate, meal: 'Café da manhã', qty: mealPlan.satBreakfast },
                  { day: 'Sábado', date: mealPlan.saturdayDate, meal: 'Almoço', qty: mealPlan.satLunch },
                  { day: 'Sábado', date: mealPlan.saturdayDate, meal: 'Janta', qty: mealPlan.satDinner },
                  { day: 'Domingo', date: mealPlan.sundayDate, meal: 'Café da manhã', qty: mealPlan.sunBreakfast },
                  { day: 'Domingo', date: mealPlan.sundayDate, meal: 'Almoço', qty: mealPlan.sunLunch },
                  { day: 'Domingo', date: mealPlan.sundayDate, meal: 'Janta', qty: mealPlan.sunDinner },
                ].map((r, i) => (
                  <tr key={i} className={i % 2 === 1 ? 'bg-slate-50' : 'bg-white'}>
                    <td className="py-1.5 px-3 border border-zinc-200 font-medium">{r.day}</td>
                    <td className="py-1.5 px-3 border border-zinc-200 text-center font-mono tabular-nums">
                      {formatDateBR(r.date)}
                    </td>
                    <td className="py-1.5 px-3 border border-zinc-200">{r.meal}</td>
                    <td className="py-1.5 px-3 border border-zinc-200 text-center font-mono font-bold tabular-nums">
                      {r.qty}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {mealDraft.mealNotes && (
              <p className="text-xs text-zinc-700 border border-zinc-200 rounded p-2.5">
                <strong>Observações:</strong> {mealDraft.mealNotes}
              </p>
            )}

            <div className="pt-2">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#1E3A5F] mb-2">
                Colaboradores que Ficam na Obra ({stayingWorkers.length})
              </h2>
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-[#1E3A5F] text-white">
                    <th className="py-1.5 px-2 text-center border border-[#1E3A5F] w-10">Nº</th>
                    <th className="py-1.5 px-2 text-left border border-[#1E3A5F]">Nome do Funcionário</th>
                    <th className="py-1.5 px-2 text-left border border-[#1E3A5F]">Torre / Função</th>
                    <th className="py-1.5 px-2 text-center border border-[#1E3A5F] w-28">Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {stayingWorkers.map((w, idx) => {
                    const isExcluded = excludedIdSet.has(w.id);
                    const isNoDinner = noDinnerIdSet.has(w.id);
                    return (
                      <tr key={w.id} className={idx % 2 === 1 ? 'bg-slate-50' : 'bg-white'}>
                        <td className="py-1 px-2 border border-zinc-200 text-center font-mono tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="py-1 px-2 border border-zinc-200 font-medium">{w.fullName}</td>
                        <td className="py-1 px-2 border border-zinc-200 text-zinc-600">
                          {getWorkerTower(w)} · {w.role}
                        </td>
                        <td className="py-1 px-2 border border-zinc-200 text-center">
                          {isExcluded ? 'Fora do FDS' : isNoDinner ? 'Não janta' : 'Completo'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          tripsForPrint
            .map((trip) => {
              const allForTrip = passengersByTripId.get(trip.id) ?? [];
              const list = allForTrip.filter((p) =>
                matchesPrintLegFilter(p.travelStatus, printLegFilter)
              );
              return { trip, list };
            })
            .filter(({ list }) => printMode !== 'all' || list.length > 0)
            .map(({ trip, list }, tripIdx) => {
              const ivCount = list.filter((p) => p.travelStatus === 'ida_volta').length;
              const iCount = list.filter((p) => p.travelStatus === 'ida').length;
              const vCount = list.filter((p) => p.travelStatus === 'volta').length;
              const niCount = list.filter((p) => p.travelStatus === 'nao_informado').length;
              const breakdownParts = [
                ivCount > 0 ? `${ivCount} ida/volta` : '',
                iCount > 0 ? `${iCount} somente ida` : '',
                vCount > 0 ? `${vCount} somente volta` : '',
                niCount > 0 ? `${niCount} não informado` : '',
              ].filter(Boolean);

              const printHeading =
                printLegFilter === 'ida'
                  ? `LISTA DE IDA — ${trip.title}`
                  : printLegFilter === 'volta'
                    ? `LISTA DE VOLTA — ${trip.title}`
                    : `LISTA DE FUNCIONÁRIOS — ${trip.title}`;

              return (
                <div
                  key={trip.id}
                  className={tripIdx > 0 ? 'print-page-break space-y-3' : 'space-y-3'}
                >
                  <div className="text-center border-b-2 border-[#1E3A5F] pb-2.5">
                    <div className="text-[10px] font-bold tracking-wider uppercase text-zinc-500">
                      AVA CONSTRUÇÕES · {activeSite?.name || 'ATMOSPHERE'}
                    </div>
                    <h1 className="mt-0.5 text-base font-bold text-[#1E3A5F] uppercase">
                      {printHeading}
                    </h1>
                    <p className="mt-0.5 text-[11px] text-zinc-600">
                      {list.length} colaborador(es)
                      {printLegFilter === 'ida'
                        ? ` · ${trip.towers || 'Equipes'} · Saída ${formatDateBR(trip.departureDate)} (${isTravelDepartureScheduleOpen(trip) ? 'horário em aberto' : 'expediente reduzido até 16h'})`
                        : printLegFilter === 'volta'
                          ? ` · ${trip.towers || 'Equipes'} · Retorno ${formatDateBR(trip.returnDate)}`
                          : ` · ${trip.towers || 'Equipes'} · Saída ${formatDateBR(trip.departureDate)} (${isTravelDepartureScheduleOpen(trip) ? 'horário em aberto' : 'expediente reduzido até 16h'}) → Retorno ${formatDateBR(trip.returnDate)}`}
                      {printLegFilter === 'todos' && breakdownParts.length > 0
                        ? ivCount === list.length && list.length > 0
                          ? ` · Todos Ida / Volta (${ivCount})`
                          : ` · ${breakdownParts.join(', ')}`
                        : ''}
                    </p>
                    {trip.notes && (
                      <p className="mt-0.5 text-[10px] text-zinc-500">{trip.notes}</p>
                    )}
                  </div>

                  <table className="w-full border-collapse text-[11px]">
                    <thead>
                      <tr className="bg-[#1E3A5F] text-white">
                        <th className="py-1.5 px-2 text-center font-semibold border border-[#1E3A5F] w-10">
                          Nº
                        </th>
                        <th className="py-1.5 px-2.5 text-left font-semibold border border-[#1E3A5F]">
                          Nome do Funcionário
                        </th>
                        <th className="py-1.5 px-2 text-center font-semibold border border-[#1E3A5F] w-32">
                          CPF
                        </th>
                        <th className="py-1.5 px-2 text-left font-semibold border border-[#1E3A5F] w-28">
                          Torre
                        </th>
                        <th className="py-1.5 px-2 text-center font-semibold border border-[#1E3A5F] w-24">
                          Status
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((p, idx) => (
                        <tr key={p.id} className={idx % 2 === 1 ? 'bg-slate-50' : 'bg-white'}>
                          <td className="py-1 px-2 border border-zinc-200 text-center font-mono tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="py-1 px-2.5 border border-zinc-200 font-medium text-zinc-900">
                            {p.workerName}
                          </td>
                          <td className="py-1 px-2 border border-zinc-200 text-center font-mono tabular-nums text-zinc-700">
                            {p.cpf || 'Não informado'}
                          </td>
                          <td className="py-1 px-2 border border-zinc-200 text-zinc-600">
                            {p.tower || trip.towers || '—'}
                          </td>
                          <td className="py-1 px-2 border border-zinc-200 text-center font-medium text-zinc-800">
                            {printLegFilter === 'ida'
                              ? 'Ida'
                              : printLegFilter === 'volta'
                                ? 'Volta'
                                : TRAVEL_STATUS_LABELS[p.travelStatus]}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })
        )}
      </div>
    </div>
  );
};

interface MealCounterRowProps {
  label: string;
  sublabel?: string;
  value: number;
  onDelta: (delta: number) => void;
}

const MealCounterRow: React.FC<MealCounterRowProps> = ({ label, sublabel, value, onDelta }) => (
  <div className="flex items-center justify-between gap-3">
    <div className="min-w-0">
      <div className="text-xs font-semibold text-zinc-800">{label}</div>
      {sublabel && <div className="text-[11px] text-zinc-500 truncate">{sublabel}</div>}
    </div>
    <div className="inline-flex items-center gap-1 shrink-0">
      <button
        type="button"
        onClick={() => onDelta(-1)}
        aria-label={`Diminuir ${label}`}
        className="w-7 h-7 flex items-center justify-center rounded-md border border-zinc-200 text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900 cursor-pointer"
      >
        <Minus className="w-3 h-3" />
      </button>
      <span className="w-10 text-center text-sm font-bold font-mono tabular-nums text-zinc-900">
        {value}
      </span>
      <button
        type="button"
        onClick={() => onDelta(1)}
        aria-label={`Aumentar ${label}`}
        className="w-7 h-7 flex items-center justify-center rounded-md border border-zinc-200 text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900 cursor-pointer"
      >
        <Plus className="w-3 h-3" />
      </button>
    </div>
  </div>
);
