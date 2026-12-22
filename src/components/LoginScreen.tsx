import React from 'react';
import { LogIn, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { PWAInstallButton } from './PWAInstallButton';

export const LoginScreen: React.FC = () => {
  const { loginWithGoogle, authError } = useAuth();

  return (
    <div className="min-h-screen bg-[#111315] text-zinc-100 flex flex-col lg:flex-row">
      {/* Left Brand Architectural Panel */}
      <div className="lg:w-1/2 flex flex-col justify-between p-8 sm:p-12 lg:p-16 border-b lg:border-b-0 lg:border-r border-zinc-800/80 bg-[#15181C]">
        <div className="flex items-center gap-3.5">
          <img
            src="/assets/aistudio/IMG_8426_1452090c.jpeg"
            alt="AVA Construções"
            className="w-12 h-12 rounded-full object-cover border border-zinc-700"
          />
          <div>
            <div className="text-lg font-bold tracking-tight text-white">AVA Control</div>
            <div className="text-xs text-zinc-400">AVA Construções · Gestão de Canteiro</div>
          </div>
        </div>

        <div className="my-12 max-w-lg">
          <p className="text-xs font-medium tracking-wider text-amber-500 uppercase">
            Plataforma de Apontamento de Obras
          </p>
          <h1 className="mt-3 text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight">
            Controle diário de almoxarifado, EPIs, ferramentas e equipes.
          </h1>
          <p className="mt-4 text-sm sm:text-base text-zinc-400 leading-relaxed">
            Desenvolvido para operação rápida no canteiro. Controle retiradas e devoluções por
            ficha, saída e contabilidade de EPIs, ferramentas, equipamentos e equipes com
            sincronização offline automática e persistência em PostgreSQL.
          </p>

          <dl className="mt-8 grid grid-cols-2 gap-6 pt-8 border-t border-zinc-800">
            <div>
              <dt className="text-xs text-zinc-400">Operação de Campo</dt>
              <dd className="mt-1 text-sm font-medium text-zinc-100">
                PWA instalável com fila offline
              </dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-400">Almoxarifado &amp; EPIs</dt>
              <dd className="mt-1 text-sm font-medium text-zinc-100">
                Fichas unificadas e contabilidade de estoque
              </dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-400">Engenharia Técnica</dt>
              <dd className="mt-1 text-sm font-medium text-zinc-100">
                Calculadoras NBR &amp; IA assistida
              </dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-400">Segurança</dt>
              <dd className="mt-1 text-sm font-medium text-zinc-100">
                Acesso exclusivo ao proprietário
              </dd>
            </div>
          </dl>
        </div>

        <div className="text-xs text-zinc-500">
          AVA Construções · Ambiente dedicado de uso individual
        </div>
      </div>

      {/* Right Authentication Panel */}
      <div className="lg:w-1/2 flex items-center justify-center p-8 sm:p-12">
        <div className="w-full max-w-md">
          <div className="flex flex-col items-center text-center mb-8">
            <img
              src="/assets/aistudio/IMG_8426_1452090c.jpeg"
              alt="Logo AVA Construções"
              className="w-24 h-24 rounded-full object-cover border border-zinc-700 shadow-lg mb-5"
            />
            <h2 className="text-2xl font-bold text-white">Acesso do Proprietário</h2>
            <p className="mt-2 text-sm text-zinc-400">
              Entre com sua conta Google autorizada para acessar suas obras e apontamentos.
            </p>
          </div>

          {authError && (
            <div className="mb-5 rounded-lg border border-red-500/40 bg-red-950/50 px-4 py-3 text-sm text-red-200">
              {authError}
            </div>
          )}

          <button
            type="button"
            onClick={loginWithGoogle}
            className="w-full min-h-[48px] flex items-center justify-center gap-3 rounded-lg bg-amber-600 px-5 py-3 text-sm font-semibold text-white hover:bg-amber-500 transition-colors cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            <span>Entrar com Google</span>
          </button>

          <div className="mt-4 flex justify-center">
            <PWAInstallButton variant="inline" />
          </div>

          <div className="mt-8 pt-6 border-t border-zinc-800/80 flex items-start gap-3 text-xs text-zinc-400">
            <ShieldCheck className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <p>
              Política de acesso individual ativa: o primeiro login autenticado vincula este
              ambiente ao proprietário e bloqueia acessos externos não autorizados.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
