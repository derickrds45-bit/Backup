import { isSimilarWorkerName } from './teamRoster.ts';
import type {
  TravelMealOverrides,
  TravelPassenger,
  TravelPassengerStatus,
  TravelTrip,
  Worker,
} from '../types/ava.ts';

export interface TravelSeedPassengerDef {
  workerName: string;
  cpf: string;
  travelStatus: TravelPassengerStatus;
  tower?: string;
}

/**
 * Exact 41-employee list from "lista_viagem_semana_completa.pdf"
 * Viagem da Semana — Torres G e H (saída sexta 11/12/2026, ausentes sábado 12/12/2026).
 * Antônio Neto Gomes Silva foi retirado conforme solicitado.
 */
export const WEEK_DEC11_TRAVEL_LIST: TravelSeedPassengerDef[] = [
  { workerName: 'Aelson Rodrigues de Souza', cpf: '311.187.648-97', travelStatus: 'ida_volta' },
  { workerName: 'Alexandre Geraldo dos Santos', cpf: '142.277.198-95', travelStatus: 'ida_volta' },
  { workerName: 'Clécio Valdemar Antônio Silva de Jesus', cpf: '050.848.324-73', travelStatus: 'ida_volta' },
  { workerName: 'Dalmira Trindade de Jesus', cpf: '055.748.853-28', travelStatus: 'ida_volta' },
  { workerName: 'Edmilson Santos Barbosa', cpf: '307.313.408-50', travelStatus: 'ida_volta' },
  { workerName: 'Ednaldo de Souza Barbosa', cpf: '043.267.047-29', travelStatus: 'ida_volta' },
  { workerName: 'Emerson Barbosa Quiteria', cpf: '113.656.864-69', travelStatus: 'ida_volta' },
  { workerName: 'Emerson Nascimento de Moraes', cpf: '405.157.098-32', travelStatus: 'ida_volta' },
  { workerName: 'Evanildo Barbosa Quiteria', cpf: '445.692.748-89', travelStatus: 'ida_volta' },
  { workerName: 'Fábio Sérgio da Silva', cpf: '889.028.543-53', travelStatus: 'ida_volta' },
  { workerName: 'Jamilson Herculano Barbosa dos Santos', cpf: '975.379.425-87', travelStatus: 'ida_volta' },
  { workerName: 'Jardson Reis dos Santos', cpf: '069.596.255-80', travelStatus: 'ida_volta' },
  { workerName: 'José Ailton dos Santos Gonçalves', cpf: '045.345.945-50', travelStatus: 'ida_volta' },
  { workerName: 'José Claudio dos Santos', cpf: '100.974.894-76', travelStatus: 'ida_volta' },
  { workerName: 'Juan Carlos de Moura', cpf: '114.769.034-09', travelStatus: 'ida_volta' },
  { workerName: 'Rafael Lima da Silva', cpf: '057.282.845-40', travelStatus: 'ida_volta' },
  { workerName: 'Raimundo Germano Maciel', cpf: '115.804.578-60', travelStatus: 'ida_volta' },
  { workerName: 'Veraldino Pereira da Rocha Filho', cpf: '860.755.395-06', travelStatus: 'ida_volta' },
  { workerName: 'Moisés Araújo Machado', cpf: '034.345.412-25', travelStatus: 'ida_volta' },
  { workerName: 'João Climar Silvestre de Sousa', cpf: '219.197.008-70', travelStatus: 'ida_volta' },
  { workerName: 'Carlos Limar Santana do Nascimento', cpf: '312.431.418-24', travelStatus: 'ida_volta' },
  { workerName: 'Jose Raimundo Rocha Silva', cpf: '861.978.455-20', travelStatus: 'ida_volta' },
  { workerName: 'Valdson Torres de Lima', cpf: '098.490.424-78', travelStatus: 'ida_volta' },
  { workerName: 'Valdir Barbosa Vieira', cpf: '016.709.223-59', travelStatus: 'ida_volta' },
  { workerName: 'Auri Felipe da Silva Landim', cpf: '060.513.903-24', travelStatus: 'ida_volta' },
  { workerName: 'Itamar Gonçalo dos Santos', cpf: '235.477.328-59', travelStatus: 'ida_volta' },
  { workerName: 'Valcrecio Leandro Dos Santos', cpf: '365.594.758-59', travelStatus: 'ida_volta' },
  { workerName: 'Ronaldo Santos Cirilo', cpf: '033.935.054-75', travelStatus: 'ida_volta' },
  { workerName: 'Cersar Araujo Dos Santos', cpf: '441.140.603-91', travelStatus: 'ida_volta' },
  { workerName: 'Jucelino Leandro Da Silva', cpf: '266.985.688-80', travelStatus: 'ida_volta' },
  { workerName: 'Elídio de Jesus Rocha', cpf: '053.465.245-09', travelStatus: 'ida_volta' },
  { workerName: 'Jean Fernandes Ferreira', cpf: '034.756.955-29', travelStatus: 'ida_volta' },
  { workerName: 'Renato Alves Gonçalves', cpf: '082.741.025-50', travelStatus: 'ida_volta' },
  { workerName: 'Wederson da Conceição Pereira', cpf: '476.742.248-56', travelStatus: 'ida_volta' },
  { workerName: 'Wilson Campos Santana', cpf: '707.599.955-91', travelStatus: 'ida_volta' },
  { workerName: 'Josevan Azevedo de Souza', cpf: '007.820.055-51', travelStatus: 'ida_volta' },
  { workerName: 'Vanderson Eduardo Marques de Oliveira', cpf: '339.725.888-01', travelStatus: 'ida_volta' },
  { workerName: 'Luan Santos Ferreira', cpf: '089.937.445-05', travelStatus: 'ida_volta' },
  { workerName: 'Alessandro Campos', cpf: '864.254.695-60', travelStatus: 'ida_volta' },
  { workerName: 'Jose Campos', cpf: '275.168.218-96', travelStatus: 'ida_volta' },
  { workerName: 'Rogerio Meireles', cpf: '408.314.538-28', travelStatus: 'ida_volta' },
];

export const TRAVEL_STATUS_LABELS: Record<TravelPassengerStatus, string> = {
  ida_volta: 'Ida / Volta',
  volta: 'Somente Volta',
  ida: 'Somente Ida',
  nao_informado: 'Não informado',
};

export const TRAVEL_TRIP_TYPE_LABELS: Record<TravelTrip['tripType'], string> = {
  rotacao_semanal: 'Rodízio Semanal',
  recesso: 'Recesso Geral',
  extra: 'Viagem Extra',
};

export const TOWER_ROTATION_OPTIONS = [
  'Torre A',
  'Torre B',
  'Torre G',
  'Torre H',
  'Adm',
] as const;

/**
 * Known spelling / nickname aliases between travel PDFs and site worker roster.
 */
const KNOWN_NAME_ALIASES: Record<string, string[]> = {
  'cersar araujo dos santos': ['cesar araujo dos santos'],
  'jucelino leandro da silva': ['jesuino leandro da silva'],
  'alessandro campos': ['alessandro campos dos santos', 'alecandro campos dos santos'],
  'jose campos': ['jose de campos dos santos'],
  'rogerio meireles': ['rogerio meirelles dias'],
  'dalmira trindade de jesus': ['dalmiran trindade de jesus'],
  'valcrecio leandro dos santos': ['valcresio leandro dos santos'],
  'jamilson herculano barbosa dos santos': ['jamison kiko', 'jamilson herculano'],
  'jose ailton dos santos goncalves': ['jose ailton mancha'],
};

export function normalizeTravelName(name: string): string {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[()[\].,;:/\\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesTravelPassengerToWorker(
  passenger: { workerId?: number | null; workerName: string },
  worker: Pick<Worker, 'id' | 'fullName'>
): boolean {
  if (passenger.workerId && passenger.workerId === worker.id) return true;
  if (isSimilarWorkerName(passenger.workerName, worker.fullName)) return true;

  const pNorm = normalizeTravelName(passenger.workerName);
  const wNorm = normalizeTravelName(worker.fullName);
  if (!pNorm || !wNorm) return false;
  if (pNorm === wNorm) return true;

  const aliases = KNOWN_NAME_ALIASES[pNorm];
  if (aliases) {
    for (const alias of aliases) {
      if (wNorm === alias || isSimilarWorkerName(alias, worker.fullName)) {
        return true;
      }
    }
  }
  return false;
}

export function findMatchingWorkerId(
  passengerName: string,
  workersList: Array<Pick<Worker, 'id' | 'fullName'>>
): number | null {
  for (const w of workersList) {
    if (matchesTravelPassengerToWorker({ workerName: passengerName }, w)) {
      return w.id;
    }
  }
  return null;
}

export function parseMealOverrides(rawJson: string | null | undefined): TravelMealOverrides {
  if (!rawJson) return {};
  try {
    const parsed = JSON.parse(rawJson);
    if (parsed && typeof parsed === 'object') {
      return parsed as TravelMealOverrides;
    }
    return {};
  } catch {
    return {};
  }
}

export function addDaysISO(isoDate: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export interface TripLifecycleMeta {
  status: 'agendada' | 'concluida';
  isCompleted: boolean;
  completedAt: string;
  completedDate: string;
  completedNotes: string;
  returnedPassengerIdSet: Set<number>;
  returnedDates: Record<string, string>;
  returnedCount: number;
  totalPassengers: number;
}

/**
 * Extracts lifecycle status (agendada | concluida) and return checklist progress
 * from a trip's persisted JSON metadata.
 */
export function getTripLifecycleMeta(
  trip: Pick<TravelTrip, 'mealOverridesJson' | 'returnDate'>,
  tripPassengers?: Array<Pick<TravelPassenger, 'id'>>
): TripLifecycleMeta {
  const overrides = parseMealOverrides(trip.mealOverridesJson);
  const isCompleted = overrides.tripStatus === 'concluida';
  const completedAt = overrides.completedAt || '';
  const completedDate =
    completedAt && /^\d{4}-\d{2}-\d{2}/.test(completedAt)
      ? completedAt.slice(0, 10)
      : isCompleted
        ? trip.returnDate
        : '';
  const rawReturned = Array.isArray(overrides.returnedPassengerIds)
    ? overrides.returnedPassengerIds.filter((id) => typeof id === 'number' && Number.isFinite(id))
    : [];
  const passengerIdSet = tripPassengers ? new Set(tripPassengers.map((p) => p.id)) : null;
  const validReturned = passengerIdSet
    ? rawReturned.filter((id) => passengerIdSet.has(id))
    : rawReturned;
  const returnedPassengerIdSet = new Set<number>(
    isCompleted && tripPassengers && validReturned.length === 0
      ? tripPassengers.map((p) => p.id)
      : validReturned
  );
  const returnedDates =
    overrides.returnedDates && typeof overrides.returnedDates === 'object'
      ? overrides.returnedDates
      : {};

  return {
    status: isCompleted ? 'concluida' : 'agendada',
    isCompleted,
    completedAt,
    completedDate,
    completedNotes: overrides.completedNotes || '',
    returnedPassengerIdSet,
    returnedDates,
    returnedCount: returnedPassengerIdSet.size,
    totalPassengers: tripPassengers ? tripPassengers.length : returnedPassengerIdSet.size,
  };
}

/**
 * Returns true if the given ISO date (YYYY-MM-DD) falls on a Friday (sexta-feira).
 * On Fridays, all workers have a reduced shift ending at 16:00.
 */
export function isFridayISO(isoDate: string | null | undefined): boolean {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  return new Date(`${isoDate}T12:00:00Z`).getUTCDay() === 5;
}

/**
 * Default clock-out time for a given date:
 * - Fridays (sexta-feira): 16:00 (expediente reduzido)
 * - Other workdays (Mon–Thu, Sat): 17:00
 */
export function getDefaultClockOutForDate(isoDate: string | null | undefined): string {
  return isFridayISO(isoDate) ? '16:00' : '17:00';
}

/**
 * Returns true when the trip's departure day work schedule is left open ("em aberto")
 * instead of assuming a fixed 16:00 reduced shift.
 * Fridays always follow the standard 16:00 reduced workday for everyone (including 18/12/2026).
 */
export function isTravelDepartureScheduleOpen(
  trip: Pick<TravelTrip, 'departureDate' | 'tripType'>
): boolean {
  if (!trip) return false;
  if (isFridayISO(trip.departureDate)) return false;
  if (trip.tripType === 'recesso') return true;
  if (trip.departureDate && trip.departureDate.startsWith('2026-12')) return true;
  return false;
}

/**
 * Returns true if a travel trip causes its passengers to be absent from the worksite
 * on the given ISO date (YYYY-MM-DD).
 * Note:
 * - On the departureDate itself, workers are not marked absent from the trip automatically
 *   (in December 2026 / recesso the departure-day schedule stays open for attendance entry).
 * - If the trip is already marked "concluida", workers are released on and after
 *   its completion/return date (preserving historical absence on earlier travel days).
 */
export function isTripAbsentOnDate(trip: TravelTrip, dateStr: string): boolean {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;

  // On departure day workers are not automatically absent; schedule stays open on attendance
  if (dateStr === trip.departureDate) return false;

  const meta = getTripLifecycleMeta(trip);
  if (meta.isCompleted && meta.completedDate && dateStr >= meta.completedDate) {
    return false;
  }

  const explicit = (trip.absentDates || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && s !== trip.departureDate);

  if (explicit.length > 0) {
    return explicit.includes(dateStr);
  }

  if (trip.tripType === 'recesso') {
    // Recesso: departure day schedule stays open; recesso/absent days are departureDate+1 through returnDate-1.
    return dateStr > trip.departureDate && dateStr < trip.returnDate;
  }

  // Weekly rotation: departs Friday, absent Saturday (between departure and return)
  return dateStr > trip.departureDate && dateStr < trip.returnDate;
}

/**
 * Returns true if a date is the departure day of a trip.
 */
export function isTripDepartureDate(trip: TravelTrip, dateStr: string): boolean {
  return trip.departureDate === dateStr;
}

/**
 * Build maps of workerId -> { trip, passenger } for:
 * - travelingByWorkerId: workers absent from the worksite on this date (day after departure onward)
 * - departingByWorkerId: workers departing on this date (schedule left open in Dec 2026 / recesso)
 * Passengers already marked as returned on or before `dateStr` (or belonging to a concluded trip
 * on/after its completion date) are released and NOT listed as absent.
 */
export function getTravelingWorkersForDate(
  dateStr: string,
  trips: TravelTrip[],
  passengers: TravelPassenger[],
  workersList: Worker[]
): {
  activeTrips: TravelTrip[];
  departingTrips: TravelTrip[];
  travelingByWorkerId: Map<number, { trip: TravelTrip; passenger: TravelPassenger }>;
  departingByWorkerId: Map<number, { trip: TravelTrip; passenger: TravelPassenger }>;
} {
  const activeTrips = trips.filter((t) => isTripAbsentOnDate(t, dateStr));
  const departingTrips = trips.filter((t) => isTripDepartureDate(t, dateStr));
  const travelingByWorkerId = new Map<number, { trip: TravelTrip; passenger: TravelPassenger }>();
  const departingByWorkerId = new Map<number, { trip: TravelTrip; passenger: TravelPassenger }>();

  for (const trip of activeTrips) {
    const tripPassengers = passengers.filter((p) => p.tripId === trip.id);
    const meta = getTripLifecycleMeta(trip, tripPassengers);
    for (const p of tripPassengers) {
      // If this individual worker has already returned on or before dateStr, release them!
      if (meta.returnedPassengerIdSet.has(p.id)) {
        const individualReturnDate =
          meta.returnedDates[String(p.id)] || meta.completedDate || trip.returnDate;
        if (!individualReturnDate || dateStr >= individualReturnDate) {
          continue;
        }
      }
      if (p.workerId) {
        travelingByWorkerId.set(p.workerId, { trip, passenger: p });
        continue;
      }
      const matched = workersList.find((w) => matchesTravelPassengerToWorker(p, w));
      if (matched) {
        travelingByWorkerId.set(matched.id, { trip, passenger: p });
      }
    }
  }

  for (const trip of departingTrips) {
    const tripPassengers = passengers.filter((p) => p.tripId === trip.id);
    for (const p of tripPassengers) {
      let targetId: number | null = p.workerId ?? null;
      if (!targetId) {
        const matched = workersList.find((w) => matchesTravelPassengerToWorker(p, w));
        targetId = matched ? matched.id : null;
      }
      if (targetId && !travelingByWorkerId.has(targetId)) {
        departingByWorkerId.set(targetId, { trip, passenger: p });
      }
    }
  }

  return { activeTrips, departingTrips, travelingByWorkerId, departingByWorkerId };
}

export interface WeekendMealPlan {
  fridayDate: string;
  saturdayDate: string;
  sundayDate: string;
  stayingBaseCount: number;
  noDinnerCount: number;
  dinnerBaseCount: number;
  fridayDinner: number;
  satBreakfast: number;
  satLunch: number;
  satDinner: number;
  sunBreakfast: number;
  sunLunch: number;
  sunDinner: number;
  totalMeals: number;
}

/**
 * Calculates weekend meal counts for those staying on site:
 * - Café da manhã e Almoço (Sáb/Dom): todos os que ficam
 * - Janta (Sex/Sáb/Dom): quem fica MENOS quem não janta (individual + desconto rápido)
 */
export function computeWeekendMealPlan(
  trip: TravelTrip,
  stayingCount: number,
  tripPassengers: TravelPassenger[],
  overrides: TravelMealOverrides
): WeekendMealPlan {
  const extra = Number(overrides.extraCount || 0);
  const base = Math.max(0, stayingCount + extra);
  const noDinnerIndividual = (overrides.noDinnerWorkerIds ?? []).length;
  const noDinnerExtra = Math.max(0, Number(overrides.noDinnerExtraCount || 0));
  const noDinnerCount = Math.min(base, noDinnerIndividual + noDinnerExtra);
  const dinnerBase = Math.max(0, base - noDinnerCount);
  const travelersEatingFridayDinner = tripPassengers.filter((p) => p.stayingForFridayDinner).length;

  const clamp0 = (v: number) => Math.max(0, Math.round(v));

  const fridayDinner = clamp0(
    dinnerBase + travelersEatingFridayDinner + Number(overrides.fridayDinnerDelta || 0)
  );
  const satBreakfast = clamp0(base + Number(overrides.satBreakfastDelta || 0));
  const satLunch = clamp0(base + Number(overrides.satLunchDelta || 0));
  const satDinner = clamp0(dinnerBase + Number(overrides.satDinnerDelta || 0));
  const sunBreakfast = clamp0(base + Number(overrides.sunBreakfastDelta || 0));
  const sunLunch = clamp0(base + Number(overrides.sunLunchDelta || 0));
  const sunDinner = clamp0(dinnerBase + Number(overrides.sunDinnerDelta || 0));

  const fridayDate = trip.departureDate;
  const saturdayDate = addDaysISO(trip.departureDate, 1);
  const sundayDate = addDaysISO(trip.departureDate, 2);

  return {
    fridayDate,
    saturdayDate,
    sundayDate,
    stayingBaseCount: base,
    noDinnerCount,
    dinnerBaseCount: dinnerBase,
    fridayDinner,
    satBreakfast,
    satLunch,
    satDinner,
    sunBreakfast,
    sunLunch,
    sunDinner,
    totalMeals:
      fridayDinner + satBreakfast + satLunch + satDinner + sunBreakfast + sunLunch + sunDinner,
  };
}
