import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bus,
  Calendar,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  FileSpreadsheet,
  Lock,
  LockOpen,
  Plus,
  Printer,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import { apiFetch, formatDateBR } from '../lib/api';
import {
  exportStyledAttendanceWorkbook,
  parseExcelOrCsvRows,
  type StyledExcelCell,
} from '../lib/attendanceExcel';
import {
  ATMOSPHERE_ROSTER,
  ATTENDANCE_CODES,
  CALENDAR_DAY_COLORS,
  findMatchingDec2026RosterEntry,
  getDisplayForRecord,
  isWorkerInMonthlyAttendanceSheet,
  parseSpreadsheetCellValue,
  parseWorkerRegistryMeta,
} from '../data/attendanceCodes';
import {
  collectDynamicTowerFilters,
  extractTeamTower,
  matchesTeamTowerFilter,
  type TeamTowerFilter,
} from '../data/teamRoster';
import { findCanonicalAsoEntry } from '../data/asoRoster';
import {
  getTravelingWorkersForDate,
  isTravelDepartureScheduleOpen,
} from '../data/travelData';
import type {
  AttendanceRecord,
  AttendanceStatus,
  Team,
  TravelPassenger,
  TravelTrip,
  Worker,
} from '../types/ava';

type ViewMode = 'chamada' | 'resumo';
type AttendanceTowerFilter = TeamTowerFilter | 'sem_torre';
type SelectableTowerKey = string;

type DayStatusFilter =
  | 'todos'
  | 'pendentes'
  | 'presentes'
  | 'presentes_sem_he'
  | 'presentes_com_he'
  | 'ocorrencias'
  | 'viagem'
  | 'em_obra'
  | 'embarque'
  | 'jornada_normal'
  | Exclude<AttendanceStatus, 'presente'>;

const OCCURRENCE_FILTER_OPTIONS: Array<{
  id: Exclude<AttendanceStatus, 'presente'>;
  label: string;
}> = [
  { id: 'falta', label: 'Falta injustificada' },
  { id: 'atestado', label: 'Atestado médico' },
  { id: 'meio_periodo', label: 'Meio período' },
  { id: 'declaracao_horas', label: 'Declaração de horas' },
  { id: 'recesso', label: 'Recesso' },
  { id: 'ferias', label: 'Férias' },
  { id: 'ferias_col', label: 'Férias coletivas' },
  { id: 'licenca_paternidade', label: 'Licença paternidade' },
  { id: 'afastado_inss', label: 'Afastado INSS' },
  { id: 'feriado', label: 'Feriado' },
  { id: 'comeco_obra', label: 'Começo na obra' },
  { id: 'pre_admissao', label: 'Pré-admissão' },
  { id: 'demissao', label: 'Demissão' },
];

interface CellValue {
  status: AttendanceStatus;
  overtimeHours: number;
  isFinalized?: boolean;
}

interface PendingCellMutation {
  workerId: number;
  date: string;
  status?: AttendanceStatus;
  overtimeHours?: number;
  notes?: string;
  clear?: boolean;
}

const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

const WEEKDAY_SHORT_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const WEEKDAY_FULL_PT = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

const QUICK_STATUS_BUTTONS: Array<{
  id: string;
  label: string;
  status: AttendanceStatus;
  overtimeHours: number;
  activeCls: string;
}> = [
  {
    id: '1',
    label: 'Presente',
    status: 'presente',
    overtimeHours: 0,
    activeCls: 'bg-emerald-600 text-white border-emerald-600',
  },
  {
    id: '1+1',
    label: '+1h',
    status: 'presente',
    overtimeHours: 1,
    activeCls: 'bg-teal-600 text-white border-teal-600',
  },
  {
    id: '1+2',
    label: '+2h',
    status: 'presente',
    overtimeHours: 2,
    activeCls: 'bg-sky-600 text-white border-sky-600',
  },
  {
    id: '0,5',
    label: 'Meio',
    status: 'meio_periodo',
    overtimeHours: 0,
    activeCls: 'bg-zinc-700 text-white border-zinc-700',
  },
  {
    id: 'F',
    label: 'Falta',
    status: 'falta',
    overtimeHours: 0,
    activeCls: 'bg-purple-700 text-white border-purple-700',
  },
  {
    id: 'AT',
    label: 'Atestado',
    status: 'atestado',
    overtimeHours: 0,
    activeCls: 'bg-pink-600 text-white border-pink-600',
  },
];

const EXTRA_STATUS_OPTIONS: Array<{
  id: string;
  label: string;
  status: AttendanceStatus;
  overtimeHours: number;
}> = [
  { id: '1+3', label: 'Presente +3h Extras', status: 'presente', overtimeHours: 3 },
  { id: 'REC', label: 'Recesso (REC)', status: 'recesso', overtimeHours: 0 },
  { id: 'DH', label: 'Declaração Meio Período (DH)', status: 'declaracao_horas', overtimeHours: 0 },
  { id: 'FC', label: 'Férias Coletivas', status: 'ferias_col', overtimeHours: 0 },
  { id: 'FR', label: 'Férias Individuais (FR)', status: 'ferias', overtimeHours: 0 },
  { id: 'LP', label: 'Licença Paternidade (LP)', status: 'licenca_paternidade', overtimeHours: 0 },
  { id: 'AF', label: 'Afastado INSS (AF)', status: 'afastado_inss', overtimeHours: 0 },
  { id: 'IN', label: 'Começo na Obra', status: 'comeco_obra', overtimeHours: 0 },
  { id: 'PRE', label: 'Pré-admissão', status: 'pre_admissao', overtimeHours: 0 },
  { id: 'DM', label: 'Demissão (DM)', status: 'demissao', overtimeHours: 0 },
  { id: 'FER', label: 'Feriado', status: 'feriado', overtimeHours: 0 },
];

function isDateBeforeStart(startDate: string | null | undefined, dateStr: string): boolean {
  const h = (startDate || '').trim();
  return Boolean(h && /^\d{4}-\d{2}-\d{2}$/.test(h) && dateStr < h);
}

function normText(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function getDaysInMonth(year: number, monthIndex0: number) {
  const count = new Date(year, monthIndex0 + 1, 0).getDate();
  const list = [];
  for (let d = 1; d <= count; d++) {
    const dt = new Date(year, monthIndex0, d);
    const weekday = dt.getDay();
    const mm = String(monthIndex0 + 1).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    list.push({
      day: d,
      dateStr: `${year}-${mm}-${dd}`,
      weekday,
      weekdayShort: WEEKDAY_SHORT_PT[weekday],
      weekdayFull: WEEKDAY_FULL_PT[weekday],
      isFriday: weekday === 5,
      isSaturday: weekday === 6,
      isSunday: weekday === 0,
    });
  }
  return list;
}

function getStatusReadableText(val: CellValue | null): { text: string; toneCls: string } {
  if (!val) return { text: 'Não lançado', toneCls: 'text-zinc-400' };
  switch (val.status) {
    case 'presente':
      if (val.overtimeHours > 0) {
        return { text: `Presente (+${val.overtimeHours}h)`, toneCls: 'text-teal-700' };
      }
      return { text: 'Presente', toneCls: 'text-emerald-700' };
    case 'meio_periodo':
      return { text: 'Meio período', toneCls: 'text-zinc-700' };
    case 'falta':
      return { text: 'Falta injustificada', toneCls: 'text-purple-700' };
    case 'atestado':
      return { text: 'Atestado médico', toneCls: 'text-pink-700' };
    case 'declaracao_horas':
      return { text: 'Declaração de horas', toneCls: 'text-amber-700' };
    case 'licenca_paternidade':
      return { text: 'Licença paternidade', toneCls: 'text-sky-700' };
    case 'afastado_inss':
      return { text: 'Afastado INSS', toneCls: 'text-rose-700' };
    case 'ferias':
      return { text: 'Férias', toneCls: 'text-emerald-700' };
    case 'ferias_col':
      return { text: 'Férias coletivas', toneCls: 'text-sky-700' };
    case 'recesso':
      return { text: 'Recesso', toneCls: 'text-sky-700' };
    case 'demissao':
      return { text: 'Demissão', toneCls: 'text-indigo-800' };
    case 'pre_admissao':
      return { text: 'Pré-admissão', toneCls: 'text-zinc-600' };
    case 'comeco_obra':
      return { text: 'Começo na obra', toneCls: 'text-amber-700' };
    case 'feriado':
      return { text: 'Feriado', toneCls: 'text-amber-700' };
    default:
      return { text: 'Registrado', toneCls: 'text-zinc-600' };
  }
}

function matchQuickId(val: CellValue | null): string {
  if (!val) return '';
  if (val.status === 'presente') {
    const ot = Math.round((val.overtimeHours || 0) * 10) / 10;
    if (ot < 0.01) return '1';
    if (Math.abs(ot - 1) < 0.01) return '1+1';
    if (Math.abs(ot - 2) < 0.01) return '1+2';
    if (Math.abs(ot - 3) < 0.01) return '1+3';
    return '1+custom';
  }
  if (val.status === 'meio_periodo') return '0,5';
  if (val.status === 'falta') return 'F';
  if (val.status === 'atestado') return 'AT';
  if (val.status === 'declaracao_horas') return 'DH';
  if (val.status === 'ferias_col') return 'FC';
  if (val.status === 'recesso') return 'REC';
  if (val.status === 'ferias') return 'FR';
  if (val.status === 'licenca_paternidade') return 'LP';
  if (val.status === 'afastado_inss') return 'AF';
  if (val.status === 'comeco_obra') return 'IN';
  if (val.status === 'pre_admissao') return 'PRE';
  if (val.status === 'demissao') return 'DM';
  if (val.status === 'feriado') return 'FER';
  return '';
}

function formatOvertimeShort(hours: number): string {
  const rounded = Math.round(hours * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',');
}

export const AttendanceView: React.FC = () => {
  const { data, selectedWorksiteId, selectedDate, setSelectedDate, refresh, notify } = useAvaData();

  const [viewMode, setViewMode] = useState<ViewMode>('chamada');
  const [selectedMonth, setSelectedMonth] = useState<string>(() =>
    selectedDate && /^\d{4}-\d{2}/.test(selectedDate)
      ? selectedDate.slice(0, 7)
      : new Date().toISOString().slice(0, 7)
  );
  const [selectedDayNum, setSelectedDayNum] = useState<number>(() => {
    const d = Number(selectedDate?.slice(8, 10));
    return Number.isFinite(d) && d >= 1 && d <= 31 ? d : 1;
  });

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [towerFilter, setTowerFilter] = useState<AttendanceTowerFilter>('Todas');
  const [companyFilter, setCompanyFilter] = useState<'todas' | 'AVA' | 'VA'>('todas');
  const [roleFilter, setRoleFilter] = useState<string>('todas');
  const [dayStatusFilter, setDayStatusFilter] = useState<DayStatusFilter>('todos');
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<Set<number>>(() => new Set());
  const [quickOtInput, setQuickOtInput] = useState<string>('1');

  // Menus & Modals
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [vacStartDay, setVacStartDay] = useState<number>(19);
  const [vacEndDay, setVacEndDay] = useState<number>(31);
  const [inspectWorker, setInspectWorker] = useState<Worker | null>(null);
  const [modalBrushId, setModalBrushId] = useState<string>('1');

  // Bulk Overtime Modal state
  const [overtimeModalOpen, setOvertimeModalOpen] = useState(false);
  const [otScope, setOtScope] = useState<'todos' | 'torre' | 'filtrados' | 'selecionados'>('todos');
  const [otSelectedTowers, setOtSelectedTowers] = useState<SelectableTowerKey[]>(['Torre A']);
  const [otHours, setOtHours] = useState<string>('1');
  const [otApplyMode, setOtApplyMode] = useState<'set' | 'add'>('set');
  const [otDateMode, setOtDateMode] = useState<'single' | 'range'>('single');
  const [otStartDay, setOtStartDay] = useState<number>(1);
  const [otEndDay, setOtEndDay] = useState<number>(1);
  const [otPreserveNonPresent, setOtPreserveNonPresent] = useState<boolean>(true);
  const [otOnlyPresentWithoutOvertime, setOtOnlyPresentWithoutOvertime] = useState<boolean>(false);
  const [otNote, setOtNote] = useState<string>('');

  // Optimistic local edits + pending batch save queue
  const [optimisticCells, setOptimisticCells] = useState<Record<string, CellValue | null>>({});
  const pendingMutationsRef = useRef<Map<string, PendingCellMutation>>(new Map());
  const [pendingCount, setPendingCount] = useState(0);
  const [savingBatch, setSavingBatch] = useState(false);
  const [syncingRoster, setSyncingRoster] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);
  const [closingDay, setClosingDay] = useState(false);
  const [reopeningDay, setReopeningDay] = useState(false);
  const [lockedDayPrompt, setLockedDayPrompt] = useState<{ dateStr: string; day: number } | null>(
    null
  );

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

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

  const { yearNum, monthIndex0, monthLabel, monthDays } = useMemo(() => {
    const [yStr, mStr] = selectedMonth.split('-');
    const y = Number(yStr) || new Date().getFullYear();
    const m0 = Math.max(0, Math.min(11, (Number(mStr) || 1) - 1));
    return {
      yearNum: y,
      monthIndex0: m0,
      monthLabel: `${MONTH_NAMES_PT[m0]} ${y}`,
      monthDays: getDaysInMonth(y, m0),
    };
  }, [selectedMonth]);

  useEffect(() => {
    if (selectedDayNum > monthDays.length) {
      setSelectedDayNum(monthDays.length);
    }
    if (vacEndDay > monthDays.length) {
      setVacEndDay(monthDays.length);
    }
  }, [monthDays.length, selectedDayNum, vacEndDay]);

  const activeDayInfo = monthDays.find((d) => d.day === selectedDayNum) ?? monthDays[0];

  const shiftMonth = (delta: number) => {
    const next = new Date(yearNum, monthIndex0 + delta, 1);
    const y = next.getFullYear();
    const m = String(next.getMonth() + 1).padStart(2, '0');
    setSelectedMonth(`${y}-${m}`);
    setSelectedDayNum(1);
  };

  const handleSelectDay = (day: number) => {
    setSelectedDayNum(day);
    const info = monthDays.find((d) => d.day === day);
    if (info) setSelectedDate(info.dateStr);
  };

  const rosterOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of ATMOSPHERE_ROSTER) {
      map.set(normText(r.fullName), r.order);
    }
    return map;
  }, []);

  const siteWorkers = useMemo(() => {
    const list = (data?.workers ?? []).filter(
      (w) =>
        w.status !== 'desligado' &&
        (!effectiveSiteId || w.worksiteId === effectiveSiteId || w.worksiteId === null) &&
        isWorkerInMonthlyAttendanceSheet(w.fullName, selectedMonth)
    );
    return [...list].sort((a, b) => {
      const oa =
        findMatchingDec2026RosterEntry(a.fullName)?.order ??
        rosterOrderMap.get(normText(a.fullName));
      const ob =
        findMatchingDec2026RosterEntry(b.fullName)?.order ??
        rosterOrderMap.get(normText(b.fullName));
      if (oa !== undefined && ob !== undefined) return oa - ob;
      if (oa !== undefined) return -1;
      if (ob !== undefined) return 1;
      return a.fullName.localeCompare(b.fullName, 'pt-BR', { sensitivity: 'base' });
    });
  }, [data?.workers, effectiveSiteId, selectedMonth, rosterOrderMap]);

  const siteTeams = useMemo(() => {
    const list = (data?.teams ?? []).filter(
      (t) => !effectiveSiteId || t.worksiteId === effectiveSiteId
    );
    return [...list].sort((a, b) =>
      a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base', numeric: true })
    );
  }, [data?.teams, effectiveSiteId]);

  const teamMap = useMemo(() => {
    const map = new Map<number, Team>();
    for (const t of siteTeams) map.set(t.id, t);
    return map;
  }, [siteTeams]);

  const getWorkerTowerLabel = (w: Worker): string => {
    const tm = w.teamId ? teamMap.get(w.teamId) : undefined;
    return tm ? extractTeamTower(tm) : 'Sem torre';
  };

  const matchesWorkerTowerFilter = (w: Worker, filter: AttendanceTowerFilter): boolean => {
    if (filter === 'Todas') return true;
    const tm = w.teamId ? teamMap.get(w.teamId) : undefined;
    if (filter === 'sem_torre') return !tm;
    if (!tm) return false;
    return matchesTeamTowerFilter(extractTeamTower(tm), filter);
  };

  const selectableTowerOptions = useMemo<Array<{ key: SelectableTowerKey; label: string }>>(() => {
    return [
      ...collectDynamicTowerFilters(siteTeams)
        .filter((f) => f !== 'Todas')
        .map((f) => ({ key: f, label: f === 'Adm' ? 'Adm / Obra' : f })),
      { key: 'sem_torre', label: 'Sem torre' },
    ];
  }, [siteTeams]);

  const towerCounts = useMemo(() => {
    const counts = new Map<SelectableTowerKey, number>();
    for (const opt of selectableTowerOptions) {
      let c = 0;
      for (const w of siteWorkers) {
        if (matchesWorkerTowerFilter(w, opt.key)) c++;
      }
      counts.set(opt.key, c);
    }
    return counts;
  }, [siteWorkers, teamMap, selectableTowerOptions]);

  const unassignedTowerCount = towerCounts.get('sem_torre') ?? 0;

  const selectedTowerLabel = useMemo(() => {
    if (towerFilter === 'Todas') return null;
    if (towerFilter === 'sem_torre') return 'Sem torre';
    return towerFilter;
  }, [towerFilter]);

  const roleOptions = useMemo(() => {
    const set = new Set<string>();
    for (const w of siteWorkers) {
      if (w.role?.trim()) set.add(w.role.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [siteWorkers]);

  const monthRecordMap = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    const prefix = `${selectedMonth}-`;
    for (const rec of data?.attendanceRecords ?? []) {
      if (!rec.date.startsWith(prefix)) continue;
      if (effectiveSiteId && rec.worksiteId !== effectiveSiteId) continue;
      map.set(`${rec.workerId}_${rec.date}`, rec);
    }
    return map;
  }, [data?.attendanceRecords, selectedMonth, effectiveSiteId]);

  const getCellValue = (workerId: number, dateStr: string): CellValue | null => {
    const key = `${workerId}_${dateStr}`;
    if (key in optimisticCells) {
      return optimisticCells[key];
    }
    const rec = monthRecordMap.get(key);
    if (!rec) return null;
    return {
      status: rec.status,
      overtimeHours: rec.overtimeHours || 0,
      isFinalized: rec.isFinalized,
    };
  };

  const holidayDates = useMemo(() => {
    const set = new Set<string>();
    for (const d of monthDays) {
      for (const w of siteWorkers) {
        const val = getCellValue(w.id, d.dateStr);
        if (val?.status === 'feriado') {
          set.add(d.dateStr);
          break;
        }
      }
    }
    return set;
  }, [monthDays, siteWorkers, monthRecordMap, optimisticCells]);

  const siteTrips = useMemo(
    () =>
      (data?.travelTrips ?? []).filter(
        (t) => !effectiveSiteId || t.worksiteId === effectiveSiteId
      ),
    [data?.travelTrips, effectiveSiteId]
  );

  const dayTravelInfo = useMemo(
    () =>
      getTravelingWorkersForDate(
        activeDayInfo?.dateStr || '',
        siteTrips,
        data?.travelPassengers ?? [],
        siteWorkers
      ),
    [activeDayInfo?.dateStr, siteTrips, data?.travelPassengers, siteWorkers]
  );

  // Unified start date per worker: worker.hireDate -> live ASO Cadastro record -> official Cadastro sheet
  const workerStartDateMap = useMemo(() => {
    const asoByWorkerId = new Map<number, string>();
    for (const a of data?.asoRecords ?? []) {
      if (a.workerId && a.admissionDate && /^\d{4}-\d{2}-\d{2}$/.test(a.admissionDate)) {
        asoByWorkerId.set(a.workerId, a.admissionDate);
      }
    }
    const map = new Map<number, string>();
    for (const w of siteWorkers) {
      const fromWorker = w.hireDate && /^\d{4}-\d{2}-\d{2}$/.test(w.hireDate) ? w.hireDate : '';
      const fromAso = asoByWorkerId.get(w.id) || '';
      const fromCanonical = findCanonicalAsoEntry(w.fullName, w.document)?.admissionDate || '';
      const resolved = fromWorker || fromAso || fromCanonical;
      if (resolved) map.set(w.id, resolved);
    }
    return map;
  }, [siteWorkers, data?.asoRecords]);

  const getWorkerStartDate = (worker: Pick<Worker, 'id' | 'hireDate'>): string =>
    workerStartDateMap.get(worker.id) || (worker.hireDate || '').trim();

  const isWorkerBeforeHireDate = (
    worker: Pick<Worker, 'id' | 'hireDate'>,
    dateStr: string
  ): boolean => isDateBeforeStart(getWorkerStartDate(worker), dateStr);

  const monthTravelMetaByDate = useMemo(() => {
    const map = new Map<
      string,
      {
        absentCount: number;
        departingCount: number;
        hasOpenDepartureSchedule: boolean;
        travelingByWorkerId: Map<number, { trip: TravelTrip; passenger: TravelPassenger }>;
        departingByWorkerId: Map<number, { trip: TravelTrip; passenger: TravelPassenger }>;
      }
    >();
    if (siteTrips.length === 0) return map;
    for (const d of monthDays) {
      const info = getTravelingWorkersForDate(
        d.dateStr,
        siteTrips,
        data?.travelPassengers ?? [],
        siteWorkers
      );
      if (info.travelingByWorkerId.size > 0 || info.departingByWorkerId.size > 0) {
        map.set(d.dateStr, {
          absentCount: info.travelingByWorkerId.size,
          departingCount: info.departingByWorkerId.size,
          hasOpenDepartureSchedule: info.departingTrips.some((t) =>
            isTravelDepartureScheduleOpen(t)
          ),
          travelingByWorkerId: info.travelingByWorkerId,
          departingByWorkerId: info.departingByWorkerId,
        });
      }
    }
    return map;
  }, [monthDays, siteTrips, data?.travelPassengers, siteWorkers]);

  useEffect(() => {
    if (
      (dayStatusFilter === 'viagem' || dayStatusFilter === 'em_obra') &&
      dayTravelInfo.travelingByWorkerId.size === 0
    ) {
      setDayStatusFilter('todos');
    }
    if (
      (dayStatusFilter === 'embarque' || dayStatusFilter === 'jornada_normal') &&
      dayTravelInfo.departingByWorkerId.size === 0
    ) {
      setDayStatusFilter('todos');
    }
  }, [
    dayStatusFilter,
    dayTravelInfo.travelingByWorkerId.size,
    dayTravelInfo.departingByWorkerId.size,
  ]);

  // Clear manual worker selection when changing day, month, or worksite
  useEffect(() => {
    setSelectedWorkerIds((prev) => (prev.size > 0 ? new Set() : prev));
  }, [activeDayInfo?.dateStr, selectedMonth, effectiveSiteId]);

  const baseDayWorkers = useMemo(() => {
    const q = normText(searchQuery);
    return siteWorkers.filter((w) => {
      const meta = parseWorkerRegistryMeta(w.document, w.fullName);
      const workerTeam = w.teamId ? teamMap.get(w.teamId) : undefined;
      if (!matchesWorkerTowerFilter(w, towerFilter)) return false;
      if (companyFilter !== 'todas' && meta.company !== companyFilter) return false;
      if (roleFilter !== 'todas' && w.role !== roleFilter) return false;
      if (q) {
        const teamText = workerTeam
          ? `${workerTeam.name} ${workerTeam.leaderName || ''} ${extractTeamTower(workerTeam)}`
          : 'sem torre sem equipe';
        const hay = normText(`${w.fullName} ${w.role} ${w.document || ''} ${teamText}`);
        if (!hay.includes(q)) return false;
      }
      if (viewMode === 'chamada' && activeDayInfo) {
        const val = getCellValue(w.id, activeDayInfo.dateStr);
        // Hide workers on dates strictly prior to their registration/start date (unless a record already exists)
        if (isWorkerBeforeHireDate(w, activeDayInfo.dateStr) && val === null) {
          return false;
        }
      }
      return true;
    });
  }, [
    siteWorkers,
    teamMap,
    towerFilter,
    searchQuery,
    companyFilter,
    roleFilter,
    viewMode,
    activeDayInfo,
    monthRecordMap,
    optimisticCells,
    workerStartDateMap,
  ]);

  const dayStatusCounts = useMemo(() => {
    const counts: Record<DayStatusFilter, number> = {
      todos: baseDayWorkers.length,
      pendentes: 0,
      presentes: 0,
      presentes_sem_he: 0,
      presentes_com_he: 0,
      ocorrencias: 0,
      viagem: 0,
      em_obra: 0,
      embarque: 0,
      jornada_normal: 0,
      falta: 0,
      atestado: 0,
      meio_periodo: 0,
      declaracao_horas: 0,
      recesso: 0,
      ferias: 0,
      ferias_col: 0,
      licenca_paternidade: 0,
      afastado_inss: 0,
      feriado: 0,
      comeco_obra: 0,
      pre_admissao: 0,
      demissao: 0,
    };
    if (!activeDayInfo) return counts;
    for (const w of baseDayWorkers) {
      const val = getCellValue(w.id, activeDayInfo.dateStr);
      const isTraveling = dayTravelInfo.travelingByWorkerId.has(w.id);
      const isDeparting = dayTravelInfo.departingByWorkerId.has(w.id);
      if (isTraveling) counts.viagem++;
      else counts.em_obra++;
      if (isDeparting) counts.embarque++;
      else counts.jornada_normal++;

      if (!val) {
        counts.pendentes++;
      } else if (val.status === 'presente') {
        counts.presentes++;
        if ((val.overtimeHours || 0) >= 0.01) {
          counts.presentes_com_he++;
        } else {
          counts.presentes_sem_he++;
        }
      } else {
        counts.ocorrencias++;
        counts[val.status]++;
      }
    }
    return counts;
  }, [baseDayWorkers, activeDayInfo, dayTravelInfo, monthRecordMap, optimisticCells]);

  const filteredWorkers = useMemo(() => {
    if (viewMode !== 'chamada' || !activeDayInfo || dayStatusFilter === 'todos') {
      return baseDayWorkers;
    }
    return baseDayWorkers.filter((w) => {
      const val = getCellValue(w.id, activeDayInfo.dateStr);
      const isTraveling = dayTravelInfo.travelingByWorkerId.has(w.id);
      const isDeparting = dayTravelInfo.departingByWorkerId.has(w.id);
      switch (dayStatusFilter) {
        case 'viagem':
          return isTraveling;
        case 'em_obra':
          return !isTraveling;
        case 'embarque':
          return isDeparting;
        case 'jornada_normal':
          return !isDeparting;
        case 'pendentes':
          return val === null;
        case 'presentes':
          return val?.status === 'presente';
        case 'presentes_sem_he':
          return val?.status === 'presente' && (val.overtimeHours || 0) < 0.01;
        case 'presentes_com_he':
          return val?.status === 'presente' && (val.overtimeHours || 0) >= 0.01;
        case 'ocorrencias':
          return val !== null && val.status !== 'presente';
        default:
          return val?.status === dayStatusFilter;
      }
    });
  }, [
    baseDayWorkers,
    viewMode,
    activeDayInfo,
    dayStatusFilter,
    dayTravelInfo,
    monthRecordMap,
    optimisticCells,
  ]);

  const selectableVisibleWorkers = useMemo(() => {
    if (!activeDayInfo) return [];
    return filteredWorkers.filter((w) => !getCellValue(w.id, activeDayInfo.dateStr)?.isFinalized);
  }, [filteredWorkers, activeDayInfo, monthRecordMap, optimisticCells]);

  const selectedVisibleWorkers = useMemo(
    () => selectableVisibleWorkers.filter((w) => selectedWorkerIds.has(w.id)),
    [selectableVisibleWorkers, selectedWorkerIds]
  );

  const toggleWorkerSelection = (workerId: number) => {
    setSelectedWorkerIds((prev) => {
      const next = new Set(prev);
      if (next.has(workerId)) next.delete(workerId);
      else next.add(workerId);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    if (selectableVisibleWorkers.length === 0) return;
    const allSelected =
      selectedVisibleWorkers.length === selectableVisibleWorkers.length;
    setSelectedWorkerIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const w of selectableVisibleWorkers) next.delete(w.id);
      } else {
        for (const w of selectableVisibleWorkers) next.add(w.id);
      }
      return next;
    });
  };

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    towerFilter !== 'Todas' ||
    companyFilter !== 'todas' ||
    roleFilter !== 'todas' ||
    dayStatusFilter !== 'todos';

  // Day-by-day summary counts for the calendar ribbon
  const dayCoverageMap = useMemo(() => {
    const map = new Map<
      string,
      {
        eligible: number;
        logged: number;
        present: number;
        absences: number;
        vacations: number;
        recesso: number;
        lockedCount: number;
        locked: boolean;
      }
    >();
    for (const d of monthDays) {
      let eligible = 0;
      let logged = 0;
      let present = 0;
      let absences = 0;
      let vacations = 0;
      let recesso = 0;
      let lockedCount = 0;
      for (const w of siteWorkers) {
        const v = getCellValue(w.id, d.dateStr);
        if (isWorkerBeforeHireDate(w, d.dateStr) && !v) continue;
        eligible++;
        if (!v) continue;
        logged++;
        if (v.isFinalized) lockedCount++;
        if (v.status === 'presente' || v.status === 'meio_periodo' || v.status === 'comeco_obra') {
          present++;
        } else if (v.status === 'falta' || v.status === 'atestado') {
          absences++;
        } else if (v.status === 'recesso') {
          recesso++;
        } else if (v.status === 'ferias' || v.status === 'ferias_col') {
          vacations++;
        }
      }
      map.set(d.dateStr, {
        eligible,
        logged,
        present,
        absences,
        vacations,
        recesso,
        lockedCount,
        locked: logged > 0 && lockedCount === logged,
      });
    }
    return map;
  }, [monthDays, siteWorkers, monthRecordMap, optimisticCells]);

  // Monthly stats per worker & overall KPIs
  const workerMonthlyStats = useMemo(() => {
    const map = new Map<
      number,
      {
        workedDays: number;
        overtimeHours: number;
        absences: number;
        medicalLeaves: number;
        halfDays: number;
        vacations: number;
        recesso: number;
        eligibleWorkdays: number;
      }
    >();

    for (const w of siteWorkers) {
      let workedDays = 0;
      let overtimeHours = 0;
      let absences = 0;
      let medicalLeaves = 0;
      let halfDays = 0;
      let vacations = 0;
      let recesso = 0;
      let eligibleWorkdays = 0;

      for (const d of monthDays) {
        const val = getCellValue(w.id, d.dateStr);
        if (!d.isSunday && !holidayDates.has(d.dateStr) && !isWorkerBeforeHireDate(w, d.dateStr)) {
          eligibleWorkdays++;
        }
        if (!val) continue;
        const disp = getDisplayForRecord(val.status, val.overtimeHours);
        workedDays += disp.credit;
        if (val.status === 'presente') {
          overtimeHours += val.overtimeHours || 0;
        } else if (val.status === 'falta') {
          absences++;
        } else if (val.status === 'atestado') {
          medicalLeaves++;
        } else if (val.status === 'meio_periodo' || val.status === 'declaracao_horas') {
          halfDays++;
        } else if (val.status === 'recesso') {
          recesso++;
        } else if (val.status === 'ferias' || val.status === 'ferias_col') {
          vacations++;
        }
      }

      map.set(w.id, {
        workedDays: Math.round(workedDays * 10) / 10,
        overtimeHours: Math.round(overtimeHours * 10) / 10,
        absences,
        medicalLeaves,
        halfDays,
        vacations,
        recesso,
        eligibleWorkdays,
      });
    }
    return map;
  }, [siteWorkers, monthDays, holidayDates, monthRecordMap, optimisticCells]);

  const monthSummary = useMemo(() => {
    let totalWorkedDays = 0;
    let totalOvertime = 0;
    let totalAbsences = 0;
    let totalMedical = 0;
    let totalVacations = 0;
    let totalRecesso = 0;
    let workdaysInMonth = 0;
    for (const d of monthDays) {
      if (!d.isSunday && !holidayDates.has(d.dateStr)) workdaysInMonth++;
    }
    for (const w of siteWorkers) {
      const st = workerMonthlyStats.get(w.id);
      if (!st) continue;
      totalWorkedDays += st.workedDays;
      totalOvertime += st.overtimeHours;
      totalAbsences += st.absences;
      totalMedical += st.medicalLeaves;
      totalVacations += st.vacations;
      totalRecesso += st.recesso;
    }
    return {
      totalWorkedDays: Math.round(totalWorkedDays * 10) / 10,
      totalOvertime: Math.round(totalOvertime * 10) / 10,
      totalAbsences,
      totalMedical,
      totalVacations,
      totalRecesso,
      workdaysInMonth,
    };
  }, [siteWorkers, workerMonthlyStats, monthDays, holidayDates]);

  const companyBreakdown = useMemo(() => {
    const groups = new Map<
      string,
      {
        company: string;
        workers: number;
        workedDays: number;
        overtime: number;
        absences: number;
        medical: number;
      }
    >();
    for (const w of siteWorkers) {
      const meta = parseWorkerRegistryMeta(w.document, w.fullName);
      const key = meta.company || 'AVA';
      const st = workerMonthlyStats.get(w.id);
      const cur = groups.get(key) ?? {
        company: key,
        workers: 0,
        workedDays: 0,
        overtime: 0,
        absences: 0,
        medical: 0,
      };
      cur.workers += 1;
      cur.workedDays = Math.round((cur.workedDays + (st?.workedDays ?? 0)) * 10) / 10;
      cur.overtime = Math.round((cur.overtime + (st?.overtimeHours ?? 0)) * 10) / 10;
      cur.absences += st?.absences ?? 0;
      cur.medical += st?.medicalLeaves ?? 0;
      groups.set(key, cur);
    }
    return Array.from(groups.values()).sort((a, b) => a.company.localeCompare(b.company));
  }, [siteWorkers, workerMonthlyStats]);

  // Flush queued cell edits to backend
  const flushPendingMutations = async () => {
    if (!effectiveSiteId || pendingMutationsRef.current.size === 0) return;
    const entries = Array.from(pendingMutationsRef.current.values());
    pendingMutationsRef.current.clear();
    setPendingCount(0);
    setSavingBatch(true);
    try {
      await apiFetch('/api/attendance/batch', {
        method: 'POST',
        body: JSON.stringify({ worksiteId: effectiveSiteId, entries }),
      });
      await refresh();
      setOptimisticCells({});
    } catch (err) {
      for (const entry of entries) {
        pendingMutationsRef.current.set(`${entry.workerId}_${entry.date}`, entry);
      }
      setPendingCount(pendingMutationsRef.current.size);
      notify('error', err instanceof Error ? err.message : 'Erro ao salvar apontamentos.');
    } finally {
      setSavingBatch(false);
    }
  };

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  const queueCellChange = (workerId: number, dateStr: string, nextVal: CellValue | null) => {
    const key = `${workerId}_${dateStr}`;
    setOptimisticCells((prev) => ({ ...prev, [key]: nextVal }));

    if (nextVal === null) {
      pendingMutationsRef.current.set(key, { workerId, date: dateStr, clear: true });
    } else {
      pendingMutationsRef.current.set(key, {
        workerId,
        date: dateStr,
        status: nextVal.status,
        overtimeHours: nextVal.overtimeHours,
        clear: false,
      });
    }
    setPendingCount(pendingMutationsRef.current.size);

    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      void flushPendingMutations();
    }, 550);
  };

  const setWorkerDayStatus = (
    workerId: number,
    dateStr: string,
    status: AttendanceStatus | null,
    overtimeHours = 0
  ) => {
    if (!effectiveSiteId) {
      notify('error', 'Selecione uma obra ativa primeiro.');
      return;
    }
    const targetWorker = siteWorkers.find((w) => w.id === workerId);
    if (status !== null && targetWorker && isWorkerBeforeHireDate(targetWorker, dateStr)) {
      notify(
        'warning',
        `${targetWorker.fullName} iniciou em ${formatDateBR(getWorkerStartDate(targetWorker))} (conforme Cadastro) e não entra no ponto antes desta data.`
      );
      return;
    }
    const current = getCellValue(workerId, dateStr);
    if (current?.isFinalized) {
      notify(
        'warning',
        'Este dia está fechado. Clique em "Reabrir p/ Editar" para lançar horas extras, faltas ou ajustes.'
      );
      return;
    }
    if (status === null) {
      if (current !== null) queueCellChange(workerId, dateStr, null);
      return;
    }
    const alreadySame =
      current &&
      current.status === status &&
      Math.abs((current.overtimeHours || 0) - overtimeHours) < 0.01;
    if (alreadySame) {
      queueCellChange(workerId, dateStr, null);
      return;
    }
    queueCellChange(workerId, dateStr, { status, overtimeHours });
  };

  const applyDayColumnAction = async (
    dayNum: number,
    mode: 'presente' | 'feriado' | 'recesso' | 'clear'
  ) => {
    if (!effectiveSiteId) {
      notify('error', 'Selecione uma obra ativa primeiro.');
      return;
    }
    const dayInfo = monthDays.find((d) => d.day === dayNum);
    if (!dayInfo || filteredWorkers.length === 0) return;

    const travelForDay = getTravelingWorkersForDate(
      dayInfo.dateStr,
      siteTrips,
      data?.travelPassengers ?? [],
      siteWorkers
    );
    const openDepartingSchedule = travelForDay.departingTrips.some((t) =>
      isTravelDepartureScheduleOpen(t)
    );

    setSavingBatch(true);
    try {
      let skippedTraveling = 0;
      const entries: PendingCellMutation[] = filteredWorkers
        .filter((w) => {
          if (getCellValue(w.id, dayInfo.dateStr)?.isFinalized) return false;
          if (mode !== 'clear' && isWorkerBeforeHireDate(w, dayInfo.dateStr)) return false;
          if (
            mode === 'presente' &&
            dayStatusFilter !== 'viagem' &&
            travelForDay.travelingByWorkerId.has(w.id)
          ) {
            skippedTraveling++;
            return false;
          }
          return true;
        })
        .map((w) =>
          mode === 'clear'
            ? { workerId: w.id, date: dayInfo.dateStr, clear: true }
            : { workerId: w.id, date: dayInfo.dateStr, status: mode, overtimeHours: 0 }
        );

      if (entries.length === 0) {
        notify(
          'warning',
          skippedTraveling > 0
            ? `Todos os ${skippedTraveling} colaborador(es) exibidos estão em viagem neste dia.`
            : 'Todos os registros deste dia já estão fechados.'
        );
        return;
      }

      const departingMarked =
        mode === 'presente'
          ? entries.filter((e) => travelForDay.departingByWorkerId.has(e.workerId)).length
          : 0;

      await apiFetch('/api/attendance/batch', {
        method: 'POST',
        body: JSON.stringify({ worksiteId: effectiveSiteId, entries }),
      });
      await refresh();
      setOptimisticCells({});
      notify(
        'success',
        mode === 'clear'
          ? `Dia ${dayNum} limpo para ${entries.length} colaborador(es).`
          : mode === 'feriado'
            ? `Dia ${dayNum} marcado como Feriado.`
            : mode === 'recesso'
              ? `Dia ${dayNum} marcado como Recesso para ${entries.length} colaborador(es).`
              : skippedTraveling > 0
                ? `${entries.length} colaborador(es) marcados como Presentes no dia ${dayNum} (${skippedTraveling} ausente(s) em viagem preservados).`
                : departingMarked > 0
                  ? openDepartingSchedule
                    ? `${entries.length} colaborador(es) marcados como Presentes no dia ${dayNum} (${departingMarked} em dia de embarque — horário em aberto).`
                    : `${entries.length} colaborador(es) marcados como Presentes no dia ${dayNum} (${departingMarked} com jornada reduzida até 16h para embarque).`
                  : `${entries.length} colaborador(es) marcados como Presentes no dia ${dayNum}.`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao aplicar ação em lote.');
    } finally {
      setSavingBatch(false);
    }
  };

  const fillEmptyWorkdaysMonth = async () => {
    if (!effectiveSiteId || siteWorkers.length === 0) return;
    const entries: PendingCellMutation[] = [];
    for (const d of monthDays) {
      if (d.isSunday) continue; // Domingo não trabalham
      if (holidayDates.has(d.dateStr)) continue;
      const travelForDay = getTravelingWorkersForDate(
        d.dateStr,
        siteTrips,
        data?.travelPassengers ?? [],
        siteWorkers
      );
      for (const w of siteWorkers) {
        if (isWorkerBeforeHireDate(w, d.dateStr)) continue;
        if (travelForDay.travelingByWorkerId.has(w.id)) continue;
        if (getCellValue(w.id, d.dateStr)) continue;
        entries.push({
          workerId: w.id,
          date: d.dateStr,
          status: 'presente',
          overtimeHours: 0,
        });
      }
    }
    if (entries.length === 0) {
      notify('warning', 'Todos os dias úteis (segunda a sábado) já estão lançados.');
      return;
    }

    setSavingBatch(true);
    try {
      for (let i = 0; i < entries.length; i += 4000) {
        await apiFetch('/api/attendance/batch', {
          method: 'POST',
          body: JSON.stringify({
            worksiteId: effectiveSiteId,
            entries: entries.slice(i, i + 4000),
          }),
        });
      }
      await refresh();
      setOptimisticCells({});
      setBatchModalOpen(false);
      notify(
        'success',
        `${entries.length} lançamentos preenchidos de segunda a sábado (domingos, feriados e datas pré-admissão preservados).`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao preencher o mês.');
    } finally {
      setSavingBatch(false);
    }
  };

  const applyCollectiveVacationRange = async (rangeStatus: 'recesso' | 'ferias_col' = 'recesso') => {
    if (!effectiveSiteId || siteWorkers.length === 0) return;
    const start = Math.max(1, Math.min(vacStartDay, vacEndDay));
    const end = Math.min(monthDays.length, Math.max(vacStartDay, vacEndDay));
    const targetDays = monthDays.filter((d) => d.day >= start && d.day <= end);
    if (targetDays.length === 0) return;

    setSavingBatch(true);
    try {
      const entries: PendingCellMutation[] = [];
      for (const w of siteWorkers) {
        for (const d of targetDays) {
          if (isWorkerBeforeHireDate(w, d.dateStr)) continue;
          if (getCellValue(w.id, d.dateStr)?.isFinalized) continue;
          entries.push({
            workerId: w.id,
            date: d.dateStr,
            status: rangeStatus,
            overtimeHours: 0,
          });
        }
      }
      if (entries.length === 0) return;
      await apiFetch('/api/attendance/batch', {
        method: 'POST',
        body: JSON.stringify({ worksiteId: effectiveSiteId, entries }),
      });
      await refresh();
      setOptimisticCells({});
      setBatchModalOpen(false);
      const label = rangeStatus === 'recesso' ? 'Recesso aplicado' : 'Férias coletivas aplicadas';
      notify(
        'success',
        `${label} dos dias ${start} a ${end} para ${siteWorkers.length} colaborador(es).`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao aplicar período.');
    } finally {
      setSavingBatch(false);
    }
  };

  const applyQuickOvertimeToTargets = async (hoursRaw: number) => {
    if (!effectiveSiteId || !activeDayInfo) {
      notify('error', 'Selecione uma obra e um dia ativos primeiro.');
      return;
    }
    const validHours =
      Number.isFinite(hoursRaw) && hoursRaw >= 0 && hoursRaw <= 12
        ? Math.round(hoursRaw * 10) / 10
        : null;
    if (validHours === null) {
      notify('error', 'Informe uma quantidade válida de horas extras (entre 0 e 12h).');
      return;
    }

    const usingManualSelection = selectedVisibleWorkers.length > 0;
    const targetList = usingManualSelection
      ? selectedVisibleWorkers
      : dayStatusFilter === 'presentes_sem_he'
        ? selectableVisibleWorkers
        : [];

    if (targetList.length === 0) {
      notify(
        'warning',
        'Selecione os colaboradores desejados na lista (ou filtre por "Sem HE") para aplicar hora extra.'
      );
      return;
    }

    const entries: PendingCellMutation[] = [];
    for (const w of targetList) {
      if (isWorkerBeforeHireDate(w, activeDayInfo.dateStr)) continue;
      const cur = getCellValue(w.id, activeDayInfo.dateStr);
      if (cur?.isFinalized) continue;
      entries.push({
        workerId: w.id,
        date: activeDayInfo.dateStr,
        status: 'presente',
        overtimeHours: validHours,
      });
    }

    if (entries.length === 0) {
      notify('warning', 'Nenhum colaborador elegível para receber hora extra neste dia.');
      return;
    }

    setSavingBatch(true);
    try {
      await apiFetch('/api/attendance/batch', {
        method: 'POST',
        body: JSON.stringify({ worksiteId: effectiveSiteId, entries }),
      });
      await refresh();
      setOptimisticCells({});
      setSelectedWorkerIds(new Set());
      notify(
        'success',
        validHours === 0
          ? `Horas extras zeradas para ${entries.length} colaborador(es) no dia ${activeDayInfo.day}.`
          : `+${formatOvertimeShort(validHours)}h extra(s) lançada(s) para ${entries.length} colaborador(es) no dia ${activeDayInfo.day}.`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao aplicar hora extra.');
    } finally {
      setSavingBatch(false);
    }
  };

  const openOvertimeModal = () => {
    const defaultDay = activeDayInfo?.day ?? 1;
    setOtDateMode('single');
    setOtStartDay(defaultDay);
    setOtEndDay(defaultDay);
    setOtHours('1');
    setOtApplyMode('set');
    setOtPreserveNonPresent(true);
    setOtOnlyPresentWithoutOvertime(dayStatusFilter === 'presentes_sem_he');
    setOtNote('');

    if (selectedVisibleWorkers.length > 0) {
      setOtScope('selecionados');
      setOtSelectedTowers(['Torre A']);
    } else if (dayStatusFilter !== 'todos' || (hasActiveFilters && filteredWorkers.length < siteWorkers.length)) {
      setOtScope('filtrados');
      setOtSelectedTowers(['Torre A']);
    } else if (towerFilter !== 'Todas') {
      setOtScope('torre');
      setOtSelectedTowers([towerFilter]);
    } else {
      setOtScope('todos');
      setOtSelectedTowers(['Torre A']);
    }
    setOvertimeModalOpen(true);
  };

  const toggleOtTower = (key: SelectableTowerKey) => {
    setOtSelectedTowers((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const overtimePreview = useMemo(() => {
    const parsedHours = Number(String(otHours).replace(',', '.'));
    const validHours =
      Number.isFinite(parsedHours) && parsedHours >= 0 && parsedHours <= 12
        ? Math.round(parsedHours * 10) / 10
        : null;

    let targetWorkers: Worker[] = siteWorkers;
    let scopeLabel = `todos os ${siteWorkers.length} colaboradores da obra`;

    if (otScope === 'selecionados') {
      targetWorkers = selectedVisibleWorkers;
      scopeLabel = `selecionados manualmente (${targetWorkers.length})`;
    } else if (otScope === 'torre') {
      if (otSelectedTowers.length === 0) {
        targetWorkers = [];
        scopeLabel = 'nenhuma torre selecionada';
      } else {
        targetWorkers = siteWorkers.filter((w) =>
          otSelectedTowers.some((tk) => matchesWorkerTowerFilter(w, tk))
        );
        const labels = otSelectedTowers.map((tk) => (tk === 'sem_torre' ? 'Sem torre' : tk));
        scopeLabel = `${labels.join(' + ')} (${targetWorkers.length})`;
      }
    } else if (otScope === 'filtrados') {
      targetWorkers = filteredWorkers;
      scopeLabel = `lista filtrada atual (${targetWorkers.length})`;
    }

    const targetDays =
      otDateMode === 'single'
        ? activeDayInfo
          ? [activeDayInfo]
          : []
        : monthDays.filter((d) => {
            const s = Math.max(1, Math.min(otStartDay, otEndDay));
            const e = Math.min(monthDays.length, Math.max(otStartDay, otEndDay));
            if (d.day < s || d.day > e) return false;
            if (d.isSunday || holidayDates.has(d.dateStr)) return false;
            return true;
          });

    const entries: PendingCellMutation[] = [];
    const affectedWorkerIds = new Set<number>();
    let skippedLocked = 0;
    let skippedPreserved = 0;
    let skippedAlreadyHasOt = 0;
    const trimmedNote = otNote.trim();

    if (validHours !== null) {
      for (const d of targetDays) {
        const travelMeta = monthTravelMetaByDate.get(d.dateStr);
        for (const w of targetWorkers) {
          if (isWorkerBeforeHireDate(w, d.dateStr)) continue;
          const cur = getCellValue(w.id, d.dateStr);
          if (cur?.isFinalized) {
            skippedLocked++;
            continue;
          }
          if (otOnlyPresentWithoutOvertime) {
            if (!cur || cur.status !== 'presente') {
              skippedPreserved++;
              continue;
            }
            if ((cur.overtimeHours || 0) >= 0.01) {
              skippedAlreadyHasOt++;
              continue;
            }
          } else if (otPreserveNonPresent) {
            if (travelMeta?.travelingByWorkerId.has(w.id)) {
              skippedPreserved++;
              continue;
            }
            if (cur && cur.status !== 'presente') {
              skippedPreserved++;
              continue;
            }
          }

          const currentOt = cur?.status === 'presente' ? cur.overtimeHours || 0 : 0;
          const nextOt =
            otApplyMode === 'add'
              ? Math.min(12, Math.round((currentOt + validHours) * 10) / 10)
              : validHours;

          const mutation: PendingCellMutation = {
            workerId: w.id,
            date: d.dateStr,
            status: 'presente',
            overtimeHours: nextOt,
          };
          if (trimmedNote) {
            mutation.notes = trimmedNote;
          }
          entries.push(mutation);
          affectedWorkerIds.add(w.id);
        }
      }
    }

    return {
      validHours,
      scopeLabel,
      targetWorkersCount: targetWorkers.length,
      targetDaysCount: targetDays.length,
      affectedWorkersCount: affectedWorkerIds.size,
      entries,
      skippedLocked,
      skippedPreserved,
      skippedAlreadyHasOt,
    };
  }, [
    otHours,
    otScope,
    otSelectedTowers,
    otDateMode,
    otStartDay,
    otEndDay,
    otPreserveNonPresent,
    otOnlyPresentWithoutOvertime,
    otApplyMode,
    otNote,
    siteWorkers,
    filteredWorkers,
    selectedVisibleWorkers,
    teamMap,
    activeDayInfo,
    monthDays,
    holidayDates,
    monthTravelMetaByDate,
    monthRecordMap,
    optimisticCells,
    workerStartDateMap,
  ]);

  const applyBulkOvertime = async () => {
    if (!effectiveSiteId) {
      notify('error', 'Selecione uma obra ativa primeiro.');
      return;
    }
    if (overtimePreview.validHours === null) {
      notify('error', 'Informe uma quantidade válida de horas extras (entre 0 e 12h).');
      return;
    }
    if (overtimePreview.entries.length === 0) {
      notify(
        'warning',
        'Nenhum lançamento elegível encontrado (verifique se o dia já está fechado ou se todos estão ausentes/em viagem).'
      );
      return;
    }

    setSavingBatch(true);
    try {
      for (let i = 0; i < overtimePreview.entries.length; i += 4000) {
        await apiFetch('/api/attendance/batch', {
          method: 'POST',
          body: JSON.stringify({
            worksiteId: effectiveSiteId,
            entries: overtimePreview.entries.slice(i, i + 4000),
          }),
        });
      }
      await refresh();
      setOptimisticCells({});
      setSelectedWorkerIds(new Set());
      setOvertimeModalOpen(false);

      const hText = formatOvertimeShort(overtimePreview.validHours);
      const actionLabel =
        overtimePreview.validHours === 0
          ? 'Horas extras zeradas'
          : otApplyMode === 'add'
            ? `+${hText}h extras somadas`
            : `+${hText}h extras registradas`;
      const dayText =
        otDateMode === 'single' && activeDayInfo
          ? `no dia ${String(activeDayInfo.day).padStart(2, '0')}/${String(monthIndex0 + 1).padStart(2, '0')}`
          : `em ${overtimePreview.targetDaysCount} dia(s) útil(eis)`;
      const skippedParts: string[] = [];
      if (overtimePreview.skippedAlreadyHasOt > 0) {
        skippedParts.push(`${overtimePreview.skippedAlreadyHasOt} já com HE preservados`);
      }
      if (overtimePreview.skippedPreserved > 0) {
        skippedParts.push(`${overtimePreview.skippedPreserved} ausência(s)/viagem preservadas`);
      }
      const preservedText = skippedParts.length > 0 ? ` (${skippedParts.join('; ')})` : '';

      notify(
        'success',
        `${actionLabel} para ${overtimePreview.affectedWorkersCount} colaborador(es) ${dayText}${preservedText}.`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao lançar horas extras em lote.');
    } finally {
      setSavingBatch(false);
    }
  };

  const clearOptimisticCellsForDate = (dateStr: string) => {
    const suffix = `_${dateStr}`;
    setOptimisticCells((prev) => {
      const next: Record<string, CellValue | null> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!k.endsWith(suffix)) next[k] = v;
      }
      return next;
    });
  };

  const finalizeActiveDay = async () => {
    if (!effectiveSiteId || !activeDayInfo) return;
    setClosingDay(true);
    try {
      if (pendingMutationsRef.current.size > 0) {
        await flushPendingMutations();
      }
      const res = await apiFetch<{ finalizedCount: number }>('/api/attendance/finalize-day', {
        method: 'POST',
        body: JSON.stringify({ worksiteId: effectiveSiteId, date: activeDayInfo.dateStr }),
      });
      clearOptimisticCellsForDate(activeDayInfo.dateStr);
      await refresh();
      notify('success', `Dia ${activeDayInfo.day} fechado (${res.finalizedCount} registro(s) bloqueados).`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao fechar o dia.');
    } finally {
      setClosingDay(false);
    }
  };

  const reopenDayByDate = async (dateStr: string, dayNum?: number) => {
    if (!effectiveSiteId) return;
    setReopeningDay(true);
    try {
      const res = await apiFetch<{ reopenedCount: number }>('/api/attendance/reopen-day', {
        method: 'POST',
        body: JSON.stringify({ worksiteId: effectiveSiteId, date: dateStr }),
      });
      clearOptimisticCellsForDate(dateStr);
      setLockedDayPrompt(null);
      await refresh();
      const label = dayNum ? `Dia ${dayNum}` : formatDateBR(dateStr);
      notify(
        'success',
        `${label} reaberto para edição (${res.reopenedCount} registro(s) desbloqueados). Quando terminar, clique em "Fechar Dia" novamente.`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao reabrir o dia.');
    } finally {
      setReopeningDay(false);
    }
  };

  const handleSyncAtmosphereRoster = async (withCollectiveVacation: boolean) => {
    if (!effectiveSiteId) {
      notify('error', 'Selecione uma obra ativa primeiro.');
      return;
    }
    setSyncingRoster(true);
    try {
      const syncRes = await apiFetch<{
        ok: boolean;
        created: number;
        updated: number;
        workerIdByNormName: Record<string, number>;
      }>('/api/attendance/sync-roster', {
        method: 'POST',
        body: JSON.stringify({
          worksiteId: effectiveSiteId,
          entries: ATMOSPHERE_ROSTER.map((r) => ({
            fullName: r.fullName,
            role: r.role,
            company: r.company,
            registry: r.registry,
          })),
        }),
      });

      if (withCollectiveVacation) {
        const entries: PendingCellMutation[] = [];
        const vacDays = monthDays.filter((d) => d.day >= 19 && d.day <= 31);
        for (const r of ATMOSPHERE_ROSTER) {
          if (!r.collectiveVacationDec) continue;
          const workerId = syncRes.workerIdByNormName[normText(r.fullName)];
          if (!workerId) continue;
          for (const d of vacDays) {
            entries.push({
              workerId,
              date: d.dateStr,
              status: 'recesso',
              overtimeHours: 0,
            });
          }
        }
        if (entries.length > 0) {
          await apiFetch('/api/attendance/batch', {
            method: 'POST',
            body: JSON.stringify({ worksiteId: effectiveSiteId, entries }),
          });
        }
      }

      await refresh();
      setOptimisticCells({});
      notify(
        'success',
        `Efetivo carregado: ${syncRes.created} novo(s) e ${syncRes.updated} atualizado(s).`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao carregar efetivo.');
    } finally {
      setSyncingRoster(false);
    }
  };

  const handleImportExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !effectiveSiteId) return;

    setImportingExcel(true);
    try {
      const rows = await parseExcelOrCsvRows(file);
      if (rows.length === 0) {
        notify('error', 'Arquivo vazio.');
        return;
      }

      let headerIdx = -1;
      let nameCol = -1;
      let regCol = -1;
      let companyCol = -1;
      let roleCol = -1;
      const dayColMap = new Map<number, number>();

      for (let r = 0; r < Math.min(rows.length, 15); r++) {
        const row = rows[r];
        if (!Array.isArray(row)) continue;
        let foundName = -1;
        const foundDays = new Map<number, number>();
        for (let c = 0; c < row.length; c++) {
          const cell = normText(String(row[c] ?? ''));
          if (cell.includes('nome')) foundName = c;
          if (/^([1-9]|[12][0-9]|3[01])$/.test(cell)) {
            foundDays.set(c, Number(cell));
          }
        }
        if (foundName >= 0 && foundDays.size >= 15) {
          headerIdx = r;
          nameCol = foundName;
          for (let c = 0; c < row.length; c++) {
            const cell = normText(String(row[c] ?? ''));
            if (cell.includes('registro') || cell === 'reg') regCol = c;
            if (cell.includes('empresa') || cell === 'emp') companyCol = c;
            if (cell.includes('funcao') || cell.includes('cargo')) roleCol = c;
          }
          for (const [c, d] of foundDays.entries()) dayColMap.set(c, d);
          break;
        }
      }

      if (headerIdx < 0 || nameCol < 0) {
        notify('error', 'Cabeçalho padrão ("Nome" e dias 1 a 31) não encontrado no arquivo.');
        return;
      }

      const rosterEntries: Array<{
        fullName: string;
        role: string;
        company: string;
        registry: string;
      }> = [];
      const parsedDayMarks: Array<{
        normName: string;
        dayNum: number;
        status: AttendanceStatus;
        overtimeHours: number;
      }> = [];

      for (let r = headerIdx + 1; r < rows.length; r++) {
        const row = rows[r];
        if (!Array.isArray(row)) continue;
        const rawName = String(row[nameCol] ?? '').trim();
        if (!rawName || rawName.length < 3) continue;
        const nName = normText(rawName);
        if (
          nName === 'feriado' ||
          nName === 'domingo' ||
          nName === 'sabado' ||
          nName.includes('falta injustificada') ||
          nName.includes('total')
        ) {
          continue;
        }

        const role = roleCol >= 0 ? String(row[roleCol] ?? '').trim() || 'Servente de Obra' : 'Servente de Obra';
        const company = companyCol >= 0 ? String(row[companyCol] ?? '').trim() || 'AVA' : 'AVA';
        const registry = regCol >= 0 ? String(row[regCol] ?? '').trim() : '';

        rosterEntries.push({ fullName: rawName, role, company, registry });

        for (const [colIdx, dayNum] of dayColMap.entries()) {
          if (dayNum > monthDays.length) continue;
          const cellVal = parseSpreadsheetCellValue(row[colIdx]);
          if (cellVal) {
            parsedDayMarks.push({
              normName: nName,
              dayNum,
              status: cellVal.status,
              overtimeHours: cellVal.overtimeHours,
            });
          }
        }
      }

      if (rosterEntries.length === 0) {
        notify('warning', 'Nenhum colaborador encontrado no arquivo.');
        return;
      }

      const syncRes = await apiFetch<{
        ok: boolean;
        created: number;
        updated: number;
        workerIdByNormName: Record<string, number>;
      }>('/api/attendance/sync-roster', {
        method: 'POST',
        body: JSON.stringify({ worksiteId: effectiveSiteId, entries: rosterEntries }),
      });

      const batchEntries: PendingCellMutation[] = [];
      for (const mark of parsedDayMarks) {
        const workerId = syncRes.workerIdByNormName[mark.normName];
        const dayInfo = monthDays.find((d) => d.day === mark.dayNum);
        if (!workerId || !dayInfo) continue;
        batchEntries.push({
          workerId,
          date: dayInfo.dateStr,
          status: mark.status,
          overtimeHours: mark.overtimeHours,
        });
      }

      for (let i = 0; i < batchEntries.length; i += 4000) {
        await apiFetch('/api/attendance/batch', {
          method: 'POST',
          body: JSON.stringify({
            worksiteId: effectiveSiteId,
            entries: batchEntries.slice(i, i + 4000),
          }),
        });
      }

      await refresh();
      setOptimisticCells({});
      notify(
        'success',
        `Importação concluída: ${rosterEntries.length} colaborador(es) e ${batchEntries.length} marcação(ões) em ${monthLabel}.`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao importar arquivo.');
    } finally {
      setImportingExcel(false);
    }
  };

  const handleCopyWhatsAppSummary = async () => {
    const worksiteName = activeSite ? `${activeSite.code} - ${activeSite.name}` : 'ATMOSPHERE';
    const companyLines = companyBreakdown
      .map(
        (g) =>
          `• ${g.company}: ${g.workers} func. | ${g.workedDays} diárias | ${g.overtime}h extras | ${g.absences} faltas | ${g.medical} atestados`
      )
      .join('\n');
    const text = [
      `*FECHAMENTO DE PONTO — ${monthLabel.toUpperCase()}*`,
      `Obra: ${worksiteName}`,
      `Efetivo: ${siteWorkers.length} colaboradores`,
      `Dias Trabalhados: ${monthSummary.totalWorkedDays}`,
      `Horas Extras: ${monthSummary.totalOvertime}h`,
      `Faltas: ${monthSummary.totalAbsences}`,
      `Atestados: ${monthSummary.totalMedical}`,
      '',
      '*Resumo por Empresa:*',
      companyLines,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(text);
      notify('success', 'Resumo mensal copiado para colar no WhatsApp ou e-mail.');
    } catch {
      notify('error', 'Não foi possível copiar automaticamente.');
    }
  };

  // Export official color-coded Excel spreadsheet (.xlsx) — spreadsheets live strictly here!
  const handleExportMonthlyExcel = () => {
    const worksiteName = activeSite?.name || 'ATMOSPHERE';
    const headerCells: StyledExcelCell[] = [
      { value: 'Nrº Ordem', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'N° Registro', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Nome do Funcionário', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'left' },
      { value: 'Empresa', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Obra', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Função', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'left' },
      ...monthDays.map((d): StyledExcelCell => {
        const isHoliday = holidayDates.has(d.dateStr);
        if (isHoliday) {
          return {
            value: `${d.day} (${d.weekdayShort.toUpperCase()})`,
            bgHex: CALENDAR_DAY_COLORS.feriado.hex,
            textHex: '#18181B',
            bold: true,
            align: 'center',
          };
        }
        if (d.isSunday) {
          return {
            value: `${d.day} (DOM)`,
            bgHex: CALENDAR_DAY_COLORS.domingo.hex,
            textHex: '#FFFFFF',
            bold: true,
            align: 'center',
          };
        }
        if (d.isSaturday) {
          return {
            value: `${d.day} (SÁB)`,
            bgHex: CALENDAR_DAY_COLORS.sabado.hex,
            textHex: '#18181B',
            bold: true,
            align: 'center',
          };
        }
        return {
          value: d.day,
          bgHex: '#1E3A5F',
          textHex: '#FFFFFF',
          bold: true,
          align: 'center',
        };
      }),
      { value: 'Dias Trab.', bgHex: '#0F172A', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'H. Extras', bgHex: '#0F172A', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Faltas', bgHex: '#0F172A', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Atestados', bgHex: '#0F172A', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Meio Per.', bgHex: '#0F172A', textHex: '#FFFFFF', bold: true, align: 'center' },
    ];

    const dataRows: StyledExcelCell[][] = siteWorkers.map((w, idx) => {
      const meta = parseWorkerRegistryMeta(w.document, w.fullName);
      const st = workerMonthlyStats.get(w.id);
      const dayCells: StyledExcelCell[] = monthDays.map((d) => {
        const val = getCellValue(w.id, d.dateStr);
        const isHoliday = holidayDates.has(d.dateStr);
        if (val) {
          const disp = getDisplayForRecord(val.status, val.overtimeHours);
          const bgHex =
            val.status === 'presente'
              ? d.isSaturday
                ? CALENDAR_DAY_COLORS.sabado.hex
                : d.isSunday
                  ? CALENDAR_DAY_COLORS.domingo.hex
                  : disp.swatchHex
              : disp.swatchHex;
          const textHex =
            val.status === 'presente'
              ? d.isSunday
                ? '#FFFFFF'
                : disp.textHex
              : disp.textHex;
          return {
            value:
              val.status === 'recesso'
                ? 'Recesso'
                : val.status === 'ferias_col'
                  ? 'Férias Col'
                  : disp.label,
            bgHex,
            textHex,
            bold: true,
            align: 'center',
          };
        }
        if (isHoliday) {
          return { value: '', bgHex: CALENDAR_DAY_COLORS.feriado.hex, textHex: '#18181B', align: 'center' };
        }
        if (d.isSunday) {
          return { value: '', bgHex: CALENDAR_DAY_COLORS.domingo.hex, textHex: '#FFFFFF', align: 'center' };
        }
        if (d.isSaturday) {
          return { value: '', bgHex: CALENDAR_DAY_COLORS.sabado.hex, textHex: '#18181B', align: 'center' };
        }
        return { value: '', align: 'center' };
      });

      return [
        { value: idx + 1, align: 'center' },
        { value: meta.registry, align: 'center' },
        { value: w.fullName, align: 'left', bold: true },
        { value: meta.company, align: 'center' },
        { value: worksiteName, align: 'center' },
        { value: w.role, align: 'left' },
        ...dayCells,
        { value: st?.workedDays ?? 0, align: 'center', bold: true, bgHex: '#F8FAFC' },
        { value: st?.overtimeHours ?? 0, align: 'center', bgHex: '#F8FAFC' },
        { value: st?.absences ?? 0, align: 'center', bgHex: '#F8FAFC' },
        { value: st?.medicalLeaves ?? 0, align: 'center', bgHex: '#F8FAFC' },
        { value: st?.halfDays ?? 0, align: 'center', bgHex: '#F8FAFC' },
      ];
    });

    exportStyledAttendanceWorkbook({
      worksiteName,
      worksiteCode: activeSite?.code || 'OBRA',
      monthKey: selectedMonth,
      monthLabel,
      headerCells,
      dataRows,
      colWidths: [9, 10, 36, 8, 15, 24, ...monthDays.map(() => 9), 10, 10, 8, 10, 10],
      summary: {
        workerCount: siteWorkers.length,
        totalWorkedDays: monthSummary.totalWorkedDays,
        totalOvertime: monthSummary.totalOvertime,
        totalAbsences: monthSummary.totalAbsences,
        totalMedical: monthSummary.totalMedical,
      },
    });
    notify('success', `Planilha mensal (${monthLabel}) exportada em Excel (.xlsx).`);
  };

  const atmosphereSyncedCount = useMemo(() => {
    const matchedOrders = new Set<number>();
    for (const w of siteWorkers) {
      const entry = findMatchingDec2026RosterEntry(w.fullName);
      if (entry) matchedOrders.add(entry.order);
    }
    return matchedOrders.size;
  }, [siteWorkers]);

  const activeDayStats = activeDayInfo
    ? dayCoverageMap.get(activeDayInfo.dateStr) ?? {
        eligible: siteWorkers.length,
        logged: 0,
        present: 0,
        absences: 0,
        vacations: 0,
        recesso: 0,
        lockedCount: 0,
        locked: false,
      }
    : {
        eligible: siteWorkers.length,
        logged: 0,
        present: 0,
        absences: 0,
        vacations: 0,
        recesso: 0,
        lockedCount: 0,
        locked: false,
      };

  const hasOpenDepartureSchedule = dayTravelInfo.departingTrips.some((t) =>
    isTravelDepartureScheduleOpen(t)
  );

  // Build 7-column calendar cells for the individual worker modal
  const calendarLeadingBlanks = monthDays.length > 0 ? monthDays[0].weekday : 0;

  return (
    <div className="space-y-6">
      {/* Clean Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 no-print">
        <div>
          <p className="text-xs text-zinc-500">
            {activeSite ? `${activeSite.code} · ${activeSite.name}` : 'Selecione uma obra'} · Seg–Qui até 17h · Sexta até 16h · Sábado expediente · Domingo folga
          </p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-zinc-900">
            Controle de Ponto
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Month Navigator */}
          <div className="inline-flex items-center rounded-lg border border-zinc-200 bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Mês anterior"
              className="min-h-[40px] px-2.5 text-zinc-600 hover:bg-zinc-50 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-3 text-xs font-semibold text-zinc-900 whitespace-nowrap min-w-[118px] text-center">
              {monthLabel}
            </span>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Próximo mês"
              className="min-h-[40px] px-2.5 text-zinc-600 hover:bg-zinc-50 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setBatchModalOpen(true)}
            disabled={siteWorkers.length === 0}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-500" />
            <span>Ações do Mês</span>
          </button>

          {/* Export / Import Dropdown — spreadsheets live strictly here */}
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              onClick={() => setExportMenuOpen((v) => !v)}
              className="min-h-[40px] inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Exportar</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-80" />
            </button>

            {exportMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-64 rounded-xl border border-zinc-200 bg-white shadow-lg py-1.5 z-40">
                <button
                  type="button"
                  disabled={siteWorkers.length === 0}
                  onClick={() => {
                    setExportMenuOpen(false);
                    handleExportMonthlyExcel();
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
                  <div>
                    <div className="font-semibold text-zinc-900">Exportar Planilha Excel (.xlsx)</div>
                    <div className="text-[11px] text-zinc-500">Com cores de sábado, domingo e legenda</div>
                  </div>
                </button>
                <button
                  type="button"
                  disabled={siteWorkers.length === 0}
                  onClick={() => {
                    setExportMenuOpen(false);
                    setTimeout(() => window.print(), 100);
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                >
                  <Printer className="w-4 h-4 text-zinc-600 shrink-0" />
                  <div>
                    <div className="font-semibold text-zinc-900">Imprimir / Salvar PDF</div>
                    <div className="text-[11px] text-zinc-500">Relatório mensal A4 vertical</div>
                  </div>
                </button>
                <button
                  type="button"
                  disabled={siteWorkers.length === 0}
                  onClick={() => {
                    setExportMenuOpen(false);
                    void handleCopyWhatsAppSummary();
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                >
                  <Copy className="w-4 h-4 text-zinc-600 shrink-0" />
                  <div>
                    <div className="font-semibold text-zinc-900">Copiar Resumo (WhatsApp)</div>
                    <div className="text-[11px] text-zinc-500">Totais por empresa prontos para envio</div>
                  </div>
                </button>
                <div className="my-1 border-t border-zinc-100" />
                <button
                  type="button"
                  disabled={importingExcel || !effectiveSiteId}
                  onClick={() => {
                    setExportMenuOpen(false);
                    excelInputRef.current?.click();
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-amber-700 shrink-0" />
                  <div>
                    <div className="font-semibold text-zinc-900">
                      {importingExcel ? 'Importando...' : 'Importar Planilha (.xlsx / .csv)'}
                    </div>
                    <div className="text-[11px] text-zinc-500">Atualiza equipe e marcações do mês</div>
                  </div>
                </button>
              </div>
            )}
          </div>
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx,.csv"
            onChange={handleImportExcelFile}
            className="hidden"
          />
        </div>
      </div>

      {/* Mode Switcher & Live Sync Indicator */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-zinc-200/70 self-start">
          <button
            type="button"
            onClick={() => setViewMode('chamada')}
            className={`min-h-[34px] px-3.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'chamada'
                ? 'bg-white text-zinc-900 shadow-xs'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Chamada do Dia
          </button>
          <button
            type="button"
            onClick={() => setViewMode('resumo')}
            className={`min-h-[34px] px-3.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'resumo'
                ? 'bg-white text-zinc-900 shadow-xs'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Resumo do Mês
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs">
          {pendingCount > 0 ? (
            <button
              type="button"
              disabled={savingBatch}
              onClick={() => void flushPendingMutations()}
              className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5 text-amber-400" />
              <span>{savingBatch ? 'Salvando...' : `Salvar ${pendingCount} alteração(ões)`}</span>
            </button>
          ) : savingBatch ? (
            <span className="text-zinc-500">Salvando alterações...</span>
          ) : (
            <span className="text-zinc-500 font-mono tabular-nums">
              {siteWorkers.length} colaboradores · {monthSummary.totalWorkedDays} diárias · {monthSummary.totalOvertime}h extras
            </span>
          )}
        </div>
      </div>

      {/* One-Click Atmosphere Roster Loader (shown only if incomplete) */}
      {effectiveSiteId && atmosphereSyncedCount < ATMOSPHERE_ROSTER.length && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 no-print">
          <div className="flex items-start gap-3">
            <Users className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-zinc-800">
              <div className="font-semibold text-zinc-900">
                Efetivo Atmosphere ({ATMOSPHERE_ROSTER.length} colaboradores) disponível para carregar
              </div>
              <p className="text-zinc-600 mt-0.5">
                {atmosphereSyncedCount} de {ATMOSPHERE_ROSTER.length} já cadastrados nesta obra. Importe todos sem duplicar quem já existe.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={syncingRoster}
              onClick={() => void handleSyncAtmosphereRoster(false)}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <span>{syncingRoster ? 'Carregando...' : `Carregar ${ATMOSPHERE_ROSTER.length}`}</span>
            </button>
            <button
              type="button"
              disabled={syncingRoster}
              onClick={() => void handleSyncAtmosphereRoster(true)}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>{syncingRoster ? 'Aplicando...' : `Carregar ${ATMOSPHERE_ROSTER.length} + Férias (21–31)`}</span>
            </button>
          </div>
        </div>
      )}

      {/* ============================================================
          VIEW 1: DAILY ROLL-CALL & VISUAL MONTH CALENDAR RIBBON
          ============================================================ */}
      {viewMode === 'chamada' && (
        <div className="space-y-5 no-print">
          {/* Visual Month Day Strip (Replaces Excel 31-column grid) */}
          <section className="rounded-xl border border-zinc-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-semibold text-zinc-900">
                Calendário de {monthLabel}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
                <span className="text-amber-700 font-medium">Sexta: até 16h</span>
                <span aria-hidden="true">·</span>
                <span>Sábado: expediente normal</span>
                <span aria-hidden="true">·</span>
                <span className="text-rose-600">Domingo: folga</span>
                <span aria-hidden="true">·</span>
                <span className="text-amber-700">Feriado</span>
              </div>
            </div>

            <div className="flex items-stretch gap-1.5 overflow-x-auto pb-1">
              {monthDays.map((d) => {
                const isSelected = d.day === selectedDayNum;
                const isHoliday = holidayDates.has(d.dateStr);
                const cov = dayCoverageMap.get(d.dateStr);
                const travelMeta = monthTravelMetaByDate.get(d.dateStr);
                const travelCount = travelMeta?.absentCount ?? 0;
                const departingCount = travelMeta?.departingCount ?? 0;
                const isRecessoDay = Boolean(cov && cov.recesso > 0 && cov.recesso >= cov.present);
                const eligibleCount = cov?.eligible ?? siteWorkers.length;
                const pct =
                  eligibleCount > 0 && cov
                    ? Math.min(100, Math.round((cov.logged / eligibleCount) * 100))
                    : 0;

                const dayTooltipParts: string[] = [];
                if (departingCount > 0) {
                  dayTooltipParts.push(
                    travelMeta?.hasOpenDepartureSchedule
                      ? `${departingCount} embarque de viagem (horário em aberto)`
                      : `${departingCount} embarque após 16h (jornada reduzida · presentes)`
                  );
                }
                if (cov && cov.recesso > 0) {
                  dayTooltipParts.push(`${cov.recesso} em recesso`);
                } else if (travelCount > 0) {
                  dayTooltipParts.push(`${travelCount} ausente(s) em viagem`);
                }

                return (
                  <button
                    key={d.day}
                    type="button"
                    title={
                      dayTooltipParts.length > 0
                        ? `${String(d.day).padStart(2, '0')} · ${dayTooltipParts.join(' · ')}`
                        : undefined
                    }
                    onClick={() => handleSelectDay(d.day)}
                    className={`min-w-[46px] flex-1 rounded-lg border px-1.5 py-2 flex flex-col items-center justify-between gap-1 transition-all cursor-pointer shrink-0 ${
                      isSelected
                        ? 'border-zinc-900 bg-zinc-900 text-white shadow-xs'
                        : isRecessoDay
                          ? 'border-sky-200 bg-sky-50/75 text-sky-950 hover:border-sky-400'
                          : isHoliday
                            ? 'border-amber-200 bg-amber-50/70 text-amber-950 hover:border-amber-400'
                            : d.isSunday
                              ? 'border-rose-100 bg-rose-50/50 text-rose-700 hover:border-rose-300'
                              : d.isSaturday
                                ? 'border-emerald-200 bg-emerald-50/60 text-emerald-950 hover:border-emerald-400'
                                : 'border-zinc-200 bg-white text-zinc-800 hover:border-zinc-400'
                    }`}
                  >
                    <span
                      className={`text-[10px] font-medium leading-none ${
                        isSelected
                          ? 'text-zinc-300'
                          : d.isSunday
                            ? 'text-rose-600'
                            : d.isSaturday
                              ? 'text-emerald-700'
                              : 'text-zinc-500'
                      }`}
                    >
                      {d.weekdayShort}
                    </span>
                    <span className="text-sm font-bold font-mono tabular-nums leading-none">
                      {String(d.day).padStart(2, '0')}
                    </span>
                    {/* Subtle completion progress hairline (sky tint when absent travel, amber tint on departure day) */}
                    <div
                      className={`w-6 h-1 rounded-full overflow-hidden ${
                        isSelected
                          ? 'bg-zinc-700'
                          : travelCount > 0 && pct === 0
                            ? 'bg-sky-300'
                            : departingCount > 0 && pct === 0
                              ? 'bg-amber-300'
                              : 'bg-zinc-200/80'
                      }`}
                    >
                      <div
                        className={`h-full rounded-full ${
                          isSelected
                            ? 'bg-amber-400'
                            : pct >= 90
                              ? 'bg-emerald-500'
                              : pct > 0
                                ? 'bg-amber-500'
                                : 'bg-transparent'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Active Day Control Header */}
          {activeDayInfo && (
            <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
              <div className="px-5 py-4 border-b border-zinc-100 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-bold text-zinc-900">
                      {activeDayInfo.weekdayFull}, {String(activeDayInfo.day).padStart(2, '0')} de{' '}
                      {MONTH_NAMES_PT[monthIndex0]}
                    </h2>
                    {activeDayInfo.isFriday && (
                      <span className="text-xs font-medium text-amber-700">
                        · Sexta-feira · Expediente até 16h
                      </span>
                    )}
                    {activeDayInfo.isSaturday && (
                      <span className="text-xs font-medium text-emerald-700">
                        · Sábado com expediente
                      </span>
                    )}
                    {activeDayInfo.isSunday && (
                      <span className="text-xs font-medium text-rose-600">
                        · Domingo (folga)
                      </span>
                    )}
                    {holidayDates.has(activeDayInfo.dateStr) && (
                      <span className="text-xs font-medium text-amber-700">· Feriado</span>
                    )}
                    {activeDayStats.locked && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
                        · <Lock className="w-3 h-3" /> Dia fechado
                      </span>
                    )}
                    {!activeDayStats.locked && activeDayStats.lockedCount > 0 && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
                        · <Lock className="w-3 h-3" /> {activeDayStats.lockedCount} fechado(s)
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-500 font-mono tabular-nums">
                    Lançados: <strong className="text-zinc-900">{activeDayStats.logged}/{activeDayStats.eligible}</strong> ·{' '}
                    Presentes: <strong className="text-emerald-700">{activeDayStats.present}</strong> ·{' '}
                    Faltas/Atest.: <strong className="text-purple-700">{activeDayStats.absences}</strong>
                    {activeDayStats.recesso > 0 && (
                      <>
                        {' '}· Recesso: <strong className="text-sky-700">{activeDayStats.recesso}</strong>
                      </>
                    )}
                    {activeDayStats.vacations > 0 && (
                      <>
                        {' '}· Férias: <strong className="text-sky-700">{activeDayStats.vacations}</strong>
                      </>
                    )}
                    {siteWorkers.length > activeDayStats.eligible && (
                      <>
                        {' '}· Pré-admissão oculto(s):{' '}
                        <strong className="text-zinc-700">
                          {siteWorkers.length - activeDayStats.eligible}
                        </strong>
                      </>
                    )}
                    {selectedTowerLabel && (
                      <>
                        {' '}· Torre: <strong className="text-amber-700">{selectedTowerLabel} ({filteredWorkers.length})</strong>
                      </>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={savingBatch || filteredWorkers.length === 0 || activeDayStats.locked}
                    onClick={() => void applyDayColumnAction(activeDayInfo.day, 'presente')}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    <CheckCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span>
                      {selectedTowerLabel ? `${selectedTowerLabel} Presente` : 'Todos Presentes'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={savingBatch || siteWorkers.length === 0 || activeDayStats.locked}
                    onClick={openOvertimeModal}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/80 px-3.5 text-xs font-semibold text-teal-900 hover:bg-teal-100/80 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5 text-teal-700" />
                    <span>Hora Extra em Lote</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingBatch || filteredWorkers.length === 0 || activeDayStats.locked}
                    onClick={() => void applyDayColumnAction(activeDayInfo.day, 'recesso')}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50/80 px-3 text-xs font-semibold text-sky-900 hover:bg-sky-100/80 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    <Bus className="w-3.5 h-3.5 text-sky-700" />
                    <span>Recesso</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingBatch || filteredWorkers.length === 0 || activeDayStats.locked}
                    onClick={() => void applyDayColumnAction(activeDayInfo.day, 'feriado')}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    <Calendar className="w-3.5 h-3.5 text-amber-600" />
                    <span>Feriado</span>
                  </button>
                  {activeDayStats.lockedCount > 0 && (
                    <button
                      type="button"
                      disabled={reopeningDay || closingDay}
                      onClick={() => void reopenDayByDate(activeDayInfo.dateStr, activeDayInfo.day)}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                    >
                      <LockOpen className="w-3.5 h-3.5 text-amber-700" />
                      <span>
                        {reopeningDay
                          ? 'Reabrindo...'
                          : activeDayStats.locked
                            ? 'Reabrir p/ Editar'
                            : 'Reabrir Fechados'}
                      </span>
                    </button>
                  )}
                  {!activeDayStats.locked && (
                    <button
                      type="button"
                      disabled={closingDay || reopeningDay || activeDayStats.logged === 0}
                      onClick={() => void finalizeActiveDay()}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5 text-zinc-500" />
                      <span>{closingDay ? 'Fechando...' : 'Fechar Dia'}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Closed / Partially Locked Day Notice Banner */}
              {(activeDayStats.locked || activeDayStats.lockedCount > 0) && (
                <div className="px-5 py-3 bg-amber-50/80 border-b border-amber-200/80 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-xs text-amber-950 min-w-0">
                    <Lock className="w-4 h-4 text-amber-700 shrink-0" />
                    <div className="min-w-0">
                      <span className="font-semibold">
                        {activeDayStats.locked
                          ? 'Este dia está fechado para evitar alterações acidentais.'
                          : `${activeDayStats.lockedCount} registro(s) deste dia estão fechados.`}
                      </span>{' '}
                      <span className="text-amber-900">
                        Precisa lançar uma hora extra, falta ou ajuste posterior? Reabra o dia, faça a edição e feche novamente.
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={reopeningDay || closingDay}
                    onClick={() => void reopenDayByDate(activeDayInfo.dateStr, activeDayInfo.day)}
                    className="min-h-[32px] inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-40 whitespace-nowrap cursor-pointer shrink-0"
                  >
                    <LockOpen className="w-3.5 h-3.5" />
                    <span>{reopeningDay ? 'Reabrindo...' : 'Reabrir para Editar'}</span>
                  </button>
                </div>
              )}

              {/* Travel Cross-Check Banner for Selected Day */}
              {dayTravelInfo.travelingByWorkerId.size > 0 && (
                <div className="px-5 py-3 bg-sky-50/80 border-b border-sky-200/80 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-xs text-sky-950 min-w-0">
                    <Bus className="w-4 h-4 text-sky-700 shrink-0" />
                    <div className="min-w-0">
                      <span className="font-semibold">
                        {dayTravelInfo.travelingByWorkerId.size} colaborador(es) em viagem neste dia
                      </span>
                      <span className="text-sky-800">
                        {' '}
                        ({dayTravelInfo.activeTrips.map((t) => t.towers || t.title).join(', ')}) ·{' '}
                        <strong className="font-mono tabular-nums">
                          {Math.max(0, activeDayStats.eligible - dayTravelInfo.travelingByWorkerId.size)}
                        </strong>{' '}
                        esperado(s) na obra · “Todos Presentes” pula quem está viajando
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setDayStatusFilter(dayStatusFilter === 'em_obra' ? 'todos' : 'em_obra')
                      }
                      className={`min-h-[30px] px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        dayStatusFilter === 'em_obra'
                          ? 'bg-sky-700 text-white'
                          : 'bg-white border border-sky-200 text-sky-900 hover:bg-sky-100/60'
                      }`}
                    >
                      Ver na obra ({Math.max(0, activeDayStats.eligible - dayTravelInfo.travelingByWorkerId.size)})
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDayStatusFilter(dayStatusFilter === 'viagem' ? 'todos' : 'viagem')
                      }
                      className={`min-h-[30px] px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        dayStatusFilter === 'viagem'
                          ? 'bg-sky-700 text-white'
                          : 'bg-white border border-sky-200 text-sky-900 hover:bg-sky-100/60'
                      }`}
                    >
                      Ver viajando ({dayTravelInfo.travelingByWorkerId.size})
                    </button>
                  </div>
                </div>
              )}

              {dayTravelInfo.departingByWorkerId.size > 0 && (
                <div className="px-5 py-3 bg-amber-50/75 border-b border-amber-200/80 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-xs text-amber-950 min-w-0">
                    <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                    <div className="min-w-0">
                      <span className="font-semibold">
                        Dia de viagem ({dayTravelInfo.departingByWorkerId.size} colaborador(es) —{' '}
                        {dayTravelInfo.departingTrips.map((t) => t.towers || t.title).join(', ')}):
                      </span>{' '}
                      {hasOpenDepartureSchedule ? (
                        <span className="text-amber-900">
                          <strong>horário de expediente em aberto</strong> para definição da obra. O ponto deste dia permanece aberto para lançamento conforme o horário cumprido (recesso no ponto a partir do dia seguinte até o retorno).
                        </span>
                      ) : (
                        <span className="text-amber-900">
                          trabalham em <strong>jornada reduzida até às 16h</strong> para embarque e{' '}
                          <strong>constam presentes no ponto</strong> (ausência somente a partir de amanhã).
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setDayStatusFilter(dayStatusFilter === 'embarque' ? 'todos' : 'embarque')
                      }
                      className={`min-h-[30px] px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        dayStatusFilter === 'embarque'
                          ? 'bg-amber-700 text-white'
                          : 'bg-white border border-amber-200 text-amber-950 hover:bg-amber-100/70'
                      }`}
                    >
                      {hasOpenDepartureSchedule
                        ? `Ver embarque (${dayTravelInfo.departingByWorkerId.size})`
                        : `Ver saída 16h (${dayTravelInfo.departingByWorkerId.size})`}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDayStatusFilter(
                          dayStatusFilter === 'jornada_normal' ? 'todos' : 'jornada_normal'
                        )
                      }
                      className={`min-h-[30px] px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        dayStatusFilter === 'jornada_normal'
                          ? 'bg-amber-700 text-white'
                          : 'bg-white border border-amber-200 text-amber-950 hover:bg-amber-100/70'
                      }`}
                    >
                      Jornada normal ({Math.max(0, activeDayStats.eligible - dayTravelInfo.departingByWorkerId.size)})
                    </button>
                  </div>
                </div>
              )}

              {/* Search, Quick Presence/HE Tabs & Complete Status/Observation Filters */}
              <div className="px-5 py-3 bg-zinc-50/70 border-b border-zinc-100 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar colaborador por nome, registro ou função..."
                      className="w-full min-h-[36px] rounded-lg border border-zinc-200 bg-white pl-8 pr-3 text-xs text-zinc-900 focus:border-amber-600 focus:outline-none"
                    />
                  </div>

                  {/* Quick Day Presence / Overtime Tabs */}
                  <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-zinc-200/70">
                    {(
                      [
                        { id: 'todos' as const, label: 'Todos', count: dayStatusCounts.todos },
                        { id: 'presentes' as const, label: 'Presentes', count: dayStatusCounts.presentes },
                        {
                          id: 'presentes_sem_he' as const,
                          label: 'Presentes sem HE',
                          count: dayStatusCounts.presentes_sem_he,
                          accent: true,
                        },
                        {
                          id: 'presentes_com_he' as const,
                          label: 'Com HE',
                          count: dayStatusCounts.presentes_com_he,
                        },
                        {
                          id: 'pendentes' as const,
                          label: 'Sem marcação',
                          count: dayStatusCounts.pendentes,
                        },
                      ]
                    ).map((tab) => {
                      const active = dayStatusFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setDayStatusFilter(tab.id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5 ${
                            active
                              ? tab.accent
                                ? 'bg-teal-700 text-white shadow-2xs'
                                : 'bg-white text-zinc-900 shadow-2xs'
                              : tab.accent && tab.count > 0
                                ? 'text-teal-800 hover:bg-white/70'
                                : 'text-zinc-600 hover:text-zinc-900'
                          }`}
                        >
                          <span>{tab.label}</span>
                          <span
                            className={`font-mono text-[11px] tabular-nums ${
                              active
                                ? tab.accent
                                  ? 'text-teal-100'
                                  : 'text-zinc-500'
                                : 'text-zinc-500'
                            }`}
                          >
                            {tab.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Second Filter Row: Full Status / Observation Dropdown + Tower + Company + Role */}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={dayStatusFilter}
                    onChange={(e) => setDayStatusFilter(e.target.value as DayStatusFilter)}
                    aria-label="Filtrar por status ou observação do dia"
                    className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-medium ${
                      dayStatusFilter !== 'todos'
                        ? 'border-teal-600 bg-teal-50/70 text-teal-950 font-semibold'
                        : 'border-zinc-200 bg-white text-zinc-700'
                    }`}
                  >
                    <option value="todos">Status do dia: Todos ({dayStatusCounts.todos})</option>
                    <optgroup label="Presença e Hora Extra">
                      <option value="presentes">
                        Presentes — todos ({dayStatusCounts.presentes})
                      </option>
                      <option value="presentes_sem_he">
                        Presentes sem hora extra ({dayStatusCounts.presentes_sem_he})
                      </option>
                      <option value="presentes_com_he">
                        Presentes com hora extra ({dayStatusCounts.presentes_com_he})
                      </option>
                      <option value="pendentes">
                        Sem marcação ({dayStatusCounts.pendentes})
                      </option>
                    </optgroup>
                    <optgroup label="Ocorrências e Observações">
                      <option value="ocorrencias">
                        Todas as ocorrências ({dayStatusCounts.ocorrencias})
                      </option>
                      {OCCURRENCE_FILTER_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label} ({dayStatusCounts[opt.id]})
                        </option>
                      ))}
                    </optgroup>
                    {(dayTravelInfo.travelingByWorkerId.size > 0 ||
                      dayTravelInfo.departingByWorkerId.size > 0) && (
                      <optgroup label="Viagens do Dia">
                        {dayTravelInfo.departingByWorkerId.size > 0 && (
                          <>
                            <option value="embarque">
                              {hasOpenDepartureSchedule ? 'Embarque' : 'Saída 16h'} (
                              {dayStatusCounts.embarque})
                            </option>
                            <option value="jornada_normal">
                              Jornada normal ({dayStatusCounts.jornada_normal})
                            </option>
                          </>
                        )}
                        {dayTravelInfo.travelingByWorkerId.size > 0 && (
                          <>
                            <option value="em_obra">Na obra ({dayStatusCounts.em_obra})</option>
                            <option value="viagem">Em viagem ({dayStatusCounts.viagem})</option>
                          </>
                        )}
                      </optgroup>
                    )}
                  </select>

                  <select
                    value={towerFilter}
                    onChange={(e) => setTowerFilter(e.target.value as AttendanceTowerFilter)}
                    aria-label="Filtrar por torre"
                    className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-medium ${
                      towerFilter !== 'Todas'
                        ? 'border-amber-500 bg-amber-50/70 text-amber-950 font-semibold'
                        : 'border-zinc-200 bg-white text-zinc-700'
                    }`}
                  >
                    <option value="Todas">Torres: Todas ({siteWorkers.length})</option>
                    {selectableTowerOptions
                      .filter((opt) => opt.key !== 'sem_torre' || unassignedTowerCount > 0)
                      .map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          {opt.label} ({towerCounts.get(opt.key) ?? 0})
                        </option>
                      ))}
                  </select>

                  <select
                    value={companyFilter}
                    onChange={(e) => setCompanyFilter(e.target.value as 'todas' | 'AVA' | 'VA')}
                    aria-label="Filtrar por empresa"
                    className="min-h-[36px] rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700"
                  >
                    <option value="todas">Empresas: Todas</option>
                    <option value="AVA">AVA</option>
                    <option value="VA">VA</option>
                  </select>

                  <select
                    value={roleFilter}
                    onChange={(e) => setRoleFilter(e.target.value)}
                    aria-label="Filtrar por função"
                    className="min-h-[36px] rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700"
                  >
                    <option value="todas">Funções: Todas</option>
                    {roleOptions.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setTowerFilter('Todas');
                        setCompanyFilter('todas');
                        setRoleFilter('todas');
                        setDayStatusFilter('todos');
                        setSelectedWorkerIds(new Set());
                      }}
                      className="min-h-[36px] px-2.5 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 whitespace-nowrap cursor-pointer"
                    >
                      Limpar filtros
                    </button>
                  )}
                </div>
              </div>

              {/* Contextual Selection & Fast Overtime Action Strip */}
              {effectiveSiteId && filteredWorkers.length > 0 && !activeDayStats.locked && (
                <div
                  className={`px-5 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 transition-colors ${
                    selectedVisibleWorkers.length > 0 || dayStatusFilter === 'presentes_sem_he'
                      ? 'bg-teal-50/75 border-teal-200/80'
                      : 'bg-white border-zinc-100'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none font-medium text-zinc-800">
                      <input
                        type="checkbox"
                        checked={
                          selectableVisibleWorkers.length > 0 &&
                          selectedVisibleWorkers.length === selectableVisibleWorkers.length
                        }
                        onChange={toggleSelectAllVisible}
                        disabled={selectableVisibleWorkers.length === 0}
                        className="w-4 h-4 rounded border-zinc-300 text-teal-700 focus:ring-teal-600 cursor-pointer"
                      />
                      <span>
                        {selectedVisibleWorkers.length > 0
                          ? `${selectedVisibleWorkers.length} de ${selectableVisibleWorkers.length} selecionado(s)`
                          : `Selecionar exibidos (${selectableVisibleWorkers.length})`}
                      </span>
                    </label>
                    {selectedVisibleWorkers.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedWorkerIds(new Set())}
                        className="text-xs font-medium text-zinc-500 hover:text-zinc-900 underline underline-offset-2 cursor-pointer"
                      >
                        Limpar seleção
                      </button>
                    )}
                    {selectedVisibleWorkers.length === 0 &&
                      dayStatusFilter !== 'presentes_sem_he' &&
                      dayStatusCounts.presentes_sem_he > 0 && (
                        <button
                          type="button"
                          onClick={() => setDayStatusFilter('presentes_sem_he')}
                          className="text-xs font-semibold text-teal-800 hover:text-teal-950 underline underline-offset-2 cursor-pointer"
                        >
                          Ver presentes sem hora extra ({dayStatusCounts.presentes_sem_he})
                        </button>
                      )}
                  </div>

                  {(selectedVisibleWorkers.length > 0 || dayStatusFilter === 'presentes_sem_he') && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-teal-950 mr-1">
                        {selectedVisibleWorkers.length > 0
                          ? `Lançar HE p/ ${selectedVisibleWorkers.length} selecionado(s):`
                          : `Lançar HE p/ todos os ${selectableVisibleWorkers.length} sem HE:`}
                      </span>
                      {([1, 2, 3] as const).map((hrs) => (
                        <button
                          key={hrs}
                          type="button"
                          disabled={savingBatch}
                          onClick={() => void applyQuickOvertimeToTargets(hrs)}
                          className="min-h-[32px] px-2.5 rounded-lg bg-teal-700 text-white text-xs font-mono font-semibold hover:bg-teal-800 disabled:opacity-40 cursor-pointer"
                        >
                          +{hrs}h
                        </button>
                      ))}
                      <div className="inline-flex items-center rounded-lg border border-teal-300 bg-white overflow-hidden">
                        <input
                          type="number"
                          min={0.5}
                          max={12}
                          step={0.5}
                          aria-label="Horas extras personalizadas"
                          value={quickOtInput}
                          onChange={(e) => setQuickOtInput(e.target.value)}
                          className="w-14 min-h-[30px] px-2 text-xs font-mono font-bold text-zinc-900 text-center focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={savingBatch}
                          onClick={() =>
                            void applyQuickOvertimeToTargets(
                              Number(String(quickOtInput).replace(',', '.'))
                            )
                          }
                          className="min-h-[30px] px-2.5 bg-zinc-900 text-white text-xs font-semibold hover:bg-zinc-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                        >
                          Aplicar HE
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={savingBatch}
                        onClick={openOvertimeModal}
                        className="min-h-[32px] px-2.5 rounded-lg border border-teal-300 bg-white text-xs font-medium text-teal-900 hover:bg-teal-100/70 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                      >
                        Mais opções
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Clean Scannable Employee List (Zero Spreadsheet Grid!) */}
              {!effectiveSiteId ? (
                <div className="p-10 text-center text-sm text-zinc-500">
                  Selecione uma obra ativa para registrar o ponto.
                </div>
              ) : filteredWorkers.length === 0 ? (
                <div className="p-10 text-center space-y-3">
                  <p className="text-sm text-zinc-500">
                    {siteWorkers.length === 0
                      ? 'Nenhum colaborador cadastrado nesta obra ainda.'
                      : 'Nenhum colaborador encontrado com este filtro.'}
                  </p>
                  {siteWorkers.length === 0 && (
                    <button
                      type="button"
                      disabled={syncingRoster}
                      onClick={() => void handleSyncAtmosphereRoster(true)}
                      className="min-h-[40px] inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>Carregar {ATMOSPHERE_ROSTER.length} Colaboradores</span>
                    </button>
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-zinc-100">
                  {filteredWorkers.map((worker) => {
                    const meta = parseWorkerRegistryMeta(worker.document, worker.fullName);
                    const val = getCellValue(worker.id, activeDayInfo.dateStr);
                    const activeQuickId = matchQuickId(val);
                    const readable = getStatusReadableText(val);
                    const locked = Boolean(val?.isFinalized);
                    const isChecked = !locked && selectedWorkerIds.has(worker.id);
                    const monthSt = workerMonthlyStats.get(worker.id);
                    const isExtraStatus = EXTRA_STATUS_OPTIONS.some((o) => o.id === activeQuickId);
                    const travelTrip = dayTravelInfo.travelingByWorkerId.get(worker.id);
                    const departingTrip = dayTravelInfo.departingByWorkerId.get(worker.id);
                    const workerTeam = worker.teamId ? teamMap.get(worker.teamId) : undefined;
                    const hasCustomOt =
                      val?.status === 'presente' &&
                      (val.overtimeHours || 0) > 0 &&
                      activeQuickId === '1+custom';

                    return (
                      <li
                        key={worker.id}
                        className={`px-5 py-3.5 flex flex-col xl:flex-row xl:items-center justify-between gap-3 transition-colors ${
                          isChecked
                            ? 'bg-teal-50/55 hover:bg-teal-50/80'
                            : travelTrip
                              ? 'bg-sky-50/40 hover:bg-sky-50/70'
                              : departingTrip
                                ? 'bg-amber-50/35 hover:bg-amber-50/65'
                                : 'hover:bg-zinc-50/70'
                        }`}
                      >
                        {/* Left: Selection Checkbox + Worker Identity & Clean Unboxed Metadata */}
                        <div className="min-w-0 flex items-center justify-between xl:justify-start gap-3">
                          <div className="min-w-0 flex items-start gap-3">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              disabled={locked}
                              aria-label={`Selecionar ${worker.fullName}`}
                              onChange={() => toggleWorkerSelection(worker.id)}
                              className="mt-1 w-4 h-4 rounded border-zinc-300 text-teal-700 focus:ring-teal-600 cursor-pointer disabled:opacity-30 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setInspectWorker(worker)}
                                  className="text-sm font-semibold text-zinc-900 hover:text-amber-700 transition-colors text-left truncate cursor-pointer"
                                >
                                  {worker.fullName}
                                </button>
                                {locked && <Lock className="w-3.5 h-3.5 text-zinc-400 shrink-0" />}
                              </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500">
                              <span>{worker.role}</span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  workerTeam
                                    ? 'font-medium text-zinc-700'
                                    : 'text-amber-700 font-medium'
                                }
                              >
                                {getWorkerTowerLabel(worker)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-[11px]">{meta.company}</span>
                              {meta.registry && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono text-[11px]">Reg. {meta.registry}</span>
                                </>
                              )}
                              {travelTrip && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="inline-flex items-center gap-1 font-semibold text-sky-700">
                                    <Bus className="w-3 h-3 shrink-0" />
                                    Em viagem ({travelTrip.trip.towers || travelTrip.trip.title})
                                  </span>
                                </>
                              )}
                              {departingTrip && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                                    <Clock className="w-3 h-3 shrink-0" />
                                    {isTravelDepartureScheduleOpen(departingTrip.trip)
                                      ? `Dia de viagem · Horário em aberto (${departingTrip.trip.towers || departingTrip.trip.title})`
                                      : `Jornada até 16h · Embarque (${departingTrip.trip.towers || departingTrip.trip.title})`}
                                  </span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className={`font-medium ${readable.toneCls}`}>{readable.text}</span>
                              <span aria-hidden="true" className="hidden sm:inline">·</span>
                              <span className="hidden sm:inline font-mono tabular-nums text-[11px] text-zinc-500">
                                {monthSt?.workedDays ?? 0}d no mês
                              </span>
                            </div>
                          </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => setInspectWorker(worker)}
                            title="Abrir calendário mensal do colaborador"
                            className="xl:hidden min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-zinc-200 text-zinc-500 hover:text-zinc-900 shrink-0 cursor-pointer"
                          >
                            <CalendarDays className="w-4 h-4" />
                          </button>
                        </div>

                        {/* Right: 1-Tap Quick Status Controls */}
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {QUICK_STATUS_BUTTONS.map((btn) => {
                            const isActive = activeQuickId === btn.id;
                            return (
                              <button
                                key={btn.id}
                                type="button"
                                disabled={locked}
                                onClick={() =>
                                  setWorkerDayStatus(
                                    worker.id,
                                    activeDayInfo.dateStr,
                                    btn.status,
                                    btn.overtimeHours
                                  )
                                }
                                className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                                  isActive
                                    ? btn.activeCls
                                    : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400 hover:bg-zinc-50'
                                }`}
                              >
                                {btn.label}
                              </button>
                            );
                          })}

                          {hasCustomOt && val && (
                            <span className="min-h-[34px] inline-flex items-center px-2.5 rounded-lg border border-teal-600 bg-teal-600 text-white text-xs font-mono font-semibold whitespace-nowrap">
                              +{formatOvertimeShort(val.overtimeHours)}h
                            </span>
                          )}

                          <select
                            disabled={locked}
                            aria-label={`Outros status para ${worker.fullName}`}
                            value={isExtraStatus ? activeQuickId : ''}
                            onChange={(e) => {
                              const picked = e.target.value;
                              if (picked === 'CLEAR') {
                                setWorkerDayStatus(worker.id, activeDayInfo.dateStr, null, 0);
                                return;
                              }
                              const opt = EXTRA_STATUS_OPTIONS.find((o) => o.id === picked);
                              if (opt) {
                                setWorkerDayStatus(
                                  worker.id,
                                  activeDayInfo.dateStr,
                                  opt.status,
                                  opt.overtimeHours
                                );
                              }
                            }}
                            className={`min-h-[34px] rounded-lg border px-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                              isExtraStatus
                                ? 'border-sky-600 bg-sky-50 text-sky-900'
                                : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-400'
                            }`}
                          >
                            <option value="">Outros…</option>
                            {EXTRA_STATUS_OPTIONS.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.label}
                              </option>
                            ))}
                            {val && <option value="CLEAR">Limpar marcação</option>}
                          </select>

                          <button
                            type="button"
                            onClick={() => setInspectWorker(worker)}
                            title="Ver mês completo do colaborador"
                            className="hidden xl:inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border border-zinc-200 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
                          >
                            <CalendarDays className="w-4 h-4" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}
        </div>
      )}

      {/* ============================================================
          VIEW 2: EXECUTIVE MONTHLY SUMMARY (CARDS & BARS, NO EXCEL GRID)
          ============================================================ */}
      {viewMode === 'resumo' && (
        <div className="space-y-6 no-print">
          {/* Unified Flat Metric Strip */}
          <div className="rounded-xl border border-zinc-200 bg-white grid grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-zinc-200/80 overflow-hidden">
            <div className="px-5 py-4">
              <div className="text-xs text-zinc-500">Efetivo Ativo</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-zinc-900">
                {siteWorkers.length}
              </div>
              <div className="text-xs text-zinc-500">{monthSummary.workdaysInMonth} dias úteis no mês</div>
            </div>
            <div className="px-5 py-4">
              <div className="text-xs text-zinc-500">Diárias Trabalhadas</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                {monthSummary.totalWorkedDays}
              </div>
              <div className="text-xs text-zinc-500">Soma da equipe</div>
            </div>
            <div className="px-5 py-4">
              <div className="text-xs text-zinc-500">Horas Extras</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-teal-700">
                {monthSummary.totalOvertime}h
              </div>
              <div className="text-xs text-zinc-500">Acumulado no mês</div>
            </div>
            <div className="px-5 py-4">
              <div className="text-xs text-zinc-500">Faltas</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-purple-700">
                {monthSummary.totalAbsences}
              </div>
              <div className="text-xs text-zinc-500">Injustificadas</div>
            </div>
            <div className="px-5 py-4">
              <div className="text-xs text-zinc-500">Atestados</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-pink-700">
                {monthSummary.totalMedical}
              </div>
              <div className="text-xs text-zinc-500">
                {monthSummary.totalRecesso > 0
                  ? `${monthSummary.totalRecesso} diárias de recesso`
                  : monthSummary.totalVacations > 0
                    ? `${monthSummary.totalVacations} diárias de férias`
                    : 'Saúde / médico'}
              </div>
            </div>
          </div>

          {/* Company Breakdown (Clean Horizontal Summary) */}
          {companyBreakdown.length > 0 && (
            <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
              <div className="px-5 py-3.5 border-b border-zinc-100 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-900">Fechamento por Empresa</h2>
                <button
                  type="button"
                  onClick={() => void handleCopyWhatsAppSummary()}
                  className="text-xs font-medium text-amber-700 hover:text-amber-800 cursor-pointer"
                >
                  Copiar resumo
                </button>
              </div>
              <div className="divide-y divide-zinc-100">
                {companyBreakdown.map((g) => (
                  <div
                    key={g.company}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-sm font-semibold text-zinc-900">Empresa {g.company}</div>
                      <div className="text-xs text-zinc-500">{g.workers} colaborador(es) ativos</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-6 text-xs font-mono tabular-nums">
                      <div>
                        <span className="text-zinc-500">Diárias </span>
                        <strong className="text-zinc-900">{g.workedDays}</strong>
                      </div>
                      <div>
                        <span className="text-zinc-500">Extras </span>
                        <strong className="text-teal-700">{g.overtime}h</strong>
                      </div>
                      <div>
                        <span className="text-zinc-500">Faltas </span>
                        <strong className="text-purple-700">{g.absences}</strong>
                      </div>
                      <div>
                        <span className="text-zinc-500">Atestados </span>
                        <strong className="text-pink-700">{g.medical}</strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Worker Monthly Breakdown List */}
          <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-zinc-100 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-zinc-900">
                  Desempenho por Colaborador — {monthLabel}
                </h2>
                <p className="text-xs text-zinc-500">
                  Clique em qualquer colaborador para abrir o calendário individual do mês.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <select
                  value={towerFilter}
                  onChange={(e) => setTowerFilter(e.target.value as AttendanceTowerFilter)}
                  aria-label="Filtrar resumo por torre"
                  className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-medium ${
                    towerFilter !== 'Todas'
                      ? 'border-amber-500 bg-amber-50/70 text-amber-950 font-semibold'
                      : 'border-zinc-200 bg-zinc-50 text-zinc-700'
                  }`}
                >
                  <option value="Todas">Torres: Todas ({siteWorkers.length})</option>
                  {selectableTowerOptions.filter(
                    (opt) => opt.key !== 'sem_torre' || unassignedTowerCount > 0
                  ).map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label} ({towerCounts.get(opt.key) ?? 0})
                    </option>
                  ))}
                </select>
                <div className="relative flex-1 sm:w-56">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filtrar colaborador..."
                    className="w-full min-h-[36px] rounded-lg border border-zinc-200 bg-zinc-50 pl-8 pr-3 text-xs text-zinc-900 focus:bg-white focus:border-amber-600 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <ul className="divide-y divide-zinc-100">
              {filteredWorkers.map((w) => {
                const meta = parseWorkerRegistryMeta(w.document, w.fullName);
                const workerTeam = w.teamId ? teamMap.get(w.teamId) : undefined;
                const st = workerMonthlyStats.get(w.id) ?? {
                  workedDays: 0,
                  overtimeHours: 0,
                  absences: 0,
                  medicalLeaves: 0,
                  halfDays: 0,
                  vacations: 0,
                  recesso: 0,
                  eligibleWorkdays: monthSummary.workdaysInMonth,
                };
                const targetDays = Math.max(1, st.eligibleWorkdays || monthSummary.workdaysInMonth);
                const pct = Math.min(100, Math.round((st.workedDays / targetDays) * 100));

                return (
                  <li key={w.id}>
                    <button
                      type="button"
                      onClick={() => setInspectWorker(w)}
                      className="w-full px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-left hover:bg-zinc-50/70 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-zinc-900 truncate">
                          {w.fullName}
                        </div>
                        <div className="mt-0.5 text-xs text-zinc-500">
                          {w.role} ·{' '}
                          <span className={workerTeam ? 'text-zinc-700 font-medium' : 'text-amber-700'}>
                            {getWorkerTowerLabel(w)}
                          </span>{' '}
                          · {meta.company}
                          {meta.registry ? ` · Reg. ${meta.registry}` : ''}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-5 shrink-0">
                        <div className="w-28 hidden sm:block">
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-zinc-500 mb-1">
                            <span>Presença</span>
                            <span>{pct}%</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-zinc-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-emerald-600"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>

                        <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                          <div className="text-right min-w-[46px]">
                            <div className="font-bold text-zinc-900">{st.workedDays}d</div>
                            <div className="text-[10px] text-zinc-400">Trab.</div>
                          </div>
                          <div className="text-right min-w-[40px]">
                            <div className="font-semibold text-teal-700">
                              {st.overtimeHours > 0 ? `+${st.overtimeHours}h` : '0h'}
                            </div>
                            <div className="text-[10px] text-zinc-400">Extra</div>
                          </div>
                          <div className="text-right min-w-[36px]">
                            <div className={st.absences > 0 ? 'font-semibold text-purple-700' : 'text-zinc-400'}>
                              {st.absences}
                            </div>
                            <div className="text-[10px] text-zinc-400">Falta</div>
                          </div>
                          <div className="text-right min-w-[36px]">
                            <div className={st.medicalLeaves > 0 ? 'font-semibold text-pink-700' : 'text-zinc-400'}>
                              {st.medicalLeaves}
                            </div>
                            <div className="text-[10px] text-zinc-400">Atest.</div>
                          </div>
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      )}

      {/* ============================================================
          MODAL: INDIVIDUAL WORKER VISUAL 7-COLUMN CALENDAR
          ============================================================ */}
      {inspectWorker && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-xl border border-zinc-200 shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-zinc-100 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-zinc-900 truncate">
                  {inspectWorker.fullName}
                </h2>
                <p className="text-xs text-zinc-500">
                  {inspectWorker.role}
                  {getWorkerStartDate(inspectWorker)
                    ? ` · Início: ${formatDateBR(getWorkerStartDate(inspectWorker))}`
                    : ''}{' '}
                  · {monthLabel} · Clique em qualquer dia para alterar
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setInspectWorker(null);
                  setLockedDayPrompt(null);
                }}
                className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Status selector for clicking calendar days */}
              <div className="space-y-2">
                <div className="text-xs font-medium text-zinc-600">
                  Escolha a marcação e clique nos dias do calendário:
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {QUICK_STATUS_BUTTONS.map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      onClick={() => setModalBrushId(btn.id)}
                      className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-medium cursor-pointer ${
                        modalBrushId === btn.id
                          ? btn.activeCls
                          : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                      }`}
                    >
                      {btn.label}
                    </button>
                  ))}
                  {EXTRA_STATUS_OPTIONS.filter((o) =>
                    ['REC', 'FC', 'FR', 'DH', 'AF', 'FER'].includes(o.id)
                  ).map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => setModalBrushId(o.id)}
                      className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-medium cursor-pointer ${
                        modalBrushId === o.id
                          ? 'bg-sky-700 text-white border-sky-700'
                          : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                      }`}
                    >
                      {o.id === 'REC'
                        ? 'Recesso'
                        : o.id === 'FC'
                          ? 'Férias Col'
                          : o.id === 'FR'
                            ? 'Férias'
                            : o.id === 'DH'
                              ? 'Declaração'
                              : o.id === 'AF'
                                ? 'INSS'
                                : 'Feriado'}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setModalBrushId('CLEAR')}
                    className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-medium cursor-pointer ${
                      modalBrushId === 'CLEAR'
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:border-zinc-400'
                    }`}
                  >
                    Limpar
                  </button>
                </div>
              </div>

              {/* Inline Reopen Prompt for Locked Calendar Day */}
              {lockedDayPrompt && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 text-xs text-amber-950">
                    <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    <span>
                      O dia{' '}
                      <strong className="font-mono tabular-nums">
                        {String(lockedDayPrompt.day).padStart(2, '0')}/
                        {String(monthIndex0 + 1).padStart(2, '0')}
                      </strong>{' '}
                      está fechado. Reabra para lançar horas extras, faltas ou ajustes.
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={reopeningDay}
                      onClick={() =>
                        void reopenDayByDate(lockedDayPrompt.dateStr, lockedDayPrompt.day)
                      }
                      className="min-h-[30px] inline-flex items-center gap-1 rounded-md bg-amber-700 px-2.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-40 cursor-pointer"
                    >
                      <LockOpen className="w-3 h-3" />
                      <span>
                        {reopeningDay
                          ? 'Reabrindo...'
                          : `Reabrir dia ${String(lockedDayPrompt.day).padStart(2, '0')}`}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLockedDayPrompt(null)}
                      className="min-h-[30px] rounded-md border border-amber-200 bg-white px-2.5 text-xs font-medium text-amber-900 hover:bg-amber-100/60 cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}

              {/* Clean 7-Column Calendar */}
              <div>
                <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-zinc-500 mb-1.5">
                  {WEEKDAY_SHORT_PT.map((wd, idx) => (
                    <div
                      key={wd}
                      className={
                        idx === 0 ? 'text-rose-600' : idx === 6 ? 'text-emerald-700' : ''
                      }
                    >
                      {wd}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {Array.from({ length: calendarLeadingBlanks }).map((_, i) => (
                    <div key={`blank-${i}`} />
                  ))}
                  {monthDays.map((d) => {
                    const val = getCellValue(inspectWorker.id, d.dateStr);
                    const disp = val ? getDisplayForRecord(val.status, val.overtimeHours) : null;
                    const locked = Boolean(val?.isFinalized);
                    const beforeHire = isWorkerBeforeHireDate(inspectWorker, d.dateStr) && !val;
                    const dayTravelMeta = monthTravelMetaByDate.get(d.dateStr);
                    const isWorkerDeparting = Boolean(
                      dayTravelMeta?.departingByWorkerId.has(inspectWorker.id)
                    );
                    const isWorkerTraveling = Boolean(
                      dayTravelMeta?.travelingByWorkerId.has(inspectWorker.id)
                    );
                    const isOpenDeparture = Boolean(dayTravelMeta?.hasOpenDepartureSchedule);

                    return (
                      <button
                        key={d.day}
                        type="button"
                        disabled={beforeHire}
                        title={
                          beforeHire
                            ? `Início em ${formatDateBR(getWorkerStartDate(inspectWorker))} (Cadastro) — fora do ponto antes desta data`
                            : locked
                              ? 'Dia fechado — clique para reabrir e editar'
                              : isWorkerDeparting
                                ? isOpenDeparture
                                  ? 'Dia de viagem — horário de expediente em aberto'
                                  : 'Dia de viagem — jornada reduzida até 16h (presente no ponto)'
                                : isWorkerTraveling
                                  ? 'Em viagem / recesso (fora da obra)'
                                  : undefined
                        }
                        onClick={() => {
                          if (beforeHire) return;
                          if (locked) {
                            setLockedDayPrompt({ dateStr: d.dateStr, day: d.day });
                            return;
                          }
                          if (modalBrushId === 'CLEAR') {
                            setWorkerDayStatus(inspectWorker.id, d.dateStr, null, 0);
                            return;
                          }
                          const quick = QUICK_STATUS_BUTTONS.find((q) => q.id === modalBrushId);
                          if (quick) {
                            setWorkerDayStatus(
                              inspectWorker.id,
                              d.dateStr,
                              quick.status,
                              quick.overtimeHours
                            );
                            return;
                          }
                          const extra = EXTRA_STATUS_OPTIONS.find((x) => x.id === modalBrushId);
                          if (extra) {
                            setWorkerDayStatus(
                              inspectWorker.id,
                              d.dateStr,
                              extra.status,
                              extra.overtimeHours
                            );
                          }
                        }}
                        className={`min-h-[54px] rounded-lg border p-1.5 flex flex-col items-center justify-between transition-colors ${
                          beforeHire
                            ? 'border-zinc-100 bg-zinc-50 text-zinc-300 cursor-not-allowed'
                            : 'cursor-pointer ' +
                              (locked ? 'opacity-75 ring-1 ring-amber-300/70 ' : '') +
                              (val
                                ? val.status === 'presente'
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                                  : val.status === 'falta'
                                    ? 'border-purple-300 bg-purple-50 text-purple-950'
                                    : val.status === 'atestado'
                                      ? 'border-pink-300 bg-pink-50 text-pink-950'
                                      : val.status === 'recesso' ||
                                          val.status === 'ferias_col' ||
                                          val.status === 'ferias'
                                        ? 'border-sky-300 bg-sky-50 text-sky-950'
                                        : 'border-zinc-300 bg-zinc-100 text-zinc-900'
                                : isWorkerTraveling
                                  ? 'border-sky-200 bg-sky-50/60 text-sky-800 hover:border-sky-400'
                                  : isWorkerDeparting
                                    ? 'border-amber-200 bg-amber-50/50 text-amber-950 hover:border-amber-400'
                                    : d.isSunday
                                      ? 'border-rose-100 bg-rose-50/40 text-rose-500 hover:border-rose-300'
                                      : d.isSaturday
                                        ? 'border-emerald-100 bg-emerald-50/30 text-zinc-800 hover:border-emerald-300'
                                        : 'border-zinc-200 bg-white text-zinc-800 hover:border-zinc-400')
                        }`}
                      >
                        <div className="w-full flex items-center justify-between gap-1">
                          <span className="text-[11px] font-mono tabular-nums font-semibold">
                            {d.day}
                          </span>
                          <span className="inline-flex items-center gap-0.5">
                            {!beforeHire && isWorkerDeparting && (
                              <span className="text-[9px] font-mono font-bold text-amber-700">
                                {isOpenDeparture ? 'Viag.' : '16h'}
                              </span>
                            )}
                            {locked && <Lock className="w-2.5 h-2.5 text-amber-700" />}
                          </span>
                        </div>
                        <span className="text-[11px] font-semibold truncate w-full text-center">
                          {beforeHire
                            ? '—'
                            : disp
                              ? disp.label
                              : isWorkerTraveling
                                ? 'Viagem'
                                : d.isSunday
                                  ? 'Folga'
                                  : '—'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Worker Monthly Totals */}
              {(() => {
                const st = workerMonthlyStats.get(inspectWorker.id);
                return (
                  <div className="pt-3 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums">
                    <div className="flex flex-wrap items-center gap-4">
                      <span>
                        Dias trab.: <strong className="text-zinc-900">{st?.workedDays ?? 0}</strong>
                      </span>
                      <span>
                        Extras: <strong className="text-teal-700">{st?.overtimeHours ?? 0}h</strong>
                      </span>
                      <span>
                        Faltas: <strong className="text-purple-700">{st?.absences ?? 0}</strong>
                      </span>
                      <span>
                        Atestados: <strong className="text-pink-700">{st?.medicalLeaves ?? 0}</strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setInspectWorker(null);
                        setLockedDayPrompt(null);
                      }}
                      className="min-h-[36px] rounded-lg bg-zinc-900 px-4 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer font-sans"
                    >
                      Concluir
                    </button>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          MODAL: MONTHLY BATCH ACTIONS (AUTO-FILL & COLLECTIVE VACATION)
          ============================================================ */}
      {batchModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-xl border border-zinc-200 shadow-2xl w-full max-w-lg">
            <div className="px-5 py-4 border-b border-zinc-100 flex items-center justify-between">
              <h2 className="text-base font-bold text-zinc-900">Ações Rápidas — {monthLabel}</h2>
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5 text-xs">
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-zinc-900">
                  Preencher dias úteis automaticamente
                </h3>
                <p className="text-zinc-600">
                  Marca como <strong>Presente</strong> apenas os dias sem lançamento de{' '}
                  <strong>segunda a sábado</strong>. Domingos, feriados, férias e ocorrências já lançadas nunca são sobrescritos.
                </p>
                <button
                  type="button"
                  disabled={savingBatch}
                  onClick={() => void fillEmptyWorkdaysMonth()}
                  className="min-h-[38px] inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>{savingBatch ? 'Aplicando...' : 'Preencher Seg–Sáb Vazios'}</span>
                </button>
              </div>

              <div className="pt-4 border-t border-zinc-100 space-y-2.5">
                <h3 className="text-sm font-semibold text-zinc-900">
                  Aplicar Recesso ou Férias Coletivas por período
                </h3>
                <p className="text-zinc-600">
                  Define <strong>Recesso</strong> ou <strong>Férias Coletivas</strong> para todos os colaboradores da obra no intervalo escolhido.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-zinc-500">Do dia</span>
                  <input
                    type="number"
                    min={1}
                    max={monthDays.length}
                    value={vacStartDay}
                    onChange={(e) => setVacStartDay(Number(e.target.value) || 1)}
                    className="w-16 min-h-[36px] rounded-lg border border-zinc-300 px-2 text-center font-mono font-bold"
                  />
                  <span className="text-zinc-500">até</span>
                  <input
                    type="number"
                    min={1}
                    max={monthDays.length}
                    value={vacEndDay}
                    onChange={(e) => setVacEndDay(Number(e.target.value) || monthDays.length)}
                    className="w-16 min-h-[36px] rounded-lg border border-zinc-300 px-2 text-center font-mono font-bold"
                  />
                  <button
                    type="button"
                    disabled={savingBatch}
                    onClick={() => void applyCollectiveVacationRange('recesso')}
                    className="min-h-[36px] rounded-lg bg-sky-700 px-3.5 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-40 cursor-pointer"
                  >
                    Aplicar Recesso
                  </button>
                  <button
                    type="button"
                    disabled={savingBatch}
                    onClick={() => void applyCollectiveVacationRange('ferias_col')}
                    className="min-h-[36px] rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 cursor-pointer"
                  >
                    Férias Coletivas
                  </button>
                </div>
              </div>

              <div className="pt-4 border-t border-zinc-100 space-y-2">
                <h3 className="text-sm font-semibold text-zinc-900">
                  Lançar Hora Extra em Lote (Obra ou Torre)
                </h3>
                <p className="text-zinc-600">
                  Aplica 1h, 2h ou qualquer quantidade de horas extras para toda a obra ou para uma ou mais torres de uma só vez.
                </p>
                <button
                  type="button"
                  disabled={savingBatch}
                  onClick={() => {
                    setBatchModalOpen(false);
                    openOvertimeModal();
                  }}
                  className="min-h-[38px] inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-40 cursor-pointer"
                >
                  <Clock className="w-4 h-4" />
                  <span>Abrir Lançamento de Hora Extra</span>
                </button>
              </div>

              {activeDayInfo && (
                <div className="pt-4 border-t border-zinc-100 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-zinc-900">
                      Limpar marcações do dia {activeDayInfo.day}
                    </div>
                    <div className="text-zinc-500">Remove lançamentos abertos do dia selecionado</div>
                  </div>
                  <button
                    type="button"
                    disabled={savingBatch}
                    onClick={() => {
                      setBatchModalOpen(false);
                      void applyDayColumnAction(activeDayInfo.day, 'clear');
                    }}
                    className="min-h-[36px] rounded-lg border border-red-200 px-3 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                  >
                    Limpar Dia {activeDayInfo.day}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          MODAL: BULK OVERTIME REGISTRATION (WHOLE SITE OR SPECIFIC TEAM)
          ============================================================ */}
      {overtimeModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-xl border border-zinc-200 shadow-2xl w-full max-w-xl max-h-[92vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-zinc-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-200 flex items-center justify-center shrink-0">
                  <Clock className="w-4 h-4 text-teal-700" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-zinc-900">
                    Cadastrar Hora Extra em Lote
                  </h2>
                  <p className="text-xs text-zinc-500 truncate">
                    {activeSite ? `${activeSite.code} · ${activeSite.name}` : 'Obra ativa'} · {monthLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOvertimeModalOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5 text-xs">
              {/* Step 1: Target Scope */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-zinc-900">
                  1. Para quem lançar a hora extra?
                </label>
                <div
                  className={`grid grid-cols-1 ${
                    selectedVisibleWorkers.length > 0 ? 'sm:grid-cols-4' : 'sm:grid-cols-3'
                  } gap-2`}
                >
                  {selectedVisibleWorkers.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setOtScope('selecionados')}
                      className={`min-h-[42px] px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        otScope === 'selecionados'
                          ? 'border-teal-700 bg-teal-700 text-white'
                          : 'border-teal-200 bg-teal-50/50 text-teal-950 hover:border-teal-400'
                      }`}
                    >
                      <div className="font-semibold">Selecionados</div>
                      <div
                        className={`text-[11px] font-mono ${
                          otScope === 'selecionados' ? 'text-teal-100' : 'text-teal-700'
                        }`}
                      >
                        {selectedVisibleWorkers.length} marcado(s)
                      </div>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setOtScope('todos')}
                    className={`min-h-[42px] px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                      otScope === 'todos'
                        ? 'border-zinc-900 bg-zinc-900 text-white'
                        : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                    }`}
                  >
                    <div className="font-semibold">Toda a obra</div>
                    <div className={`text-[11px] font-mono ${otScope === 'todos' ? 'text-zinc-300' : 'text-zinc-500'}`}>
                      {siteWorkers.length} colaboradores
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setOtScope('torre');
                      if (otSelectedTowers.length === 0) {
                        setOtSelectedTowers(['Torre A']);
                      }
                    }}
                    className={`min-h-[42px] px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                      otScope === 'torre'
                        ? 'border-zinc-900 bg-zinc-900 text-white'
                        : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                    }`}
                  >
                    <div className="font-semibold">Por torre</div>
                    <div className={`text-[11px] ${otScope === 'torre' ? 'text-zinc-300' : 'text-zinc-500'}`}>
                      1 ou mais torres
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setOtScope('filtrados')}
                    className={`min-h-[42px] px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                      otScope === 'filtrados'
                        ? 'border-zinc-900 bg-zinc-900 text-white'
                        : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                    }`}
                  >
                    <div className="font-semibold">Lista filtrada</div>
                    <div className={`text-[11px] font-mono ${otScope === 'filtrados' ? 'text-zinc-300' : 'text-zinc-500'}`}>
                      {filteredWorkers.length} exibido(s)
                    </div>
                  </button>
                </div>

                {otScope === 'torre' && (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] text-zinc-500">
                      Selecione uma ou mais torres:
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {selectableTowerOptions.filter(
                        (opt) => opt.key !== 'sem_torre' || unassignedTowerCount > 0
                      ).map((opt) => {
                        const active = otSelectedTowers.includes(opt.key);
                        const cnt = towerCounts.get(opt.key) ?? 0;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => toggleOtTower(opt.key)}
                            className={`min-h-[34px] px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                              active
                                ? 'border-amber-600 bg-amber-600 text-white'
                                : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                            }`}
                          >
                            {opt.label}{' '}
                            <span
                              className={`font-mono ${active ? 'text-amber-100' : 'text-zinc-400'}`}
                            >
                              ({cnt})
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Step 2: Overtime Hours */}
              <div className="space-y-2.5">
                <label className="block text-xs font-semibold text-zinc-900">
                  2. Quantidade de horas extras
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['0.5', '1', '1.5', '2', '3', '4', '0'] as const).map((preset) => {
                    const isSelected = Number(otHours.replace(',', '.')) === Number(preset);
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setOtHours(preset)}
                        className={`min-h-[36px] px-3 rounded-lg border text-xs font-mono font-semibold transition-colors cursor-pointer ${
                          isSelected
                            ? preset === '0'
                              ? 'border-zinc-900 bg-zinc-900 text-white'
                              : 'border-teal-700 bg-teal-700 text-white'
                            : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                        }`}
                      >
                        {preset === '0'
                          ? 'Zerar (0h)'
                          : `+${preset.replace('.', ',')}h`}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                      Ou digite as horas (0 a 12h)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={12}
                      step={0.5}
                      value={otHours}
                      onChange={(e) => setOtHours(e.target.value)}
                      className="w-full min-h-[38px] rounded-lg border border-zinc-300 bg-white px-3 font-mono font-bold text-zinc-900 focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                      Modo de aplicação
                    </label>
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-zinc-100 border border-zinc-200">
                      <button
                        type="button"
                        onClick={() => setOtApplyMode('set')}
                        className={`min-h-[30px] rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                          otApplyMode === 'set'
                            ? 'bg-white text-zinc-900 shadow-2xs'
                            : 'text-zinc-600 hover:text-zinc-900'
                        }`}
                      >
                        Definir valor
                      </button>
                      <button
                        type="button"
                        onClick={() => setOtApplyMode('add')}
                        className={`min-h-[30px] rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                          otApplyMode === 'add'
                            ? 'bg-white text-zinc-900 shadow-2xs'
                            : 'text-zinc-600 hover:text-zinc-900'
                        }`}
                      >
                        Somar às atuais
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Step 3: Date or Date Range */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-zinc-900">
                    3. Data do lançamento
                  </label>
                  <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-zinc-100 border border-zinc-200">
                    <button
                      type="button"
                      onClick={() => setOtDateMode('single')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                        otDateMode === 'single'
                          ? 'bg-white text-zinc-900 shadow-2xs'
                          : 'text-zinc-600'
                      }`}
                    >
                      Dia selecionado
                    </button>
                    <button
                      type="button"
                      onClick={() => setOtDateMode('range')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                        otDateMode === 'range'
                          ? 'bg-white text-zinc-900 shadow-2xs'
                          : 'text-zinc-600'
                      }`}
                    >
                      Vários dias
                    </button>
                  </div>
                </div>

                {otDateMode === 'single' && activeDayInfo ? (
                  <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-800 font-medium">
                    {activeDayInfo.weekdayFull}, {String(activeDayInfo.day).padStart(2, '0')} de{' '}
                    {MONTH_NAMES_PT[monthIndex0]} de {yearNum}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-zinc-600">Do dia</span>
                    <input
                      type="number"
                      min={1}
                      max={monthDays.length}
                      value={otStartDay}
                      onChange={(e) => setOtStartDay(Number(e.target.value) || 1)}
                      className="w-16 min-h-[36px] rounded-lg border border-zinc-300 px-2 text-center font-mono font-bold"
                    />
                    <span className="text-zinc-600">até</span>
                    <input
                      type="number"
                      min={1}
                      max={monthDays.length}
                      value={otEndDay}
                      onChange={(e) => setOtEndDay(Number(e.target.value) || monthDays.length)}
                      className="w-16 min-h-[36px] rounded-lg border border-zinc-300 px-2 text-center font-mono font-bold"
                    />
                    <span className="text-[11px] text-zinc-500">
                      (pula domingos e feriados)
                    </span>
                  </div>
                )}
              </div>

              {/* Step 4: Safety & Optional Note */}
              <div className="space-y-3 pt-1">
                <label className="flex items-start gap-2.5 cursor-pointer select-none rounded-lg border border-teal-200 bg-teal-50/50 p-2.5">
                  <input
                    type="checkbox"
                    checked={otOnlyPresentWithoutOvertime}
                    onChange={(e) => setOtOnlyPresentWithoutOvertime(e.target.checked)}
                    className="mt-0.5 rounded border-zinc-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span className="text-xs text-teal-950 leading-relaxed">
                    <strong>Somente presentes sem hora extra (0h):</strong> aplica apenas para quem já está marcado como Presente e ainda não possui hora extra registrada no dia.
                  </span>
                </label>

                {!otOnlyPresentWithoutOvertime && (
                  <label className="flex items-start gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={otPreserveNonPresent}
                      onChange={(e) => setOtPreserveNonPresent(e.target.checked)}
                      className="mt-0.5 rounded border-zinc-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span className="text-xs text-zinc-700 leading-relaxed">
                      <strong>Preservar ausências e viagens:</strong> não sobrescreve quem está com falta, atestado, férias, recesso, meio período ou ausente em viagem neste dia.
                    </span>
                  </label>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                    Motivo / observação (opcional)
                  </label>
                  <input
                    type="text"
                    value={otNote}
                    onChange={(e) => setOtNote(e.target.value)}
                    placeholder="Ex.: Concretagem da laje, fechamento de etapa..."
                    maxLength={200}
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 bg-white px-3 text-xs text-zinc-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* Live Preview Box */}
              <div className="rounded-lg border border-teal-200 bg-teal-50/70 px-4 py-3 space-y-1">
                <div className="font-semibold text-teal-950">
                  Resumo antes de aplicar
                </div>
                <p className="text-xs text-teal-900">
                  {overtimePreview.validHours === null ? (
                    'Informe um valor válido de horas extras entre 0 e 12h.'
                  ) : overtimePreview.entries.length === 0 ? (
                    'Nenhum colaborador elegível para receber a hora extra com as opções atuais.'
                  ) : (
                    <>
                      Será aplicado{' '}
                      <strong className="font-mono">
                        {overtimePreview.validHours === 0
                          ? '0h (zerar HE)'
                          : `${otApplyMode === 'add' ? 'soma de ' : ''}+${formatOvertimeShort(overtimePreview.validHours)}h`}
                      </strong>{' '}
                      para <strong className="font-mono">{overtimePreview.affectedWorkersCount}</strong>{' '}
                      colaborador(es) ({overtimePreview.scopeLabel}) em{' '}
                      <strong className="font-mono">{overtimePreview.targetDaysCount}</strong> dia(s).
                      {overtimePreview.skippedAlreadyHasOt > 0 && (
                        <>
                          {' '}
                          <span className="text-teal-800">
                            {overtimePreview.skippedAlreadyHasOt} que já tinham HE preservados.
                          </span>
                        </>
                      )}
                      {overtimePreview.skippedPreserved > 0 && (
                        <>
                          {' '}
                          <span className="text-teal-800">
                            {overtimePreview.skippedPreserved} não presentes/ausentes preservados.
                          </span>
                        </>
                      )}
                      {overtimePreview.skippedLocked > 0 && (
                        <>
                          {' '}
                          <span className="text-zinc-600">
                            {overtimePreview.skippedLocked} registro(s) fechado(s) ignorados.
                          </span>
                        </>
                      )}
                    </>
                  )}
                </p>
              </div>

              {/* Actions */}
              <div className="pt-2 border-t border-zinc-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOvertimeModalOpen(false)}
                  className="min-h-[38px] px-4 rounded-lg border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={savingBatch || overtimePreview.entries.length === 0 || overtimePreview.validHours === null}
                  onClick={() => void applyBulkOvertime()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-4 rounded-lg bg-teal-700 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>
                    {savingBatch
                      ? 'Salvando...'
                      : `Aplicar para ${overtimePreview.affectedWorkersCount} colaborador(es)`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          PRINT-ONLY OFFICIAL MONTHLY CLOSING REPORT (HIDDEN ON SCREEN)
          ============================================================ */}
      <article className="hidden print:block print-full print-portrait-a4 bg-white text-zinc-900 space-y-3">
        <header className="border-b-2 border-zinc-900 pb-2 flex items-start justify-between">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
              AVA CONSTRUÇÕES · FECHAMENTO MENSAL DE APONTAMENTOS
            </div>
            <h2 className="text-base font-bold text-zinc-900">
              Relatório Mensal de Apontamentos — {monthLabel}
            </h2>
            <p className="text-[11px] text-zinc-700">
              Obra: <strong>{activeSite ? `${activeSite.code} — ${activeSite.name}` : 'ATMOSPHERE'}</strong> ·
              Efetivo: <strong>{siteWorkers.length}</strong> · Dias trab.:{' '}
              <strong>{monthSummary.totalWorkedDays}</strong> · H. Extras:{' '}
              <strong>{monthSummary.totalOvertime}h</strong> · Faltas:{' '}
              <strong>{monthSummary.totalAbsences}</strong>
            </p>
          </div>
          <div className="text-right text-[10px] font-mono">
            <div>Emitido: {formatDateBR(new Date().toISOString().slice(0, 10))}</div>
          </div>
        </header>

        <table className="w-full border-collapse text-[6.5px] leading-tight">
          <thead>
            <tr className="bg-[#1E3A5F] text-white font-bold">
              <th className="border border-zinc-400 px-0.5 py-0.5 text-center">Nr</th>
              <th className="border border-zinc-400 px-0.5 py-0.5 text-center">Reg</th>
              <th className="border border-zinc-400 px-1 py-0.5 text-left">Nome do Funcionário</th>
              <th className="border border-zinc-400 px-0.5 py-0.5 text-center">Emp</th>
              <th className="border border-zinc-400 px-1 py-0.5 text-left">Função</th>
              {monthDays.map((d) => {
                const isHoliday = holidayDates.has(d.dateStr);
                const cls = isHoliday
                  ? 'bg-[#FFFF00] text-zinc-950'
                  : d.isSunday
                    ? 'bg-[#FF0000] text-white'
                    : d.isSaturday
                      ? 'bg-[#92D050] text-zinc-950'
                      : 'bg-[#1E3A5F] text-white';
                return (
                  <th
                    key={d.day}
                    className={`border border-zinc-400 px-[1px] py-0.5 text-center font-mono ${cls}`}
                  >
                    {d.day}
                  </th>
                );
              })}
              <th className="border border-zinc-400 bg-zinc-900 text-white px-0.5 py-0.5 text-right">D</th>
              <th className="border border-zinc-400 bg-zinc-900 text-white px-0.5 py-0.5 text-right">HE</th>
              <th className="border border-zinc-400 bg-zinc-900 text-white px-0.5 py-0.5 text-right">F</th>
            </tr>
          </thead>
          <tbody>
            {siteWorkers.map((w, idx) => {
              const meta = parseWorkerRegistryMeta(w.document, w.fullName);
              const st = workerMonthlyStats.get(w.id);
              return (
                <tr key={w.id}>
                  <td className="border border-zinc-300 px-0.5 py-0.5 text-center font-mono">{idx + 1}</td>
                  <td className="border border-zinc-300 px-0.5 py-0.5 text-center font-mono">{meta.registry || '—'}</td>
                  <td className="border border-zinc-300 px-1 py-0.5 font-medium">{w.fullName}</td>
                  <td className="border border-zinc-300 px-0.5 py-0.5 text-center font-mono">{meta.company}</td>
                  <td className="border border-zinc-300 px-1 py-0.5">{w.role}</td>
                  {monthDays.map((d) => {
                    const val = getCellValue(w.id, d.dateStr);
                    const isHoliday = holidayDates.has(d.dateStr);
                    let bg = '';
                    let txt = '';
                    let label = '';
                    if (val) {
                      const disp = getDisplayForRecord(val.status, val.overtimeHours);
                      bg = disp.bgClass;
                      txt = disp.textClass;
                      label = disp.label;
                      if (d.isSaturday && val.status === 'presente' && val.overtimeHours === 0) {
                        bg = 'bg-[#92D050]/45';
                        txt = 'text-zinc-950 font-bold';
                      }
                    } else if (isHoliday) {
                      bg = 'bg-[#FFFF00]/40';
                    } else if (d.isSunday) {
                      bg = 'bg-[#FF0000]/20';
                    } else if (d.isSaturday) {
                      bg = 'bg-[#92D050]/25';
                    }
                    return (
                      <td
                        key={d.day}
                        className={`border border-zinc-300 px-0.5 py-0.5 text-center font-mono ${bg} ${txt}`}
                      >
                        {label}
                      </td>
                    );
                  })}
                  <td className="border border-zinc-300 px-1 py-0.5 text-right font-mono font-bold">
                    {st?.workedDays ?? 0}
                  </td>
                  <td className="border border-zinc-300 px-1 py-0.5 text-right font-mono">
                    {st && st.overtimeHours > 0 ? st.overtimeHours : '0'}
                  </td>
                  <td className="border border-zinc-300 px-1 py-0.5 text-right font-mono">
                    {st?.absences ?? 0}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <section className="grid grid-cols-4 gap-1 pt-2 border-t border-zinc-300 text-[9px]">
          <div className="flex items-center gap-1">
            <span className="w-7 h-3.5 border border-zinc-400 bg-[#92D050] text-zinc-950 font-mono font-bold flex items-center justify-center">
              SÁB
            </span>
            <span>Sábado (Trabalham)</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="w-7 h-3.5 border border-red-600 bg-[#FF0000] text-white font-mono font-bold flex items-center justify-center">
              DOM
            </span>
            <span>Domingo (Folga)</span>
          </div>
          {ATTENDANCE_CODES.map((c) => (
            <div key={c.id} className="flex items-center gap-1">
              <span
                className={`w-7 h-3.5 border border-zinc-400 font-mono font-bold flex items-center justify-center ${c.bgClass.split(' ')[0]} ${c.textClass}`}
              >
                {c.shortLabel}
              </span>
              <span className="truncate">{c.description}</span>
            </div>
          ))}
        </section>
      </article>
    </div>
  );
};
