export interface OwnerRecord {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  role: string;
}

export interface Worksite {
  id: number;
  userUid: string;
  code: string;
  name: string;
  clientName: string;
  address: string;
  city: string | null;
  engineerName: string | null;
  startDate: string;
  expectedEndDate: string | null;
  budget: number;
  status: 'planejamento' | 'em_andamento' | 'pausada' | 'concluida';
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Team {
  id: number;
  userUid: string;
  worksiteId: number;
  name: string;
  leaderName: string | null;
  specialty: string;
  active: boolean;
  createdAt: string;
}

export interface Worker {
  id: number;
  userUid: string;
  worksiteId: number | null;
  teamId: number | null;
  fullName: string;
  role: string;
  document: string | null;
  phone: string | null;
  dailyRate: number;
  hourlyRate: number;
  hireDate: string | null;
  status: 'ativo' | 'afastado' | 'desligado';
  createdAt: string;
}

export type AttendanceStatus =
  | 'presente'
  | 'falta'
  | 'meio_periodo'
  | 'atestado'
  | 'ferias'
  | 'ferias_col'
  | 'recesso'
  | 'licenca_paternidade'
  | 'pre_admissao'
  | 'afastado_inss'
  | 'demissao'
  | 'declaracao_horas'
  | 'comeco_obra'
  | 'feriado';

export interface AttendanceRecord {
  id: number;
  userUid: string;
  worksiteId: number;
  workerId: number;
  teamId: number | null;
  date: string;
  status: AttendanceStatus;
  clockIn: string | null;
  lunchOut: string | null;
  lunchIn: string | null;
  clockOut: string | null;
  regularHours: number;
  overtimeHours: number;
  notes: string | null;
  isFinalized: boolean;
  clientMutationId?: string | null;
  pendingOffline?: boolean;
}

export interface Activity {
  id: number;
  userUid: string;
  worksiteId: number;
  teamId: number | null;
  code: string | null;
  name: string;
  unit: string;
  plannedQty: number;
  executedQty: number;
  unitPrice: number;
  startDate: string | null;
  dueDate: string | null;
  status: 'pendente' | 'em_andamento' | 'concluida' | 'paralisada';
  createdAt: string;
}

export interface ProductionLog {
  id: number;
  userUid: string;
  worksiteId: number;
  activityId: number;
  teamId: number | null;
  date: string;
  quantity: number;
  location: string | null;
  workersCount: number;
  hoursSpent: number;
  notes: string | null;
  isFinalized: boolean;
  pendingOffline?: boolean;
  createdAt: string;
}

export interface Occurrence {
  id: number;
  userUid: string;
  worksiteId: number;
  date: string;
  time: string | null;
  category: 'clima' | 'seguranca' | 'material' | 'equipamento' | 'qualidade' | 'mao_de_obra' | 'outros';
  severity: 'baixa' | 'media' | 'alta' | 'critica';
  title: string;
  description: string;
  impactHours: number;
  actionTaken: string | null;
  status: 'aberta' | 'em_tratativa' | 'resolvida';
  isFinalized: boolean;
  pendingOffline?: boolean;
  createdAt: string;
}

export interface DailyDiary {
  id: number;
  userUid: string;
  worksiteId: number;
  date: string;
  diaryNumber: number;
  weatherMorning: 'ensolarado' | 'nublado' | 'chuvoso' | 'chuva_forte';
  weatherAfternoon: 'ensolarado' | 'nublado' | 'chuvoso' | 'chuva_forte';
  workCondition: 'praticavel' | 'parcialmente_impraticavel' | 'impraticavel';
  summary: string;
  executedServices: string | null;
  observations: string | null;
  presentCountSnapshot: number;
  totalHoursSnapshot: number;
  occurrencesCountSnapshot: number;
  status: 'rascunho' | 'finalizado';
  finalizedAt: string | null;
  pendingOffline?: boolean;
  createdAt: string;
}

export interface Material {
  id: number;
  userUid: string;
  worksiteId: number;
  code: string | null;
  name: string;
  category: string;
  unit: string;
  currentStock: number;
  minStock: number;
  unitCost: number;
  supplier: string | null;
  createdAt: string;
}

export interface StockMovement {
  id: number;
  userUid: string;
  worksiteId: number;
  materialId: number;
  date: string;
  type: 'entrada' | 'saida' | 'ajuste';
  quantity: number;
  unitCost: number;
  documentRef: string | null;
  destination: string | null;
  notes: string | null;
  balanceAfter: number;
  pendingOffline?: boolean;
  createdAt: string;
}

export interface Equipment {
  id: number;
  userUid: string;
  worksiteId: number;
  code: string | null;
  name: string;
  category: 'proprio' | 'locado';
  supplier: string | null;
  dailyCost: number;
  hourmeter: number;
  status: 'operacional' | 'manutencao' | 'parado' | 'devolvido';
  lastMaintenanceDate: string | null;
  nextMaintenanceDate: string | null;
  notes: string | null;
  createdAt: string;
}

export interface EquipmentLog {
  id: number;
  userUid: string;
  worksiteId: number;
  equipmentId: number;
  date: string;
  operatorName: string | null;
  hoursUsed: number;
  fuelLiters: number;
  maintenanceNote: string | null;
  pendingOffline?: boolean;
  createdAt: string;
}

export interface CalculationRecord {
  id: number;
  userUid: string;
  worksiteId: number | null;
  calcType: 'concreto' | 'alvenaria' | 'argamassa' | 'aco' | 'pintura' | 'escavacao';
  title: string;
  inputsJson: string;
  resultsJson: string;
  createdAt: string;
}

export interface AuditLog {
  id: number;
  userUid: string;
  action: string;
  entityType: string;
  entityId: number | null;
  summary: string;
  createdAt: string;
}

export type WarehouseCategory =
  | 'ferramenta_eletrica'
  | 'ferramenta_manual'
  | 'medicao'
  | 'epi'
  | 'acessorio';

export interface WarehouseItem {
  id: number;
  userUid: string;
  worksiteId: number;
  name: string;
  category: WarehouseCategory;
  trackingMode: 'quantidade' | 'numerado';
  totalQty: number;
  availableQty: number;
  minQty: number;
  unit: string;
  requiresReturn: boolean;
  notes: string | null;
  createdAt: string;
}

export interface WarehouseItemUnit {
  id: number;
  userUid: string;
  worksiteId: number;
  itemId: number;
  unitCode: string;
  serialOrBrand: string | null;
  defaultTower: string | null;
  condition: 'ok' | 'atencao' | 'danificada' | 'manutencao' | 'baixada';
  status: 'disponivel' | 'em_uso' | 'manutencao' | 'baixada';
  lastTower: string | null;
  lastWorkerId: number | null;
  lastDamageNote: string | null;
  createdAt: string;
}

export interface ToolCheckout {
  id: number;
  userUid: string;
  worksiteId: number;
  itemId: number;
  unitId: number | null;
  workerId: number;
  tower: string;
  date: string;
  quantity: number;
  returnedQty: number;
  status: 'retirado' | 'devolvido_ok' | 'devolvido_avaria' | 'nao_devolvido' | 'consumido_epi';
  returnCondition: string | null;
  damageNote: string | null;
  notes: string | null;
  checkedOutAt: string;
  returnedAt: string | null;
  clientMutationId?: string | null;
}

export type AsoExamType =
  | 'admissional'
  | 'periodico'
  | 'retorno_trabalho'
  | 'mudanca_funcao'
  | 'demissional';

export interface AsoRecord {
  id: number;
  userUid: string;
  worksiteId: number;
  workerId: number | null;
  matricula: string | null;
  workerName: string;
  cpf: string | null;
  role: string | null;
  sector: string | null;
  admissionDate: string | null;
  examType: AsoExamType;
  lastExamDate: string | null;
  validityMonths: number;
  expirationDate: string | null;
  clinicName: string | null;
  scheduledDate: string | null;
  situation: 'ativo' | 'afastado' | 'desligado';
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export type TravelTripType = 'rotacao_semanal' | 'recesso' | 'extra';
export type TravelPassengerStatus = 'ida_volta' | 'volta' | 'ida' | 'nao_informado';
export type TravelTripLifecycleStatus = 'agendada' | 'concluida';

export interface TravelMealOverrides {
  excludedWorkerIds?: number[];
  noDinnerWorkerIds?: number[];
  noDinnerExtraCount?: number;
  extraCount?: number;
  fridayDinnerDelta?: number;
  satBreakfastDelta?: number;
  satLunchDelta?: number;
  satDinnerDelta?: number;
  sunBreakfastDelta?: number;
  sunLunchDelta?: number;
  sunDinnerDelta?: number;
  supplierName?: string;
  mealNotes?: string;
  // Return checklist & trip lifecycle tracking
  tripStatus?: TravelTripLifecycleStatus;
  completedAt?: string;
  completedNotes?: string;
  returnedPassengerIds?: number[];
  returnedDates?: Record<string, string>;
}

export interface TravelTrip {
  id: number;
  userUid: string;
  worksiteId: number;
  title: string;
  tripType: TravelTripType;
  towers: string;
  departureDate: string;
  returnDate: string;
  absentDates: string | null;
  notes: string | null;
  mealOverridesJson: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TravelPassenger {
  id: number;
  userUid: string;
  tripId: number;
  worksiteId: number;
  workerId: number | null;
  workerName: string;
  cpf: string | null;
  role: string | null;
  tower: string | null;
  travelStatus: TravelPassengerStatus;
  stayingForFridayDinner: boolean;
  notes: string | null;
  createdAt: string;
}

export interface BootstrapData {
  owner: OwnerRecord;
  syncedAt: string;
  worksites: Worksite[];
  teams: Team[];
  workers: Worker[];
  attendanceRecords: AttendanceRecord[];
  activities: Activity[];
  productionLogs: ProductionLog[];
  occurrences: Occurrence[];
  dailyDiaries: DailyDiary[];
  materials: Material[];
  stockMovements: StockMovement[];
  equipment: Equipment[];
  equipmentLogs: EquipmentLog[];
  calculationHistory: CalculationRecord[];
  auditLogs: AuditLog[];
  warehouseItems: WarehouseItem[];
  warehouseItemUnits: WarehouseItemUnit[];
  toolCheckouts: ToolCheckout[];
  asoRecords: AsoRecord[];
  travelTrips: TravelTrip[];
  travelPassengers: TravelPassenger[];
}

export type OfflineActionType =
  | 'attendance'
  | 'production'
  | 'occurrence'
  | 'diary'
  | 'stock_movement'
  | 'equipment_log'
  | 'tool_checkout';

export interface OfflineMutation {
  id: string;
  action: OfflineActionType;
  label: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export type NavSection =
  | 'dashboard'
  | 'apontamentos'
  | 'viagens'
  | 'aso'
  | 'obras'
  | 'equipes'
  | 'almoxarifado'
  | 'equipamentos'
  | 'calculadoras'
  | 'relatorios'
  | 'sistema';
