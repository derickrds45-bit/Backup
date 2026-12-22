import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  ListPlus,
  MapPin,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAvaData } from '../context/AvaDataContext';
import { formatCpf } from '../data/asoRoster';
import {
  collectDynamicTowerFilters,
  collectDynamicTowers,
  extractTeamTower,
  formatCombinedTowerLabel,
  getConsecutiveTowerPairs,
  matchesTeamTowerFilter,
  normalizeTowerLabel,
  parseTeamTowers,
  replaceTeamTowers,
  type TeamTowerFilter,
} from '../data/teamRoster';
import { apiFetch, todayISO } from '../lib/api';
import { exportTeamListsPdf, type PrintableTeamSheet } from '../lib/teamRosterPdf';
import type { Team, Worker } from '../types/ava';

const hasValidCpf = (doc?: string | null): boolean =>
  (doc || '').replace(/\D/g, '').length === 11;

const INITIAL_TOWER_SPECIALTY_PRESETS = [
  'Equipe Geral',
  'Armação',
  'Forma / Carpintaria',
  'Alvenaria',
  'Serventes',
];

export const TeamsWorkersView: React.FC = () => {
  const { data, selectedWorksiteId, refresh, notify } = useAvaData();
  const [tab, setTab] = useState<'workers' | 'towers' | 'teams'>('workers');
  const [search, setSearch] = useState('');
  const [towerFilter, setTowerFilter] = useState<TeamTowerFilter | 'sem_equipe' | 'sem_cpf'>('Todas');
  const [assigningWorkerId, setAssigningWorkerId] = useState<number | null>(null);
  const [expandedTeams, setExpandedTeams] = useState<Record<number, boolean>>({});

  // Batch selection for editing workers' towers/teams
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<number[]>([]);
  const [batchTargetTower, setBatchTargetTower] = useState('');
  const [batchTargetTeamId, setBatchTargetTeamId] = useState('');
  const [applyingBatch, setApplyingBatch] = useState(false);

  // Worker form state
  const [showWorkerForm, setShowWorkerForm] = useState(false);
  const [editingWorkerId, setEditingWorkerId] = useState<number | null>(null);
  const [workerFormTower, setWorkerFormTower] = useState('');
  const [workerForm, setWorkerForm] = useState({
    fullName: '',
    role: 'Pedreiro',
    document: '',
    phone: '',
    worksiteId: selectedWorksiteId ? String(selectedWorksiteId) : '',
    teamId: '',
    hireDate: todayISO(),
    status: 'ativo' as Worker['status'],
  });

  // Team form state (create + edit with towers)
  const [showTeamForm, setShowTeamForm] = useState(false);
  const [editingTeamId, setEditingTeamId] = useState<number | null>(null);
  const [teamFormTowers, setTeamFormTowers] = useState<string[]>([]);
  const [teamFormNewTower, setTeamFormNewTower] = useState('');
  const [teamForm, setTeamForm] = useState({
    worksiteId: selectedWorksiteId ? String(selectedWorksiteId) : '',
    name: '',
    leaderName: '',
    specialty: 'Alvenaria e Estrutura',
  });

  // Quick modal: link towers to an existing encarregado team
  const [towerLinkTeam, setTowerLinkTeam] = useState<Team | null>(null);
  const [towerLinkSelection, setTowerLinkSelection] = useState<string[]>([]);
  const [towerLinkNewInput, setTowerLinkNewInput] = useState('');

  // New Tower form state
  const [showTowerForm, setShowTowerForm] = useState(false);
  const [towerForm, setTowerForm] = useState({
    worksiteId: selectedWorksiteId ? String(selectedWorksiteId) : '',
    towerName: '',
    leaderName: '',
    customSpecialty: '',
  });
  const [towerFormSpecialties, setTowerFormSpecialties] = useState<string[]>([]);
  const [towerFormAssignTeamIds, setTowerFormAssignTeamIds] = useState<number[]>([]);

  // Edit Tower modal (rename + assign/unassign encarregado teams)
  const [editingTower, setEditingTower] = useState<{
    originalName: string;
    worksiteId: number;
  } | null>(null);
  const [editTowerName, setEditTowerName] = useState('');
  const [editTowerTeamIds, setEditTowerTeamIds] = useState<number[]>([]);

  // Bulk worker import state
  const [showBulkWorkers, setShowBulkWorkers] = useState(false);
  const [bulkWorkersText, setBulkWorkersText] = useState('');
  const [bulkDefaultRole, setBulkDefaultRole] = useState('Pedreiro');
  const [bulkWorksiteId, setBulkWorksiteId] = useState(
    selectedWorksiteId ? String(selectedWorksiteId) : ''
  );
  const [bulkTeamId, setBulkTeamId] = useState('');

  const [saving, setSaving] = useState(false);
  const [showAsoSyncModal, setShowAsoSyncModal] = useState(false);
  const [syncingAso, setSyncingAso] = useState(false);
  const [printSheets, setPrintSheets] = useState<PrintableTeamSheet[]>([]);

  const worksites = data?.worksites ?? [];
  const teams = useMemo(
    () =>
      (data?.teams ?? [])
        .filter((t) => (selectedWorksiteId ? t.worksiteId === selectedWorksiteId : true))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })),
    [data?.teams, selectedWorksiteId]
  );
  const worksiteMap = useMemo(() => new Map(worksites.map((s) => [s.id, s])), [worksites]);
  const teamMap = useMemo(() => new Map((data?.teams ?? []).map((t) => [t.id, t])), [data?.teams]);

  const normText = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

  const siteWorkersSorted = useMemo(() => {
    return (data?.workers ?? [])
      .filter((w) => (selectedWorksiteId ? w.worksiteId === selectedWorksiteId : true))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'pt-BR', { sensitivity: 'base' }));
  }, [data?.workers, selectedWorksiteId]);

  const workersByTeamId = useMemo(() => {
    const map = new Map<number, Worker[]>();
    for (const w of siteWorkersSorted) {
      if (w.teamId != null) {
        const list = map.get(w.teamId);
        if (list) list.push(w);
        else map.set(w.teamId, [w]);
      }
    }
    return map;
  }, [siteWorkersSorted]);

  const dynamicTowers = useMemo(() => collectDynamicTowers(teams), [teams]);
  const dynamicConsecutivePairs = useMemo(
    () => getConsecutiveTowerPairs(dynamicTowers),
    [dynamicTowers]
  );
  const dynamicTowerFilters = useMemo(() => collectDynamicTowerFilters(teams), [teams]);

  const encodeTowerOption = (towersList: string[]): string => towersList.join('||');
  const decodeTowerOption = (value: string): string[] =>
    value
      ? value
          .split('||')
          .map((v) => v.trim())
          .filter(Boolean)
      : [];

  const unassignedWorkers = useMemo(
    () => siteWorkersSorted.filter((w) => !w.teamId || !teamMap.has(w.teamId)),
    [siteWorkersSorted, teamMap]
  );

  const missingCpfWorkers = useMemo(
    () => siteWorkersSorted.filter((w) => !hasValidCpf(w.document)),
    [siteWorkersSorted]
  );

  const towerSummaries = useMemo(() => {
    return dynamicTowers.map((towerName) => {
      const linkedTeams = teams.filter((t) =>
        parseTeamTowers(t).some((tw) => tw.toLowerCase() === towerName.toLowerCase())
      );
      const uniqueWorkerIds = new Set<number>();
      for (const t of linkedTeams) {
        for (const m of workersByTeamId.get(t.id) ?? []) {
          uniqueWorkerIds.add(m.id);
        }
      }
      const fallbackSiteId =
        selectedWorksiteId ?? linkedTeams[0]?.worksiteId ?? worksites[0]?.id ?? null;
      return {
        name: towerName,
        teams: linkedTeams,
        workerCount: uniqueWorkerIds.size,
        worksiteId: fallbackSiteId,
      };
    });
  }, [dynamicTowers, teams, workersByTeamId, selectedWorksiteId, worksites]);

  const filteredTowers = useMemo(() => {
    const q = normText(search.trim());
    const effectiveTower: TeamTowerFilter =
      towerFilter === 'sem_equipe' || towerFilter === 'sem_cpf' ? 'Todas' : towerFilter;
    return towerSummaries.filter((tw) => {
      if (!matchesTeamTowerFilter(tw.name, effectiveTower)) return false;
      if (!q) return true;
      if (normText(tw.name).includes(q)) return true;
      return tw.teams.some(
        (t) =>
          normText(t.name).includes(q) ||
          normText(t.leaderName || '').includes(q) ||
          normText(t.specialty).includes(q)
      );
    });
  }, [towerSummaries, towerFilter, search]);

  const workers = useMemo(() => {
    const q = normText(search.trim());
    const qDigits = search.replace(/\D/g, '');
    return siteWorkersSorted.filter((w) => {
      const team = w.teamId ? teamMap.get(w.teamId) : undefined;
      const towerLabel = team ? extractTeamTower(team) : 'Sem torre';
      if (towerFilter === 'sem_equipe') {
        if (team) return false;
      } else if (towerFilter === 'sem_cpf') {
        if (hasValidCpf(w.document)) return false;
      } else if (!matchesTeamTowerFilter(extractTeamTower(team), towerFilter)) {
        return false;
      }
      if (!q) return true;
      const docDigits = (w.document || '').replace(/\D/g, '');
      return (
        normText(w.fullName).includes(q) ||
        normText(w.role).includes(q) ||
        normText(w.document || '').includes(q) ||
        (qDigits.length >= 3 && docDigits.includes(qDigits)) ||
        normText(team?.name || 'sem equipe').includes(q) ||
        normText(towerLabel).includes(q)
      );
    });
  }, [siteWorkersSorted, search, towerFilter, teamMap]);

  const filteredTeams = useMemo(() => {
    const q = normText(search.trim());
    const effectiveTower: TeamTowerFilter =
      towerFilter === 'sem_equipe' || towerFilter === 'sem_cpf' ? 'Todas' : towerFilter;
    return teams.filter((t) => {
      const towerLabel = extractTeamTower(t);
      if (!matchesTeamTowerFilter(towerLabel, effectiveTower)) return false;
      if (!q) return true;
      if (
        normText(t.name).includes(q) ||
        normText(t.specialty).includes(q) ||
        normText(t.leaderName || '').includes(q) ||
        normText(towerLabel).includes(q)
      ) {
        return true;
      }
      const members = workersByTeamId.get(t.id) ?? [];
      return members.some((m) => normText(m.fullName).includes(q) || normText(m.role).includes(q));
    });
  }, [teams, towerFilter, search, workersByTeamId]);

  const findBestTeamForTowers = (
    role: string,
    targetTowers: string[],
    candidateTeams: Team[]
  ): Team | null => {
    if (targetTowers.length === 0) return null;
    const exactMatching = candidateTeams.filter((t) => {
      const parsed = parseTeamTowers(t);
      return (
        parsed.length === targetTowers.length &&
        targetTowers.every((tw) => parsed.some((p) => p.toLowerCase() === tw.toLowerCase()))
      );
    });
    if (exactMatching.length === 0) return null;

    const normRole = normText(role);
    if (targetTowers.length === 1 && targetTowers[0].toLowerCase() === 'adm / obra') {
      return exactMatching[0];
    }

    const roleMatched = exactMatching.filter((t) => {
      const text = normText(`${t.name} ${t.specialty}`);
      if (normRole.includes('armad') || normRole.includes('arma')) return text.includes('arma');
      if (normRole.includes('carpint')) {
        return text.includes('carpint') || (text.includes('forma') && !text.includes('servent'));
      }
      if (normRole.includes('servent')) return text.includes('servent') || text.includes('apoio');
      if (normRole.includes('pedreir')) return text.includes('alven') || text.includes('pedreir');
      if (normRole.includes('mestre') || normRole.includes('encarreg') || normRole.includes('enc.')) {
        return text.includes('adm') || text.includes('lider');
      }
      return text.includes('geral') || text.includes('equipe');
    });

    if (roleMatched.length > 0) {
      return roleMatched.find((t) => Boolean(t.leaderName?.trim())) ?? roleMatched[0];
    }
    if (
      exactMatching.length === 1 &&
      targetTowers.length === 1 &&
      (targetTowers[0].toLowerCase() === 'serra' ||
        normText(`${exactMatching[0].name} ${exactMatching[0].specialty}`).includes('geral'))
    ) {
      return exactMatching[0];
    }
    return null;
  };

  const allTeamsExpanded =
    filteredTeams.length > 0 && filteredTeams.every((t) => Boolean(expandedTeams[t.id]));

  const toggleTeamExpanded = (teamId: number) => {
    setExpandedTeams((prev) => ({ ...prev, [teamId]: !prev[teamId] }));
  };

  const toggleAllTeams = () => {
    if (allTeamsExpanded) {
      setExpandedTeams({});
    } else {
      const next: Record<number, boolean> = {};
      for (const t of filteredTeams) next[t.id] = true;
      setExpandedTeams(next);
    }
  };

  const openNewWorker = () => {
    setEditingWorkerId(null);
    setWorkerFormTower('');
    setWorkerForm({
      fullName: '',
      role: 'Pedreiro',
      document: '',
      phone: '',
      worksiteId: selectedWorksiteId ? String(selectedWorksiteId) : String(worksites[0]?.id || ''),
      teamId: '',
      hireDate: todayISO(),
      status: 'ativo',
    });
    setShowWorkerForm(true);
  };

  const openEditWorker = (w: Worker) => {
    const currentTeam = w.teamId ? teamMap.get(w.teamId) : undefined;
    const currentTowers = currentTeam ? parseTeamTowers(currentTeam) : [];
    const siteTeams = (data?.teams ?? []).filter(
      (t) => !w.worksiteId || t.worksiteId === w.worksiteId
    );
    const sitePairs = getConsecutiveTowerPairs(collectDynamicTowers(siteTeams));
    let initialTowerValue = '';
    if (currentTowers.length === 1) {
      initialTowerValue = currentTowers[0];
    } else if (currentTowers.length === 2) {
      const matchedPair = sitePairs.find((p) =>
        p.towers.every((pt) => currentTowers.some((ct) => ct.toLowerCase() === pt.toLowerCase()))
      );
      if (matchedPair) {
        initialTowerValue = encodeTowerOption(matchedPair.towers);
      }
    }
    setEditingWorkerId(w.id);
    setWorkerFormTower(initialTowerValue);
    setWorkerForm({
      fullName: w.fullName,
      role: w.role,
      document: w.document || '',
      phone: w.phone || '',
      worksiteId: w.worksiteId ? String(w.worksiteId) : '',
      teamId: w.teamId ? String(w.teamId) : '',
      hireDate: w.hireDate || '',
      status: w.status,
    });
    setShowWorkerForm(true);
  };

  const saveWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workerForm.fullName.trim() || !workerForm.role.trim()) {
      notify('error', 'Informe o nome e a função do funcionário.');
      return;
    }
    setSaving(true);
    try {
      const rawDoc = workerForm.document.trim();
      const chosenTowers = decodeTowerOption(workerFormTower);
      const payload = {
        fullName: workerForm.fullName.trim(),
        role: workerForm.role.trim(),
        document: hasValidCpf(rawDoc) ? formatCpf(rawDoc) : rawDoc,
        phone: workerForm.phone.trim(),
        worksiteId: workerForm.worksiteId ? Number(workerForm.worksiteId) : null,
        teamId: workerForm.teamId ? Number(workerForm.teamId) : null,
        dailyRate: 0,
        hourlyRate: 0,
        hireDate: workerForm.hireDate,
        status: workerForm.status,
      };
      let savedWorkerId: number;
      if (editingWorkerId) {
        const updated = await apiFetch<Worker>(`/api/workers/${editingWorkerId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        savedWorkerId = updated.id;
      } else {
        const created = await apiFetch<Worker>('/api/workers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        savedWorkerId = created.id;
      }

      if (chosenTowers.length > 0 && !payload.teamId) {
        await apiFetch('/api/workers/assign-towers', {
          method: 'POST',
          body: JSON.stringify({
            workerIds: [savedWorkerId],
            towers: chosenTowers,
            worksiteId: payload.worksiteId ?? selectedWorksiteId ?? undefined,
          }),
        });
      }

      notify('success', editingWorkerId ? 'Funcionário atualizado.' : 'Funcionário cadastrado.');
      setShowWorkerForm(false);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao salvar funcionário.');
    } finally {
      setSaving(false);
    }
  };

  const deleteWorker = async (id: number) => {
    try {
      await apiFetch(`/api/workers/${id}`, { method: 'DELETE' });
      setSelectedWorkerIds((prev) => prev.filter((wid) => wid !== id));
      notify('success', 'Funcionário removido.');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Não foi possível remover.');
    }
  };

  const quickAssignTeam = async (worker: Worker, nextTeamIdRaw: string) => {
    const nextTeamId = nextTeamIdRaw ? Number(nextTeamIdRaw) : null;
    if ((worker.teamId ?? null) === nextTeamId) return;
    const targetTeam = nextTeamId ? teamMap.get(nextTeamId) : undefined;
    setAssigningWorkerId(worker.id);
    try {
      await apiFetch(`/api/workers/${worker.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          teamId: nextTeamId,
          ...(targetTeam && !worker.worksiteId ? { worksiteId: targetTeam.worksiteId } : {}),
        }),
      });
      notify(
        'success',
        nextTeamId
          ? `${worker.fullName} vinculado(a) a ${targetTeam ? targetTeam.name : 'equipe'}.`
          : `${worker.fullName} movido(a) para Sem equipe / Sem torre.`
      );
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao vincular equipe.');
    } finally {
      setAssigningWorkerId(null);
    }
  };

  const quickAssignTower = async (worker: Worker, nextTowerValue: string) => {
    if (nextTowerValue === '__current__') return;
    const targetTowers = decodeTowerOption(nextTowerValue);
    setAssigningWorkerId(worker.id);
    try {
      const res = await apiFetch<{ ok: boolean; towerLabel: string }>('/api/workers/assign-towers', {
        method: 'POST',
        body: JSON.stringify({
          workerIds: [worker.id],
          towers: targetTowers,
          worksiteId: worker.worksiteId ?? selectedWorksiteId ?? undefined,
        }),
      });
      notify(
        'success',
        targetTowers.length > 0
          ? `${worker.fullName} alocado(a) em ${res.towerLabel}.`
          : `${worker.fullName} movido(a) para Sem torre / Sem equipe.`
      );
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao alterar torre do funcionário.');
    } finally {
      setAssigningWorkerId(null);
    }
  };

  const toggleWorkerSelected = (workerId: number) => {
    setSelectedWorkerIds((prev) =>
      prev.includes(workerId) ? prev.filter((id) => id !== workerId) : [...prev, workerId]
    );
  };

  const allVisibleWorkersSelected =
    workers.length > 0 && workers.every((w) => selectedWorkerIds.includes(w.id));

  const toggleSelectAllVisibleWorkers = () => {
    if (allVisibleWorkersSelected) {
      const visibleSet = new Set(workers.map((w) => w.id));
      setSelectedWorkerIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedWorkerIds((prev) => Array.from(new Set([...prev, ...workers.map((w) => w.id)])));
    }
  };

  const batchCandidateTeams = useMemo(() => {
    if (!batchTargetTower || batchTargetTower === '__unassign__') return teams;
    const chosenTowers = decodeTowerOption(batchTargetTower);
    return teams.filter((t) => {
      const parsed = parseTeamTowers(t);
      return chosenTowers.every((ct) => parsed.some((p) => p.toLowerCase() === ct.toLowerCase()));
    });
  }, [teams, batchTargetTower]);

  const applyBatchTowerOrTeam = async () => {
    if (selectedWorkerIds.length === 0) return;
    if (!batchTargetTower && !batchTargetTeamId) {
      notify('error', 'Escolha uma torre ou equipe de destino.');
      return;
    }
    setApplyingBatch(true);
    try {
      if (batchTargetTower === '__unassign__') {
        await apiFetch('/api/workers/bulk-team', {
          method: 'POST',
          body: JSON.stringify({ workerIds: selectedWorkerIds, teamId: null }),
        });
        notify(
          'success',
          `${selectedWorkerIds.length} funcionário(s) movido(s) para Sem torre / Sem equipe.`
        );
      } else if (batchTargetTeamId) {
        const targetTeam = teamMap.get(Number(batchTargetTeamId));
        await apiFetch('/api/workers/bulk-team', {
          method: 'POST',
          body: JSON.stringify({
            workerIds: selectedWorkerIds,
            teamId: Number(batchTargetTeamId),
            worksiteId: targetTeam?.worksiteId ?? undefined,
          }),
        });
        notify(
          'success',
          `${selectedWorkerIds.length} funcionário(s) atualizado(s) para ${targetTeam?.name || 'a equipe selecionada'}.`
        );
      } else {
        const chosenTowers = decodeTowerOption(batchTargetTower);
        const res = await apiFetch<{
          ok: boolean;
          updatedCount: number;
          towerLabel: string;
        }>('/api/workers/assign-towers', {
          method: 'POST',
          body: JSON.stringify({
            workerIds: selectedWorkerIds,
            towers: chosenTowers,
            worksiteId: selectedWorksiteId ?? undefined,
          }),
        });
        notify(
          'success',
          `${res.updatedCount} funcionário(s) movido(s) para ${res.towerLabel}.`
        );
      }
      setSelectedWorkerIds([]);
      setBatchTargetTower('');
      setBatchTargetTeamId('');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao atualizar funcionários em lote.');
    } finally {
      setApplyingBatch(false);
    }
  };

  const openNewTeam = (presetTower?: string) => {
    setEditingTeamId(null);
    setTeamForm({
      worksiteId: selectedWorksiteId ? String(selectedWorksiteId) : String(worksites[0]?.id || ''),
      name: '',
      leaderName: '',
      specialty: 'Armação',
    });
    setTeamFormTowers(presetTower ? [presetTower] : []);
    setTeamFormNewTower('');
    setShowTowerForm(false);
    setShowTeamForm(true);
    setTab('teams');
  };

  const openEditTeam = (t: Team) => {
    const stripped = replaceTeamTowers({ name: t.name, specialty: t.specialty }, []);
    setEditingTeamId(t.id);
    setTeamForm({
      worksiteId: String(t.worksiteId),
      name: stripped.name,
      leaderName: t.leaderName || '',
      specialty: stripped.specialty,
    });
    setTeamFormTowers(parseTeamTowers(t));
    setTeamFormNewTower('');
    setShowTowerForm(false);
    setShowTeamForm(true);
    setTab('teams');
  };

  const toggleTeamFormTower = (tower: string) => {
    setTeamFormTowers((prev) =>
      prev.some((t) => t.toLowerCase() === tower.toLowerCase())
        ? prev.filter((t) => t.toLowerCase() !== tower.toLowerCase())
        : [...prev, tower]
    );
  };

  const addCustomTowerToTeamForm = () => {
    const norm = normalizeTowerLabel(teamFormNewTower);
    if (!norm) return;
    if (!teamFormTowers.some((t) => t.toLowerCase() === norm.toLowerCase())) {
      setTeamFormTowers((prev) => [...prev, norm]);
    }
    setTeamFormNewTower('');
  };

  const saveTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetSite = Number(teamForm.worksiteId || selectedWorksiteId || worksites[0]?.id);
    if (!targetSite) {
      notify('error', 'Cadastre uma obra antes de criar equipes.');
      return;
    }
    if (!teamForm.name.trim()) {
      notify('error', 'Informe o nome da equipe.');
      return;
    }
    setSaving(true);
    try {
      const pendingNew = normalizeTowerLabel(teamFormNewTower);
      const finalTowers = pendingNew
        ? Array.from(new Set([...teamFormTowers, pendingNew]))
        : teamFormTowers;

      const composed =
        finalTowers.length > 0
          ? replaceTeamTowers(
              { name: teamForm.name.trim(), specialty: teamForm.specialty.trim() || 'Obra Geral' },
              finalTowers
            )
          : {
              name: teamForm.name.trim(),
              specialty: teamForm.specialty.trim() || 'Obra Geral',
            };

      if (editingTeamId) {
        await apiFetch(`/api/teams/${editingTeamId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: composed.name,
            leaderName: teamForm.leaderName.trim(),
            specialty: composed.specialty,
          }),
        });
        notify('success', 'Equipe e torres atualizadas.');
      } else {
        await apiFetch('/api/teams', {
          method: 'POST',
          body: JSON.stringify({
            worksiteId: targetSite,
            name: composed.name,
            leaderName: teamForm.leaderName.trim(),
            specialty: composed.specialty,
          }),
        });
        notify('success', 'Equipe cadastrada.');
      }
      setShowTeamForm(false);
      setEditingTeamId(null);
      setTeamFormTowers([]);
      setTeamFormNewTower('');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao salvar equipe.');
    } finally {
      setSaving(false);
    }
  };

  const deleteTeam = async (id: number) => {
    try {
      await apiFetch(`/api/teams/${id}`, { method: 'DELETE' });
      notify('success', 'Equipe removida.');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao remover equipe.');
    }
  };

  const openTowerLinkModal = (team: Team) => {
    setTowerLinkTeam(team);
    setTowerLinkSelection(parseTeamTowers(team));
    setTowerLinkNewInput('');
  };

  const toggleTowerLinkItem = (tower: string) => {
    setTowerLinkSelection((prev) =>
      prev.some((t) => t.toLowerCase() === tower.toLowerCase())
        ? prev.filter((t) => t.toLowerCase() !== tower.toLowerCase())
        : [...prev, tower]
    );
  };

  const addCustomTowerToLinkModal = () => {
    const norm = normalizeTowerLabel(towerLinkNewInput);
    if (!norm) return;
    if (!towerLinkSelection.some((t) => t.toLowerCase() === norm.toLowerCase())) {
      setTowerLinkSelection((prev) => [...prev, norm]);
    }
    setTowerLinkNewInput('');
  };

  const saveTeamTowers = async () => {
    if (!towerLinkTeam) return;
    setSaving(true);
    try {
      const pendingNew = normalizeTowerLabel(towerLinkNewInput);
      const finalTowers = pendingNew
        ? Array.from(new Set([...towerLinkSelection, pendingNew]))
        : towerLinkSelection;

      await apiFetch(`/api/teams/${towerLinkTeam.id}/towers`, {
        method: 'PATCH',
        body: JSON.stringify({ towers: finalTowers }),
      });
      notify(
        'success',
        finalTowers.length > 0
          ? `Torres atualizadas para ${formatCombinedTowerLabel(finalTowers)}.`
          : 'Equipe desvinculada de torres específicas.'
      );
      setTowerLinkTeam(null);
      setTowerLinkNewInput('');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao vincular torres à equipe.');
    } finally {
      setSaving(false);
    }
  };

  const openNewTowerForm = () => {
    setTowerForm({
      worksiteId: selectedWorksiteId ? String(selectedWorksiteId) : String(worksites[0]?.id || ''),
      towerName: '',
      leaderName: '',
      customSpecialty: '',
    });
    setTowerFormSpecialties([]);
    setTowerFormAssignTeamIds([]);
    setShowTeamForm(false);
    setShowWorkerForm(false);
    setShowBulkWorkers(false);
    setShowTowerForm(true);
    setTab('towers');
  };

  const saveNewTower = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetSite = Number(towerForm.worksiteId || selectedWorksiteId || worksites[0]?.id);
    const normalized = normalizeTowerLabel(towerForm.towerName);
    if (!targetSite) {
      notify('error', 'Cadastre uma obra antes de criar torres.');
      return;
    }
    if (!normalized) {
      notify('error', 'Informe o nome ou código da torre (ex: Torre C).');
      return;
    }
    const specialties = [
      ...towerFormSpecialties,
      ...(towerForm.customSpecialty.trim() ? [towerForm.customSpecialty.trim()] : []),
    ];
    setSaving(true);
    try {
      const res = await apiFetch<{
        towerName: string;
        createdTeams: number;
        linkedTeams: number;
      }>('/api/towers', {
        method: 'POST',
        body: JSON.stringify({
          worksiteId: targetSite,
          towerName: normalized,
          specialties,
          leaderName: towerForm.leaderName.trim(),
          assignTeamIds: towerFormAssignTeamIds,
        }),
      });
      const parts: string[] = [];
      if (res.linkedTeams > 0) parts.push(`${res.linkedTeams} equipe(s) vinculada(s)`);
      if (res.createdTeams > 0) parts.push(`${res.createdTeams} nova(s) frente(s) criada(s)`);
      notify(
        'success',
        `${res.towerName} cadastrada${parts.length ? ` (${parts.join(' · ')})` : ''}.`
      );
      setShowTowerForm(false);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao cadastrar torre.');
    } finally {
      setSaving(false);
    }
  };

  const openEditTowerModal = (towerName: string, worksiteId: number, linkedTeams: Team[]) => {
    setEditingTower({ originalName: towerName, worksiteId });
    setEditTowerName(towerName);
    setEditTowerTeamIds(linkedTeams.map((t) => t.id));
  };

  const saveEditedTower = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTower) return;
    const normalizedNew = normalizeTowerLabel(editTowerName);
    if (!normalizedNew) {
      notify('error', 'Informe um nome válido para a torre.');
      return;
    }
    setSaving(true);
    try {
      const renamed = normalizedNew.toLowerCase() !== editingTower.originalName.toLowerCase();
      let activeTowerName = editingTower.originalName;
      if (renamed) {
        await apiFetch('/api/towers/rename', {
          method: 'PATCH',
          body: JSON.stringify({
            worksiteId: editingTower.worksiteId,
            oldTower: editingTower.originalName,
            newTower: normalizedNew,
          }),
        });
        activeTowerName = normalizedNew;
        if (towerFilter.toLowerCase() === editingTower.originalName.toLowerCase()) {
          setTowerFilter(normalizedNew);
        }
      }
      await apiFetch('/api/towers/teams', {
        method: 'PATCH',
        body: JSON.stringify({
          worksiteId: editingTower.worksiteId,
          towerName: activeTowerName,
          teamIds: editTowerTeamIds,
        }),
      });
      notify(
        'success',
        renamed
          ? `Torre renomeada para ${activeTowerName} e equipes atualizadas.`
          : `Equipes da ${activeTowerName} atualizadas.`
      );
      setEditingTower(null);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao salvar alterações da torre.');
    } finally {
      setSaving(false);
    }
  };

  const availableTeamsForForm = (data?.teams ?? []).filter((t) => {
    if (workerForm.worksiteId && t.worksiteId !== Number(workerForm.worksiteId)) return false;
    if (workerFormTower) {
      const chosen = decodeTowerOption(workerFormTower);
      const parsed = parseTeamTowers(t);
      return chosen.every((ct) => parsed.some((tw) => tw.toLowerCase() === ct.toLowerCase()));
    }
    return true;
  });

  const availableTowersForWorkerForm = useMemo(() => {
    const siteTeams = (data?.teams ?? []).filter(
      (t) => !workerForm.worksiteId || t.worksiteId === Number(workerForm.worksiteId)
    );
    return collectDynamicTowers(siteTeams);
  }, [data?.teams, workerForm.worksiteId]);

  const availablePairsForWorkerForm = useMemo(
    () => getConsecutiveTowerPairs(availableTowersForWorkerForm),
    [availableTowersForWorkerForm]
  );

  const teamsForTowerFormSite = useMemo(() => {
    const targetId = Number(towerForm.worksiteId || selectedWorksiteId || worksites[0]?.id || 0);
    return (data?.teams ?? [])
      .filter((t) => (!targetId ? true : t.worksiteId === targetId))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));
  }, [data?.teams, towerForm.worksiteId, selectedWorksiteId, worksites]);

  const teamsForEditTowerSite = useMemo(() => {
    if (!editingTower) return [];
    return (data?.teams ?? [])
      .filter((t) => t.worksiteId === editingTower.worksiteId)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));
  }, [data?.teams, editingTower]);

  const availableTeamsForBulk = (data?.teams ?? []).filter(
    (t) => !bulkWorksiteId || t.worksiteId === Number(bulkWorksiteId)
  );

  const parsedBulkWorkers = useMemo(() => {
    return bulkWorkersText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line
          .split(/[;|\t]| - /)
          .map((p) => p.trim())
          .filter(Boolean);
        const fullName = parts[0] || '';
        const role = parts[1] || bulkDefaultRole || 'Pedreiro';
        const document = parts[2] || '';
        return {
          fullName,
          role,
          document,
          dailyRate: 0,
          hourlyRate: 0,
        };
      })
      .filter((w) => w.fullName.length >= 2);
  }, [bulkWorkersText, bulkDefaultRole]);

  const saveBulkWorkers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedBulkWorkers.length === 0) {
      notify('error', 'Cole ao menos um nome de funcionário (1 por linha).');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ createdCount: number }>('/api/workers/bulk', {
        method: 'POST',
        body: JSON.stringify({
          worksiteId: bulkWorksiteId ? Number(bulkWorksiteId) : null,
          teamId: bulkTeamId ? Number(bulkTeamId) : null,
          hireDate: todayISO(),
          workers: parsedBulkWorkers,
        }),
      });
      notify('success', `${res.createdCount} funcionário(s) cadastrado(s) de uma vez.`);
      setShowBulkWorkers(false);
      setBulkWorkersText('');
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro na importação em lote.');
    } finally {
      setSaving(false);
    }
  };

  const handleSyncAsoCadastro = async () => {
    const targetSiteId = selectedWorksiteId ?? worksites[0]?.id ?? null;
    if (!targetSiteId) {
      notify('error', 'Selecione ou cadastre uma obra antes de sincronizar o ASO.');
      return;
    }
    setSyncingAso(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        totalCanonical: number;
        createdWorkers: number;
        updatedWorkers: number;
        mergedDuplicates: number;
        removedWorkers: number;
        releasedOpenCheckouts: number;
      }>('/api/workers/sync-aso-cadastro', {
        method: 'POST',
        body: JSON.stringify({ worksiteId: targetSiteId }),
      });
      const details: string[] = [];
      if (res.createdWorkers > 0) details.push(`${res.createdWorkers} cadastrado(s)`);
      if (res.updatedWorkers > 0) details.push(`${res.updatedWorkers} atualizado(s)`);
      if (res.mergedDuplicates > 0) details.push(`${res.mergedDuplicates} duplicado(s) unificado(s)`);
      if (res.removedWorkers > 0) details.push(`${res.removedWorkers} removido(s)`);
      if (res.releasedOpenCheckouts > 0) {
        details.push(`${res.releasedOpenCheckouts} ficha(s) de retirada liberada(s)`);
      }
      notify(
        'success',
        `Cadastro ASO sincronizado (${res.totalCanonical} oficiais)${details.length ? `: ${details.join(', ')}.` : '.'}`
      );
      setShowAsoSyncModal(false);
      await refresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao sincronizar Cadastro ASO.');
    } finally {
      setSyncingAso(false);
    }
  };

  const activeSiteName = useMemo(() => {
    if (selectedWorksiteId) {
      return worksiteMap.get(selectedWorksiteId)?.name || 'ATMOSPHERE';
    }
    return worksites[0]?.name || 'ATMOSPHERE';
  }, [selectedWorksiteId, worksiteMap, worksites]);

  const buildPrintableTeamSheets = (targetTeams: Team[]): PrintableTeamSheet[] => {
    return targetTeams.map((t) => {
      const members = workersByTeamId.get(t.id) ?? [];
      return {
        teamName: t.name,
        towerLabel: extractTeamTower(t),
        specialty: t.specialty,
        leaderName: t.leaderName || '',
        members: members.map((m) => ({
          fullName: m.fullName,
          role: m.role,
          cpf: hasValidCpf(m.document) ? formatCpf(m.document || '') : m.document || '—',
          statusLabel:
            m.status === 'ativo' ? 'Ativo' : m.status === 'afastado' ? 'Afastado' : 'Desligado',
        })),
      };
    });
  };

  const handlePrintTeams = (targetTeams: Team[]) => {
    if (targetTeams.length === 0) {
      notify('error', 'Nenhuma equipe selecionada para impressão.');
      return;
    }
    const sheets = buildPrintableTeamSheets(targetTeams);
    setPrintSheets(sheets);

    const styleId = 'ava-teams-portrait-print';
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
      setTimeout(cleanup, 3000);
    }, 120);
  };

  const handleDownloadTeamsPdf = (targetTeams: Team[], filenameHint?: string) => {
    if (targetTeams.length === 0) {
      notify('error', 'Nenhuma equipe disponível para exportar em PDF.');
      return;
    }
    try {
      const sheets = buildPrintableTeamSheets(targetTeams);
      const filename = exportTeamListsPdf({
        siteName: activeSiteName,
        filenameHint,
        sheets,
      });
      notify('success', `PDF exportado: ${filename}`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao gerar PDF das equipes.');
    }
  };

  return (
    <>
      <div className="space-y-6 no-print">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Funcionários, Torres e Equipes</h1>
          <p className="text-sm text-zinc-500">
            Cadastre torres, vincule equipes dos encarregados e organize o efetivo por torre e obra.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAsoSyncModal(true)}
            disabled={syncingAso || worksites.length === 0}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 text-amber-600 ${syncingAso ? 'animate-spin' : ''}`} />
            <span>Sincronizar ASO (118)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('workers');
              setBulkWorksiteId(
                selectedWorksiteId ? String(selectedWorksiteId) : String(worksites[0]?.id || '')
              );
              setShowBulkWorkers(true);
              setShowWorkerForm(false);
              setShowTowerForm(false);
            }}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ListPlus className="w-4 h-4 text-amber-600" />
            <span>Cadastrar em Lote</span>
          </button>
          <button
            type="button"
            onClick={openNewTowerForm}
            disabled={worksites.length === 0}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Building2 className="w-4 h-4 text-amber-600" />
            <span>Nova Torre / Área</span>
          </button>
          <button
            type="button"
            onClick={() => openNewTeam()}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Nova Equipe</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('workers');
              setShowBulkWorkers(false);
              setShowTowerForm(false);
              openNewWorker();
            }}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 text-sm font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Novo Funcionário</span>
          </button>
        </div>
      </div>

      {/* Segmented Switch + Tower Filter + Search */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-200/70 w-fit">
            <button
              type="button"
              onClick={() => setTab('workers')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                tab === 'workers' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
              }`}
            >
              Funcionários ({workers.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('towers');
                if (towerFilter === 'sem_equipe' || towerFilter === 'sem_cpf') setTowerFilter('Todas');
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                tab === 'towers' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
              }`}
            >
              Torres / Áreas ({filteredTowers.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('teams');
                if (towerFilter === 'sem_equipe' || towerFilter === 'sem_cpf') setTowerFilter('Todas');
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                tab === 'teams' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
              }`}
            >
              Equipes ({filteredTeams.length})
            </button>
          </div>

          <select
            value={towerFilter}
            onChange={(e) =>
              setTowerFilter(e.target.value as TeamTowerFilter | 'sem_equipe' | 'sem_cpf')
            }
            aria-label="Filtrar por torre ou equipe"
            className="min-h-[38px] rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 focus:border-amber-600 focus:outline-none cursor-pointer"
          >
            {dynamicTowerFilters.map((tf) => (
              <option key={tf} value={tf}>
                {tf === 'Todas' ? 'Todas as torres' : tf === 'Adm' ? 'Adm / Obra' : tf}
              </option>
            ))}
            {tab === 'workers' && (
              <>
                <option value="sem_equipe">
                  Sem equipe / Torre ({unassignedWorkers.length})
                </option>
                <option value="sem_cpf">
                  Sem CPF ({missingCpfWorkers.length})
                </option>
              </>
            )}
          </select>

          {tab === 'workers' && (
            <button
              type="button"
              onClick={() =>
                setTowerFilter((prev) => (prev === 'sem_equipe' ? 'Todas' : 'sem_equipe'))
              }
              className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                towerFilter === 'sem_equipe'
                  ? 'border-amber-500 bg-amber-50 text-amber-800'
                  : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
              }`}
            >
              <span>Sem equipe</span>
              <span
                className={`font-mono tabular-nums ${
                  towerFilter === 'sem_equipe'
                    ? 'text-amber-900'
                    : unassignedWorkers.length > 0
                      ? 'text-amber-700'
                      : 'text-zinc-400'
                }`}
              >
                ({unassignedWorkers.length})
              </span>
            </button>
          )}

          {tab === 'workers' && missingCpfWorkers.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setTowerFilter((prev) => (prev === 'sem_cpf' ? 'Todas' : 'sem_cpf'))
              }
              className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                towerFilter === 'sem_cpf'
                  ? 'border-red-500 bg-red-50 text-red-800'
                  : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
              }`}
            >
              <span>Sem CPF</span>
              <span className="font-mono tabular-nums text-red-700">
                ({missingCpfWorkers.length})
              </span>
            </button>
          )}

          {tab === 'teams' && filteredTeams.length > 0 && (
            <>
              <button
                type="button"
                onClick={toggleAllTeams}
                className="min-h-[38px] px-3 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50 transition-colors cursor-pointer"
              >
                {allTeamsExpanded ? 'Recolher todas' : 'Expandir todas'}
              </button>
              <button
                type="button"
                onClick={() => handlePrintTeams(filteredTeams)}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-lg border border-zinc-300 bg-white text-xs font-semibold text-zinc-800 hover:bg-zinc-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-amber-600" />
                <span>Imprimir Equipes ({filteredTeams.length})</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  handleDownloadTeamsPdf(
                    filteredTeams,
                    towerFilter !== 'Todas' ? towerFilter : activeSiteName
                  )
                }
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-lg bg-zinc-900 text-xs font-semibold text-white hover:bg-zinc-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar PDF</span>
              </button>
            </>
          )}
        </div>

        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              tab === 'workers'
                ? 'Buscar funcionário, torre, equipe ou função...'
                : tab === 'towers'
                  ? 'Buscar torre, encarregado ou frente...'
                  : 'Buscar equipe, torre, encarregado ou funcionário...'
            }
            className="w-full min-h-[40px] rounded-lg border border-zinc-200 bg-white pl-9 pr-3 text-sm focus:border-amber-600 focus:outline-none"
          />
        </div>
      </div>

      {/* Bulk Workers Import Form */}
      {showBulkWorkers && (
        <form onSubmit={saveBulkWorkers} className="rounded-xl border border-zinc-300 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
            <div>
              <h2 className="text-base font-semibold text-zinc-900">
                Cadastrar Lista de Funcionários de Uma Vez
              </h2>
              <p className="text-xs text-zinc-500">
                Cole os nomes (1 por linha). Você pode informar só o nome ou <code className="font-mono bg-zinc-100 px-1">Nome - Função</code> / <code className="font-mono bg-zinc-100 px-1">Nome; Função; Matrícula</code>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowBulkWorkers(false)}
              className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Obra Padrão</label>
              <select
                value={bulkWorksiteId}
                onChange={(e) => {
                  setBulkWorksiteId(e.target.value);
                  setBulkTeamId('');
                }}
                className="w-full min-h-[40px] rounded-lg border border-zinc-300 bg-white px-3 text-xs"
              >
                <option value="">Sem obra fixa</option>
                {worksites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Equipe Padrão</label>
              <select
                value={bulkTeamId}
                onChange={(e) => setBulkTeamId(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-zinc-300 bg-white px-3 text-xs"
              >
                <option value="">Sem equipe fixa</option>
                {availableTeamsForBulk.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Função Padrão</label>
              <input
                type="text"
                value={bulkDefaultRole}
                onChange={(e) => setBulkDefaultRole(e.target.value)}
                placeholder="Ex: Pedreiro / Servente"
                className="w-full min-h-[40px] rounded-lg border border-zinc-300 px-3 text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">
              Lista de Funcionários (1 por linha) *
            </label>
            <textarea
              rows={7}
              value={bulkWorkersText}
              onChange={(e) => setBulkWorkersText(e.target.value)}
              placeholder={`João Carlos da Silva - Pedreiro\nMarcos Antônio - Servente\nPedro Henrique - Armador\nLucas Oliveira`}
              className="w-full rounded-lg border border-zinc-300 p-3 text-xs font-mono focus:border-amber-600 focus:outline-none"
            />
          </div>

          {parsedBulkWorkers.length > 0 && (
            <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 max-h-40 overflow-y-auto">
              <div className="text-xs font-semibold text-zinc-800 mb-1.5">
                Prévia pronta para cadastro ({parsedBulkWorkers.length} funcionário(s)):
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 text-xs">
                {parsedBulkWorkers.map((w, idx) => (
                  <div key={idx} className="rounded bg-white border border-zinc-200 px-2.5 py-1.5">
                    <span className="font-semibold text-zinc-900">{w.fullName}</span>
                    <span className="text-zinc-500"> · {w.role}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowBulkWorkers(false)}
              className="min-h-[40px] rounded-lg border border-zinc-300 px-4 text-xs text-zinc-700 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving || parsedBulkWorkers.length === 0}
              className="min-h-[40px] rounded-lg bg-amber-600 px-5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40 cursor-pointer"
            >
              {saving
                ? 'Cadastrando...'
                : `Cadastrar ${parsedBulkWorkers.length} Funcionário(s)`}
            </button>
          </div>
        </form>
      )}

      {/* New Tower Form */}
      {showTowerForm && (
        <form onSubmit={saveNewTower} className="rounded-xl border border-zinc-300 bg-white p-6 space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
            <div>
              <h2 className="text-base font-semibold text-zinc-900">Cadastrar Nova Torre ou Área</h2>
              <p className="text-xs text-zinc-500">
                Crie uma torre ou área de produção (como Serra, Bloco ou Canteiro) e vincule às equipes dos encarregados.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowTowerForm(false)}
              className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Obra *</label>
              <select
                required
                value={towerForm.worksiteId}
                onChange={(e) => {
                  setTowerForm({ ...towerForm, worksiteId: e.target.value });
                  setTowerFormAssignTeamIds([]);
                }}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm focus:border-amber-600 focus:outline-none"
              >
                <option value="">Selecione a obra</option>
                {worksites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Nome ou Código da Torre / Área *
              </label>
              <input
                type="text"
                required
                value={towerForm.towerName}
                onChange={(e) => setTowerForm({ ...towerForm, towerName: e.target.value })}
                placeholder="Ex: Torre C, Serra, Bloco 1"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
              {towerForm.towerName.trim() && (
                <p className="mt-1 text-[11px] text-amber-700 font-medium">
                  Será registrada como: {normalizeTowerLabel(towerForm.towerName)}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Encarregado (para novas frentes)
              </label>
              <input
                type="text"
                value={towerForm.leaderName}
                onChange={(e) => setTowerForm({ ...towerForm, leaderName: e.target.value })}
                placeholder="Opcional — nome do responsável"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
          </div>

          {teamsForTowerFormSite.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-zinc-800">
                  Vincular às equipes dos encarregados já existentes (opcional)
                </label>
                <span className="text-[11px] text-zinc-500">
                  {towerFormAssignTeamIds.length} selecionada(s)
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto p-1">
                {teamsForTowerFormSite.map((t) => {
                  const checked = towerFormAssignTeamIds.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() =>
                        setTowerFormAssignTeamIds((prev) =>
                          prev.includes(t.id) ? prev.filter((id) => id !== t.id) : [...prev, t.id]
                        )
                      }
                      className={`text-left rounded-lg border px-3 py-2 text-xs transition-colors cursor-pointer ${
                        checked
                          ? 'border-amber-500 bg-amber-50 text-zinc-900'
                          : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold truncate">{t.name}</span>
                        {checked && <Check className="w-3.5 h-3.5 text-amber-700 shrink-0" />}
                      </div>
                      <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                        Enc: {t.leaderName || 'Não definido'} · {extractTeamTower(t)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-zinc-800">
              Criar novas frentes iniciais nesta torre (opcional)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {INITIAL_TOWER_SPECIALTY_PRESETS.map((spec) => {
                const active = towerFormSpecialties.includes(spec);
                return (
                  <button
                    key={spec}
                    type="button"
                    onClick={() =>
                      setTowerFormSpecialties((prev) =>
                        prev.includes(spec) ? prev.filter((s) => s !== spec) : [...prev, spec]
                      )
                    }
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'border-zinc-900 bg-zinc-900 text-white'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100'
                    }`}
                  >
                    {spec}
                  </button>
                );
              })}
              <input
                type="text"
                value={towerForm.customSpecialty}
                onChange={(e) => setTowerForm({ ...towerForm, customSpecialty: e.target.value })}
                placeholder="Outra frente (ex: Elétrica)..."
                className="min-h-[34px] rounded-lg border border-zinc-300 px-2.5 text-xs focus:border-amber-600 focus:outline-none"
              />
            </div>
            <p className="text-[11px] text-zinc-500">
              Se nenhuma equipe existente ou frente for marcada, será criada automaticamente uma equipe geral para a torre.
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowTowerForm(false)}
              className="min-h-[42px] rounded-lg border border-zinc-300 px-4 text-sm text-zinc-700 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] rounded-lg bg-amber-600 px-5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-40 cursor-pointer"
            >
              {saving ? 'Cadastrando...' : 'Cadastrar Torre'}
            </button>
          </div>
        </form>
      )}

      {/* Worker Form */}
      {showWorkerForm && (
        <form onSubmit={saveWorker} className="rounded-xl border border-zinc-300 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
            <h2 className="text-base font-semibold text-zinc-900">
              {editingWorkerId ? 'Editar Funcionário' : 'Cadastrar Funcionário'}
            </h2>
            <button
              type="button"
              onClick={() => setShowWorkerForm(false)}
              className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Nome Completo *</label>
              <input
                type="text"
                required
                value={workerForm.fullName}
                onChange={(e) => setWorkerForm({ ...workerForm, fullName: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Função / Cargo *</label>
              <input
                type="text"
                required
                list="roles-suggestions"
                value={workerForm.role}
                onChange={(e) => setWorkerForm({ ...workerForm, role: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
              <datalist id="roles-suggestions">
                <option value="Encarregado" />
                <option value="Pedreiro" />
                <option value="Servente" />
                <option value="Armador" />
                <option value="Carpinteiro" />
                <option value="Eletricista" />
                <option value="Encanador" />
                <option value="Pintor" />
                <option value="Operador de Máquinas" />
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Obra Alocada</label>
              <select
                value={workerForm.worksiteId}
                onChange={(e) => {
                  setWorkerFormTower('');
                  setWorkerForm({ ...workerForm, worksiteId: e.target.value, teamId: '' });
                }}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm focus:border-amber-600 focus:outline-none"
              >
                <option value="">Sem obra fixa</option>
                {worksites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Torre / Área (1 ou 2 seguidas)
              </label>
              <select
                value={workerFormTower}
                onChange={(e) => {
                  const chosenValue = e.target.value;
                  setWorkerFormTower(chosenValue);
                  if (!chosenValue) return;
                  const chosenTowers = decodeTowerOption(chosenValue);
                  const siteTeams = (data?.teams ?? []).filter(
                    (t) => !workerForm.worksiteId || t.worksiteId === Number(workerForm.worksiteId)
                  );
                  const best = findBestTeamForTowers(workerForm.role, chosenTowers, siteTeams);
                  setWorkerForm((prev) => ({ ...prev, teamId: best ? String(best.id) : '' }));
                }}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm focus:border-amber-600 focus:outline-none"
              >
                <option value="">Todas as torres da obra</option>
                <optgroup label="Torre / Área">
                  {availableTowersForWorkerForm.map((tw) => (
                    <option key={tw} value={tw}>
                      {tw}
                    </option>
                  ))}
                </optgroup>
                {availablePairsForWorkerForm.length > 0 && (
                  <optgroup label="Duas torres seguidas">
                    {availablePairsForWorkerForm.map((pair) => (
                      <option key={pair.label} value={encodeTowerOption(pair.towers)}>
                        {pair.label}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Equipe</label>
              <select
                value={workerForm.teamId}
                onChange={(e) => setWorkerForm({ ...workerForm, teamId: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm focus:border-amber-600 focus:outline-none"
              >
                <option value="">
                  {workerFormTower
                    ? 'Vincular/criar frente automaticamente'
                    : 'Sem equipe vinculada'}
                </option>
                {availableTeamsForForm.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.specialty})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">CPF / Matrícula</label>
              <input
                type="text"
                value={workerForm.document}
                onChange={(e) => setWorkerForm({ ...workerForm, document: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm font-mono focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Telefone</label>
              <input
                type="text"
                value={workerForm.phone}
                onChange={(e) => setWorkerForm({ ...workerForm, phone: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Situação</label>
              <select
                value={workerForm.status}
                onChange={(e) =>
                  setWorkerForm({ ...workerForm, status: e.target.value as Worker['status'] })
                }
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm focus:border-amber-600 focus:outline-none"
              >
                <option value="ativo">Ativo</option>
                <option value="afastado">Afastado</option>
                <option value="desligado">Desligado</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowWorkerForm(false)}
              className="min-h-[42px] rounded-lg border border-zinc-300 px-4 text-sm text-zinc-700 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] rounded-lg bg-zinc-900 px-5 text-sm font-semibold text-white hover:bg-zinc-800 cursor-pointer"
            >
              {saving ? 'Salvando...' : 'Salvar Funcionário'}
            </button>
          </div>
        </form>
      )}

      {/* Team Form (Create + Edit + Link Towers) */}
      {showTeamForm && (
        <form onSubmit={saveTeam} className="rounded-xl border border-zinc-300 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
            <div>
              <h2 className="text-base font-semibold text-zinc-900">
                {editingTeamId ? 'Editar Equipe e Torres' : 'Cadastrar Nova Equipe'}
              </h2>
              <p className="text-xs text-zinc-500">
                Defina o encarregado, a especialidade e quais torres esta equipe atende.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowTeamForm(false);
                setEditingTeamId(null);
              }}
              className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Obra *</label>
              <select
                required
                disabled={Boolean(editingTeamId)}
                value={teamForm.worksiteId}
                onChange={(e) => setTeamForm({ ...teamForm, worksiteId: e.target.value })}
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 bg-white px-3 text-sm focus:border-amber-600 focus:outline-none disabled:bg-zinc-50 disabled:text-zinc-500"
              >
                <option value="">Selecione a obra</option>
                {worksites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Nome da Equipe (sem prefixo da torre) *
              </label>
              <input
                type="text"
                required
                value={teamForm.name}
                onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })}
                placeholder="Ex: Armação (Kiko), Forma (Carpintaria)"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Especialidade *</label>
              <input
                type="text"
                required
                value={teamForm.specialty}
                onChange={(e) => setTeamForm({ ...teamForm, specialty: e.target.value })}
                placeholder="Armação, Forma / Carpintaria, Alvenaria..."
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Encarregado / Líder</label>
              <input
                type="text"
                value={teamForm.leaderName}
                onChange={(e) => setTeamForm({ ...teamForm, leaderName: e.target.value })}
                placeholder="Nome do encarregado responsável"
                className="w-full min-h-[42px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
          </div>

          {/* Multi-tower selector for the team */}
          <div className="space-y-2 rounded-lg border border-zinc-200 bg-zinc-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-zinc-800">
                Torres vinculadas a esta equipe
              </label>
              <span className="text-xs font-medium text-amber-700">
                {teamFormTowers.length > 0
                  ? formatCombinedTowerLabel(teamFormTowers)
                  : 'Obra Geral (sem torre específica)'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {Array.from(new Set([...dynamicTowers, ...teamFormTowers])).map((tw) => {
                const selected = teamFormTowers.some((t) => t.toLowerCase() === tw.toLowerCase());
                return (
                  <button
                    key={tw}
                    type="button"
                    onClick={() => toggleTeamFormTower(tw)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                      selected
                        ? 'border-amber-600 bg-amber-600 text-white'
                        : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100'
                    }`}
                  >
                    {selected && <Check className="w-3.5 h-3.5" />}
                    <span>{tw}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={teamFormNewTower}
                onChange={(e) => setTeamFormNewTower(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomTowerToTeamForm();
                  }
                }}
                placeholder="Adicionar nova torre (ex: Torre C)..."
                className="flex-1 max-w-xs min-h-[36px] rounded-lg border border-zinc-300 bg-white px-3 text-xs focus:border-amber-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={addCustomTowerToTeamForm}
                disabled={!teamFormNewTower.trim()}
                className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 disabled:opacity-40 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Incluir torre</span>
              </button>
            </div>
            {teamForm.name.trim() && (
              <p className="text-[11px] text-zinc-500">
                Prévia do nome salvo:{' '}
                <strong className="text-zinc-800">
                  {teamFormTowers.length > 0
                    ? replaceTeamTowers(
                        { name: teamForm.name.trim(), specialty: teamForm.specialty.trim() },
                        teamFormTowers
                      ).name
                    : teamForm.name.trim()}
                </strong>
              </p>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowTeamForm(false);
                setEditingTeamId(null);
              }}
              className="min-h-[42px] rounded-lg border border-zinc-300 px-4 text-sm text-zinc-700 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] rounded-lg bg-zinc-900 px-5 text-sm font-semibold text-white hover:bg-zinc-800 cursor-pointer"
            >
              {saving ? 'Salvando...' : editingTeamId ? 'Salvar Alterações' : 'Criar Equipe'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 1: Workers Table */}
      {tab === 'workers' ? (
        <div className="space-y-3">
          {/* Batch Tower / Team Edit Bar */}
          {selectedWorkerIds.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/90 px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
                <span>{selectedWorkerIds.length} funcionário(s) selecionado(s)</span>
                <button
                  type="button"
                  onClick={() => setSelectedWorkerIds([])}
                  className="text-amber-800 underline hover:text-amber-950 cursor-pointer"
                >
                  Limpar
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={batchTargetTower}
                  onChange={(e) => {
                    setBatchTargetTower(e.target.value);
                    setBatchTargetTeamId('');
                  }}
                  aria-label="Selecionar torre de destino em lote"
                  className="min-h-[36px] rounded-lg border border-amber-300 bg-white px-2.5 text-xs font-medium text-zinc-800 focus:border-amber-600 focus:outline-none cursor-pointer"
                >
                  <option value="">Escolher torre...</option>
                  <optgroup label="Torre / Área">
                    {dynamicTowers.map((tw) => (
                      <option key={tw} value={tw}>
                        Mover para {tw}
                      </option>
                    ))}
                  </optgroup>
                  {dynamicConsecutivePairs.length > 0 && (
                    <optgroup label="Duas torres seguidas">
                      {dynamicConsecutivePairs.map((pair) => (
                        <option key={pair.label} value={encodeTowerOption(pair.towers)}>
                          Mover para {pair.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <option value="__unassign__">Remover da torre / equipe</option>
                </select>

                {batchTargetTower !== '__unassign__' && (
                  <select
                    value={batchTargetTeamId}
                    onChange={(e) => setBatchTargetTeamId(e.target.value)}
                    aria-label="Selecionar equipe de destino em lote"
                    className="min-h-[36px] max-w-[260px] rounded-lg border border-amber-300 bg-white px-2.5 text-xs font-medium text-zinc-800 focus:border-amber-600 focus:outline-none cursor-pointer"
                  >
                    <option value="">
                      {batchTargetTower
                        ? 'Equipe automática pela função'
                        : 'Ou escolher equipe direta...'}
                    </option>
                    {batchCandidateTeams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  disabled={applyingBatch || (!batchTargetTower && !batchTargetTeamId)}
                  onClick={() => void applyBatchTowerOrTeam()}
                  className="min-h-[36px] rounded-lg bg-zinc-900 px-3.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
                >
                  {applyingBatch ? 'Aplicando...' : 'Aplicar aos selecionados'}
                </button>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
            {workers.length === 0 ? (
              <div className="p-10 text-center">
                <Users className="w-8 h-8 text-zinc-300 mx-auto" />
                <p className="mt-3 text-sm font-medium text-zinc-800">Nenhum funcionário encontrado</p>
                <p className="mt-1 text-xs text-zinc-500">
                  Ajuste o filtro de torre/busca ou cadastre colaboradores para controlar o almoxarifado e EPIs.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-zinc-100 bg-zinc-50/70 text-xs font-medium text-zinc-500">
                      <th className="pl-4 pr-2 py-3 w-8">
                        <input
                          type="checkbox"
                          checked={allVisibleWorkersSelected}
                          onChange={toggleSelectAllVisibleWorkers}
                          aria-label="Selecionar todos os funcionários exibidos"
                          className="rounded border-zinc-300 accent-amber-600 cursor-pointer"
                        />
                      </th>
                      <th className="px-3 py-3">Funcionário</th>
                      <th className="px-3 py-3">Função</th>
                      <th className="px-3 py-3">Torre</th>
                      <th className="px-3 py-3">Equipe</th>
                      <th className="px-3 py-3">Situação</th>
                      <th className="px-4 py-3 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {workers.map((w) => {
                      const team = w.teamId ? teamMap.get(w.teamId) : undefined;
                      const towerLabel = team ? extractTeamTower(team) : 'Sem torre';
                      const teamTowers = team ? parseTeamTowers(team) : [];
                      const workerSiteTeams = (data?.teams ?? [])
                        .filter((t) => (!w.worksiteId ? true : t.worksiteId === w.worksiteId))
                        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));
                      const workerSiteTowers = collectDynamicTowers(workerSiteTeams);
                      const workerSitePairs = getConsecutiveTowerPairs(workerSiteTowers);
                      const matchedPair =
                        teamTowers.length === 2
                          ? workerSitePairs.find((p) =>
                              p.towers.every((pt) =>
                                teamTowers.some((ct) => ct.toLowerCase() === pt.toLowerCase())
                              )
                            )
                          : undefined;
                      const selectTowerValue = !team
                        ? ''
                        : teamTowers.length === 1
                          ? teamTowers[0]
                          : matchedPair
                            ? encodeTowerOption(matchedPair.towers)
                            : '__current__';
                      const isSelected = selectedWorkerIds.includes(w.id);

                      return (
                        <tr
                          key={w.id}
                          className={isSelected ? 'bg-amber-50/40' : 'hover:bg-zinc-50/60'}
                        >
                          <td className="pl-4 pr-2 py-3">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleWorkerSelected(w.id)}
                              aria-label={`Selecionar ${w.fullName}`}
                              className="rounded border-zinc-300 accent-amber-600 cursor-pointer"
                            />
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-zinc-900">{w.fullName}</div>
                            <div className="text-xs text-zinc-500 font-mono flex flex-wrap items-center gap-x-1.5">
                              {hasValidCpf(w.document) ? (
                                <span>CPF {formatCpf(w.document || '')}</span>
                              ) : (
                                <>
                                  {w.document && <span>{w.document}</span>}
                                  <span className="font-sans text-[11px] font-medium text-amber-700">
                                    Sem CPF
                                  </span>
                                </>
                              )}
                              {w.phone && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{w.phone}</span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-zinc-700 whitespace-nowrap">{w.role}</td>
                          <td className="px-3 py-3 text-xs whitespace-nowrap">
                            <select
                              value={selectTowerValue}
                              disabled={assigningWorkerId === w.id || workerSiteTowers.length === 0}
                              onChange={(e) => void quickAssignTower(w, e.target.value)}
                              aria-label={`Alterar torre de ${w.fullName}`}
                              className={`min-h-[32px] max-w-[148px] rounded-md border px-2 text-xs font-semibold focus:border-amber-600 focus:bg-white focus:outline-none disabled:opacity-50 cursor-pointer ${
                                team
                                  ? 'border-zinc-200 bg-white text-amber-800 hover:border-amber-400'
                                  : 'border-amber-300 bg-amber-50/60 text-zinc-600'
                              }`}
                            >
                              {selectTowerValue === '__current__' && (
                                <option value="__current__">{towerLabel}</option>
                              )}
                              <option value="">Sem torre</option>
                              <optgroup label="Torre / Área">
                                {workerSiteTowers.map((tw) => (
                                  <option key={tw} value={tw}>
                                    {tw}
                                  </option>
                                ))}
                              </optgroup>
                              {workerSitePairs.length > 0 && (
                                <optgroup label="Duas torres seguidas">
                                  {workerSitePairs.map((pair) => (
                                    <option
                                      key={pair.label}
                                      value={encodeTowerOption(pair.towers)}
                                    >
                                      {pair.label}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                            </select>
                          </td>
                          <td className="px-3 py-3 text-xs text-zinc-600">
                            <select
                              value={w.teamId ? String(w.teamId) : ''}
                              disabled={assigningWorkerId === w.id || workerSiteTeams.length === 0}
                              onChange={(e) => void quickAssignTeam(w, e.target.value)}
                              aria-label={`Alterar equipe de ${w.fullName}`}
                              className={`min-h-[32px] max-w-[235px] rounded-md border px-2 text-xs font-medium focus:border-amber-600 focus:bg-white focus:outline-none disabled:opacity-50 cursor-pointer ${
                                team
                                  ? 'border-zinc-200 bg-white text-zinc-800 hover:border-zinc-400'
                                  : 'border-amber-300 bg-amber-50/60 text-zinc-800'
                              }`}
                            >
                              <option value="">
                                {assigningWorkerId === w.id
                                  ? 'Salvando...'
                                  : workerSiteTeams.length === 0
                                    ? 'Cadastre uma equipe'
                                    : 'Sem equipe'}
                              </option>
                              {workerSiteTeams.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name}
                                </option>
                              ))}
                            </select>
                            {worksites.length > 1 && (
                              <div className="text-zinc-400 mt-0.5">
                                {w.worksiteId ? worksiteMap.get(w.worksiteId)?.name || '—' : 'Sem obra'}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 text-xs font-medium whitespace-nowrap">
                            <span
                              className={
                                w.status === 'ativo'
                                  ? 'text-emerald-700'
                                  : w.status === 'afastado'
                                    ? 'text-amber-700'
                                    : 'text-zinc-500'
                              }
                            >
                              {w.status === 'ativo'
                                ? 'Ativo'
                                : w.status === 'afastado'
                                  ? 'Afastado'
                                  : 'Desligado'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditWorker(w)}
                                title="Editar funcionário"
                                className="p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteWorker(w.id)}
                                title="Excluir funcionário"
                                className="p-2 rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : tab === 'towers' ? (
        /* TAB 2: Towers Management */
        <div className="space-y-4">
          {filteredTowers.length === 0 ? (
            <div className="rounded-xl border border-zinc-200 bg-white p-10 text-center space-y-3">
              <Building2 className="w-8 h-8 text-zinc-300 mx-auto" />
              <p className="text-sm font-medium text-zinc-800">Nenhuma torre encontrada</p>
              <p className="text-xs text-zinc-500">
                Cadastre uma nova torre ou vincule torres às equipes dos encarregados.
              </p>
              <button
                type="button"
                onClick={openNewTowerForm}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Cadastrar Nova Torre</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
              {filteredTowers.map((tw) => (
                <div
                  key={tw.name}
                  className="rounded-xl border border-zinc-200 bg-white overflow-hidden"
                >
                  <div className="p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="inline-flex items-center gap-1.5 text-amber-700 text-xs font-semibold">
                          <Building2 className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {tw.name.toLowerCase() === 'serra'
                              ? 'Área de Carpintaria · Térreo'
                              : tw.name.startsWith('Torre ')
                                ? 'Torre'
                                : 'Área / Frente'}
                          </span>
                        </div>
                        <h3 className="mt-1 text-lg font-bold text-zinc-900">{tw.name}</h3>
                        <p className="mt-0.5 text-xs text-zinc-500 font-mono tabular-nums">
                          {tw.teams.length} equipe(s) vinculada(s) · {tw.workerCount} funcionário(s)
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {tw.worksiteId && (
                          <button
                            type="button"
                            onClick={() => openEditTowerModal(tw.name, tw.worksiteId!, tw.teams)}
                            className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5 text-amber-600" />
                            <span>Editar Torre / Equipes</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-zinc-100 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-zinc-700">
                          Equipes dos Encarregados nesta torre
                        </span>
                        <button
                          type="button"
                          onClick={() => openNewTeam(tw.name)}
                          className="text-amber-700 font-semibold hover:text-amber-800 cursor-pointer"
                        >
                          + Nova equipe aqui
                        </button>
                      </div>
                      {tw.teams.length === 0 ? (
                        <p className="text-xs text-zinc-400">Nenhuma equipe vinculada.</p>
                      ) : (
                        <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-100 bg-zinc-50/60">
                          {tw.teams.map((t) => {
                            const count = (workersByTeamId.get(t.id) ?? []).length;
                            return (
                              <li
                                key={t.id}
                                className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-zinc-900 truncate">{t.name}</div>
                                  <div className="text-[11px] text-zinc-500 truncate">
                                    Encarregado: {t.leaderName || 'Não definido'} · {count} func.
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => openTowerLinkModal(t)}
                                  className="px-2 py-1 rounded-md border border-zinc-200 bg-white text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 shrink-0 cursor-pointer"
                                >
                                  Torres
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>

                    <div className="mt-3 pt-3 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setTowerFilter(/^adm/i.test(tw.name) ? 'Adm' : tw.name);
                          setTab('workers');
                        }}
                        className="text-xs font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
                      >
                        Ver funcionários desta área →
                      </button>
                      {tw.teams.length > 0 && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handlePrintTeams(tw.teams)}
                            className="min-h-[30px] inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                          >
                            <Printer className="w-3 h-3 text-amber-600" />
                            <span>Imprimir</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadTeamsPdf(tw.teams, tw.name)}
                            className="min-h-[30px] inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                          >
                            <Download className="w-3 h-3 text-zinc-600" />
                            <span>PDF</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* TAB 3: Teams (Encarregados) */
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            {filteredTeams.length === 0 ? (
              <div className="col-span-full rounded-xl border border-zinc-200 bg-white p-10 text-center text-sm text-zinc-500">
                Nenhuma equipe encontrada para os filtros selecionados.
              </div>
            ) : (
              filteredTeams.map((t) => {
                const members = workersByTeamId.get(t.id) ?? [];
                const towerLabel = extractTeamTower(t);
                const q = normText(search.trim());
                const matchingMembers =
                  q &&
                  !normText(t.name).includes(q) &&
                  !normText(t.specialty).includes(q) &&
                  !normText(t.leaderName || '').includes(q) &&
                  !normText(towerLabel).includes(q)
                    ? members.filter(
                        (m) => normText(m.fullName).includes(q) || normText(m.role).includes(q)
                      )
                    : members;
                const isExpanded = Boolean(expandedTeams[t.id]) || Boolean(q);

                return (
                  <div
                    key={t.id}
                    className="rounded-xl border border-zinc-200 bg-white overflow-hidden"
                  >
                    <div className="p-5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                            <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                              <MapPin className="w-3.5 h-3.5 shrink-0" />
                              {towerLabel}
                            </span>
                            <span className="text-zinc-300">·</span>
                            <span className="text-zinc-500">{t.specialty}</span>
                          </div>
                          <h3 className="mt-1 text-base font-bold text-zinc-900">{t.name}</h3>
                          <p className="mt-0.5 text-xs text-zinc-600">
                            Encarregado: <span className="font-medium text-zinc-800">{t.leaderName || 'Não definido'}</span>
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openTowerLinkModal(t)}
                            title="Cadastrar ou editar torres desta equipe"
                            className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-semibold text-zinc-700 hover:border-amber-400 hover:text-amber-800 cursor-pointer"
                          >
                            <Building2 className="w-3.5 h-3.5 text-amber-600" />
                            <span>Torres</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditTeam(t)}
                            title="Editar equipe"
                            className="p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteTeam(t.id)}
                            title="Excluir equipe"
                            className="p-2 rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-4 pt-3 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-mono tabular-nums text-zinc-600">
                          {members.length} funcionário(s)
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handlePrintTeams([t])}
                            title="Imprimir lista desta equipe"
                            className="min-h-[30px] inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                          >
                            <Printer className="w-3 h-3 text-amber-600" />
                            <span>Imprimir</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadTeamsPdf([t])}
                            title="Baixar PDF desta equipe"
                            className="min-h-[30px] inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                          >
                            <Download className="w-3 h-3 text-zinc-600" />
                            <span>PDF</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleTeamExpanded(t.id)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
                          >
                            <span>{isExpanded ? 'Ocultar lista' : 'Ver funcionários'}</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-zinc-100 bg-zinc-50/50">
                        {matchingMembers.length === 0 ? (
                          <div className="px-5 py-4 text-xs text-zinc-500">
                            Nenhum funcionário vinculado a esta equipe.
                          </div>
                        ) : (
                          <ul className="divide-y divide-zinc-100 max-h-72 overflow-y-auto">
                            {matchingMembers.map((m) => (
                              <li
                                key={m.id}
                                className="px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-white transition-colors"
                              >
                                <div className="min-w-0">
                                  <div className="text-sm font-medium text-zinc-900 truncate">
                                    {m.fullName}
                                  </div>
                                  <div className="text-xs text-zinc-500 flex items-center gap-1.5">
                                    <span>{m.role}</span>
                                    {m.status !== 'ativo' && (
                                      <span className="text-amber-700 font-medium">
                                        · {m.status === 'afastado' ? 'Afastado' : 'Desligado'}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => openEditWorker(m)}
                                  title="Editar funcionário ou trocar de equipe"
                                  className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 shrink-0 cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {towerFilter === 'Todas' && !search.trim() && unassignedWorkers.length > 0 && (
            <div className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
              <div className="px-5 py-3.5 border-b border-zinc-100 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900">
                    Funcionários sem equipe vinculada
                  </h3>
                  <p className="text-xs text-zinc-500">
                    Clique no lápis para atribuir uma equipe e torre ao colaborador.
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums text-zinc-500">
                  {unassignedWorkers.length} funcionário(s)
                </span>
              </div>
              <ul className="divide-y divide-zinc-100 max-h-60 overflow-y-auto">
                {unassignedWorkers.map((m) => (
                  <li
                    key={m.id}
                    className="px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-zinc-50/60"
                  >
                    <div className="min-w-0">
                      <span className="text-sm font-medium text-zinc-900">{m.fullName}</span>
                      <span className="ml-2 text-xs text-zinc-500">{m.role}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openEditWorker(m)}
                      className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Modal: Vincular Torres a uma Equipe (Encarregado) */}
      {towerLinkTeam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-zinc-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-zinc-900">
                  Torres da Equipe
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  {towerLinkTeam.name}
                  {towerLinkTeam.leaderName ? ` · Encarregado: ${towerLinkTeam.leaderName}` : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setTowerLinkTeam(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <p className="text-xs text-zinc-600">
                Selecione uma ou mais torres atendidas por esta equipe de encarregado, ou inclua uma nova torre abaixo:
              </p>
              <div className="flex flex-wrap gap-2">
                {Array.from(new Set([...dynamicTowers, ...towerLinkSelection])).map((tw) => {
                  const active = towerLinkSelection.some((t) => t.toLowerCase() === tw.toLowerCase());
                  return (
                    <button
                      key={tw}
                      type="button"
                      onClick={() => toggleTowerLinkItem(tw)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'border-amber-600 bg-amber-600 text-white'
                          : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                      }`}
                    >
                      {active && <Check className="w-3.5 h-3.5" />}
                      <span>{tw}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={towerLinkNewInput}
                  onChange={(e) => setTowerLinkNewInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addCustomTowerToLinkModal();
                    }
                  }}
                  placeholder="Nova torre (ex: Torre C, Bloco 2)..."
                  className="flex-1 min-h-[38px] rounded-lg border border-zinc-300 px-3 text-xs focus:border-amber-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={addCustomTowerToLinkModal}
                  disabled={!towerLinkNewInput.trim()}
                  className="min-h-[38px] inline-flex items-center gap-1 rounded-lg border border-zinc-300 px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Adicionar</span>
                </button>
              </div>

              <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-600">
                Resultado:{' '}
                <strong className="text-zinc-900">
                  {replaceTeamTowers(
                    { name: towerLinkTeam.name, specialty: towerLinkTeam.specialty },
                    towerLinkSelection
                  ).name}
                </strong>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setTowerLinkTeam(null)}
                className="min-h-[40px] rounded-lg border border-zinc-300 px-4 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveTeamTowers()}
                className="min-h-[40px] rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Salvando...' : 'Salvar Torres da Equipe'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Editar Torre (Renomear + Vincular Equipes dos Encarregados) */}
      {editingTower && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={saveEditedTower}
            className="w-full max-w-lg rounded-xl border border-zinc-200 bg-white p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-zinc-900">
                  Editar {editingTower.originalName}
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Renomeie a torre ou escolha quais equipes de encarregados atuam nela.
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setEditingTower(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Nome da Torre *
              </label>
              <input
                type="text"
                required
                value={editTowerName}
                onChange={(e) => setEditTowerName(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-zinc-300 px-3 text-sm focus:border-amber-600 focus:outline-none"
              />
              {editTowerName.trim() && (
                <p className="mt-1 text-[11px] text-amber-700">
                  Nome padronizado: <strong>{normalizeTowerLabel(editTowerName)}</strong>
                </p>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-zinc-700">
                  Equipes dos encarregados vinculadas a esta torre
                </label>
                <span className="text-[11px] font-mono text-zinc-500">
                  {editTowerTeamIds.length} selecionada(s)
                </span>
              </div>
              <div className="max-h-60 overflow-y-auto divide-y divide-zinc-100 rounded-lg border border-zinc-200">
                {teamsForEditTowerSite.map((t) => {
                  const checked = editTowerTeamIds.includes(t.id);
                  return (
                    <label
                      key={t.id}
                      className={`px-3 py-2.5 flex items-center justify-between gap-3 text-xs cursor-pointer ${
                        checked ? 'bg-amber-50/70' : 'hover:bg-zinc-50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setEditTowerTeamIds((prev) =>
                              prev.includes(t.id) ? prev.filter((id) => id !== t.id) : [...prev, t.id]
                            )
                          }
                          className="rounded border-zinc-300 accent-amber-600 cursor-pointer"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-zinc-900 truncate">{t.name}</div>
                          <div className="text-[11px] text-zinc-500 truncate">
                            Encarregado: {t.leaderName || 'Não definido'} · {(workersByTeamId.get(t.id) ?? []).length} func.
                          </div>
                        </div>
                      </div>
                      <span className="text-[11px] font-medium text-amber-700 shrink-0">
                        {extractTeamTower(t)}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setEditingTower(null)}
                className="min-h-[40px] rounded-lg border border-zinc-300 px-4 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] rounded-lg bg-zinc-900 px-4 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Salvando...' : 'Salvar Alterações da Torre'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ASO Cadastro Sync Confirmation Modal */}
      {showAsoSyncModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="aso-sync-modal-title"
        >
          <div className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4 text-amber-700" />
                </div>
                <h2 id="aso-sync-modal-title" className="text-base font-bold text-zinc-900">
                  Sincronizar Cadastro Oficial do ASO
                </h2>
              </div>
              <button
                type="button"
                disabled={syncingAso}
                onClick={() => setShowAsoSyncModal(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-sm text-zinc-600">
              <p>
                Esta ação garante que apenas os <strong className="text-zinc-900">118 funcionários</strong> da aba{' '}
                <strong className="text-zinc-900">Cadastro</strong> da ficha de ASO permaneçam no sistema:
              </p>
              <ul className="list-disc pl-5 space-y-1 text-xs text-zinc-600">
                <li>Cadastra e atualiza todos os 118 colaboradores oficiais (nome, cargo, CPF e admissão).</li>
                <li>Unifica apelidos ou duplicidades preservando o histórico e a equipe atual.</li>
                <li>
                  Remove definitivamente quem não consta na lista do ASO, liberando eventuais fichas de ferramentas em
                  aberto de volta ao estoque do almoxarifado.
                </li>
              </ul>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={syncingAso}
                onClick={() => setShowAsoSyncModal(false)}
                className="min-h-[40px] rounded-lg border border-zinc-300 px-4 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={syncingAso}
                onClick={() => void handleSyncAsoCadastro()}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingAso ? 'animate-spin' : ''}`} />
                <span>{syncingAso ? 'Sincronizando...' : 'Confirmar Sincronização'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      </div>

      {/* PRINT-ONLY A4 PORTRAIT TEAM ROSTER SHEETS */}
      <div className="hidden print:block print-portrait-a4 text-zinc-900">
        {(printSheets.length > 0 ? printSheets : buildPrintableTeamSheets(filteredTeams)).map(
          (sheet, idx) => (
            <div
              key={`${sheet.teamName}-${idx}`}
              className={idx > 0 ? 'print-page-break space-y-4' : 'space-y-4'}
            >
              <div className="border-b-2 border-[#1E3A5F] pb-3 flex items-end justify-between gap-4">
                <div>
                  <div className="text-[10px] font-bold tracking-wider uppercase text-zinc-500">
                    AVA CONSTRUÇÕES · {activeSiteName.toUpperCase()}
                  </div>
                  <h1 className="text-base font-bold text-[#1E3A5F] uppercase">
                    LISTA DE EQUIPE — {sheet.teamName}
                  </h1>
                  <p className="text-xs text-zinc-600 mt-0.5">
                    Torre / Área: <strong>{sheet.towerLabel}</strong> · Encarregado:{' '}
                    <strong>{sheet.leaderName || 'Não definido'}</strong> · {sheet.specialty}
                  </p>
                </div>
                <div className="text-right text-xs font-mono tabular-nums shrink-0">
                  <div className="font-bold text-amber-800">
                    {sheet.members.length} funcionário(s)
                  </div>
                  <div className="text-[10px] text-zinc-500">
                    Emitido em {new Date().toLocaleDateString('pt-BR')}
                  </div>
                </div>
              </div>

              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-[#1E3A5F] text-white">
                    <th className="py-1.5 px-2 text-center border border-[#1E3A5F] w-10">Nº</th>
                    <th className="py-1.5 px-2.5 text-left border border-[#1E3A5F]">
                      Nome Completo
                    </th>
                    <th className="py-1.5 px-2.5 text-left border border-[#1E3A5F] w-36">Função</th>
                    <th className="py-1.5 px-2 text-center border border-[#1E3A5F] w-32">CPF</th>
                    <th className="py-1.5 px-2 text-center border border-[#1E3A5F] w-24">
                      Situação
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sheet.members.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="py-4 px-3 border border-zinc-200 text-center text-zinc-500"
                      >
                        Nenhum funcionário vinculado a esta equipe.
                      </td>
                    </tr>
                  ) : (
                    sheet.members.map((m, mIdx) => (
                      <tr key={mIdx} className={mIdx % 2 === 1 ? 'bg-slate-50' : 'bg-white'}>
                        <td className="py-1.5 px-2 border border-zinc-200 text-center font-mono tabular-nums">
                          {mIdx + 1}
                        </td>
                        <td className="py-1.5 px-2.5 border border-zinc-200 font-medium">
                          {m.fullName}
                        </td>
                        <td className="py-1.5 px-2.5 border border-zinc-200 text-zinc-700">
                          {m.role}
                        </td>
                        <td className="py-1.5 px-2 border border-zinc-200 text-center font-mono tabular-nums text-[11px]">
                          {m.cpf}
                        </td>
                        <td className="py-1.5 px-2 border border-zinc-200 text-center">
                          {m.statusLabel}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>

              <div className="pt-8 grid grid-cols-2 gap-10 text-center text-[11px] text-zinc-600">
                <div className="border-t border-zinc-400 pt-1.5">
                  {sheet.leaderName
                    ? `Encarregado: ${sheet.leaderName}`
                    : 'Encarregado / Responsável'}
                </div>
                <div className="border-t border-zinc-400 pt-1.5">Conferência / Obra</div>
              </div>
            </div>
          )
        )}
      </div>
    </>
  );
};
