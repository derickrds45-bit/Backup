import React, { useState } from 'react';
import { LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AvaDataProvider, useAvaData } from './context/AvaDataContext';
import { LoginScreen } from './components/LoginScreen';
import { LayoutShell } from './components/LayoutShell';
import { DashboardView } from './components/DashboardView';
import { AttendanceView } from './components/AttendanceView';
import { TravelMealsView } from './components/TravelMealsView';
import { AsoControlView } from './components/AsoControlView';
import { WorksitesView } from './components/WorksitesView';
import { TeamsWorkersView } from './components/TeamsWorkersView';
import { WarehouseView } from './components/WarehouseView';
import { EquipmentView } from './components/EquipmentView';
import { CalculatorsView } from './components/CalculatorsView';
import { ReportsAiView } from './components/ReportsAiView';
import { SystemBackupView } from './components/SystemBackupView';
import type { NavSection } from './types/ava';

const AuthenticatedApp: React.FC = () => {
  const { user, loading: authLoading, logout } = useAuth();
  const { data, loading: dataLoading, accessDeniedMessage, loadError, refresh } = useAvaData();
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#111315] flex items-center justify-center text-zinc-300">
        <div className="flex flex-col items-center gap-3">
          <img
            src="/assets/aistudio/IMG_8426_1452090c.jpeg"
            alt="AVA Control"
            className="w-16 h-16 rounded-full object-cover border border-zinc-700"
          />
          <p className="text-xs font-medium text-zinc-400">Carregando AVA Control...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  if (accessDeniedMessage) {
    return (
      <div className="min-h-screen bg-[#111315] flex items-center justify-center p-6 text-zinc-100">
        <div className="max-w-md w-full rounded-xl border border-zinc-800 bg-[#181B1F] p-8 text-center">
          <ShieldAlert className="w-10 h-10 text-amber-500 mx-auto" />
          <h1 className="mt-4 text-lg font-bold text-white">Acesso Exclusivo do Proprietário</h1>
          <p className="mt-2 text-sm text-zinc-400">{accessDeniedMessage}</p>
          <p className="mt-2 text-xs text-zinc-500">Conta atual: {user.email}</p>
          <button
            type="button"
            onClick={logout}
            className="mt-6 min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-amber-600 px-5 text-sm font-semibold text-white hover:bg-amber-500 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Trocar Conta</span>
          </button>
        </div>
      </div>
    );
  }

  if (loadError && !data) {
    return (
      <div className="min-h-screen bg-[#F5F6F7] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-zinc-200 bg-white p-8 text-center">
          <h1 className="text-lg font-bold text-zinc-900">Não foi possível carregar os dados</h1>
          <p className="mt-2 text-sm text-zinc-600">{loadError}</p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={refresh}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 text-sm font-semibold text-white cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Tentar Novamente</span>
            </button>
            <button
              type="button"
              onClick={logout}
              className="min-h-[42px] rounded-lg border border-zinc-300 px-4 text-sm font-medium text-zinc-700 cursor-pointer"
            >
              Sair
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <LayoutShell activeSection={activeSection} onNavigate={setActiveSection}>
      {dataLoading && !data ? (
        <div className="space-y-4">
          <div className="h-8 w-64 rounded-lg bg-zinc-200 animate-pulse" />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-28 rounded-xl bg-white border border-zinc-200 animate-pulse" />
            ))}
          </div>
        </div>
      ) : (
        <>
          {activeSection === 'dashboard' && <DashboardView onNavigate={setActiveSection} />}
          {activeSection === 'apontamentos' && <AttendanceView />}
          {activeSection === 'viagens' && <TravelMealsView />}
          {activeSection === 'aso' && <AsoControlView />}
          {activeSection === 'obras' && <WorksitesView />}
          {activeSection === 'equipes' && <TeamsWorkersView />}
          {activeSection === 'almoxarifado' && <WarehouseView />}
          {activeSection === 'equipamentos' && <EquipmentView />}
          {activeSection === 'calculadoras' && <CalculatorsView />}
          {activeSection === 'relatorios' && <ReportsAiView />}
          {activeSection === 'sistema' && <SystemBackupView />}
        </>
      )}
    </LayoutShell>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <AvaDataProvider>
        <AuthenticatedApp />
      </AvaDataProvider>
    </AuthProvider>
  );
}
