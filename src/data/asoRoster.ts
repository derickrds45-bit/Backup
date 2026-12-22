import { isSimilarWorkerName } from './teamRoster.ts';
import type { AsoExamType, AsoRecord } from '../types/ava.ts';

export interface AsoCadastroEntry {
  matricula: string;
  workerName: string;
  cpf: string;
  role: string;
  sector: string;
  admissionDate: string; // YYYY-MM-DD or ''
  situation: 'ativo' | 'afastado' | 'desligado';
}

export type AsoAlertLevel = 'vencido' | 'critico' | 'atencao' | 'proximo' | 'em_dia' | 'sem_data';

export interface AsoComputedStatus {
  level: AsoAlertLevel;
  daysRemaining: number | null;
  label: string;
  shortLabel: string;
  badgeClass: string;
  rowHighlightClass: string;
  excelBgHex: string;
  excelTextHex: string;
  priorityOrder: number;
}

export const ASO_EXAM_TYPE_LABELS: Record<AsoExamType, string> = {
  admissional: 'Admissional',
  periodico: 'Periódico',
  retorno_trabalho: 'Retorno ao Trabalho',
  mudanca_funcao: 'Mudança de Função',
  demissional: 'Demissional',
};

export function addMonthsISO(isoDate: string, months: number): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  // Clamp month overflow (e.g. Feb 29 + 12 months -> Feb 28)
  const expectedMonth = ((m - 1 + months) % 12 + 12) % 12;
  if (dt.getUTCMonth() !== expectedMonth) {
    dt.setUTCDate(0);
  }
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function formatCpf(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (digits.length !== 11) return (raw || '').trim();
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

export function parseFlexibleDateToISO(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const str = String(raw).trim();
  if (!str) return '';

  // Already YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;

  // Excel serial date number (e.g. 46261)
  if (/^\d{5}(\.\d+)?$/.test(str)) {
    const serial = Math.floor(Number(str));
    if (serial > 20000 && serial < 70000) {
      const epoch = new Date(Date.UTC(1899, 11, 30));
      epoch.setUTCDate(epoch.getUTCDate() + serial);
      return epoch.toISOString().slice(0, 10);
    }
  }

  // DD/MM/YYYY or M/D/YYYY
  const slash = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(str);
  if (slash) {
    const a = Number(slash[1]);
    const b = Number(slash[2]);
    let year = Number(slash[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    // Detect DD/MM vs MM/DD: if second number > 12, it's US MM/DD; otherwise assume BR DD/MM
    let month: number;
    let day: number;
    if (b > 12 && a <= 12) {
      month = a;
      day = b;
    } else {
      day = a;
      month = b;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return '';
}

export function computeAsoStatus(
  record: Pick<AsoRecord, 'expirationDate' | 'lastExamDate' | 'admissionDate' | 'validityMonths' | 'scheduledDate'>,
  referenceDateISO?: string
): AsoComputedStatus {
  const effectiveExp =
    record.expirationDate ||
    addMonthsISO(record.lastExamDate || record.admissionDate || '', record.validityMonths || 12);

  if (!effectiveExp || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveExp)) {
    return {
      level: 'sem_data',
      daysRemaining: null,
      label: 'Sem data de ASO',
      shortLabel: 'Sem data',
      badgeClass: 'bg-zinc-100 text-zinc-700 border-zinc-300',
      rowHighlightClass: 'bg-zinc-50/50',
      excelBgHex: '#E4E4E7',
      excelTextHex: '#3F3F46',
      priorityOrder: 4,
    };
  }

  const refISO = referenceDateISO || new Date().toISOString().slice(0, 10);
  const [ry, rm, rd] = refISO.split('-').map(Number);
  const [ey, em, ed] = effectiveExp.split('-').map(Number);
  const refMs = Date.UTC(ry, rm - 1, rd);
  const expMs = Date.UTC(ey, em - 1, ed);
  const diffDays = Math.round((expMs - refMs) / 86_400_000);

  if (diffDays < 0) {
    const overdue = Math.abs(diffDays);
    return {
      level: 'vencido',
      daysRemaining: diffDays,
      label: `Vencido há ${overdue} dia${overdue === 1 ? '' : 's'}`,
      shortLabel: `Vencido (-${overdue}d)`,
      badgeClass: 'bg-red-600 text-white border-red-700',
      rowHighlightClass: 'bg-red-50/60',
      excelBgHex: '#DC2626',
      excelTextHex: '#FFFFFF',
      priorityOrder: 0,
    };
  }

  if (diffDays <= 15) {
    return {
      level: 'critico',
      daysRemaining: diffDays,
      label: diffDays === 0 ? 'Vence hoje!' : `Vence em ${diffDays} dia${diffDays === 1 ? '' : 's'}`,
      shortLabel: diffDays === 0 ? 'Vence hoje' : `${diffDays}d (Urgente)`,
      badgeClass: 'bg-orange-600 text-white border-orange-700',
      rowHighlightClass: 'bg-orange-50/60',
      excelBgHex: '#EA580C',
      excelTextHex: '#FFFFFF',
      priorityOrder: 1,
    };
  }

  if (diffDays <= 30) {
    return {
      level: 'atencao',
      daysRemaining: diffDays,
      label: `Vence em ${diffDays} dias — agendar clínica`,
      shortLabel: `Vence em ${diffDays}d`,
      badgeClass: 'bg-amber-400 text-zinc-950 border-amber-500',
      rowHighlightClass: 'bg-amber-50/50',
      excelBgHex: '#FACC15',
      excelTextHex: '#18181B',
      priorityOrder: 2,
    };
  }

  if (diffDays <= 60) {
    return {
      level: 'proximo',
      daysRemaining: diffDays,
      label: `Vence em ${diffDays} dias`,
      shortLabel: `${diffDays} dias`,
      badgeClass: 'bg-sky-100 text-sky-900 border-sky-300',
      rowHighlightClass: '',
      excelBgHex: '#DBEAFE',
      excelTextHex: '#1E3A8A',
      priorityOrder: 3,
    };
  }

  return {
    level: 'em_dia',
    daysRemaining: diffDays,
    label: `Em dia (${diffDays} dias)`,
    shortLabel: `Em dia (${diffDays}d)`,
    badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
    rowHighlightClass: '',
    excelBgHex: '#D1FAE5',
    excelTextHex: '#065F46',
    priorityOrder: 5,
  };
}

// 118 employees extracted from "Controle ASO 2026 - ATMOSPHERE-1.xlsx - Cadastro.pdf"
export const ATMOSPHERE_ASO_CADASTRO: AsoCadastroEntry[] = [
  { matricula: '3043', workerName: 'Aelson Rodrigues de Souza', cpf: '311.187.648-97', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-08-27', situation: 'ativo' },
  { matricula: '2838', workerName: 'Alex de Jesus Conceição', cpf: '119.696.655-99', role: 'Servente', sector: 'ATMOSPHERE', admissionDate: '2026-02-16', situation: 'ativo' },
  { matricula: '3355', workerName: 'Adilhins Cordeiro Moreno', cpf: '973.146.415-87', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-08-27', situation: 'ativo' },
  { matricula: '3319', workerName: 'Alecandro Campos dos Santos', cpf: '864.254.695-60', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-08-12', situation: 'ativo' },
  { matricula: '2779', workerName: 'Alex Nascimento dos Santos', cpf: '049.173.095-06', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2023-12-04', situation: 'ativo' },
  { matricula: '3362', workerName: 'Alexandre dos Santos Silva', cpf: '085.577.074-01', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-08-27', situation: 'ativo' },
  { matricula: '2788', workerName: 'Alexandre Geraldo dos Santos', cpf: '142.277.198-95', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-02-03', situation: 'ativo' },
  { matricula: '2778', workerName: 'Antônio dos Santos Cardoso Vieira', cpf: '089.966.913-13', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2025-07-16', situation: 'ativo' },
  { matricula: '2902', workerName: 'Antônio Eduardo de Moura Soares', cpf: '050.037.273-05', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-03-02', situation: 'ativo' },
  { matricula: '3483', workerName: 'Antonio Elisson Alves de Sousa', cpf: '485.947.708-12', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-09-16', situation: 'ativo' },
  { matricula: '3397', workerName: 'Antonio Helio Vieira da Silva', cpf: '019.870.243-46', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-09-02', situation: 'ativo' },
  { matricula: '2777', workerName: 'Antônio Neto Gomes Silva', cpf: '774.988.603-68', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2025-08-12', situation: 'ativo' },
  { matricula: '3350', workerName: 'Auri Felipe da Silva Landim', cpf: '060.513.903-24', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-08-27', situation: 'ativo' },
  { matricula: '3092', workerName: 'Bruno de Almeida Rodrigues', cpf: '076.804.503-74', role: 'Pedreiro', sector: 'ATMOSPHERE', admissionDate: '2026-05-08', situation: 'ativo' },
  { matricula: '2986', workerName: 'Carlos Antonio Teles de Oliveira', cpf: '057.309.604-09', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-04-01', situation: 'ativo' },
  { matricula: '2798', workerName: 'Carlos Henrique do Nascimento Barros', cpf: '404.873.288-92', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-02-03', situation: 'ativo' },
  { matricula: '3041', workerName: 'Clécio Valdemar Antônio Silva de Jesus', cpf: '050.848.324-73', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-04-30', situation: 'ativo' },
  { matricula: '2830', workerName: 'Dalmira Trindade de Jesus', cpf: '055.748.853-28', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-02-09', situation: 'ativo' },
  { matricula: '2787', workerName: 'Damião da Silva Cunha', cpf: '298.188.898-60', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2024-08-23', situation: 'ativo' },
  { matricula: '3110', workerName: 'Domingos Evangelista dos Santos', cpf: '477.611.724-04', role: 'Enc. Armador', sector: 'ATMOSPHERE', admissionDate: '2026-05-15', situation: 'ativo' },
  { matricula: '3394', workerName: 'Edivaldo Lima da Silva', cpf: '007.841.443-11', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '', situation: 'ativo' },
  { matricula: '2769', workerName: 'Edmilson Santos Barbosa', cpf: '307.313.408-50', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '', situation: 'ativo' },
  { matricula: '3081', workerName: 'Ednaldo de Souza Barbosa', cpf: '043.267.047-29', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-05-08', situation: 'ativo' },
  { matricula: '2983', workerName: 'Ednaldo Lima da Silva', cpf: '059.462.184-41', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-04-16', situation: 'ativo' },
  { matricula: '2786', workerName: 'Elenildo dos Santos Gonçalves', cpf: '864.480.355-75', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-02-03', situation: 'ativo' },
  { matricula: '2899', workerName: 'Elídio de Jesus Rocha', cpf: '053.465.245-09', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-03-02', situation: 'ativo' },
  { matricula: '3217', workerName: 'Emerson Barbosa Quitéria', cpf: '113.656.864-69', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-07-03', situation: 'ativo' },
  { matricula: '2785', workerName: 'Emerson Nascimento de Moraes', cpf: '405.157.098-32', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-02-03', situation: 'ativo' },
  { matricula: '2783', workerName: 'Eronildo Soares das Chagas', cpf: '067.883.903-47', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-01-26', situation: 'ativo' },
  { matricula: '3080', workerName: 'Evanildo Barbosa Quiteria', cpf: '445.692.748-89', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-05-08', situation: 'ativo' },
  { matricula: '3079', workerName: 'Everton Pereira de Santana', cpf: '862.487.945-02', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-05-08', situation: 'ativo' },
  { matricula: '3046', workerName: 'Fabiano Barbosa Brandão', cpf: '083.142.216-51', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-04-30', situation: 'ativo' },
  { matricula: '2842', workerName: 'Fábio Sérgio da Silva', cpf: '889.028.543-53', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-02-16', situation: 'ativo' },
  { matricula: '2905', workerName: 'Francisco Das Chagas Pereira Macêdo', cpf: '048.533.523-92', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-03-04', situation: 'ativo' },
  { matricula: '3040', workerName: 'Francisco Jardel Pereira da Silva', cpf: '043.114.783-30', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-04-30', situation: 'ativo' },
  { matricula: '2913', workerName: 'Gabriel de Araújo Barros', cpf: '135.678.327-94', role: 'Servente', sector: 'ATMOSPHERE', admissionDate: '2026-03-10', situation: 'ativo' },
  { matricula: '2885', workerName: 'Genivaldo de Jesus Sena', cpf: '005.362.045-35', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-02-23', situation: 'ativo' },
  { matricula: '2984', workerName: 'Geovane Irineu Pereira', cpf: '033.110.494-62', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-04-17', situation: 'ativo' },
  { matricula: '3482', workerName: 'Helio Azevedo de Oliveira', cpf: '073.940.815-16', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-09-16', situation: 'ativo' },
  { matricula: '3442', workerName: 'Higor Micael de Moura Silva', cpf: '571.234.648-69', role: 'Servente', sector: 'ATMOSPHERE', admissionDate: '2026-09-08', situation: 'ativo' },
  { matricula: '2784', workerName: 'Ismael Alves da Silva', cpf: '079.265.153-70', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-02-03', situation: 'ativo' },
  { matricula: '3354', workerName: 'Ismael Fabiano da Silva', cpf: '077.044.554-35', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-08-27', situation: 'ativo' },
  { matricula: '3083', workerName: 'Itamar Gonçalo dos Santos', cpf: '235.477.328-59', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-05-08', situation: 'ativo' },
  { matricula: '2765', workerName: 'Jamilson Herculano Barbosa dos Santos', cpf: '975.379.425-87', role: 'Enc. Armação', sector: 'ATMOSPHERE', admissionDate: '2023-11-29', situation: 'ativo' },
  { matricula: '2831', workerName: 'Janduí Teles de Oliveira', cpf: '027.396.144-62', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-02-08', situation: 'ativo' },
  { matricula: '3379', workerName: 'Janiedson Rodrigues dos Santos', cpf: '100.838.084-93', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-09-02', situation: 'ativo' },
  { matricula: '3395', workerName: 'Jardson Reis dos Santos', cpf: '069.596.255-80', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-09-02', situation: 'ativo' },
  { matricula: '2789', workerName: 'Jaylson Brito Pessoa', cpf: '107.037.223-44', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-02-03', situation: 'ativo' },
  { matricula: '2782', workerName: 'Jean Fernandes Ferreira', cpf: '034.756.955-29', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2024-09-24', situation: 'ativo' },
  { matricula: '3044', workerName: 'João Paulo da Silva Melo', cpf: '989.432.433-91', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-04-30', situation: 'ativo' },
  { matricula: '2790', workerName: 'José Ailton dos Santos Gonçalves', cpf: '045.345.945-50', role: 'Enc. Carpintaria', sector: 'ATMOSPHERE', admissionDate: '2026-01-26', situation: 'ativo' },
  { matricula: '3398', workerName: 'José Claudio dos Santos', cpf: '100.974.894-76', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-09-02', situation: 'ativo' },
  { matricula: '2764', workerName: 'José de Campos dos Santos', cpf: '275.168.218-96', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2024-02-19', situation: 'ativo' },
  { matricula: '2762', workerName: 'José Domingos Dos Santos Gonçalves', cpf: '860.310.815-39', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2023-12-13', situation: 'ativo' },
  { matricula: '3216', workerName: 'José dos Santos Silva', cpf: '699.906.974-34', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-07-03', situation: 'ativo' },
  { matricula: '3211', workerName: 'José Edivan Dos Santos', cpf: '085.589.534-90', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-07-03', situation: 'ativo' },
  { matricula: '3082', workerName: 'José Erisvaldo da Silva', cpf: '941.094.513-53', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-05-08', situation: 'ativo' },
  { matricula: '2760', workerName: 'José Erlande Cardoso Vieira', cpf: '263.381.331-13', role: 'Enc. Carpintaria', sector: 'ATMOSPHERE', admissionDate: '2025-10-16', situation: 'ativo' },
  { matricula: '2985', workerName: 'José Ivo Alves do Nascimento', cpf: '032.987.884-06', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-04-16', situation: 'ativo' },
  { matricula: '2781', workerName: 'José Marco da Silva', cpf: '799.845.095-91', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2025-02-27', situation: 'ativo' },
  { matricula: 'PJ', workerName: 'Jose Ueudo Januario de Lima', cpf: '125.382.928-40', role: 'Mestre', sector: 'ATMOSPHERE', admissionDate: '', situation: 'ativo' },
  { matricula: '32045', workerName: 'Josiel da Silva Soares', cpf: '083.184.184-44', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '', situation: 'ativo' },
  { matricula: '3214', workerName: 'Juan Carlos de Moura', cpf: '114.769.034-09', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-07-03', situation: 'ativo' },
  { matricula: '2829', workerName: 'Jucival dos Santos de Jesus', cpf: '066.752.115-10', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-02-09', situation: 'ativo' },
  { matricula: '2841', workerName: 'Kleber de Souza Ribeiro', cpf: '082.369.305-80', role: 'Servente', sector: 'ATMOSPHERE', admissionDate: '2026-02-16', situation: 'ativo' },
  { matricula: '3042', workerName: 'Leandro Gomes da Costa', cpf: '047.644.653-88', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-04-30', situation: 'ativo' },
  { matricula: '2900', workerName: 'Lourisvane Ferreira da Silva', cpf: '080.970.693-85', role: 'Servente', sector: 'ATMOSPHERE', admissionDate: '2026-02-27', situation: 'ativo' },
  { matricula: '2840', workerName: 'Luiz Inácio Santos Santana', cpf: '046.975.975-59', role: 'Servente', sector: 'ATMOSPHERE', admissionDate: '2026-02-13', situation: 'ativo' },
  { matricula: '3472', workerName: 'Manoel José Fernandes da Silva', cpf: '829.072.343-15', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-09-17', situation: 'ativo' },
  { matricula: '2898', workerName: 'Marcelo Rodrigues Pereira', cpf: '066.768.055-10', role: 'Servente', sector: 'ATMOSPHERE', admissionDate: '2026-03-02', situation: 'ativo' },
  { matricula: '3443', workerName: 'Michell Gomes Rocha', cpf: '081.969.205-04', role: 'Servente', sector: 'ATMOSPHERE', admissionDate: '2026-09-08', situation: 'ativo' },
  { matricula: '2901', workerName: 'Paulo Rogério da Silva', cpf: '043.344.384-74', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2025-01-22', situation: 'ativo' },
  { matricula: '3213', workerName: 'Pedro Breno Bento de Oliveira', cpf: '864.941.185-18', role: 'Servente', sector: 'ATMOSPHERE', admissionDate: '2026-07-03', situation: 'ativo' },
  { matricula: '3215', workerName: 'Rafael Jesus dos Santos', cpf: '421.526.508-83', role: 'Servente', sector: 'ATMOSPHERE', admissionDate: '2026-07-03', situation: 'ativo' },
  { matricula: '3317', workerName: 'Rafael Lima da Silva', cpf: '057.282.845-40', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-08-12', situation: 'ativo' },
  { matricula: '2799', workerName: 'Raimundo Germano Maciel', cpf: '115.804.578-60', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2025-05-02', situation: 'ativo' },
  { matricula: '2791', workerName: 'Reginaldo Campos dos Santos', cpf: '522.085.405-89', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-02-03', situation: 'ativo' },
  { matricula: '2917', workerName: 'Renato Alves Gonçalves', cpf: '082.741.025-50', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-03-11', situation: 'ativo' },
  { matricula: '2758', workerName: 'Rogério Meirelles Dias', cpf: '408.314.538-28', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2025-08-11', situation: 'ativo' },
  { matricula: '3212', workerName: 'Ronaldo Paulino de Araujo Junior', cpf: '060.016.913-80', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-07-03', situation: 'ativo' },
  { matricula: '3439', workerName: 'Suemar Francisco das Chagas', cpf: '293.940.198-55', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-09-10', situation: 'ativo' },
  { matricula: '3399', workerName: 'Vagner Santos Ferreira', cpf: '205.150.168-88', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-09-02', situation: 'ativo' },
  { matricula: '3338', workerName: 'Valcrecio Leandro dos Santos', cpf: '365.594.758-59', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-08-12', situation: 'ativo' },
  { matricula: '3353', workerName: 'Vanderlei Santos Aragão', cpf: '324.044.668-52', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-02-09', situation: 'ativo' },
  { matricula: '2828', workerName: 'Veraldino Pereira da Rocha Filho', cpf: '860.755.395-06', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-02-09', situation: 'ativo' },
  { matricula: '2911', workerName: 'Wederson da Conceição Pereira', cpf: '476.742.248-56', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-03-05', situation: 'ativo' },
  { matricula: '3039', workerName: 'Willianne Cardoso Vieira', cpf: '055.748.853-28', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-02-13', situation: 'ativo' },
  { matricula: '2756', workerName: 'Wilson Campos Santana', cpf: '707.599.955-91', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-04-30', situation: 'ativo' },
  { matricula: '', workerName: 'Francisco Borges Pereira', cpf: '035.366.083-37', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-09-16', situation: 'ativo' },
  { matricula: '', workerName: 'Gabriel da Paixão Pereira', cpf: '052.845.685-75', role: 'Servente de Obra', sector: 'ATMOSPHERE', admissionDate: '2026-09-23', situation: 'ativo' },
  { matricula: '', workerName: 'Osmar Luis de Jesus Dionisio', cpf: '042.376.885-93', role: 'Servente de Obra', sector: 'ATMOSPHERE', admissionDate: '2026-09-23', situation: 'ativo' },
  { matricula: '', workerName: 'Moisés Araújo Machado', cpf: '034.345.412-25', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-09-23', situation: 'ativo' },
  { matricula: '', workerName: 'Adielson de Jesus Pereira', cpf: '605.683.013-66', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-09-29', situation: 'ativo' },
  { matricula: '', workerName: 'João Climar Silvestre de Sousa', cpf: '219.197.008-70', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-09-29', situation: 'ativo' },
  { matricula: '', workerName: 'Carlos Limar Santana do Nascimento', cpf: '312.431.418-24', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-09-29', situation: 'ativo' },
  { matricula: '', workerName: 'Ernane Ribeiro de Sousa', cpf: '020.326.993-46', role: 'Encarregado Armação', sector: 'ATMOSPHERE', admissionDate: '2026-10-01', situation: 'ativo' },
  { matricula: '', workerName: 'Leilson Ferreira dos Santos', cpf: '025.014.565-05', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-10-01', situation: 'ativo' },
  { matricula: '', workerName: 'Jose Raimundo Rocha Silva', cpf: '861.978.455-20', role: 'Servente de Obra', sector: 'ATMOSPHERE', admissionDate: '2026-10-01', situation: 'ativo' },
  { matricula: '', workerName: 'Lucas Farias da Silva', cpf: '128.457.584-56', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-10-01', situation: 'ativo' },
  { matricula: '', workerName: 'João Carlos Porfirio da Cruz', cpf: '083.690.214-92', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-10-01', situation: 'ativo' },
  { matricula: '', workerName: 'Valdson Torres de Lima', cpf: '098.490.424-78', role: 'Pedreiro', sector: 'ATMOSPHERE', admissionDate: '2026-10-01', situation: 'ativo' },
  { matricula: '', workerName: 'Jose Valmir Fernandes da Silva', cpf: '374.223.798-55', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-10-01', situation: 'ativo' },
  { matricula: '', workerName: 'Valdir Barbosa Vieira', cpf: '016.709.223-59', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-10-01', situation: 'ativo' },
  { matricula: '', workerName: 'Josevan Azevedo de Souza', cpf: '007.820.055-51', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-10-09', situation: 'ativo' },
  { matricula: '', workerName: 'Ailton de Carvalho Meneses', cpf: '038.866.593-99', role: 'Carpinteiro', sector: 'ATMOSPHERE', admissionDate: '2026-10-14', situation: 'ativo' },
  { matricula: '', workerName: 'Francinaldo Noberto de Melo', cpf: '028.147.774-40', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-10-22', situation: 'ativo' },
  { matricula: '', workerName: 'Vanderson Eduardo Marques de Oliveira', cpf: '339.725.888-01', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-10-22', situation: 'ativo' },
  { matricula: '', workerName: 'Luan Santos Ferreira', cpf: '089.937.445-05', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-10-22', situation: 'ativo' },
  { matricula: '', workerName: 'Lucas Antonio da Silva Oliveira', cpf: '140.192.144-25', role: 'Servente de Obra', sector: 'ATMOSPHERE', admissionDate: '2026-10-29', situation: 'ativo' },
  { matricula: '', workerName: 'Édson Flávio Batista da Silva', cpf: '103.352.974-55', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-10-29', situation: 'ativo' },
  { matricula: '', workerName: 'Edson Jeronimo da Silva', cpf: '104.992.604-81', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-11-05', situation: 'ativo' },
  { matricula: '', workerName: 'Ronaldo Santos Cirilo', cpf: '033.935.054-75', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-11-12', situation: 'ativo' },
  { matricula: '', workerName: 'Cesar Araujo dos Santos', cpf: '441.140.603-91', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-11-12', situation: 'ativo' },
  { matricula: '', workerName: 'João Paulo Barcelos da Rocha', cpf: '418.990.618-27', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-11-12', situation: 'ativo' },
  { matricula: '', workerName: 'Leidsson Barbosa de Jesus', cpf: '860.047.215-65', role: 'Servente de Obra', sector: 'ATMOSPHERE', admissionDate: '2026-11-12', situation: 'ativo' },
  { matricula: '', workerName: 'Jesuino Leandro da Silva', cpf: '266.985.688-80', role: 'Armador', sector: 'ATMOSPHERE', admissionDate: '2026-11-12', situation: 'ativo' },
  { matricula: 'PJ', workerName: 'Antonio dos Reis Pereira', cpf: '006.187.628-33', role: 'Mestre de Obras', sector: 'ATMOSPHERE', admissionDate: '2026-12-03', situation: 'ativo' },
  { matricula: '', workerName: 'Derick Soares Daniel', cpf: '491.159.778-03', role: 'Servente de Obra', sector: 'ATMOSPHERE', admissionDate: '2026-12-07', situation: 'ativo' },
];

export function normAsoName(name: string): string {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[()[\].,;:/\\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Known nickname / legacy spelling variants mapped to their exact canonical name in ATMOSPHERE_ASO_CADASTRO
export const ASO_NAME_ALIASES: Record<string, string> = {
  'jose uedo januario de lima': 'jose ueudo januario de lima',
  'jose uedo zezinho': 'jose ueudo januario de lima',
  'jose uedo': 'jose ueudo januario de lima',
  'zezinho': 'jose ueudo januario de lima',
  'antonio tonhao': 'antonio dos reis pereira',
  'tonhao': 'antonio dos reis pereira',
  'jose erlane cara gorda': 'jose erlande cardoso vieira',
  'jose erlane': 'jose erlande cardoso vieira',
  'jose ailton mancha': 'jose ailton dos santos goncalves',
  'jamison kiko': 'jamilson herculano barbosa dos santos',
  'jamilson kiko': 'jamilson herculano barbosa dos santos',
  'kiko': 'jamilson herculano barbosa dos santos',
  'ernane': 'ernane ribeiro de sousa',
  'derick soares': 'derick soares daniel',
  'itamar': 'itamar goncalo dos santos',
  'elerton pereira de santana': 'everton pereira de santana',
  'alessandro campos dos santos': 'alecandro campos dos santos',
  'alessandro campos': 'alecandro campos dos santos',
  'dalmiran trindade de jesus': 'dalmira trindade de jesus',
  'aelson rodrigues de sousa': 'aelson rodrigues de souza',
  'ednaldo de sousa barbosa': 'ednaldo de souza barbosa',
  'jose edvan dos santos': 'jose edivan dos santos',
  'valcresio leandro dos santos': 'valcrecio leandro dos santos',
  'cersar araujo dos santos': 'cesar araujo dos santos',
  'jucelino leandro da silva': 'jesuino leandro da silva',
  'jose campos': 'jose de campos dos santos',
  'rogerio meireles': 'rogerio meirelles dias',
  'rafael de jesus': 'rafael jesus dos santos',
  'michel gomes rocha': 'michell gomes rocha',
  'joao paulo barcelos': 'joao paulo barcelos da rocha',
  'carlos henrique nascimento de barros': 'carlos henrique do nascimento barros',
  'pedro breno bento de oliveria': 'pedro breno bento de oliveira',
  'renato alves gonlcalves': 'renato alves goncalves',
  'ronaldo paulino de araujo junio': 'ronaldo paulino de araujo junior',
};

const CANONICAL_INDEX_BY_NORM = new Map<string, number>();
ATMOSPHERE_ASO_CADASTRO.forEach((entry, idx) => {
  CANONICAL_INDEX_BY_NORM.set(normAsoName(entry.workerName), idx);
});

/**
 * Safely matches a worker name (and optional document/CPF string) to its exact
 * canonical index in ATMOSPHERE_ASO_CADASTRO (0..117), or returns -1 if the worker
 * is NOT part of the official ASO Cadastro roster.
 */
export function findCanonicalAsoIndex(name: string, documentOrCpf?: string | null): number {
  const norm = normAsoName(name);
  if (!norm) return -1;

  // 1. Exact normalized match
  const exact = CANONICAL_INDEX_BY_NORM.get(norm);
  if (exact !== undefined) return exact;

  // 2. Known alias / nickname / legacy typo match
  const aliasTarget = ASO_NAME_ALIASES[norm];
  if (aliasTarget) {
    const aliasIdx = CANONICAL_INDEX_BY_NORM.get(aliasTarget);
    if (aliasIdx !== undefined) return aliasIdx;
  }

  // 3. Secondary CPF match ONLY when first name also aligns (guards against duplicate CPF typo in source PDF)
  const docDigits = (documentOrCpf || '').replace(/\D/g, '');
  if (docDigits.length === 11) {
    const firstTok = norm.split(' ')[0] || '';
    const cpfMatches: number[] = [];
    ATMOSPHERE_ASO_CADASTRO.forEach((entry, idx) => {
      const entryDigits = entry.cpf.replace(/\D/g, '');
      if (entryDigits === docDigits) {
        const entryFirst = normAsoName(entry.workerName).split(' ')[0] || '';
        if (firstTok && entryFirst && (firstTok === entryFirst || firstTok.slice(0, 4) === entryFirst.slice(0, 4))) {
          cpfMatches.push(idx);
        }
      }
    });
    if (cpfMatches.length === 1) return cpfMatches[0];
  }

  // 4. Safe unambiguous fuzzy match (requires >= 2 tokens and exactly ONE matching entry in the 118 roster)
  const tokens = norm.split(' ').filter(Boolean);
  if (tokens.length >= 2) {
    const fuzzyMatches: number[] = [];
    ATMOSPHERE_ASO_CADASTRO.forEach((entry, idx) => {
      if (isSimilarWorkerName(entry.workerName, name)) {
        fuzzyMatches.push(idx);
      }
    });
    if (fuzzyMatches.length === 1) {
      return fuzzyMatches[0];
    }
  }

  return -1;
}

export function findCanonicalAsoEntry(
  name: string,
  documentOrCpf?: string | null
): AsoCadastroEntry | null {
  const idx = findCanonicalAsoIndex(name, documentOrCpf);
  return idx >= 0 ? ATMOSPHERE_ASO_CADASTRO[idx] : null;
}

export interface AsoControlEntry {
  matricula: string;
  workerName: string;
  cpf: string;
  role: string;
  sector: string;
  admissionDate: string;
  examType: AsoExamType;
  lastExamDate: string; // YYYY-MM-DD
  expirationDate: string; // YYYY-MM-DD
  validityMonths: number;
  situation: 'ativo' | 'afastado' | 'desligado';
}

interface RawAsoControlRow {
  workerName: string;
  lastExamDate: string;
  expirationDate: string;
}

// Exact 109 employees from updated "Controle ASO 2026 - ATMOSPHERE.pdf" (Controle ASOs sheet)
// Only employees listed in this sheet are tracked for ASO exam expiration & clinic scheduling.
const ATMOSPHERE_ASO_CONTROL_RAW: RawAsoControlRow[] = [
  // Updated & official roster (109 employees: 15 dates updated, +3 added, -1 removed)
  { workerName: 'Adilhins Cordeiro Moreno', lastExamDate: '2026-08-04', expirationDate: '2027-08-04' },
  { workerName: 'Aelson Rodrigues de Souza', lastExamDate: '2026-04-17', expirationDate: '2027-04-17' },
  { workerName: 'Ailton de Carvalho Meneses', lastExamDate: '2026-10-06', expirationDate: '2027-10-06' },
  { workerName: 'Alecandro Campos dos Santos', lastExamDate: '2026-07-15', expirationDate: '2027-07-15' },
  { workerName: 'Alex de Jesus Conceição', lastExamDate: '2026-01-29', expirationDate: '2027-01-29' },
  { workerName: 'Alex Nascimento dos Santos', lastExamDate: '2026-01-12', expirationDate: '2027-01-12' },
  { workerName: 'Alexandre dos Santos Silva', lastExamDate: '2026-08-21', expirationDate: '2027-08-21' },
  { workerName: 'Alexandre Geraldo dos Santos', lastExamDate: '2026-01-26', expirationDate: '2027-01-26' },
  { workerName: 'Antonio dos Reis Pereira', lastExamDate: '2026-11-24', expirationDate: '2027-11-24' },
  { workerName: 'Antônio dos Santos Cardoso Vieira', lastExamDate: '2026-07-27', expirationDate: '2027-07-27' },
  { workerName: 'Antônio Eduardo de Moura Soares', lastExamDate: '2026-02-18', expirationDate: '2027-02-18' },
  { workerName: 'Antonio Elisson Alves de Sousa', lastExamDate: '2026-09-09', expirationDate: '2027-09-09' },
  { workerName: 'Antônio Neto Gomes Silva', lastExamDate: '2026-08-03', expirationDate: '2027-08-03' },
  { workerName: 'Arthur Vicente Alves', lastExamDate: '2026-03-06', expirationDate: '2027-03-06' },
  { workerName: 'Auri Felipe da Silva Landim', lastExamDate: '2026-08-20', expirationDate: '2027-08-20' },
  { workerName: 'Bruno de Almeida Rodrigues', lastExamDate: '2026-05-05', expirationDate: '2027-05-05' },
  { workerName: 'Carlos Henrique do Nascimento Barros', lastExamDate: '2026-01-26', expirationDate: '2027-01-26' },
  { workerName: 'Carlos Limar Santana do Nascimento', lastExamDate: '2026-09-24', expirationDate: '2027-09-24' },
  { workerName: 'Cesar Araujo dos Santos', lastExamDate: '2026-11-06', expirationDate: '2027-11-06' },
  { workerName: 'Clécio Valdemar Antônio Silva de Jesus', lastExamDate: '2026-04-17', expirationDate: '2027-04-17' },
  { workerName: 'Dalmira Trindade de Jesus', lastExamDate: '2026-02-02', expirationDate: '2027-02-02' },
  { workerName: 'Damião da Silva Cunha', lastExamDate: '2026-08-12', expirationDate: '2027-08-12' },
  { workerName: 'Derick Soares Daniel', lastExamDate: '2026-11-27', expirationDate: '2027-11-27' },
  { workerName: 'Edivaldo Lima da Silva', lastExamDate: '2026-08-27', expirationDate: '2027-08-27' },
  { workerName: 'Edmilson Santos Barbosa', lastExamDate: '2026-10-13', expirationDate: '2027-10-13' },
  { workerName: 'Ednaldo de Souza Barbosa', lastExamDate: '2026-04-17', expirationDate: '2027-04-17' },
  { workerName: 'Ednaldo Lima da Silva', lastExamDate: '2026-03-30', expirationDate: '2027-03-30' },
  { workerName: 'Édson Flávio Batista da Silva', lastExamDate: '2026-10-26', expirationDate: '2027-10-26' },
  { workerName: 'Edson Jeronimo da Silva', lastExamDate: '2026-11-05', expirationDate: '2027-11-05' },
  { workerName: 'Elenildo dos Santos Gonçalves', lastExamDate: '2026-01-26', expirationDate: '2027-01-26' },
  { workerName: 'Elídio de Jesus Rocha', lastExamDate: '2026-02-13', expirationDate: '2027-02-13' },
  { workerName: 'Elton Gomes da Silva', lastExamDate: '2026-02-24', expirationDate: '2027-02-24' },
  { workerName: 'Emerson Barbosa Quitéria', lastExamDate: '2026-05-26', expirationDate: '2027-05-26' },
  { workerName: 'Emerson Nascimento de Moraes', lastExamDate: '2026-01-26', expirationDate: '2027-01-26' },
  { workerName: 'Ernane Ribeiro de Sousa', lastExamDate: '2026-09-25', expirationDate: '2027-09-25' },
  { workerName: 'Eronildo Soares das Chagas', lastExamDate: '2026-01-19', expirationDate: '2027-01-19' },
  { workerName: 'Evanildo Barbosa Quiteria', lastExamDate: '2026-04-30', expirationDate: '2027-04-30' },
  { workerName: 'Everton Pereira de Santana', lastExamDate: '2026-04-27', expirationDate: '2027-04-27' },
  { workerName: 'Fabiano Barbosa Brandão', lastExamDate: '2026-04-17', expirationDate: '2027-04-17' },
  { workerName: 'Fábio Sérgio da Silva', lastExamDate: '2026-02-05', expirationDate: '2027-02-05' },
  { workerName: 'Francinaldo Noberto de Melo', lastExamDate: '2026-10-16', expirationDate: '2027-10-16' },
  { workerName: 'Francisco Borges Pereira', lastExamDate: '2026-09-10', expirationDate: '2027-09-10' },
  { workerName: 'Francisco Das Chagas Pereira Macêdo', lastExamDate: '2026-02-16', expirationDate: '2027-02-16' },
  { workerName: 'Francisco Jardel Pereira da Silva', lastExamDate: '2026-04-17', expirationDate: '2027-04-17' },
  { workerName: 'Gabriel da Paixão Pereira', lastExamDate: '2026-09-22', expirationDate: '2027-09-22' },
  { workerName: 'Genivaldo de Jesus Sena', lastExamDate: '2026-02-13', expirationDate: '2027-03-13' },
  { workerName: 'Geovane Irineu Pereira', lastExamDate: '2026-04-10', expirationDate: '2027-04-10' },
  { workerName: 'Helio Azevedo de Oliveira', lastExamDate: '2026-09-09', expirationDate: '2027-09-09' },
  { workerName: 'Ismael Alves da Silva', lastExamDate: '2026-01-26', expirationDate: '2027-01-26' },
  { workerName: 'Itamar Gonçalo dos Santos', lastExamDate: '2026-04-17', expirationDate: '2027-04-17' },
  { workerName: 'Jamilson Herculano Barbosa dos Santos', lastExamDate: '2026-01-12', expirationDate: '2027-01-12' },
  { workerName: 'Janduí Teles de Oliveira', lastExamDate: '2026-01-29', expirationDate: '2027-01-29' },
  { workerName: 'Janiedson Rodrigues dos Santos', lastExamDate: '2026-08-31', expirationDate: '2027-08-31' },
  { workerName: 'Jardson Reis dos Santos', lastExamDate: '2026-08-27', expirationDate: '2027-08-27' },
  { workerName: 'Jaylson Brito Pessoa', lastExamDate: '2026-01-26', expirationDate: '2027-01-26' },
  { workerName: 'Jean Fernandes Ferreira', lastExamDate: '2026-09-29', expirationDate: '2027-09-29' },
  { workerName: 'Jesuino Leandro da Silva', lastExamDate: '2026-11-17', expirationDate: '2027-11-17' },
  { workerName: 'João Carlos Porfirio da Cruz', lastExamDate: '2026-09-29', expirationDate: '2027-09-29' },
  { workerName: 'João Climar Silvestre de Sousa', lastExamDate: '2026-09-24', expirationDate: '2027-09-24' },
  { workerName: 'João Paulo Barcelos da Rocha', lastExamDate: '2026-11-06', expirationDate: '2027-11-06' },
  { workerName: 'João Paulo da Silva Melo', lastExamDate: '2026-04-17', expirationDate: '2027-04-17' },
  { workerName: 'José Ailton dos Santos Gonçalves', lastExamDate: '2026-01-14', expirationDate: '2027-01-14' },
  { workerName: 'José Claudio dos Santos', lastExamDate: '2026-08-27', expirationDate: '2027-08-27' },
  { workerName: 'José de Campos dos Santos', lastExamDate: '2026-01-28', expirationDate: '2027-01-28' },
  { workerName: 'José Domingos Dos Santos Gonçalves', lastExamDate: '2026-01-12', expirationDate: '2027-01-12' },
  { workerName: 'José dos Santos Silva', lastExamDate: '2026-06-10', expirationDate: '2027-06-10' },
  { workerName: 'José Edivan Dos Santos', lastExamDate: '2026-06-19', expirationDate: '2027-06-19' },
  { workerName: 'José Erisvaldo da Silva', lastExamDate: '2026-04-30', expirationDate: '2027-04-30' },
  { workerName: 'José Erlande Cardoso Vieira', lastExamDate: '2026-10-02', expirationDate: '2027-10-02' },
  { workerName: 'José Ivo Alves do Nascimento', lastExamDate: '2026-04-01', expirationDate: '2027-04-01' },
  { workerName: 'José Marco da Silva', lastExamDate: '2026-02-24', expirationDate: '2027-02-24' },
  { workerName: 'Jose Raimundo Rocha Silva', lastExamDate: '2026-09-28', expirationDate: '2027-09-28' },
  { workerName: 'José Uedo Januário de Lima', lastExamDate: '2026-01-30', expirationDate: '2027-01-30' },
  { workerName: 'Jose Valmir Fernandes da Silva', lastExamDate: '2026-09-29', expirationDate: '2027-09-29' },
  { workerName: 'Josevan Azevedo de Souza', lastExamDate: '2026-10-05', expirationDate: '2027-10-05' },
  { workerName: 'Josiel da Silva Soares', lastExamDate: '2026-04-20', expirationDate: '2027-04-20' },
  { workerName: 'Juan Carlos de Moura', lastExamDate: '2026-06-10', expirationDate: '2027-06-10' },
  { workerName: 'Jucival dos Santos de Jesus', lastExamDate: '2026-01-30', expirationDate: '2027-01-30' },
  { workerName: 'Kleber de Souza Ribeiro', lastExamDate: '2026-02-02', expirationDate: '2027-02-02' },
  { workerName: 'Leandro Gomes da Costa', lastExamDate: '2026-04-17', expirationDate: '2027-04-17' },
  { workerName: 'Leidsson Barbosa de Jesus', lastExamDate: '2026-11-10', expirationDate: '2027-11-10' },
  { workerName: 'Luan Santos Ferreira', lastExamDate: '2026-10-16', expirationDate: '2027-10-16' },
  { workerName: 'Lucas Antonio da Silva Oliveira', lastExamDate: '2026-10-26', expirationDate: '2027-10-26' },
  { workerName: 'Lucas Farias da Silva', lastExamDate: '2026-09-29', expirationDate: '2027-09-29' },
  { workerName: 'Manoel José Fernandes da Silva', lastExamDate: '2026-09-18', expirationDate: '2027-09-18' },
  { workerName: 'Marcelo Rodrigues Pereira', lastExamDate: '2026-06-20', expirationDate: '2027-06-20' },
  { workerName: 'Michell Gomes Rocha', lastExamDate: '2026-08-28', expirationDate: '2027-08-28' },
  { workerName: 'Moisés Araújo Machado', lastExamDate: '2026-09-15', expirationDate: '2027-09-15' },
  { workerName: 'Osmar Luis de Jesus Dionisio', lastExamDate: '2026-09-22', expirationDate: '2027-09-22' },
  { workerName: 'Paulo Rogério da Silva', lastExamDate: '2026-01-13', expirationDate: '2027-01-13' },
  { workerName: 'Pedro Breno Bento de Oliveira', lastExamDate: '2026-05-26', expirationDate: '2027-05-26' },
  { workerName: 'Rafael Jesus dos Santos', lastExamDate: '2026-06-10', expirationDate: '2027-06-10' },
  { workerName: 'Rafael Lima da Silva', lastExamDate: '2026-08-05', expirationDate: '2027-08-05' },
  { workerName: 'Raimundo Germano Maciel', lastExamDate: '2026-04-24', expirationDate: '2027-04-24' },
  { workerName: 'Reginaldo Campos dos Santos', lastExamDate: '2026-01-26', expirationDate: '2027-01-26' },
  { workerName: 'Renato Alves Gonçalves', lastExamDate: '2026-02-24', expirationDate: '2027-02-24' },
  { workerName: 'Rogério Meirelles Dias', lastExamDate: '2026-08-03', expirationDate: '2027-08-03' },
  { workerName: 'Ronaldo Paulino de Araujo Junior', lastExamDate: '2026-06-18', expirationDate: '2027-06-18' },
  { workerName: 'Ronaldo Santos Cirilo', lastExamDate: '2026-11-09', expirationDate: '2027-11-09' },
  { workerName: 'Suemar Francisco das Chagas', lastExamDate: '2026-09-09', expirationDate: '2027-09-09' },
  { workerName: 'Vagner Santos Ferreira', lastExamDate: '2026-08-20', expirationDate: '2027-08-20' },
  { workerName: 'Valcrecio Leandro dos Santos', lastExamDate: '2026-08-05', expirationDate: '2027-08-05' },
  { workerName: 'Valdir Barbosa Vieira', lastExamDate: '2026-09-29', expirationDate: '2027-09-29' },
  { workerName: 'Valdson Torres de Lima', lastExamDate: '2026-09-29', expirationDate: '2027-09-29' },
  { workerName: 'Vanderson Eduardo Marques de Oliveira', lastExamDate: '2026-10-16', expirationDate: '2027-10-16' },
  { workerName: 'Veraldino Pereira da Rocha Filho', lastExamDate: '2026-01-29', expirationDate: '2027-01-29' },
  { workerName: 'Wederson da Conceição Pereira', lastExamDate: '2026-02-24', expirationDate: '2027-02-24' },
  { workerName: 'Willianne Cardoso Vieira', lastExamDate: '2026-04-20', expirationDate: '2027-04-20' },
  { workerName: 'Wilson Campos Santana', lastExamDate: '2026-02-05', expirationDate: '2027-02-05' },
];

export const ATMOSPHERE_ASO_CONTROL: AsoControlEntry[] = ATMOSPHERE_ASO_CONTROL_RAW.map((row) => {
  const cad = findCanonicalAsoEntry(row.workerName);
  return {
    matricula: cad?.matricula || '',
    workerName: cad?.workerName || row.workerName,
    cpf: cad?.cpf || '',
    role: cad?.role || '',
    sector: cad?.sector || 'ATMOSPHERE',
    admissionDate: cad?.admissionDate || '',
    examType: 'periodico' as const,
    lastExamDate: row.lastExamDate,
    expirationDate: row.expirationDate,
    validityMonths: 12,
    situation: cad?.situation || 'ativo',
  };
});

const ASO_CONTROL_INDEX_BY_CAD_IDX = new Map<number, number>();
const ASO_CONTROL_INDEX_BY_NORM_NAME = new Map<string, number>();
ATMOSPHERE_ASO_CONTROL.forEach((entry, controlIdx) => {
  const norm = normAsoName(entry.workerName);
  if (norm && !ASO_CONTROL_INDEX_BY_NORM_NAME.has(norm)) {
    ASO_CONTROL_INDEX_BY_NORM_NAME.set(norm, controlIdx);
  }
  const cadIdx = findCanonicalAsoIndex(entry.workerName, entry.cpf);
  if (cadIdx >= 0) {
    ASO_CONTROL_INDEX_BY_CAD_IDX.set(cadIdx, controlIdx);
  }
});

/**
 * Matches a worker name (and optional CPF) to its index in ATMOSPHERE_ASO_CONTROL (0..108),
 * or returns -1 if that employee is NOT tracked in the Controle ASOs sheet.
 */
export function findCanonicalAsoControlIndex(
  name: string,
  documentOrCpf?: string | null
): number {
  const cadIdx = findCanonicalAsoIndex(name, documentOrCpf);
  if (cadIdx >= 0) {
    const mapped = ASO_CONTROL_INDEX_BY_CAD_IDX.get(cadIdx);
    if (mapped !== undefined) return mapped;
  }

  const norm = normAsoName(name);
  if (!norm) return -1;

  const exact = ASO_CONTROL_INDEX_BY_NORM_NAME.get(norm);
  if (exact !== undefined) return exact;

  const aliasTarget = ASO_NAME_ALIASES[norm];
  if (aliasTarget) {
    const aliased = ASO_CONTROL_INDEX_BY_NORM_NAME.get(aliasTarget);
    if (aliased !== undefined) return aliased;
  }

  const tokens = norm.split(' ').filter(Boolean);
  if (tokens.length >= 2) {
    const fuzzyMatches: number[] = [];
    ATMOSPHERE_ASO_CONTROL.forEach((entry, idx) => {
      if (isSimilarWorkerName(entry.workerName, name)) {
        fuzzyMatches.push(idx);
      }
    });
    if (fuzzyMatches.length === 1) {
      return fuzzyMatches[0];
    }
  }

  return -1;
}


