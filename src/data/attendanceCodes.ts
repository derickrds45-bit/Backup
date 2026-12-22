import type { AttendanceStatus } from '../types/ava.ts';
import { isSimilarWorkerName } from './teamRoster.ts';

export interface AttendanceCodeDef {
  id: string;
  status: AttendanceStatus;
  overtimeHours?: number;
  shortLabel: string;
  description: string;
  bgClass: string;
  textClass: string;
  swatchHex: string;
  textHex: string;
  workDayCredit: number; // 1, 0.5, or 0
  countsAsAbsence?: boolean;
  isSystemColumn?: boolean;
}

export const ATTENDANCE_CODES: AttendanceCodeDef[] = [
  {
    id: '1',
    status: 'presente',
    overtimeHours: 0,
    shortLabel: '1',
    description: 'Um dia trabalhado',
    bgClass: 'bg-white hover:bg-zinc-50',
    textClass: 'text-zinc-900',
    swatchHex: '#FFFFFF',
    textHex: '#18181B',
    workDayCredit: 1,
  },
  {
    id: '1+1',
    status: 'presente',
    overtimeHours: 1,
    shortLabel: '1+1',
    description: '1 dia trabalhado + 1 Hora Extra',
    bgClass: 'bg-emerald-50 hover:bg-emerald-100',
    textClass: 'text-emerald-950 font-bold',
    swatchHex: '#ECFDF5',
    textHex: '#064E3B',
    workDayCredit: 1,
  },
  {
    id: '1+2',
    status: 'presente',
    overtimeHours: 2,
    shortLabel: '1+2',
    description: '1 dia trabalhado + 2 Horas Extras',
    bgClass: 'bg-emerald-100 hover:bg-emerald-200',
    textClass: 'text-emerald-950 font-bold',
    swatchHex: '#D1FAE5',
    textHex: '#064E3B',
    workDayCredit: 1,
  },
  {
    id: '1+3',
    status: 'presente',
    overtimeHours: 3,
    shortLabel: '1+3',
    description: '1 dia trabalhado + 3 Horas Extras',
    bgClass: 'bg-teal-100 hover:bg-teal-200',
    textClass: 'text-teal-950 font-bold',
    swatchHex: '#CCFBF1',
    textHex: '#134E4A',
    workDayCredit: 1,
  },
  {
    id: '0,5',
    status: 'meio_periodo',
    overtimeHours: 0,
    shortLabel: '0,5',
    description: 'Trabalhou até 12h - faltou à tarde',
    bgClass: 'bg-[#595959] hover:bg-[#4A4A4A]',
    textClass: 'text-white',
    swatchHex: '#595959',
    textHex: '#FFFFFF',
    workDayCredit: 0.5,
  },
  {
    id: 'F',
    status: 'falta',
    overtimeHours: 0,
    shortLabel: 'F',
    description: 'Falta Injustificada',
    bgClass: 'bg-[#7030A0] hover:bg-[#5E2687]',
    textClass: 'text-white',
    swatchHex: '#7030A0',
    textHex: '#FFFFFF',
    workDayCredit: 0,
    countsAsAbsence: true,
  },
  {
    id: 'AT',
    status: 'atestado',
    overtimeHours: 0,
    shortLabel: 'AT',
    description: 'Atestado Médico',
    bgClass: 'bg-[#E066C0] hover:bg-[#CE52AE]',
    textClass: 'text-white',
    swatchHex: '#E066C0',
    textHex: '#FFFFFF',
    workDayCredit: 0,
  },
  {
    id: 'DH',
    status: 'declaracao_horas',
    overtimeHours: 0,
    shortLabel: 'DH',
    description: 'Declaração de horas meio período',
    bgClass: 'bg-[#B8860B] hover:bg-[#9E7309]',
    textClass: 'text-white',
    swatchHex: '#B8860B',
    textHex: '#FFFFFF',
    workDayCredit: 0.5,
  },
  {
    id: 'LP',
    status: 'licenca_paternidade',
    overtimeHours: 0,
    shortLabel: 'LP',
    description: 'Licença Paternidade',
    bgClass: 'bg-[#00B0F0] hover:bg-[#0099D4]',
    textClass: 'text-white',
    swatchHex: '#00B0F0',
    textHex: '#FFFFFF',
    workDayCredit: 0,
  },
  {
    id: 'AF',
    status: 'afastado_inss',
    overtimeHours: 0,
    shortLabel: 'AF',
    description: 'Afastado INSS',
    bgClass: 'bg-[#FF2E93] hover:bg-[#E0207E]',
    textClass: 'text-white',
    swatchHex: '#FF2E93',
    textHex: '#FFFFFF',
    workDayCredit: 0,
  },
  {
    id: 'FR',
    status: 'ferias',
    overtimeHours: 0,
    shortLabel: 'FR',
    description: 'Férias',
    bgClass: 'bg-[#2E8B2E] hover:bg-[#247224]',
    textClass: 'text-white',
    swatchHex: '#2E8B2E',
    textHex: '#FFFFFF',
    workDayCredit: 0,
  },
  {
    id: 'FC',
    status: 'ferias_col',
    overtimeHours: 0,
    shortLabel: 'F.Col',
    description: 'Férias Coletivas',
    bgClass: 'bg-[#BFD7ED] hover:bg-[#A8C8E6]',
    textClass: 'text-[#1E3A5F]',
    swatchHex: '#BFD7ED',
    textHex: '#1E3A5F',
    workDayCredit: 0,
  },
  {
    id: 'REC',
    status: 'recesso',
    overtimeHours: 0,
    shortLabel: 'REC',
    description: 'Recesso',
    bgClass: 'bg-[#BAE6FD] hover:bg-[#7DD3FC]',
    textClass: 'text-[#0C4A6E]',
    swatchHex: '#BAE6FD',
    textHex: '#0C4A6E',
    workDayCredit: 0,
  },
  {
    id: 'DM',
    status: 'demissao',
    overtimeHours: 0,
    shortLabel: 'DM',
    description: 'Demissão',
    bgClass: 'bg-[#00008B] hover:bg-[#00006E]',
    textClass: 'text-white',
    swatchHex: '#00008B',
    textHex: '#FFFFFF',
    workDayCredit: 0,
  },
  {
    id: 'PRE',
    status: 'pre_admissao',
    overtimeHours: 0,
    shortLabel: '—',
    description: 'Dias anteriores à admissão',
    bgClass: 'bg-[#141414] hover:bg-[#262626]',
    textClass: 'text-zinc-400',
    swatchHex: '#141414',
    textHex: '#A1A1AA',
    workDayCredit: 0,
  },
  {
    id: 'IN',
    status: 'comeco_obra',
    overtimeHours: 0,
    shortLabel: 'Início',
    description: 'Começo na Obra',
    bgClass: 'bg-[#FDE49E] hover:bg-[#FBD674]',
    textClass: 'text-amber-950',
    swatchHex: '#FDE49E',
    textHex: '#451A03',
    workDayCredit: 1,
  },
  {
    id: 'FER',
    status: 'feriado',
    overtimeHours: 0,
    shortLabel: 'FER',
    description: 'Feriado',
    bgClass: 'bg-[#FFFF00] hover:bg-[#F2EE00]',
    textClass: 'text-zinc-900',
    swatchHex: '#FFFF00',
    textHex: '#18181B',
    workDayCredit: 0,
  },
];

export const CALENDAR_DAY_COLORS = {
  sabado: {
    label: 'SÁBADO (Trabalham)',
    bgClass: 'bg-[#92D050]',
    softBgClass: 'bg-[#92D050]/25',
    textClass: 'text-zinc-950',
    hex: '#92D050',
  },
  domingo: {
    label: 'DOMINGO (Sem expediente)',
    bgClass: 'bg-[#FF0000]',
    softBgClass: 'bg-[#FF0000]/15',
    textClass: 'text-white',
    hex: '#FF0000',
  },
  feriado: {
    label: 'FERIADO',
    bgClass: 'bg-[#FFFF00]',
    softBgClass: 'bg-[#FFFF00]/35',
    textClass: 'text-zinc-950',
    hex: '#FFFF00',
  },
};

export function getDisplayForRecord(
  status: AttendanceStatus,
  overtimeHours: number
): { label: string; bgClass: string; textClass: string; swatchHex: string; textHex: string; credit: number } {
  if (status === 'presente') {
    const ot = Math.round((overtimeHours || 0) * 10) / 10;
    if (ot > 0) {
      const otText = Number.isInteger(ot) ? String(ot) : ot.toFixed(1).replace('.', ',');
      return {
        label: `1+${otText}`,
        bgClass: ot >= 2 ? 'bg-emerald-100' : 'bg-emerald-50',
        textClass: 'text-emerald-950 font-bold',
        swatchHex: ot >= 2 ? '#D1FAE5' : '#ECFDF5',
        textHex: '#064E3B',
        credit: 1,
      };
    }
    return {
      label: '1',
      bgClass: 'bg-white',
      textClass: 'text-zinc-900 font-semibold',
      swatchHex: '#FFFFFF',
      textHex: '#18181B',
      credit: 1,
    };
  }
  const found = ATTENDANCE_CODES.find((c) => c.status === status);
  if (found) {
    return {
      label: found.shortLabel,
      bgClass: found.bgClass.split(' ')[0],
      textClass: `${found.textClass} font-bold`,
      swatchHex: found.swatchHex,
      textHex: found.textHex,
      credit: found.workDayCredit,
    };
  }
  return {
    label: '',
    bgClass: 'bg-white',
    textClass: 'text-zinc-700',
    swatchHex: '#FFFFFF',
    textHex: '#3F3F46',
    credit: 0,
  };
}

export function parseSpreadsheetCellValue(
  rawValue: unknown
): { status: AttendanceStatus; overtimeHours: number } | null {
  if (rawValue === null || rawValue === undefined) return null;
  const raw = String(rawValue).trim();
  if (!raw) return null;
  const upper = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ');

  if (upper === '1' || upper === '1,0' || upper === '1.0' || upper === 'P' || upper === 'PRESENTE') {
    return { status: 'presente', overtimeHours: 0 };
  }
  const plusMatch = upper.match(/^1\s*\+\s*(\d+(?:[.,]\d+)?)$/);
  if (plusMatch) {
    const ot = parseFloat(plusMatch[1].replace(',', '.'));
    return { status: 'presente', overtimeHours: Number.isFinite(ot) ? ot : 1 };
  }
  if (upper === '0,5' || upper === '0.5' || upper === 'MEIO' || upper === 'MEIO PERIODO') {
    return { status: 'meio_periodo', overtimeHours: 0 };
  }
  if (upper === 'F' || upper === 'FALTA' || upper === 'FI') {
    return { status: 'falta', overtimeHours: 0 };
  }
  if (upper === 'AT' || upper === 'ATESTADO') {
    return { status: 'atestado', overtimeHours: 0 };
  }
  if (upper === 'LP' || upper.includes('PATERNIDADE')) {
    return { status: 'licenca_paternidade', overtimeHours: 0 };
  }
  if (upper === 'AF' || upper.includes('INSS') || upper.includes('AFASTAD')) {
    return { status: 'afastado_inss', overtimeHours: 0 };
  }
  if (upper.includes('FERIAS COL') || upper === 'F.COL' || upper === 'FC' || upper === 'COLETIVA') {
    return { status: 'ferias_col', overtimeHours: 0 };
  }
  if (upper === 'REC' || upper.includes('RECESSO')) {
    return { status: 'recesso', overtimeHours: 0 };
  }
  if (upper === 'FR' || upper === 'FERIAS') {
    return { status: 'ferias', overtimeHours: 0 };
  }
  if (upper === 'DM' || upper === 'DEMISSAO' || upper === 'DEMITIDO') {
    return { status: 'demissao', overtimeHours: 0 };
  }
  if (upper === 'DH' || upper.includes('DECLARACAO')) {
    return { status: 'declaracao_horas', overtimeHours: 0 };
  }
  if (upper === 'FER' || upper === 'FERIADO') {
    return { status: 'feriado', overtimeHours: 0 };
  }
  if (upper === 'IN' || upper === 'INICIO' || upper.includes('COMECO')) {
    return { status: 'comeco_obra', overtimeHours: 0 };
  }
  if (upper === 'PRE' || upper.includes('ADMISSAO')) {
    return { status: 'pre_admissao', overtimeHours: 0 };
  }
  return null;
}

function normRosterKey(name: string): string {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[()[\].,;:/\\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

let cachedRosterMetaByNorm: Map<string, { company: string; registry: string }> | null = null;

function getRosterMetaByNorm(): Map<string, { company: string; registry: string }> {
  if (!cachedRosterMetaByNorm) {
    cachedRosterMetaByNorm = new Map();
    for (const entry of ATMOSPHERE_ROSTER) {
      cachedRosterMetaByNorm.set(normRosterKey(entry.fullName), {
        company: entry.company,
        registry: entry.registry,
      });
    }
  }
  return cachedRosterMetaByNorm;
}

const DEC2026_NAME_ALIASES: Record<string, string[]> = {
  'alecandro campos dos santos': ['alessandro campos dos santos', 'alessandro campos'],
  'dalmira trindade de jesus': ['dalmiran trindade de jesus'],
  'valcrecio leandro dos santos': ['valcresio leandro dos santos'],
  'jose edivan dos santos': ['jose edvan dos santos'],
  'aelson rodrigues de souza': ['aelson rodrigues de sousa'],
  'ednaldo de souza barbosa': ['ednaldo de sousa barbosa'],
  'carlos henrique do nascimento barros': ['carlos henrique nascimento de barros'],
  'ronaldo paulino de araujo junior': ['ronaldo paulino de araujo junio'],
  'pedro breno bento de oliveira': ['pedro breno bento de oliveria'],
  'renato alves goncalves': ['renato alves gonlcalves'],
  'cesar araujo dos santos': ['cersar araujo dos santos'],
  'jesuino leandro da silva': ['jucelino leandro da silva'],
  'rogerio meirelles dias': ['rogerio meireles'],
  'jose de campos dos santos': ['jose campos'],
  'jamilson herculano barbosa dos santos': ['jamison kiko', 'jamilson herculano'],
  'jose ailton dos santos goncalves': ['jose ailton mancha'],
};

let cachedRosterExactMap: Map<string, RosterEntry> | null = null;
let cachedRosterAliasMap: Map<string, RosterEntry> | null = null;

function ensureRosterLookupCaches() {
  if (cachedRosterExactMap && cachedRosterAliasMap) return;
  cachedRosterExactMap = new Map();
  cachedRosterAliasMap = new Map();
  for (const entry of ATMOSPHERE_ROSTER) {
    const key = normRosterKey(entry.fullName);
    cachedRosterExactMap.set(key, entry);
    const aliases = DEC2026_NAME_ALIASES[key];
    if (aliases) {
      for (const al of aliases) {
        cachedRosterAliasMap.set(normRosterKey(al), entry);
      }
    }
  }
}

export function findMatchingDec2026RosterEntry(fullName?: string | null): RosterEntry | null {
  if (!fullName) return null;
  ensureRosterLookupCaches();
  const key = normRosterKey(fullName);
  if (!key) return null;
  const exact = cachedRosterExactMap!.get(key);
  if (exact) return exact;
  const byAlias = cachedRosterAliasMap!.get(key);
  if (byAlias) return byAlias;
  for (const entry of ATMOSPHERE_ROSTER) {
    if (isSimilarWorkerName(fullName, entry.fullName)) {
      return entry;
    }
  }
  return null;
}

const EXCLUDED_FROM_ATTENDANCE_ALL_MONTHS = new Set<string>([
  'vanderlei santos aragao',
  'elton gomes da silva',
  'elton gomes',
]);

/**
 * Checks whether a worker belongs to the official monthly attendance sheet when one is active.
 * - Permanently excludes workers explicitly removed from attendance (e.g., Vanderlei Santos Aragão, Elton Gomes da Silva).
 * - For December 2026 ('2026-12'), strictly matches the 105 active employees from apontamento_Dezembro.pdf.
 */
export function isWorkerInMonthlyAttendanceSheet(
  fullName: string | null | undefined,
  monthKey: string
): boolean {
  const norm = normRosterKey(fullName || '');
  if (!norm) return false;
  if (EXCLUDED_FROM_ATTENDANCE_ALL_MONTHS.has(norm)) {
    return false;
  }
  if (monthKey === '2026-12') {
    return findMatchingDec2026RosterEntry(fullName) !== null;
  }
  return true;
}

export function parseWorkerRegistryMeta(
  document?: string | null,
  fullName?: string | null
): {
  company: string;
  registry: string;
} {
  const raw = (document || '').trim();
  const match = raw.match(/^(AVA|VA)\s*[·|-]\s*Reg\.?\s*(\S+)/i);
  if (match) {
    return { company: match[1].toUpperCase(), registry: match[2] };
  }
  const regOnly = raw.match(/^Reg\.?\s*(\S+)/i);
  if (regOnly) {
    return { company: 'AVA', registry: regOnly[1] };
  }
  if (fullName) {
    const matched = findMatchingDec2026RosterEntry(fullName);
    if (matched) return { company: matched.company, registry: matched.registry };
    const byName = getRosterMetaByNorm().get(normRosterKey(fullName));
    if (byName) return byName;
  }
  const digits = raw.replace(/\D/g, '');
  if (!raw || digits.length === 11) {
    return { company: 'AVA', registry: '' };
  }
  return { company: 'AVA', registry: raw };
}

export interface RosterEntry {
  order: number;
  registry: string;
  fullName: string;
  company: 'AVA' | 'VA';
  worksiteLabel: string;
  role: string;
  collectiveVacationDec?: boolean;
}

// Planilha oficial de Apontamentos de Dezembro — Obra ATMOSPHERE (105 colaboradores ativos; linha 6 Elton Gomes da Silva destacada em vermelho/desligado)
export const ATMOSPHERE_ROSTER: RosterEntry[] = [
  { order: 1, registry: '6', fullName: 'Jamilson Herculano Barbosa dos Santos', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Encarregado Armação', collectiveVacationDec: true },
  { order: 2, registry: '18', fullName: 'Alex Nascimento dos Santos', company: 'VA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 3, registry: '10', fullName: 'José Domingos Dos Santos Gonçalves', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 4, registry: '11', fullName: 'José de Campos dos Santos', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 5, registry: '14', fullName: 'José Marco da Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 7, registry: '17', fullName: 'Raimundo Germano Maciel', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 8, registry: '20', fullName: 'Rogério Meirelles Dias', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 9, registry: '21', fullName: 'Antônio Neto Gomes Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 10, registry: '5', fullName: 'Damião da Silva Cunha', company: 'VA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 11, registry: '70', fullName: 'Jean Fernandes Ferreira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 12, registry: '9', fullName: 'Paulo Rogério da Silva', company: 'VA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 13, registry: '11', fullName: 'Edmilson Santos Barbosa', company: 'VA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 14, registry: '12', fullName: 'Antônio dos Santos Cardoso Vieira', company: 'VA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 15, registry: '13', fullName: 'José Erlande Cardoso Vieira', company: 'VA', worksiteLabel: 'ATMOSPHERE', role: 'Encarregado Carpintaria', collectiveVacationDec: true },
  { order: 16, registry: '14', fullName: 'Eronildo Soares das Chagas', company: 'VA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 17, registry: '15', fullName: 'José Ailton dos Santos Gonçalves', company: 'VA', worksiteLabel: 'ATMOSPHERE', role: 'Encarregado Carpintaria', collectiveVacationDec: true },
  { order: 18, registry: '25', fullName: 'Emerson Nascimento de Moraes', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 19, registry: '24', fullName: 'Ismael Alves da Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 20, registry: '30', fullName: 'Jaylson Brito Pessoa', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 21, registry: '29', fullName: 'Elenildo dos Santos Gonçalves', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 22, registry: '28', fullName: 'Alexandre Geraldo dos Santos', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 23, registry: '27', fullName: 'Reginaldo Campos dos Santos', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 24, registry: '26', fullName: 'Carlos Henrique do Nascimento Barros', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 25, registry: '31', fullName: 'Veraldino Pereira da Rocha Filho', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 26, registry: '32', fullName: 'Janduí Teles de Oliveira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 27, registry: '33', fullName: 'Dalmira Trindade de Jesus', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 28, registry: '17', fullName: 'Jucival dos Santos de Jesus', company: 'VA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 29, registry: '37', fullName: 'Alex de Jesus Conceição', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Servente de Obra', collectiveVacationDec: true },
  { order: 30, registry: '36', fullName: 'Kleber de Souza Ribeiro', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Servente de Obra', collectiveVacationDec: true },
  { order: 31, registry: '34', fullName: 'Wilson Campos Santana', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 32, registry: '35', fullName: 'Fábio Sérgio da Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 33, registry: '40', fullName: 'Genivaldo de Jesus Sena', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 34, registry: '44', fullName: 'Marcelo Rodrigues Pereira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Servente de Obra', collectiveVacationDec: true },
  { order: 35, registry: '43', fullName: 'Antônio Eduardo de Moura Soares', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 36, registry: '42', fullName: 'Elídio de Jesus Rocha', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 37, registry: '45', fullName: 'Francisco Das Chagas Pereira Macêdo', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 38, registry: '46', fullName: 'Wederson da Conceição Pereira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 39, registry: '48', fullName: 'Renato Alves Gonçalves', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 40, registry: '51', fullName: 'José Ivo Alves do Nascimento', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 41, registry: '52', fullName: 'Ednaldo Lima da Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 42, registry: '53', fullName: 'Geovane Irineu Pereira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 43, registry: '57', fullName: 'Leandro Gomes da Costa', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 44, registry: '55', fullName: 'Josiel da Silva Soares', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 45, registry: '56', fullName: 'Willianne Cardoso Vieira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 46, registry: '58', fullName: 'João Paulo da Silva Melo', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 47, registry: '59', fullName: 'Aelson Rodrigues de Souza', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 48, registry: '60', fullName: 'Clécio Valdemar Antônio Silva de Jesus', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 49, registry: '61', fullName: 'Fabiano Barbosa Brandão', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 50, registry: '62', fullName: 'Francisco Jardel Pereira da Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 51, registry: '67', fullName: 'José Erisvaldo da Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 52, registry: '64', fullName: 'Evanildo Barbosa Quiteria', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 53, registry: '65', fullName: 'Ednaldo de Souza Barbosa', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 54, registry: '66', fullName: 'Itamar Gonçalo dos Santos', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 55, registry: '63', fullName: 'Everton Pereira de Santana', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 56, registry: '68', fullName: 'Bruno de Almeida Rodrigues', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Pedreiro', collectiveVacationDec: true },
  { order: 57, registry: '77', fullName: 'Juan Carlos de Moura', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 58, registry: '71', fullName: 'José dos Santos Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 59, registry: '72', fullName: 'José Edivan Dos Santos', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 60, registry: '76', fullName: 'Pedro Breno Bento de Oliveira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Servente de Obra', collectiveVacationDec: true },
  { order: 61, registry: '78', fullName: 'Rafael Jesus dos Santos', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Ajudante', collectiveVacationDec: true },
  { order: 62, registry: '74', fullName: 'Ronaldo Paulino de Araujo Junior', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 63, registry: '75', fullName: 'Emerson Barbosa Quitéria', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 64, registry: '84', fullName: 'Alecandro Campos dos Santos', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 65, registry: '81', fullName: 'Rafael Lima da Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 66, registry: '80', fullName: 'Valcrecio Leandro dos Santos', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 67, registry: '90', fullName: 'Auri Felipe da Silva Landim', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 68, registry: '85', fullName: 'Adilhins Cordeiro Moreno', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 69, registry: '91', fullName: 'Alexandre dos Santos Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 70, registry: '97', fullName: 'Janiedson Rodrigues dos Santos', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 71, registry: '100', fullName: 'Edivaldo Lima da Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 72, registry: '98', fullName: 'Jardson Reis dos Santos', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 73, registry: '95', fullName: 'José Claudio dos Santos', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 74, registry: '96', fullName: 'Vagner Santos Ferreira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 75, registry: '105', fullName: 'Suemar Francisco das Chagas', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 76, registry: '102', fullName: 'Michell Gomes Rocha', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Servente de Obra', collectiveVacationDec: true },
  { order: 77, registry: '110', fullName: 'Manoel José Fernandes da Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 78, registry: '109', fullName: 'Helio Azevedo de Oliveira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 79, registry: '107', fullName: 'Antonio Elisson Alves de Sousa', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 80, registry: '108', fullName: 'Francisco Borges Pereira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 81, registry: '113', fullName: 'Moisés Araújo Machado', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 82, registry: '112', fullName: 'Osmar Luis de Jesus Dionisio', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Servente de Obra', collectiveVacationDec: true },
  { order: 83, registry: '111', fullName: 'Gabriel da Paixão Pereira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Servente de Obra', collectiveVacationDec: true },
  { order: 84, registry: '115', fullName: 'João Climar Silvestre de Sousa', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 85, registry: '116', fullName: 'Carlos Limar Santana do Nascimento', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 86, registry: '118', fullName: 'Ernane Ribeiro de Sousa', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Encarregado Armação', collectiveVacationDec: true },
  { order: 87, registry: '117', fullName: 'José Raimundo Rocha Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Servente de Obra', collectiveVacationDec: true },
  { order: 88, registry: '120', fullName: 'Lucas Farias da Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 89, registry: '121', fullName: 'João Carlos Porfirio da Cruz', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 90, registry: '122', fullName: 'Valdson Torres de Lima', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Pedreiro', collectiveVacationDec: true },
  { order: 91, registry: '124', fullName: 'José Valmir Fernandes da Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 92, registry: '123', fullName: 'Valdir Barbosa Vieira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 93, registry: '125', fullName: 'Josevan Azevedo de Souza', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 94, registry: '126', fullName: 'Ailton de Carvalho Meneses', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Carpinteiro', collectiveVacationDec: true },
  { order: 95, registry: '128', fullName: 'Francinaldo Noberto de Melo', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 96, registry: '127', fullName: 'Vanderson Eduardo Marques de Oliveira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 97, registry: '129', fullName: 'Luan Santos Ferreira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 98, registry: '132', fullName: 'Lucas Antonio da Silva Oliveira', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Servente de Obra', collectiveVacationDec: true },
  { order: 99, registry: '131', fullName: 'Édson Flávio Batista da Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 100, registry: '134', fullName: 'Edson Jeronimo da Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 101, registry: '138', fullName: 'Ronaldo Santos Cirilo', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 102, registry: '135', fullName: 'Cesar Araujo dos Santos', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 103, registry: '136', fullName: 'João Paulo Barcelos da Rocha', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 104, registry: '137', fullName: 'Jesuino Leandro da Silva', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Armador', collectiveVacationDec: true },
  { order: 105, registry: '139', fullName: 'Leidsson Barbosa de Jesus', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Servente de Obra', collectiveVacationDec: true },
  { order: 106, registry: '141', fullName: 'Derick Soares Daniel', company: 'AVA', worksiteLabel: 'ATMOSPHERE', role: 'Servente de Obra', collectiveVacationDec: true },
];
