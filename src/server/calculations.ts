// Verifiable engineering & labor calculations shared across server and client

export interface JourneyCalculation {
  regularHours: number;
  overtimeHours: number;
  totalHours: number;
}

function parseTimeToMinutes(timeStr?: string | null): number | null {
  if (!timeStr || !/^\d{2}:\d{2}$/.test(timeStr)) return null;
  const [h, m] = timeStr.split(':').map(Number);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/**
 * Computes verifiable work hours from clock-in/lunch/clock-out times.
 * Standard daily shift = 8.0 hours; hours above 8.0 are counted as overtime.
 */
export function calculateJourneyHours(
  status: string,
  clockIn?: string | null,
  lunchOut?: string | null,
  lunchIn?: string | null,
  clockOut?: string | null,
  standardDailyHours = 8
): JourneyCalculation {
  const zeroHourStatuses = new Set([
    'falta',
    'atestado',
    'ferias',
    'ferias_col',
    'recesso',
    'licenca_paternidade',
    'pre_admissao',
    'afastado_inss',
    'demissao',
    'feriado',
  ]);
  if (zeroHourStatuses.has(status)) {
    return { regularHours: 0, overtimeHours: 0, totalHours: 0 };
  }

  if (status === 'meio_periodo' || status === 'declaracao_horas') {
    return { regularHours: 4, overtimeHours: 0, totalHours: 4 };
  }

  const start = parseTimeToMinutes(clockIn);
  const end = parseTimeToMinutes(clockOut);

  if (start === null || end === null || end <= start) {
    return { regularHours: standardDailyHours, overtimeHours: 0, totalHours: standardDailyHours };
  }

  let workedMinutes = end - start;
  const lOut = parseTimeToMinutes(lunchOut);
  const lIn = parseTimeToMinutes(lunchIn);
  if (lOut !== null && lIn !== null && lIn > lOut && lOut >= start && lIn <= end) {
    workedMinutes -= lIn - lOut;
  }

  const totalHours = Math.max(0, Math.round((workedMinutes / 60) * 100) / 100);
  const regularHours = Math.min(standardDailyHours, totalHours);
  const overtimeHours = Math.max(0, Math.round((totalHours - standardDailyHours) * 100) / 100);

  return { regularHours, overtimeHours, totalHours };
}

export function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

// --- Technical Construction Calculators (Verifiable NBR / TCPO formulas) ---

export interface ConcreteInput {
  lengthM: number;
  widthM: number;
  thicknessCm: number;
  fck: '15' | '20' | '25' | '30';
  wastePct: number;
}

export interface ConcreteResult {
  volumeM3: number;
  volumeWithWasteM3: number;
  cementBags50kg: number;
  sandM3: number;
  gravelM3: number;
  waterLiters: number;
  mixRatio: string;
}

const CONCRETE_MIX_PER_M3: Record<
  ConcreteInput['fck'],
  { bags: number; sand: number; gravel: number; water: number; ratio: string }
> = {
  '15': { bags: 5.5, sand: 0.56, gravel: 0.84, water: 180, ratio: '1 : 2,5 : 4 (FCK 15 MPa)' },
  '20': { bags: 6.5, sand: 0.55, gravel: 0.78, water: 190, ratio: '1 : 2 : 3 (FCK 20 MPa)' },
  '25': { bags: 7.4, sand: 0.53, gravel: 0.74, water: 195, ratio: '1 : 2 : 2,5 (FCK 25 MPa)' },
  '30': { bags: 8.5, sand: 0.50, gravel: 0.71, water: 200, ratio: '1 : 1,5 : 2 (FCK 30 MPa)' },
};

export function calcConcrete(input: ConcreteInput): ConcreteResult {
  const volumeM3 = round2(input.lengthM * input.widthM * (input.thicknessCm / 100));
  const volumeWithWasteM3 = round2(volumeM3 * (1 + input.wastePct / 100));
  const mix = CONCRETE_MIX_PER_M3[input.fck];
  return {
    volumeM3,
    volumeWithWasteM3,
    cementBags50kg: Math.ceil(volumeWithWasteM3 * mix.bags),
    sandM3: round2(volumeWithWasteM3 * mix.sand),
    gravelM3: round2(volumeWithWasteM3 * mix.gravel),
    waterLiters: Math.round(volumeWithWasteM3 * mix.water),
    mixRatio: mix.ratio,
  };
}

export interface MasonryInput {
  wallLengthM: number;
  wallHeightM: number;
  openingsAreaM2: number;
  blockType: 'bloco_14x19x39' | 'bloco_9x19x39' | 'tijolo_6f_9x14x19' | 'tijolo_8f_9x19x19';
  wastePct: number;
}

export interface MasonryResult {
  netAreaM2: number;
  blocksNet: number;
  blocksWithWaste: number;
  mortarVolumeM3: number;
  cementBags50kg: number;
  sandM3: number;
}

const BLOCK_SPECS: Record<
  MasonryInput['blockType'],
  { perM2: number; mortarM3PerM2: number }
> = {
  bloco_14x19x39: { perM2: 12.5, mortarM3PerM2: 0.017 },
  bloco_9x19x39: { perM2: 12.5, mortarM3PerM2: 0.012 },
  tijolo_6f_9x14x19: { perM2: 33.3, mortarM3PerM2: 0.016 },
  tijolo_8f_9x19x19: { perM2: 25.0, mortarM3PerM2: 0.015 },
};

export function calcMasonry(input: MasonryInput): MasonryResult {
  const grossArea = input.wallLengthM * input.wallHeightM;
  const netAreaM2 = round2(Math.max(0, grossArea - input.openingsAreaM2));
  const spec = BLOCK_SPECS[input.blockType];
  const blocksNet = Math.ceil(netAreaM2 * spec.perM2);
  const blocksWithWaste = Math.ceil(blocksNet * (1 + input.wastePct / 100));
  const mortarVolumeM3 = round2(netAreaM2 * spec.mortarM3PerM2 * (1 + input.wastePct / 100));
  // Assentamento 1:2:8 (cimento:cal:areia) ~ 4.2 sacos cimento/m3 argamassa e 1.05 m3 areia/m3
  return {
    netAreaM2,
    blocksNet,
    blocksWithWaste,
    mortarVolumeM3,
    cementBags50kg: Math.ceil(mortarVolumeM3 * 4.2),
    sandM3: round2(mortarVolumeM3 * 1.05),
  };
}

export interface MortarInput {
  areaM2: number;
  thicknessCm: number;
  purpose: 'chapisco_1_3' | 'emboco_1_2_8' | 'contrapiso_1_4';
  wastePct: number;
}

export interface MortarResult {
  volumeM3: number;
  cementBags50kg: number;
  limeBags20kg: number;
  sandM3: number;
}

export function calcMortar(input: MortarInput): MortarResult {
  const volumeM3 = round2(
    input.areaM2 * (input.thicknessCm / 100) * (1 + input.wastePct / 100)
  );
  if (input.purpose === 'chapisco_1_3') {
    return {
      volumeM3,
      cementBags50kg: Math.ceil(volumeM3 * 9.5),
      limeBags20kg: 0,
      sandM3: round2(volumeM3 * 1.1),
    };
  }
  if (input.purpose === 'contrapiso_1_4') {
    return {
      volumeM3,
      cementBags50kg: Math.ceil(volumeM3 * 7.6),
      limeBags20kg: 0,
      sandM3: round2(volumeM3 * 1.15),
    };
  }
  return {
    volumeM3,
    cementBags50kg: Math.ceil(volumeM3 * 4.2),
    limeBags20kg: Math.ceil(volumeM3 * 7.5),
    sandM3: round2(volumeM3 * 1.05),
  };
}

export interface SteelInput {
  diameterMm: 5 | 6.3 | 8 | 10 | 12.5 | 16 | 20 | 25;
  totalLengthM: number;
  wastePct: number;
}

export interface SteelResult {
  linearMassKgPerM: number;
  lengthWithWasteM: number;
  bars12m: number;
  totalWeightKg: number;
}

// Formula NBR 7480: massa linear (kg/m) = (pi * d^2 / 4) * 7850 / 1_000_000 = d^2 * 0.0061654
export function calcSteel(input: SteelInput): SteelResult {
  const linearMassKgPerM = Math.round(input.diameterMm * input.diameterMm * 0.0061654 * 1000) / 1000;
  const lengthWithWasteM = round2(input.totalLengthM * (1 + input.wastePct / 100));
  const bars12m = Math.ceil(lengthWithWasteM / 12);
  const totalWeightKg = round2(lengthWithWasteM * linearMassKgPerM);
  return { linearMassKgPerM, lengthWithWasteM, bars12m, totalWeightKg };
}

export interface PaintInput {
  areaM2: number;
  coats: number;
  yieldM2PerLiter: number;
  wastePct: number;
}

export interface PaintResult {
  totalPaintedAreaM2: number;
  litersNeeded: number;
  cans18L: number;
  gallons36L: number;
}

export function calcPaint(input: PaintInput): PaintResult {
  const totalPaintedAreaM2 = round2(input.areaM2 * input.coats);
  const litersNeeded = round2(
    (totalPaintedAreaM2 / Math.max(1, input.yieldM2PerLiter)) * (1 + input.wastePct / 100)
  );
  const cans18L = Math.floor(litersNeeded / 18);
  const remainder = litersNeeded - cans18L * 18;
  const gallons36L = remainder > 0 ? Math.ceil(remainder / 3.6) : 0;
  return { totalPaintedAreaM2, litersNeeded, cans18L, gallons36L };
}

export interface ExcavationInput {
  lengthM: number;
  widthM: number;
  depthM: number;
  swellPct: number; // Empolamento (ex: 25% solo comum)
  truckCapacityM3: number;
}

export interface ExcavationResult {
  bankVolumeM3: number;
  looseVolumeM3: number;
  truckLoads: number;
}

export function calcExcavation(input: ExcavationInput): ExcavationResult {
  const bankVolumeM3 = round2(input.lengthM * input.widthM * input.depthM);
  const looseVolumeM3 = round2(bankVolumeM3 * (1 + input.swellPct / 100));
  const truckLoads = Math.ceil(looseVolumeM3 / Math.max(1, input.truckCapacityM3));
  return { bankVolumeM3, looseVolumeM3, truckLoads };
}
