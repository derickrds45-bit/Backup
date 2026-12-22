import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Building2,
  Bus,
  Calculator,
  CalendarCheck,
  ChevronDown,
  ChevronRight,
  CloudOff,
  HardHat,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Settings,
  Stethoscope,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAvaData } from '../context/AvaDataContext';
import { computeAsoStatus } from '../data/asoRoster';
import { todayISO } from '../lib/api';
import type { NavSection } from '../types/ava';
import { PWAInstallButton } from './PWAInstallButton';

interface Props {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  children: React.ReactNode;
}

interface NavItemDef {
  id: NavSection;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

const PRIMARY_NAV_ITEMS: NavItemDef[] = [
  { id: 'dashboard', label: 'Painel', shortLabel: 'Painel', icon: LayoutDashboard },
  { id: 'apontamentos', label: 'Apontamentos', shortLabel: 'Ponto', icon: CalendarCheck },
  { id: 'viagens', label: 'Viagens & Refeições', shortLabel: 'Viagens', icon: Bus },
  { id: 'aso', label: 'Controle ASO', shortLabel: 'ASO', icon: Stethoscope },
  { id: 'almoxarifado', label: 'Almoxarifado & EPIs', shortLabel: 'Almox.', icon: HardHat },
  { id: 'equipes', label: 'Funcionários', shortLabel: 'Equipes', icon: Users },
  { id: 'obras', label: 'Obras', shortLabel: 'Obras', icon: Building2 },
];

const SECONDARY_NAV_ITEMS: NavItemDef[] = [
  { id: 'equipamentos', label: 'Equipamentos', shortLabel: 'Equip.', icon: Wrench },
  { id: 'calculadoras', label: 'Calculadoras', shortLabel: 'Calc.', icon: Calculator },
  { id: 'relatorios', label: 'Relatórios & IA', shortLabel: 'Relat.', icon: BarChart3 },
  { id: 'sistema', label: 'Offline & Backups', shortLabel: 'Sistema', icon: Settings },
];

const SECONDARY_SECTION_IDS = new Set<NavSection>(SECONDARY_NAV_ITEMS.map((i) => i.id));

const SECTION_TITLES: Record<NavSection, string> = {
  dashboard: 'Painel',
  apontamentos: 'Controle de Ponto',
  viagens: 'Viagens & Alimentação',
  aso: 'Saúde Ocupacional (ASO)',
  obras: 'Obras',
  equipes: 'Funcionários e Equipes',
  almoxarifado: 'Almoxarifado & EPIs',
  equipamentos: 'Equipamentos',
  calculadoras: 'Calculadoras',
  relatorios: 'Relatórios & IA',
  sistema: 'Offline & Backups',
};

export const LayoutShell: React.FC<Props> = ({ activeSection, onNavigate, children }) => {
  const { user, logout } = useAuth();
  const {
    data,
    loading,
    selectedWorksiteId,
    setSelectedWorksiteId,
    selectedDate,
    setSelectedDate,
    isOnline,
    offlineQueue,
    syncing,
    syncOfflineQueue,
    refresh,
    toasts,
    dismissToast,
  } = useAvaData();

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ava_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [moreToolsOpen, setMoreToolsOpen] = useState<boolean>(() =>
    SECONDARY_SECTION_IDS.has(activeSection)
  );

  useEffect(() => {
    if (SECONDARY_SECTION_IDS.has(activeSection)) {
      setMoreToolsOpen(true);
    }
  }, [activeSection]);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('ava_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  const worksites = data?.worksites ?? [];
  const hasMultipleWorksites = worksites.length > 1;

  const activeSiteObj = useMemo(
    () => worksites.find((w) => w.id === selectedWorksiteId) ?? worksites[0] ?? null,
    [worksites, selectedWorksiteId]
  );

  // Subtle unboxed numeric counters for operational awareness
  const navCounts = useMemo(() => {
    if (!data) return {} as Partial<Record<NavSection, number>>;
    const bySite = <T extends { worksiteId?: number | null }>(arr: T[]) =>
      selectedWorksiteId ? arr.filter((i) => i.worksiteId === selectedWorksiteId) : arr;

    const openTools = bySite(data.toolCheckouts ?? []).filter(
      (c) => c.status === 'retirado' || c.status === 'nao_devolvido'
    ).length;
    const refToday = todayISO();
    const urgentAso = bySite(data.asoRecords ?? []).filter((rec) => {
      if (rec.situation === 'desligado' || rec.scheduledDate?.trim()) return false;
      const st = computeAsoStatus(rec, refToday);
      return st.level === 'vencido' || st.level === 'critico' || st.level === 'atencao';
    }).length;
    const tripsCount = bySite(data.travelTrips ?? []).length;
    const pendingSync = offlineQueue.length;

    return {
      viagens: tripsCount || undefined,
      aso: urgentAso || undefined,
      almoxarifado: openTools || undefined,
      sistema: pendingSync || undefined,
    } as Partial<Record<NavSection, number>>;
  }, [data, selectedWorksiteId, offlineQueue.length]);

  const handleSelectNav = (id: NavSection) => {
    onNavigate(id);
    setMobileDrawerOpen(false);
  };

  const renderDesktopNavItem = (item: NavItemDef) => {
    const Icon = item.icon;
    const active = activeSection === item.id;
    const count = navCounts[item.id];
    const isAlert =
      (item.id === 'almoxarifado' || item.id === 'sistema' || item.id === 'aso') &&
      Boolean(count);

    return (
      <li key={item.id}>
        <button
          type="button"
          onClick={() => handleSelectNav(item.id)}
          title={collapsed ? item.label : undefined}
          className={`relative w-full min-h-[40px] flex items-center rounded-lg text-[13px] font-medium transition-colors cursor-pointer ${
            collapsed ? 'justify-center px-0' : 'justify-between gap-2 px-3'
          } ${
            active
              ? 'bg-zinc-800/95 text-white shadow-2xs'
              : 'text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-100'
          }`}
        >
          {active && !collapsed && (
            <span
              aria-hidden="true"
              className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-amber-500"
            />
          )}
          <span className="flex items-center gap-2.5 min-w-0">
            <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-amber-400' : 'text-zinc-500'}`} />
            {!collapsed && <span className="truncate">{item.label}</span>}
          </span>
          {!collapsed && count !== undefined && (
            <span
              className={`text-[11px] font-mono tabular-nums shrink-0 ${
                isAlert ? 'text-amber-400 font-semibold' : 'text-zinc-500'
              }`}
            >
              {count}
            </span>
          )}
        </button>
      </li>
    );
  };

  const renderMobileNavItem = (item: NavItemDef) => {
    const Icon = item.icon;
    const active = activeSection === item.id;
    const count = navCounts[item.id];
    return (
      <li key={item.id}>
        <button
          type="button"
          onClick={() => handleSelectNav(item.id)}
          className={`w-full min-h-[44px] flex items-center justify-between gap-3 rounded-lg px-3 text-sm font-medium ${
            active ? 'bg-zinc-800 text-white' : 'text-zinc-300'
          }`}
        >
          <span className="flex items-center gap-3 min-w-0">
            <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-amber-500' : 'text-zinc-500'}`} />
            <span className="truncate">{item.label}</span>
          </span>
          {count !== undefined && (
            <span className="text-xs font-mono tabular-nums text-amber-400">{count}</span>
          )}
        </button>
      </li>
    );
  };

  return (
    <div className="min-h-screen flex bg-[#F6F7F9]">
      {/* Persistent Collapsible Sidebar (visible from md: >= 768px and up) */}
      <aside
        className={`hidden md:flex md:flex-col md:fixed md:inset-y-0 md:left-0 z-40 bg-[#101318] text-zinc-200 border-r border-zinc-800/90 transition-[width] duration-200 ease-out no-print ${
          collapsed ? 'w-[72px]' : 'w-60'
        }`}
      >
        {/* Brand + Collapse Toggle */}
        <div
          className={`h-16 px-3.5 flex items-center border-b border-zinc-800/80 ${
            collapsed ? 'justify-center' : 'justify-between gap-2'
          }`}
        >
          {!collapsed && (
            <button
              type="button"
              onClick={() => handleSelectNav('dashboard')}
              className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
            >
              <img
                src="/assets/aistudio/IMG_8426_1452090c.jpeg"
                alt="AVA Construções"
                className="w-8 h-8 rounded-full object-cover border border-zinc-700 shrink-0"
              />
              <div className="min-w-0">
                <div className="text-sm font-bold tracking-tight text-white truncate">
                  AVA Control
                </div>
                <div className="text-[11px] text-zinc-500 truncate">AVA Construções</div>
              </div>
            </button>
          )}

          <button
            type="button"
            onClick={toggleCollapsed}
            title={collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
            aria-label={collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors cursor-pointer shrink-0"
          >
            {collapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Worksite Selector (only shown when expanded and user has > 1 worksite) */}
        {!collapsed && hasMultipleWorksites && (
          <div className="px-3.5 py-3 border-b border-zinc-800/80">
            <label className="block text-[11px] font-medium text-zinc-500 mb-1">Obra Ativa</label>
            <select
              aria-label="Selecionar obra ativa"
              value={selectedWorksiteId ?? ''}
              onChange={(e) =>
                setSelectedWorksiteId(e.target.value ? Number(e.target.value) : null)
              }
              className="w-full min-h-[36px] rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
            >
              <option value="">Todas as Obras ({worksites.length})</option>
              {worksites.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} — {w.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Streamlined Navigation: 4 Daily Links + Quiet Collapsible Secondary Tools */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5">
          <ul className="space-y-1">{PRIMARY_NAV_ITEMS.map(renderDesktopNavItem)}</ul>

          <div className="pt-3 border-t border-zinc-800/80">
            {!collapsed ? (
              <>
                <button
                  type="button"
                  onClick={() => setMoreToolsOpen((prev) => !prev)}
                  className="w-full flex items-center justify-between px-3 py-1.5 text-[11px] font-medium text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
                >
                  <span>Mais ferramentas</span>
                  {moreToolsOpen ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
                {moreToolsOpen && (
                  <ul className="mt-1 space-y-1">{SECONDARY_NAV_ITEMS.map(renderDesktopNavItem)}</ul>
                )}
              </>
            ) : (
              <ul className="space-y-1">{SECONDARY_NAV_ITEMS.map(renderDesktopNavItem)}</ul>
            )}
          </div>
        </nav>

        {/* Sidebar Footer */}
        <div className="p-3 border-t border-zinc-800/80 space-y-2.5">
          {!collapsed && <PWAInstallButton variant="sidebar" />}
          <div
            className={`flex items-center ${
              collapsed ? 'justify-center' : 'justify-between gap-2'
            }`}
          >
            {!collapsed && (
              <div className="min-w-0">
                <div className="text-xs font-medium text-zinc-200 truncate">
                  {user?.displayName || 'Proprietário'}
                </div>
                <div className="text-[11px] text-zinc-500 truncate">{user?.email}</div>
              </div>
            )}
            <button
              type="button"
              onClick={logout}
              title="Encerrar sessão"
              aria-label="Encerrar sessão"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Slide-Over Side Menu Drawer (< md) */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex no-print">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[1px]"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[84vw] bg-[#121417] text-zinc-100 h-full flex flex-col shadow-2xl">
            <div className="h-14 px-4 border-b border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <img
                  src="/assets/aistudio/IMG_8426_1452090c.jpeg"
                  alt="AVA Construções"
                  className="w-8 h-8 rounded-full object-cover border border-zinc-700"
                />
                <div>
                  <div className="font-bold text-sm text-white leading-tight">AVA Control</div>
                  <div className="text-[11px] text-zinc-400">AVA Construções</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Fechar menu"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {hasMultipleWorksites && (
              <div className="px-4 py-3 border-b border-zinc-800">
                <label className="block text-[11px] font-medium text-zinc-400 mb-1">Obra Ativa</label>
                <select
                  value={selectedWorksiteId ?? ''}
                  onChange={(e) =>
                    setSelectedWorksiteId(e.target.value ? Number(e.target.value) : null)
                  }
                  className="w-full min-h-[40px] rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 text-xs text-zinc-100"
                >
                  <option value="">Todas as Obras ({worksites.length})</option>
                  {worksites.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
              <ul className="space-y-1">{PRIMARY_NAV_ITEMS.map(renderMobileNavItem)}</ul>

              <div className="pt-3 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setMoreToolsOpen((prev) => !prev)}
                  className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  <span>Mais ferramentas</span>
                  {moreToolsOpen ? (
                    <ChevronDown className="w-4 h-4" />
                  ) : (
                    <ChevronRight className="w-4 h-4" />
                  )}
                </button>
                {moreToolsOpen && (
                  <ul className="mt-1 space-y-1">{SECONDARY_NAV_ITEMS.map(renderMobileNavItem)}</ul>
                )}
              </div>
            </nav>

            <div className="p-4 border-t border-zinc-800 space-y-2.5">
              <PWAInstallButton variant="sidebar" />
              <button
                type="button"
                onClick={logout}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-lg border border-zinc-700 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              >
                <LogOut className="w-4 h-4" />
                <span>Encerrar Sessão</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Content Area with responsive sidebar offset */}
      <div
        className={`flex-1 flex flex-col min-h-screen min-w-0 transition-[padding] duration-200 ease-out print:!pl-0 ${
          collapsed ? 'md:pl-[72px]' : 'md:pl-60'
        }`}
      >
        {/* Minimal Top Workspace Bar */}
        <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-sm border-b border-zinc-200/80 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Abrir menu lateral"
              className="md:hidden min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-zinc-200 text-zinc-800 hover:bg-zinc-100 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="min-w-0">
              <div className="text-xs text-zinc-400 hidden sm:flex items-center gap-1.5 truncate">
                <span>AVA Control</span>
                {activeSiteObj && (
                  <>
                    <span aria-hidden="true">/</span>
                    <span className="text-zinc-500 truncate max-w-[180px]">{activeSiteObj.name}</span>
                  </>
                )}
                <span aria-hidden="true">/</span>
                <span className="text-zinc-900 font-semibold">{SECTION_TITLES[activeSection]}</span>
              </div>
              <div className="text-sm font-semibold text-zinc-900 sm:hidden truncate">
                {SECTION_TITLES[activeSection]}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {hasMultipleWorksites && (
              <select
                aria-label="Obra ativa"
                value={selectedWorksiteId ?? ''}
                onChange={(e) =>
                  setSelectedWorksiteId(e.target.value ? Number(e.target.value) : null)
                }
                className={`${
                  collapsed ? 'block' : 'md:hidden'
                } max-w-[155px] sm:max-w-[210px] min-h-[34px] truncate rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-xs font-medium text-zinc-800`}
              >
                <option value="">Todas ({worksites.length})</option>
                {worksites.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            )}

            <input
              type="date"
              aria-label="Data operacional"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="hidden sm:block min-h-[34px] rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-mono text-zinc-700 focus:border-amber-600 focus:outline-none"
            />

            <button
              type="button"
              onClick={refresh}
              disabled={loading || !isOnline}
              title="Atualizar dados"
              aria-label="Atualizar dados"
              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900 disabled:opacity-40 cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </header>

        {/* Offline / Pending Sync Banner (only shown when offline or queue > 0) */}
        {(!isOnline || offlineQueue.length > 0) && (
          <div className="bg-amber-600 text-white px-4 py-2 text-xs font-medium flex items-center justify-between gap-3 no-print">
            <div className="flex items-center gap-2">
              <CloudOff className="w-4 h-4 shrink-0" />
              <span>
                {!isOnline
                  ? `Modo Offline ativo — apontamentos salvos localmente (${offlineQueue.length} na fila).`
                  : `${offlineQueue.length} apontamento(s) offline aguardando sincronização.`}
              </span>
            </div>
            {isOnline && offlineQueue.length > 0 && (
              <button
                type="button"
                disabled={syncing}
                onClick={syncOfflineQueue}
                className="inline-flex items-center gap-1 rounded bg-white/20 px-2.5 py-1 text-xs font-semibold hover:bg-white/30 cursor-pointer shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'Sincronizando...' : 'Sincronizar'}</span>
              </button>
            )}
          </div>
        )}

        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 pb-24 md:pb-12 print:!max-w-none print:!px-0 print:!py-0">
          {children}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation (< md only, thumb-zone primary field actions) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 h-[56px] pb-safe bg-white/95 backdrop-blur-md border-t border-zinc-200 grid grid-cols-5 items-center no-print">
        {(
          [
            { id: 'dashboard', label: 'Início', icon: LayoutDashboard },
            { id: 'apontamentos', label: 'Ponto', icon: CalendarCheck },
            { id: 'almoxarifado', label: 'Almox.', icon: HardHat },
            { id: 'equipes', label: 'Equipes', icon: Users },
          ] as Array<{
            id: NavSection;
            label: string;
            icon: React.ComponentType<{ className?: string }>;
          }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSelectNav(tab.id)}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 ${
                active ? 'text-amber-700 font-semibold' : 'text-zinc-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px]">{tab.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileDrawerOpen(true)}
          className="min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-zinc-500"
        >
          <Menu className="w-5 h-5" />
          <span className="text-[10px]">Menu</span>
        </button>
      </nav>

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="fixed bottom-16 md:bottom-5 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] no-print">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`rounded-lg border px-4 py-3 text-xs font-medium shadow-lg flex items-start justify-between gap-3 ${
                t.type === 'error'
                  ? 'bg-red-950 border-red-800 text-red-100'
                  : t.type === 'warning'
                    ? 'bg-amber-950 border-amber-700 text-amber-100'
                    : 'bg-zinc-900 border-zinc-700 text-zinc-100'
              }`}
            >
              <span>{t.text}</span>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="text-zinc-400 hover:text-white shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
