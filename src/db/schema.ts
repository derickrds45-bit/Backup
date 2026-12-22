import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

// 1. Proprietário / Usuário único
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  role: text('role').notNull().default('owner'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 2. Obras
export const worksites = pgTable('worksites', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  clientName: text('client_name').notNull(),
  address: text('address').notNull(),
  city: text('city').default(''),
  engineerName: text('engineer_name').default(''),
  startDate: text('start_date').notNull(), // YYYY-MM-DD
  expectedEndDate: text('expected_end_date').default(''),
  budget: doublePrecision('budget').notNull().default(0),
  status: text('status').notNull().default('em_andamento'), // planejamento | em_andamento | pausada | concluida
  notes: text('notes').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 3. Equipes por Obra
export const teams = pgTable('teams', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  leaderName: text('leader_name').default(''),
  specialty: text('specialty').notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 4. Funcionários
export const workers = pgTable('workers', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id').references(() => worksites.id, {
    onDelete: 'set null',
  }),
  teamId: integer('team_id').references(() => teams.id, {
    onDelete: 'set null',
  }),
  fullName: text('full_name').notNull(),
  role: text('role').notNull(),
  document: text('document').default(''),
  phone: text('phone').default(''),
  dailyRate: doublePrecision('daily_rate').notNull().default(0),
  hourlyRate: doublePrecision('hourly_rate').notNull().default(0),
  hireDate: text('hire_date').default(''),
  status: text('status').notNull().default('ativo'), // ativo | afastado | desligado
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 5. Presença e Jornada
export const attendanceRecords = pgTable('attendance_records', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  workerId: integer('worker_id')
    .references(() => workers.id, { onDelete: 'cascade' })
    .notNull(),
  teamId: integer('team_id').references(() => teams.id, {
    onDelete: 'set null',
  }),
  date: text('date').notNull(), // YYYY-MM-DD
  status: text('status').notNull(), // presente | falta | meio_periodo | atestado | ferias
  clockIn: text('clock_in').default('07:00'),
  lunchOut: text('lunch_out').default('11:30'),
  lunchIn: text('lunch_in').default('12:30'),
  clockOut: text('clock_out').default('17:00'),
  regularHours: doublePrecision('regular_hours').notNull().default(0),
  overtimeHours: doublePrecision('overtime_hours').notNull().default(0),
  notes: text('notes').default(''),
  isFinalized: boolean('is_finalized').notNull().default(false),
  clientMutationId: text('client_mutation_id').unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 6. Atividades / Serviços Planejados
export const activities = pgTable('activities', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  teamId: integer('team_id').references(() => teams.id, {
    onDelete: 'set null',
  }),
  code: text('code').default(''),
  name: text('name').notNull(),
  unit: text('unit').notNull(),
  plannedQty: doublePrecision('planned_qty').notNull().default(0),
  executedQty: doublePrecision('executed_qty').notNull().default(0),
  unitPrice: doublePrecision('unit_price').notNull().default(0),
  startDate: text('start_date').default(''),
  dueDate: text('due_date').default(''),
  status: text('status').notNull().default('em_andamento'), // pendente | em_andamento | concluida | paralisada
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 7. Apontamento de Produção
export const productionLogs = pgTable('production_logs', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  activityId: integer('activity_id')
    .references(() => activities.id, { onDelete: 'cascade' })
    .notNull(),
  teamId: integer('team_id').references(() => teams.id, {
    onDelete: 'set null',
  }),
  date: text('date').notNull(), // YYYY-MM-DD
  quantity: doublePrecision('quantity').notNull(),
  location: text('location').default(''),
  workersCount: integer('workers_count').notNull().default(1),
  hoursSpent: doublePrecision('hours_spent').notNull().default(8),
  notes: text('notes').default(''),
  isFinalized: boolean('is_finalized').notNull().default(false),
  clientMutationId: text('client_mutation_id').unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 8. Ocorrências de Obra
export const occurrences = pgTable('occurrences', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  date: text('date').notNull(), // YYYY-MM-DD
  time: text('time').default('08:00'),
  category: text('category').notNull(), // clima | seguranca | material | equipamento | qualidade | mao_de_obra | outros
  severity: text('severity').notNull(), // baixa | media | alta | critica
  title: text('title').notNull(),
  description: text('description').notNull(),
  impactHours: doublePrecision('impact_hours').notNull().default(0),
  actionTaken: text('action_taken').default(''),
  status: text('status').notNull().default('aberta'), // aberta | em_tratativa | resolvida
  isFinalized: boolean('is_finalized').notNull().default(false),
  clientMutationId: text('client_mutation_id').unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 9. Diário de Obra (RDO)
export const dailyDiaries = pgTable('daily_diaries', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  date: text('date').notNull(), // YYYY-MM-DD
  diaryNumber: integer('diary_number').notNull(),
  weatherMorning: text('weather_morning').notNull().default('ensolarado'),
  weatherAfternoon: text('weather_afternoon').notNull().default('ensolarado'),
  workCondition: text('work_condition').notNull().default('praticavel'),
  summary: text('summary').notNull(),
  executedServices: text('executed_services').default(''),
  observations: text('observations').default(''),
  presentCountSnapshot: integer('present_count_snapshot').notNull().default(0),
  totalHoursSnapshot: doublePrecision('total_hours_snapshot').notNull().default(0),
  occurrencesCountSnapshot: integer('occurrences_count_snapshot').notNull().default(0),
  status: text('status').notNull().default('rascunho'), // rascunho | finalizado
  finalizedAt: timestamp('finalized_at'),
  clientMutationId: text('client_mutation_id').unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 10. Materiais e Estoque
export const materials = pgTable('materials', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  code: text('code').default(''),
  name: text('name').notNull(),
  category: text('category').notNull(),
  unit: text('unit').notNull(),
  currentStock: doublePrecision('current_stock').notNull().default(0),
  minStock: doublePrecision('min_stock').notNull().default(0),
  unitCost: doublePrecision('unit_cost').notNull().default(0),
  supplier: text('supplier').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 11. Movimentações de Estoque
export const stockMovements = pgTable('stock_movements', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  materialId: integer('material_id')
    .references(() => materials.id, { onDelete: 'cascade' })
    .notNull(),
  date: text('date').notNull(),
  type: text('type').notNull(), // entrada | saida | ajuste
  quantity: doublePrecision('quantity').notNull(),
  unitCost: doublePrecision('unit_cost').notNull().default(0),
  documentRef: text('document_ref').default(''),
  destination: text('destination').default(''),
  notes: text('notes').default(''),
  balanceAfter: doublePrecision('balance_after').notNull().default(0),
  clientMutationId: text('client_mutation_id').unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 12. Equipamentos
export const equipment = pgTable('equipment', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  code: text('code').default(''),
  name: text('name').notNull(),
  category: text('category').notNull().default('proprio'), // proprio | locado
  supplier: text('supplier').default(''),
  dailyCost: doublePrecision('daily_cost').notNull().default(0),
  hourmeter: doublePrecision('hourmeter').notNull().default(0),
  status: text('status').notNull().default('operacional'), // operacional | manutencao | parado | devolvido
  lastMaintenanceDate: text('last_maintenance_date').default(''),
  nextMaintenanceDate: text('next_maintenance_date').default(''),
  notes: text('notes').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 13. Apontamento de Uso de Equipamentos
export const equipmentLogs = pgTable('equipment_logs', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  equipmentId: integer('equipment_id')
    .references(() => equipment.id, { onDelete: 'cascade' })
    .notNull(),
  date: text('date').notNull(),
  operatorName: text('operator_name').default(''),
  hoursUsed: doublePrecision('hours_used').notNull().default(0),
  fuelLiters: doublePrecision('fuel_liters').notNull().default(0),
  maintenanceNote: text('maintenance_note').default(''),
  clientMutationId: text('client_mutation_id').unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 14. Histórico de Calculadoras Técnicas
export const calculationHistory = pgTable('calculation_history', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id').references(() => worksites.id, {
    onDelete: 'set null',
  }),
  calcType: text('calc_type').notNull(), // concreto | alvenaria | argamassa | aco | pintura | escavacao
  title: text('title').notNull(),
  inputsJson: text('inputs_json').notNull(),
  resultsJson: text('results_json').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 15. Logs de Auditoria e Preservação de Histórico
export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: integer('entity_id'),
  summary: text('summary').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 16. Almoxarifado — Ferramentas e EPIs
export const warehouseItems = pgTable('warehouse_items', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  category: text('category').notNull().default('ferramenta_manual'), // ferramenta_eletrica | ferramenta_manual | medicao | epi | acessorio
  trackingMode: text('tracking_mode').notNull().default('quantidade'), // quantidade | numerado
  totalQty: integer('total_qty').notNull().default(1),
  availableQty: integer('available_qty').notNull().default(1),
  minQty: integer('min_qty').notNull().default(0),
  unit: text('unit').notNull().default('un'),
  requiresReturn: boolean('requires_return').notNull().default(true),
  notes: text('notes').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 17. Unidades Numeradas Individuais (ex: Maquita #01, #02, #03, #04 por Torre)
export const warehouseItemUnits = pgTable('warehouse_item_units', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  itemId: integer('item_id')
    .references(() => warehouseItems.id, { onDelete: 'cascade' })
    .notNull(),
  unitCode: text('unit_code').notNull(), // ex: MAQ-01, MAQ-02
  serialOrBrand: text('serial_or_brand').default(''),
  defaultTower: text('default_tower').default(''), // ex: Torre 1
  condition: text('condition').notNull().default('ok'), // ok | atencao | danificada | manutencao | baixada
  status: text('status').notNull().default('disponivel'), // disponivel | em_uso | manutencao | baixada
  lastTower: text('last_tower').default(''),
  lastWorkerId: integer('last_worker_id').references(() => workers.id, {
    onDelete: 'set null',
  }),
  lastDamageNote: text('last_damage_note').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 18. Retiradas Dinâmicas e Checklist de Devolução das Torres
export const toolCheckouts = pgTable('tool_checkouts', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  itemId: integer('item_id')
    .references(() => warehouseItems.id, { onDelete: 'cascade' })
    .notNull(),
  unitId: integer('unit_id').references(() => warehouseItemUnits.id, {
    onDelete: 'set null',
  }),
  workerId: integer('worker_id')
    .references(() => workers.id, { onDelete: 'cascade' })
    .notNull(),
  tower: text('tower').notNull(), // ex: Torre 1, Torre 2, Torre 3, Torre 4
  date: text('date').notNull(), // YYYY-MM-DD
  quantity: integer('quantity').notNull().default(1),
  returnedQty: integer('returned_qty').notNull().default(0),
  status: text('status').notNull().default('retirado'), // retirado | devolvido_ok | devolvido_avaria | nao_devolvido | consumido_epi
  returnCondition: text('return_condition').default(''), // ok | avaria_leve | quebrou | extraviado
  damageNote: text('damage_note').default(''),
  notes: text('notes').default(''),
  checkedOutAt: timestamp('checked_out_at').defaultNow().notNull(),
  returnedAt: timestamp('returned_at'),
  clientMutationId: text('client_mutation_id').unique(),
});

// 19. Controle de ASO (Atestado de Saúde Ocupacional)
export const asoRecords = pgTable('aso_records', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  workerId: integer('worker_id').references(() => workers.id, {
    onDelete: 'set null',
  }),
  matricula: text('matricula').default(''),
  workerName: text('worker_name').notNull(),
  cpf: text('cpf').default(''),
  role: text('role').default(''),
  sector: text('sector').default('ATMOSPHERE'),
  admissionDate: text('admission_date').default(''), // YYYY-MM-DD
  examType: text('exam_type').notNull().default('admissional'), // admissional | periodico | retorno_trabalho | mudanca_funcao | demissional
  lastExamDate: text('last_exam_date').default(''), // YYYY-MM-DD
  validityMonths: integer('validity_months').notNull().default(12),
  expirationDate: text('expiration_date').default(''), // YYYY-MM-DD
  clinicName: text('clinic_name').default(''),
  scheduledDate: text('scheduled_date').default(''), // YYYY-MM-DD (agendamento na clínica)
  situation: text('situation').notNull().default('ativo'), // ativo | afastado | desligado
  notes: text('notes').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 20. Viagens de Equipes por Torre & Recessos
export const travelTrips = pgTable('travel_trips', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  tripType: text('trip_type').notNull().default('rotacao_semanal'), // rotacao_semanal | recesso | extra
  towers: text('towers').notNull().default(''),
  departureDate: text('departure_date').notNull(), // YYYY-MM-DD (ex: sexta-feira)
  returnDate: text('return_date').notNull(), // YYYY-MM-DD (ex: domingo ou retorno recesso)
  absentDates: text('absent_dates').default(''), // CSV YYYY-MM-DD de dias ausentes no ponto (ex: 2026-12-12)
  notes: text('notes').default(''),
  mealOverridesJson: text('meal_overrides_json').default('{}'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 21. Passageiros / Colaboradores em cada Viagem
export const travelPassengers = pgTable('travel_passengers', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  tripId: integer('trip_id')
    .references(() => travelTrips.id, { onDelete: 'cascade' })
    .notNull(),
  worksiteId: integer('worksite_id')
    .references(() => worksites.id, { onDelete: 'cascade' })
    .notNull(),
  workerId: integer('worker_id').references(() => workers.id, {
    onDelete: 'set null',
  }),
  workerName: text('worker_name').notNull(),
  cpf: text('cpf').default(''),
  role: text('role').default(''),
  tower: text('tower').default(''),
  travelStatus: text('travel_status').notNull().default('ida_volta'), // ida_volta | volta | ida | nao_informado
  stayingForFridayDinner: boolean('staying_for_friday_dinner').notNull().default(false),
  notes: text('notes').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  worksites: many(worksites),
}));

export const worksitesRelations = relations(worksites, ({ one, many }) => ({
  owner: one(users, {
    fields: [worksites.userUid],
    references: [users.uid],
  }),
  teams: many(teams),
  workers: many(workers),
  attendanceRecords: many(attendanceRecords),
  activities: many(activities),
  productionLogs: many(productionLogs),
  occurrences: many(occurrences),
  dailyDiaries: many(dailyDiaries),
  materials: many(materials),
  stockMovements: many(stockMovements),
  equipment: many(equipment),
  equipmentLogs: many(equipmentLogs),
  warehouseItems: many(warehouseItems),
  warehouseItemUnits: many(warehouseItemUnits),
  toolCheckouts: many(toolCheckouts),
  asoRecords: many(asoRecords),
  travelTrips: many(travelTrips),
  travelPassengers: many(travelPassengers),
}));

export const travelTripsRelations = relations(travelTrips, ({ one, many }) => ({
  worksite: one(worksites, {
    fields: [travelTrips.worksiteId],
    references: [worksites.id],
  }),
  passengers: many(travelPassengers),
}));

export const travelPassengersRelations = relations(travelPassengers, ({ one }) => ({
  trip: one(travelTrips, {
    fields: [travelPassengers.tripId],
    references: [travelTrips.id],
  }),
}));
