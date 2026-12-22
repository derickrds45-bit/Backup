import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Copy,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Stethoscope,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import { apiFetch, formatDateBR, todayISO } from '../lib/api';
import {
  exportStyledAsoWorkbook,
  parseExcelOrCsvRows,
  type StyledExcelCell,
} from '../lib/attendanceExcel';
import {
  addMonthsISO,
  ASO_EXAM_TYPE_LABELS,
  ATMOSPHERE_ASO_CONTROL,
  computeAsoStatus,
  formatCpf,
  parseFlexibleDateToISO,
  type AsoAlertLevel,
} from '../data/asoRoster';
import {
  collectDynamicTowerFilters,
  extractTeamTower,
  matchesTeamTowerFilter,
} from '../data/teamRoster';
import type { AsoExamType, AsoRecord, Worker } from '../types/ava';

type FilterTab =
  | 'todos'
  | 'vencidos'
  | 'vencendo30'
  | 'agendados'
  | 'proximo60'
  | 'em_dia'
  | 'sem_data';
type SortMode = 'urgencia' | 'nome' | 'vencimento';

function hasScheduledExam(rec: Pick<AsoRecord, 'scheduledDate'>): boolean {
  return Boolean(rec.scheduledDate && rec.scheduledDate.trim().length > 0);
}

interface AsoFormState {
  matricula: string;
  workerName: string;
  cpf: string;
  role: string;
  sector: string;
  admissionDate: string;
  examType: AsoExamType;
  lastExamDate: string;
  validityMonths: number;
  expirationDate: string;
  clinicName: string;
  scheduledDate: string;
  situation: 'ativo' | 'afastado' | 'desligado';
  notes: string;
}

const EMPTY_FORM: AsoFormState = {
  matricula: '',
  workerName: '',
  cpf: '',
  role: '',
  sector: 'ATMOSPHERE',
  admissionDate: '',
  examType: 'admissional',
  lastExamDate: '',
  validityMonths: 12,
  expirationDate: '',
  clinicName: '',
  scheduledDate: '',
  situation: 'ativo',
  notes: '',
};

function normText(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normDigits(s: string): string {
  return (s || '').replace(/\D/g, '');
}

function getStatusTextClass(level: AsoAlertLevel): string {
  switch (level) {
    case 'vencido':
      return 'text-red-600';
    case 'critico':
      return 'text-orange-600';
    case 'atencao':
      return 'text-amber-700';
    case 'proximo':
      return 'text-sky-700';
    case 'em_dia':
      return 'text-emerald-700';
    default:
      return 'text-zinc-500';
  }
}

function getValidityBarMeta(
  level: AsoAlertLevel,
  daysRemaining: number | null,
  validityMonths: number
): { pct: number; barCls: string } {
  if (daysRemaining === null || level === 'sem_data') {
    return { pct: 0, barCls: 'bg-zinc-300' };
  }
  if (daysRemaining <= 0) {
    return { pct: 100, barCls: 'bg-red-600' };
  }
  const totalDays = Math.max(30, (validityMonths || 12) * 30);
  const elapsedPct = Math.min(100, Math.max(6, Math.round(((totalDays - daysRemaining) / totalDays) * 100)));
  if (level === 'critico') return { pct: Math.max(90, elapsedPct), barCls: 'bg-orange-500' };
  if (level === 'atencao') return { pct: Math.max(82, elapsedPct), barCls: 'bg-amber-500' };
  if (level === 'proximo') return { pct: elapsedPct, barCls: 'bg-sky-500' };
  return { pct: elapsedPct, barCls: 'bg-emerald-500' };
}

export const AsoControlView: React.FC = () => {
  const { data, selectedWorksiteId, refresh, notify } = useAvaData();

  const [filterTab, setFilterTab] = useState<FilterTab>('todos');
  const [sortMode, setSortMode] = useState<SortMode>('urgencia');
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('todas');
  const [towerFilter, setTowerFilter] = useState('Todas');
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [printScope, setPrintScope] = useState<'atual' | 'vencidos' | 'agendados' | 'em_dia'>('atual');

  // Busy flags
  const [syncingCadastro, setSyncingCadastro] = useState(false);
  const [importingFile, setImportingFile] = useState(false);
  const [savingForm, setSavingForm] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  // Create / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<AsoRecord | null>(null);
  const [form, setForm] = useState<AsoFormState>(EMPTY_FORM);

  // Quick Renew modal
  const [renewTarget, setRenewTarget] = useState<AsoRecord | null>(null);
  const [renewDate, setRenewDate] = useState(todayISO());
  const [renewType, setRenewType] = useState<AsoExamType>('periodico');
  const [renewValidity, setRenewValidity] = useState<number>(12);
  const [renewClinic, setRenewClinic] = useState('');
  const [renewNotes, setRenewNotes] = useState('');

  // Quick Schedule Clinic modal
  const [scheduleTarget, setScheduleTarget] = useState<AsoRecord | null>(null);
  const [scheduleDate, setScheduleDate] = useState('');
  const [scheduleClinic, setScheduleClinic] = useState('');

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
  const referenceToday = todayISO();

  const siteRecords = useMemo(() => {
    return (data?.asoRecords ?? []).filter(
      (r) => !effectiveSiteId || r.worksiteId === effectiveSiteId
    );
  }, [data?.asoRecords, effectiveSiteId]);

  const siteTeams = useMemo(
    () => (data?.teams ?? []).filter((t) => !effectiveSiteId || t.worksiteId === effectiveSiteId),
    [data?.teams, effectiveSiteId]
  );

  const teamMap = useMemo(
    () => new Map((data?.teams ?? []).map((t) => [t.id, t])),
    [data?.teams]
  );

  const workerById = useMemo(
    () => new Map((data?.workers ?? []).map((w) => [w.id, w])),
    [data?.workers]
  );

  const workerByNormName = useMemo(() => {
    const map = new Map<string, Worker>();
    for (const w of data?.workers ?? []) {
      const k = normText(w.fullName);
      if (k && !map.has(k)) map.set(k, w);
    }
    return map;
  }, [data?.workers]);

  const towerFilterOptions = useMemo(
    () => collectDynamicTowerFilters(siteTeams),
    [siteTeams]
  );

  const enrichedRecords = useMemo(() => {
    return siteRecords.map((rec) => {
      const linkedWorker =
        (rec.workerId != null ? workerById.get(rec.workerId) : undefined) ??
        workerByNormName.get(normText(rec.workerName));
      const linkedTeam = linkedWorker?.teamId ? teamMap.get(linkedWorker.teamId) : null;
      const towerLabel = linkedTeam ? extractTeamTower(linkedTeam) : '';
      return {
        rec,
        status: computeAsoStatus(rec, referenceToday),
        towerLabel,
      };
    });
  }, [siteRecords, referenceToday, workerById, workerByNormName, teamMap]);

  const counters = useMemo(() => {
    let vencidos = 0;
    let vencendo30 = 0;
    let proximo60 = 0;
    let emDia = 0;
    let semData = 0;
    let agendados = 0;

    for (const { rec, status } of enrichedRecords) {
      if (rec.situation === 'desligado') continue;
      // Once an exam date is scheduled, move the employee out of the clinic alert queue into "Agendados"
      if (hasScheduledExam(rec)) {
        agendados++;
        continue;
      }
      if (status.level === 'vencido') vencidos++;
      else if (status.level === 'critico' || status.level === 'atencao') vencendo30++;
      else if (status.level === 'proximo') proximo60++;
      else if (status.level === 'em_dia') emDia++;
      else semData++;
    }
    return {
      total: enrichedRecords.length,
      vencidos,
      vencendo30,
      proximo60,
      emDia,
      semData,
      agendados,
    };
  }, [enrichedRecords]);

  const controlLoadedCount = useMemo(() => {
    const cpfs = new Set(siteRecords.map((r) => normDigits(r.cpf || '')).filter((d) => d.length === 11));
    const names = new Set(siteRecords.map((r) => normText(r.workerName)));
    return ATMOSPHERE_ASO_CONTROL.filter(
      (c) => cpfs.has(normDigits(c.cpf)) || names.has(normText(c.workerName))
    ).length;
  }, [siteRecords]);

  const roleOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of siteRecords) {
      if (r.role?.trim()) set.add(r.role.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [siteRecords]);

  const filteredRecords = useMemo(() => {
    const q = normText(searchQuery);
    const qDigits = normDigits(searchQuery);

    const list = enrichedRecords.filter(({ rec, status, towerLabel }) => {
      const scheduled = hasScheduledExam(rec);
      if (filterTab === 'agendados') {
        if (!scheduled || rec.situation === 'desligado') return false;
      } else if (filterTab === 'vencidos') {
        if (scheduled || rec.situation === 'desligado' || status.level !== 'vencido') return false;
      } else if (filterTab === 'vencendo30') {
        if (
          scheduled ||
          rec.situation === 'desligado' ||
          (status.level !== 'critico' && status.level !== 'atencao')
        ) {
          return false;
        }
      } else if (filterTab === 'proximo60') {
        if (scheduled || rec.situation === 'desligado' || status.level !== 'proximo') return false;
      } else if (filterTab === 'em_dia') {
        if (scheduled || rec.situation === 'desligado' || status.level !== 'em_dia') return false;
      } else if (filterTab === 'sem_data') {
        if (scheduled || rec.situation === 'desligado' || status.level !== 'sem_data') return false;
      }

      if (roleFilter !== 'todas' && (rec.role || '') !== roleFilter) return false;
      if (towerFilter !== 'Todas' && !matchesTeamTowerFilter(towerLabel, towerFilter)) return false;

      if (q) {
        const hay = normText(`${rec.workerName} ${rec.matricula || ''} ${rec.role || ''} ${rec.clinicName || ''} ${towerLabel}`);
        const cpfMatch = qDigits.length >= 3 && normDigits(rec.cpf || '').includes(qDigits);
        if (!hay.includes(q) && !cpfMatch) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (filterTab === 'agendados' && sortMode === 'urgencia') {
        const sa = a.rec.scheduledDate || '9999-99-99';
        const sb = b.rec.scheduledDate || '9999-99-99';
        if (sa !== sb) return sa.localeCompare(sb);
        return a.rec.workerName.localeCompare(b.rec.workerName, 'pt-BR', { sensitivity: 'base' });
      }
      if (sortMode === 'nome') {
        return a.rec.workerName.localeCompare(b.rec.workerName, 'pt-BR', { sensitivity: 'base' });
      }
      if (sortMode === 'vencimento') {
        const ea = a.rec.expirationDate || '9999-99-99';
        const eb = b.rec.expirationDate || '9999-99-99';
        return ea.localeCompare(eb);
      }
      // On "Todos", keep unscheduled urgent items ahead of already-scheduled ones
      const aSched = hasScheduledExam(a.rec) ? 1 : 0;
      const bSched = hasScheduledExam(b.rec) ? 1 : 0;
      const aUrgentUnscheduled =
        !aSched && (a.status.level === 'vencido' || a.status.level === 'critico' || a.status.level === 'atencao');
      const bUrgentUnscheduled =
        !bSched && (b.status.level === 'vencido' || b.status.level === 'critico' || b.status.level === 'atencao');
      if (aUrgentUnscheduled !== bUrgentUnscheduled) return aUrgentUnscheduled ? -1 : 1;

      if (a.status.priorityOrder !== b.status.priorityOrder) {
        return a.status.priorityOrder - b.status.priorityOrder;
      }
      const da = a.status.daysRemaining ?? 99999;
      const db = b.status.daysRemaining ?? 99999;
      if (da !== db) return da - db;
      return a.rec.workerName.localeCompare(b.rec.workerName, 'pt-BR', { sensitivity: 'base' });
    });
  }, [enrichedRecords, filterTab, roleFilter, towerFilter, searchQuery, sortMode]);

  const handleSyncAsoControlSheet = async () => {
    if (!effectiveSiteId) {
      notify('error', 'Selecione uma obra ativa primeiro.');
      return;
    }
    setSyncingCadastro(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        totalControl: number;
        created: number;
        updated: number;
        removed: number;
      }>('/api/aso/sync-control-sheet', {
        method: 'POST',
        body: JSON.stringify({ worksiteId: effectiveSiteId }),
      });
      await refresh();
      const removedNote =
        res.removed > 0 ? ` e ${res.removed} fora da tabela removido(s)` : '';
      notify(
        'success',
        `Controle de ASO sincronizado (${res.totalControl} colaboradores): ${res.created} novo(s), ${res.updated} atualizado(s)${removedNote}.`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao sincronizar tabela de Controle de ASO.');
    } finally {
      setSyncingCadastro(false);
    }
  };

  const handleImportSpreadsheet = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !effectiveSiteId) return;

    setImportingFile(true);
    try {
      const rows = await parseExcelOrCsvRows(file);
      if (rows.length === 0) {
        notify('error', 'Arquivo vazio.');
        return;
      }

      let headerIdx = -1;
      let nameCol = -1;
      let matCol = -1;
      let cpfCol = -1;
      let roleCol = -1;
      let sectorCol = -1;
      let admCol = -1;
      let examDateCol = -1;
      let expDateCol = -1;
      let clinicCol = -1;
      let sitCol = -1;

      for (let r = 0; r < Math.min(rows.length, 15); r++) {
        const row = rows[r];
        let foundName = -1;
        for (let c = 0; c < row.length; c++) {
          const cell = normText(row[c] || '');
          if (cell === 'nome' || cell.includes('nome do funcionario') || cell.includes('colaborador')) {
            foundName = c;
          }
        }
        if (foundName >= 0) {
          headerIdx = r;
          nameCol = foundName;
          for (let c = 0; c < row.length; c++) {
            const cell = normText(row[c] || '');
            if (cell.includes('matric')) matCol = c;
            else if (cell === 'cpf') cpfCol = c;
            else if (cell.includes('cargo') || cell.includes('funcao')) roleCol = c;
            else if (cell.includes('setor') || cell.includes('obra')) sectorCol = c;
            else if (cell.includes('admiss')) admCol = c;
            else if (cell.includes('vencim') || cell.includes('validad')) expDateCol = c;
            else if (cell.includes('exame') || cell.includes('realiza') || cell.includes('ultimo aso') || cell === 'aso') {
              examDateCol = c;
            } else if (cell.includes('clinica')) clinicCol = c;
            else if (cell.includes('situac') || cell === 'status') sitCol = c;
          }
          break;
        }
      }

      if (headerIdx < 0 || nameCol < 0) {
        notify('error', 'Coluna "Nome" não encontrada no arquivo.');
        return;
      }

      const entries: Array<Record<string, unknown>> = [];
      for (let r = headerIdx + 1; r < rows.length; r++) {
        const row = rows[r];
        const rawName = (row[nameCol] || '').trim();
        if (!rawName || rawName.length < 3) continue;
        const admISO = admCol >= 0 ? parseFlexibleDateToISO(row[admCol]) : '';
        const examISO = examDateCol >= 0 ? parseFlexibleDateToISO(row[examDateCol]) : '';
        const expISO = expDateCol >= 0 ? parseFlexibleDateToISO(row[expDateCol]) : '';
        const sitRaw = sitCol >= 0 ? normText(row[sitCol] || '') : '';
        const situation: 'ativo' | 'afastado' | 'desligado' = sitRaw.includes('deslig') || sitRaw.includes('demit')
          ? 'desligado'
          : sitRaw.includes('afast')
            ? 'afastado'
            : 'ativo';

        entries.push({
          matricula: matCol >= 0 ? (row[matCol] || '').trim() : '',
          workerName: rawName,
          cpf: cpfCol >= 0 ? formatCpf(row[cpfCol] || '') : '',
          role: roleCol >= 0 ? (row[roleCol] || '').trim() : '',
          sector: sectorCol >= 0 ? (row[sectorCol] || '').trim() || 'ATMOSPHERE' : 'ATMOSPHERE',
          admissionDate: admISO,
          lastExamDate: examISO || admISO,
          expirationDate: expISO,
          clinicName: clinicCol >= 0 ? (row[clinicCol] || '').trim() : '',
          situation,
        });
      }

      if (entries.length === 0) {
        notify('warning', 'Nenhum colaborador válido encontrado no arquivo.');
        return;
      }

      const res = await apiFetch<{ ok: boolean; created: number; updated: number }>(
        '/api/aso/sync-cadastro',
        {
          method: 'POST',
          body: JSON.stringify({ worksiteId: effectiveSiteId, entries }),
        }
      );
      await refresh();
      notify('success', `Importação concluída: ${res.created} novo(s) e ${res.updated} atualizado(s).`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao importar arquivo ASO.');
    } finally {
      setImportingFile(false);
    }
  };

  // Clean export buckets: Vencidos (sem agendamento), Agendados, Em Dia
  const exportBuckets = useMemo(() => {
    const active = enrichedRecords
      .filter(({ rec }) => rec.situation !== 'desligado')
      .sort((a, b) => {
        if (a.status.priorityOrder !== b.status.priorityOrder) {
          return a.status.priorityOrder - b.status.priorityOrder;
        }
        return a.rec.workerName.localeCompare(b.rec.workerName, 'pt-BR', { sensitivity: 'base' });
      });

    const vencidos = active.filter(({ rec, status }) => !hasScheduledExam(rec) && status.level === 'vencido');
    const agendados = active
      .filter(({ rec }) => hasScheduledExam(rec))
      .sort((a, b) => (a.rec.scheduledDate || '').localeCompare(b.rec.scheduledDate || ''));
    const emDia = active.filter(
      ({ rec, status }) =>
        !hasScheduledExam(rec) &&
        (status.level === 'em_dia' ||
          status.level === 'proximo' ||
          status.level === 'atencao' ||
          status.level === 'critico')
    );
    return { active, vencidos, agendados, emDia };
  }, [enrichedRecords]);

  // Spreadsheet generation lives strictly inside Export
  const handleExportExcel = (scope: 'completo' | 'vencidos' | 'agendados' | 'em_dia') => {
    const headerCells: StyledExcelCell[] = [
      { value: 'Matrícula', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Nome do Colaborador', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'left' },
      { value: 'CPF', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Cargo', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'left' },
      { value: 'Setor / Obra', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Admissão', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Tipo ASO', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Último Exame', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Vencimento', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Status / Alerta', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Agendamento Clínica', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Clínica / Obs.', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'left' },
    ];
    const colWidths = [11, 34, 16, 20, 15, 13, 16, 13, 13, 28, 16, 28];

    const toRows = (items: typeof enrichedRecords): StyledExcelCell[][] =>
      items.map(({ rec, status }) => [
        { value: rec.matricula || '—', align: 'center' },
        { value: rec.workerName, bold: true },
        { value: rec.cpf || '—', align: 'center' },
        { value: rec.role || '—' },
        { value: rec.sector || activeSite?.name || 'ATMOSPHERE', align: 'center' },
        { value: rec.admissionDate ? formatDateBR(rec.admissionDate) : '—', align: 'center' },
        { value: ASO_EXAM_TYPE_LABELS[rec.examType] || rec.examType, align: 'center' },
        { value: rec.lastExamDate ? formatDateBR(rec.lastExamDate) : '—', align: 'center' },
        { value: rec.expirationDate ? formatDateBR(rec.expirationDate) : '—', align: 'center', bold: true },
        {
          value: hasScheduledExam(rec)
            ? `Agendado (${formatDateBR(rec.scheduledDate)})`
            : status.label,
          bgHex: hasScheduledExam(rec) ? '#DBEAFE' : status.excelBgHex,
          textHex: hasScheduledExam(rec) ? '#1E3A8A' : status.excelTextHex,
          bold: true,
          align: 'center',
        },
        { value: rec.scheduledDate ? formatDateBR(rec.scheduledDate) : '—', align: 'center' },
        { value: [rec.clinicName, rec.notes].filter(Boolean).join(' · ') },
      ]);

    if (scope === 'vencidos') {
      if (exportBuckets.vencidos.length === 0) {
        notify('info', 'Nenhum colaborador com ASO vencido sem agendamento para exportar.');
        return;
      }
      exportStyledAsoWorkbook({
        worksiteCode: activeSite?.code || 'ATMOSPHERE',
        fileTag: 'Vencidos',
        sheetName: 'ASO Vencidos',
        headerCells,
        dataRows: toRows(exportBuckets.vencidos),
        colWidths,
      });
      notify(
        'success',
        `Planilha de ASOs Vencidos (${exportBuckets.vencidos.length} colaborador(es)) exportada.`
      );
      return;
    }

    if (scope === 'agendados') {
      if (exportBuckets.agendados.length === 0) {
        notify('info', 'Nenhum colaborador com exame agendado na clínica para exportar.');
        return;
      }
      exportStyledAsoWorkbook({
        worksiteCode: activeSite?.code || 'ATMOSPHERE',
        fileTag: 'Agendados',
        sheetName: 'ASO Agendados',
        headerCells,
        dataRows: toRows(exportBuckets.agendados),
        colWidths,
      });
      notify(
        'success',
        `Planilha de ASOs Agendados (${exportBuckets.agendados.length} colaborador(es)) exportada.`
      );
      return;
    }

    if (scope === 'em_dia') {
      if (exportBuckets.emDia.length === 0) {
        notify('info', 'Nenhum colaborador com ASO em dia para exportar.');
        return;
      }
      exportStyledAsoWorkbook({
        worksiteCode: activeSite?.code || 'ATMOSPHERE',
        fileTag: 'Em_Dia',
        sheetName: 'ASO Em Dia',
        headerCells,
        dataRows: toRows(exportBuckets.emDia),
        colWidths,
      });
      notify(
        'success',
        `Planilha de ASOs Em Dia (${exportBuckets.emDia.length} colaborador(es)) exportada.`
      );
      return;
    }

    // Completo: organized tabs (Vencidos, Agendados, Em Dia, Todos)
    exportStyledAsoWorkbook({
      worksiteCode: activeSite?.code || 'ATMOSPHERE',
      fileTag: 'Completo',
      headerCells,
      dataRows: toRows(exportBuckets.active),
      colWidths,
      sheets: [
        {
          name: `Vencidos (${exportBuckets.vencidos.length})`,
          headerCells,
          dataRows: toRows(exportBuckets.vencidos),
          colWidths,
        },
        {
          name: `Agendados (${exportBuckets.agendados.length})`,
          headerCells,
          dataRows: toRows(exportBuckets.agendados),
          colWidths,
        },
        {
          name: `Em Dia (${exportBuckets.emDia.length})`,
          headerCells,
          dataRows: toRows(exportBuckets.emDia),
          colWidths,
        },
        {
          name: `Todos (${exportBuckets.active.length})`,
          headerCells,
          dataRows: toRows(exportBuckets.active),
          colWidths,
        },
      ],
    });
    notify(
      'success',
      `Planilha completa exportada: Vencidos (${exportBuckets.vencidos.length}), Agendados (${exportBuckets.agendados.length}) e Em Dia (${exportBuckets.emDia.length}).`
    );
  };

  const handlePrintWithScope = (scope: 'atual' | 'vencidos' | 'agendados' | 'em_dia') => {
    setPrintScope(scope);
    setExportMenuOpen(false);
    setTimeout(() => window.print(), 120);
  };

  const printRecords = useMemo(() => {
    if (printScope === 'vencidos') return exportBuckets.vencidos;
    if (printScope === 'agendados') return exportBuckets.agendados;
    if (printScope === 'em_dia') return exportBuckets.emDia;
    return filteredRecords;
  }, [printScope, exportBuckets, filteredRecords]);

  const printTitleSuffix =
    printScope === 'vencidos'
      ? 'Somente Vencidos (Sem Agendamento)'
      : printScope === 'agendados'
        ? 'Exames Agendados na Clínica'
        : printScope === 'em_dia'
          ? 'Somente Em Dia'
          : 'Geral';

  const handleCopyClinicList = async () => {
    const urgent = enrichedRecords
      .filter(
        ({ rec, status }) =>
          rec.situation !== 'desligado' &&
          !hasScheduledExam(rec) &&
          (status.level === 'vencido' || status.level === 'critico' || status.level === 'atencao')
      )
      .sort((a, b) => (a.status.daysRemaining ?? -9999) - (b.status.daysRemaining ?? -9999));

    if (urgent.length === 0) {
      notify(
        'info',
        counters.agendados > 0
          ? 'Todos os colaboradores pendentes já estão com exame agendado na clínica.'
          : 'Nenhum colaborador com ASO vencido ou vencendo nos próximos 30 dias.'
      );
      return;
    }

    const lines = [
      `*SOLICITAÇÃO DE AGENDAMENTO DE ASO PERIÓDICO — ${activeSite?.name || 'ATMOSPHERE'}*`,
      `Data de referência: ${formatDateBR(referenceToday)}`,
      `Total para agendar na clínica: ${urgent.length} colaborador(es)`,
      '',
      ...urgent.map(({ rec, status }, i) => {
        const expStr = rec.expirationDate ? formatDateBR(rec.expirationDate) : 'Sem data';
        return `${i + 1}. ${rec.workerName} | CPF: ${rec.cpf || '—'} | ${rec.role || '—'} | Venc.: ${expStr} (${status.shortLabel})`;
      }),
    ];

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      notify('success', `Lista de ${urgent.length} colaborador(es) copiada para enviar à clínica!`);
    } catch {
      notify('error', 'Não foi possível copiar automaticamente.');
    }
  };

  const openCreateModal = () => {
    setEditingRecord(null);
    setForm({
      ...EMPTY_FORM,
      sector: activeSite?.name || 'ATMOSPHERE',
    });
    setModalOpen(true);
  };

  const openEditModal = (rec: AsoRecord) => {
    setEditingRecord(rec);
    setForm({
      matricula: rec.matricula || '',
      workerName: rec.workerName,
      cpf: rec.cpf || '',
      role: rec.role || '',
      sector: rec.sector || 'ATMOSPHERE',
      admissionDate: rec.admissionDate || '',
      examType: rec.examType,
      lastExamDate: rec.lastExamDate || '',
      validityMonths: rec.validityMonths || 12,
      expirationDate: rec.expirationDate || '',
      clinicName: rec.clinicName || '',
      scheduledDate: rec.scheduledDate || '',
      situation: rec.situation,
      notes: rec.notes || '',
    });
    setModalOpen(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveSiteId) {
      notify('error', 'Selecione uma obra ativa.');
      return;
    }
    if (!form.workerName.trim()) {
      notify('error', 'Informe o nome do colaborador.');
      return;
    }
    setSavingForm(true);
    try {
      const payload = {
        ...form,
        cpf: formatCpf(form.cpf),
        validityMonths: Number(form.validityMonths) || 12,
      };
      if (editingRecord) {
        await apiFetch(`/api/aso/${editingRecord.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('success', `ASO de ${form.workerName} atualizado.`);
      } else {
        await apiFetch('/api/aso', {
          method: 'POST',
          body: JSON.stringify({ ...payload, worksiteId: effectiveSiteId }),
        });
        notify('success', `ASO de ${form.workerName} cadastrado.`);
      }
      setModalOpen(false);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao salvar registro de ASO.');
    } finally {
      setSavingForm(false);
    }
  };

  const handleDeleteRecord = async (rec: AsoRecord) => {
    try {
      await apiFetch(`/api/aso/${rec.id}`, { method: 'DELETE' });
      notify('success', `Registro de ${rec.workerName} removido.`);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao remover registro.');
    }
  };

  const openRenewModal = (rec: AsoRecord) => {
    setRenewTarget(rec);
    setRenewDate(todayISO());
    setRenewType('periodico');
    setRenewValidity(rec.validityMonths || 12);
    setRenewClinic(rec.clinicName || '');
    setRenewNotes('');
  };

  const handleConfirmRenew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewTarget) return;
    setSavingForm(true);
    try {
      await apiFetch(`/api/aso/${renewTarget.id}/renew`, {
        method: 'POST',
        body: JSON.stringify({
          examType: renewType,
          lastExamDate: renewDate,
          validityMonths: renewValidity,
          clinicName: renewClinic,
          notes: renewNotes,
        }),
      });
      notify(
        'success',
        `ASO renovado para ${renewTarget.workerName}! Próximo vencimento: ${formatDateBR(
          addMonthsISO(renewDate, renewValidity)
        )}.`
      );
      setRenewTarget(null);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao renovar ASO.');
    } finally {
      setSavingForm(false);
    }
  };

  const openScheduleModal = (rec: AsoRecord) => {
    setScheduleTarget(rec);
    setScheduleDate(rec.scheduledDate || todayISO());
    setScheduleClinic(rec.clinicName || '');
  };

  const handleConfirmSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleTarget) return;
    setSavingForm(true);
    try {
      await apiFetch(`/api/aso/${scheduleTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          scheduledDate: scheduleDate,
          clinicName: scheduleClinic,
        }),
      });
      notify(
        'success',
        `Exame agendado para ${scheduleTarget.workerName} em ${formatDateBR(scheduleDate)} — movido para a lista de Agendados.`
      );
      setScheduleTarget(null);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao salvar agendamento.');
    } finally {
      setSavingForm(false);
    }
  };

  const handleClearSchedule = async (rec: AsoRecord) => {
    setSavingForm(true);
    try {
      await apiFetch(`/api/aso/${rec.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ scheduledDate: '' }),
      });
      notify('info', `Agendamento de ${rec.workerName} cancelado — retornou à fila de alertas.`);
      setScheduleTarget(null);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao cancelar agendamento.');
    } finally {
      setSavingForm(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Clean Header with Single Primary Action + Export Menu */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 no-print">
        <div>
          <p className="text-xs text-zinc-500">
            {activeSite ? `${activeSite.code} · ${activeSite.name}` : 'Selecione uma obra'} · Saúde Ocupacional (NR-7) · Base da tabela de Controle de ASO
          </p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-zinc-900">
            Saúde Ocupacional (ASO)
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Export / Import Menu — spreadsheets live strictly here */}
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              onClick={() => setExportMenuOpen((v) => !v)}
              className="min-h-[40px] inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-zinc-500" />
              <span>Exportar</span>
              <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
            </button>

            {exportMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-72 rounded-xl border border-zinc-200 bg-white shadow-lg py-1.5 z-40">
                <div className="px-3.5 py-1.5 text-[11px] font-semibold text-zinc-400">
                  Planilhas Excel (.xlsx)
                </div>
                <button
                  type="button"
                  disabled={exportBuckets.vencidos.length === 0}
                  onClick={() => {
                    setExportMenuOpen(false);
                    handleExportExcel('vencidos');
                  }}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-zinc-50 flex items-center justify-between gap-2 disabled:opacity-40 cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <FileSpreadsheet className="w-4 h-4 text-red-600 shrink-0" />
                    <span className="truncate">
                      <span className="block font-semibold text-zinc-900">Somente Vencidos</span>
                      <span className="block text-[11px] text-zinc-500">Para agendar na clínica</span>
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-xs font-semibold text-red-600 shrink-0">
                    {exportBuckets.vencidos.length}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={exportBuckets.agendados.length === 0}
                  onClick={() => {
                    setExportMenuOpen(false);
                    handleExportExcel('agendados');
                  }}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-zinc-50 flex items-center justify-between gap-2 disabled:opacity-40 cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <FileSpreadsheet className="w-4 h-4 text-sky-700 shrink-0" />
                    <span className="truncate">
                      <span className="block font-semibold text-zinc-900">Somente Agendados</span>
                      <span className="block text-[11px] text-zinc-500">Com data marcada na clínica</span>
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-xs font-semibold text-sky-700 shrink-0">
                    {exportBuckets.agendados.length}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={exportBuckets.emDia.length === 0}
                  onClick={() => {
                    setExportMenuOpen(false);
                    handleExportExcel('em_dia');
                  }}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-zinc-50 flex items-center justify-between gap-2 disabled:opacity-40 cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span className="truncate">
                      <span className="block font-semibold text-zinc-900">Somente Em Dia</span>
                      <span className="block text-[11px] text-zinc-500">Exames vigentes na obra</span>
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-xs font-semibold text-emerald-700 shrink-0">
                    {exportBuckets.emDia.length}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={exportBuckets.active.length === 0}
                  onClick={() => {
                    setExportMenuOpen(false);
                    handleExportExcel('completo');
                  }}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-zinc-50 flex items-center justify-between gap-2 disabled:opacity-40 cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <FileSpreadsheet className="w-4 h-4 text-zinc-700 shrink-0" />
                    <span className="truncate">
                      <span className="block font-semibold text-zinc-900">Completo (Vencidos + Agendados + Em Dia)</span>
                      <span className="block text-[11px] text-zinc-500">Excel com abas separadas</span>
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-xs font-semibold text-zinc-600 shrink-0">
                    {exportBuckets.active.length}
                  </span>
                </button>

                <div className="my-1.5 border-t border-zinc-100" />
                <div className="px-3.5 py-1 text-[11px] font-semibold text-zinc-400">
                  PDF & Envio Rápido
                </div>
                <button
                  type="button"
                  disabled={exportBuckets.vencidos.length === 0}
                  onClick={() => handlePrintWithScope('vencidos')}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                >
                  <Printer className="w-4 h-4 text-red-600 shrink-0" />
                  <span className="font-medium text-zinc-800">Imprimir / PDF — Vencidos ({exportBuckets.vencidos.length})</span>
                </button>
                <button
                  type="button"
                  disabled={exportBuckets.agendados.length === 0}
                  onClick={() => handlePrintWithScope('agendados')}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                >
                  <Printer className="w-4 h-4 text-sky-700 shrink-0" />
                  <span className="font-medium text-zinc-800">Imprimir / PDF — Agendados ({exportBuckets.agendados.length})</span>
                </button>
                <button
                  type="button"
                  disabled={exportBuckets.emDia.length === 0}
                  onClick={() => handlePrintWithScope('em_dia')}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                >
                  <Printer className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="font-medium text-zinc-800">Imprimir / PDF — Em Dia ({exportBuckets.emDia.length})</span>
                </button>
                <button
                  type="button"
                  disabled={filteredRecords.length === 0}
                  onClick={() => handlePrintWithScope('atual')}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                >
                  <Printer className="w-4 h-4 text-zinc-500 shrink-0" />
                  <span className="font-medium text-zinc-800">Imprimir / PDF — Lista Atual ({filteredRecords.length})</span>
                </button>
                <button
                  type="button"
                  disabled={counters.vencidos + counters.vencendo30 === 0}
                  onClick={() => {
                    setExportMenuOpen(false);
                    void handleCopyClinicList();
                  }}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                >
                  <Copy className="w-4 h-4 text-zinc-500 shrink-0" />
                  <span className="font-medium text-zinc-800">Copiar Lista p/ Clínica (WhatsApp)</span>
                </button>

                <div className="my-1.5 border-t border-zinc-100" />
                <button
                  type="button"
                  disabled={syncingCadastro || !effectiveSiteId}
                  onClick={() => {
                    setExportMenuOpen(false);
                    void handleSyncAsoControlSheet();
                  }}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 text-zinc-600 shrink-0 ${syncingCadastro ? 'animate-spin' : ''}`} />
                  <div>
                    <div className="font-semibold text-zinc-900">
                      {syncingCadastro
                        ? 'Sincronizando...'
                        : `Sincronizar Tabela ASO (${ATMOSPHERE_ASO_CONTROL.length})`}
                    </div>
                    <div className="text-[11px] text-zinc-500">Mantém somente a tabela oficial</div>
                  </div>
                </button>
                <button
                  type="button"
                  disabled={importingFile || !effectiveSiteId}
                  onClick={() => {
                    setExportMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-zinc-50 flex items-center gap-2.5 disabled:opacity-40 cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-amber-700 shrink-0" />
                  <div>
                    <div className="font-semibold text-zinc-900">
                      {importingFile ? 'Importando...' : 'Importar Planilha (.xlsx / .csv)'}
                    </div>
                    <div className="text-[11px] text-zinc-500">Atualiza datas sem duplicar</div>
                  </div>
                </button>
              </div>
            )}
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.csv"
            onChange={handleImportSpreadsheet}
            className="hidden"
          />

          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Novo ASO</span>
          </button>
        </div>
      </div>

      {/* One-Click Atmosphere Controle ASOs Sync Banner */}
      {effectiveSiteId && controlLoadedCount < ATMOSPHERE_ASO_CONTROL.length && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 no-print">
          <div className="flex items-start gap-3">
            <Stethoscope className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-zinc-800">
              <div className="font-semibold text-zinc-900">
                Tabela de Controle de ASOs Atmosphere ({ATMOSPHERE_ASO_CONTROL.length} colaboradores) disponível
              </div>
              <p className="text-zinc-600 mt-0.5">
                {controlLoadedCount} de {ATMOSPHERE_ASO_CONTROL.length} carregados. Sincroniza somente os colaboradores da planilha oficial de Controle de ASOs com suas datas de exame periódico e vencimento.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={syncingCadastro}
            onClick={() => void handleSyncAsoControlSheet()}
            className="min-h-[40px] inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-amber-400" />
            <span>
              {syncingCadastro
                ? 'Sincronizando...'
                : `Sincronizar ${ATMOSPHERE_ASO_CONTROL.length} Exames ASO`}
            </span>
          </button>
        </div>
      )}

      {/* Urgent Action Alert Bar */}
      {(counters.vencidos > 0 || counters.vencendo30 > 0) && (
        <div className="rounded-xl border border-red-200 bg-red-50/60 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2.5 text-xs text-red-950">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            <span>
              <strong>Agendamento necessário na clínica:</strong>{' '}
              {counters.vencidos > 0 && (
                <span>
                  <strong>{counters.vencidos}</strong> vencido(s)
                </span>
              )}
              {counters.vencidos > 0 && counters.vencendo30 > 0 && ' e '}
              {counters.vencendo30 > 0 && (
                <span>
                  <strong>{counters.vencendo30}</strong> vencendo nos próximos 30 dias
                </span>
              )}
              .
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyClinicList()}
              className="text-xs font-semibold text-zinc-700 hover:text-zinc-900 whitespace-nowrap cursor-pointer"
            >
              Copiar lista p/ clínica
            </button>
            <span className="text-red-200" aria-hidden="true">|</span>
            <button
              type="button"
              onClick={() => setFilterTab(counters.vencidos > 0 ? 'vencidos' : 'vencendo30')}
              className="text-xs font-semibold text-red-700 hover:text-red-900 whitespace-nowrap cursor-pointer"
            >
              Filtrar urgentes
            </button>
          </div>
        </div>
      )}

      {/* Scheduled Exams Quick Strip */}
      {counters.agendados > 0 && (
        <div className="rounded-xl border border-sky-200 bg-sky-50/60 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 no-print">
          <div className="flex items-center gap-2.5 text-xs text-sky-950">
            <CalendarClock className="w-4 h-4 text-sky-700 shrink-0" />
            <span>
              <strong>{counters.agendados} colaborador(es) com exame já agendado na clínica</strong> — já removidos da fila de avisos de agendamento.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setFilterTab('agendados')}
            className="text-xs font-semibold text-sky-800 hover:text-sky-950 whitespace-nowrap cursor-pointer self-start sm:self-auto"
          >
            Ver Agendados ({counters.agendados})
          </button>
        </div>
      )}

      {/* Unified Flat Metric Filter Strip */}
      <div className="rounded-xl border border-zinc-200 bg-white grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 divide-y sm:divide-y-0 sm:divide-x divide-zinc-200/80 overflow-hidden no-print">
        {(
          [
            {
              id: 'todos' as FilterTab,
              label: 'Monitorados',
              count: counters.total,
              sub: `${exportBuckets.emDia.length} em dia`,
              valueCls: 'text-zinc-900',
            },
            {
              id: 'vencidos' as FilterTab,
              label: 'Vencidos',
              count: counters.vencidos,
              sub: 'Agendar clínica',
              valueCls: counters.vencidos > 0 ? 'text-red-600' : 'text-zinc-900',
            },
            {
              id: 'vencendo30' as FilterTab,
              label: 'Até 30 dias',
              count: counters.vencendo30,
              sub: 'Agendar clínica',
              valueCls: counters.vencendo30 > 0 ? 'text-orange-600' : 'text-zinc-900',
            },
            {
              id: 'agendados' as FilterTab,
              label: 'Agendados',
              count: counters.agendados,
              sub: 'Data marcada',
              valueCls: counters.agendados > 0 ? 'text-sky-700' : 'text-zinc-900',
            },
            {
              id: 'proximo60' as FilterTab,
              label: '31 a 60 dias',
              count: counters.proximo60,
              sub: 'Em dia · programar',
              valueCls: counters.proximo60 > 0 ? 'text-sky-700' : 'text-zinc-900',
            },
            {
              id: 'em_dia' as FilterTab,
              label: 'Em Dia',
              count: counters.emDia,
              sub: 'Acima de 60 dias',
              valueCls: 'text-emerald-700',
            },
            {
              id: 'sem_data' as FilterTab,
              label: 'Sem Data',
              count: counters.semData,
              sub: 'Completar exame',
              valueCls: counters.semData > 0 ? 'text-amber-700' : 'text-zinc-500',
            },
          ] as const
        ).map((card) => {
          const active = filterTab === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => setFilterTab(card.id)}
              className={`text-left px-4 py-3.5 transition-colors cursor-pointer ${
                active ? 'bg-amber-50/70 ring-2 ring-inset ring-amber-500' : 'hover:bg-zinc-50'
              }`}
            >
              <div className="text-xs text-zinc-500 truncate">{card.label}</div>
              <div className={`mt-1 text-2xl font-bold font-mono tabular-nums ${card.valueCls}`}>
                {card.count}
              </div>
              <div className="text-[11px] text-zinc-500 truncate">{card.sub}</div>
            </button>
          );
        })}
      </div>

      {/* Main Clean Operational List (Zero Spreadsheet Grid!) */}
      <section className="rounded-xl border border-zinc-200 bg-white overflow-hidden no-print">
        {/* Search & Sort Header */}
        <div className="px-5 py-3.5 bg-zinc-50/70 border-b border-zinc-100 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar colaborador por nome, CPF, matrícula, cargo ou clínica..."
              className="w-full min-h-[38px] rounded-lg border border-zinc-200 bg-white pl-8 pr-3 text-xs text-zinc-900 focus:border-amber-600 focus:outline-none"
            />
          </div>

          <select
            value={towerFilter}
            onChange={(e) => setTowerFilter(e.target.value)}
            aria-label="Filtrar por torre"
            className="min-h-[38px] rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700"
          >
            {towerFilterOptions.map((tw) => (
              <option key={tw} value={tw}>
                {tw === 'Todas' ? 'Todas as Torres' : tw}
              </option>
            ))}
          </select>

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            aria-label="Filtrar por cargo"
            className="min-h-[38px] rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700"
          >
            <option value="todas">Todos os Cargos</option>
            {roleOptions.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>

          <select
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
            aria-label="Ordenar lista"
            className="min-h-[38px] rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700"
          >
            <option value="urgencia">Mais urgentes primeiro</option>
            <option value="vencimento">Data de vencimento</option>
            <option value="nome">Ordem alfabética</option>
          </select>
        </div>

        {filteredRecords.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Stethoscope className="w-8 h-8 text-zinc-300 mx-auto" />
            <p className="text-sm text-zinc-500">
              {siteRecords.length === 0
                ? 'Nenhum colaborador cadastrado no controle de ASO ainda.'
                : 'Nenhum colaborador encontrado com o filtro selecionado.'}
            </p>
            {siteRecords.length === 0 && effectiveSiteId && (
              <button
                type="button"
                disabled={syncingCadastro}
                onClick={() => void handleSyncAsoControlSheet()}
                className="min-h-[40px] inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                <span>Sincronizar {ATMOSPHERE_ASO_CONTROL.length} Exames ASO</span>
              </button>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {filteredRecords.map(({ rec, status, towerLabel }) => {
              const bar = getValidityBarMeta(status.level, status.daysRemaining, rec.validityMonths);
              const statusTextCls = getStatusTextClass(status.level);

              return (
                <li
                  key={rec.id}
                  className="px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-zinc-50/70 transition-colors"
                >
                  {/* Left: Employee Identity & Unboxed Metadata */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-sm font-semibold text-zinc-900">
                        {rec.workerName}
                      </span>
                      {towerLabel && (
                        <span className="text-xs font-semibold text-amber-700">
                          · {towerLabel}
                        </span>
                      )}
                      {rec.situation !== 'ativo' && (
                        <span className="text-xs text-zinc-500">
                          · {rec.situation === 'afastado' ? 'Afastado' : 'Desligado'}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500">
                      <span>{rec.role || 'Sem cargo'}</span>
                      {rec.matricula && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[11px]">Matr. {rec.matricula}</span>
                        </>
                      )}
                      {rec.cpf && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[11px] tabular-nums">{rec.cpf}</span>
                        </>
                      )}
                      {rec.admissionDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Adm. {formatDateBR(rec.admissionDate)}</span>
                        </>
                      )}
                    </div>
                    {(rec.scheduledDate || rec.clinicName) && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-sky-800">
                        {rec.scheduledDate && (
                          <span className="inline-flex items-center gap-1 font-semibold">
                            <CalendarClock className="w-3.5 h-3.5 shrink-0 text-sky-600" />
                            Exame agendado para {formatDateBR(rec.scheduledDate)}
                          </span>
                        )}
                        {rec.clinicName && (
                          <span className="text-zinc-600">
                            {rec.scheduledDate ? '· ' : ''}
                            {rec.clinicName}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Center: Exam Validity & Progress Indicator (Zero Pills!) */}
                  <div className="lg:w-64 shrink-0 space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span
                        className={`font-semibold ${
                          hasScheduledExam(rec) ? 'text-sky-700' : statusTextCls
                        }`}
                      >
                        {hasScheduledExam(rec)
                          ? `Agendado · ${formatDateBR(rec.scheduledDate)}`
                          : status.label}
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-zinc-900">
                        {rec.expirationDate ? formatDateBR(rec.expirationDate) : '—'}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-zinc-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          hasScheduledExam(rec) ? 'bg-sky-500' : bar.barCls
                        }`}
                        style={{ width: `${bar.pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-zinc-500">
                      <span>{ASO_EXAM_TYPE_LABELS[rec.examType] || rec.examType}</span>
                      <span className="font-mono tabular-nums">
                        Último: {rec.lastExamDate ? formatDateBR(rec.lastExamDate) : '—'}
                      </span>
                    </div>
                  </div>

                  {/* Right: Clean Operational Actions */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openScheduleModal(rec)}
                      className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border px-3 text-xs font-medium cursor-pointer whitespace-nowrap ${
                        hasScheduledExam(rec)
                          ? 'border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100'
                          : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 hover:border-zinc-300'
                      }`}
                    >
                      <CalendarClock
                        className={`w-3.5 h-3.5 ${
                          hasScheduledExam(rec) ? 'text-sky-600' : 'text-zinc-500'
                        }`}
                      />
                      <span>{hasScheduledExam(rec) ? 'Reagendar' : 'Agendar'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openRenewModal(rec)}
                      className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-medium text-white hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Renovar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(rec)}
                      title="Editar dados"
                      aria-label={`Editar ASO de ${rec.workerName}`}
                      className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-zinc-200 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* ============================================================
          PRINT-ONLY OFFICIAL ASO REPORT (HIDDEN ON SCREEN)
          ============================================================ */}
      <article className="hidden print:block print-full print-portrait-a4 bg-white text-zinc-900 space-y-3">
        <div className="border-b-2 border-zinc-900 pb-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
            AVA CONSTRUÇÕES · SAÚDE OCUPACIONAL (NR-7)
          </div>
          <div className="flex items-baseline justify-between mt-0.5">
            <h2 className="text-base font-bold text-zinc-900">
              Relatório de ASO ({printTitleSuffix}) — {activeSite?.name || 'ATMOSPHERE'}
            </h2>
            <span className="text-xs font-mono">
              Ref.: {formatDateBR(referenceToday)} · {printRecords.length} colaborador(es)
            </span>
          </div>
        </div>

        <table className="w-full text-left text-[9px] border-collapse">
          <thead>
            <tr className="bg-[#1E3A5F] text-white font-bold">
              <th className="border border-zinc-400 px-1.5 py-1 text-center">Matr.</th>
              <th className="border border-zinc-400 px-1.5 py-1">Colaborador</th>
              <th className="border border-zinc-400 px-1.5 py-1">CPF</th>
              <th className="border border-zinc-400 px-1.5 py-1">Cargo</th>
              <th className="border border-zinc-400 px-1.5 py-1 text-center">Último ASO</th>
              <th className="border border-zinc-400 px-1.5 py-1 text-center">Vencimento</th>
              <th className="border border-zinc-400 px-1.5 py-1">Status</th>
              <th className="border border-zinc-400 px-1.5 py-1">Clínica / Agend.</th>
            </tr>
          </thead>
          <tbody>
            {printRecords.map(({ rec, status }) => (
              <tr key={rec.id}>
                <td className="border border-zinc-300 px-1.5 py-1 text-center font-mono">{rec.matricula || '—'}</td>
                <td className="border border-zinc-300 px-1.5 py-1 font-medium">{rec.workerName}</td>
                <td className="border border-zinc-300 px-1.5 py-1 font-mono">{rec.cpf || '—'}</td>
                <td className="border border-zinc-300 px-1.5 py-1">{rec.role || '—'}</td>
                <td className="border border-zinc-300 px-1.5 py-1 text-center font-mono">
                  {rec.lastExamDate ? formatDateBR(rec.lastExamDate) : '—'}
                </td>
                <td className="border border-zinc-300 px-1.5 py-1 text-center font-mono font-bold">
                  {rec.expirationDate ? formatDateBR(rec.expirationDate) : '—'}
                </td>
                <td className="border border-zinc-300 px-1.5 py-1 font-semibold">{status.label}</td>
                <td className="border border-zinc-300 px-1.5 py-1">
                  {[rec.scheduledDate ? formatDateBR(rec.scheduledDate) : '', rec.clinicName]
                    .filter(Boolean)
                    .join(' · ') || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </article>

      {/* Modal: Create / Edit ASO Record */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-xl border border-zinc-200 shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-zinc-100 flex items-center justify-between">
              <h2 className="text-base font-bold text-zinc-900">
                {editingRecord ? `Editar ASO — ${editingRecord.workerName}` : 'Novo Registro de ASO'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveForm} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-zinc-700 mb-1">
                    Nome do Colaborador *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.workerName}
                    onChange={(e) => setForm({ ...form, workerName: e.target.value })}
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-3"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Matrícula</label>
                  <input
                    type="text"
                    value={form.matricula}
                    onChange={(e) => setForm({ ...form, matricula: e.target.value })}
                    placeholder="Ex: 3043 ou PJ"
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-3 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">CPF</label>
                  <input
                    type="text"
                    value={form.cpf}
                    onChange={(e) => setForm({ ...form, cpf: e.target.value })}
                    placeholder="000.000.000-00"
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-3 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Cargo</label>
                  <input
                    type="text"
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value })}
                    placeholder="Carpinteiro, Armador..."
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-3"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Data de Admissão</label>
                  <input
                    type="date"
                    value={form.admissionDate}
                    onChange={(e) => {
                      const nextAdm = e.target.value;
                      setForm((prev) => {
                        const base = prev.lastExamDate || nextAdm;
                        return {
                          ...prev,
                          admissionDate: nextAdm,
                          lastExamDate: prev.lastExamDate || nextAdm,
                          expirationDate: base ? addMonthsISO(base, prev.validityMonths) : prev.expirationDate,
                        };
                      });
                    }}
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-3 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-zinc-100">
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Tipo de Exame</label>
                  <select
                    value={form.examType}
                    onChange={(e) => setForm({ ...form, examType: e.target.value as AsoExamType })}
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-2.5 bg-white"
                  >
                    {(Object.keys(ASO_EXAM_TYPE_LABELS) as AsoExamType[]).map((k) => (
                      <option key={k} value={k}>
                        {ASO_EXAM_TYPE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Data do Último ASO</label>
                  <input
                    type="date"
                    value={form.lastExamDate}
                    onChange={(e) => {
                      const dt = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        lastExamDate: dt,
                        expirationDate: dt ? addMonthsISO(dt, prev.validityMonths) : '',
                      }));
                    }}
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-2.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Validade</label>
                  <select
                    value={form.validityMonths}
                    onChange={(e) => {
                      const months = Number(e.target.value) || 12;
                      setForm((prev) => ({
                        ...prev,
                        validityMonths: months,
                        expirationDate: prev.lastExamDate
                          ? addMonthsISO(prev.lastExamDate, months)
                          : prev.expirationDate,
                      }));
                    }}
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-2.5 bg-white"
                  >
                    <option value={6}>6 meses</option>
                    <option value={12}>12 meses (Padrão)</option>
                    <option value={24}>24 meses</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Vencimento do ASO</label>
                  <input
                    type="date"
                    value={form.expirationDate}
                    onChange={(e) => setForm({ ...form, expirationDate: e.target.value })}
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-2.5 font-mono font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Clínica</label>
                  <input
                    type="text"
                    value={form.clinicName}
                    onChange={(e) => setForm({ ...form, clinicName: e.target.value })}
                    placeholder="Nome da clínica ocupacional"
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-3"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Agendado para</label>
                  <input
                    type="date"
                    value={form.scheduledDate}
                    onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })}
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-3 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Situação</label>
                  <select
                    value={form.situation}
                    onChange={(e) =>
                      setForm({ ...form, situation: e.target.value as 'ativo' | 'afastado' | 'desligado' })
                    }
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-2.5 bg-white"
                  >
                    <option value="ativo">Ativo</option>
                    <option value="afastado">Afastado</option>
                    <option value="desligado">Desligado</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Observações</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Exames complementares (NR-35 trabalho em altura, audiometria, espirometria...)"
                  className="w-full rounded-lg border border-zinc-300 p-2.5"
                />
              </div>

              <div className="pt-3 border-t border-zinc-100 flex items-center justify-between gap-3">
                {editingRecord ? (
                  <button
                    type="button"
                    onClick={() => {
                      const target = editingRecord;
                      setModalOpen(false);
                      void handleDeleteRecord(target);
                    }}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Excluir</span>
                  </button>
                ) : (
                  <div />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="min-h-[38px] rounded-lg border border-zinc-300 px-4 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingForm}
                    className="min-h-[38px] rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                  >
                    {savingForm ? 'Salvando...' : 'Salvar ASO'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Quick Renew ASO */}
      {renewTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-xl border border-zinc-200 shadow-2xl w-full max-w-md">
            <div className="px-5 py-4 border-b border-zinc-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <h2 className="text-sm font-bold text-zinc-900">Renovar ASO Realizado</h2>
              </div>
              <button
                type="button"
                onClick={() => setRenewTarget(null)}
                className="p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmRenew} className="p-5 space-y-3.5 text-xs">
              <div className="rounded-lg bg-zinc-50 border border-zinc-200 p-3">
                <div className="font-bold text-zinc-900">{renewTarget.workerName}</div>
                <div className="text-zinc-500 mt-0.5">
                  CPF: {renewTarget.cpf || '—'} · {renewTarget.role || '—'}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Data do Novo Exame *</label>
                  <input
                    type="date"
                    required
                    value={renewDate}
                    onChange={(e) => setRenewDate(e.target.value)}
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-2.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Validade</label>
                  <select
                    value={renewValidity}
                    onChange={(e) => setRenewValidity(Number(e.target.value) || 12)}
                    className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-2.5 bg-white"
                  >
                    <option value={6}>6 meses</option>
                    <option value={12}>12 meses</option>
                    <option value={24}>24 meses</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Tipo de ASO</label>
                <select
                  value={renewType}
                  onChange={(e) => setRenewType(e.target.value as AsoExamType)}
                  className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-2.5 bg-white"
                >
                  {(Object.keys(ASO_EXAM_TYPE_LABELS) as AsoExamType[]).map((k) => (
                    <option key={k} value={k}>
                      {ASO_EXAM_TYPE_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Clínica</label>
                <input
                  type="text"
                  value={renewClinic}
                  onChange={(e) => setRenewClinic(e.target.value)}
                  placeholder="Nome da clínica onde realizou"
                  className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-3"
                />
              </div>

              <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-emerald-900">
                Novo vencimento automático:{' '}
                <strong className="font-mono">
                  {formatDateBR(addMonthsISO(renewDate, renewValidity))}
                </strong>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRenewTarget(null)}
                  className="min-h-[38px] rounded-lg border border-zinc-300 px-4 font-semibold text-zinc-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingForm}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                >
                  <ClipboardCheck className="w-4 h-4" />
                  <span>{savingForm ? 'Salvando...' : 'Confirmar Renovação'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Quick Schedule Clinic Visit */}
      {scheduleTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-xl border border-zinc-200 shadow-2xl w-full max-w-md">
            <div className="px-5 py-4 border-b border-zinc-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-amber-600" />
                <h2 className="text-sm font-bold text-zinc-900">Agendar Exame na Clínica</h2>
              </div>
              <button
                type="button"
                onClick={() => setScheduleTarget(null)}
                className="p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmSchedule} className="p-5 space-y-3.5 text-xs">
              <div className="rounded-lg bg-zinc-50 border border-zinc-200 p-3">
                <div className="font-bold text-zinc-900">{scheduleTarget.workerName}</div>
                <div className="text-zinc-500 mt-0.5">
                  CPF: {scheduleTarget.cpf || '—'} · Vencimento:{' '}
                  {scheduleTarget.expirationDate ? formatDateBR(scheduleTarget.expirationDate) : 'Sem data'}
                </div>
              </div>

              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Data Agendada na Clínica *</label>
                <input
                  type="date"
                  required
                  value={scheduleDate}
                  onChange={(e) => setScheduleDate(e.target.value)}
                  className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-3 font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Nome da Clínica</label>
                <input
                  type="text"
                  value={scheduleClinic}
                  onChange={(e) => setScheduleClinic(e.target.value)}
                  placeholder="Ex: Clínica Medicina do Trabalho..."
                  className="w-full min-h-[38px] rounded-lg border border-zinc-300 px-3"
                />
              </div>

              <div className="pt-2 flex items-center justify-between gap-2">
                {scheduleTarget.scheduledDate ? (
                  <button
                    type="button"
                    disabled={savingForm}
                    onClick={() => void handleClearSchedule(scheduleTarget)}
                    className="min-h-[38px] rounded-lg border border-red-200 px-3 font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                  >
                    Remover data
                  </button>
                ) : (
                  <div />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setScheduleTarget(null)}
                    className="min-h-[38px] rounded-lg border border-zinc-300 px-4 font-semibold text-zinc-700 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingForm}
                    className="min-h-[38px] rounded-lg bg-amber-600 px-4 font-semibold text-white hover:bg-amber-700 cursor-pointer"
                  >
                    {savingForm ? 'Salvando...' : 'Salvar Agendamento'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
