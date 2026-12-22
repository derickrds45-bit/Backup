import { Router } from 'express';
import type { Response } from 'express';
import { and, desc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  activities,
  asoRecords,
  attendanceRecords,
  auditLogs,
  calculationHistory,
  dailyDiaries,
  equipment,
  equipmentLogs,
  materials,
  occurrences,
  productionLogs,
  stockMovements,
  teams,
  toolCheckouts,
  travelPassengers,
  travelTrips,
  warehouseItems,
  warehouseItemUnits,
  workers,
  worksites,
} from '../db/schema.ts';
import {
  ATMOSPHERE_ASO_CADASTRO,
  ATMOSPHERE_ASO_CONTROL,
  findCanonicalAsoControlIndex,
  findCanonicalAsoIndex,
  formatCpf,
} from '../data/asoRoster.ts';
import {
  WEEK_DEC11_TRAVEL_LIST,
  findMatchingWorkerId,
  getDefaultClockOutForDate,
  isFridayISO,
  parseMealOverrides,
} from '../data/travelData.ts';
import { findMatchingDec2026RosterEntry } from '../data/attendanceCodes.ts';
import {
  OFFICIAL_TEAM_ROSTER,
  areConsecutiveTowers,
  extractTeamTower,
  formatCombinedTowerLabel,
  normalizeTowerLabel,
  parseTeamTowers,
  replaceTeamTowers,
} from '../data/teamRoster.ts';
import {
  findElectricToolTowerConflict,
  getWorkerRegisteredTowerLabel,
  isElectricToolForTowerRule,
} from '../data/warehouseRules.ts';
import { requireAuth } from '../middleware/auth.ts';
import type { AuthRequest } from '../middleware/auth.ts';
import { calculateJourneyHours, round2 } from './calculations.ts';
import { generateDiaryDraft, generateWorksiteAnalysis } from './gemini.ts';

export const apiRouter = Router();

// Public health check (no DB leak)
apiRouter.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'ava-control' });
});

// Protect all operational routes with Firebase Auth + single-owner policy
apiRouter.use(requireAuth);

async function logAudit(
  userUid: string,
  action: string,
  entityType: string,
  entityId: number | null,
  summary: string
) {
  try {
    await db.insert(auditLogs).values({
      userUid,
      action,
      entityType,
      entityId,
      summary,
    });
  } catch (err) {
    console.error('Audit log error:', err);
  }
}

class AppError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'AppError';
  }
}

function handleError(res: Response, error: unknown, fallback: string) {
  if (error instanceof z.ZodError) {
    const first = error.issues[0];
    return res.status(400).json({
      error: first ? `${first.path.join('.')}: ${first.message}` : 'Dados inválidos.',
    });
  }
  if (error instanceof AppError) {
    return res.status(error.status).json({ error: error.message });
  }
  console.error(fallback, error);
  return res.status(500).json({ error: fallback });
}

function parseId(raw: string | string[] | undefined): number {
  const s = Array.isArray(raw) ? raw[0] : raw;
  const n = Number(s);
  if (!Number.isInteger(n) || n <= 0) {
    throw new AppError(400, 'Identificador inválido.');
  }
  return n;
}

/**
 * Safely parses a partial PATCH payload without injecting Zod `.default(...)`
 * values for omitted fields (which would otherwise overwrite existing DB columns
 * like `workers.document` / CPF with empty strings).
 */
function parsePartialPatch<T extends z.ZodRawShape>(
  schema: z.ZodObject<T>,
  rawBody: unknown
): Partial<z.infer<z.ZodObject<T>>> {
  const bodyObj =
    rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
      ? (rawBody as Record<string, unknown>)
      : {};
  const parsed = schema.partial().parse(bodyObj) as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(bodyObj)) {
    if (Object.prototype.hasOwnProperty.call(parsed, key) && bodyObj[key] !== undefined) {
      result[key] = parsed[key];
    }
  }
  return result as Partial<z.infer<z.ZodObject<T>>>;
}

async function assertOwnedWorksite(uid: string, worksiteId: number | null | undefined) {
  if (worksiteId == null) return;
  const [site] = await db
    .select({ id: worksites.id })
    .from(worksites)
    .where(and(eq(worksites.id, worksiteId), eq(worksites.userUid, uid)))
    .limit(1);
  if (!site) throw new AppError(404, 'Obra não encontrada.');
}

async function assertOwnedTeam(uid: string, teamId: number | null | undefined) {
  if (teamId == null) return;
  const [team] = await db
    .select({ id: teams.id })
    .from(teams)
    .where(and(eq(teams.id, teamId), eq(teams.userUid, uid)))
    .limit(1);
  if (!team) throw new AppError(404, 'Equipe não encontrada.');
}

const AI_RATE_LIMIT_WINDOW_MS = 60_000;
const AI_RATE_LIMIT_MAX_REQUESTS = 20;
const aiRequestTimestampsByUid = new Map<string, number[]>();

const RESTORE_RATE_LIMIT_WINDOW_MS = 60_000;
const RESTORE_RATE_LIMIT_MAX_REQUESTS = 5;
const restoreRequestTimestampsByUid = new Map<string, number[]>();

function enforceAiRateLimit(uid: string) {
  const now = Date.now();
  const prev = aiRequestTimestampsByUid.get(uid) ?? [];
  const recent = prev.filter((ts) => now - ts < AI_RATE_LIMIT_WINDOW_MS);
  if (recent.length >= AI_RATE_LIMIT_MAX_REQUESTS) {
    throw new AppError(429, 'Limite de solicitações de IA por minuto atingido. Aguarde alguns segundos.');
  }
  recent.push(now);
  aiRequestTimestampsByUid.set(uid, recent);
}

function enforceBackupRestoreRateLimit(uid: string) {
  const now = Date.now();
  const prev = restoreRequestTimestampsByUid.get(uid) ?? [];
  const recent = prev.filter((ts) => now - ts < RESTORE_RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RESTORE_RATE_LIMIT_MAX_REQUESTS) {
    throw new AppError(429, 'Limite de restaurações de backup por minuto atingido. Aguarde antes de tentar novamente.');
  }
  recent.push(now);
  restoreRequestTimestampsByUid.set(uid, recent);
}

// ============================================================
// OWNER & BOOTSTRAP
// ============================================================

apiRouter.get('/me', (req: AuthRequest, res) => {
  res.json({ owner: req.ownerRecord });
});

apiRouter.get('/bootstrap', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    await ensureFullRecountForUser(uid);
    await ensureAsoCadastroWorkersSyncForUser(uid);
    await ensureAsoControlSheetSyncForUser(uid);
    await ensureInitialTravelsForUser(uid);
    await ensureDec11TravelAllIdaVoltaForUser(uid);
    await ensureDec11TripCompletedForUser(uid);
    await ensureWorkersCpfBackfillForUser(uid);
    await ensureSerraAreaForUser(uid);
    await ensureDec2026RecessoAndDerickSyncForUser(uid);
    await ensureFriday16hScheduleSyncForUser(uid);
    await ensureDec2026AttendanceSheetSyncForUser(uid);
    await ensureVanderleiAttendanceRemovalForUser(uid);
    await ensureDec2026TravelSheetSyncForUser(uid);
    await ensureDec2026JosielEdivaldoEdsonFixForUser(uid);
    const [
      worksitesList,
      teamsList,
      workersList,
      attendanceList,
      activitiesList,
      productionList,
      occurrencesList,
      diariesList,
      materialsList,
      movementsList,
      equipmentList,
      equipLogsList,
      calcsList,
      auditsList,
      warehouseItemsList,
      warehouseUnitsList,
      toolCheckoutsList,
      asoRecordsList,
      travelTripsList,
      travelPassengersList,
    ] = await Promise.all([
      db.select().from(worksites).where(eq(worksites.userUid, uid)).orderBy(desc(worksites.createdAt)),
      db.select().from(teams).where(eq(teams.userUid, uid)).orderBy(desc(teams.createdAt)),
      db.select().from(workers).where(eq(workers.userUid, uid)).orderBy(desc(workers.createdAt)),
      db.select().from(attendanceRecords).where(eq(attendanceRecords.userUid, uid)).orderBy(desc(attendanceRecords.date), desc(attendanceRecords.id)),
      db.select().from(activities).where(eq(activities.userUid, uid)).orderBy(desc(activities.createdAt)),
      db.select().from(productionLogs).where(eq(productionLogs.userUid, uid)).orderBy(desc(productionLogs.date), desc(productionLogs.id)),
      db.select().from(occurrences).where(eq(occurrences.userUid, uid)).orderBy(desc(occurrences.date), desc(occurrences.id)),
      db.select().from(dailyDiaries).where(eq(dailyDiaries.userUid, uid)).orderBy(desc(dailyDiaries.date), desc(dailyDiaries.diaryNumber)),
      db.select().from(materials).where(eq(materials.userUid, uid)).orderBy(desc(materials.createdAt)),
      db.select().from(stockMovements).where(eq(stockMovements.userUid, uid)).orderBy(desc(stockMovements.date), desc(stockMovements.id)),
      db.select().from(equipment).where(eq(equipment.userUid, uid)).orderBy(desc(equipment.createdAt)),
      db.select().from(equipmentLogs).where(eq(equipmentLogs.userUid, uid)).orderBy(desc(equipmentLogs.date), desc(equipmentLogs.id)),
      db.select().from(calculationHistory).where(eq(calculationHistory.userUid, uid)).orderBy(desc(calculationHistory.createdAt)).limit(50),
      db.select().from(auditLogs).where(eq(auditLogs.userUid, uid)).orderBy(desc(auditLogs.createdAt)).limit(150),
      db.select().from(warehouseItems).where(eq(warehouseItems.userUid, uid)).orderBy(desc(warehouseItems.createdAt)),
      db.select().from(warehouseItemUnits).where(eq(warehouseItemUnits.userUid, uid)).orderBy(warehouseItemUnits.unitCode),
      db.select().from(toolCheckouts).where(eq(toolCheckouts.userUid, uid)).orderBy(desc(toolCheckouts.date), desc(toolCheckouts.id)).limit(400),
      db.select().from(asoRecords).where(eq(asoRecords.userUid, uid)).orderBy(asoRecords.workerName),
      db.select().from(travelTrips).where(eq(travelTrips.userUid, uid)).orderBy(desc(travelTrips.departureDate), desc(travelTrips.id)),
      db.select().from(travelPassengers).where(eq(travelPassengers.userUid, uid)).orderBy(travelPassengers.id),
    ]);

    const ptSort = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' });
    workersList.sort((a, b) => ptSort(a.fullName, b.fullName));
    teamsList.sort((a, b) => ptSort(a.name, b.name));
    warehouseItemsList.sort((a, b) => ptSort(a.name, b.name));
    asoRecordsList.sort((a, b) => ptSort(a.workerName, b.workerName));

    res.json({
      owner: req.ownerRecord,
      syncedAt: new Date().toISOString(),
      worksites: worksitesList,
      teams: teamsList,
      workers: workersList,
      attendanceRecords: attendanceList,
      activities: activitiesList,
      productionLogs: productionList,
      occurrences: occurrencesList,
      dailyDiaries: diariesList,
      materials: materialsList,
      stockMovements: movementsList,
      equipment: equipmentList,
      equipmentLogs: equipLogsList,
      calculationHistory: calcsList,
      auditLogs: auditsList,
      warehouseItems: warehouseItemsList,
      warehouseItemUnits: warehouseUnitsList,
      toolCheckouts: toolCheckoutsList,
      asoRecords: asoRecordsList,
      travelTrips: travelTripsList,
      travelPassengers: travelPassengersList,
    });
  } catch (error) {
    handleError(res, error, 'Erro ao carregar dados do AVA Control.');
  }
});

// ============================================================
// ETAPA 2: OBRAS, EQUIPES, FUNCIONÁRIOS, PRESENÇA E JORNADA
// ============================================================

const worksiteSchema = z.object({
  code: z.string().trim().min(2, 'Informe o código da obra'),
  name: z.string().trim().min(3, 'Informe o nome da obra'),
  clientName: z.string().trim().min(2, 'Informe o nome do cliente'),
  address: z.string().trim().min(3, 'Informe o endereço da obra'),
  city: z.string().trim().optional().default(''),
  engineerName: z.string().trim().optional().default(''),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data de início inválida'),
  expectedEndDate: z.string().optional().default(''),
  budget: z.coerce.number().min(0).default(0),
  status: z.enum(['planejamento', 'em_andamento', 'pausada', 'concluida']).default('em_andamento'),
  notes: z.string().optional().default(''),
});

apiRouter.post('/worksites', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = worksiteSchema.parse(req.body);
    const [created] = await db
      .insert(worksites)
      .values({ ...data, userUid: uid })
      .returning();
    await logAudit(uid, 'CREATE', 'worksite', created.id, `Obra cadastrada: ${created.code} - ${created.name}`);
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao cadastrar obra.');
  }
});

apiRouter.patch('/worksites/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const data = parsePartialPatch(worksiteSchema, req.body);
    const [updated] = await db
      .update(worksites)
      .set({ ...data, updatedAt: new Date() })
      .where(and(eq(worksites.id, id), eq(worksites.userUid, uid)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Obra não encontrada.' });
    await logAudit(uid, 'UPDATE', 'worksite', updated.id, `Obra atualizada: ${updated.name}`);
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar obra.');
  }
});

apiRouter.delete('/worksites/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    // Preserve finalized diaries before allowing delete
    const finalizedDiaries = await db
      .select({ id: dailyDiaries.id })
      .from(dailyDiaries)
      .where(and(eq(dailyDiaries.worksiteId, id), eq(dailyDiaries.userUid, uid), eq(dailyDiaries.status, 'finalizado')))
      .limit(1);
    if (finalizedDiaries.length > 0) {
      return res.status(409).json({
        error: 'Não é possível excluir obra com Diários de Obra finalizados. Altere o status para Concluída para preservar o histórico.',
      });
    }
    const [deleted] = await db
      .delete(worksites)
      .where(and(eq(worksites.id, id), eq(worksites.userUid, uid)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Obra não encontrada.' });
    await logAudit(uid, 'DELETE', 'worksite', deleted.id, `Obra removida: ${deleted.name}`);
    res.json({ deleted: true, id });
  } catch (error) {
    handleError(res, error, 'Erro ao remover obra.');
  }
});

// Teams
const teamSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  name: z.string().trim().min(2, 'Informe o nome da equipe'),
  leaderName: z.string().trim().optional().default(''),
  specialty: z.string().trim().min(2, 'Informe a especialidade'),
  active: z.boolean().optional().default(true),
});

apiRouter.post('/teams', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = teamSchema.parse(req.body);
    await assertOwnedWorksite(uid, data.worksiteId);
    const [created] = await db.insert(teams).values({ ...data, userUid: uid }).returning();
    await logAudit(uid, 'CREATE', 'team', created.id, `Equipe criada: ${created.name}`);
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao criar equipe.');
  }
});

apiRouter.patch('/teams/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const data = parsePartialPatch(teamSchema, req.body);
    if (Object.keys(data).length === 0) {
      const [existing] = await db
        .select()
        .from(teams)
        .where(and(eq(teams.id, id), eq(teams.userUid, uid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Equipe não encontrada.' });
      return res.json(existing);
    }
    if (data.worksiteId !== undefined) {
      await assertOwnedWorksite(uid, data.worksiteId);
    }
    const [updated] = await db
      .update(teams)
      .set(data)
      .where(and(eq(teams.id, id), eq(teams.userUid, uid)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Equipe não encontrada.' });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar equipe.');
  }
});

apiRouter.delete('/teams/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const [deleted] = await db
      .delete(teams)
      .where(and(eq(teams.id, id), eq(teams.userUid, uid)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Equipe não encontrada.' });
    res.json({ deleted: true, id });
  } catch (error) {
    handleError(res, error, 'Erro ao remover equipe.');
  }
});

// Towers (derived & managed via teams so all modules stay 100% synchronized)
const createTowerSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  towerName: z.string().trim().min(1, 'Informe o nome ou código da torre').max(60),
  specialties: z.array(z.string().trim().min(1).max(80)).max(12).optional().default([]),
  leaderName: z.string().trim().max(120).optional().default(''),
  assignTeamIds: z.array(z.coerce.number().int().positive()).max(100).optional().default([]),
});

apiRouter.post('/towers', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = createTowerSchema.parse(req.body);
    await assertOwnedWorksite(uid, data.worksiteId);

    const normTower = normalizeTowerLabel(data.towerName);
    if (!normTower) throw new AppError(400, 'Nome da torre inválido.');

    const result = await db.transaction(async (tx) => {
      const siteTeams = await tx
        .select()
        .from(teams)
        .where(and(eq(teams.userUid, uid), eq(teams.worksiteId, data.worksiteId)));

      const existingNames = new Set(siteTeams.map((t) => t.name.trim().toLowerCase()));
      let linkedTeams = 0;
      let createdTeams = 0;

      // 1. Optionally link existing encarregado teams to this new tower
      const assignSet = new Set(data.assignTeamIds);
      for (const t of siteTeams) {
        if (!assignSet.has(t.id)) continue;
        const currentTowers = parseTeamTowers(t);
        if (!currentTowers.some((tw) => tw.toLowerCase() === normTower.toLowerCase())) {
          const next = replaceTeamTowers(t, [...currentTowers, normTower]);
          await tx
            .update(teams)
            .set({ name: next.name, specialty: next.specialty })
            .where(and(eq(teams.id, t.id), eq(teams.userUid, uid)));
          existingNames.add(next.name.trim().toLowerCase());
          linkedTeams++;
        }
      }

      // 2. Create initial specialty teams if requested (or default team if no existing team was linked)
      const specsToCreate =
        data.specialties.length > 0
          ? data.specialties
          : linkedTeams === 0
            ? ['Equipe Geral']
            : [];

      for (const spec of specsToCreate) {
        const cleanSpec = spec.trim();
        if (!cleanSpec) continue;
        const name = `${normTower} — ${cleanSpec}`;
        if (existingNames.has(name.toLowerCase())) continue;
        const specialty = `${cleanSpec} · ${normTower}`;
        await tx.insert(teams).values({
          userUid: uid,
          worksiteId: data.worksiteId,
          name,
          leaderName: data.leaderName || '',
          specialty,
          active: true,
        });
        existingNames.add(name.toLowerCase());
        createdTeams++;
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: 'TOWER_CREATE',
        entityType: 'worksite',
        entityId: data.worksiteId,
        summary: `Torre cadastrada: ${normTower} (${createdTeams} equipe(s) criada(s), ${linkedTeams} equipe(s) vinculada(s)).`,
      });

      return { towerName: normTower, createdTeams, linkedTeams };
    });

    res.status(201).json({ ok: true, ...result });
  } catch (error) {
    handleError(res, error, 'Erro ao cadastrar torre.');
  }
});

const renameTowerSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  oldTower: z.string().trim().min(1).max(60),
  newTower: z.string().trim().min(1, 'Informe o novo nome da torre').max(60),
});

apiRouter.patch('/towers/rename', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = renameTowerSchema.parse(req.body);
    await assertOwnedWorksite(uid, data.worksiteId);

    const oldNorm = normalizeTowerLabel(data.oldTower);
    const newNorm = normalizeTowerLabel(data.newTower);
    if (!oldNorm || !newNorm) throw new AppError(400, 'Nome de torre inválido.');

    const updatedCount = await db.transaction(async (tx) => {
      const siteTeams = await tx
        .select()
        .from(teams)
        .where(and(eq(teams.userUid, uid), eq(teams.worksiteId, data.worksiteId)));

      let count = 0;
      for (const t of siteTeams) {
        const current = parseTeamTowers(t);
        if (!current.some((tw) => tw.toLowerCase() === oldNorm.toLowerCase())) continue;
        const nextTowers = current.map((tw) =>
          tw.toLowerCase() === oldNorm.toLowerCase() ? newNorm : tw
        );
        const next = replaceTeamTowers(t, nextTowers);
        await tx
          .update(teams)
          .set({ name: next.name, specialty: next.specialty })
          .where(and(eq(teams.id, t.id), eq(teams.userUid, uid)));
        count++;
      }

      if (count > 0) {
        await tx.insert(auditLogs).values({
          userUid: uid,
          action: 'TOWER_RENAME',
          entityType: 'worksite',
          entityId: data.worksiteId,
          summary: `Torre renomeada: ${oldNorm} -> ${newNorm} (${count} equipe(s) atualizada(s)).`,
        });
      }
      return count;
    });

    res.json({ ok: true, oldTower: oldNorm, newTower: newNorm, updatedTeams: updatedCount });
  } catch (error) {
    handleError(res, error, 'Erro ao renomear torre.');
  }
});

const syncTowerTeamsSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  towerName: z.string().trim().min(1).max(60),
  teamIds: z.array(z.coerce.number().int().positive()).max(200),
});

apiRouter.patch('/towers/teams', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = syncTowerTeamsSchema.parse(req.body);
    await assertOwnedWorksite(uid, data.worksiteId);

    const normTower = normalizeTowerLabel(data.towerName);
    if (!normTower) throw new AppError(400, 'Nome de torre inválido.');

    const summary = await db.transaction(async (tx) => {
      const siteTeams = await tx
        .select()
        .from(teams)
        .where(and(eq(teams.userUid, uid), eq(teams.worksiteId, data.worksiteId)));

      const desiredSet = new Set(data.teamIds);
      let added = 0;
      let removed = 0;

      for (const t of siteTeams) {
        const current = parseTeamTowers(t);
        const hasTower = current.some((tw) => tw.toLowerCase() === normTower.toLowerCase());
        const shouldHave = desiredSet.has(t.id);

        if (shouldHave && !hasTower) {
          const next = replaceTeamTowers(t, [...current, normTower]);
          await tx
            .update(teams)
            .set({ name: next.name, specialty: next.specialty })
            .where(and(eq(teams.id, t.id), eq(teams.userUid, uid)));
          added++;
        } else if (!shouldHave && hasTower) {
          const remaining = current.filter((tw) => tw.toLowerCase() !== normTower.toLowerCase());
          const next = replaceTeamTowers(t, remaining);
          await tx
            .update(teams)
            .set({ name: next.name, specialty: next.specialty })
            .where(and(eq(teams.id, t.id), eq(teams.userUid, uid)));
          removed++;
        }
      }

      if (added > 0 || removed > 0) {
        await tx.insert(auditLogs).values({
          userUid: uid,
          action: 'TOWER_TEAMS_SYNC',
          entityType: 'worksite',
          entityId: data.worksiteId,
          summary: `Equipes da ${normTower} atualizadas: +${added} vinculada(s), -${removed} removida(s).`,
        });
      }

      return { added, removed };
    });

    res.json({ ok: true, towerName: normTower, ...summary });
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar equipes da torre.');
  }
});

const updateTeamTowersSchema = z.object({
  towers: z.array(z.string().trim().min(1).max(60)).max(20),
});

apiRouter.patch('/teams/:id/towers', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const data = updateTeamTowersSchema.parse(req.body);

    const [existing] = await db
      .select()
      .from(teams)
      .where(and(eq(teams.id, id), eq(teams.userUid, uid)))
      .limit(1);
    if (!existing) throw new AppError(404, 'Equipe não encontrada.');

    const next = replaceTeamTowers(existing, data.towers);
    const [updated] = await db
      .update(teams)
      .set({ name: next.name, specialty: next.specialty })
      .where(and(eq(teams.id, id), eq(teams.userUid, uid)))
      .returning();

    await logAudit(
      uid,
      'TEAM_TOWERS_UPDATE',
      'team',
      updated.id,
      `Torres da equipe atualizadas: ${updated.name}`
    );

    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar torres da equipe.');
  }
});

const bulkWorkerTeamSchema = z.object({
  workerIds: z.array(z.coerce.number().int().positive()).min(1).max(300),
  teamId: z.coerce.number().int().positive().nullable(),
  worksiteId: z.coerce.number().int().positive().nullable().optional(),
});

apiRouter.post('/workers/bulk-team', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = bulkWorkerTeamSchema.parse(req.body);
    let resolvedWorksiteId: number | null | undefined = data.worksiteId;

    if (data.teamId !== null) {
      const [team] = await db
        .select({ id: teams.id, worksiteId: teams.worksiteId })
        .from(teams)
        .where(and(eq(teams.id, data.teamId), eq(teams.userUid, uid)))
        .limit(1);
      if (!team) throw new AppError(404, 'Equipe não encontrada.');
      if (resolvedWorksiteId === undefined) resolvedWorksiteId = team.worksiteId;
    } else if (resolvedWorksiteId !== undefined && resolvedWorksiteId !== null) {
      await assertOwnedWorksite(uid, resolvedWorksiteId);
    }

    const updated = await db
      .update(workers)
      .set({
        teamId: data.teamId,
        ...(resolvedWorksiteId !== undefined && resolvedWorksiteId !== null
          ? { worksiteId: resolvedWorksiteId }
          : {}),
      })
      .where(and(eq(workers.userUid, uid), inArray(workers.id, data.workerIds)))
      .returning({ id: workers.id });

    await logAudit(
      uid,
      'WORKERS_BULK_TOWER',
      'workers',
      data.teamId,
      `${updated.length} funcionário(s) atualizado(s) de equipe/torre.`
    );

    res.json({ ok: true, updatedCount: updated.length });
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar torre/equipe dos funcionários.');
  }
});

const assignWorkerTowersSchema = z.object({
  workerIds: z.array(z.coerce.number().int().positive()).min(1).max(300),
  towers: z.array(z.string().trim().min(1).max(60)).max(2, 'Selecione no máximo 2 torres ou áreas.'),
  worksiteId: z.coerce.number().int().positive().nullable().optional(),
});

function sortNormalizedTowers(rawTowers: string[]): string[] {
  const unique: string[] = [];
  for (const raw of rawTowers) {
    const norm = normalizeTowerLabel(raw);
    if (norm && !unique.some((u) => u.toLowerCase() === norm.toLowerCase())) {
      unique.push(norm);
    }
  }
  const torres = unique
    .filter((t) => /^Torre\s+/i.test(t))
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' }));
  const others = unique
    .filter((t) => !/^Torre\s+/i.test(t) && !/^adm/i.test(t))
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' }));
  const adm = unique.filter((t) => /^adm/i.test(t));
  return [...torres, ...others, ...adm].slice(0, 2);
}

function normSearchText(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function getWorkerRoleBucket(role: string, targetTowers: string[]) {
  const r = normSearchText(role);
  if (r.includes('armad') || r.includes('arma')) {
    return {
      key: 'armacao',
      name: 'Armação',
      specialty: 'Armação',
      matchesTeam: (text: string) => text.includes('arma'),
    };
  }
  if (r.includes('carpint')) {
    const isSerraOnly = targetTowers.length === 1 && targetTowers[0].toLowerCase() === 'serra';
    return {
      key: 'forma',
      name: isSerraOnly ? 'Carpintaria' : 'Forma (Carpintaria)',
      specialty: 'Forma / Carpintaria',
      matchesTeam: (text: string) =>
        text.includes('carpint') || (text.includes('forma') && !text.includes('servent')),
    };
  }
  if (r.includes('servent')) {
    return {
      key: 'serventes',
      name: 'Serventes',
      specialty: 'Apoio / Serventes',
      matchesTeam: (text: string) => text.includes('servent') || text.includes('apoio'),
    };
  }
  if (r.includes('pedreir')) {
    return {
      key: 'alvenaria',
      name: 'Alvenaria',
      specialty: 'Alvenaria',
      matchesTeam: (text: string) => text.includes('alven') || text.includes('pedreir'),
    };
  }
  if (r.includes('mestre') || r.includes('encarreg') || r.includes('enc.')) {
    return {
      key: 'lideranca',
      name: 'Liderança',
      specialty: 'Liderança / Encarregados',
      matchesTeam: (text: string) => text.includes('adm') || text.includes('lider'),
    };
  }
  return {
    key: 'geral',
    name: 'Equipe Geral',
    specialty: 'Obra Geral',
    matchesTeam: (text: string) => text.includes('geral') || text.includes('equipe'),
  };
}

apiRouter.post('/workers/assign-towers', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = assignWorkerTowersSchema.parse(req.body);
    if (data.worksiteId !== undefined && data.worksiteId !== null) {
      await assertOwnedWorksite(uid, data.worksiteId);
    }

    const normTowers = sortNormalizedTowers(data.towers);
    if (normTowers.length === 2 && !areConsecutiveTowers(normTowers[0], normTowers[1])) {
      throw new AppError(
        400,
        'Somente torres seguidas podem ser combinadas para um funcionário (ex: Torre A / B ou Torre G / H).'
      );
    }
    const towerLabel = normTowers.length > 0 ? formatCombinedTowerLabel(normTowers) : 'Sem torre';

    const result = await db.transaction(async (tx) => {
      const targetWorkers = await tx
        .select()
        .from(workers)
        .where(and(eq(workers.userUid, uid), inArray(workers.id, data.workerIds)));

      if (targetWorkers.length === 0) {
        throw new AppError(404, 'Nenhum funcionário encontrado.');
      }

      if (normTowers.length === 0) {
        const cleared = await tx
          .update(workers)
          .set({ teamId: null })
          .where(and(eq(workers.userUid, uid), inArray(workers.id, targetWorkers.map((w) => w.id))))
          .returning({ id: workers.id });

        await tx.insert(auditLogs).values({
          userUid: uid,
          action: 'WORKERS_ASSIGN_TOWERS',
          entityType: 'workers',
          entityId: null,
          summary: `${cleared.length} funcionário(s) removido(s) de torre/equipe.`,
        });
        return { updatedCount: cleared.length, createdTeamsCount: 0, towerLabel };
      }

      let fallbackSiteId: number | null = data.worksiteId ?? null;
      if (!fallbackSiteId) {
        const [firstSite] = await tx
          .select({ id: worksites.id })
          .from(worksites)
          .where(eq(worksites.userUid, uid))
          .limit(1);
        fallbackSiteId = firstSite?.id ?? null;
      }

      const allTeams = await tx
        .select()
        .from(teams)
        .where(eq(teams.userUid, uid));

      const hasExactTowers = (team: typeof allTeams[number]) => {
        const parsed = parseTeamTowers(team);
        return (
          parsed.length === normTowers.length &&
          normTowers.every((tw) => parsed.some((p) => p.toLowerCase() === tw.toLowerCase()))
        );
      };

      let createdTeamsCount = 0;
      let updatedCount = 0;

      for (const w of targetWorkers) {
        const siteId = w.worksiteId ?? fallbackSiteId;
        if (!siteId) {
          throw new AppError(400, 'Cadastre ou selecione uma obra antes de atribuir torres.');
        }

        const siteTeams = allTeams.filter((t) => t.worksiteId === siteId);
        const exactTeams = siteTeams.filter(hasExactTowers);
        const bucket = getWorkerRoleBucket(w.role, normTowers);

        let chosenTeam: typeof allTeams[number] | undefined;

        if (normTowers.length === 1 && normTowers[0] === 'Adm / Obra' && exactTeams.length > 0) {
          chosenTeam = exactTeams[0];
        } else {
          const roleMatched = exactTeams.filter((t) =>
            bucket.matchesTeam(normSearchText(`${t.name} ${t.specialty}`))
          );
          if (roleMatched.length > 0) {
            chosenTeam =
              roleMatched.find((t) => t.id === w.teamId) ??
              roleMatched.find((t) => Boolean(t.leaderName?.trim())) ??
              roleMatched[0];
          } else if (
            exactTeams.length === 1 &&
            normTowers.length === 1 &&
            (normTowers[0].toLowerCase() === 'serra' ||
              normSearchText(`${exactTeams[0].name} ${exactTeams[0].specialty}`).includes('geral'))
          ) {
            chosenTeam = exactTeams[0];
          }
        }

        if (!chosenTeam) {
          const composed = replaceTeamTowers(
            { name: bucket.name, specialty: bucket.specialty },
            normTowers
          );
          const [createdTeam] = await tx
            .insert(teams)
            .values({
              userUid: uid,
              worksiteId: siteId,
              name: composed.name,
              leaderName: '',
              specialty: composed.specialty,
              active: true,
            })
            .returning();
          allTeams.push(createdTeam);
          chosenTeam = createdTeam;
          createdTeamsCount++;
        }

        await tx
          .update(workers)
          .set({ teamId: chosenTeam.id, worksiteId: siteId })
          .where(and(eq(workers.id, w.id), eq(workers.userUid, uid)));
        updatedCount++;
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: 'WORKERS_ASSIGN_TOWERS',
        entityType: 'workers',
        entityId: null,
        summary: `${updatedCount} funcionário(s) alocado(s) em ${towerLabel}${
          createdTeamsCount > 0 ? ` (${createdTeamsCount} frente(s) combinada(s) criada(s))` : ''
        }.`,
      });

      return { updatedCount, createdTeamsCount, towerLabel };
    });

    res.json({ ok: true, ...result });
  } catch (error) {
    handleError(res, error, 'Erro ao atribuir torres aos funcionários.');
  }
});

// Workers
const workerSchema = z.object({
  worksiteId: z.coerce.number().int().positive().nullable().optional(),
  teamId: z.coerce.number().int().positive().nullable().optional(),
  fullName: z.string().trim().min(3, 'Informe o nome completo'),
  role: z.string().trim().min(2, 'Informe a função'),
  document: z.string().trim().optional().default(''),
  phone: z.string().trim().optional().default(''),
  dailyRate: z.coerce.number().min(0).default(0),
  hourlyRate: z.coerce.number().min(0).default(0),
  hireDate: z.string().optional().default(''),
  status: z.enum(['ativo', 'afastado', 'desligado']).default('ativo'),
});

apiRouter.post('/workers', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = workerSchema.parse(req.body);
    await assertOwnedWorksite(uid, data.worksiteId);
    await assertOwnedTeam(uid, data.teamId);
    const [created] = await db
      .insert(workers)
      .values({
        ...data,
        worksiteId: data.worksiteId ?? null,
        teamId: data.teamId ?? null,
        userUid: uid,
      })
      .returning();
    await logAudit(uid, 'CREATE', 'worker', created.id, `Funcionário cadastrado: ${created.fullName} (${created.role})`);
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao cadastrar funcionário.');
  }
});

const bulkWorkersSchema = z.object({
  worksiteId: z.coerce.number().int().positive().nullable().optional(),
  teamId: z.coerce.number().int().positive().nullable().optional(),
  hireDate: z.string().optional().default(''),
  workers: z
    .array(
      z.object({
        fullName: z.string().trim().min(2, 'Nome inválido'),
        role: z.string().trim().min(2).default('Pedreiro'),
        document: z.string().trim().optional().default(''),
        phone: z.string().trim().optional().default(''),
        dailyRate: z.coerce.number().min(0).default(0),
        hourlyRate: z.coerce.number().min(0).default(0),
      })
    )
    .min(1, 'Informe ao menos um funcionário')
    .max(300, 'Limite de 300 funcionários por importação'),
});

apiRouter.post('/workers/bulk', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = bulkWorkersSchema.parse(req.body);
    await assertOwnedWorksite(uid, data.worksiteId);
    await assertOwnedTeam(uid, data.teamId);
    const values = data.workers.map((w) => ({
      userUid: uid,
      worksiteId: data.worksiteId ?? null,
      teamId: data.teamId ?? null,
      fullName: w.fullName,
      role: w.role || 'Pedreiro',
      document: w.document || '',
      phone: w.phone || '',
      dailyRate: w.dailyRate || 0,
      hourlyRate: w.hourlyRate || 0,
      hireDate: data.hireDate || '',
      status: 'ativo',
    }));
    const created = await db.insert(workers).values(values).returning();
    await logAudit(uid, 'BULK_CREATE', 'worker', null, `Importação em lote: ${created.length} funcionário(s) cadastrado(s)`);
    res.status(201).json({ createdCount: created.length, workers: created });
  } catch (error) {
    handleError(res, error, 'Erro ao cadastrar funcionários em lote.');
  }
});

apiRouter.patch('/workers/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const data = parsePartialPatch(workerSchema, req.body);
    if (Object.keys(data).length === 0) {
      const [existing] = await db
        .select()
        .from(workers)
        .where(and(eq(workers.id, id), eq(workers.userUid, uid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Funcionário não encontrado.' });
      return res.json(existing);
    }
    if (data.worksiteId !== undefined) await assertOwnedWorksite(uid, data.worksiteId);
    if (data.teamId !== undefined) await assertOwnedTeam(uid, data.teamId);
    const [updated] = await db
      .update(workers)
      .set(data)
      .where(and(eq(workers.id, id), eq(workers.userUid, uid)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Funcionário não encontrado.' });
    if (data.hireDate !== undefined) {
      await db
        .update(asoRecords)
        .set({ admissionDate: data.hireDate || '', updatedAt: new Date() })
        .where(and(eq(asoRecords.userUid, uid), eq(asoRecords.workerId, id)));
    }
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar funcionário.');
  }
});

apiRouter.delete('/workers/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);

    const deleted = await db.transaction(async (tx) => {
      // Release any open tool checkouts / numbered units held by this worker back to stock
      const openCheckouts = await tx
        .select()
        .from(toolCheckouts)
        .where(
          and(
            eq(toolCheckouts.userUid, uid),
            eq(toolCheckouts.workerId, id),
            inArray(toolCheckouts.status, ['retirado', 'nao_devolvido'])
          )
        );

      const freedUnitIds = new Set<number>();
      const numberedItemIds = new Set<number>();
      const qtyRestoreByItem = new Map<number, number>();

      for (const c of openCheckouts) {
        if (c.unitId) {
          freedUnitIds.add(c.unitId);
          numberedItemIds.add(c.itemId);
        } else {
          const outstanding = Math.max(0, c.quantity - (c.returnedQty ?? 0));
          if (outstanding > 0) {
            qtyRestoreByItem.set(c.itemId, (qtyRestoreByItem.get(c.itemId) ?? 0) + outstanding);
          }
        }
      }

      const unitsWithLastWorker = await tx
        .select({ id: warehouseItemUnits.id, itemId: warehouseItemUnits.itemId })
        .from(warehouseItemUnits)
        .where(
          and(
            eq(warehouseItemUnits.userUid, uid),
            eq(warehouseItemUnits.lastWorkerId, id),
            eq(warehouseItemUnits.status, 'em_uso')
          )
        );
      for (const u of unitsWithLastWorker) {
        freedUnitIds.add(u.id);
        numberedItemIds.add(u.itemId);
      }

      if (freedUnitIds.size > 0) {
        await tx
          .update(warehouseItemUnits)
          .set({ status: 'disponivel', lastWorkerId: null })
          .where(
            and(
              eq(warehouseItemUnits.userUid, uid),
              inArray(warehouseItemUnits.id, Array.from(freedUnitIds))
            )
          );
      }

      for (const itemId of numberedItemIds) {
        const itemUnits = await tx
          .select({ status: warehouseItemUnits.status })
          .from(warehouseItemUnits)
          .where(and(eq(warehouseItemUnits.userUid, uid), eq(warehouseItemUnits.itemId, itemId)));
        const availCount = itemUnits.filter((u) => u.status === 'disponivel').length;
        await tx
          .update(warehouseItems)
          .set({ availableQty: availCount })
          .where(and(eq(warehouseItems.userUid, uid), eq(warehouseItems.id, itemId)));
      }

      for (const [itemId, restoreQty] of qtyRestoreByItem.entries()) {
        const [item] = await tx
          .select({ id: warehouseItems.id, totalQty: warehouseItems.totalQty, availableQty: warehouseItems.availableQty })
          .from(warehouseItems)
          .where(and(eq(warehouseItems.userUid, uid), eq(warehouseItems.id, itemId)))
          .limit(1);
        if (item) {
          const nextAvail = Math.min(item.totalQty, item.availableQty + restoreQty);
          await tx
            .update(warehouseItems)
            .set({ availableQty: nextAvail })
            .where(and(eq(warehouseItems.userUid, uid), eq(warehouseItems.id, itemId)));
        }
      }

      await tx
        .delete(asoRecords)
        .where(and(eq(asoRecords.userUid, uid), eq(asoRecords.workerId, id)));

      const [removed] = await tx
        .delete(workers)
        .where(and(eq(workers.id, id), eq(workers.userUid, uid)))
        .returning();
      return removed;
    });

    if (!deleted) return res.status(404).json({ error: 'Funcionário não encontrado.' });
    await logAudit(uid, 'DELETE', 'worker', deleted.id, `Funcionário removido: ${deleted.fullName}`);
    res.json({ deleted: true, id });
  } catch (error) {
    handleError(res, error, 'Erro ao remover funcionário.');
  }
});

// Attendance & Journey
const ATTENDANCE_STATUS_ENUM = z.enum([
  'presente',
  'falta',
  'meio_periodo',
  'atestado',
  'ferias',
  'ferias_col',
  'recesso',
  'licenca_paternidade',
  'pre_admissao',
  'afastado_inss',
  'demissao',
  'declaracao_horas',
  'comeco_obra',
  'feriado',
]);

const attendanceSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  workerId: z.coerce.number().int().positive(),
  teamId: z.coerce.number().int().positive().nullable().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida'),
  status: ATTENDANCE_STATUS_ENUM,
  clockIn: z.string().optional().default('07:00'),
  lunchOut: z.string().optional().default('11:30'),
  lunchIn: z.string().optional().default('12:30'),
  clockOut: z.string().optional(),
  overtimeOverride: z.coerce.number().min(0).max(24).optional(),
  notes: z.string().optional().default(''),
  clientMutationId: z.string().optional(),
});

async function upsertAttendanceInternal(uid: string, rawBody: unknown) {
  const data = attendanceSchema.parse(rawBody);
  const resolvedClockOut = data.clockOut || getDefaultClockOutForDate(data.date);
  const [workerRow] = await db
    .select({ id: workers.id, fullName: workers.fullName, hireDate: workers.hireDate })
    .from(workers)
    .where(and(eq(workers.id, data.workerId), eq(workers.userUid, uid)))
    .limit(1);
  if (!workerRow) {
    throw new AppError(404, 'Colaborador não encontrado.');
  }
  if (
    workerRow.hireDate &&
    /^\d{4}-\d{2}-\d{2}$/.test(workerRow.hireDate) &&
    data.date < workerRow.hireDate
  ) {
    const [hy, hm, hd] = workerRow.hireDate.split('-');
    throw new AppError(
      400,
      `${workerRow.fullName} foi registrado a partir de ${hd}/${hm}/${hy} e não pode ter ponto antes desta data.`
    );
  }

  const calc = calculateJourneyHours(
    data.status,
    data.clockIn,
    data.lunchOut,
    data.lunchIn,
    resolvedClockOut
  );
  const overtimeHours =
    data.overtimeOverride !== undefined ? round2(data.overtimeOverride) : calc.overtimeHours;

  if (data.clientMutationId) {
    const existingByMut = await db
      .select()
      .from(attendanceRecords)
      .where(and(eq(attendanceRecords.clientMutationId, data.clientMutationId), eq(attendanceRecords.userUid, uid)))
      .limit(1);
    if (existingByMut.length > 0) return existingByMut[0];
  }

  // Check if record already exists for worker + date + worksite
  const existing = await db
    .select()
    .from(attendanceRecords)
    .where(
      and(
        eq(attendanceRecords.userUid, uid),
        eq(attendanceRecords.worksiteId, data.worksiteId),
        eq(attendanceRecords.workerId, data.workerId),
        eq(attendanceRecords.date, data.date)
      )
    )
    .limit(1);

  if (existing.length > 0) {
    if (existing[0].isFinalized) {
      throw new AppError(409, 'Registro de ponto já finalizado e bloqueado para preservação de histórico.');
    }
    const [updated] = await db
      .update(attendanceRecords)
      .set({
        status: data.status,
        teamId: data.teamId ?? existing[0].teamId,
        clockIn: data.clockIn,
        lunchOut: data.lunchOut,
        lunchIn: data.lunchIn,
        clockOut: resolvedClockOut,
        regularHours: calc.regularHours,
        overtimeHours,
        notes: data.notes,
        updatedAt: new Date(),
      })
      .where(and(eq(attendanceRecords.id, existing[0].id), eq(attendanceRecords.userUid, uid)))
      .returning();
    return updated;
  }

  const [created] = await db
    .insert(attendanceRecords)
    .values({
      userUid: uid,
      worksiteId: data.worksiteId,
      workerId: data.workerId,
      teamId: data.teamId ?? null,
      date: data.date,
      status: data.status,
      clockIn: data.clockIn,
      lunchOut: data.lunchOut,
      lunchIn: data.lunchIn,
      clockOut: resolvedClockOut,
      regularHours: calc.regularHours,
      overtimeHours,
      notes: data.notes,
      clientMutationId: data.clientMutationId ?? null,
    })
    .returning();
  return created;
}

apiRouter.post('/attendance', async (req: AuthRequest, res) => {
  try {
    const record = await upsertAttendanceInternal(req.user!.uid, req.body);
    res.status(201).json(record);
  } catch (error) {
    handleError(res, error, 'Erro ao registrar presença.');
  }
});

apiRouter.post('/attendance/finalize-day', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const { worksiteId, date } = z
      .object({
        worksiteId: z.coerce.number().int().positive(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      })
      .parse(req.body);

    await assertOwnedWorksite(uid, worksiteId);

    const updated = await db
      .update(attendanceRecords)
      .set({ isFinalized: true, updatedAt: new Date() })
      .where(
        and(
          eq(attendanceRecords.userUid, uid),
          eq(attendanceRecords.worksiteId, worksiteId),
          eq(attendanceRecords.date, date)
        )
      )
      .returning();

    await logAudit(
      uid,
      'FINALIZE',
      'attendance',
      worksiteId,
      `Ponto fechado em ${date} (${updated.length} registros bloqueados)`
    );
    res.json({ finalizedCount: updated.length, records: updated });
  } catch (error) {
    handleError(res, error, 'Erro ao finalizar ponto do dia.');
  }
});

apiRouter.post('/attendance/reopen-day', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const { worksiteId, date } = z
      .object({
        worksiteId: z.coerce.number().int().positive(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      })
      .parse(req.body);

    await assertOwnedWorksite(uid, worksiteId);

    const updated = await db
      .update(attendanceRecords)
      .set({ isFinalized: false, updatedAt: new Date() })
      .where(
        and(
          eq(attendanceRecords.userUid, uid),
          eq(attendanceRecords.worksiteId, worksiteId),
          eq(attendanceRecords.date, date),
          eq(attendanceRecords.isFinalized, true)
        )
      )
      .returning();

    await logAudit(
      uid,
      'REOPEN',
      'attendance',
      worksiteId,
      `Ponto reaberto para edição em ${date} (${updated.length} registro(s) desbloqueado(s))`
    );
    res.json({ reopenedCount: updated.length, records: updated });
  } catch (error) {
    handleError(res, error, 'Erro ao reabrir ponto do dia.');
  }
});

apiRouter.delete('/attendance/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const [existing] = await db
      .select()
      .from(attendanceRecords)
      .where(and(eq(attendanceRecords.id, id), eq(attendanceRecords.userUid, uid)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Registro não encontrado.' });
    if (existing.isFinalized) {
      return res.status(409).json({ error: 'Registro finalizado não pode ser excluído.' });
    }
    await db
      .delete(attendanceRecords)
      .where(and(eq(attendanceRecords.id, id), eq(attendanceRecords.userUid, uid)));
    res.json({ deleted: true, id });
  } catch (error) {
    handleError(res, error, 'Erro ao excluir apontamento de presença.');
  }
});

const attendanceBatchSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  entries: z
    .array(
      z.object({
        workerId: z.coerce.number().int().positive(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida'),
        status: ATTENDANCE_STATUS_ENUM.optional(),
        overtimeHours: z.coerce.number().min(0).max(24).optional().default(0),
        notes: z.string().max(400).optional(),
        clear: z.boolean().optional().default(false),
      })
    )
    .min(1)
    .max(4500),
});

apiRouter.post('/attendance/batch', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const { worksiteId, entries } = attendanceBatchSchema.parse(req.body);

    const [site] = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(and(eq(worksites.id, worksiteId), eq(worksites.userUid, uid)))
      .limit(1);
    if (!site) throw new AppError(404, 'Obra não encontrada.');

    const ownerWorkers = await db
      .select({ id: workers.id, teamId: workers.teamId, hireDate: workers.hireDate })
      .from(workers)
      .where(eq(workers.userUid, uid));
    const workerTeamMap = new Map<number, number | null>(
      ownerWorkers.map((w) => [w.id, w.teamId ?? null])
    );
    const workerHireDateMap = new Map<number, string>(
      ownerWorkers.map((w) => [w.id, w.hireDate || ''])
    );

    const existingRows = await db
      .select()
      .from(attendanceRecords)
      .where(
        and(eq(attendanceRecords.userUid, uid), eq(attendanceRecords.worksiteId, worksiteId))
      );
    const existingByKey = new Map<string, typeof existingRows[number]>();
    for (const r of existingRows) {
      existingByKey.set(`${r.workerId}_${r.date}`, r);
    }

    const summary = await db.transaction(async (tx) => {
      let upserted = 0;
      let cleared = 0;
      let skippedFinalized = 0;

      for (const entry of entries) {
        if (!workerTeamMap.has(entry.workerId)) continue;
        const key = `${entry.workerId}_${entry.date}`;
        const existing = existingByKey.get(key);

        if (entry.clear) {
          if (existing) {
            if (existing.isFinalized) {
              skippedFinalized++;
              continue;
            }
            await tx
              .delete(attendanceRecords)
              .where(and(eq(attendanceRecords.id, existing.id), eq(attendanceRecords.userUid, uid)));
            existingByKey.delete(key);
            cleared++;
          }
          continue;
        }

        const hireDate = workerHireDateMap.get(entry.workerId) || '';
        if (hireDate && /^\d{4}-\d{2}-\d{2}$/.test(hireDate) && entry.date < hireDate) {
          continue;
        }

        const status = entry.status ?? 'presente';
        const ot = status === 'presente' ? round2(entry.overtimeHours || 0) : 0;
        const defaultClockOut = getDefaultClockOutForDate(entry.date);
        const calc = calculateJourneyHours(status, '07:00', '11:30', '12:30', defaultClockOut);
        const regularHours = calc.regularHours;

        if (existing) {
          if (existing.isFinalized) {
            skippedFinalized++;
            continue;
          }
          const [updated] = await tx
            .update(attendanceRecords)
            .set({
              status,
              clockOut:
                isFridayISO(entry.date) && existing.clockOut === '17:00' && ot === 0
                  ? '16:00'
                  : existing.clockOut || defaultClockOut,
              regularHours,
              overtimeHours: ot,
              notes: entry.notes !== undefined ? entry.notes : existing.notes,
              updatedAt: new Date(),
            })
            .where(and(eq(attendanceRecords.id, existing.id), eq(attendanceRecords.userUid, uid)))
            .returning();
          existingByKey.set(key, updated);
          upserted++;
        } else {
          const [created] = await tx
            .insert(attendanceRecords)
            .values({
              userUid: uid,
              worksiteId,
              workerId: entry.workerId,
              teamId: workerTeamMap.get(entry.workerId) ?? null,
              date: entry.date,
              status,
              clockIn: '07:00',
              lunchOut: '11:30',
              lunchIn: '12:30',
              clockOut: defaultClockOut,
              regularHours,
              overtimeHours: ot,
              notes: entry.notes ?? '',
            })
            .returning();
          existingByKey.set(key, created);
          upserted++;
        }
      }

      return { upserted, cleared, skippedFinalized };
    });

    res.json({ ok: true, ...summary });
  } catch (error) {
    handleError(res, error, 'Erro ao salvar apontamentos em lote.');
  }
});

const syncRosterSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  entries: z
    .array(
      z.object({
        fullName: z.string().trim().min(2).max(200),
        role: z.string().trim().min(1).max(120).default('Servente de Obra'),
        company: z.string().trim().max(40).optional().default('AVA'),
        registry: z.string().trim().max(40).optional().default(''),
      })
    )
    .min(1)
    .max(300),
});

apiRouter.post('/attendance/sync-roster', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const { worksiteId, entries } = syncRosterSchema.parse(req.body);

    const [site] = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(and(eq(worksites.id, worksiteId), eq(worksites.userUid, uid)))
      .limit(1);
    if (!site) throw new AppError(404, 'Obra não encontrada.');

    const norm = (s: string) =>
      s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();

    const existingWorkers = await db
      .select()
      .from(workers)
      .where(eq(workers.userUid, uid));
    const byName = new Map<string, typeof existingWorkers[number]>();
    for (const w of existingWorkers) {
      byName.set(norm(w.fullName), w);
    }

    const result = await db.transaction(async (tx) => {
      let created = 0;
      let updated = 0;
      const workerIdByNormName: Record<string, number> = {};

      for (const item of entries) {
        const key = norm(item.fullName);
        const docLabel = item.registry
          ? `${item.company || 'AVA'} · Reg ${item.registry}`
          : item.company || 'AVA';
        const existing = byName.get(key);
        const asoIdx = findCanonicalAsoIndex(item.fullName, existing?.document);
        const canonicalCpf = asoIdx >= 0 ? formatCpf(ATMOSPHERE_ASO_CADASTRO[asoIdx].cpf) : '';
        const existingCpfDigits = (existing?.document || '').replace(/\D/g, '');
        const resolvedDocument =
          canonicalCpf ||
          (existingCpfDigits.length === 11 ? formatCpf(existingCpfDigits) : docLabel);

        if (existing) {
          const [upd] = await tx
            .update(workers)
            .set({
              worksiteId: existing.worksiteId ?? worksiteId,
              role: item.role || existing.role,
              document: resolvedDocument,
            })
            .where(and(eq(workers.id, existing.id), eq(workers.userUid, uid)))
            .returning();
          workerIdByNormName[key] = upd.id;
          updated++;
        } else {
          const [ins] = await tx
            .insert(workers)
            .values({
              userUid: uid,
              worksiteId,
              teamId: null,
              fullName: item.fullName,
              role: item.role,
              document: resolvedDocument,
              phone: '',
              dailyRate: 0,
              hourlyRate: 0,
              hireDate: '',
              status: 'ativo',
            })
            .returning();
          byName.set(key, ins);
          workerIdByNormName[key] = ins.id;
          created++;
        }
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: 'ROSTER_SYNC',
        entityType: 'workers',
        entityId: worksiteId,
        summary: `Efetivo sincronizado na planilha de apontamentos: ${created} novo(s), ${updated} atualizado(s).`,
      });

      return { created, updated, workerIdByNormName };
    });

    res.json({ ok: true, ...result });
  } catch (error) {
    handleError(res, error, 'Erro ao sincronizar lista de funcionários.');
  }
});

// ============================================================
// ETAPA 3: ATIVIDADES, PRODUÇÃO, OCORRÊNCIAS E DIÁRIO DE OBRA
// ============================================================

const activitySchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  teamId: z.coerce.number().int().positive().nullable().optional(),
  code: z.string().trim().optional().default(''),
  name: z.string().trim().min(3, 'Informe o nome da atividade'),
  unit: z.string().trim().min(1, 'Informe a unidade'),
  plannedQty: z.coerce.number().min(0.01, 'Quantidade planejada deve ser maior que zero'),
  unitPrice: z.coerce.number().min(0).default(0),
  startDate: z.string().optional().default(''),
  dueDate: z.string().optional().default(''),
  status: z.enum(['pendente', 'em_andamento', 'concluida', 'paralisada']).default('em_andamento'),
});

apiRouter.post('/activities', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = activitySchema.parse(req.body);
    await assertOwnedWorksite(uid, data.worksiteId);
    await assertOwnedTeam(uid, data.teamId);
    const [created] = await db
      .insert(activities)
      .values({ ...data, teamId: data.teamId ?? null, userUid: uid })
      .returning();
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao cadastrar atividade.');
  }
});

apiRouter.patch('/activities/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const data = parsePartialPatch(activitySchema, req.body);
    if (Object.keys(data).length === 0) {
      const [existing] = await db
        .select()
        .from(activities)
        .where(and(eq(activities.id, id), eq(activities.userUid, uid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Atividade não encontrada.' });
      return res.json(existing);
    }
    if (data.worksiteId !== undefined) await assertOwnedWorksite(uid, data.worksiteId);
    if (data.teamId !== undefined) await assertOwnedTeam(uid, data.teamId);
    const [updated] = await db
      .update(activities)
      .set(data)
      .where(and(eq(activities.id, id), eq(activities.userUid, uid)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Atividade não encontrada.' });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar atividade.');
  }
});

apiRouter.delete('/activities/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const hasFinalized = await db
      .select({ id: productionLogs.id })
      .from(productionLogs)
      .where(and(eq(productionLogs.activityId, id), eq(productionLogs.userUid, uid), eq(productionLogs.isFinalized, true)))
      .limit(1);
    if (hasFinalized.length > 0) {
      return res.status(409).json({ error: 'Atividade possui medições finalizadas e não pode ser removida.' });
    }
    const [deleted] = await db
      .delete(activities)
      .where(and(eq(activities.id, id), eq(activities.userUid, uid)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Atividade não encontrada.' });
    res.json({ deleted: true, id });
  } catch (error) {
    handleError(res, error, 'Erro ao remover atividade.');
  }
});

async function recalculateActivityExecutedQty(uid: string, activityId: number) {
  const [sumRow] = await db
    .select({ total: sql<number>`COALESCE(SUM(${productionLogs.quantity}), 0)` })
    .from(productionLogs)
    .where(and(eq(productionLogs.activityId, activityId), eq(productionLogs.userUid, uid)));

  const totalExec = round2(Number(sumRow?.total || 0));
  const [act] = await db
    .select()
    .from(activities)
    .where(and(eq(activities.id, activityId), eq(activities.userUid, uid)))
    .limit(1);

  if (act) {
    const nextStatus =
      totalExec >= act.plannedQty && act.plannedQty > 0
        ? 'concluida'
        : totalExec > 0 && act.status === 'pendente'
          ? 'em_andamento'
          : act.status;
    await db
      .update(activities)
      .set({ executedQty: totalExec, status: nextStatus })
      .where(and(eq(activities.id, activityId), eq(activities.userUid, uid)));
  }
}

const productionSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  activityId: z.coerce.number().int().positive(),
  teamId: z.coerce.number().int().positive().nullable().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  quantity: z.coerce.number().positive('Quantidade produzida deve ser maior que zero'),
  location: z.string().trim().optional().default(''),
  workersCount: z.coerce.number().int().min(1).default(1),
  hoursSpent: z.coerce.number().positive().default(8),
  notes: z.string().optional().default(''),
  clientMutationId: z.string().optional(),
});

async function createProductionInternal(uid: string, rawBody: unknown) {
  const data = productionSchema.parse(rawBody);
  if (data.clientMutationId) {
    const existing = await db
      .select()
      .from(productionLogs)
      .where(and(eq(productionLogs.clientMutationId, data.clientMutationId), eq(productionLogs.userUid, uid)))
      .limit(1);
    if (existing.length > 0) return existing[0];
  }
  const [created] = await db
    .insert(productionLogs)
    .values({
      ...data,
      teamId: data.teamId ?? null,
      clientMutationId: data.clientMutationId ?? null,
      userUid: uid,
    })
    .returning();
  await recalculateActivityExecutedQty(uid, data.activityId);
  return created;
}

apiRouter.post('/production', async (req: AuthRequest, res) => {
  try {
    const created = await createProductionInternal(req.user!.uid, req.body);
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao lançar produção.');
  }
});

apiRouter.delete('/production/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const [existing] = await db
      .select()
      .from(productionLogs)
      .where(and(eq(productionLogs.id, id), eq(productionLogs.userUid, uid)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Lançamento não encontrado.' });
    if (existing.isFinalized) {
      return res.status(409).json({ error: 'Lançamento finalizado em RDO não pode ser excluído.' });
    }
    await db
      .delete(productionLogs)
      .where(and(eq(productionLogs.id, id), eq(productionLogs.userUid, uid)));
    await recalculateActivityExecutedQty(uid, existing.activityId);
    res.json({ deleted: true, id });
  } catch (error) {
    handleError(res, error, 'Erro ao remover produção.');
  }
});

// Occurrences
const occurrenceSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().optional().default('08:00'),
  category: z.enum(['clima', 'seguranca', 'material', 'equipamento', 'qualidade', 'mao_de_obra', 'outros']),
  severity: z.enum(['baixa', 'media', 'alta', 'critica']),
  title: z.string().trim().min(3, 'Informe o título da ocorrência'),
  description: z.string().trim().min(5, 'Descreva a ocorrência'),
  impactHours: z.coerce.number().min(0).default(0),
  actionTaken: z.string().optional().default(''),
  status: z.enum(['aberta', 'em_tratativa', 'resolvida']).default('aberta'),
  clientMutationId: z.string().optional(),
});

async function createOccurrenceInternal(uid: string, rawBody: unknown) {
  const data = occurrenceSchema.parse(rawBody);
  if (data.clientMutationId) {
    const existing = await db
      .select()
      .from(occurrences)
      .where(and(eq(occurrences.clientMutationId, data.clientMutationId), eq(occurrences.userUid, uid)))
      .limit(1);
    if (existing.length > 0) return existing[0];
  }
  const [created] = await db
    .insert(occurrences)
    .values({ ...data, clientMutationId: data.clientMutationId ?? null, userUid: uid })
    .returning();
  return created;
}

apiRouter.post('/occurrences', async (req: AuthRequest, res) => {
  try {
    const created = await createOccurrenceInternal(req.user!.uid, req.body);
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao registrar ocorrência.');
  }
});

apiRouter.patch('/occurrences/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const data = parsePartialPatch(occurrenceSchema, req.body);
    const [existing] = await db
      .select()
      .from(occurrences)
      .where(and(eq(occurrences.id, id), eq(occurrences.userUid, uid)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Ocorrência não encontrada.' });
    // Even if finalized in RDO, allow updating status & actionTaken for resolution tracking, but preserve core description/impact
    const allowedPatch = existing.isFinalized
      ? { status: data.status ?? existing.status, actionTaken: data.actionTaken ?? existing.actionTaken }
      : data;
    if (!existing.isFinalized && data.worksiteId !== undefined) {
      await assertOwnedWorksite(uid, data.worksiteId);
    }
    if (Object.keys(allowedPatch).length === 0) {
      return res.json(existing);
    }
    const [updated] = await db
      .update(occurrences)
      .set(allowedPatch)
      .where(and(eq(occurrences.id, id), eq(occurrences.userUid, uid)))
      .returning();
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar ocorrência.');
  }
});

apiRouter.delete('/occurrences/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const [existing] = await db
      .select()
      .from(occurrences)
      .where(and(eq(occurrences.id, id), eq(occurrences.userUid, uid)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Ocorrência não encontrada.' });
    if (existing.isFinalized) {
      return res.status(409).json({ error: 'Ocorrência vinculada a RDO finalizado não pode ser excluída.' });
    }
    await db
      .delete(occurrences)
      .where(and(eq(occurrences.id, id), eq(occurrences.userUid, uid)));
    res.json({ deleted: true, id });
  } catch (error) {
    handleError(res, error, 'Erro ao remover ocorrência.');
  }
});

// Daily Diary (RDO)
const diarySchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  weatherMorning: z.enum(['ensolarado', 'nublado', 'chuvoso', 'chuva_forte']).default('ensolarado'),
  weatherAfternoon: z.enum(['ensolarado', 'nublado', 'chuvoso', 'chuva_forte']).default('ensolarado'),
  workCondition: z.enum(['praticavel', 'parcialmente_impraticavel', 'impraticavel']).default('praticavel'),
  summary: z.string().trim().min(5, 'Informe o resumo do dia'),
  executedServices: z.string().optional().default(''),
  observations: z.string().optional().default(''),
  clientMutationId: z.string().optional(),
});

async function computeDaySnapshots(uid: string, worksiteId: number, date: string) {
  const [attRows, occRows] = await Promise.all([
    db
      .select()
      .from(attendanceRecords)
      .where(
        and(
          eq(attendanceRecords.userUid, uid),
          eq(attendanceRecords.worksiteId, worksiteId),
          eq(attendanceRecords.date, date)
        )
      ),
    db
      .select()
      .from(occurrences)
      .where(
        and(
          eq(occurrences.userUid, uid),
          eq(occurrences.worksiteId, worksiteId),
          eq(occurrences.date, date)
        )
      ),
  ]);
  const presentCountSnapshot = attRows.filter(
    (r) => r.status === 'presente' || r.status === 'meio_periodo'
  ).length;
  const totalHoursSnapshot = round2(
    attRows.reduce((acc, r) => acc + r.regularHours + r.overtimeHours, 0)
  );
  return {
    presentCountSnapshot,
    totalHoursSnapshot,
    occurrencesCountSnapshot: occRows.length,
  };
}

async function createDiaryInternal(uid: string, rawBody: unknown) {
  const data = diarySchema.parse(rawBody);
  if (data.clientMutationId) {
    const existing = await db
      .select()
      .from(dailyDiaries)
      .where(and(eq(dailyDiaries.clientMutationId, data.clientMutationId), eq(dailyDiaries.userUid, uid)))
      .limit(1);
    if (existing.length > 0) return existing[0];
  }

  // Prevent duplicate RDO for same worksite & date
  const duplicate = await db
    .select()
    .from(dailyDiaries)
    .where(
      and(
        eq(dailyDiaries.userUid, uid),
        eq(dailyDiaries.worksiteId, data.worksiteId),
        eq(dailyDiaries.date, data.date)
      )
    )
    .limit(1);
  if (duplicate.length > 0) {
    throw new AppError(409, `Já existe um Diário de Obra (RDO #${duplicate[0].diaryNumber}) para esta obra em ${data.date}.`);
  }

  const [maxNumRow] = await db
    .select({ maxNum: sql<number>`COALESCE(MAX(${dailyDiaries.diaryNumber}), 0)` })
    .from(dailyDiaries)
    .where(and(eq(dailyDiaries.userUid, uid), eq(dailyDiaries.worksiteId, data.worksiteId)));

  const diaryNumber = Number(maxNumRow?.maxNum || 0) + 1;
  const snaps = await computeDaySnapshots(uid, data.worksiteId, data.date);

  const [created] = await db
    .insert(dailyDiaries)
    .values({
      ...data,
      diaryNumber,
      ...snaps,
      status: 'rascunho',
      clientMutationId: data.clientMutationId ?? null,
      userUid: uid,
    })
    .returning();
  await logAudit(uid, 'CREATE', 'daily_diary', created.id, `RDO #${diaryNumber} criado para ${data.date}`);
  return created;
}

apiRouter.post('/diaries', async (req: AuthRequest, res) => {
  try {
    const created = await createDiaryInternal(req.user!.uid, req.body);
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao criar Diário de Obra.');
  }
});

apiRouter.patch('/diaries/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const data = parsePartialPatch(diarySchema, req.body);
    const [existing] = await db
      .select()
      .from(dailyDiaries)
      .where(and(eq(dailyDiaries.id, id), eq(dailyDiaries.userUid, uid)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Diário de Obra não encontrado.' });
    if (existing.status === 'finalizado') {
      return res.status(409).json({
        error: 'Diário de Obra finalizado é imutável para preservação do histórico técnico.',
      });
    }
    if (data.worksiteId !== undefined) {
      await assertOwnedWorksite(uid, data.worksiteId);
    }
    const { status: _ignoredStatus, ...safeDiaryPatch } = data as Record<string, unknown>;
    const targetWorksiteId =
      typeof data.worksiteId === 'number' ? data.worksiteId : existing.worksiteId;
    const targetDate = typeof data.date === 'string' ? data.date : existing.date;
    const snaps = await computeDaySnapshots(uid, targetWorksiteId, targetDate);
    const [updated] = await db
      .update(dailyDiaries)
      .set({ ...safeDiaryPatch, ...snaps, updatedAt: new Date() })
      .where(and(eq(dailyDiaries.id, id), eq(dailyDiaries.userUid, uid)))
      .returning();
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar Diário de Obra.');
  }
});

apiRouter.post('/diaries/:id/finalize', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const [existing] = await db
      .select()
      .from(dailyDiaries)
      .where(and(eq(dailyDiaries.id, id), eq(dailyDiaries.userUid, uid)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Diário de Obra não encontrado.' });
    if (existing.status === 'finalizado') {
      return res.json(existing);
    }

    const snaps = await computeDaySnapshots(uid, existing.worksiteId, existing.date);
    const now = new Date();

    // Lock all operational records of that worksite + date to preserve finalized history
    await Promise.all([
      db
        .update(attendanceRecords)
        .set({ isFinalized: true, updatedAt: now })
        .where(
          and(
            eq(attendanceRecords.userUid, uid),
            eq(attendanceRecords.worksiteId, existing.worksiteId),
            eq(attendanceRecords.date, existing.date)
          )
        ),
      db
        .update(productionLogs)
        .set({ isFinalized: true })
        .where(
          and(
            eq(productionLogs.userUid, uid),
            eq(productionLogs.worksiteId, existing.worksiteId),
            eq(productionLogs.date, existing.date)
          )
        ),
      db
        .update(occurrences)
        .set({ isFinalized: true })
        .where(
          and(
            eq(occurrences.userUid, uid),
            eq(occurrences.worksiteId, existing.worksiteId),
            eq(occurrences.date, existing.date)
          )
        ),
    ]);

    const [finalized] = await db
      .update(dailyDiaries)
      .set({
        ...snaps,
        status: 'finalizado',
        finalizedAt: now,
        updatedAt: now,
      })
      .where(and(eq(dailyDiaries.id, id), eq(dailyDiaries.userUid, uid)))
      .returning();

    await logAudit(
      uid,
      'FINALIZE',
      'daily_diary',
      finalized.id,
      `RDO #${finalized.diaryNumber} (${finalized.date}) finalizado e bloqueado.`
    );
    res.json(finalized);
  } catch (error) {
    handleError(res, error, 'Erro ao finalizar Diário de Obra.');
  }
});

apiRouter.delete('/diaries/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const [existing] = await db
      .select()
      .from(dailyDiaries)
      .where(and(eq(dailyDiaries.id, id), eq(dailyDiaries.userUid, uid)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'RDO não encontrado.' });
    if (existing.status === 'finalizado') {
      return res.status(409).json({ error: 'RDO finalizado não pode ser excluído.' });
    }
    await db
      .delete(dailyDiaries)
      .where(and(eq(dailyDiaries.id, id), eq(dailyDiaries.userUid, uid)));
    res.json({ deleted: true, id });
  } catch (error) {
    handleError(res, error, 'Erro ao excluir rascunho de RDO.');
  }
});

// ============================================================
// ETAPA 4: MATERIAIS, ESTOQUE, EQUIPAMENTOS E CALCULADORAS
// ============================================================

const materialSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  code: z.string().trim().optional().default(''),
  name: z.string().trim().min(2, 'Informe o nome do material'),
  category: z.string().trim().min(2),
  unit: z.string().trim().min(1),
  currentStock: z.coerce.number().min(0).default(0),
  minStock: z.coerce.number().min(0).default(0),
  unitCost: z.coerce.number().min(0).default(0),
  supplier: z.string().trim().optional().default(''),
});

apiRouter.post('/materials', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = materialSchema.parse(req.body);
    await assertOwnedWorksite(uid, data.worksiteId);
    const [created] = await db
      .insert(materials)
      .values({ ...data, userUid: uid })
      .returning();

    if (data.currentStock > 0) {
      await db.insert(stockMovements).values({
        userUid: uid,
        worksiteId: data.worksiteId,
        materialId: created.id,
        date: new Date().toISOString().slice(0, 10),
        type: 'entrada',
        quantity: data.currentStock,
        unitCost: data.unitCost,
        documentRef: 'SALDO INICIAL',
        destination: 'Almoxarifado',
        notes: 'Saldo inicial cadastrado',
        balanceAfter: data.currentStock,
      });
    }
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao cadastrar material.');
  }
});

apiRouter.patch('/materials/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const data = parsePartialPatch(materialSchema.omit({ currentStock: true }), req.body);
    if (Object.keys(data).length === 0) {
      const [existing] = await db
        .select()
        .from(materials)
        .where(and(eq(materials.id, id), eq(materials.userUid, uid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Material não encontrado.' });
      return res.json(existing);
    }
    if (data.worksiteId !== undefined) await assertOwnedWorksite(uid, data.worksiteId);
    const [updated] = await db
      .update(materials)
      .set(data)
      .where(and(eq(materials.id, id), eq(materials.userUid, uid)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Material não encontrado.' });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar material.');
  }
});

apiRouter.delete('/materials/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const [deleted] = await db
      .delete(materials)
      .where(and(eq(materials.id, id), eq(materials.userUid, uid)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Material não encontrado.' });
    res.json({ deleted: true, id });
  } catch (error) {
    handleError(res, error, 'Erro ao excluir material.');
  }
});

const movementSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  materialId: z.coerce.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  type: z.enum(['entrada', 'saida', 'ajuste']),
  quantity: z.coerce.number().positive('Quantidade deve ser maior que zero'),
  unitCost: z.coerce.number().min(0).optional(),
  documentRef: z.string().trim().optional().default(''),
  destination: z.string().trim().optional().default(''),
  notes: z.string().optional().default(''),
  clientMutationId: z.string().optional(),
});

async function createStockMovementInternal(uid: string, rawBody: unknown) {
  const data = movementSchema.parse(rawBody);
  if (data.clientMutationId) {
    const existing = await db
      .select()
      .from(stockMovements)
      .where(and(eq(stockMovements.clientMutationId, data.clientMutationId), eq(stockMovements.userUid, uid)))
      .limit(1);
    if (existing.length > 0) return existing[0];
  }

  const [mat] = await db
    .select()
    .from(materials)
    .where(and(eq(materials.id, data.materialId), eq(materials.userUid, uid)))
    .limit(1);
  if (!mat) throw new AppError(404, 'Material não encontrado.');

  let nextStock = mat.currentStock;
  if (data.type === 'entrada') {
    nextStock = round2(mat.currentStock + data.quantity);
  } else if (data.type === 'saida') {
    if (data.quantity > mat.currentStock) {
      throw new AppError(
        400,
        `Saldo insuficiente para ${mat.name}. Disponível: ${mat.currentStock} ${mat.unit}.`
      );
    }
    nextStock = round2(mat.currentStock - data.quantity);
  } else {
    // ajuste sets absolute new stock
    nextStock = round2(data.quantity);
  }

  const nextCost = data.unitCost !== undefined && data.unitCost > 0 ? data.unitCost : mat.unitCost;

  await db
    .update(materials)
    .set({ currentStock: nextStock, unitCost: nextCost })
    .where(and(eq(materials.id, mat.id), eq(materials.userUid, uid)));

  const [created] = await db
    .insert(stockMovements)
    .values({
      userUid: uid,
      worksiteId: data.worksiteId,
      materialId: data.materialId,
      date: data.date,
      type: data.type,
      quantity: data.quantity,
      unitCost: nextCost,
      documentRef: data.documentRef,
      destination: data.destination,
      notes: data.notes,
      balanceAfter: nextStock,
      clientMutationId: data.clientMutationId ?? null,
    })
    .returning();

  await logAudit(
    uid,
    'STOCK_MOVE',
    'material',
    mat.id,
    `${data.type.toUpperCase()} ${data.quantity} ${mat.unit} de ${mat.name} (Saldo: ${nextStock})`
  );
  return created;
}

apiRouter.post('/stock-movements', async (req: AuthRequest, res) => {
  try {
    const created = await createStockMovementInternal(req.user!.uid, req.body);
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao movimentar estoque.');
  }
});

// Equipment
const equipmentSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  code: z.string().trim().optional().default(''),
  name: z.string().trim().min(2, 'Informe o nome do equipamento'),
  category: z.enum(['proprio', 'locado']).default('proprio'),
  supplier: z.string().trim().optional().default(''),
  dailyCost: z.coerce.number().min(0).default(0),
  hourmeter: z.coerce.number().min(0).default(0),
  status: z.enum(['operacional', 'manutencao', 'parado', 'devolvido']).default('operacional'),
  lastMaintenanceDate: z.string().optional().default(''),
  nextMaintenanceDate: z.string().optional().default(''),
  notes: z.string().optional().default(''),
});

apiRouter.post('/equipment', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = equipmentSchema.parse(req.body);
    await assertOwnedWorksite(uid, data.worksiteId);
    const [created] = await db.insert(equipment).values({ ...data, userUid: uid }).returning();
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao cadastrar equipamento.');
  }
});

apiRouter.patch('/equipment/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const data = parsePartialPatch(equipmentSchema, req.body);
    if (Object.keys(data).length === 0) {
      const [existing] = await db
        .select()
        .from(equipment)
        .where(and(eq(equipment.id, id), eq(equipment.userUid, uid)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Equipamento não encontrado.' });
      return res.json(existing);
    }
    if (data.worksiteId !== undefined) await assertOwnedWorksite(uid, data.worksiteId);
    const [updated] = await db
      .update(equipment)
      .set(data)
      .where(and(eq(equipment.id, id), eq(equipment.userUid, uid)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Equipamento não encontrado.' });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar equipamento.');
  }
});

apiRouter.delete('/equipment/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const [deleted] = await db
      .delete(equipment)
      .where(and(eq(equipment.id, id), eq(equipment.userUid, uid)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Equipamento não encontrado.' });
    res.json({ deleted: true, id });
  } catch (error) {
    handleError(res, error, 'Erro ao excluir equipamento.');
  }
});

const equipLogSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  equipmentId: z.coerce.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  operatorName: z.string().trim().optional().default(''),
  hoursUsed: z.coerce.number().min(0),
  fuelLiters: z.coerce.number().min(0).default(0),
  maintenanceNote: z.string().optional().default(''),
  clientMutationId: z.string().optional(),
});

async function createEquipmentLogInternal(uid: string, rawBody: unknown) {
  const data = equipLogSchema.parse(rawBody);
  if (data.clientMutationId) {
    const existing = await db
      .select()
      .from(equipmentLogs)
      .where(and(eq(equipmentLogs.clientMutationId, data.clientMutationId), eq(equipmentLogs.userUid, uid)))
      .limit(1);
    if (existing.length > 0) return existing[0];
  }
  const [eqItem] = await db
    .select()
    .from(equipment)
    .where(and(eq(equipment.id, data.equipmentId), eq(equipment.userUid, uid)))
    .limit(1);
  if (!eqItem) throw new AppError(404, 'Equipamento não encontrado.');

  const [created] = await db
    .insert(equipmentLogs)
    .values({ ...data, clientMutationId: data.clientMutationId ?? null, userUid: uid })
    .returning();

  await db
    .update(equipment)
    .set({ hourmeter: round2(eqItem.hourmeter + data.hoursUsed) })
    .where(and(eq(equipment.id, eqItem.id), eq(equipment.userUid, uid)));

  return created;
}

apiRouter.post('/equipment-logs', async (req: AuthRequest, res) => {
  try {
    const created = await createEquipmentLogInternal(req.user!.uid, req.body);
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao registrar uso de equipamento.');
  }
});

// Technical Calculation History
const calcSchema = z.object({
  worksiteId: z.coerce.number().int().positive().nullable().optional(),
  calcType: z.enum(['concreto', 'alvenaria', 'argamassa', 'aco', 'pintura', 'escavacao']),
  title: z.string().trim().min(2).max(200),
  inputsJson: z.string().max(50_000),
  resultsJson: z.string().max(50_000),
});

apiRouter.post('/calculations', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = calcSchema.parse(req.body);
    await assertOwnedWorksite(uid, data.worksiteId);
    const [created] = await db
      .insert(calculationHistory)
      .values({ ...data, worksiteId: data.worksiteId ?? null, userUid: uid })
      .returning();
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao salvar memória de cálculo.');
  }
});

apiRouter.delete('/calculations/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    await db
      .delete(calculationHistory)
      .where(and(eq(calculationHistory.id, id), eq(calculationHistory.userUid, uid)));
    res.json({ deleted: true, id });
  } catch (error) {
    handleError(res, error, 'Erro ao excluir memória de cálculo.');
  }
});

// ============================================================
// ETAPA 5: INTELIGÊNCIA ARTIFICIAL (GEMINI) E BACKUP
// ============================================================

apiRouter.post('/ai/diary-draft', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    enforceAiRateLimit(uid);
    const { worksiteId, date, weatherMorning, weatherAfternoon, workCondition } = z
      .object({
        worksiteId: z.coerce.number().int().positive(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        weatherMorning: z.string().default('ensolarado'),
        weatherAfternoon: z.string().default('ensolarado'),
        workCondition: z.string().default('praticavel'),
      })
      .parse(req.body);

    const [site] = await db
      .select()
      .from(worksites)
      .where(and(eq(worksites.id, worksiteId), eq(worksites.userUid, uid)))
      .limit(1);
    if (!site) return res.status(404).json({ error: 'Obra não encontrada.' });

    const [attRows, allWorkers, allTeams, allActs, prodRows, occRows, moveRows, allMats] =
      await Promise.all([
        db
          .select()
          .from(attendanceRecords)
          .where(and(eq(attendanceRecords.userUid, uid), eq(attendanceRecords.worksiteId, worksiteId), eq(attendanceRecords.date, date))),
        db.select().from(workers).where(eq(workers.userUid, uid)),
        db.select().from(teams).where(eq(teams.userUid, uid)),
        db.select().from(activities).where(eq(activities.userUid, uid)),
        db
          .select()
          .from(productionLogs)
          .where(and(eq(productionLogs.userUid, uid), eq(productionLogs.worksiteId, worksiteId), eq(productionLogs.date, date))),
        db
          .select()
          .from(occurrences)
          .where(and(eq(occurrences.userUid, uid), eq(occurrences.worksiteId, worksiteId), eq(occurrences.date, date))),
        db
          .select()
          .from(stockMovements)
          .where(and(eq(stockMovements.userUid, uid), eq(stockMovements.worksiteId, worksiteId), eq(stockMovements.date, date))),
        db.select().from(materials).where(eq(materials.userUid, uid)),
      ]);

    const workerMap = new Map(allWorkers.map((w) => [w.id, w]));
    const teamMap = new Map(allTeams.map((t) => [t.id, t]));
    const actMap = new Map(allActs.map((a) => [a.id, a]));
    const matMap = new Map(allMats.map((m) => [m.id, m]));

    const roleCounts: Record<string, number> = {};
    for (const a of attRows) {
      if (a.status === 'presente' || a.status === 'meio_periodo') {
        const role = workerMap.get(a.workerId)?.role || 'Operacional';
        roleCounts[role] = (roleCounts[role] || 0) + 1;
      }
    }

    const draft = await generateDiaryDraft({
      worksiteName: `${site.code} - ${site.name}`,
      date,
      weatherMorning,
      weatherAfternoon,
      workCondition,
      attendanceSummary: {
        present: attRows.filter((a) => a.status === 'presente').length,
        absent: attRows.filter((a) => a.status === 'falta').length,
        halfDay: attRows.filter((a) => a.status === 'meio_periodo').length,
        totalHours: round2(attRows.reduce((s, r) => s + r.regularHours + r.overtimeHours, 0)),
        overtimeHours: round2(attRows.reduce((s, r) => s + r.overtimeHours, 0)),
        rolesBreakdown:
          Object.entries(roleCounts)
            .map(([role, count]) => `${count} ${role}`)
            .join(', ') || 'Sem efetivo apontado',
      },
      productionItems: prodRows.map((p) => {
        const act = actMap.get(p.activityId);
        return {
          activityName: act?.name || 'Serviço',
          quantity: p.quantity,
          unit: act?.unit || 'un',
          location: p.location || 'Geral',
          teamName: p.teamId ? teamMap.get(p.teamId)?.name || '' : '',
        };
      }),
      occurrencesList: occRows.map((o) => ({
        title: o.title,
        category: o.category,
        severity: o.severity,
        impactHours: o.impactHours,
        description: o.description,
      })),
      stockMovementsList: moveRows.map((m) => {
        const mat = matMap.get(m.materialId);
        return {
          materialName: mat?.name || 'Material',
          type: m.type,
          quantity: m.quantity,
          unit: mat?.unit || 'un',
        };
      }),
    });

    res.json(draft);
  } catch (error) {
    handleError(res, error, 'Erro ao gerar rascunho técnico com IA.');
  }
});

apiRouter.post('/ai/analyze', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    enforceAiRateLimit(uid);
    const { worksiteId, question } = z
      .object({
        worksiteId: z.coerce.number().int().positive().nullable().optional(),
        question: z.string().trim().max(600).optional(),
      })
      .parse(req.body);

    const [sites, wks, atts, acts, prods, occs, mats, equips, diaries] = await Promise.all([
      db.select().from(worksites).where(eq(worksites.userUid, uid)),
      db.select().from(workers).where(eq(workers.userUid, uid)),
      db.select().from(attendanceRecords).where(eq(attendanceRecords.userUid, uid)),
      db.select().from(activities).where(eq(activities.userUid, uid)),
      db.select().from(productionLogs).where(eq(productionLogs.userUid, uid)),
      db.select().from(occurrences).where(eq(occurrences.userUid, uid)),
      db.select().from(materials).where(eq(materials.userUid, uid)),
      db.select().from(equipment).where(eq(equipment.userUid, uid)),
      db.select().from(dailyDiaries).where(eq(dailyDiaries.userUid, uid)),
    ]);

    const filterBySite = <T extends { worksiteId?: number | null }>(arr: T[]) =>
      worksiteId ? arr.filter((i) => i.worksiteId === worksiteId) : arr;

    const targetSite = worksiteId ? sites.find((s) => s.id === worksiteId) : null;
    const scopeName = targetSite
      ? `${targetSite.code} - ${targetSite.name}`
      : `Todas as Obras (${sites.length} cadastradas)`;

    const fAtts = filterBySite(atts);
    const fActs = filterBySite(acts);
    const fProds = filterBySite(prods);
    const fOccs = filterBySite(occs);
    const fMats = filterBySite(mats);
    const fEquips = filterBySite(equips);
    const fDiaries = filterBySite(diaries);

    const lowStock = fMats
      .filter((m) => m.currentStock <= m.minStock)
      .map((m) => ({ name: m.name, current: m.currentStock, min: m.minStock, unit: m.unit }));

    const metrics = {
      worksitesCount: worksiteId ? 1 : sites.length,
      activeWorkers: filterBySite(wks).filter((w) => w.status === 'ativo').length,
      attendanceTotalLogs: fAtts.length,
      totalRegularHours: round2(fAtts.reduce((s, r) => s + r.regularHours, 0)),
      totalOvertimeHours: round2(fAtts.reduce((s, r) => s + r.overtimeHours, 0)),
      absencesCount: fAtts.filter((r) => r.status === 'falta').length,
      activitiesSummary: fActs.slice(0, 20).map((a) => ({
        name: a.name,
        planned: a.plannedQty,
        executed: a.executedQty,
        unit: a.unit,
        pct: a.plannedQty > 0 ? round2((a.executedQty / a.plannedQty) * 100) : 0,
        status: a.status,
      })),
      recentProductionLogs: fProds.slice(0, 15).map((p) => ({
        date: p.date,
        qty: p.quantity,
        workersCount: p.workersCount,
        hoursSpent: p.hoursSpent,
      })),
      openOccurrences: fOccs
        .filter((o) => o.status !== 'resolvida')
        .map((o) => ({
          date: o.date,
          title: o.title,
          category: o.category,
          severity: o.severity,
          impactHours: o.impactHours,
        })),
      totalImpactHours: round2(fOccs.reduce((s, o) => s + o.impactHours, 0)),
      lowStockMaterials: lowStock,
      stockValueBRL: round2(fMats.reduce((s, m) => s + m.currentStock * m.unitCost, 0)),
      equipmentSummary: fEquips.map((e) => ({
        name: e.name,
        status: e.status,
        hourmeter: e.hourmeter,
        category: e.category,
      })),
      diariesFinalized: fDiaries.filter((d) => d.status === 'finalizado').length,
      diariesDraft: fDiaries.filter((d) => d.status === 'rascunho').length,
    };

    const result = await generateWorksiteAnalysis({
      question: question || undefined,
      scopeName,
      metrics,
    });

    res.json(result);
  } catch (error) {
    handleError(res, error, 'Erro ao executar análise de IA.');
  }
});

// ============================================================
// ALMOXARIFADO: FERRAMENTAS, EPIs, UNIDADES NUMERADAS E CHECKLIST DAS TORRES
// ============================================================

const warehouseItemSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  name: z.string().trim().min(2, 'Informe o nome da ferramenta ou EPI'),
  category: z
    .enum(['ferramenta_eletrica', 'ferramenta_manual', 'medicao', 'epi', 'acessorio'])
    .default('ferramenta_manual'),
  trackingMode: z.enum(['quantidade', 'numerado']).default('quantidade'),
  totalQty: z.coerce.number().int().min(0).default(1),
  inUseCount: z.coerce.number().int().min(0).default(0),
  minQty: z.coerce.number().int().min(0).default(0),
  unit: z.string().trim().min(1).default('un'),
  requiresReturn: z.boolean().default(true),
  notes: z.string().optional().default(''),
  unitPrefix: z.string().trim().optional().default(''),
  defaultTowers: z.array(z.string().trim()).optional().default([]),
});

async function recalcNumberedItemQty(uid: string, itemId: number) {
  const units = await db
    .select()
    .from(warehouseItemUnits)
    .where(and(eq(warehouseItemUnits.itemId, itemId), eq(warehouseItemUnits.userUid, uid)));
  const activeTotal = units.filter((u) => u.status !== 'baixada').length;
  const available = units.filter((u) => u.status === 'disponivel').length;
  await db
    .update(warehouseItems)
    .set({ totalQty: activeTotal, availableQty: available })
    .where(and(eq(warehouseItems.id, itemId), eq(warehouseItems.userUid, uid)));
}

function buildDefaultPrefix(name: string): string {
  const cleaned = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim();
  const upper = cleaned.toUpperCase();
  if (upper.includes('MAKITA') || upper.includes('MAQUITA') || upper.includes('SERRA MARMORE')) {
    return 'MAQ';
  }
  const letters = upper.replace(/\s+/g, '').slice(0, 3);
  return letters.length >= 2 ? letters : 'FER';
}

function isTowerTrackedName(name: string): boolean {
  return /maquita|makita|serra\s*m[aá]rmore|n[ií]vel\s*(a\s*)?laser/i.test(name || '');
}

async function createWarehouseItemWithUnits(
  uid: string,
  parsed: z.infer<typeof warehouseItemSchema>
) {
  const safeInUse = Math.min(parsed.totalQty, Math.max(0, parsed.inUseCount || 0));
  const initialAvailable = Math.max(0, parsed.totalQty - safeInUse);

  const [created] = await db
    .insert(warehouseItems)
    .values({
      userUid: uid,
      worksiteId: parsed.worksiteId,
      name: parsed.name,
      category: parsed.category,
      trackingMode: parsed.trackingMode,
      totalQty: parsed.totalQty,
      availableQty: initialAvailable,
      minQty: parsed.minQty,
      unit: parsed.unit,
      requiresReturn: parsed.requiresReturn,
      notes: parsed.notes,
    })
    .returning();

  const generatedUnits = [];
  if (parsed.trackingMode === 'numerado' && parsed.totalQty > 0) {
    const prefix = (parsed.unitPrefix || buildDefaultPrefix(parsed.name)).toUpperCase();
    const usesTower = isTowerTrackedName(parsed.name);
    const towers =
      parsed.defaultTowers.length > 0
        ? parsed.defaultTowers
        : ['Torre 1', 'Torre 2', 'Torre 3', 'Torre 4'];

    const unitRows = Array.from({ length: parsed.totalQty }, (_, idx) => {
      const num = String(idx + 1).padStart(2, '0');
      const isCurrentlyInWorksite = idx >= initialAvailable;
      const assignedTower = usesTower ? towers[idx % towers.length] || '' : '';
      return {
        userUid: uid,
        worksiteId: parsed.worksiteId,
        itemId: created.id,
        unitCode: `${prefix}-${num}`,
        serialOrBrand: '',
        defaultTower: assignedTower,
        condition: 'ok',
        status: isCurrentlyInWorksite ? 'em_uso' : 'disponivel',
        lastTower: isCurrentlyInWorksite && usesTower ? 'Na obra' : '',
        lastDamageNote: '',
      };
    });

    const inserted = await db.insert(warehouseItemUnits).values(unitRows).returning();
    generatedUnits.push(...inserted);
  }

  return { item: created, units: generatedUnits };
}

apiRouter.post('/warehouse/items', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = warehouseItemSchema.parse(req.body);
    await assertOwnedWorksite(uid, data.worksiteId);
    const result = await createWarehouseItemWithUnits(uid, data);
    await logAudit(
      uid,
      'CREATE',
      'warehouse_item',
      result.item.id,
      `Item de almoxarifado cadastrado: ${result.item.name} (${result.item.totalQty} ${result.item.unit})`
    );
    res.status(201).json(result);
  } catch (error) {
    handleError(res, error, 'Erro ao cadastrar item no almoxarifado.');
  }
});

const bulkWarehouseItemsSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  defaultTowers: z.array(z.string().trim()).optional().default(['Torre 1', 'Torre 2', 'Torre 3', 'Torre 4']),
  items: z
    .array(
      z.object({
        name: z.string().trim().min(2),
        category: z
          .enum(['ferramenta_eletrica', 'ferramenta_manual', 'medicao', 'epi', 'acessorio'])
          .default('ferramenta_manual'),
        trackingMode: z.enum(['quantidade', 'numerado']).default('quantidade'),
        totalQty: z.coerce.number().int().min(0).default(1),
        inUseCount: z.coerce.number().int().min(0).default(0),
        minQty: z.coerce.number().int().min(0).default(0),
        unit: z.string().trim().min(1).default('un'),
        requiresReturn: z.boolean().default(true),
        unitPrefix: z.string().trim().optional().default(''),
        notes: z.string().optional().default(''),
      })
    )
    .min(1, 'Selecione ou informe ao menos um item')
    .max(200, 'Limite de 200 itens por lote'),
});

apiRouter.post('/warehouse/items/bulk', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = bulkWarehouseItemsSchema.parse(req.body);
    await assertOwnedWorksite(uid, data.worksiteId);
    const existingRows = await db
      .select({ name: warehouseItems.name })
      .from(warehouseItems)
      .where(and(eq(warehouseItems.worksiteId, data.worksiteId), eq(warehouseItems.userUid, uid)));
    const existingNames = new Set(existingRows.map((r) => r.name.trim().toLowerCase()));

    const createdItems = [];
    let unitsCreated = 0;
    let skippedCount = 0;

    for (const itemInput of data.items) {
      if (existingNames.has(itemInput.name.trim().toLowerCase())) {
        skippedCount++;
        continue;
      }
      const result = await createWarehouseItemWithUnits(uid, {
        ...itemInput,
        worksiteId: data.worksiteId,
        defaultTowers: data.defaultTowers,
      });
      createdItems.push(result.item);
      existingNames.add(itemInput.name.trim().toLowerCase());
      unitsCreated += result.units.length;
    }

    await logAudit(
      uid,
      'BULK_CREATE',
      'warehouse_item',
      null,
      `Cadastro em lote no almoxarifado: ${createdItems.length} itens (${unitsCreated} unidades numeradas)`
    );
    res.status(201).json({
      createdCount: createdItems.length,
      skippedCount,
      unitsCreated,
      items: createdItems,
    });
  } catch (error) {
    handleError(res, error, 'Erro ao cadastrar itens em lote no almoxarifado.');
  }
});

const patchWarehouseItemSchema = z.object({
  name: z.string().trim().min(2).optional(),
  category: z
    .enum(['ferramenta_eletrica', 'ferramenta_manual', 'medicao', 'epi', 'acessorio'])
    .optional(),
  trackingMode: z.enum(['quantidade', 'numerado']).optional(),
  totalQty: z.coerce.number().int().min(0).optional(),
  minQty: z.coerce.number().int().min(0).optional(),
  unit: z.string().trim().min(1).optional(),
  requiresReturn: z.boolean().optional(),
  notes: z.string().optional(),
});

apiRouter.patch('/warehouse/items/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const [existing] = await db
      .select()
      .from(warehouseItems)
      .where(and(eq(warehouseItems.id, id), eq(warehouseItems.userUid, uid)));
    if (!existing) return res.status(404).json({ error: 'Item do almoxarifado não encontrado.' });

    const data = patchWarehouseItemSchema.parse(req.body);
    let nextAvailable = existing.availableQty;
    if (existing.trackingMode === 'quantidade' && data.totalQty !== undefined) {
      const inUse = Math.max(0, existing.totalQty - existing.availableQty);
      nextAvailable = Math.max(0, data.totalQty - inUse);
    }

    const [updated] = await db
      .update(warehouseItems)
      .set({
        name: data.name ?? existing.name,
        category: data.category ?? existing.category,
        totalQty: data.totalQty ?? existing.totalQty,
        availableQty: nextAvailable,
        minQty: data.minQty ?? existing.minQty,
        unit: data.unit ?? existing.unit,
        requiresReturn: data.requiresReturn ?? existing.requiresReturn,
        notes: data.notes ?? existing.notes,
      })
      .where(and(eq(warehouseItems.id, id), eq(warehouseItems.userUid, uid)))
      .returning();

    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar item do almoxarifado.');
  }
});

// Atomic one-time reconciliation for the complete 41-item 10/12/26 recount + healing any
// EPI categories corrupted by the previous partial-PATCH default bug.
const FULL_RECOUNT_ACTION = 'FULL_RECOUNT_2026_12_11_V5';

const reconcileRecountSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  force: z.boolean().optional().default(false),
});

async function runFullRecountReconciliation(
  uid: string,
  worksiteId: number,
  force = false
): Promise<{ skipped: boolean; updatedCount: number; createdCount: number; healedCount: number }> {
  if (!force) {
    const existingAudit = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.userUid, uid),
          eq(auditLogs.action, FULL_RECOUNT_ACTION),
          eq(auditLogs.entityId, worksiteId)
        )
      )
      .limit(1);
    if (existingAudit.length > 0) {
      return { skipped: true, updatedCount: 0, createdCount: 0, healedCount: 0 };
    }
  }

  const siteItems = await db
    .select()
    .from(warehouseItems)
    .where(and(eq(warehouseItems.worksiteId, worksiteId), eq(warehouseItems.userUid, uid)));

  if (!force && siteItems.length === 0) {
    return { skipped: true, updatedCount: 0, createdCount: 0, healedCount: 0 };
  }

    const norm = (s: string) =>
      (s || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();

    type RecountSpec = {
      name: string;
      qty: number;
      category: 'ferramenta_eletrica' | 'ferramenta_manual' | 'medicao' | 'epi' | 'acessorio';
      unit: string;
      minQty: number;
      requiresReturn: boolean;
      notes: string;
      renameOnMatch?: boolean;
      isTotalCount?: boolean;
      match: (n: string) => boolean;
    };

    const RECOUNT_SPECS: RecountSpec[] = [
      // Brocas e Ponteira (4)
      {
        name: 'Broca p/ Furar Madeira 38mm Longa',
        qty: 21,
        category: 'acessorio',
        unit: 'un',
        minQty: 5,
        requiresReturn: true,
        notes: '',
        match: (n) => /broca.*madeira/i.test(n) && !/pequen/i.test(n),
      },
      {
        name: 'Broca de Madeira Pequena',
        qty: 8,
        category: 'acessorio',
        unit: 'un',
        minQty: 2,
        requiresReturn: true,
        notes: '',
        match: (n) => /broca.*madeira.*pequen/i.test(n),
      },
      {
        name: 'Ponteira de Martelete',
        qty: 11,
        category: 'acessorio',
        unit: 'un',
        minQty: 3,
        requiresReturn: true,
        notes: '',
        match: (n) => /ponteira.*martelete/i.test(n),
      },
      {
        name: 'Broca de Concreto',
        qty: 16,
        category: 'acessorio',
        unit: 'un',
        minQty: 4,
        requiresReturn: true,
        notes: '',
        match: (n) => /broca.*concreto/i.test(n),
      },
      // Luvas, Capas, Calça, Forro e Avental (8)
      {
        name: 'Luva de Couro',
        qty: 418,
        category: 'epi',
        unit: 'par',
        minQty: 250,
        requiresReturn: false,
        notes: 'Luva de raspa / couro (armador) · mínimo 250 pares/semana',
        match: (n) => /\bluvas?\b.*(raspa|couro)/i.test(n),
      },
      {
        name: 'Luva Carpinteiro',
        qty: 833,
        category: 'epi',
        unit: 'par',
        minQty: 250,
        requiresReturn: false,
        notes: 'Luva Infinity (carpinteiro) · mínimo 250 pares/semana',
        match: (n) => /\bluvas?\b.*(carpint|infinity)/i.test(n),
      },
      {
        name: 'Capa de Chuva Preta',
        qty: 4,
        category: 'epi',
        unit: 'un',
        minQty: 10,
        requiresReturn: false,
        notes: '',
        match: (n) => /capa\s*(de\s*)?chuva.*preta/i.test(n),
      },
      {
        name: 'Capa de Chuva',
        qty: 430,
        category: 'epi',
        unit: 'un',
        minQty: 20,
        requiresReturn: false,
        notes: '',
        match: (n) => /capa\s*(de\s*)?chuva/i.test(n) && !/preta/i.test(n),
      },
      {
        name: 'Calça de PVC',
        qty: 22,
        category: 'epi',
        unit: 'un',
        minQty: 10,
        requiresReturn: false,
        notes: '',
        match: (n) => /calca.*pvc/i.test(n),
      },
      {
        name: 'Luva de Concreto',
        qty: 31,
        category: 'epi',
        unit: 'par',
        minQty: 250,
        requiresReturn: false,
        notes: 'Mínimo 250 pares/semana',
        match: (n) => /\bluvas?\b.*concreto/i.test(n),
      },
      {
        name: 'Forro de Raspa',
        qty: 10,
        category: 'epi',
        unit: 'un',
        minQty: 5,
        requiresReturn: false,
        notes: '',
        match: (n) => /forro.*raspa/i.test(n),
      },
      {
        name: 'Avental de PVC',
        qty: 1,
        category: 'epi',
        unit: 'un',
        minQty: 2,
        requiresReturn: false,
        notes: '',
        match: (n) => /avental.*pvc/i.test(n),
      },
      // Botas de Couro 38 a 44 (7)
      {
        name: 'Bota de Couro nº 38',
        qty: 5,
        category: 'epi',
        unit: 'par',
        minQty: 2,
        requiresReturn: false,
        notes: '',
        match: (n) => /bota.*couro.*\b38\b/i.test(n),
      },
      {
        name: 'Bota de Couro nº 39',
        qty: 20,
        category: 'epi',
        unit: 'par',
        minQty: 2,
        requiresReturn: false,
        notes: '',
        match: (n) => /bota.*couro.*\b39\b/i.test(n),
      },
      {
        name: 'Bota de Couro nº 40',
        qty: 30,
        category: 'epi',
        unit: 'par',
        minQty: 3,
        requiresReturn: false,
        notes: '',
        match: (n) => /bota.*couro.*\b40\b/i.test(n),
      },
      {
        name: 'Bota de Couro nº 41',
        qty: 30,
        category: 'epi',
        unit: 'par',
        minQty: 3,
        requiresReturn: false,
        notes: '',
        match: (n) => /bota.*couro.*\b41\b/i.test(n),
      },
      {
        name: 'Bota de Couro nº 42',
        qty: 35,
        category: 'epi',
        unit: 'par',
        minQty: 3,
        requiresReturn: false,
        notes: '',
        match: (n) => /bota.*couro.*\b42\b/i.test(n),
      },
      {
        name: 'Bota de Couro nº 43',
        qty: 30,
        category: 'epi',
        unit: 'par',
        minQty: 3,
        requiresReturn: false,
        notes: '',
        match: (n) => /bota.*couro.*\b43\b/i.test(n),
      },
      {
        name: 'Bota de Couro nº 44',
        qty: 10,
        category: 'epi',
        unit: 'par',
        minQty: 3,
        requiresReturn: false,
        notes: '',
        match: (n) => /bota.*couro.*\b44\b/i.test(n),
      },
      // Botas de Borracha 40 a 44 (5)
      {
        name: 'Bota de Borracha nº 40',
        qty: 30,
        category: 'epi',
        unit: 'par',
        minQty: 3,
        requiresReturn: false,
        notes: '',
        renameOnMatch: true,
        match: (n) => /bota.*(borracha|plastico|pvc).*\b40\b/i.test(n),
      },
      {
        name: 'Bota de Borracha nº 41',
        qty: 17,
        category: 'epi',
        unit: 'par',
        minQty: 3,
        requiresReturn: false,
        notes: '',
        renameOnMatch: true,
        match: (n) => /bota.*(borracha|plastico|pvc).*\b41\b/i.test(n),
      },
      {
        name: 'Bota de Borracha nº 42',
        qty: 10,
        category: 'epi',
        unit: 'par',
        minQty: 3,
        requiresReturn: false,
        notes: '',
        renameOnMatch: true,
        match: (n) => /bota.*(borracha|plastico|pvc).*\b42\b/i.test(n),
      },
      {
        name: 'Bota de Borracha nº 43',
        qty: 10,
        category: 'epi',
        unit: 'par',
        minQty: 3,
        requiresReturn: false,
        notes: '',
        renameOnMatch: true,
        match: (n) => /bota.*(borracha|plastico|pvc).*\b43\b/i.test(n),
      },
      {
        name: 'Bota de Borracha nº 44',
        qty: 6,
        category: 'epi',
        unit: 'par',
        minQty: 2,
        requiresReturn: false,
        notes: '',
        renameOnMatch: true,
        match: (n) => /bota.*(borracha|plastico|pvc).*\b44\b/i.test(n),
      },
      // Óculos (2)
      {
        name: 'Óculos Escuro',
        qty: 130,
        category: 'epi',
        unit: 'un',
        minQty: 30,
        requiresReturn: false,
        notes: 'Óculos Leopardo Cinza AR Pizikal',
        match: (n) => /oculos.*(escuro|fume|cinza)/i.test(n),
      },
      {
        name: 'Óculos Claro',
        qty: 130,
        category: 'epi',
        unit: 'un',
        minQty: 30,
        requiresReturn: false,
        notes: 'Óculos transparente (incolor)',
        match: (n) => /oculos.*(claro|transparente|incolor)/i.test(n),
      },
      // Chaves, Jogos de Chaves, Chaves de Fenda, Motores e Carrinhos (15)
      {
        name: 'Chave de Boca 11',
        qty: 1,
        category: 'ferramenta_manual',
        unit: 'un',
        minQty: 0,
        requiresReturn: true,
        notes: '',
        match: (n) => /chave.*\b11\b/i.test(n) && !/jogo|kit/i.test(n),
      },
      {
        name: 'Chave de Boca 12',
        qty: 1,
        category: 'ferramenta_manual',
        unit: 'un',
        minQty: 0,
        requiresReturn: true,
        notes: '',
        match: (n) => /chave.*\b12\b/i.test(n) && !/jogo|kit/i.test(n),
      },
      {
        name: 'Chave de Boca 15',
        qty: 1,
        category: 'ferramenta_manual',
        unit: 'un',
        minQty: 0,
        requiresReturn: true,
        notes: '',
        match: (n) => /chave.*\b15\b/i.test(n) && !/jogo|kit/i.test(n),
      },
      {
        name: 'Chave de Boca 17',
        qty: 2,
        category: 'ferramenta_manual',
        unit: 'un',
        minQty: 0,
        requiresReturn: true,
        notes: '',
        match: (n) => /chave.*\b17\b/i.test(n) && !/jogo|kit/i.test(n),
      },
      {
        name: 'Chave de Boca 18',
        qty: 1,
        category: 'ferramenta_manual',
        unit: 'un',
        minQty: 0,
        requiresReturn: true,
        notes: '',
        match: (n) => /chave.*\b18\b/i.test(n) && !/jogo|kit/i.test(n),
      },
      {
        name: 'Chave de Boca 19',
        qty: 6,
        category: 'ferramenta_manual',
        unit: 'un',
        minQty: 1,
        requiresReturn: true,
        notes: '',
        match: (n) => /chave.*\b19\b/i.test(n) && !/jogo|kit/i.test(n),
      },
      {
        name: 'Chave de Boca 22',
        qty: 2,
        category: 'ferramenta_manual',
        unit: 'un',
        minQty: 0,
        requiresReturn: true,
        notes: '',
        match: (n) => /chave.*\b22\b/i.test(n) && !/jogo|kit/i.test(n),
      },
      {
        name: 'Chave de Boca 29',
        qty: 1,
        category: 'ferramenta_manual',
        unit: 'un',
        minQty: 0,
        requiresReturn: true,
        notes: '',
        match: (n) => /chave.*\b29\b/i.test(n) && !/jogo|kit/i.test(n),
      },
      {
        name: 'Jogo Completo de Chaves (6 a 14)',
        qty: 1,
        category: 'ferramenta_manual',
        unit: 'kit',
        minQty: 0,
        requiresReturn: true,
        notes: 'Jogo completo de chaves da 6 até a 14',
        renameOnMatch: true,
        match: (n) =>
          /kit.*chave.*boca/i.test(n) || (/jogo.*chave/i.test(n) && /\b14\b/.test(n)),
      },
      {
        name: 'Jogo Completo de Chaves (6 a 9)',
        qty: 1,
        category: 'ferramenta_manual',
        unit: 'kit',
        minQty: 0,
        requiresReturn: true,
        notes: 'Jogo completo de chaves da 6 até a 9',
        match: (n) => /jogo.*chave/i.test(n) && /\b9\b/.test(n) && !/\b14\b/.test(n),
      },
      {
        name: 'Chave de Fenda Pequena',
        qty: 2,
        category: 'ferramenta_manual',
        unit: 'un',
        minQty: 1,
        requiresReturn: true,
        notes: '',
        match: (n) => /chave.*fenda.*pequen/i.test(n),
      },
      {
        name: 'Chave de Fenda Grande',
        qty: 2,
        category: 'ferramenta_manual',
        unit: 'un',
        minQty: 1,
        requiresReturn: true,
        notes: '',
        match: (n) => /chave.*fenda.*grand/i.test(n),
      },
      {
        name: 'Motor',
        qty: 6,
        category: 'ferramenta_eletrica',
        unit: 'un',
        minQty: 1,
        requiresReturn: true,
        isTotalCount: true,
        notes: '2 quebrados (4 em funcionamento)',
        match: (n) => /\bmotor\b/i.test(n),
      },
      {
        name: 'Carrinho de Mão Grande',
        qty: 3,
        category: 'ferramenta_manual',
        unit: 'un',
        minQty: 1,
        requiresReturn: true,
        isTotalCount: true,
        notes: '2 quebrados — precisam de pneus novos (1 funcionando)',
        match: (n) => /carrinho.*grand/i.test(n),
      },
      {
        name: 'Carrinho de Mão Pequeno',
        qty: 3,
        category: 'ferramenta_manual',
        unit: 'un',
        minQty: 1,
        requiresReturn: true,
        isTotalCount: true,
        notes: '',
        match: (n) => /carrinho.*pequen/i.test(n),
      },
    ];

    const openCheckouts = await db
      .select({
        itemId: toolCheckouts.itemId,
        quantity: toolCheckouts.quantity,
        returnedQty: toolCheckouts.returnedQty,
      })
      .from(toolCheckouts)
      .where(
        and(
          eq(toolCheckouts.worksiteId, worksiteId),
          eq(toolCheckouts.userUid, uid),
          eq(toolCheckouts.status, 'retirado')
        )
      );
    const openOutByItemId = new Map<number, number>();
    for (const row of openCheckouts) {
      const pending = Math.max(0, (row.quantity ?? 1) - (row.returnedQty ?? 0));
      if (pending > 0) {
        openOutByItemId.set(row.itemId, (openOutByItemId.get(row.itemId) ?? 0) + pending);
      }
    }

    let updatedCount = 0;
    let createdCount = 0;
    let healedCount = 0;
    const touchedIds = new Set<number>();

    for (const spec of RECOUNT_SPECS) {
      const matches = siteItems.filter((it) => spec.match(norm(it.name)));
      if (matches.length > 0) {
        const canonicalNorm = norm(spec.name);
        const primary =
          matches.find((m) => norm(m.name) === canonicalNorm) ??
          [...matches].sort((a, b) => a.id - b.id)[0];
        touchedIds.add(primary.id);
        const openOut = spec.requiresReturn ? (openOutByItemId.get(primary.id) ?? 0) : 0;
        const nextTotal = spec.isTotalCount
          ? spec.qty
          : spec.requiresReturn
            ? spec.qty + openOut
            : spec.qty;
        const nextAvail = spec.isTotalCount ? Math.max(0, spec.qty - openOut) : spec.qty;
        const nextName = spec.renameOnMatch ? spec.name : primary.name;

        await db
          .update(warehouseItems)
          .set({
            name: nextName,
            category: spec.category,
            totalQty: nextTotal,
            availableQty: nextAvail,
            minQty: spec.minQty,
            unit: spec.unit,
            requiresReturn: spec.requiresReturn,
            notes: spec.notes,
          })
          .where(and(eq(warehouseItems.id, primary.id), eq(warehouseItems.userUid, uid)));
        updatedCount++;
      } else {
        await db.insert(warehouseItems).values({
          userUid: uid,
          worksiteId,
          name: spec.name,
          category: spec.category,
          trackingMode: 'quantidade',
          totalQty: spec.qty,
          availableQty: spec.qty,
          minQty: spec.minQty,
          unit: spec.unit,
          requiresReturn: spec.requiresReturn,
          notes: spec.notes,
        });
        createdCount++;
      }
    }

    // Heal any remaining EPI items (e.g., Bota de Borracha nº 39, Luva PVC, Luva Látex, Protetor Auricular)
    // whose category or notes may have been affected by the previous partial-PATCH default bug
    const epiPattern =
      /\b(luvas?|protetor\s*auricular|auricular|abafador|capacetes?|oculos|botas?|botinas?|mascaras?|respirador|cintos?\s*(de\s*)?(altura|seguranca)|talabarte|coletes?|capa\s*de\s*chuva|calca\s*(de\s*)?pvc|jugular|viseira|uniformes?|perneira|avental|forro\s*(de\s*)?raspa)\b/i;

    for (const item of siteItems) {
      if (touchedIds.has(item.id)) continue;
      const nName = norm(item.name);
      const nNotes = norm(item.notes || '');
      const updates: Partial<typeof warehouseItems.$inferInsert> = {};

      if (epiPattern.test(nName) && item.category !== 'epi') {
        updates.category = 'epi';
        if (!/\b(cinto|abafador|concha)\b/i.test(nName)) {
          updates.requiresReturn = false;
        }
      }
      if (/\bluvas?\b/i.test(nName) && item.minQty < 250) {
        updates.minQty = 250;
      }
      if (/\bbotas?\b/i.test(nName) && /plastico/i.test(nNotes)) {
        updates.notes = '';
      }

      if (Object.keys(updates).length > 0) {
        await db
          .update(warehouseItems)
          .set(updates)
          .where(and(eq(warehouseItems.id, item.id), eq(warehouseItems.userUid, uid)));
        healedCount++;
      }
    }

    await logAudit(
      uid,
      FULL_RECOUNT_ACTION,
      'worksite',
      worksiteId,
      `Recontagem completa 10/12/26 aplicada: ${updatedCount} atualizado(s), ${createdCount} novo(s), ${healedCount} corrigido(s).`
    );

    return { skipped: false, updatedCount, createdCount, healedCount };
}

const EXTENSAO_FIX_ACTION = 'EXTENSAO_FIX_6_V1';

async function ensureExtensaoCountSix(uid: string, worksiteId: number): Promise<void> {
  const done = await db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.userUid, uid),
        eq(auditLogs.action, EXTENSAO_FIX_ACTION),
        eq(auditLogs.entityId, worksiteId)
      )
    )
    .limit(1);
  if (done.length > 0) return;

  const siteItems = await db
    .select()
    .from(warehouseItems)
    .where(and(eq(warehouseItems.worksiteId, worksiteId), eq(warehouseItems.userUid, uid)));

  if (siteItems.length === 0) return;

  const norm = (s: string) =>
    (s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

  const extItems = siteItems.filter((i) => /\bextens/i.test(norm(i.name)));
  if (extItems.length === 0) return;

  for (const item of extItems) {
    if (item.trackingMode === 'numerado') {
      const units = await db
        .select()
        .from(warehouseItemUnits)
        .where(and(eq(warehouseItemUnits.itemId, item.id), eq(warehouseItemUnits.userUid, uid)));

      const openCheckouts = await db
        .select({ unitId: toolCheckouts.unitId })
        .from(toolCheckouts)
        .where(
          and(
            eq(toolCheckouts.itemId, item.id),
            eq(toolCheckouts.userUid, uid),
            eq(toolCheckouts.status, 'retirado')
          )
        );
      const checkedOutUnitIds = new Set(
        openCheckouts.map((c) => c.unitId).filter((v): v is number => v !== null)
      );

      // Reset any phantom "em_uso" unit that has no real open checkout back to "disponivel"
      for (const u of units) {
        if (u.status === 'em_uso' && !checkedOutUnitIds.has(u.id)) {
          await db
            .update(warehouseItemUnits)
            .set({ status: 'disponivel', lastTower: '' })
            .where(and(eq(warehouseItemUnits.id, u.id), eq(warehouseItemUnits.userUid, uid)));
          u.status = 'disponivel';
        }
      }

      const activeUnits = units.filter((u) => u.status !== 'baixada');
      const extractNum = (code: string) => {
        const m = code.match(/(\d+)$/);
        return m ? parseInt(m[1], 10) : 0;
      };

      if (activeUnits.length > 6) {
        // Delete excess units beyond 6 (prefer non-checked-out units with highest code first)
        const removable = activeUnits
          .filter((u) => !checkedOutUnitIds.has(u.id))
          .sort((a, b) => extractNum(b.unitCode) - extractNum(a.unitCode));
        const toDeleteCount = activeUnits.length - 6;
        for (const u of removable.slice(0, toDeleteCount)) {
          await db
            .delete(warehouseItemUnits)
            .where(and(eq(warehouseItemUnits.id, u.id), eq(warehouseItemUnits.userUid, uid)));
        }
      } else if (activeUnits.length < 6) {
        let maxNum = 0;
        for (const u of units) {
          const n = extractNum(u.unitCode);
          if (n > maxNum) maxNum = n;
        }
        const toAdd = 6 - activeUnits.length;
        for (let i = 1; i <= toAdd; i++) {
          const code = `EXT-${String(maxNum + i).padStart(2, '0')}`;
          await db.insert(warehouseItemUnits).values({
            userUid: uid,
            worksiteId,
            itemId: item.id,
            unitCode: code,
            serialOrBrand: '',
            defaultTower: '',
            condition: 'ok',
            status: 'disponivel',
            lastDamageNote: '',
          });
        }
      }

      await recalcNumberedItemQty(uid, item.id);
      if (/3 no almoxarifado e 3 na obra/i.test(item.notes || '')) {
        await db
          .update(warehouseItems)
          .set({ notes: '' })
          .where(and(eq(warehouseItems.id, item.id), eq(warehouseItems.userUid, uid)));
      }
    } else {
      const openCheckouts = await db
        .select({ quantity: toolCheckouts.quantity, returnedQty: toolCheckouts.returnedQty })
        .from(toolCheckouts)
        .where(
          and(
            eq(toolCheckouts.itemId, item.id),
            eq(toolCheckouts.userUid, uid),
            eq(toolCheckouts.status, 'retirado')
          )
        );
      const inField = openCheckouts.reduce(
        (sum, c) => sum + Math.max(0, c.quantity - c.returnedQty),
        0
      );
      await db
        .update(warehouseItems)
        .set({
          totalQty: 6,
          availableQty: Math.max(0, 6 - inField),
          notes: /3 no almoxarifado e 3 na obra/i.test(item.notes || '') ? '' : item.notes,
        })
        .where(and(eq(warehouseItems.id, item.id), eq(warehouseItems.userUid, uid)));
    }
  }

  await logAudit(
    uid,
    EXTENSAO_FIX_ACTION,
    'worksite',
    worksiteId,
    'Correção de saldo: Extensão Elétrica ajustada para exatamente 6 unidades no total da obra.'
  );
}

async function ensureFullRecountForUser(uid: string): Promise<void> {
  try {
    const userSites = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(eq(worksites.userUid, uid));
    if (userSites.length === 0) return;

    const doneAudits = await db
      .select({ entityId: auditLogs.entityId })
      .from(auditLogs)
      .where(and(eq(auditLogs.userUid, uid), eq(auditLogs.action, FULL_RECOUNT_ACTION)));
    const doneIds = new Set(doneAudits.map((a) => a.entityId));

    for (const s of userSites) {
      if (!doneIds.has(s.id)) {
        await runFullRecountReconciliation(uid, s.id, false);
      }
      await ensureExtensaoCountSix(uid, s.id);
    }
  } catch (err) {
    console.error('[ensureFullRecountForUser] erro:', err);
  }
}

apiRouter.post('/warehouse/reconcile-recount', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const { worksiteId, force } = reconcileRecountSchema.parse(req.body);

    const [site] = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(and(eq(worksites.id, worksiteId), eq(worksites.userUid, uid)))
      .limit(1);
    if (!site) throw new AppError(404, 'Obra não encontrada.');

    const result = await runFullRecountReconciliation(uid, worksiteId, force);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Erro ao aplicar recontagem completa do catálogo.');
  }
});

const adjustWarehouseStockSchema = z.object({
  mode: z.enum(['saida', 'entrada', 'acerto']),
  quantity: z.coerce.number().int().min(0),
  minQty: z.coerce.number().int().min(0).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reason: z.string().trim().max(300).optional().default(''),
});

apiRouter.post('/warehouse/items/:id/adjust-stock', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const data = adjustWarehouseStockSchema.parse(req.body);

    const [existing] = await db
      .select()
      .from(warehouseItems)
      .where(and(eq(warehouseItems.id, id), eq(warehouseItems.userUid, uid)))
      .limit(1);
    if (!existing) throw new AppError(404, 'Item do almoxarifado não encontrado.');

    const refDate = data.date || new Date().toISOString().slice(0, 10);
    const prevAvail = existing.availableQty;

    if (existing.trackingMode === 'numerado') {
      const allUnits = await db
        .select()
        .from(warehouseItemUnits)
        .where(and(eq(warehouseItemUnits.itemId, id), eq(warehouseItemUnits.userUid, uid)));

      const extractNum = (code: string) => {
        const m = code.match(/(\d+)$/);
        return m ? parseInt(m[1], 10) : 0;
      };

      const availableUnits = allUnits
        .filter((u) => u.status === 'disponivel')
        .sort((a, b) => extractNum(b.unitCode) - extractNum(a.unitCode));

      let prefix = buildDefaultPrefix(existing.name);
      let maxNum = 0;
      for (const u of allUnits) {
        const m = u.unitCode.match(/^([A-Za-z]+)-?(\d+)$/);
        if (m) {
          prefix = m[1].toUpperCase();
          const num = parseInt(m[2], 10);
          if (Number.isFinite(num) && num > maxNum) maxNum = num;
        }
      }
      if (maxNum === 0) maxNum = allUnits.length;

      let toAdd = 0;
      let toRemove = 0;

      if (data.mode === 'entrada') {
        if (data.quantity < 1) {
          throw new AppError(400, 'Informe uma quantidade válida para adicionar.');
        }
        toAdd = Math.min(100, data.quantity);
      } else if (data.mode === 'saida') {
        if (data.quantity < 1) {
          throw new AppError(400, 'Informe uma quantidade válida para baixar.');
        }
        if (data.quantity > availableUnits.length) {
          throw new AppError(
            400,
            `Só há ${availableUnits.length} unidade(s) disponível(is) no almoxarifado para remover (as demais estão em campo).`
          );
        }
        toRemove = data.quantity;
      } else {
        // acerto: set available count in warehouse to data.quantity
        if (data.quantity > availableUnits.length) {
          toAdd = Math.min(100, data.quantity - availableUnits.length);
        } else if (data.quantity < availableUnits.length) {
          toRemove = availableUnits.length - data.quantity;
        }
      }

      const usesTower = isTowerTrackedName(existing.name);
      const defaultTowers = ['Torre A', 'Torre B', 'Torre G', 'Torre H'];

      for (let i = 1; i <= toAdd; i++) {
        const code = `${prefix}-${String(maxNum + i).padStart(2, '0')}`;
        await db.insert(warehouseItemUnits).values({
          userUid: uid,
          worksiteId: existing.worksiteId,
          itemId: id,
          unitCode: code,
          serialOrBrand: '',
          defaultTower: usesTower ? defaultTowers[(allUnits.length + i - 1) % defaultTowers.length] : '',
          condition: 'ok',
          status: 'disponivel',
          lastDamageNote: '',
        });
      }

      for (let i = 0; i < toRemove; i++) {
        const unitToDelete = availableUnits[i];
        if (unitToDelete) {
          await db
            .delete(warehouseItemUnits)
            .where(and(eq(warehouseItemUnits.id, unitToDelete.id), eq(warehouseItemUnits.userUid, uid)));
        }
      }

      await recalcNumberedItemQty(uid, id);

      const updates: Partial<typeof warehouseItems.$inferInsert> = {};
      if (data.minQty !== undefined) updates.minQty = data.minQty;
      if (toAdd > 0 && /^Sem saldo na lista de sexta/i.test(existing.notes || '')) {
        updates.notes = '';
      }
      if (Object.keys(updates).length > 0) {
        await db
          .update(warehouseItems)
          .set(updates)
          .where(and(eq(warehouseItems.id, id), eq(warehouseItems.userUid, uid)));
      }

      const [updated] = await db
        .select()
        .from(warehouseItems)
        .where(and(eq(warehouseItems.id, id), eq(warehouseItems.userUid, uid)))
        .limit(1);

      const nextAvail = updated?.availableQty ?? prevAvail;
      const summary = `[${refDate}] Ajuste de unidades numeradas: ${existing.name} (${prevAvail} -> ${nextAvail} disp.)${data.reason ? ` · ${data.reason}` : ''}`;
      await logAudit(uid, 'STOCK_ADJUST', 'warehouse_item', id, summary);
      return res.json({ item: updated, delta: nextAvail - prevAvail, summary });
    }

    let nextAvail = prevAvail;
    let nextTotal = existing.totalQty;
    let action = 'EPI_STOCK_AUDIT';
    let summary = '';

    if (data.mode === 'saida') {
      if (data.quantity < 1) {
        throw new AppError(400, 'Informe uma quantidade válida para registrar saída.');
      }
      if (data.quantity > prevAvail) {
        throw new AppError(
          400,
          `Saldo insuficiente para "${existing.name}": disponível ${prevAvail} ${existing.unit}.`
        );
      }
      nextAvail = prevAvail - data.quantity;
      nextTotal = Math.max(0, existing.totalQty - data.quantity);
      action = 'EPI_STOCK_OUT';
      summary = `[${refDate}] Saída direta: -${data.quantity} ${existing.unit} de ${existing.name} (saldo: ${prevAvail} -> ${nextAvail})${data.reason ? ` · ${data.reason}` : ''}`;
    } else if (data.mode === 'entrada') {
      if (data.quantity < 1) {
        throw new AppError(400, 'Informe uma quantidade válida para entrada no estoque.');
      }
      nextAvail = prevAvail + data.quantity;
      nextTotal = existing.totalQty + data.quantity;
      action = 'EPI_STOCK_IN';
      summary = `[${refDate}] Entrada/Reposição: +${data.quantity} ${existing.unit} de ${existing.name} (saldo: ${prevAvail} -> ${nextAvail})${data.reason ? ` · ${data.reason}` : ''}`;
    } else {
      const inUse = existing.requiresReturn
        ? Math.max(0, existing.totalQty - existing.availableQty)
        : 0;
      nextAvail = data.quantity;
      nextTotal = existing.requiresReturn ? data.quantity + inUse : data.quantity;
      const delta = nextAvail - prevAvail;
      const deltaStr = delta >= 0 ? `+${delta}` : `${delta}`;
      action = 'EPI_STOCK_AUDIT';
      summary = `[${refDate}] Conferência/Acerto: ${existing.name} de ${prevAvail} para ${nextAvail} ${existing.unit} (${deltaStr})${data.reason ? ` · ${data.reason}` : ''}`;
    }

    const nextNotes =
      nextAvail > 0 && /^Sem saldo na lista de sexta/i.test(existing.notes || '')
        ? ''
        : existing.notes;

    const [updated] = await db
      .update(warehouseItems)
      .set({
        availableQty: nextAvail,
        totalQty: nextTotal,
        minQty: data.minQty ?? existing.minQty,
        notes: nextNotes,
      })
      .where(and(eq(warehouseItems.id, id), eq(warehouseItems.userUid, uid)))
      .returning();

    await logAudit(uid, action, 'warehouse_item', id, summary);
    res.json({ item: updated, delta: nextAvail - prevAvail, summary });
  } catch (error) {
    handleError(res, error, 'Erro ao movimentar saldo do almoxarifado.');
  }
});

apiRouter.delete('/warehouse/items/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const activeOuts = await db
      .select({ id: toolCheckouts.id })
      .from(toolCheckouts)
      .where(
        and(
          eq(toolCheckouts.itemId, id),
          eq(toolCheckouts.userUid, uid),
          eq(toolCheckouts.status, 'retirado')
        )
      )
      .limit(1);
    if (activeOuts.length > 0) {
      return res.status(409).json({
        error: 'Este item possui retiradas em aberto nas torres. Faça a devolução antes de excluir.',
      });
    }
    const [deleted] = await db
      .delete(warehouseItems)
      .where(and(eq(warehouseItems.id, id), eq(warehouseItems.userUid, uid)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Item não encontrado.' });
    await logAudit(uid, 'DELETE', 'warehouse_item', id, `Item removido do almoxarifado: ${deleted.name}`);
    res.json({ deleted: true, id });
  } catch (error) {
    handleError(res, error, 'Erro ao remover item do almoxarifado.');
  }
});

// Numbered Units CRUD
const warehouseUnitSchema = z.object({
  itemId: z.coerce.number().int().positive(),
  unitCode: z.string().trim().min(1, 'Informe a numeração (ex: MAQ-05)'),
  serialOrBrand: z.string().trim().optional().default(''),
  defaultTower: z.string().trim().optional().default(''),
  condition: z.enum(['ok', 'atencao', 'danificada', 'manutencao', 'baixada']).default('ok'),
  status: z.enum(['disponivel', 'em_uso', 'manutencao', 'baixada']).default('disponivel'),
  lastDamageNote: z.string().trim().optional().default(''),
});

apiRouter.post('/warehouse/units', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = warehouseUnitSchema.parse(req.body);
    const [item] = await db
      .select()
      .from(warehouseItems)
      .where(and(eq(warehouseItems.id, data.itemId), eq(warehouseItems.userUid, uid)));
    if (!item) return res.status(404).json({ error: 'Ferramenta pai não encontrada.' });

    const [created] = await db
      .insert(warehouseItemUnits)
      .values({
        userUid: uid,
        worksiteId: item.worksiteId,
        itemId: item.id,
        unitCode: data.unitCode.toUpperCase(),
        serialOrBrand: data.serialOrBrand,
        defaultTower: data.defaultTower,
        condition: data.condition,
        status: data.status,
        lastDamageNote: data.lastDamageNote,
      })
      .returning();

    if (item.trackingMode !== 'numerado') {
      await db
        .update(warehouseItems)
        .set({ trackingMode: 'numerado' })
        .where(and(eq(warehouseItems.id, item.id), eq(warehouseItems.userUid, uid)));
    }
    await recalcNumberedItemQty(uid, item.id);
    await logAudit(uid, 'CREATE', 'warehouse_unit', created.id, `Unidade numerada cadastrada: ${item.name} (${created.unitCode})`);
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao cadastrar unidade numerada.');
  }
});

const patchWarehouseUnitSchema = z.object({
  unitCode: z.string().trim().min(1).optional(),
  serialOrBrand: z.string().trim().optional(),
  defaultTower: z.string().trim().optional(),
  condition: z.enum(['ok', 'atencao', 'danificada', 'manutencao', 'baixada']).optional(),
  status: z.enum(['disponivel', 'em_uso', 'manutencao', 'baixada']).optional(),
  lastDamageNote: z.string().trim().optional(),
});

apiRouter.patch('/warehouse/units/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const [existing] = await db
      .select()
      .from(warehouseItemUnits)
      .where(and(eq(warehouseItemUnits.id, id), eq(warehouseItemUnits.userUid, uid)));
    if (!existing) return res.status(404).json({ error: 'Unidade numerada não encontrada.' });

    const data = patchWarehouseUnitSchema.parse(req.body);
    const [updated] = await db
      .update(warehouseItemUnits)
      .set({
        unitCode: data.unitCode ? data.unitCode.toUpperCase() : existing.unitCode,
        serialOrBrand: data.serialOrBrand ?? existing.serialOrBrand,
        defaultTower: data.defaultTower ?? existing.defaultTower,
        condition: data.condition ?? existing.condition,
        status: data.status ?? existing.status,
        lastDamageNote: data.lastDamageNote ?? existing.lastDamageNote,
      })
      .where(and(eq(warehouseItemUnits.id, id), eq(warehouseItemUnits.userUid, uid)))
      .returning();

    await recalcNumberedItemQty(uid, existing.itemId);
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar unidade numerada.');
  }
});

apiRouter.delete('/warehouse/units/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const [existing] = await db
      .select()
      .from(warehouseItemUnits)
      .where(and(eq(warehouseItemUnits.id, id), eq(warehouseItemUnits.userUid, uid)));
    if (!existing) return res.status(404).json({ error: 'Unidade não encontrada.' });
    if (existing.status === 'em_uso') {
      return res.status(409).json({ error: 'Unidade está em uso em uma torre. Registre a devolução primeiro.' });
    }
    await db
      .delete(warehouseItemUnits)
      .where(and(eq(warehouseItemUnits.id, id), eq(warehouseItemUnits.userUid, uid)));
    await recalcNumberedItemQty(uid, existing.itemId);
    res.json({ deleted: true, id });
  } catch (error) {
    handleError(res, error, 'Erro ao remover unidade numerada.');
  }
});

// Checkouts (Retirada Rápida e Em Lote)
const toolCheckoutSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  itemId: z.coerce.number().int().positive(),
  unitId: z.coerce.number().int().positive().nullable().optional(),
  workerId: z.coerce.number().int().positive(),
  tower: z.string().trim().min(1, 'Informe a torre ou frente'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  quantity: z.coerce.number().int().min(1).default(1),
  notes: z.string().optional().default(''),
  consumeDirectly: z.boolean().optional().default(false),
  appendToOpenFicha: z.boolean().optional().default(true),
  clientMutationId: z.string().optional(),
});

async function createToolCheckoutInternal(uid: string, rawBody: unknown) {
  const data = toolCheckoutSchema.parse(rawBody);

  if (data.clientMutationId) {
    const existingMut = await db
      .select()
      .from(toolCheckouts)
      .where(
        and(
          eq(toolCheckouts.clientMutationId, data.clientMutationId),
          eq(toolCheckouts.userUid, uid)
        )
      )
      .limit(1);
    if (existingMut.length > 0) return existingMut[0];
  }

  const [[worksite], [worker], [item]] = await Promise.all([
    db
      .select({ id: worksites.id })
      .from(worksites)
      .where(and(eq(worksites.id, data.worksiteId), eq(worksites.userUid, uid)))
      .limit(1),
    db
      .select({ id: workers.id, fullName: workers.fullName, teamId: workers.teamId })
      .from(workers)
      .where(and(eq(workers.id, data.workerId), eq(workers.userUid, uid)))
      .limit(1),
    db
      .select()
      .from(warehouseItems)
      .where(and(eq(warehouseItems.id, data.itemId), eq(warehouseItems.userUid, uid)))
      .limit(1),
  ]);
  if (!worksite) throw new AppError(404, 'Obra não encontrada.');
  if (!worker) throw new AppError(404, 'Funcionário não encontrado.');
  if (!item) throw new AppError(404, 'Ferramenta/EPI não encontrado no almoxarifado.');

  const isElectricTool = isElectricToolForTowerRule(item);
  // Tower/area is optional for non-electric tools, and automatically linked to the worker's
  // registered team tower for electric tools (e.g. Maquita, Furadeira, Martelete, Lixadeira).
  const itemUsesTower = isTowerTrackedName(item.name) || isElectricTool;
  let workerRegisteredTower = '';
  if (worker.teamId) {
    const [workerTeam] = await db
      .select({ id: teams.id, name: teams.name, specialty: teams.specialty })
      .from(teams)
      .where(and(eq(teams.id, worker.teamId), eq(teams.userUid, uid)))
      .limit(1);
    workerRegisteredTower = getWorkerRegisteredTowerLabel(workerTeam);
  }

  const rawRequestedTower = (data.tower || '').trim();
  const requestedTower =
    rawRequestedTower && rawRequestedTower !== 'Obra'
      ? rawRequestedTower
      : isElectricTool && workerRegisteredTower
        ? workerRegisteredTower
        : rawRequestedTower || 'Obra';
  let resolvedTower = requestedTower;
  if (data.appendToOpenFicha) {
    const [openFichaRow] = await db
      .select({ tower: toolCheckouts.tower })
      .from(toolCheckouts)
      .where(
        and(
          eq(toolCheckouts.userUid, uid),
          eq(toolCheckouts.worksiteId, data.worksiteId),
          eq(toolCheckouts.workerId, data.workerId),
          eq(toolCheckouts.status, 'retirado')
        )
      )
      .orderBy(desc(toolCheckouts.id))
      .limit(1);
    if (openFichaRow?.tower) {
      if (openFichaRow.tower === 'Obra' && requestedTower !== 'Obra') {
        resolvedTower = requestedTower;
        await db
          .update(toolCheckouts)
          .set({ tower: requestedTower })
          .where(
            and(
              eq(toolCheckouts.userUid, uid),
              eq(toolCheckouts.worksiteId, data.worksiteId),
              eq(toolCheckouts.workerId, data.workerId),
              eq(toolCheckouts.status, 'retirado'),
              eq(toolCheckouts.tower, 'Obra')
            )
          );
      } else {
        resolvedTower = openFichaRow.tower;
      }
    }
  }

  // Per-tower electric tool exclusivity rule (applies ONLY to electric power tools)
  if (isElectricTool) {
    const [openSiteCheckouts, siteItemsList, siteWorkersList, siteTeamsList, siteUnitsList] =
      await Promise.all([
        db
          .select({
            id: toolCheckouts.id,
            worksiteId: toolCheckouts.worksiteId,
            itemId: toolCheckouts.itemId,
            unitId: toolCheckouts.unitId,
            workerId: toolCheckouts.workerId,
            tower: toolCheckouts.tower,
            date: toolCheckouts.date,
            status: toolCheckouts.status,
          })
          .from(toolCheckouts)
          .where(
            and(
              eq(toolCheckouts.userUid, uid),
              eq(toolCheckouts.worksiteId, data.worksiteId),
              inArray(toolCheckouts.status, ['retirado', 'nao_devolvido'])
            )
          ),
        db
          .select({
            id: warehouseItems.id,
            name: warehouseItems.name,
            category: warehouseItems.category,
          })
          .from(warehouseItems)
          .where(eq(warehouseItems.userUid, uid)),
        db
          .select({
            id: workers.id,
            fullName: workers.fullName,
            teamId: workers.teamId,
          })
          .from(workers)
          .where(eq(workers.userUid, uid)),
        db
          .select({
            id: teams.id,
            name: teams.name,
            specialty: teams.specialty,
          })
          .from(teams)
          .where(eq(teams.userUid, uid)),
        db
          .select({
            id: warehouseItemUnits.id,
            unitCode: warehouseItemUnits.unitCode,
          })
          .from(warehouseItemUnits)
          .where(eq(warehouseItemUnits.userUid, uid)),
      ]);

    const conflict = findElectricToolTowerConflict({
      worksiteId: data.worksiteId,
      requestingWorkerId: data.workerId,
      requestedTower: resolvedTower,
      requestedItem: item,
      openCheckouts: openSiteCheckouts,
      itemMap: new Map(siteItemsList.map((i) => [i.id, i])),
      workerMap: new Map(siteWorkersList.map((w) => [w.id, w])),
      teamMap: new Map(siteTeamsList.map((t) => [t.id, t])),
      unitMap: new Map(siteUnitsList.map((u) => [u.id, u])),
    });
    if (conflict) {
      throw new AppError(409, conflict.message);
    }
  }

  let unitCodeLabel = '';
  if (item.trackingMode === 'numerado') {
    if (!data.unitId) {
      throw new AppError(400, `Selecione a numeração específica para "${item.name}".`);
    }
    const [unit] = await db
      .select()
      .from(warehouseItemUnits)
      .where(
        and(
          eq(warehouseItemUnits.id, data.unitId),
          eq(warehouseItemUnits.itemId, item.id),
          eq(warehouseItemUnits.userUid, uid)
        )
      );
    if (!unit) throw new AppError(404, 'Unidade numerada não encontrada.');
    if (unit.status !== 'disponivel') {
      throw new AppError(
        409,
        `Unidade ${unit.unitCode} não está disponível (status atual: ${unit.status}${unit.lastTower ? ` em ${unit.lastTower}` : ''}).`
      );
    }

    unitCodeLabel = ` [${unit.unitCode}]`;
    await db
      .update(warehouseItemUnits)
      .set({
        status: 'em_uso',
        lastTower: itemUsesTower ? resolvedTower : '',
        lastWorkerId: data.workerId,
      })
      .where(and(eq(warehouseItemUnits.id, unit.id), eq(warehouseItemUnits.userUid, uid)));
    await recalcNumberedItemQty(uid, item.id);
  } else {
    if (data.quantity > item.availableQty) {
      throw new AppError(
        400,
        `Saldo insuficiente para "${item.name}": disponível ${item.availableQty} ${item.unit}.`
      );
    }
    const isDirectConsume = data.consumeDirectly || !item.requiresReturn;
    await db
      .update(warehouseItems)
      .set({
        availableQty: Math.max(0, item.availableQty - data.quantity),
        totalQty: isDirectConsume
          ? Math.max(0, item.totalQty - data.quantity)
          : item.totalQty,
      })
      .where(and(eq(warehouseItems.id, item.id), eq(warehouseItems.userUid, uid)));
  }

  const isDirectConsume =
    item.trackingMode === 'quantidade' && (data.consumeDirectly || !item.requiresReturn);
  const targetStatus = isDirectConsume ? 'consumido_epi' : 'retirado';

  // If this worker already has an open ficha entry for this quantity item on the same tower
  // (or same-day EPI/consumable delivery), merge directly into their existing ficha instead of duplicating.
  if (item.trackingMode === 'quantidade') {
    const matchConditions = [
      eq(toolCheckouts.userUid, uid),
      eq(toolCheckouts.worksiteId, data.worksiteId),
      eq(toolCheckouts.workerId, data.workerId),
      eq(toolCheckouts.tower, resolvedTower),
      eq(toolCheckouts.itemId, data.itemId),
      eq(toolCheckouts.status, targetStatus),
    ];
    if (targetStatus === 'consumido_epi') {
      matchConditions.push(eq(toolCheckouts.date, data.date));
    }

    const existingRows = await db
      .select()
      .from(toolCheckouts)
      .where(and(...matchConditions))
      .orderBy(desc(toolCheckouts.id))
      .limit(1);

    if (existingRows.length > 0) {
      const existing = existingRows[0];
      const incomingNote = data.notes.trim();
      const prevNotes = existing.notes ?? '';
      const mergedNotes = incomingNote
        ? prevNotes
          ? `${prevNotes} | ${incomingNote}`
          : incomingNote
        : prevNotes;

      const [updated] = await db
        .update(toolCheckouts)
        .set({
          quantity: existing.quantity + data.quantity,
          notes: mergedNotes.slice(0, 600),
          checkedOutAt: new Date(),
          clientMutationId: data.clientMutationId || existing.clientMutationId,
        })
        .where(and(eq(toolCheckouts.id, existing.id), eq(toolCheckouts.userUid, uid)))
        .returning();

      await logAudit(
        uid,
        'APPEND_FICHA',
        'tool_checkout',
        updated.id,
        `Incluído na ficha: +${data.quantity} ${item.unit} de ${item.name} (total ${updated.quantity}) -> ${resolvedTower}`
      );
      return updated;
    }
  }

  const [created] = await db
    .insert(toolCheckouts)
    .values({
      userUid: uid,
      worksiteId: data.worksiteId,
      itemId: data.itemId,
      unitId: item.trackingMode === 'numerado' ? data.unitId ?? null : null,
      workerId: data.workerId,
      tower: resolvedTower,
      date: data.date,
      quantity: item.trackingMode === 'numerado' ? 1 : data.quantity,
      returnedQty: 0,
      status: targetStatus,
      notes: data.notes,
      clientMutationId: data.clientMutationId || null,
    })
    .returning();

  await logAudit(
    uid,
    'CHECKOUT',
    'tool_checkout',
    created.id,
    `Retirada: ${item.name}${unitCodeLabel} (${created.quantity} ${item.unit}) -> ${resolvedTower}`
  );
  return created;
}

apiRouter.post('/warehouse/checkouts', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const created = await createToolCheckoutInternal(uid, req.body);
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao registrar retirada do almoxarifado.');
  }
});

const batchCheckoutSchema = z.object({
  worksiteId: z.coerce.number().int().positive(),
  workerId: z.coerce.number().int().positive(),
  tower: z.string().trim().min(1, 'Informe a torre'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().optional().default(''),
  appendToOpenFicha: z.boolean().optional().default(true),
  entries: z
    .array(
      z.object({
        itemId: z.coerce.number().int().positive(),
        unitId: z.coerce.number().int().positive().nullable().optional(),
        quantity: z.coerce.number().int().min(1).default(1),
        consumeDirectly: z.boolean().optional().default(false),
      })
    )
    .min(1, 'Selecione ao menos uma ferramenta ou EPI')
    .max(50),
});

apiRouter.post('/warehouse/checkouts/batch', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const data = batchCheckoutSchema.parse(req.body);

    // Pre-validate all electric tool entries before committing any item in the batch
    // so a blocked tool never leaves partial checkouts behind.
    const requestedItemIds = Array.from(new Set(data.entries.map((e) => e.itemId)));
    const [requestedItems, openSiteCheckouts, siteItemsList, siteWorkersList, siteTeamsList, siteUnitsList] =
      await Promise.all([
        db
          .select({
            id: warehouseItems.id,
            name: warehouseItems.name,
            category: warehouseItems.category,
          })
          .from(warehouseItems)
          .where(and(eq(warehouseItems.userUid, uid), inArray(warehouseItems.id, requestedItemIds))),
        db
          .select({
            id: toolCheckouts.id,
            worksiteId: toolCheckouts.worksiteId,
            itemId: toolCheckouts.itemId,
            unitId: toolCheckouts.unitId,
            workerId: toolCheckouts.workerId,
            tower: toolCheckouts.tower,
            date: toolCheckouts.date,
            status: toolCheckouts.status,
          })
          .from(toolCheckouts)
          .where(
            and(
              eq(toolCheckouts.userUid, uid),
              eq(toolCheckouts.worksiteId, data.worksiteId),
              inArray(toolCheckouts.status, ['retirado', 'nao_devolvido'])
            )
          ),
        db
          .select({
            id: warehouseItems.id,
            name: warehouseItems.name,
            category: warehouseItems.category,
          })
          .from(warehouseItems)
          .where(eq(warehouseItems.userUid, uid)),
        db
          .select({
            id: workers.id,
            fullName: workers.fullName,
            teamId: workers.teamId,
          })
          .from(workers)
          .where(eq(workers.userUid, uid)),
        db
          .select({
            id: teams.id,
            name: teams.name,
            specialty: teams.specialty,
          })
          .from(teams)
          .where(eq(teams.userUid, uid)),
        db
          .select({
            id: warehouseItemUnits.id,
            unitCode: warehouseItemUnits.unitCode,
          })
          .from(warehouseItemUnits)
          .where(eq(warehouseItemUnits.userUid, uid)),
      ]);

    const itemMapAll = new Map(siteItemsList.map((i) => [i.id, i]));
    const workerMapAll = new Map(siteWorkersList.map((w) => [w.id, w]));
    const teamMapAll = new Map(siteTeamsList.map((t) => [t.id, t]));
    const unitMapAll = new Map(siteUnitsList.map((u) => [u.id, u]));

    const openFichaForWorker = data.appendToOpenFicha
      ? openSiteCheckouts.find(
          (c) => c.workerId === data.workerId && c.status === 'retirado' && c.tower !== 'Obra'
        )
      : undefined;
    const effectiveBatchTower = openFichaForWorker?.tower || data.tower;

    for (const reqItem of requestedItems) {
      if (!isElectricToolForTowerRule(reqItem)) continue;
      const conflict = findElectricToolTowerConflict({
        worksiteId: data.worksiteId,
        requestingWorkerId: data.workerId,
        requestedTower: effectiveBatchTower,
        requestedItem: reqItem,
        openCheckouts: openSiteCheckouts,
        itemMap: itemMapAll,
        workerMap: workerMapAll,
        teamMap: teamMapAll,
        unitMap: unitMapAll,
      });
      if (conflict) {
        throw new AppError(409, conflict.message);
      }
    }

    const createdList = [];
    for (const entry of data.entries) {
      const rec = await createToolCheckoutInternal(uid, {
        worksiteId: data.worksiteId,
        workerId: data.workerId,
        tower: data.tower,
        date: data.date,
        notes: data.notes,
        appendToOpenFicha: data.appendToOpenFicha,
        itemId: entry.itemId,
        unitId: entry.unitId ?? null,
        quantity: entry.quantity,
        consumeDirectly: entry.consumeDirectly,
      });
      createdList.push(rec);
    }
    res.status(201).json({ createdCount: createdList.length, checkouts: createdList });
  } catch (error) {
    handleError(res, error, 'Erro ao registrar retirada múltipla.');
  }
});

const returnCheckoutSchema = z.object({
  outcome: z.enum(['retirado', 'devolvido_ok', 'devolvido_avaria', 'nao_devolvido']),
  returnedQty: z.coerce.number().int().min(0).optional(),
  returnCondition: z.enum(['ok', 'avaria_leve', 'quebrou', 'extraviado']).default('ok'),
  damageNote: z.string().trim().max(600).optional().default(''),
  createOccurrence: z.boolean().optional().default(false),
});

async function processCheckoutReturn(
  uid: string,
  checkoutId: number,
  data: z.infer<typeof returnCheckoutSchema>
) {
  const [checkout] = await db
    .select()
    .from(toolCheckouts)
    .where(and(eq(toolCheckouts.id, checkoutId), eq(toolCheckouts.userUid, uid)));
  if (!checkout) throw new AppError(404, 'Registro de retirada não encontrado.');

  if (checkout.status === 'consumido_epi') {
    return checkout;
  }

  const [item] = await db
    .select()
    .from(warehouseItems)
    .where(and(eq(warehouseItems.id, checkout.itemId), eq(warehouseItems.userUid, uid)));
  const [worker] = await db
    .select()
    .from(workers)
    .where(and(eq(workers.id, checkout.workerId), eq(workers.userUid, uid)));

  const prevReturned = checkout.returnedQty ?? 0;

  let nextStatus = data.outcome;
  let nextReturnedQty: number;
  if (checkout.unitId) {
    nextReturnedQty =
      data.outcome === 'devolvido_ok' || data.outcome === 'devolvido_avaria' ? 1 : 0;
  } else {
    if (data.returnedQty !== undefined) {
      nextReturnedQty = Math.max(0, Math.min(checkout.quantity, data.returnedQty));
    } else if (data.outcome === 'devolvido_ok' || data.outcome === 'devolvido_avaria') {
      nextReturnedQty = checkout.quantity;
    } else {
      nextReturnedQty = 0;
    }

    // If only part of a multi-quantity checkout was returned, keep it open unless marked nao_devolvido or devolvido_avaria
    if (
      nextStatus === 'devolvido_ok' &&
      nextReturnedQty < checkout.quantity &&
      nextReturnedQty > 0
    ) {
      nextStatus = 'retirado';
    }
    if (nextStatus === 'devolvido_ok' && nextReturnedQty === 0) {
      nextStatus = 'retirado';
    }
  }

  let unitCode = '';
  if (checkout.unitId) {
    const [unit] = await db
      .select()
      .from(warehouseItemUnits)
      .where(and(eq(warehouseItemUnits.id, checkout.unitId), eq(warehouseItemUnits.userUid, uid)));
    if (unit) {
      unitCode = unit.unitCode;
      if (nextStatus === 'devolvido_ok') {
        await db
          .update(warehouseItemUnits)
          .set({
            status: 'disponivel',
            condition: 'ok',
            lastTower: checkout.tower,
            lastWorkerId: checkout.workerId,
          })
          .where(and(eq(warehouseItemUnits.id, unit.id), eq(warehouseItemUnits.userUid, uid)));
      } else if (nextStatus === 'devolvido_avaria') {
        const isBroken = data.returnCondition === 'quebrou';
        const noteWithMeta = `${checkout.date} · ${checkout.tower} (${worker?.fullName || 'Funcionário'}): ${data.damageNote || 'Devolvida com avaria'}`;
        await db
          .update(warehouseItemUnits)
          .set({
            status: isBroken ? 'manutencao' : 'disponivel',
            condition: isBroken ? 'danificada' : 'atencao',
            lastTower: checkout.tower,
            lastWorkerId: checkout.workerId,
            lastDamageNote: noteWithMeta,
          })
          .where(and(eq(warehouseItemUnits.id, unit.id), eq(warehouseItemUnits.userUid, uid)));
      } else if (nextStatus === 'nao_devolvido') {
        await db
          .update(warehouseItemUnits)
          .set({
            status: 'em_uso',
            lastTower: checkout.tower,
            lastWorkerId: checkout.workerId,
            lastDamageNote: `${checkout.date} · Não devolvida da ${checkout.tower} (${worker?.fullName || 'Funcionário'})`,
          })
          .where(and(eq(warehouseItemUnits.id, unit.id), eq(warehouseItemUnits.userUid, uid)));
      } else if (nextStatus === 'retirado') {
        await db
          .update(warehouseItemUnits)
          .set({
            status: 'em_uso',
            lastTower: checkout.tower,
            lastWorkerId: checkout.workerId,
          })
          .where(and(eq(warehouseItemUnits.id, unit.id), eq(warehouseItemUnits.userUid, uid)));
      }
      await recalcNumberedItemQty(uid, checkout.itemId);
    }
  } else if (item) {
    const delta = nextReturnedQty - prevReturned;
    if (delta !== 0) {
      const nextAvail = Math.max(0, Math.min(item.totalQty, item.availableQty + delta));
      await db
        .update(warehouseItems)
        .set({ availableQty: nextAvail })
        .where(and(eq(warehouseItems.id, item.id), eq(warehouseItems.userUid, uid)));
    }
  }

  const nextCondition =
    nextStatus === 'retirado'
      ? null
      : nextStatus === 'nao_devolvido'
        ? 'extraviado'
        : data.returnCondition;

  const [updated] = await db
    .update(toolCheckouts)
    .set({
      status: nextStatus,
      returnedQty: nextReturnedQty,
      returnCondition: nextCondition,
      damageNote: nextStatus === 'retirado' ? '' : data.damageNote,
      returnedAt:
        nextStatus === 'devolvido_ok' || nextStatus === 'devolvido_avaria' || nextReturnedQty > 0
          ? new Date()
          : null,
    })
    .where(and(eq(toolCheckouts.id, checkout.id), eq(toolCheckouts.userUid, uid)))
    .returning();

  // Optionally auto-log occurrence when a tool breaks or goes missing in a tower
  if (
    data.createOccurrence &&
    (nextStatus === 'devolvido_avaria' || nextStatus === 'nao_devolvido')
  ) {
    const itemName = item?.name || 'Ferramenta';
    const tag = unitCode ? ` [${unitCode}]` : '';
    const title =
      nextStatus === 'nao_devolvido'
        ? `Ferramenta não devolvida: ${itemName}${tag} (${checkout.tower})`
        : `Avaria em ferramenta: ${itemName}${tag} (${checkout.tower})`;
    const desc = `${itemName}${tag} retirada por ${worker?.fullName || 'colaborador'} para ${checkout.tower} em ${checkout.date}. ${
      data.damageNote ||
      (nextStatus === 'nao_devolvido'
        ? 'Item não retornou no checklist do fim do dia.'
        : 'Retornou com avaria/quebra.')
    }`;
    await db.insert(occurrences).values({
      userUid: uid,
      worksiteId: checkout.worksiteId,
      date: checkout.date,
      time: new Date().toTimeString().slice(0, 5),
      category: 'equipamento',
      severity:
        data.returnCondition === 'quebrou' || nextStatus === 'nao_devolvido' ? 'alta' : 'media',
      title,
      description: desc,
      impactHours: 0,
      actionTaken: data.returnCondition === 'quebrou' ? 'Encaminhada para manutenção' : '',
      status: 'aberta',
    });
  }

  await logAudit(
    uid,
    'RETURN_CHECKLIST',
    'tool_checkout',
    updated.id,
    `Checklist ${checkout.tower}: ${item?.name || 'Item'}${unitCode ? ` [${unitCode}]` : ''} -> ${nextStatus} (${nextReturnedQty}/${checkout.quantity})${data.damageNote ? ` (${data.damageNote})` : ''}`
  );

  return updated;
}

apiRouter.post('/warehouse/checkouts/:id/return', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const data = returnCheckoutSchema.parse(req.body);
    const updated = await processCheckoutReturn(uid, id, data);
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao registrar devolução no checklist.');
  }
});

apiRouter.patch('/warehouse/checkouts/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const data = returnCheckoutSchema.parse(req.body);
    const updated = await processCheckoutReturn(uid, id, data);
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar retorno da ferramenta.');
  }
});

apiRouter.post('/warehouse/checkouts/return-tower', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const { checkoutIds } = z
      .object({
        checkoutIds: z.array(z.coerce.number().int().positive()).min(1).max(100),
      })
      .parse(req.body);

    const updatedList = [];
    for (const cid of checkoutIds) {
      const updated = await processCheckoutReturn(uid, cid, {
        outcome: 'devolvido_ok',
        returnCondition: 'ok',
        damageNote: '',
        createOccurrence: false,
      });
      updatedList.push(updated);
    }
    res.json({ returnedCount: updatedList.length, checkouts: updatedList });
  } catch (error) {
    handleError(res, error, 'Erro ao confirmar devolução em lote da torre.');
  }
});

async function cancelToolCheckoutInternal(uid: string, checkoutId: number, reason = '') {
  const [checkout] = await db
    .select()
    .from(toolCheckouts)
    .where(and(eq(toolCheckouts.id, checkoutId), eq(toolCheckouts.userUid, uid)));
  if (!checkout) throw new AppError(404, 'Registro de retirada não encontrado.');

  const [item] = await db
    .select()
    .from(warehouseItems)
    .where(and(eq(warehouseItems.id, checkout.itemId), eq(warehouseItems.userUid, uid)));
  const [worker] = await db
    .select()
    .from(workers)
    .where(and(eq(workers.id, checkout.workerId), eq(workers.userUid, uid)));

  let unitCode = '';
  if (checkout.unitId) {
    const [unit] = await db
      .select()
      .from(warehouseItemUnits)
      .where(and(eq(warehouseItemUnits.id, checkout.unitId), eq(warehouseItemUnits.userUid, uid)));
    if (unit) {
      unitCode = unit.unitCode;
      if (unit.status !== 'disponivel' || checkout.status !== 'devolvido_ok') {
        await db
          .update(warehouseItemUnits)
          .set({
            status: 'disponivel',
            condition: 'ok',
            lastDamageNote:
              checkout.status === 'devolvido_avaria' || checkout.status === 'nao_devolvido'
                ? ''
                : unit.lastDamageNote,
          })
          .where(and(eq(warehouseItemUnits.id, unit.id), eq(warehouseItemUnits.userUid, uid)));
      }
      await recalcNumberedItemQty(uid, checkout.itemId);
    }
  } else if (item) {
    if (checkout.status === 'consumido_epi') {
      await db
        .update(warehouseItems)
        .set({
          availableQty: item.availableQty + checkout.quantity,
          totalQty: item.totalQty + checkout.quantity,
        })
        .where(and(eq(warehouseItems.id, item.id), eq(warehouseItems.userUid, uid)));
    } else {
      const unreturned = Math.max(0, checkout.quantity - (checkout.returnedQty ?? 0));
      if (unreturned > 0) {
        const nextAvail = Math.min(item.totalQty, item.availableQty + unreturned);
        await db
          .update(warehouseItems)
          .set({ availableQty: nextAvail })
          .where(and(eq(warehouseItems.id, item.id), eq(warehouseItems.userUid, uid)));
      }
    }
  }

  await db
    .delete(toolCheckouts)
    .where(and(eq(toolCheckouts.id, checkout.id), eq(toolCheckouts.userUid, uid)));

  await logAudit(
    uid,
    'CANCEL_CHECKOUT',
    'tool_checkout',
    checkout.id,
    `Retirada cancelada por engano: ${item?.name || 'Item'}${unitCode ? ` [${unitCode}]` : ''} (${checkout.quantity} ${item?.unit || 'un'}) · ${worker?.fullName || 'Funcionário'} · ${checkout.tower}${reason ? ` — ${reason}` : ''}`
  );

  return { cancelled: true, id: checkout.id };
}

apiRouter.delete('/warehouse/checkouts/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const result = await cancelToolCheckoutInternal(uid, id);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Erro ao cancelar retirada feita por engano.');
  }
});

apiRouter.post('/warehouse/checkouts/cancel-ficha', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const { checkoutIds, reason } = z
      .object({
        checkoutIds: z.array(z.coerce.number().int().positive()).min(1).max(100),
        reason: z.string().trim().max(300).optional().default(''),
      })
      .parse(req.body);

    const cancelledIds: number[] = [];
    for (const cid of checkoutIds) {
      await cancelToolCheckoutInternal(uid, cid, reason);
      cancelledIds.push(cid);
    }
    res.json({ cancelledCount: cancelledIds.length, cancelledIds });
  } catch (error) {
    handleError(res, error, 'Erro ao fechar e cancelar ficha feita por engano.');
  }
});

// ============================================================
// ETAPA 6: SINCRONIZAÇÃO OFFLINE EM LOTE & BACKUP
// ============================================================

const syncItemSchema = z.object({
  id: z.string(),
  action: z.enum([
    'attendance',
    'production',
    'occurrence',
    'diary',
    'stock_movement',
    'equipment_log',
    'tool_checkout',
  ]),
  payload: z.record(z.string(), z.unknown()),
});

apiRouter.post('/sync/batch', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const { items } = z.object({ items: z.array(syncItemSchema).max(100) }).parse(req.body);
    const results: Array<{ id: string; ok: boolean; error?: string }> = [];

    for (const item of items) {
      try {
        const bodyWithMut = { ...item.payload, clientMutationId: item.id };
        if (item.action === 'attendance') {
          await upsertAttendanceInternal(uid, bodyWithMut);
        } else if (item.action === 'production') {
          await createProductionInternal(uid, bodyWithMut);
        } else if (item.action === 'occurrence') {
          await createOccurrenceInternal(uid, bodyWithMut);
        } else if (item.action === 'diary') {
          await createDiaryInternal(uid, bodyWithMut);
        } else if (item.action === 'stock_movement') {
          await createStockMovementInternal(uid, bodyWithMut);
        } else if (item.action === 'equipment_log') {
          await createEquipmentLogInternal(uid, bodyWithMut);
        } else if (item.action === 'tool_checkout') {
          await createToolCheckoutInternal(uid, bodyWithMut);
        }
        results.push({ id: item.id, ok: true });
      } catch (err) {
        let safeError = 'Erro ao sincronizar registro';
        if (err instanceof AppError) {
          safeError = err.message;
        } else if (err instanceof z.ZodError) {
          const first = err.issues[0];
          safeError = first ? `${first.path.join('.')}: ${first.message}` : 'Dados inválidos.';
        } else {
          console.error('Offline sync item error:', err);
        }
        results.push({
          id: item.id,
          ok: false,
          error: safeError,
        });
      }
    }

    const syncedCount = results.filter((r) => r.ok).length;
    if (syncedCount > 0) {
      await logAudit(uid, 'OFFLINE_SYNC', 'sync', null, `Sincronização offline concluída (${syncedCount}/${items.length} registros)`);
    }

    res.json({ results });
  } catch (error) {
    handleError(res, error, 'Erro no processamento da fila offline.');
  }
});

apiRouter.get('/backup/export', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const [
      worksitesList,
      teamsList,
      workersList,
      attendanceList,
      activitiesList,
      productionList,
      occurrencesList,
      diariesList,
      materialsList,
      movementsList,
      equipmentList,
      equipLogsList,
      calcsList,
      warehouseItemsList,
      warehouseUnitsList,
      toolCheckoutsList,
      asoRecordsList,
      travelTripsList,
      travelPassengersList,
    ] = await Promise.all([
      db.select().from(worksites).where(eq(worksites.userUid, uid)),
      db.select().from(teams).where(eq(teams.userUid, uid)),
      db.select().from(workers).where(eq(workers.userUid, uid)),
      db.select().from(attendanceRecords).where(eq(attendanceRecords.userUid, uid)),
      db.select().from(activities).where(eq(activities.userUid, uid)),
      db.select().from(productionLogs).where(eq(productionLogs.userUid, uid)),
      db.select().from(occurrences).where(eq(occurrences.userUid, uid)),
      db.select().from(dailyDiaries).where(eq(dailyDiaries.userUid, uid)),
      db.select().from(materials).where(eq(materials.userUid, uid)),
      db.select().from(stockMovements).where(eq(stockMovements.userUid, uid)),
      db.select().from(equipment).where(eq(equipment.userUid, uid)),
      db.select().from(equipmentLogs).where(eq(equipmentLogs.userUid, uid)),
      db.select().from(calculationHistory).where(eq(calculationHistory.userUid, uid)),
      db.select().from(warehouseItems).where(eq(warehouseItems.userUid, uid)),
      db.select().from(warehouseItemUnits).where(eq(warehouseItemUnits.userUid, uid)),
      db.select().from(toolCheckouts).where(eq(toolCheckouts.userUid, uid)),
      db.select().from(asoRecords).where(eq(asoRecords.userUid, uid)),
      db.select().from(travelTrips).where(eq(travelTrips.userUid, uid)),
      db.select().from(travelPassengers).where(eq(travelPassengers.userUid, uid)),
    ]);

    const snapshot = {
      format: 'AVA_CONTROL_BACKUP_V1',
      exportedAt: new Date().toISOString(),
      ownerEmail: req.ownerRecord?.email || '',
      counts: {
        worksites: worksitesList.length,
        teams: teamsList.length,
        workers: workersList.length,
        attendanceRecords: attendanceList.length,
        activities: activitiesList.length,
        productionLogs: productionList.length,
        occurrences: occurrencesList.length,
        dailyDiaries: diariesList.length,
        materials: materialsList.length,
        stockMovements: movementsList.length,
        equipment: equipmentList.length,
        equipmentLogs: equipLogsList.length,
        calculationHistory: calcsList.length,
        warehouseItems: warehouseItemsList.length,
        warehouseItemUnits: warehouseUnitsList.length,
        toolCheckouts: toolCheckoutsList.length,
        asoRecords: asoRecordsList.length,
        travelTrips: travelTripsList.length,
        travelPassengers: travelPassengersList.length,
      },
      data: {
        worksites: worksitesList,
        teams: teamsList,
        workers: workersList,
        attendanceRecords: attendanceList,
        activities: activitiesList,
        productionLogs: productionList,
        occurrences: occurrencesList,
        dailyDiaries: diariesList,
        materials: materialsList,
        stockMovements: movementsList,
        equipment: equipmentList,
        equipmentLogs: equipLogsList,
        calculationHistory: calcsList,
        warehouseItems: warehouseItemsList,
        warehouseItemUnits: warehouseUnitsList,
        toolCheckouts: toolCheckoutsList,
        asoRecords: asoRecordsList,
        travelTrips: travelTripsList,
        travelPassengers: travelPassengersList,
      },
    };

    await logAudit(uid, 'BACKUP_EXPORT', 'backup', null, `Backup completo exportado (${worksitesList.length} obras)`);
    res.json(snapshot);
  } catch (error) {
    handleError(res, error, 'Erro ao exportar backup.');
  }
});

function toSafeDate(value: unknown, fallback?: Date): Date {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return fallback ?? new Date();
}

function toSafeNullableDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = new Date(value as string | number);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const optStr = (fallback = '') =>
  z
    .union([z.string(), z.null(), z.undefined()])
    .transform((v) => (typeof v === 'string' ? v : fallback));

const optNum = (fallback = 0) =>
  z
    .union([z.number(), z.string(), z.null(), z.undefined()])
    .transform((v) => {
      if (v === null || v === undefined || v === '') return fallback;
      const n = Number(v);
      return Number.isFinite(n) ? n : fallback;
    });

const optInt = (fallback = 0) => optNum(fallback).transform((n) => Math.trunc(n));

const optBool = (fallback = false) =>
  z
    .union([z.boolean(), z.null(), z.undefined()])
    .transform((v) => (typeof v === 'boolean' ? v : fallback));

const optNullableInt = () =>
  z
    .union([z.number(), z.string(), z.null(), z.undefined()])
    .transform((v) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Math.trunc(Number(v));
      return Number.isFinite(n) ? n : null;
    });

const backupRestoreSchema = z.object({
  format: z.literal('AVA_CONTROL_BACKUP_V1'),
  data: z.object({
    worksites: z
      .array(
        z.object({
          id: optInt(0),
          code: optStr('OBR'),
          name: z.string().min(1).max(300),
          clientName: optStr(''),
          address: optStr(''),
          city: optStr(''),
          engineerName: optStr(''),
          startDate: optStr(''),
          expectedEndDate: optStr(''),
          budget: optNum(0),
          status: optStr('em_andamento'),
          notes: optStr(''),
          createdAt: z.unknown().optional(),
          updatedAt: z.unknown().optional(),
        })
      )
      .max(200)
      .default([]),
    teams: z
      .array(
        z.object({
          id: optInt(0),
          worksiteId: optInt(0),
          name: z.string().min(1).max(200),
          leaderName: optStr(''),
          specialty: optStr('Geral'),
          active: optBool(true),
          createdAt: z.unknown().optional(),
        })
      )
      .max(1000)
      .default([]),
    workers: z
      .array(
        z.object({
          id: optInt(0),
          worksiteId: optNullableInt(),
          teamId: optNullableInt(),
          fullName: z.string().min(1).max(250),
          role: optStr('Auxiliar'),
          document: optStr(''),
          phone: optStr(''),
          dailyRate: optNum(0),
          hourlyRate: optNum(0),
          hireDate: optStr(''),
          status: optStr('ativo'),
          createdAt: z.unknown().optional(),
        })
      )
      .max(5000)
      .default([]),
    attendanceRecords: z
      .array(
        z.object({
          worksiteId: optInt(0),
          workerId: optInt(0),
          teamId: optNullableInt(),
          date: optStr(''),
          status: optStr('presente'),
          clockIn: optStr('07:00'),
          lunchOut: optStr('11:30'),
          lunchIn: optStr('12:30'),
          clockOut: optStr('17:00'),
          regularHours: optNum(0),
          overtimeHours: optNum(0),
          notes: optStr(''),
          isFinalized: optBool(false),
          createdAt: z.unknown().optional(),
          updatedAt: z.unknown().optional(),
        })
      )
      .max(20000)
      .default([]),
    activities: z
      .array(
        z.object({
          id: optInt(0),
          worksiteId: optInt(0),
          teamId: optNullableInt(),
          code: optStr(''),
          name: z.string().min(1).max(300),
          unit: optStr('un'),
          plannedQty: optNum(0),
          executedQty: optNum(0),
          unitPrice: optNum(0),
          startDate: optStr(''),
          dueDate: optStr(''),
          status: optStr('em_andamento'),
          createdAt: z.unknown().optional(),
        })
      )
      .max(5000)
      .default([]),
    productionLogs: z
      .array(
        z.object({
          worksiteId: optInt(0),
          activityId: optInt(0),
          teamId: optNullableInt(),
          date: optStr(''),
          quantity: optNum(0),
          location: optStr(''),
          workersCount: optInt(1),
          hoursSpent: optNum(8),
          notes: optStr(''),
          isFinalized: optBool(false),
          createdAt: z.unknown().optional(),
        })
      )
      .max(20000)
      .default([]),
    occurrences: z
      .array(
        z.object({
          worksiteId: optInt(0),
          date: optStr(''),
          time: optStr('08:00'),
          category: optStr('outros'),
          severity: optStr('media'),
          title: optStr('Ocorrência'),
          description: optStr(''),
          impactHours: optNum(0),
          actionTaken: optStr(''),
          status: optStr('aberta'),
          isFinalized: optBool(false),
          createdAt: z.unknown().optional(),
        })
      )
      .max(10000)
      .default([]),
    dailyDiaries: z
      .array(
        z.object({
          worksiteId: optInt(0),
          date: optStr(''),
          diaryNumber: optInt(1),
          weatherMorning: optStr('ensolarado'),
          weatherAfternoon: optStr('ensolarado'),
          workCondition: optStr('praticavel'),
          summary: optStr(''),
          executedServices: optStr(''),
          observations: optStr(''),
          presentCountSnapshot: optInt(0),
          totalHoursSnapshot: optNum(0),
          occurrencesCountSnapshot: optInt(0),
          status: optStr('rascunho'),
          finalizedAt: z.unknown().optional(),
          createdAt: z.unknown().optional(),
          updatedAt: z.unknown().optional(),
        })
      )
      .max(5000)
      .default([]),
    materials: z
      .array(
        z.object({
          id: optInt(0),
          worksiteId: optInt(0),
          code: optStr(''),
          name: z.string().min(1).max(300),
          category: optStr('geral'),
          unit: optStr('un'),
          currentStock: optNum(0),
          minStock: optNum(0),
          unitCost: optNum(0),
          supplier: optStr(''),
          createdAt: z.unknown().optional(),
        })
      )
      .max(5000)
      .default([]),
    stockMovements: z
      .array(
        z.object({
          worksiteId: optInt(0),
          materialId: optInt(0),
          date: optStr(''),
          type: optStr('entrada'),
          quantity: optNum(0),
          unitCost: optNum(0),
          documentRef: optStr(''),
          destination: optStr(''),
          notes: optStr(''),
          balanceAfter: optNum(0),
          createdAt: z.unknown().optional(),
        })
      )
      .max(20000)
      .default([]),
    equipment: z
      .array(
        z.object({
          id: optInt(0),
          worksiteId: optInt(0),
          code: optStr(''),
          name: z.string().min(1).max(300),
          category: optStr('proprio'),
          supplier: optStr(''),
          dailyCost: optNum(0),
          hourmeter: optNum(0),
          status: optStr('operacional'),
          lastMaintenanceDate: optStr(''),
          nextMaintenanceDate: optStr(''),
          notes: optStr(''),
          createdAt: z.unknown().optional(),
        })
      )
      .max(5000)
      .default([]),
    equipmentLogs: z
      .array(
        z.object({
          worksiteId: optInt(0),
          equipmentId: optInt(0),
          date: optStr(''),
          operatorName: optStr(''),
          hoursUsed: optNum(0),
          fuelLiters: optNum(0),
          maintenanceNote: optStr(''),
          createdAt: z.unknown().optional(),
        })
      )
      .max(20000)
      .default([]),
    calculationHistory: z
      .array(
        z.object({
          worksiteId: optNullableInt(),
          calcType: optStr('concreto'),
          title: optStr('Cálculo'),
          inputsJson: optStr('{}'),
          resultsJson: optStr('{}'),
          createdAt: z.unknown().optional(),
        })
      )
      .max(5000)
      .default([]),
    warehouseItems: z
      .array(
        z.object({
          id: optInt(0),
          worksiteId: optInt(0),
          name: z.string().min(1).max(300),
          category: optStr('ferramenta_manual'),
          trackingMode: optStr('quantidade'),
          totalQty: optInt(0),
          availableQty: optInt(0),
          minQty: optInt(0),
          unit: optStr('un'),
          requiresReturn: optBool(true),
          notes: optStr(''),
          createdAt: z.unknown().optional(),
        })
      )
      .max(5000)
      .default([]),
    warehouseItemUnits: z
      .array(
        z.object({
          id: optInt(0),
          worksiteId: optInt(0),
          itemId: optInt(0),
          unitCode: optStr('UN-01'),
          serialOrBrand: optStr(''),
          defaultTower: optStr(''),
          condition: optStr('ok'),
          status: optStr('disponivel'),
          lastTower: optStr(''),
          lastWorkerId: optNullableInt(),
          lastDamageNote: optStr(''),
          createdAt: z.unknown().optional(),
        })
      )
      .max(10000)
      .default([]),
    toolCheckouts: z
      .array(
        z.object({
          worksiteId: optInt(0),
          itemId: optInt(0),
          unitId: optNullableInt(),
          workerId: optInt(0),
          tower: optStr('Obra'),
          date: optStr(''),
          quantity: optInt(1),
          returnedQty: optInt(0),
          status: optStr('retirado'),
          returnCondition: optStr(''),
          damageNote: optStr(''),
          notes: optStr(''),
          checkedOutAt: z.unknown().optional(),
          returnedAt: z.unknown().optional(),
        })
      )
      .max(25000)
      .default([]),
    asoRecords: z
      .array(
        z.object({
          worksiteId: z.number().int().positive(),
          workerId: z.number().int().positive().nullable().optional().default(null),
          matricula: z.string().max(60).nullable().optional().default(''),
          workerName: z.string().min(1).max(200),
          cpf: z.string().max(40).nullable().optional().default(''),
          role: z.string().max(120).nullable().optional().default(''),
          sector: z.string().max(120).nullable().optional().default('ATMOSPHERE'),
          admissionDate: z.string().max(20).nullable().optional().default(''),
          examType: z
            .enum(['admissional', 'periodico', 'retorno_trabalho', 'mudanca_funcao', 'demissional'])
            .optional()
            .default('admissional'),
          lastExamDate: z.string().max(20).nullable().optional().default(''),
          validityMonths: z.number().int().min(1).max(60).optional().default(12),
          expirationDate: z.string().max(20).nullable().optional().default(''),
          clinicName: z.string().max(200).nullable().optional().default(''),
          scheduledDate: z.string().max(20).nullable().optional().default(''),
          situation: z.enum(['ativo', 'afastado', 'desligado']).optional().default('ativo'),
          notes: z.string().max(1000).nullable().optional().default(''),
          createdAt: z.string().optional(),
          updatedAt: z.string().optional(),
        })
      )
      .max(5000)
      .default([]),
    travelTrips: z
      .array(
        z.object({
          id: optInt(0),
          worksiteId: optInt(0),
          title: z.string().min(1).max(200),
          tripType: optStr('rotacao_semanal'),
          towers: optStr(''),
          departureDate: optStr(''),
          returnDate: optStr(''),
          absentDates: optStr(''),
          notes: optStr(''),
          mealOverridesJson: optStr('{}'),
          createdAt: z.unknown().optional(),
          updatedAt: z.unknown().optional(),
        })
      )
      .max(2000)
      .default([]),
    travelPassengers: z
      .array(
        z.object({
          tripId: optInt(0),
          worksiteId: optInt(0),
          workerId: optNullableInt(),
          workerName: z.string().min(1).max(200),
          cpf: optStr(''),
          role: optStr(''),
          tower: optStr(''),
          travelStatus: optStr('ida_volta'),
          stayingForFridayDinner: optBool(false),
          notes: optStr(''),
          createdAt: z.unknown().optional(),
        })
      )
      .max(20000)
      .default([]),
  }),
});

apiRouter.post('/backup/restore', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    enforceBackupRestoreRateLimit(uid);
    const parsed = backupRestoreSchema.parse(req.body);
    const payload = parsed.data;

    const result = await db.transaction(async (tx) => {
      // 1. Delete existing operational records strictly scoped to authenticated owner
      await tx.delete(travelPassengers).where(eq(travelPassengers.userUid, uid));
      await tx.delete(travelTrips).where(eq(travelTrips.userUid, uid));
      await tx.delete(asoRecords).where(eq(asoRecords.userUid, uid));
      await tx.delete(toolCheckouts).where(eq(toolCheckouts.userUid, uid));
      await tx.delete(warehouseItemUnits).where(eq(warehouseItemUnits.userUid, uid));
      await tx.delete(warehouseItems).where(eq(warehouseItems.userUid, uid));
      await tx.delete(equipmentLogs).where(eq(equipmentLogs.userUid, uid));
      await tx.delete(equipment).where(eq(equipment.userUid, uid));
      await tx.delete(stockMovements).where(eq(stockMovements.userUid, uid));
      await tx.delete(materials).where(eq(materials.userUid, uid));
      await tx.delete(dailyDiaries).where(eq(dailyDiaries.userUid, uid));
      await tx.delete(occurrences).where(eq(occurrences.userUid, uid));
      await tx.delete(productionLogs).where(eq(productionLogs.userUid, uid));
      await tx.delete(activities).where(eq(activities.userUid, uid));
      await tx.delete(attendanceRecords).where(eq(attendanceRecords.userUid, uid));
      await tx.delete(calculationHistory).where(eq(calculationHistory.userUid, uid));
      await tx.delete(workers).where(eq(workers.userUid, uid));
      await tx.delete(teams).where(eq(teams.userUid, uid));
      await tx.delete(worksites).where(eq(worksites.userUid, uid));

      // 2. Re-insert in strict topological dependency order with server-built FK ID maps
      const worksiteIdMap = new Map<number, number>();
      const teamIdMap = new Map<number, number>();
      const workerIdMap = new Map<number, number>();
      const activityIdMap = new Map<number, number>();
      const materialIdMap = new Map<number, number>();
      const equipmentIdMap = new Map<number, number>();
      const warehouseItemIdMap = new Map<number, number>();
      const warehouseUnitIdMap = new Map<number, number>();
      const travelTripIdMap = new Map<number, number>();

      const counts = {
        worksites: 0,
        teams: 0,
        workers: 0,
        attendanceRecords: 0,
        activities: 0,
        productionLogs: 0,
        occurrences: 0,
        dailyDiaries: 0,
        materials: 0,
        stockMovements: 0,
        equipment: 0,
        equipmentLogs: 0,
        calculationHistory: 0,
        warehouseItems: 0,
        warehouseItemUnits: 0,
        toolCheckouts: 0,
        asoRecords: 0,
        travelTrips: 0,
        travelPassengers: 0,
      };

      for (const row of payload.worksites) {
        const [inserted] = await tx
          .insert(worksites)
          .values({
            userUid: uid,
            code: row.code || 'OBR',
            name: row.name,
            clientName: row.clientName,
            address: row.address,
            city: row.city,
            engineerName: row.engineerName,
            startDate: row.startDate || new Date().toISOString().slice(0, 10),
            expectedEndDate: row.expectedEndDate,
            budget: row.budget,
            status: row.status,
            notes: row.notes,
            createdAt: toSafeDate(row.createdAt),
            updatedAt: toSafeDate(row.updatedAt),
          })
          .returning({ id: worksites.id });
        if (row.id > 0) worksiteIdMap.set(row.id, inserted.id);
        counts.worksites++;
      }

      for (const row of payload.teams) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        if (!newWorksiteId) continue;
        const [inserted] = await tx
          .insert(teams)
          .values({
            userUid: uid,
            worksiteId: newWorksiteId,
            name: row.name,
            leaderName: row.leaderName,
            specialty: row.specialty,
            active: row.active,
            createdAt: toSafeDate(row.createdAt),
          })
          .returning({ id: teams.id });
        if (row.id > 0) teamIdMap.set(row.id, inserted.id);
        counts.teams++;
      }

      for (const row of payload.workers) {
        const newWorksiteId =
          row.worksiteId !== null ? (worksiteIdMap.get(row.worksiteId) ?? null) : null;
        const newTeamId = row.teamId !== null ? (teamIdMap.get(row.teamId) ?? null) : null;
        const [inserted] = await tx
          .insert(workers)
          .values({
            userUid: uid,
            worksiteId: newWorksiteId,
            teamId: newTeamId,
            fullName: row.fullName,
            role: row.role,
            document: row.document,
            phone: row.phone,
            dailyRate: row.dailyRate,
            hourlyRate: row.hourlyRate,
            hireDate: row.hireDate,
            status: row.status,
            createdAt: toSafeDate(row.createdAt),
          })
          .returning({ id: workers.id });
        if (row.id > 0) workerIdMap.set(row.id, inserted.id);
        counts.workers++;
      }

      for (const row of payload.activities) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        if (!newWorksiteId) continue;
        const newTeamId = row.teamId !== null ? (teamIdMap.get(row.teamId) ?? null) : null;
        const [inserted] = await tx
          .insert(activities)
          .values({
            userUid: uid,
            worksiteId: newWorksiteId,
            teamId: newTeamId,
            code: row.code,
            name: row.name,
            unit: row.unit,
            plannedQty: row.plannedQty,
            executedQty: row.executedQty,
            unitPrice: row.unitPrice,
            startDate: row.startDate,
            dueDate: row.dueDate,
            status: row.status,
            createdAt: toSafeDate(row.createdAt),
          })
          .returning({ id: activities.id });
        if (row.id > 0) activityIdMap.set(row.id, inserted.id);
        counts.activities++;
      }

      for (const row of payload.materials) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        if (!newWorksiteId) continue;
        const [inserted] = await tx
          .insert(materials)
          .values({
            userUid: uid,
            worksiteId: newWorksiteId,
            code: row.code,
            name: row.name,
            category: row.category,
            unit: row.unit,
            currentStock: row.currentStock,
            minStock: row.minStock,
            unitCost: row.unitCost,
            supplier: row.supplier,
            createdAt: toSafeDate(row.createdAt),
          })
          .returning({ id: materials.id });
        if (row.id > 0) materialIdMap.set(row.id, inserted.id);
        counts.materials++;
      }

      for (const row of payload.equipment) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        if (!newWorksiteId) continue;
        const [inserted] = await tx
          .insert(equipment)
          .values({
            userUid: uid,
            worksiteId: newWorksiteId,
            code: row.code,
            name: row.name,
            category: row.category,
            supplier: row.supplier,
            dailyCost: row.dailyCost,
            hourmeter: row.hourmeter,
            status: row.status,
            lastMaintenanceDate: row.lastMaintenanceDate,
            nextMaintenanceDate: row.nextMaintenanceDate,
            notes: row.notes,
            createdAt: toSafeDate(row.createdAt),
          })
          .returning({ id: equipment.id });
        if (row.id > 0) equipmentIdMap.set(row.id, inserted.id);
        counts.equipment++;
      }

      for (const row of payload.warehouseItems) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        if (!newWorksiteId) continue;
        const [inserted] = await tx
          .insert(warehouseItems)
          .values({
            userUid: uid,
            worksiteId: newWorksiteId,
            name: row.name,
            category: row.category,
            trackingMode: row.trackingMode,
            totalQty: Math.max(0, row.totalQty),
            availableQty: Math.max(0, row.availableQty),
            minQty: Math.max(0, row.minQty),
            unit: row.unit,
            requiresReturn: row.requiresReturn,
            notes: row.notes,
            createdAt: toSafeDate(row.createdAt),
          })
          .returning({ id: warehouseItems.id });
        if (row.id > 0) warehouseItemIdMap.set(row.id, inserted.id);
        counts.warehouseItems++;
      }

      for (const row of payload.warehouseItemUnits) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        const newItemId = warehouseItemIdMap.get(row.itemId);
        if (!newWorksiteId || !newItemId) continue;
        const newLastWorkerId =
          row.lastWorkerId !== null ? (workerIdMap.get(row.lastWorkerId) ?? null) : null;
        const [inserted] = await tx
          .insert(warehouseItemUnits)
          .values({
            userUid: uid,
            worksiteId: newWorksiteId,
            itemId: newItemId,
            unitCode: row.unitCode,
            serialOrBrand: row.serialOrBrand,
            defaultTower: row.defaultTower,
            condition: row.condition,
            status: row.status,
            lastTower: row.lastTower,
            lastWorkerId: newLastWorkerId,
            lastDamageNote: row.lastDamageNote,
            createdAt: toSafeDate(row.createdAt),
          })
          .returning({ id: warehouseItemUnits.id });
        if (row.id > 0) warehouseUnitIdMap.set(row.id, inserted.id);
        counts.warehouseItemUnits++;
      }

      for (const row of payload.attendanceRecords) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        const newWorkerId = workerIdMap.get(row.workerId);
        if (!newWorksiteId || !newWorkerId) continue;
        const newTeamId = row.teamId !== null ? (teamIdMap.get(row.teamId) ?? null) : null;
        await tx.insert(attendanceRecords).values({
          userUid: uid,
          worksiteId: newWorksiteId,
          workerId: newWorkerId,
          teamId: newTeamId,
          date: row.date,
          status: row.status,
          clockIn: row.clockIn,
          lunchOut: row.lunchOut,
          lunchIn: row.lunchIn,
          clockOut: row.clockOut,
          regularHours: row.regularHours,
          overtimeHours: row.overtimeHours,
          notes: row.notes,
          isFinalized: row.isFinalized,
          clientMutationId: null,
          createdAt: toSafeDate(row.createdAt),
          updatedAt: toSafeDate(row.updatedAt),
        });
        counts.attendanceRecords++;
      }

      for (const row of payload.productionLogs) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        const newActivityId = activityIdMap.get(row.activityId);
        if (!newWorksiteId || !newActivityId) continue;
        const newTeamId = row.teamId !== null ? (teamIdMap.get(row.teamId) ?? null) : null;
        await tx.insert(productionLogs).values({
          userUid: uid,
          worksiteId: newWorksiteId,
          activityId: newActivityId,
          teamId: newTeamId,
          date: row.date,
          quantity: row.quantity,
          location: row.location,
          workersCount: row.workersCount,
          hoursSpent: row.hoursSpent,
          notes: row.notes,
          isFinalized: row.isFinalized,
          clientMutationId: null,
          createdAt: toSafeDate(row.createdAt),
        });
        counts.productionLogs++;
      }

      for (const row of payload.occurrences) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        if (!newWorksiteId) continue;
        await tx.insert(occurrences).values({
          userUid: uid,
          worksiteId: newWorksiteId,
          date: row.date,
          time: row.time,
          category: row.category,
          severity: row.severity,
          title: row.title,
          description: row.description,
          impactHours: row.impactHours,
          actionTaken: row.actionTaken,
          status: row.status,
          isFinalized: row.isFinalized,
          clientMutationId: null,
          createdAt: toSafeDate(row.createdAt),
        });
        counts.occurrences++;
      }

      for (const row of payload.dailyDiaries) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        if (!newWorksiteId) continue;
        await tx.insert(dailyDiaries).values({
          userUid: uid,
          worksiteId: newWorksiteId,
          date: row.date,
          diaryNumber: row.diaryNumber,
          weatherMorning: row.weatherMorning,
          weatherAfternoon: row.weatherAfternoon,
          workCondition: row.workCondition,
          summary: row.summary,
          executedServices: row.executedServices,
          observations: row.observations,
          presentCountSnapshot: row.presentCountSnapshot,
          totalHoursSnapshot: row.totalHoursSnapshot,
          occurrencesCountSnapshot: row.occurrencesCountSnapshot,
          status: row.status,
          finalizedAt: toSafeNullableDate(row.finalizedAt),
          clientMutationId: null,
          createdAt: toSafeDate(row.createdAt),
          updatedAt: toSafeDate(row.updatedAt),
        });
        counts.dailyDiaries++;
      }

      for (const row of payload.stockMovements) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        const newMaterialId = materialIdMap.get(row.materialId);
        if (!newWorksiteId || !newMaterialId) continue;
        await tx.insert(stockMovements).values({
          userUid: uid,
          worksiteId: newWorksiteId,
          materialId: newMaterialId,
          date: row.date,
          type: row.type,
          quantity: row.quantity,
          unitCost: row.unitCost,
          documentRef: row.documentRef,
          destination: row.destination,
          notes: row.notes,
          balanceAfter: row.balanceAfter,
          clientMutationId: null,
          createdAt: toSafeDate(row.createdAt),
        });
        counts.stockMovements++;
      }

      for (const row of payload.equipmentLogs) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        const newEquipmentId = equipmentIdMap.get(row.equipmentId);
        if (!newWorksiteId || !newEquipmentId) continue;
        await tx.insert(equipmentLogs).values({
          userUid: uid,
          worksiteId: newWorksiteId,
          equipmentId: newEquipmentId,
          date: row.date,
          operatorName: row.operatorName,
          hoursUsed: row.hoursUsed,
          fuelLiters: row.fuelLiters,
          maintenanceNote: row.maintenanceNote,
          clientMutationId: null,
          createdAt: toSafeDate(row.createdAt),
        });
        counts.equipmentLogs++;
      }

      for (const row of payload.calculationHistory) {
        const newWorksiteId =
          row.worksiteId !== null ? (worksiteIdMap.get(row.worksiteId) ?? null) : null;
        await tx.insert(calculationHistory).values({
          userUid: uid,
          worksiteId: newWorksiteId,
          calcType: row.calcType,
          title: row.title,
          inputsJson: row.inputsJson,
          resultsJson: row.resultsJson,
          createdAt: toSafeDate(row.createdAt),
        });
        counts.calculationHistory++;
      }

      for (const row of payload.toolCheckouts) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        const newItemId = warehouseItemIdMap.get(row.itemId);
        const newWorkerId = workerIdMap.get(row.workerId);
        if (!newWorksiteId || !newItemId || !newWorkerId) continue;
        const newUnitId = row.unitId !== null ? (warehouseUnitIdMap.get(row.unitId) ?? null) : null;
        await tx.insert(toolCheckouts).values({
          userUid: uid,
          worksiteId: newWorksiteId,
          itemId: newItemId,
          unitId: newUnitId,
          workerId: newWorkerId,
          tower: row.tower,
          date: row.date,
          quantity: Math.max(1, row.quantity),
          returnedQty: Math.max(0, row.returnedQty),
          status: row.status,
          returnCondition: row.returnCondition,
          damageNote: row.damageNote,
          notes: row.notes,
          checkedOutAt: toSafeDate(row.checkedOutAt),
          returnedAt: toSafeNullableDate(row.returnedAt),
          clientMutationId: null,
        });
        counts.toolCheckouts++;
      }

      for (const row of payload.asoRecords) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        if (!newWorksiteId) continue;
        const newWorkerId = row.workerId !== null ? (workerIdMap.get(row.workerId) ?? null) : null;
        await tx.insert(asoRecords).values({
          userUid: uid,
          worksiteId: newWorksiteId,
          workerId: newWorkerId,
          matricula: row.matricula || '',
          workerName: row.workerName,
          cpf: row.cpf || '',
          role: row.role || '',
          sector: row.sector || 'ATMOSPHERE',
          admissionDate: row.admissionDate || '',
          examType: row.examType,
          lastExamDate: row.lastExamDate || '',
          validityMonths: row.validityMonths,
          expirationDate: row.expirationDate || '',
          clinicName: row.clinicName || '',
          scheduledDate: row.scheduledDate || '',
          situation: row.situation,
          notes: row.notes || '',
          createdAt: toSafeDate(row.createdAt),
          updatedAt: toSafeDate(row.updatedAt),
        });
        counts.asoRecords++;
      }

      for (const row of payload.travelTrips) {
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        if (!newWorksiteId) continue;
        const [inserted] = await tx
          .insert(travelTrips)
          .values({
            userUid: uid,
            worksiteId: newWorksiteId,
            title: row.title,
            tripType: row.tripType,
            towers: row.towers,
            departureDate: row.departureDate || new Date().toISOString().slice(0, 10),
            returnDate: row.returnDate || new Date().toISOString().slice(0, 10),
            absentDates: row.absentDates,
            notes: row.notes,
            mealOverridesJson: row.mealOverridesJson || '{}',
            createdAt: toSafeDate(row.createdAt),
            updatedAt: toSafeDate(row.updatedAt),
          })
          .returning({ id: travelTrips.id });
        if (row.id > 0) travelTripIdMap.set(row.id, inserted.id);
        counts.travelTrips++;
      }

      for (const row of payload.travelPassengers) {
        const newTripId = travelTripIdMap.get(row.tripId);
        const newWorksiteId = worksiteIdMap.get(row.worksiteId);
        if (!newTripId || !newWorksiteId) continue;
        const newWorkerId = row.workerId !== null ? (workerIdMap.get(row.workerId) ?? null) : null;
        await tx.insert(travelPassengers).values({
          userUid: uid,
          tripId: newTripId,
          worksiteId: newWorksiteId,
          workerId: newWorkerId,
          workerName: row.workerName,
          cpf: row.cpf,
          role: row.role,
          tower: row.tower,
          travelStatus: row.travelStatus,
          stayingForFridayDinner: row.stayingForFridayDinner,
          notes: row.notes,
          createdAt: toSafeDate(row.createdAt),
        });
        counts.travelPassengers++;
      }

      // 3. Mark one-time warehouse reconciliation scripts as applied for restored worksites
      // so the exact restored inventory snapshot is preserved intact on next bootstrap.
      if (counts.warehouseItems > 0) {
        for (const newWorksiteId of worksiteIdMap.values()) {
          await tx.insert(auditLogs).values([
            {
              userUid: uid,
              action: FULL_RECOUNT_ACTION,
              entityType: 'worksite',
              entityId: newWorksiteId,
              summary: 'Inventário restaurado via backup integral (preservado sem sobrescrita).',
            },
            {
              userUid: uid,
              action: EXTENSAO_FIX_ACTION,
              entityType: 'worksite',
              entityId: newWorksiteId,
              summary: 'Contagem de extensões preservada a partir do backup restaurado.',
            },
          ]);
        }
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: 'BACKUP_RESTORE',
        entityType: 'backup',
        entityId: null,
        summary: `Backup completo restaurado: ${counts.worksites} obra(s), ${counts.workers} funcionário(s), ${counts.warehouseItems} item(ns) no almoxarifado, ${counts.asoRecords} ASO(s).`,
      });

      return {
        counts,
        idMaps: {
          worksites: Object.fromEntries(worksiteIdMap.entries()),
          warehouseItems: Object.fromEntries(warehouseItemIdMap.entries()),
        },
      };
    });

    res.json({ ok: true, ...result });
  } catch (error) {
    handleError(res, error, 'Erro ao restaurar backup.');
  }
});

// ============================================================
// CONTROLE DE ASO (ATESTADO DE SAÚDE OCUPACIONAL)
// ============================================================

const isoDateOptional = z
  .string()
  .trim()
  .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Use formato YYYY-MM-DD')
  .optional()
  .default('');

const ASO_EXAM_TYPES = [
  'admissional',
  'periodico',
  'retorno_trabalho',
  'mudanca_funcao',
  'demissional',
] as const;

const asoCreateSchema = z.object({
  worksiteId: z.number().int().positive(),
  workerId: z.number().int().positive().nullable().optional().default(null),
  matricula: z.string().trim().max(60).optional().default(''),
  workerName: z.string().trim().min(2).max(200),
  cpf: z.string().trim().max(40).optional().default(''),
  role: z.string().trim().max(120).optional().default(''),
  sector: z.string().trim().max(120).optional().default('ATMOSPHERE'),
  admissionDate: isoDateOptional,
  examType: z.enum(ASO_EXAM_TYPES).optional().default('admissional'),
  lastExamDate: isoDateOptional,
  validityMonths: z.number().int().min(1).max(60).optional().default(12),
  expirationDate: isoDateOptional,
  clinicName: z.string().trim().max(200).optional().default(''),
  scheduledDate: isoDateOptional,
  situation: z.enum(['ativo', 'afastado', 'desligado']).optional().default('ativo'),
  notes: z.string().trim().max(1000).optional().default(''),
});

const asoRenewSchema = z.object({
  examType: z.enum(ASO_EXAM_TYPES).optional().default('periodico'),
  lastExamDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data do exame inválida'),
  validityMonths: z.number().int().min(1).max(60).optional().default(12),
  clinicName: z.string().trim().max(200).optional().default(''),
  notes: z.string().trim().max(1000).optional().default(''),
});

const asoSyncCadastroSchema = z.object({
  worksiteId: z.number().int().positive(),
  entries: z
    .array(
      z.object({
        matricula: z.string().trim().max(60).optional().default(''),
        workerName: z.string().trim().min(2).max(200),
        cpf: z.string().trim().max(40).optional().default(''),
        role: z.string().trim().max(120).optional().default(''),
        sector: z.string().trim().max(120).optional().default('ATMOSPHERE'),
        admissionDate: isoDateOptional,
        examType: z.enum(ASO_EXAM_TYPES).optional(),
        lastExamDate: isoDateOptional,
        validityMonths: z.number().int().min(1).max(60).optional(),
        expirationDate: isoDateOptional,
        clinicName: z.string().trim().max(200).optional().default(''),
        situation: z.enum(['ativo', 'afastado', 'desligado']).optional().default('ativo'),
        notes: z.string().trim().max(1000).optional().default(''),
      })
    )
    .min(1)
    .max(500),
});

function addMonthsServerISO(isoDate: string, months: number): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  const expectedMonth = ((m - 1 + months) % 12 + 12) % 12;
  if (dt.getUTCMonth() !== expectedMonth) dt.setUTCDate(0);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function normPersonKey(name: string): string {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normCpfDigits(cpf: string): string {
  return (cpf || '').replace(/\D/g, '');
}

apiRouter.post('/aso', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const body = asoCreateSchema.parse(req.body);

    const [site] = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(and(eq(worksites.id, body.worksiteId), eq(worksites.userUid, uid)))
      .limit(1);
    if (!site) throw new AppError(404, 'Obra não encontrada.');

    let verifiedWorkerId: number | null = null;
    if (body.workerId) {
      const [wk] = await db
        .select({ id: workers.id })
        .from(workers)
        .where(and(eq(workers.id, body.workerId), eq(workers.userUid, uid)))
        .limit(1);
      if (wk) verifiedWorkerId = wk.id;
    }

    const baseExamDate = body.lastExamDate || body.admissionDate || '';
    const computedExp =
      body.expirationDate || (baseExamDate ? addMonthsServerISO(baseExamDate, body.validityMonths) : '');

    const [created] = await db
      .insert(asoRecords)
      .values({
        userUid: uid,
        worksiteId: body.worksiteId,
        workerId: verifiedWorkerId,
        matricula: body.matricula,
        workerName: body.workerName,
        cpf: body.cpf,
        role: body.role,
        sector: body.sector,
        admissionDate: body.admissionDate,
        examType: body.examType,
        lastExamDate: baseExamDate,
        validityMonths: body.validityMonths,
        expirationDate: computedExp,
        clinicName: body.clinicName,
        scheduledDate: body.scheduledDate,
        situation: body.situation,
        notes: body.notes,
      })
      .returning();

    if (verifiedWorkerId && body.admissionDate) {
      await db
        .update(workers)
        .set({ hireDate: body.admissionDate })
        .where(and(eq(workers.userUid, uid), eq(workers.id, verifiedWorkerId)));
    }

    await logAudit(uid, 'ASO_CREATE', 'aso', created.id, `ASO cadastrado para ${created.workerName}`);
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao cadastrar registro de ASO.');
  }
});

apiRouter.patch('/aso/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const body = parsePartialPatch(asoCreateSchema.omit({ worksiteId: true }), req.body);

    const [existing] = await db
      .select()
      .from(asoRecords)
      .where(and(eq(asoRecords.id, id), eq(asoRecords.userUid, uid)))
      .limit(1);
    if (!existing) throw new AppError(404, 'Registro de ASO não encontrado.');

    const nextLastExam =
      body.lastExamDate !== undefined ? body.lastExamDate : existing.lastExamDate || '';
    const nextAdmission =
      body.admissionDate !== undefined ? body.admissionDate : existing.admissionDate || '';
    const nextValidity =
      body.validityMonths !== undefined ? body.validityMonths : existing.validityMonths || 12;

    let nextExpiration =
      body.expirationDate !== undefined ? body.expirationDate : existing.expirationDate || '';
    if (
      body.expirationDate === undefined &&
      (body.lastExamDate !== undefined ||
        body.validityMonths !== undefined ||
        (body.admissionDate !== undefined && !existing.lastExamDate))
    ) {
      const base = nextLastExam || nextAdmission;
      nextExpiration = base ? addMonthsServerISO(base, nextValidity) : '';
    }

    const [updated] = await db
      .update(asoRecords)
      .set({
        ...(body.matricula !== undefined ? { matricula: body.matricula } : {}),
        ...(body.workerName !== undefined ? { workerName: body.workerName } : {}),
        ...(body.cpf !== undefined ? { cpf: body.cpf } : {}),
        ...(body.role !== undefined ? { role: body.role } : {}),
        ...(body.sector !== undefined ? { sector: body.sector } : {}),
        ...(body.admissionDate !== undefined ? { admissionDate: body.admissionDate } : {}),
        ...(body.examType !== undefined ? { examType: body.examType } : {}),
        ...(body.lastExamDate !== undefined ? { lastExamDate: body.lastExamDate } : {}),
        ...(body.validityMonths !== undefined ? { validityMonths: body.validityMonths } : {}),
        expirationDate: nextExpiration,
        ...(body.clinicName !== undefined ? { clinicName: body.clinicName } : {}),
        ...(body.scheduledDate !== undefined ? { scheduledDate: body.scheduledDate } : {}),
        ...(body.situation !== undefined ? { situation: body.situation } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(asoRecords.id, id), eq(asoRecords.userUid, uid)))
      .returning();

    if (updated?.workerId && body.admissionDate !== undefined) {
      await db
        .update(workers)
        .set({ hireDate: body.admissionDate || '' })
        .where(and(eq(workers.userUid, uid), eq(workers.id, updated.workerId)));
    }

    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar registro de ASO.');
  }
});

apiRouter.post('/aso/:id/renew', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const body = asoRenewSchema.parse(req.body);

    const [existing] = await db
      .select()
      .from(asoRecords)
      .where(and(eq(asoRecords.id, id), eq(asoRecords.userUid, uid)))
      .limit(1);
    if (!existing) throw new AppError(404, 'Registro de ASO não encontrado.');

    const nextExpiration = addMonthsServerISO(body.lastExamDate, body.validityMonths);
    const [updated] = await db
      .update(asoRecords)
      .set({
        examType: body.examType,
        lastExamDate: body.lastExamDate,
        validityMonths: body.validityMonths,
        expirationDate: nextExpiration,
        clinicName: body.clinicName || existing.clinicName || '',
        scheduledDate: '',
        notes: body.notes || existing.notes || '',
        updatedAt: new Date(),
      })
      .where(and(eq(asoRecords.id, id), eq(asoRecords.userUid, uid)))
      .returning();

    await logAudit(
      uid,
      'ASO_RENEW',
      'aso',
      updated.id,
      `ASO renovado (${body.examType}) para ${updated.workerName} — válido até ${nextExpiration}`
    );
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao renovar ASO.');
  }
});

apiRouter.delete('/aso/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const [deleted] = await db
      .delete(asoRecords)
      .where(and(eq(asoRecords.id, id), eq(asoRecords.userUid, uid)))
      .returning({ id: asoRecords.id, workerName: asoRecords.workerName });
    if (!deleted) throw new AppError(404, 'Registro de ASO não encontrado.');
    await logAudit(uid, 'ASO_DELETE', 'aso', deleted.id, `Registro de ASO removido: ${deleted.workerName}`);
    res.json({ ok: true });
  } catch (error) {
    handleError(res, error, 'Erro ao excluir registro de ASO.');
  }
});

apiRouter.post('/aso/sync-cadastro', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const body = asoSyncCadastroSchema.parse(req.body);

    const [site] = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(and(eq(worksites.id, body.worksiteId), eq(worksites.userUid, uid)))
      .limit(1);
    if (!site) throw new AppError(404, 'Obra não encontrada.');

    const result = await db.transaction(async (tx) => {
      const existingAso = await tx
        .select()
        .from(asoRecords)
        .where(and(eq(asoRecords.userUid, uid), eq(asoRecords.worksiteId, body.worksiteId)));

      const existingWorkers = await tx
        .select({ id: workers.id, fullName: workers.fullName })
        .from(workers)
        .where(eq(workers.userUid, uid));

      const workerByName = new Map<string, number>();
      for (const w of existingWorkers) {
        workerByName.set(normPersonKey(w.fullName), w.id);
      }

      const asoByCpf = new Map<string, (typeof existingAso)[number]>();
      const asoByName = new Map<string, (typeof existingAso)[number]>();
      for (const rec of existingAso) {
        const digits = normCpfDigits(rec.cpf || '');
        if (digits.length === 11) asoByCpf.set(digits, rec);
        asoByName.set(normPersonKey(rec.workerName), rec);
      }

      let created = 0;
      let updated = 0;

      for (const entry of body.entries) {
        const nameKey = normPersonKey(entry.workerName);
        const cpfDigits = normCpfDigits(entry.cpf || '');
        const match =
          (cpfDigits.length === 11 ? asoByCpf.get(cpfDigits) : undefined) || asoByName.get(nameKey);
        const linkedWorkerId = workerByName.get(nameKey) ?? null;
        const validity = entry.validityMonths ?? 12;

        if (match) {
          const nextAdmission = entry.admissionDate || match.admissionDate || '';
          const nextLastExam = entry.lastExamDate || match.lastExamDate || nextAdmission;
          const nextExpiration =
            entry.expirationDate ||
            (entry.lastExamDate
              ? addMonthsServerISO(entry.lastExamDate, validity)
              : match.expirationDate || (nextLastExam ? addMonthsServerISO(nextLastExam, match.validityMonths || 12) : ''));

          const [upd] = await tx
            .update(asoRecords)
            .set({
              workerId: match.workerId ?? linkedWorkerId,
              matricula: entry.matricula || match.matricula || '',
              cpf: entry.cpf || match.cpf || '',
              role: entry.role || match.role || '',
              sector: entry.sector || match.sector || 'ATMOSPHERE',
              admissionDate: nextAdmission,
              ...(entry.examType ? { examType: entry.examType } : {}),
              lastExamDate: nextLastExam,
              ...(entry.validityMonths ? { validityMonths: entry.validityMonths } : {}),
              expirationDate: nextExpiration,
              clinicName: entry.clinicName || match.clinicName || '',
              situation: entry.situation || match.situation,
              updatedAt: new Date(),
            })
            .where(and(eq(asoRecords.id, match.id), eq(asoRecords.userUid, uid)))
            .returning();

          if (upd) {
            if (cpfDigits.length === 11) asoByCpf.set(cpfDigits, upd);
            asoByName.set(nameKey, upd);
          }
          updated++;
        } else {
          const lastExam = entry.lastExamDate || entry.admissionDate || '';
          const expDate =
            entry.expirationDate || (lastExam ? addMonthsServerISO(lastExam, validity) : '');

          const [ins] = await tx
            .insert(asoRecords)
            .values({
              userUid: uid,
              worksiteId: body.worksiteId,
              workerId: linkedWorkerId,
              matricula: entry.matricula || '',
              workerName: entry.workerName,
              cpf: entry.cpf || '',
              role: entry.role || '',
              sector: entry.sector || 'ATMOSPHERE',
              admissionDate: entry.admissionDate || '',
              examType: entry.examType || 'admissional',
              lastExamDate: lastExam,
              validityMonths: validity,
              expirationDate: expDate,
              clinicName: entry.clinicName || '',
              scheduledDate: '',
              situation: entry.situation || 'ativo',
              notes: entry.notes || '',
            })
            .returning();

          if (ins) {
            if (cpfDigits.length === 11) asoByCpf.set(cpfDigits, ins);
            asoByName.set(nameKey, ins);
          }
          created++;
        }
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: 'ASO_SYNC_CADASTRO',
        entityType: 'aso',
        entityId: body.worksiteId,
        summary: `Controle de ASO sincronizado: ${created} novo(s), ${updated} atualizado(s).`,
      });

      return { created, updated };
    });

    res.json({ ok: true, ...result });
  } catch (error) {
    handleError(res, error, 'Erro ao sincronizar cadastro de ASO.');
  }
});

// ============================================================
// VIAGENS POR TORRE & ALIMENTAÇÃO DE FIM DE SEMANA
// ============================================================

const TRAVEL_INITIAL_SEED_ACTION = 'TRAVEL_INITIAL_SEED_DEC2026';

const TRAVEL_TRIP_TYPES = ['rotacao_semanal', 'recesso', 'extra'] as const;
const TRAVEL_PASSENGER_STATUSES = ['ida_volta', 'volta', 'ida', 'nao_informado'] as const;

const travelPassengerInputSchema = z.object({
  workerId: z.number().int().positive().nullable().optional().default(null),
  workerName: z.string().trim().min(2).max(200),
  cpf: z.string().trim().max(40).optional().default(''),
  role: z.string().trim().max(120).optional().default(''),
  tower: z.string().trim().max(80).optional().default(''),
  travelStatus: z.enum(TRAVEL_PASSENGER_STATUSES).optional().default('ida_volta'),
  stayingForFridayDinner: z.boolean().optional().default(false),
  notes: z.string().trim().max(500).optional().default(''),
});

const travelTripCreateSchema = z.object({
  worksiteId: z.number().int().positive(),
  title: z.string().trim().min(2).max(200),
  tripType: z.enum(TRAVEL_TRIP_TYPES).optional().default('rotacao_semanal'),
  towers: z.string().trim().max(200).optional().default(''),
  departureDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data de saída inválida'),
  returnDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data de retorno inválida'),
  absentDates: z.string().trim().max(1000).optional().default(''),
  notes: z.string().trim().max(1500).optional().default(''),
  mealOverridesJson: z.string().max(10000).optional().default('{}'),
  passengers: z.array(travelPassengerInputSchema).max(500).optional().default([]),
});

const travelTripUpdateSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  tripType: z.enum(TRAVEL_TRIP_TYPES).optional(),
  towers: z.string().trim().max(200).optional(),
  departureDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  returnDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  absentDates: z.string().trim().max(1000).optional(),
  notes: z.string().trim().max(1500).optional(),
  mealOverridesJson: z.string().max(10000).optional(),
});

const travelPassengerUpdateSchema = z.object({
  travelStatus: z.enum(TRAVEL_PASSENGER_STATUSES).optional(),
  stayingForFridayDinner: z.boolean().optional(),
  cpf: z.string().trim().max(40).optional(),
  tower: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(500).optional(),
});

async function seedInitialTravelsForWorksite(uid: string, worksiteId: number) {
  return await db.transaction(async (tx) => {
    const existingTrips = await tx
      .select()
      .from(travelTrips)
      .where(and(eq(travelTrips.userUid, uid), eq(travelTrips.worksiteId, worksiteId)));

    const siteWorkers = await tx
      .select()
      .from(workers)
      .where(and(eq(workers.userUid, uid), eq(workers.worksiteId, worksiteId)));

    const allUserWorkers =
      siteWorkers.length > 0
        ? siteWorkers
        : await tx.select().from(workers).where(eq(workers.userUid, uid));

    const siteTeams = await tx
      .select()
      .from(teams)
      .where(and(eq(teams.userUid, uid), eq(teams.worksiteId, worksiteId)));
    const teamMap = new Map(siteTeams.map((t) => [t.id, t]));
    const workerMap = new Map(allUserWorkers.map((w) => [w.id, w]));

    const siteAso = await tx
      .select({ workerId: asoRecords.workerId, workerName: asoRecords.workerName, cpf: asoRecords.cpf })
      .from(asoRecords)
      .where(and(eq(asoRecords.userUid, uid), eq(asoRecords.worksiteId, worksiteId)));
    const cpfByWorkerId = new Map<number, string>();
    const cpfByNormName = new Map<string, string>();
    for (const a of siteAso) {
      if (a.cpf) {
        if (a.workerId) cpfByWorkerId.set(a.workerId, a.cpf);
        cpfByNormName.set(normPersonKey(a.workerName), a.cpf);
      }
    }

    let createdTrips = 0;
    let createdPassengers = 0;

    // 1. Viagem da Semana — Torres G e H (saída sexta 11/12/2026, ausentes sábado 12/12/2026)
    const hasDec11Trip = existingTrips.some(
      (t) => t.departureDate === '2026-12-11' && /g\s*e\s*h|viagem da semana/i.test(`${t.title} ${t.towers}`)
    );

    if (!hasDec11Trip) {
      const [dec11Trip] = await tx
        .insert(travelTrips)
        .values({
          userUid: uid,
          worksiteId,
          title: 'Viagem da Semana — Torres G e H',
          tripType: 'rotacao_semanal',
          towers: 'Torres G e H',
          departureDate: '2026-12-11',
          returnDate: '2026-12-13',
          absentDates: '2026-12-12',
          notes:
            '41 funcionários com indicação 1 na planilha (sexta 11/12 jornada reduzida até 16h para embarque; ausentes sábado 12/12). Antônio Neto Gomes Silva foi retirado conforme solicitado.',
          mealOverridesJson: JSON.stringify({
            noDinnerExtraCount: 10,
            mealNotes: 'Dos colaboradores que ficam no alojamento, 10 não jantam.',
          }),
        })
        .returning();

      createdTrips++;

      const passengerRows = WEEK_DEC11_TRAVEL_LIST.map((entry) => {
        const matchedId = findMatchingWorkerId(entry.workerName, allUserWorkers);
        const wk = matchedId ? workerMap.get(matchedId) : undefined;
        const tm = wk?.teamId ? teamMap.get(wk.teamId) : undefined;
        const towerLabel = tm ? extractTeamTower(tm) : 'Torre G / H';
        const cpfResolved =
          entry.cpf ||
          (matchedId ? cpfByWorkerId.get(matchedId) : undefined) ||
          cpfByNormName.get(normPersonKey(entry.workerName)) ||
          '';

        return {
          userUid: uid,
          tripId: dec11Trip.id,
          worksiteId,
          workerId: matchedId,
          workerName: entry.workerName,
          cpf: cpfResolved,
          role: wk?.role || '',
          tower: towerLabel,
          travelStatus: entry.travelStatus,
          stayingForFridayDinner: false,
          notes: '',
        };
      });

      if (passengerRows.length > 0) {
        await tx.insert(travelPassengers).values(passengerRows);
        createdPassengers += passengerRows.length;
      }
    }

    // 2. Recesso de Fim de Ano (saída 18/12/2026, retorno 04/01/2027 — todas as torres)
    const hasRecessoTrip = existingTrips.some(
      (t) => t.departureDate === '2026-12-18' && t.tripType === 'recesso'
    );

    if (!hasRecessoTrip) {
      const recessoAbsentDates: string[] = [];
      const startDt = new Date(Date.UTC(2026, 11, 19)); // 2026-12-19
      const endDt = new Date(Date.UTC(2027, 0, 3)); // 2027-01-03
      for (let dt = new Date(startDt); dt <= endDt; dt.setUTCDate(dt.getUTCDate() + 1)) {
        recessoAbsentDates.push(dt.toISOString().slice(0, 10));
      }

      const [recessoTrip] = await tx
        .insert(travelTrips)
        .values({
          userUid: uid,
          worksiteId,
          title: 'Recesso de Fim de Ano — Todas as Equipes',
          tripType: 'recesso',
          towers: 'Todas as Torres',
          departureDate: '2026-12-18',
          returnDate: '2027-01-04',
          absentDates: recessoAbsentDates.join(','),
          notes:
            'Parada geral para recesso de fim de ano. Saída em 18/12/2026 (sexta-feira — expediente reduzido até 16h) e retorno em 04/01/2027.',
          mealOverridesJson: '{}',
        })
        .returning();

      createdTrips++;

      const activeWorkers = allUserWorkers
        .filter((w) => w.status === 'ativo' && findMatchingDec2026RosterEntry(w.fullName) !== null)
        .sort((a, b) => a.fullName.localeCompare(b.fullName, 'pt-BR', { sensitivity: 'base' }));

      if (activeWorkers.length > 0) {
        const recessoPassengers = activeWorkers.map((wk) => {
          const tm = wk.teamId ? teamMap.get(wk.teamId) : undefined;
          const towerLabel = tm ? extractTeamTower(tm) : 'Obra Geral';
          const docDigits = normCpfDigits(wk.document || '');
          const cpfResolved =
            cpfByWorkerId.get(wk.id) ||
            cpfByNormName.get(normPersonKey(wk.fullName)) ||
            (docDigits.length === 11 ? formatCpf(docDigits) : '');
          return {
            userUid: uid,
            tripId: recessoTrip.id,
            worksiteId,
            workerId: wk.id,
            workerName: wk.fullName,
            cpf: cpfResolved,
            role: wk.role,
            tower: towerLabel,
            travelStatus: 'ida_volta' as const,
            stayingForFridayDinner: false,
            notes: '',
          };
        });
        await tx.insert(travelPassengers).values(recessoPassengers);
        createdPassengers += recessoPassengers.length;
      }
    }

    await tx.insert(auditLogs).values({
      userUid: uid,
      action: TRAVEL_INITIAL_SEED_ACTION,
      entityType: 'worksite',
      entityId: worksiteId,
      summary: `Programação inicial de viagens registrada: ${createdTrips} viagem(ns), ${createdPassengers} passageiro(s).`,
    });

    return { createdTrips, createdPassengers };
  });
}

async function ensureInitialTravelsForUser(uid: string) {
  try {
    const userSites = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(eq(worksites.userUid, uid));
    if (userSites.length === 0) return;

    const alreadyApplied = await db
      .select({ entityId: auditLogs.entityId })
      .from(auditLogs)
      .where(and(eq(auditLogs.userUid, uid), eq(auditLogs.action, TRAVEL_INITIAL_SEED_ACTION)));
    const appliedSiteIds = new Set(alreadyApplied.map((a) => a.entityId));

    // Seed only for the primary worksite (or sites not yet seeded)
    const targetSite = userSites[0];
    if (!appliedSiteIds.has(targetSite.id)) {
      await seedInitialTravelsForWorksite(uid, targetSite.id);
    }
  } catch (err) {
    console.error('ensureInitialTravelsForUser error:', err);
  }
}

apiRouter.post('/travels/seed-initial', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const worksiteId = z.coerce.number().int().positive().parse(req.body?.worksiteId);

    const [site] = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(and(eq(worksites.id, worksiteId), eq(worksites.userUid, uid)))
      .limit(1);
    if (!site) throw new AppError(404, 'Obra não encontrada.');

    const result = await seedInitialTravelsForWorksite(uid, worksiteId);
    res.json({ ok: true, ...result });
  } catch (error) {
    handleError(res, error, 'Erro ao carregar viagens iniciais.');
  }
});

const TRAVEL_DEC11_ALL_IDA_VOLTA_ACTION = 'TRAVEL_DEC11_41_IDA_VOLTA_2026_V2';

async function ensureDec11TravelAllIdaVoltaForUser(uid: string) {
  try {
    const alreadyApplied = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.userUid, uid), eq(auditLogs.action, TRAVEL_DEC11_ALL_IDA_VOLTA_ACTION)))
      .limit(1);
    if (alreadyApplied.length > 0) return;

    const userTrips = await db
      .select()
      .from(travelTrips)
      .where(eq(travelTrips.userUid, uid));

    const dec11Trips = userTrips.filter(
      (t) =>
        t.departureDate === '2026-12-11' ||
        /g\s*e\s*h|viagem da semana/i.test(`${t.title} ${t.towers}`)
    );
    const recessoTrips = userTrips.filter(
      (t) => t.tripType === 'recesso' || t.departureDate === '2026-12-18'
    );
    if (dec11Trips.length === 0 && recessoTrips.length === 0) return;

    const [allUserWorkers, allUserTeams, allUserAsos] = await Promise.all([
      db.select().from(workers).where(eq(workers.userUid, uid)),
      db.select().from(teams).where(eq(teams.userUid, uid)),
      db.select().from(asoRecords).where(eq(asoRecords.userUid, uid)),
    ]);
    const workerMap = new Map(allUserWorkers.map((w) => [w.id, w]));
    const teamMap = new Map(allUserTeams.map((t) => [t.id, t]));
    const cpfByWorkerId = new Map<number, string>();
    const cpfByNormName = new Map<string, string>();
    for (const a of allUserAsos) {
      if (a.cpf) {
        if (a.workerId) cpfByWorkerId.set(a.workerId, a.cpf);
        cpfByNormName.set(normPersonKey(a.workerName), a.cpf);
      }
    }
    const workerIdByCanonicalIdx = new Map<number, number>();
    for (const w of allUserWorkers) {
      const idx = findCanonicalAsoIndex(w.fullName, w.document);
      if (idx >= 0 && !workerIdByCanonicalIdx.has(idx)) {
        workerIdByCanonicalIdx.set(idx, w.id);
      }
    }

    // Build lookup for the exact 41 entries in WEEK_DEC11_TRAVEL_LIST
    const seedEntriesWithCanonical = WEEK_DEC11_TRAVEL_LIST.map((entry, idx) => ({
      idx,
      entry,
      canonicalIdx: findCanonicalAsoIndex(entry.workerName, entry.cpf),
      normName: normPersonKey(entry.workerName),
      cpfDigits: normCpfDigits(entry.cpf),
    }));

    const seedIdxByCanonical = new Map<number, number>();
    const seedIdxByNormName = new Map<string, number>();
    const seedIdxByCpf = new Map<string, number>();
    for (const item of seedEntriesWithCanonical) {
      if (item.canonicalIdx >= 0) seedIdxByCanonical.set(item.canonicalIdx, item.idx);
      seedIdxByNormName.set(item.normName, item.idx);
      if (item.cpfDigits.length === 11) seedIdxByCpf.set(item.cpfDigits, item.idx);
    }

    await db.transaction(async (tx) => {
      let updatedCount = 0;
      let restoredCount = 0;
      let removedDuplicates = 0;
      let recessoAddedCount = 0;

      for (const trip of dec11Trips) {
        const tripRows = await tx
          .select()
          .from(travelPassengers)
          .where(and(eq(travelPassengers.userUid, uid), eq(travelPassengers.tripId, trip.id)));

        const existingBySeedIdx = new Map<number, (typeof tripRows)[number]>();
        const duplicateIds: number[] = [];

        for (const p of tripRows) {
          const pCanonical = findCanonicalAsoIndex(p.workerName, p.cpf);
          const pCpfDigits = normCpfDigits(p.cpf || '');
          const matchedSeedIdx =
            (pCanonical >= 0 ? seedIdxByCanonical.get(pCanonical) : undefined) ??
            (pCpfDigits.length === 11 ? seedIdxByCpf.get(pCpfDigits) : undefined) ??
            seedIdxByNormName.get(normPersonKey(p.workerName));

          if (matchedSeedIdx !== undefined) {
            if (!existingBySeedIdx.has(matchedSeedIdx)) {
              existingBySeedIdx.set(matchedSeedIdx, p);
            } else {
              duplicateIds.push(p.id);
            }
          } else {
            // Keep any manually added extra passenger, just ensure ida_volta
            if (p.travelStatus !== 'ida_volta') {
              await tx
                .update(travelPassengers)
                .set({ travelStatus: 'ida_volta' })
                .where(and(eq(travelPassengers.userUid, uid), eq(travelPassengers.id, p.id)));
              updatedCount++;
            }
          }
        }

        if (duplicateIds.length > 0) {
          await tx
            .delete(travelPassengers)
            .where(and(eq(travelPassengers.userUid, uid), inArray(travelPassengers.id, duplicateIds)));
          removedDuplicates += duplicateIds.length;
        }

        for (const { idx, entry, canonicalIdx } of seedEntriesWithCanonical) {
          const matchedWorkerId =
            (canonicalIdx >= 0 ? workerIdByCanonicalIdx.get(canonicalIdx) : undefined) ??
            findMatchingWorkerId(entry.workerName, allUserWorkers) ??
            null;
          const wk = matchedWorkerId ? workerMap.get(matchedWorkerId) : undefined;
          const tm = wk?.teamId ? teamMap.get(wk.teamId) : undefined;
          const towerLabel = tm ? extractTeamTower(tm) : 'Torre G / H';

          const existing = existingBySeedIdx.get(idx);
          if (existing) {
            await tx
              .update(travelPassengers)
              .set({
                workerId: matchedWorkerId ?? existing.workerId,
                cpf: entry.cpf || existing.cpf || '',
                role: wk?.role || existing.role || '',
                tower: existing.tower || towerLabel,
                travelStatus: 'ida_volta',
              })
              .where(and(eq(travelPassengers.userUid, uid), eq(travelPassengers.id, existing.id)));
            updatedCount++;
          } else {
            await tx.insert(travelPassengers).values({
              userUid: uid,
              tripId: trip.id,
              worksiteId: trip.worksiteId,
              workerId: matchedWorkerId,
              workerName: entry.workerName,
              cpf: entry.cpf,
              role: wk?.role || '',
              tower: towerLabel,
              travelStatus: 'ida_volta',
              stayingForFridayDinner: false,
              notes: '',
            });
            restoredCount++;
          }
        }
      }

      // Backfill any active workers missing from the Recesso de Fim de Ano trip + fill CPFs
      for (const trip of recessoTrips) {
        const tripRows = await tx
          .select()
          .from(travelPassengers)
          .where(and(eq(travelPassengers.userUid, uid), eq(travelPassengers.tripId, trip.id)));

        const presentWorkerIds = new Set<number>();
        const presentCanonicalIdx = new Set<number>();
        const presentNormNames = new Set<string>();

        for (const p of tripRows) {
          if (p.workerId) presentWorkerIds.add(p.workerId);
          const cIdx = findCanonicalAsoIndex(p.workerName, p.cpf);
          if (cIdx >= 0) presentCanonicalIdx.add(cIdx);
          presentNormNames.add(normPersonKey(p.workerName));

          if (!p.cpf) {
            const wk = p.workerId ? workerMap.get(p.workerId) : undefined;
            const docDigits = normCpfDigits(wk?.document || '');
            const resolvedCpf =
              (p.workerId ? cpfByWorkerId.get(p.workerId) : undefined) ||
              cpfByNormName.get(normPersonKey(p.workerName)) ||
              (docDigits.length === 11 ? formatCpf(docDigits) : '');
            if (resolvedCpf) {
              await tx
                .update(travelPassengers)
                .set({ cpf: resolvedCpf })
                .where(and(eq(travelPassengers.userUid, uid), eq(travelPassengers.id, p.id)));
            }
          }
        }

        const activeSiteWorkers = allUserWorkers
          .filter(
            (w) =>
              w.status === 'ativo' &&
              (w.worksiteId === trip.worksiteId || w.worksiteId === null)
          )
          .sort((a, b) => a.fullName.localeCompare(b.fullName, 'pt-BR', { sensitivity: 'base' }));

        const missingRows = [];
        for (const wk of activeSiteWorkers) {
          const cIdx = findCanonicalAsoIndex(wk.fullName, wk.document);
          const normName = normPersonKey(wk.fullName);
          if (
            presentWorkerIds.has(wk.id) ||
            (cIdx >= 0 && presentCanonicalIdx.has(cIdx)) ||
            presentNormNames.has(normName)
          ) {
            continue;
          }
          const tm = wk.teamId ? teamMap.get(wk.teamId) : undefined;
          const towerLabel = tm ? extractTeamTower(tm) : 'Obra Geral';
          const docDigits = normCpfDigits(wk.document || '');
          const resolvedCpf =
            cpfByWorkerId.get(wk.id) ||
            cpfByNormName.get(normName) ||
            (docDigits.length === 11 ? formatCpf(docDigits) : '');

          missingRows.push({
            userUid: uid,
            tripId: trip.id,
            worksiteId: trip.worksiteId,
            workerId: wk.id,
            workerName: wk.fullName,
            cpf: resolvedCpf,
            role: wk.role,
            tower: towerLabel,
            travelStatus: 'ida_volta' as const,
            stayingForFridayDinner: false,
            notes: '',
          });
          presentWorkerIds.add(wk.id);
          if (cIdx >= 0) presentCanonicalIdx.add(cIdx);
          presentNormNames.add(normName);
        }

        if (missingRows.length > 0) {
          await tx.insert(travelPassengers).values(missingRows);
          recessoAddedCount += missingRows.length;
        }
      }

      const anchorTripId = dec11Trips[0]?.id ?? recessoTrips[0]?.id ?? 0;
      await tx.insert(auditLogs).values({
        userUid: uid,
        action: TRAVEL_DEC11_ALL_IDA_VOLTA_ACTION,
        entityType: 'travel',
        entityId: anchorTripId,
        summary: `Lista de viagem da semana sincronizada para os 41 colaboradores (todos Ida / Volta): ${restoredCount} restaurado(s), ${updatedCount} atualizado(s), ${removedDuplicates} duplicado(s) removido(s); recesso completado com ${recessoAddedCount} ativo(s).`,
      });
    });
  } catch (err) {
    console.error('ensureDec11TravelAllIdaVoltaForUser error:', err);
  }
}

const TRAVEL_DEC11_COMPLETED_ACTION = 'TRAVEL_DEC11_RETURN_CONCLUIDA_2026_12_14_V1';

async function ensureDec11TripCompletedForUser(uid: string) {
  try {
    const alreadyApplied = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.userUid, uid), eq(auditLogs.action, TRAVEL_DEC11_COMPLETED_ACTION)))
      .limit(1);
    if (alreadyApplied.length > 0) return;

    const userTrips = await db
      .select()
      .from(travelTrips)
      .where(eq(travelTrips.userUid, uid));

    const dec11Trips = userTrips.filter((t) => t.departureDate === '2026-12-11');
    if (dec11Trips.length === 0) return;

    await db.transaction(async (tx) => {
      let totalReleased = 0;
      for (const trip of dec11Trips) {
        const tripRows = await tx
          .select({ id: travelPassengers.id })
          .from(travelPassengers)
          .where(and(eq(travelPassengers.userUid, uid), eq(travelPassengers.tripId, trip.id)));

        const allIds = tripRows.map((p) => p.id);
        const existingOverrides = parseMealOverrides(trip.mealOverridesJson);
        const returnedDates: Record<string, string> = {};
        for (const id of allIds) {
          returnedDates[String(id)] = '2026-12-14';
        }

        const nextOverrides = {
          ...existingOverrides,
          tripStatus: 'concluida' as const,
          completedAt: '2026-12-14T05:00:00',
          completedNotes:
            'Retorno confirmado na madrugada de 14/12/2026 — todos os funcionários liberados na obra.',
          returnedPassengerIds: allIds,
          returnedDates,
        };

        await tx
          .update(travelTrips)
          .set({
            returnDate: '2026-12-14',
            mealOverridesJson: JSON.stringify(nextOverrides),
            updatedAt: new Date(),
          })
          .where(and(eq(travelTrips.userUid, uid), eq(travelTrips.id, trip.id)));

        totalReleased += allIds.length;
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: TRAVEL_DEC11_COMPLETED_ACTION,
        entityType: 'travel_trip',
        entityId: dec11Trips[0].id,
        summary: `Viagem de 11/12/2026 marcada automaticamente como concluída (retorno na madrugada de 14/12/2026) com ${totalReleased} colaborador(es) liberado(s) na obra.`,
      });
    });
  } catch (err) {
    console.error('ensureDec11TripCompletedForUser error:', err);
  }
}

const travelReturnChecklistSchema = z.object({
  returnedPassengerIds: z.array(z.coerce.number().int().positive()).max(500).optional(),
  markAllReturned: z.boolean().optional(),
  completeTrip: z.boolean().optional(),
  reopenTrip: z.boolean().optional(),
  returnDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  completedAt: z.string().trim().max(40).optional(),
  completedNotes: z.string().trim().max(500).optional(),
});

apiRouter.post('/travels/:id/return-checklist', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const tripId = parseId(req.params.id);
    const body = travelReturnChecklistSchema.parse(req.body);

    const result = await db.transaction(async (tx) => {
      const [trip] = await tx
        .select()
        .from(travelTrips)
        .where(and(eq(travelTrips.id, tripId), eq(travelTrips.userUid, uid)))
        .limit(1);
      if (!trip) throw new AppError(404, 'Viagem não encontrada.');

      const tripRows = await tx
        .select({ id: travelPassengers.id })
        .from(travelPassengers)
        .where(and(eq(travelPassengers.userUid, uid), eq(travelPassengers.tripId, tripId)));

      const validIdSet = new Set(tripRows.map((p) => p.id));
      const allIds = tripRows.map((p) => p.id);

      const existing = parseMealOverrides(trip.mealOverridesJson);
      const prevReturned = Array.isArray(existing.returnedPassengerIds)
        ? existing.returnedPassengerIds.filter((id) => validIdSet.has(id))
        : [];
      const prevDates =
        existing.returnedDates && typeof existing.returnedDates === 'object'
          ? { ...existing.returnedDates }
          : {};

      const nowIso = new Date().toISOString();
      const todayDate = nowIso.slice(0, 10);
      const effectiveReturnDate =
        body.returnDate ||
        (body.completedAt && /^\d{4}-\d{2}-\d{2}/.test(body.completedAt)
          ? body.completedAt.slice(0, 10)
          : todayDate);

      let nextReturnedIds: number[] = prevReturned;
      if (body.markAllReturned === true) {
        nextReturnedIds = [...allIds];
      } else if (body.markAllReturned === false) {
        nextReturnedIds = [];
      } else if (body.returnedPassengerIds !== undefined) {
        nextReturnedIds = Array.from(
          new Set(body.returnedPassengerIds.filter((id) => validIdSet.has(id)))
        );
      } else if (body.completeTrip === true) {
        nextReturnedIds = [...allIds];
      }

      const nextReturnedSet = new Set(nextReturnedIds);
      const nextReturnedDates: Record<string, string> = {};
      for (const id of nextReturnedIds) {
        const key = String(id);
        nextReturnedDates[key] = prevDates[key] || effectiveReturnDate;
      }

      let nextStatus: 'agendada' | 'concluida' =
        existing.tripStatus === 'concluida' ? 'concluida' : 'agendada';
      let nextCompletedAt = existing.completedAt || '';
      let nextCompletedNotes =
        body.completedNotes !== undefined ? body.completedNotes : existing.completedNotes || '';

      if (body.completeTrip === true) {
        nextStatus = 'concluida';
        nextCompletedAt = body.completedAt || `${effectiveReturnDate}T05:00:00`;
        if (!nextCompletedNotes) {
          nextCompletedNotes = `Retorno confirmado em ${effectiveReturnDate.split('-').reverse().join('/')} — todos os colaboradores liberados na obra.`;
        }
      } else if (body.reopenTrip === true) {
        nextStatus = 'agendada';
        nextCompletedAt = '';
      } else if (nextStatus === 'concluida' && allIds.length > 0 && nextReturnedSet.size < allIds.length) {
        // If someone unchecks a passenger on a concluded trip, reopen it so attendance reflects the pending return
        nextStatus = 'agendada';
        nextCompletedAt = '';
      }

      const nextOverrides = {
        ...existing,
        tripStatus: nextStatus,
        completedAt: nextCompletedAt || undefined,
        completedNotes: nextCompletedNotes || undefined,
        returnedPassengerIds: nextReturnedIds,
        returnedDates: nextReturnedDates,
      };

      const [updated] = await tx
        .update(travelTrips)
        .set({
          ...(body.returnDate ? { returnDate: body.returnDate } : {}),
          mealOverridesJson: JSON.stringify(nextOverrides),
          updatedAt: new Date(),
        })
        .where(and(eq(travelTrips.id, tripId), eq(travelTrips.userUid, uid)))
        .returning();

      const auditAction =
        body.completeTrip === true
          ? 'TRAVEL_COMPLETE'
          : body.reopenTrip === true
            ? 'TRAVEL_REOPEN'
            : 'TRAVEL_RETURN_CHECKLIST';
      const auditSummary =
        body.completeTrip === true
          ? `Viagem "${trip.title}" concluída (${nextReturnedIds.length}/${allIds.length} colaboradores liberados na obra).`
          : body.reopenTrip === true
            ? `Viagem "${trip.title}" reaberta para acompanhamento de retorno (${nextReturnedIds.length}/${allIds.length} confirmados).`
            : `Checklist de retorno atualizado em "${trip.title}": ${nextReturnedIds.length}/${allIds.length} colaborador(es) confirmados.`;

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: auditAction,
        entityType: 'travel_trip',
        entityId: tripId,
        summary: auditSummary,
      });

      return {
        trip: updated,
        returnedCount: nextReturnedIds.length,
        totalPassengers: allIds.length,
        tripStatus: nextStatus,
      };
    });

    res.json({ ok: true, ...result });
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar checklist de retorno da viagem.');
  }
});

apiRouter.post('/travels/:id/set-all-status', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const tripId = parseId(req.params.id);
    const { travelStatus } = z
      .object({ travelStatus: z.enum(TRAVEL_PASSENGER_STATUSES) })
      .parse(req.body);

    const [trip] = await db
      .select({ id: travelTrips.id, title: travelTrips.title })
      .from(travelTrips)
      .where(and(eq(travelTrips.id, tripId), eq(travelTrips.userUid, uid)))
      .limit(1);
    if (!trip) throw new AppError(404, 'Viagem não encontrada.');

    const updated = await db
      .update(travelPassengers)
      .set({ travelStatus })
      .where(and(eq(travelPassengers.userUid, uid), eq(travelPassengers.tripId, tripId)))
      .returning({ id: travelPassengers.id });

    await logAudit(
      uid,
      'TRAVEL_BULK_STATUS',
      'travel',
      tripId,
      `Status de todos os ${updated.length} passageiros da viagem "${trip.title}" definido para ${travelStatus}.`
    );

    res.json({ ok: true, updatedCount: updated.length });
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar status dos passageiros da viagem.');
  }
});

apiRouter.post('/travels', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const body = travelTripCreateSchema.parse(req.body);

    const [site] = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(and(eq(worksites.id, body.worksiteId), eq(worksites.userUid, uid)))
      .limit(1);
    if (!site) throw new AppError(404, 'Obra não encontrada.');

    const created = await db.transaction(async (tx) => {
      const [trip] = await tx
        .insert(travelTrips)
        .values({
          userUid: uid,
          worksiteId: body.worksiteId,
          title: body.title,
          tripType: body.tripType,
          towers: body.towers,
          departureDate: body.departureDate,
          returnDate: body.returnDate,
          absentDates: body.absentDates,
          notes: body.notes,
          mealOverridesJson: body.mealOverridesJson,
        })
        .returning();

      if (body.passengers.length > 0) {
        const ownedWorkers = await tx
          .select({ id: workers.id })
          .from(workers)
          .where(eq(workers.userUid, uid));
        const ownedWorkerIds = new Set(ownedWorkers.map((w) => w.id));

        await tx.insert(travelPassengers).values(
          body.passengers.map((p) => ({
            userUid: uid,
            tripId: trip.id,
            worksiteId: body.worksiteId,
            workerId: p.workerId && ownedWorkerIds.has(p.workerId) ? p.workerId : null,
            workerName: p.workerName,
            cpf: p.cpf,
            role: p.role,
            tower: p.tower,
            travelStatus: p.travelStatus,
            stayingForFridayDinner: p.stayingForFridayDinner,
            notes: p.notes,
          }))
        );
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: 'TRAVEL_CREATE',
        entityType: 'travel_trip',
        entityId: trip.id,
        summary: `Viagem criada: ${trip.title} (${body.passengers.length} colaboradores)`,
      });

      return trip;
    });

    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Erro ao criar viagem.');
  }
});

apiRouter.patch('/travels/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const body = travelTripUpdateSchema.parse(req.body);

    const [updated] = await db
      .update(travelTrips)
      .set({
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.tripType !== undefined ? { tripType: body.tripType } : {}),
        ...(body.towers !== undefined ? { towers: body.towers } : {}),
        ...(body.departureDate !== undefined ? { departureDate: body.departureDate } : {}),
        ...(body.returnDate !== undefined ? { returnDate: body.returnDate } : {}),
        ...(body.absentDates !== undefined ? { absentDates: body.absentDates } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
        ...(body.mealOverridesJson !== undefined ? { mealOverridesJson: body.mealOverridesJson } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(travelTrips.id, id), eq(travelTrips.userUid, uid)))
      .returning();

    if (!updated) throw new AppError(404, 'Viagem não encontrada.');
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar viagem.');
  }
});

apiRouter.delete('/travels/:id', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const id = parseId(req.params.id);
    const [deleted] = await db
      .delete(travelTrips)
      .where(and(eq(travelTrips.id, id), eq(travelTrips.userUid, uid)))
      .returning({ id: travelTrips.id, title: travelTrips.title });
    if (!deleted) throw new AppError(404, 'Viagem não encontrada.');
    await logAudit(uid, 'TRAVEL_DELETE', 'travel_trip', deleted.id, `Viagem excluída: ${deleted.title}`);
    res.json({ ok: true });
  } catch (error) {
    handleError(res, error, 'Erro ao excluir viagem.');
  }
});

apiRouter.post('/travels/:id/passengers', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const tripId = parseId(req.params.id);
    const body = z
      .object({
        passengers: z.array(travelPassengerInputSchema).min(1).max(500),
      })
      .parse(req.body);

    const [trip] = await db
      .select()
      .from(travelTrips)
      .where(and(eq(travelTrips.id, tripId), eq(travelTrips.userUid, uid)))
      .limit(1);
    if (!trip) throw new AppError(404, 'Viagem não encontrada.');

    const existing = await db
      .select({ workerId: travelPassengers.workerId, workerName: travelPassengers.workerName })
      .from(travelPassengers)
      .where(and(eq(travelPassengers.tripId, tripId), eq(travelPassengers.userUid, uid)));

    const existingWorkerIds = new Set(existing.map((e) => e.workerId).filter(Boolean));
    const existingNames = new Set(existing.map((e) => normPersonKey(e.workerName)));

    const ownedWorkers = await db
      .select({ id: workers.id })
      .from(workers)
      .where(eq(workers.userUid, uid));
    const ownedWorkerIds = new Set(ownedWorkers.map((w) => w.id));

    const toInsert = body.passengers.filter((p) => {
      if (p.workerId && existingWorkerIds.has(p.workerId)) return false;
      if (existingNames.has(normPersonKey(p.workerName))) return false;
      return true;
    });

    if (toInsert.length === 0) {
      return res.json({ inserted: 0, passengers: [] });
    }

    const inserted = await db
      .insert(travelPassengers)
      .values(
        toInsert.map((p) => ({
          userUid: uid,
          tripId: trip.id,
          worksiteId: trip.worksiteId,
          workerId: p.workerId && ownedWorkerIds.has(p.workerId) ? p.workerId : null,
          workerName: p.workerName,
          cpf: p.cpf,
          role: p.role,
          tower: p.tower,
          travelStatus: p.travelStatus,
          stayingForFridayDinner: p.stayingForFridayDinner,
          notes: p.notes,
        }))
      )
      .returning();

    res.status(201).json({ inserted: inserted.length, passengers: inserted });
  } catch (error) {
    handleError(res, error, 'Erro ao adicionar colaboradores na viagem.');
  }
});

apiRouter.patch('/travels/passengers/:passengerId', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const passengerId = parseId(req.params.passengerId);
    const body = travelPassengerUpdateSchema.parse(req.body);

    const [updated] = await db
      .update(travelPassengers)
      .set({
        ...(body.travelStatus !== undefined ? { travelStatus: body.travelStatus } : {}),
        ...(body.stayingForFridayDinner !== undefined
          ? { stayingForFridayDinner: body.stayingForFridayDinner }
          : {}),
        ...(body.cpf !== undefined ? { cpf: body.cpf } : {}),
        ...(body.tower !== undefined ? { tower: body.tower } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
      })
      .where(and(eq(travelPassengers.id, passengerId), eq(travelPassengers.userUid, uid)))
      .returning();

    if (!updated) throw new AppError(404, 'Passageiro não encontrado.');
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Erro ao atualizar passageiro.');
  }
});

apiRouter.delete('/travels/passengers/:passengerId', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const passengerId = parseId(req.params.passengerId);
    const [deleted] = await db
      .delete(travelPassengers)
      .where(and(eq(travelPassengers.id, passengerId), eq(travelPassengers.userUid, uid)))
      .returning({ id: travelPassengers.id, workerName: travelPassengers.workerName });
    if (!deleted) throw new AppError(404, 'Passageiro não encontrado.');
    res.json({ ok: true });
  } catch (error) {
    handleError(res, error, 'Erro ao remover colaborador da viagem.');
  }
});

// ============================================================
// CANONICAL ASO CADASTRO WORKER SYNC (118 OFFICIAL EMPLOYEES)
// Registers all 118 employees from Controle ASO - Cadastro and
// removes any worker not on the list (even with open checkouts,
// cleanly restoring warehouse units and stock quantities).
// ============================================================

const ASO_CADASTRO_SYNC_ACTION = 'ASO_CADASTRO_WORKERS_SYNC_2026_V1';

async function syncWorkersToAsoCadastroForWorksite(uid: string, worksiteId: number) {
  return db.transaction(async (tx) => {
    const [existingWorkers, siteTeams, allCheckouts, allAttendance, allTravelPassengers] =
      await Promise.all([
        tx.select().from(workers).where(eq(workers.userUid, uid)),
        tx
          .select()
          .from(teams)
          .where(and(eq(teams.userUid, uid), eq(teams.worksiteId, worksiteId))),
        tx.select().from(toolCheckouts).where(eq(toolCheckouts.userUid, uid)),
        tx.select().from(attendanceRecords).where(eq(attendanceRecords.userUid, uid)),
        tx.select().from(travelPassengers).where(eq(travelPassengers.userUid, uid)),
      ]);

    // Map canonical worker index -> existing team ID (when official teams already exist)
    const teamByNormName = new Map<string, number>();
    for (const t of siteTeams) {
      teamByNormName.set(normPersonKey(t.name), t.id);
    }
    const defaultTeamByCanonicalIdx = new Map<number, number>();
    for (const teamDef of OFFICIAL_TEAM_ROSTER) {
      const matchedTeamId = teamByNormName.get(normPersonKey(teamDef.name));
      if (!matchedTeamId) continue;
      for (const w of teamDef.workers) {
        const idx = findCanonicalAsoIndex(w.fullName);
        if (idx >= 0 && !defaultTeamByCanonicalIdx.has(idx)) {
          defaultTeamByCanonicalIdx.set(idx, matchedTeamId);
        }
      }
    }

    // Count activity per existing worker to pick the best keeper when merging duplicates
    const checkoutCountByWorker = new Map<number, number>();
    for (const c of allCheckouts) {
      checkoutCountByWorker.set(c.workerId, (checkoutCountByWorker.get(c.workerId) ?? 0) + 1);
    }
    const attendanceCountByWorker = new Map<number, number>();
    for (const a of allAttendance) {
      attendanceCountByWorker.set(a.workerId, (attendanceCountByWorker.get(a.workerId) ?? 0) + 1);
    }

    const matchedByIdx = new Map<number, typeof existingWorkers>();
    const workersToRemove: typeof existingWorkers = [];

    for (const w of existingWorkers) {
      const idx = findCanonicalAsoIndex(w.fullName, w.document);
      if (idx >= 0) {
        const arr = matchedByIdx.get(idx);
        if (arr) arr.push(w);
        else matchedByIdx.set(idx, [w]);
      } else {
        workersToRemove.push(w);
      }
    }

    // 1. Merge duplicate workers that map to the same canonical employee
    const keeperByIdx = new Map<number, (typeof existingWorkers)[number]>();
    let mergedDuplicates = 0;

    for (const [idx, group] of matchedByIdx.entries()) {
      const canonical = ATMOSPHERE_ASO_CADASTRO[idx];
      const canonicalNorm = normPersonKey(canonical.workerName);
      const sorted = [...group].sort((a, b) => {
        const exactA = normPersonKey(a.fullName) === canonicalNorm ? 1 : 0;
        const exactB = normPersonKey(b.fullName) === canonicalNorm ? 1 : 0;
        if (exactA !== exactB) return exactB - exactA;
        const teamA = a.teamId != null ? 1 : 0;
        const teamB = b.teamId != null ? 1 : 0;
        if (teamA !== teamB) return teamB - teamA;
        const actA =
          (checkoutCountByWorker.get(a.id) ?? 0) * 3 + (attendanceCountByWorker.get(a.id) ?? 0);
        const actB =
          (checkoutCountByWorker.get(b.id) ?? 0) * 3 + (attendanceCountByWorker.get(b.id) ?? 0);
        if (actA !== actB) return actB - actA;
        return a.id - b.id;
      });

      const keeper = { ...sorted[0] };
      const keeperAttendanceKeys = new Set(
        allAttendance
          .filter((a) => a.workerId === keeper.id)
          .map((a) => `${a.worksiteId}_${a.date}`)
      );

      for (let i = 1; i < sorted.length; i++) {
        const dup = sorted[i];
        mergedDuplicates++;

        if (keeper.teamId == null && dup.teamId != null) {
          keeper.teamId = dup.teamId;
        }
        if (
          (!keeper.document || !/^(AVA|VA)\s*[·|-]/i.test(keeper.document)) &&
          dup.document &&
          /^(AVA|VA)\s*[·|-]/i.test(dup.document)
        ) {
          keeper.document = dup.document;
        }

        // Re-point checkouts, numbered unit history, travel passengers, and ASO records to keeper
        await tx
          .update(toolCheckouts)
          .set({ workerId: keeper.id })
          .where(and(eq(toolCheckouts.userUid, uid), eq(toolCheckouts.workerId, dup.id)));
        await tx
          .update(warehouseItemUnits)
          .set({ lastWorkerId: keeper.id })
          .where(
            and(eq(warehouseItemUnits.userUid, uid), eq(warehouseItemUnits.lastWorkerId, dup.id))
          );
        await tx
          .update(travelPassengers)
          .set({ workerId: keeper.id })
          .where(and(eq(travelPassengers.userUid, uid), eq(travelPassengers.workerId, dup.id)));
        await tx
          .update(asoRecords)
          .set({ workerId: keeper.id })
          .where(and(eq(asoRecords.userUid, uid), eq(asoRecords.workerId, dup.id)));

        // Transfer non-conflicting attendance records
        const dupAttendance = allAttendance.filter((a) => a.workerId === dup.id);
        for (const rec of dupAttendance) {
          const key = `${rec.worksiteId}_${rec.date}`;
          if (!keeperAttendanceKeys.has(key)) {
            await tx
              .update(attendanceRecords)
              .set({ workerId: keeper.id })
              .where(and(eq(attendanceRecords.userUid, uid), eq(attendanceRecords.id, rec.id)));
            keeperAttendanceKeys.add(key);
          } else {
            await tx
              .delete(attendanceRecords)
              .where(and(eq(attendanceRecords.userUid, uid), eq(attendanceRecords.id, rec.id)));
          }
        }

        await tx
          .delete(workers)
          .where(and(eq(workers.userUid, uid), eq(workers.id, dup.id)));
      }

      keeperByIdx.set(idx, keeper);
    }

    // 2. Remove all workers NOT in the official 118 ASO Cadastro list
    //    (including releasing any open tool checkouts & restoring stock cleanly)
    let removedWorkers = 0;
    let releasedOpenCheckouts = 0;

    if (workersToRemove.length > 0) {
      const removedIds = workersToRemove.map((w) => w.id);
      const removedSet = new Set(removedIds);

      const openRemovedCheckouts = allCheckouts.filter(
        (c) =>
          removedSet.has(c.workerId) &&
          (c.status === 'retirado' || c.status === 'nao_devolvido')
      );
      releasedOpenCheckouts = openRemovedCheckouts.length;

      const freedUnitIds = new Set<number>();
      const numberedItemIds = new Set<number>();
      const qtyRestoreByItem = new Map<number, number>();

      for (const c of openRemovedCheckouts) {
        if (c.unitId) {
          freedUnitIds.add(c.unitId);
          numberedItemIds.add(c.itemId);
        } else {
          const outstanding = Math.max(0, c.quantity - (c.returnedQty ?? 0));
          if (outstanding > 0) {
            qtyRestoreByItem.set(c.itemId, (qtyRestoreByItem.get(c.itemId) ?? 0) + outstanding);
          }
        }
      }

      const stuckUnits = await tx
        .select({ id: warehouseItemUnits.id, itemId: warehouseItemUnits.itemId })
        .from(warehouseItemUnits)
        .where(
          and(
            eq(warehouseItemUnits.userUid, uid),
            inArray(warehouseItemUnits.lastWorkerId, removedIds),
            eq(warehouseItemUnits.status, 'em_uso')
          )
        );
      for (const u of stuckUnits) {
        freedUnitIds.add(u.id);
        numberedItemIds.add(u.itemId);
      }

      if (freedUnitIds.size > 0) {
        await tx
          .update(warehouseItemUnits)
          .set({ status: 'disponivel', lastWorkerId: null })
          .where(
            and(
              eq(warehouseItemUnits.userUid, uid),
              inArray(warehouseItemUnits.id, Array.from(freedUnitIds))
            )
          );
      }

      for (const itemId of numberedItemIds) {
        const itemUnits = await tx
          .select({ status: warehouseItemUnits.status })
          .from(warehouseItemUnits)
          .where(and(eq(warehouseItemUnits.userUid, uid), eq(warehouseItemUnits.itemId, itemId)));
        const availCount = itemUnits.filter((u) => u.status === 'disponivel').length;
        await tx
          .update(warehouseItems)
          .set({ availableQty: availCount })
          .where(and(eq(warehouseItems.userUid, uid), eq(warehouseItems.id, itemId)));
      }

      for (const [itemId, restoreQty] of qtyRestoreByItem.entries()) {
        const [item] = await tx
          .select({
            id: warehouseItems.id,
            totalQty: warehouseItems.totalQty,
            availableQty: warehouseItems.availableQty,
          })
          .from(warehouseItems)
          .where(and(eq(warehouseItems.userUid, uid), eq(warehouseItems.id, itemId)))
          .limit(1);
        if (item) {
          const nextAvail = Math.min(item.totalQty, item.availableQty + restoreQty);
          await tx
            .update(warehouseItems)
            .set({ availableQty: nextAvail })
            .where(and(eq(warehouseItems.userUid, uid), eq(warehouseItems.id, itemId)));
        }
      }

      await tx
        .delete(toolCheckouts)
        .where(and(eq(toolCheckouts.userUid, uid), inArray(toolCheckouts.workerId, removedIds)));
      await tx
        .delete(attendanceRecords)
        .where(
          and(eq(attendanceRecords.userUid, uid), inArray(attendanceRecords.workerId, removedIds))
        );
      await tx
        .delete(asoRecords)
        .where(and(eq(asoRecords.userUid, uid), inArray(asoRecords.workerId, removedIds)));
      await tx
        .update(travelPassengers)
        .set({ workerId: null })
        .where(
          and(eq(travelPassengers.userUid, uid), inArray(travelPassengers.workerId, removedIds))
        );

      const deletedRows = await tx
        .delete(workers)
        .where(and(eq(workers.userUid, uid), inArray(workers.id, removedIds)))
        .returning({ id: workers.id });
      removedWorkers = deletedRows.length;
    }

    // 3. Upsert ALL 118 official employees from Controle ASO - Cadastro
    let createdWorkers = 0;
    let updatedWorkers = 0;
    const canonicalWorkerIdByIdx = new Map<number, number>();

    for (let idx = 0; idx < ATMOSPHERE_ASO_CADASTRO.length; idx++) {
      const entry = ATMOSPHERE_ASO_CADASTRO[idx];
      const formattedCpf = formatCpf(entry.cpf);
      const keeper = keeperByIdx.get(idx);
      const resolvedTeamId = keeper?.teamId ?? defaultTeamByCanonicalIdx.get(idx) ?? null;

      if (keeper) {
        const resolvedDoc = formattedCpf || keeper.document || '';

        await tx
          .update(workers)
          .set({
            fullName: entry.workerName,
            role: entry.role,
            worksiteId: keeper.worksiteId ?? worksiteId,
            teamId: resolvedTeamId,
            document: resolvedDoc,
            hireDate: entry.admissionDate || keeper.hireDate || '',
            status: entry.situation,
          })
          .where(and(eq(workers.userUid, uid), eq(workers.id, keeper.id)));
        canonicalWorkerIdByIdx.set(idx, keeper.id);
        updatedWorkers++;
      } else {
        const [inserted] = await tx
          .insert(workers)
          .values({
            userUid: uid,
            worksiteId,
            teamId: resolvedTeamId,
            fullName: entry.workerName,
            role: entry.role,
            document: formattedCpf,
            phone: '',
            dailyRate: 0,
            hourlyRate: 0,
            hireDate: entry.admissionDate || '',
            status: entry.situation,
          })
          .returning({ id: workers.id });
        canonicalWorkerIdByIdx.set(idx, inserted.id);
        createdWorkers++;
      }
    }

    // 4. Sync aso_records strictly to the 107 employees from Controle ASOs sheet
    await syncAsoRecordsToControlSheetInTx(tx, uid, worksiteId, canonicalWorkerIdByIdx);

    // 5. Re-link travel passengers to their canonical worker IDs (and drop non-ASO orphans)
    for (const p of allTravelPassengers) {
      const idx = findCanonicalAsoIndex(p.workerName, p.cpf);
      if (idx >= 0) {
        const targetWorkerId = canonicalWorkerIdByIdx.get(idx) ?? null;
        if (targetWorkerId && p.workerId !== targetWorkerId) {
          await tx
            .update(travelPassengers)
            .set({ workerId: targetWorkerId })
            .where(and(eq(travelPassengers.userUid, uid), eq(travelPassengers.id, p.id)));
        }
      } else {
        await tx
          .delete(travelPassengers)
          .where(and(eq(travelPassengers.userUid, uid), eq(travelPassengers.id, p.id)));
      }
    }

    await tx.insert(auditLogs).values({
      userUid: uid,
      action: ASO_CADASTRO_SYNC_ACTION,
      entityType: 'worksite',
      entityId: worksiteId,
      summary: `Cadastro ASO sincronizado (${ATMOSPHERE_ASO_CADASTRO.length} oficiais): ${createdWorkers} cadastrado(s), ${updatedWorkers} atualizado(s), ${mergedDuplicates} duplicado(s) unificado(s), ${removedWorkers} removido(s) (${releasedOpenCheckouts} ficha(s) de retirada liberada(s)).`,
    });

    return {
      totalCanonical: ATMOSPHERE_ASO_CADASTRO.length,
      createdWorkers,
      updatedWorkers,
      mergedDuplicates,
      removedWorkers,
      releasedOpenCheckouts,
    };
  });
}

async function ensureAsoCadastroWorkersSyncForUser(uid: string) {
  try {
    const userSites = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(eq(worksites.userUid, uid));
    if (userSites.length === 0) return;

    const alreadyApplied = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.userUid, uid), eq(auditLogs.action, ASO_CADASTRO_SYNC_ACTION)))
      .limit(1);

    if (alreadyApplied.length > 0) return;

    await syncWorkersToAsoCadastroForWorksite(uid, userSites[0].id);
  } catch (err) {
    console.error('ensureAsoCadastroWorkersSyncForUser error:', err);
  }
}

apiRouter.post('/workers/sync-aso-cadastro', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const worksiteId = z.coerce.number().int().positive().parse(req.body?.worksiteId);

    const [site] = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(and(eq(worksites.id, worksiteId), eq(worksites.userUid, uid)))
      .limit(1);
    if (!site) throw new AppError(404, 'Obra não encontrada.');

    const result = await syncWorkersToAsoCadastroForWorksite(uid, worksiteId);
    res.json({ ok: true, ...result });
  } catch (error) {
    handleError(res, error, 'Erro ao sincronizar funcionários com o Cadastro ASO.');
  }
});

// ============================================================
// OFFICIAL CONTROLE ASOs SYNC (109 EMPLOYEES — UPDATED 2026/2027 DATES)
// Bases ASO expiration & clinic scheduling strictly on the updated
// Controle ASOs sheet (preserving manual scheduledDate, clinicName & notes).
// ============================================================

const ASO_CONTROL_SHEET_SYNC_ACTION = 'ASO_CONTROL_SHEET_SYNC_2026_V3';

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function normAsoWorkerKey(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

async function syncAsoRecordsToControlSheetInTx(
  tx: DbTransaction,
  uid: string,
  worksiteId: number,
  workerIdByCadastroIdx: Map<number, number>,
  workerIdByNormName?: Map<string, number>
) {
  const currentAso = await tx
    .select()
    .from(asoRecords)
    .where(eq(asoRecords.userUid, uid));

  const existingByControlIdx = new Map<number, (typeof currentAso)[number]>();
  const asoIdsToDelete: number[] = [];

  for (const rec of currentAso) {
    const controlIdx = findCanonicalAsoControlIndex(rec.workerName, rec.cpf);
    if (controlIdx < 0) {
      asoIdsToDelete.push(rec.id);
    } else if (!existingByControlIdx.has(controlIdx)) {
      existingByControlIdx.set(controlIdx, rec);
    } else {
      asoIdsToDelete.push(rec.id);
    }
  }

  let removed = 0;
  if (asoIdsToDelete.length > 0) {
    const deleted = await tx
      .delete(asoRecords)
      .where(and(eq(asoRecords.userUid, uid), inArray(asoRecords.id, asoIdsToDelete)))
      .returning({ id: asoRecords.id });
    removed = deleted.length;
  }

  let created = 0;
  let updated = 0;

  for (let idx = 0; idx < ATMOSPHERE_ASO_CONTROL.length; idx++) {
    const entry = ATMOSPHERE_ASO_CONTROL[idx];
    const cadastroIdx = findCanonicalAsoIndex(entry.workerName, entry.cpf);
    const workerIdFromCadastro =
      cadastroIdx >= 0 ? workerIdByCadastroIdx.get(cadastroIdx) : undefined;
    const workerId =
      workerIdFromCadastro ??
      workerIdByNormName?.get(normAsoWorkerKey(entry.workerName)) ??
      null;
    const formattedCpf = formatCpf(entry.cpf);
    const existing = existingByControlIdx.get(idx);

    if (existing) {
      await tx
        .update(asoRecords)
        .set({
          worksiteId,
          workerId: workerId ?? existing.workerId ?? null,
          matricula: entry.matricula || existing.matricula || '',
          workerName: entry.workerName,
          cpf: formattedCpf || existing.cpf || '',
          role: entry.role || existing.role || '',
          sector: entry.sector || existing.sector || 'ATMOSPHERE',
          admissionDate: entry.admissionDate || existing.admissionDate || '',
          examType: entry.examType,
          lastExamDate: entry.lastExamDate,
          validityMonths: 12,
          expirationDate: entry.expirationDate,
          situation: entry.situation,
          updatedAt: new Date(),
        })
        .where(and(eq(asoRecords.userUid, uid), eq(asoRecords.id, existing.id)));
      updated++;
    } else {
      await tx.insert(asoRecords).values({
        userUid: uid,
        worksiteId,
        workerId,
        matricula: entry.matricula || '',
        workerName: entry.workerName,
        cpf: formattedCpf,
        role: entry.role,
        sector: entry.sector || 'ATMOSPHERE',
        admissionDate: entry.admissionDate || '',
        examType: entry.examType,
        lastExamDate: entry.lastExamDate,
        validityMonths: 12,
        expirationDate: entry.expirationDate,
        clinicName: '',
        scheduledDate: '',
        situation: entry.situation,
        notes: '',
      });
      created++;
    }
  }

  return {
    totalControl: ATMOSPHERE_ASO_CONTROL.length,
    created,
    updated,
    removed,
  };
}

async function syncAsoRecordsToControlSheetForWorksite(uid: string, worksiteId: number) {
  return db.transaction(async (tx) => {
    const ownerWorkers = await tx
      .select({ id: workers.id, fullName: workers.fullName, document: workers.document })
      .from(workers)
      .where(eq(workers.userUid, uid));

    const workerIdByCadastroIdx = new Map<number, number>();
    const workerIdByNormName = new Map<string, number>();
    for (const w of ownerWorkers) {
      const idx = findCanonicalAsoIndex(w.fullName, w.document);
      if (idx >= 0 && !workerIdByCadastroIdx.has(idx)) {
        workerIdByCadastroIdx.set(idx, w.id);
      }
      const normName = normAsoWorkerKey(w.fullName);
      if (normName && !workerIdByNormName.has(normName)) {
        workerIdByNormName.set(normName, w.id);
      }
    }

    const result = await syncAsoRecordsToControlSheetInTx(
      tx,
      uid,
      worksiteId,
      workerIdByCadastroIdx,
      workerIdByNormName
    );

    await tx.insert(auditLogs).values({
      userUid: uid,
      action: ASO_CONTROL_SHEET_SYNC_ACTION,
      entityType: 'aso',
      entityId: worksiteId,
      summary: `Controle de ASOs sincronizado (${result.totalControl} da planilha oficial): ${result.created} criado(s), ${result.updated} atualizado(s), ${result.removed} fora da tabela removido(s).`,
    });

    return result;
  });
}

async function ensureAsoControlSheetSyncForUser(uid: string) {
  try {
    const userSites = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(eq(worksites.userUid, uid));
    if (userSites.length === 0) return;

    const alreadyApplied = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.userUid, uid), eq(auditLogs.action, ASO_CONTROL_SHEET_SYNC_ACTION)))
      .limit(1);

    if (alreadyApplied.length > 0) return;

    await syncAsoRecordsToControlSheetForWorksite(uid, userSites[0].id);
  } catch (err) {
    console.error('ensureAsoControlSheetSyncForUser error:', err);
  }
}

apiRouter.post('/aso/sync-control-sheet', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const worksiteId = z.coerce.number().int().positive().parse(req.body?.worksiteId);

    const [site] = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(and(eq(worksites.id, worksiteId), eq(worksites.userUid, uid)))
      .limit(1);
    if (!site) throw new AppError(404, 'Obra não encontrada.');

    const result = await syncAsoRecordsToControlSheetForWorksite(uid, worksiteId);
    res.json({ ok: true, ...result });
  } catch (error) {
    handleError(res, error, 'Erro ao sincronizar tabela oficial de Controle de ASOs.');
  }
});

// ============================================================
// OFFICIAL CPF BACKFILL ACROSS WORKERS, ASO & TRAVEL PASSENGERS
// Ensures every employee in ATMOSPHERE_ASO_CADASTRO has their
// exact formatted CPF (XXX.XXX.XXX-XX) populated in workers.document,
// aso_records.cpf, and travel_passengers.cpf (replacing legacy
// "AVA · Reg X" placeholders while preserving AVA/VA lookup in UI).
// ============================================================

const WORKERS_CPF_BACKFILL_ACTION = 'WORKERS_CPF_BACKFILL_2026_V2_RECOVERY';

async function ensureWorkersCpfBackfillForUser(uid: string) {
  try {
    const alreadyApplied = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.userUid, uid), eq(auditLogs.action, WORKERS_CPF_BACKFILL_ACTION)))
      .limit(1);

    if (alreadyApplied.length > 0) return;

    const ownerWorkers = await db
      .select({ id: workers.id, fullName: workers.fullName, document: workers.document })
      .from(workers)
      .where(eq(workers.userUid, uid));

    if (ownerWorkers.length === 0) return;

    await db.transaction(async (tx) => {
      let updatedWorkers = 0;
      let updatedAso = 0;
      let updatedPassengers = 0;

      const ownerAso = await tx
        .select({
          id: asoRecords.id,
          workerId: asoRecords.workerId,
          workerName: asoRecords.workerName,
          cpf: asoRecords.cpf,
        })
        .from(asoRecords)
        .where(eq(asoRecords.userUid, uid));

      const ownerPassengers = await tx
        .select({
          id: travelPassengers.id,
          workerId: travelPassengers.workerId,
          workerName: travelPassengers.workerName,
          cpf: travelPassengers.cpf,
        })
        .from(travelPassengers)
        .where(eq(travelPassengers.userUid, uid));

      // Build fallback CPF lookup from ASO and travel records in case a non-sheet worker lost their CPF
      const fallbackCpfByWorkerId = new Map<number, string>();
      for (const rec of ownerAso) {
        const d = (rec.cpf || '').replace(/\D/g, '');
        if (rec.workerId && d.length === 11 && !fallbackCpfByWorkerId.has(rec.workerId)) {
          fallbackCpfByWorkerId.set(rec.workerId, formatCpf(d));
        }
      }
      for (const p of ownerPassengers) {
        const d = (p.cpf || '').replace(/\D/g, '');
        if (p.workerId && d.length === 11 && !fallbackCpfByWorkerId.has(p.workerId)) {
          fallbackCpfByWorkerId.set(p.workerId, formatCpf(d));
        }
      }

      const workerCpfById = new Map<number, string>();

      for (const w of ownerWorkers) {
        const currentDigits = (w.document || '').replace(/\D/g, '');
        const idx = findCanonicalAsoIndex(w.fullName, w.document);
        let targetCpf = '';

        if (idx >= 0) {
          targetCpf = formatCpf(ATMOSPHERE_ASO_CADASTRO[idx].cpf);
        } else if (currentDigits.length === 11) {
          targetCpf = formatCpf(currentDigits);
        } else if (fallbackCpfByWorkerId.has(w.id)) {
          targetCpf = fallbackCpfByWorkerId.get(w.id) || '';
        }

        if (targetCpf) {
          workerCpfById.set(w.id, targetCpf);
          if (w.document !== targetCpf) {
            await tx
              .update(workers)
              .set({ document: targetCpf })
              .where(and(eq(workers.userUid, uid), eq(workers.id, w.id)));
            updatedWorkers++;
          }
        }
      }

      for (const rec of ownerAso) {
        const currentDigits = (rec.cpf || '').replace(/\D/g, '');
        const idx = findCanonicalAsoIndex(rec.workerName, rec.cpf);
        let targetCpf = '';
        if (idx >= 0) {
          targetCpf = formatCpf(ATMOSPHERE_ASO_CADASTRO[idx].cpf);
        } else if (rec.workerId && workerCpfById.has(rec.workerId)) {
          targetCpf = workerCpfById.get(rec.workerId) || '';
        } else if (currentDigits.length === 11) {
          targetCpf = formatCpf(currentDigits);
        }

        if (targetCpf && rec.cpf !== targetCpf) {
          await tx
            .update(asoRecords)
            .set({ cpf: targetCpf, updatedAt: new Date() })
            .where(and(eq(asoRecords.userUid, uid), eq(asoRecords.id, rec.id)));
          updatedAso++;
        }
      }

      for (const p of ownerPassengers) {
        const currentDigits = (p.cpf || '').replace(/\D/g, '');
        const idx = findCanonicalAsoIndex(p.workerName, p.cpf);
        let targetCpf = '';
        if (idx >= 0) {
          targetCpf = formatCpf(ATMOSPHERE_ASO_CADASTRO[idx].cpf);
        } else if (p.workerId && workerCpfById.has(p.workerId)) {
          targetCpf = workerCpfById.get(p.workerId) || '';
        } else if (currentDigits.length === 11) {
          targetCpf = formatCpf(currentDigits);
        }

        if (targetCpf && p.cpf !== targetCpf) {
          await tx
            .update(travelPassengers)
            .set({ cpf: targetCpf })
            .where(and(eq(travelPassengers.userUid, uid), eq(travelPassengers.id, p.id)));
          updatedPassengers++;
        }
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: WORKERS_CPF_BACKFILL_ACTION,
        entityType: 'workers',
        entityId: null,
        summary: `CPFs atualizados pela planilha oficial de Cadastro: ${updatedWorkers} funcionário(s), ${updatedAso} ASO(s) e ${updatedPassengers} registro(s) de viagem.`,
      });
    });
  } catch (err) {
    console.error('ensureWorkersCpfBackfillForUser error:', err);
  }
}

// ============================================================
// DEFAULT OPERATIONAL AREA: SERRA (CARPINTARIA NO TÉRREO)
// Seeds a ready-to-use "Serra — Carpintaria" team once per user
// so carpenters working at the ground-level saw bench can be
// assigned and filtered across all modules immediately.
// ============================================================

const SERRA_AREA_INIT_ACTION = 'SERRA_AREA_INIT_2026_V1';

async function ensureSerraAreaForUser(uid: string) {
  try {
    const alreadyApplied = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.userUid, uid), eq(auditLogs.action, SERRA_AREA_INIT_ACTION)))
      .limit(1);

    if (alreadyApplied.length > 0) return;

    const ownerSites = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(eq(worksites.userUid, uid));

    if (ownerSites.length === 0) return;

    const ownerTeams = await db
      .select({
        id: teams.id,
        worksiteId: teams.worksiteId,
        name: teams.name,
        specialty: teams.specialty,
      })
      .from(teams)
      .where(eq(teams.userUid, uid));

    await db.transaction(async (tx) => {
      let createdCount = 0;
      for (const site of ownerSites) {
        const siteTeams = ownerTeams.filter((t) => t.worksiteId === site.id);
        const alreadyHasSerra = siteTeams.some((t) =>
          parseTeamTowers(t).some((area) => area.toLowerCase() === 'serra')
        );
        if (alreadyHasSerra) continue;

        await tx.insert(teams).values({
          userUid: uid,
          worksiteId: site.id,
          name: 'Serra — Carpintaria',
          leaderName: '',
          specialty: 'Carpintaria (Térreo) · Serra',
          active: true,
        });
        createdCount++;
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: SERRA_AREA_INIT_ACTION,
        entityType: 'teams',
        entityId: null,
        summary: `Área da Serra (Carpintaria no térreo) configurada automaticamente (${createdCount} equipe(s) criada(s)).`,
      });
    });
  } catch (err) {
    console.error('ensureSerraAreaForUser error:', err);
  }
}

// ============================================================
// DECEMBER 2026 RECESSO & DERICK START DATE SYNC
// 1. Sets Derick Soares Daniel hireDate = '2026-12-07' and removes
//    any attendance records before 2026-12-07.
// 2. Confirms/syncs the Recesso trip (18/12/2026 -> 04/01/2027)
//    with open travel-day schedule on 18/12 and all active workers.
// 3. Marks 'recesso' on attendance from 2026-12-19 to 2027-01-03
//    (leaving 2026-12-18 open for travel-day hours and 2027-01-04
//    open for normal return).
// ============================================================

const DEC2026_RECESSO_AND_DERICK_SYNC_ACTION = 'DEC2026_RECESSO_AND_CADASTRO_DATES_SYNC_V1';

function buildRecessoDec2026Dates(): string[] {
  const dates: string[] = [];
  const startDt = new Date(Date.UTC(2026, 11, 19)); // 2026-12-19
  const endDt = new Date(Date.UTC(2027, 0, 3)); // 2027-01-03
  for (let dt = new Date(startDt); dt <= endDt; dt.setUTCDate(dt.getUTCDate() + 1)) {
    dates.push(dt.toISOString().slice(0, 10));
  }
  return dates;
}

async function ensureDec2026RecessoAndDerickSyncForUser(uid: string) {
  try {
    const alreadyApplied = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.userUid, uid),
          eq(auditLogs.action, DEC2026_RECESSO_AND_DERICK_SYNC_ACTION)
        )
      )
      .limit(1);

    if (alreadyApplied.length > 0) return;

    const ownerSites = await db
      .select({ id: worksites.id })
      .from(worksites)
      .where(eq(worksites.userUid, uid));

    if (ownerSites.length === 0) return;

    const primarySiteId = ownerSites[0].id;
    const recessoDates = buildRecessoDec2026Dates();
    const recessoDateSet = new Set(recessoDates);

    await db.transaction(async (tx) => {
      const allUserWorkers = await tx
        .select()
        .from(workers)
        .where(eq(workers.userUid, uid));

      const allUserTeams = await tx
        .select()
        .from(teams)
        .where(eq(teams.userUid, uid));
      const teamMap = new Map(allUserTeams.map((t) => [t.id, t]));

      const allUserAso = await tx
        .select({
          id: asoRecords.id,
          workerId: asoRecords.workerId,
          workerName: asoRecords.workerName,
          cpf: asoRecords.cpf,
          admissionDate: asoRecords.admissionDate,
        })
        .from(asoRecords)
        .where(eq(asoRecords.userUid, uid));

      const cpfByWorkerId = new Map<number, string>();
      const cpfByNormName = new Map<string, string>();
      const asoAdmissionByWorkerId = new Map<number, string>();
      for (const a of allUserAso) {
        const cleanCpf = a.cpf ? formatCpf(a.cpf) : '';
        if (cleanCpf) {
          if (a.workerId) cpfByWorkerId.set(a.workerId, cleanCpf);
          cpfByNormName.set(normPersonKey(a.workerName), cleanCpf);
        }
        if (a.workerId && a.admissionDate && /^\d{4}-\d{2}-\d{2}$/.test(a.admissionDate)) {
          asoAdmissionByWorkerId.set(a.workerId, a.admissionDate);
        }
      }

      // 1. Sync every employee's official start date (hireDate) from ASO/Cadastro sheet
      //    (Derick Soares Daniel explicitly starts 2026-12-07; Antonio dos Reis Pereira starts 2026-12-03;
      //    all other employees follow their official admissionDate in ATMOSPHERE_ASO_CADASTRO)
      //    and remove any attendance records prior to each worker's start date.
      let updatedHireDates = 0;
      let removedPreAdmissionAttendance = 0;

      for (const wk of allUserWorkers) {
        const normName = normPersonKey(wk.fullName);
        const cpfDigits = normCpfDigits(wk.document || '');
        const isDerick = normName === 'derick soares daniel' || cpfDigits === '49115977803';
        const canonicalIdx = findCanonicalAsoIndex(wk.fullName, wk.document);
        const canonicalAdmission =
          canonicalIdx >= 0 ? ATMOSPHERE_ASO_CADASTRO[canonicalIdx].admissionDate || '' : '';

        const resolvedHireDate = isDerick
          ? '2026-12-07'
          : canonicalAdmission || asoAdmissionByWorkerId.get(wk.id) || wk.hireDate || '';

        if (resolvedHireDate && /^\d{4}-\d{2}-\d{2}$/.test(resolvedHireDate)) {
          if (wk.hireDate !== resolvedHireDate) {
            await tx
              .update(workers)
              .set({ hireDate: resolvedHireDate })
              .where(and(eq(workers.userUid, uid), eq(workers.id, wk.id)));
            wk.hireDate = resolvedHireDate;
            updatedHireDates++;
          }

          if (isDerick || !asoAdmissionByWorkerId.has(wk.id)) {
            await tx
              .update(asoRecords)
              .set({ admissionDate: resolvedHireDate, updatedAt: new Date() })
              .where(and(eq(asoRecords.userUid, uid), eq(asoRecords.workerId, wk.id)));
          }

          const deletedRows = await tx
            .delete(attendanceRecords)
            .where(
              and(
                eq(attendanceRecords.userUid, uid),
                eq(attendanceRecords.workerId, wk.id),
                lt(attendanceRecords.date, resolvedHireDate)
              )
            )
            .returning({ id: attendanceRecords.id });
          removedPreAdmissionAttendance += deletedRows.length;
        }
      }

      // 2. Ensure Recesso trip (18/12/2026 -> 04/01/2027) exists with open 18/12 schedule & all active workers
      const activeWorkers = allUserWorkers
        .filter((w) => w.status === 'ativo' && findMatchingDec2026RosterEntry(w.fullName) !== null)
        .sort((a, b) => a.fullName.localeCompare(b.fullName, 'pt-BR', { sensitivity: 'base' }));

      const existingTrips = await tx
        .select()
        .from(travelTrips)
        .where(eq(travelTrips.userUid, uid));

      let recessoTrip = existingTrips.find(
        (t) => t.tripType === 'recesso' && t.departureDate === '2026-12-18'
      );
      if (!recessoTrip) {
        recessoTrip = existingTrips.find((t) => t.tripType === 'recesso');
      }

      const openScheduleNote =
        'Parada geral para recesso de fim de ano. Saída em 18/12/2026 (sexta-feira — expediente reduzido até 16h) e retorno em 04/01/2027.';

      if (recessoTrip) {
        const [updatedTrip] = await tx
          .update(travelTrips)
          .set({
            departureDate: '2026-12-18',
            returnDate: '2027-01-04',
            absentDates: recessoDates.join(','),
            notes: openScheduleNote,
            updatedAt: new Date(),
          })
          .where(and(eq(travelTrips.userUid, uid), eq(travelTrips.id, recessoTrip.id)))
          .returning();
        recessoTrip = updatedTrip;
      } else {
        const [insertedTrip] = await tx
          .insert(travelTrips)
          .values({
            userUid: uid,
            worksiteId: primarySiteId,
            title: 'Recesso de Fim de Ano — Todas as Equipes',
            tripType: 'recesso',
            towers: 'Todas as Torres',
            departureDate: '2026-12-18',
            returnDate: '2027-01-04',
            absentDates: recessoDates.join(','),
            notes: openScheduleNote,
            mealOverridesJson: '{}',
          })
          .returning();
        recessoTrip = insertedTrip;
      }

      const existingRecessoPassengers = await tx
        .select()
        .from(travelPassengers)
        .where(
          and(eq(travelPassengers.userUid, uid), eq(travelPassengers.tripId, recessoTrip.id))
        );
      const passengerWorkerIdSet = new Set(
        existingRecessoPassengers
          .map((p) => p.workerId)
          .filter((id): id is number => id != null)
      );
      const passengerNormNameSet = new Set(
        existingRecessoPassengers.map((p) => normPersonKey(p.workerName))
      );

      const missingPassengers = activeWorkers
        .filter(
          (wk) =>
            !passengerWorkerIdSet.has(wk.id) &&
            !passengerNormNameSet.has(normPersonKey(wk.fullName))
        )
        .map((wk) => {
          const tm = wk.teamId ? teamMap.get(wk.teamId) : undefined;
          const towerLabel = tm ? extractTeamTower(tm) : 'Obra Geral';
          const docDigits = normCpfDigits(wk.document || '');
          const cpfResolved =
            cpfByWorkerId.get(wk.id) ||
            cpfByNormName.get(normPersonKey(wk.fullName)) ||
            (docDigits.length === 11 ? formatCpf(docDigits) : '');
          return {
            userUid: uid,
            tripId: recessoTrip!.id,
            worksiteId: recessoTrip!.worksiteId,
            workerId: wk.id,
            workerName: wk.fullName,
            cpf: cpfResolved,
            role: wk.role,
            tower: towerLabel,
            travelStatus: 'ida_volta' as const,
            stayingForFridayDinner: false,
            notes: '',
          };
        });

      if (missingPassengers.length > 0) {
        await tx.insert(travelPassengers).values(missingPassengers);
      }

      // 3. Populate 'recesso' on attendanceRecords from 2026-12-19 to 2027-01-03 (leaving 18/12 and 04/01 open)
      const existingAttendance = await tx
        .select()
        .from(attendanceRecords)
        .where(eq(attendanceRecords.userUid, uid));

      const existingByWorkerDate = new Map<string, typeof existingAttendance[number]>();
      for (const rec of existingAttendance) {
        if (recessoDateSet.has(rec.date)) {
          existingByWorkerDate.set(`${rec.workerId}_${rec.date}`, rec);
        }
      }

      const toInsert: Array<{
        userUid: string;
        worksiteId: number;
        workerId: number;
        teamId: number | null;
        date: string;
        status: string;
        clockIn: string;
        lunchOut: string;
        lunchIn: string;
        clockOut: string;
        regularHours: number;
        overtimeHours: number;
        notes: string;
        isFinalized: boolean;
      }> = [];
      const toUpgradeIds: number[] = [];

      for (const wk of activeWorkers) {
        const targetWorksiteId = wk.worksiteId ?? primarySiteId;
        const hireDate = wk.hireDate || '';
        for (const dStr of recessoDates) {
          if (hireDate && /^\d{4}-\d{2}-\d{2}$/.test(hireDate) && dStr < hireDate) {
            continue;
          }
          const existing = existingByWorkerDate.get(`${wk.id}_${dStr}`);
          if (existing) {
            if (!existing.isFinalized && existing.status === 'ferias_col') {
              toUpgradeIds.push(existing.id);
            }
            continue;
          }
          toInsert.push({
            userUid: uid,
            worksiteId: targetWorksiteId,
            workerId: wk.id,
            teamId: wk.teamId ?? null,
            date: dStr,
            status: 'recesso',
            clockIn: '',
            lunchOut: '',
            lunchIn: '',
            clockOut: '',
            regularHours: 0,
            overtimeHours: 0,
            notes: 'Recesso de fim de ano (retorno em 04/01/2027)',
            isFinalized: false,
          });
        }
      }

      if (toUpgradeIds.length > 0) {
        for (let i = 0; i < toUpgradeIds.length; i += 400) {
          await tx
            .update(attendanceRecords)
            .set({
              status: 'recesso',
              regularHours: 0,
              overtimeHours: 0,
              notes: 'Recesso de fim de ano (retorno em 04/01/2027)',
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(attendanceRecords.userUid, uid),
                inArray(attendanceRecords.id, toUpgradeIds.slice(i, i + 400))
              )
            );
        }
      }

      if (toInsert.length > 0) {
        for (let i = 0; i < toInsert.length; i += 400) {
          await tx.insert(attendanceRecords).values(toInsert.slice(i, i + 400));
        }
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: DEC2026_RECESSO_AND_DERICK_SYNC_ACTION,
        entityType: 'attendance',
        entityId: primarySiteId,
        summary: `Ponto e recesso sincronizados com o Cadastro: ${updatedHireDates} data(s) de admissão atualizada(s) (Derick em 07/12/2026), ${removedPreAdmissionAttendance} registro(s) pré-admissão removido(s), viagem de recesso 18/12→04/01 confirmada com horário do dia 18/12 em aberto (+${missingPassengers.length} passageiro(s)), e ${toInsert.length + toUpgradeIds.length} marcação(ões) de Recesso aplicadas (19/12 a 03/01).`,
      });
    });
  } catch (err) {
    console.error('ensureDec2026RecessoAndDerickSyncForUser error:', err);
  }
}

const FRIDAY_16H_SCHEDULE_SYNC_ACTION = 'FRIDAY_16H_SCHEDULE_SYNC_V1';

/**
 * One-time idempotent sync aligning Friday shifts to 16:00 (expediente reduzido):
 * 1. Updates Friday travel trip notes that still say "(horário em aberto)" to "(sexta-feira — expediente reduzido até 16h)".
 * 2. Updates non-finalized Friday attendance records with status 'presente', clockOut '17:00', and overtimeHours 0 to clockOut '16:00'.
 */
async function ensureFriday16hScheduleSyncForUser(uid: string) {
  try {
    const alreadyDone = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(eq(auditLogs.userUid, uid), eq(auditLogs.action, FRIDAY_16H_SCHEDULE_SYNC_ACTION))
      )
      .limit(1);
    if (alreadyDone.length > 0) return;

    await db.transaction(async (tx) => {
      const doneInsideTx = await tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(eq(auditLogs.userUid, uid), eq(auditLogs.action, FRIDAY_16H_SCHEDULE_SYNC_ACTION))
        )
        .limit(1);
      if (doneInsideTx.length > 0) return;

      const userTrips = await tx
        .select()
        .from(travelTrips)
        .where(eq(travelTrips.userUid, uid));

      let updatedTrips = 0;
      for (const trip of userTrips) {
        if (isFridayISO(trip.departureDate) && (trip.notes || '').includes('(horário em aberto)')) {
          const nextNotes = (trip.notes || '').replace(
            '(horário em aberto)',
            '(sexta-feira — expediente reduzido até 16h)'
          );
          await tx
            .update(travelTrips)
            .set({ notes: nextNotes, updatedAt: new Date() })
            .where(and(eq(travelTrips.userUid, uid), eq(travelTrips.id, trip.id)));
          updatedTrips++;
        }
      }

      const userAttendance = await tx
        .select({
          id: attendanceRecords.id,
          date: attendanceRecords.date,
          status: attendanceRecords.status,
          clockOut: attendanceRecords.clockOut,
          overtimeHours: attendanceRecords.overtimeHours,
          isFinalized: attendanceRecords.isFinalized,
        })
        .from(attendanceRecords)
        .where(eq(attendanceRecords.userUid, uid));

      const fridayRecordIdsToUpdate = userAttendance
        .filter(
          (rec) =>
            !rec.isFinalized &&
            rec.status === 'presente' &&
            rec.clockOut === '17:00' &&
            Number(rec.overtimeHours || 0) === 0 &&
            isFridayISO(rec.date)
        )
        .map((rec) => rec.id);

      for (let i = 0; i < fridayRecordIdsToUpdate.length; i += 400) {
        await tx
          .update(attendanceRecords)
          .set({ clockOut: '16:00', updatedAt: new Date() })
          .where(
            and(
              eq(attendanceRecords.userUid, uid),
              inArray(attendanceRecords.id, fridayRecordIdsToUpdate.slice(i, i + 400))
            )
          );
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: FRIDAY_16H_SCHEDULE_SYNC_ACTION,
        entityType: 'attendance',
        entityId: 0,
        summary: `Horário reduzido de sexta-feira até 16h aplicado: ${fridayRecordIdsToUpdate.length} registro(s) de ponto ajustado(s) para saída às 16:00 e ${updatedTrips} viagem(ns) atualizada(s).`,
      });
    });
  } catch (err) {
    console.error('ensureFriday16hScheduleSyncForUser error:', err);
  }
}

const DEC2026_ATTENDANCE_SHEET_AND_OT1_SYNC_ACTION = 'DEC2026_ATTENDANCE_SHEET_AND_OT1_SYNC_V1';

/**
 * One-time idempotent sync based on the updated December 2026 attendance sheet (apontamento_Dezembro.pdf — 106 employees):
 * 1. Ensures Elton Gomes da Silva (Order 6, Reg. 5) is present as an active worker with recesso marked 19/12..03/01.
 * 2. Removes ALL December 2026 attendance records (2026-12-01..2026-12-31) for any worker NOT listed in the 106-person sheet.
 * 3. For the 106 listed workers, adds +1h overtime ONLY on worked days in December 2026 where status === 'presente' AND overtimeHours === 0.
 *    NEVER modifies any existing overtime > 0, nor any falta, atestado, meio_periodo, declaracao_horas, recesso, ferias, feriado, etc.
 */
async function ensureDec2026AttendanceSheetSyncForUser(uid: string) {
  try {
    const alreadyDone = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.userUid, uid),
          eq(auditLogs.action, DEC2026_ATTENDANCE_SHEET_AND_OT1_SYNC_ACTION)
        )
      )
      .limit(1);
    if (alreadyDone.length > 0) return;

    await db.transaction(async (tx) => {
      const doneInsideTx = await tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.userUid, uid),
            eq(auditLogs.action, DEC2026_ATTENDANCE_SHEET_AND_OT1_SYNC_ACTION)
          )
        )
        .limit(1);
      if (doneInsideTx.length > 0) return;

      const userSites = await tx
        .select({ id: worksites.id, name: worksites.name })
        .from(worksites)
        .where(eq(worksites.userUid, uid));
      if (userSites.length === 0) return;

      const primarySite =
        userSites.find((s) => normPersonKey(s.name).includes('atmosphere')) ?? userSites[0];

      const allUserWorkers = await tx
        .select()
        .from(workers)
        .where(eq(workers.userUid, uid));

      // 1. Partition workers into IN-SHEET (105 active) vs OUT-OF-SHEET
      const inSheetWorkerIds: number[] = [];
      const outOfSheetWorkerIds: number[] = [];
      for (const wk of allUserWorkers) {
        if (findMatchingDec2026RosterEntry(wk.fullName)) {
          inSheetWorkerIds.push(wk.id);
        } else {
          outOfSheetWorkerIds.push(wk.id);
        }
      }

      // 3. Remove ALL December 2026 attendance records for workers NOT in the official 106-person sheet
      let removedOutOfSheetRecords = 0;
      if (outOfSheetWorkerIds.length > 0) {
        for (let i = 0; i < outOfSheetWorkerIds.length; i += 400) {
          const deleted = await tx
            .delete(attendanceRecords)
            .where(
              and(
                eq(attendanceRecords.userUid, uid),
                inArray(attendanceRecords.workerId, outOfSheetWorkerIds.slice(i, i + 400)),
                gte(attendanceRecords.date, '2026-12-01'),
                lte(attendanceRecords.date, '2026-12-31')
              )
            )
            .returning({ id: attendanceRecords.id });
          removedOutOfSheetRecords += deleted.length;
        }
      }

      // 4. For IN-SHEET workers: add +1h overtime ONLY on December 2026 records where status === 'presente' AND overtimeHours === 0
      const decRecords = await tx
        .select({
          id: attendanceRecords.id,
          workerId: attendanceRecords.workerId,
          date: attendanceRecords.date,
          status: attendanceRecords.status,
          overtimeHours: attendanceRecords.overtimeHours,
        })
        .from(attendanceRecords)
        .where(
          and(
            eq(attendanceRecords.userUid, uid),
            gte(attendanceRecords.date, '2026-12-01'),
            lte(attendanceRecords.date, '2026-12-31')
          )
        );

      const inSheetSet = new Set(inSheetWorkerIds);
      const recordIdsToAddOneHourOt = decRecords
        .filter(
          (rec) =>
            inSheetSet.has(rec.workerId) &&
            rec.status === 'presente' &&
            Number(rec.overtimeHours || 0) < 0.01
        )
        .map((rec) => rec.id);

      for (let i = 0; i < recordIdsToAddOneHourOt.length; i += 400) {
        await tx
          .update(attendanceRecords)
          .set({ overtimeHours: 1, updatedAt: new Date() })
          .where(
            and(
              eq(attendanceRecords.userUid, uid),
              inArray(attendanceRecords.id, recordIdsToAddOneHourOt.slice(i, i + 400))
            )
          );
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: DEC2026_ATTENDANCE_SHEET_AND_OT1_SYNC_ACTION,
        entityType: 'attendance',
        entityId: primarySite.id,
        summary: `Planilha de Apontamento de Dezembro (105 colaboradores ativos) aplicada: ${removedOutOfSheetRecords} registro(s) de ${outOfSheetWorkerIds.length} colaborador(es) fora da planilha removidos de dezembro, ${recordIdsToAddOneHourOt.length} diária(s) presentes sem HE atualizadas para +1h extra (mantendo HEs existentes, faltas, atestados e demais ocorrências intactos).`,
      });
    });
  } catch (err) {
    console.error('ensureDec2026AttendanceSheetSyncForUser error:', err);
  }
}

const VANDERLEI_ATTENDANCE_CLEANUP_ACTION = 'VANDERLEI_ATTENDANCE_CLEANUP_V1';

/**
 * One-time idempotent cleanup:
 * 1. Deletes ALL attendance records across every date for Vanderlei Santos Aragão.
 * 2. Deletes any leftover recesso attendance records (2027-01-01..2027-01-03) for workers outside the 106-person Dec sheet.
 */
async function ensureVanderleiAttendanceRemovalForUser(uid: string) {
  try {
    const alreadyDone = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(eq(auditLogs.userUid, uid), eq(auditLogs.action, VANDERLEI_ATTENDANCE_CLEANUP_ACTION))
      )
      .limit(1);
    if (alreadyDone.length > 0) return;

    await db.transaction(async (tx) => {
      const doneInsideTx = await tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(eq(auditLogs.userUid, uid), eq(auditLogs.action, VANDERLEI_ATTENDANCE_CLEANUP_ACTION))
        )
        .limit(1);
      if (doneInsideTx.length > 0) return;

      const allUserWorkers = await tx
        .select({ id: workers.id, fullName: workers.fullName })
        .from(workers)
        .where(eq(workers.userUid, uid));

      const vanderleiIds = allUserWorkers
        .filter((w) => normPersonKey(w.fullName).includes('vanderlei santos aragao'))
        .map((w) => w.id);

      let removedVanderleiRecords = 0;
      if (vanderleiIds.length > 0) {
        const deleted = await tx
          .delete(attendanceRecords)
          .where(
            and(
              eq(attendanceRecords.userUid, uid),
              inArray(attendanceRecords.workerId, vanderleiIds)
            )
          )
          .returning({ id: attendanceRecords.id });
        removedVanderleiRecords = deleted.length;
      }

      const outOfSheetIds = allUserWorkers
        .filter((w) => !findMatchingDec2026RosterEntry(w.fullName))
        .map((w) => w.id);

      let removedJanRecesso = 0;
      if (outOfSheetIds.length > 0) {
        const deletedJan = await tx
          .delete(attendanceRecords)
          .where(
            and(
              eq(attendanceRecords.userUid, uid),
              inArray(attendanceRecords.workerId, outOfSheetIds),
              gte(attendanceRecords.date, '2027-01-01'),
              lte(attendanceRecords.date, '2027-01-03')
            )
          )
          .returning({ id: attendanceRecords.id });
        removedJanRecesso = deletedJan.length;
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: VANDERLEI_ATTENDANCE_CLEANUP_ACTION,
        entityType: 'attendance',
        entityId: 0,
        summary: `Vanderlei Santos Aragão removido do apontamento (${removedVanderleiRecords} registro(s) apagados em todas as datas; ${removedJanRecesso} registro(s) de recesso 01–03/01 removidos de colaboradores fora da planilha).`,
      });
    });
  } catch (err) {
    console.error('ensureVanderleiAttendanceRemovalForUser error:', err);
  }
}

const DEC2026_TRAVEL_SHEET_SYNC_ACTION = 'DEC2026_ACTIVE_105_FULL_CLEANUP_V1';

/**
 * One-time idempotent sync aligning BOTH attendance and scheduled (non-concluded) travel trips
 * with the exact 105 active employees from apontamento_Dezembro.pdf (excluding Row 6 Elton Gomes da Silva
 * which is marked in solid red / dismissed in the PDF, plus all other non-sheet workers):
 * 1. Marks Elton Gomes da Silva as 'desligado' and removes ALL his attendance records across all dates.
 * 2. Removes ALL Dec 2026 & Jan 1–3, 2027 attendance records for every worker NOT in the 105 active employees.
 * 3. Preserves EVERY confirmed passenger on scheduled trips who IS in the 105 active employees with their exact
 *    travelStatus & settings, and removes from scheduled trip passenger lists anyone NOT in the 105 active employees.
 * 4. Cleans removed passenger/worker IDs from trip mealOverridesJson (returnedPassengerIds / noDinnerWorkerIds).
 */
async function ensureDec2026TravelSheetSyncForUser(uid: string) {
  try {
    const alreadyDone = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(eq(auditLogs.userUid, uid), eq(auditLogs.action, DEC2026_TRAVEL_SHEET_SYNC_ACTION))
      )
      .limit(1);
    if (alreadyDone.length > 0) return;

    await db.transaction(async (tx) => {
      const doneInsideTx = await tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(eq(auditLogs.userUid, uid), eq(auditLogs.action, DEC2026_TRAVEL_SHEET_SYNC_ACTION))
        )
        .limit(1);
      if (doneInsideTx.length > 0) return;

      const allUserWorkers = await tx
        .select({
          id: workers.id,
          fullName: workers.fullName,
          status: workers.status,
          hireDate: workers.hireDate,
        })
        .from(workers)
        .where(eq(workers.userUid, uid));

      const workerById = new Map(allUserWorkers.map((w) => [w.id, w]));

      // 1. Identify ALL workers NOT in the 105 active employees from apontamento_Dezembro.pdf
      //    (including Row 6 Elton Gomes da Silva highlighted in solid red, Vanderlei Santos Aragão, etc.)
      //    Exclude only hypothetical future hires with hireDate >= '2027-01-01'.
      const outOfSheetWorkers = allUserWorkers.filter((w) => {
        if (findMatchingDec2026RosterEntry(w.fullName) !== null) return false;
        const isFutureHire = Boolean(
          w.hireDate && /^\d{4}-\d{2}-\d{2}$/.test(w.hireDate) && w.hireDate >= '2027-01-01'
        );
        return !isFutureHire;
      });
      const outOfSheetWorkerIds = outOfSheetWorkers.map((w) => w.id);

      let removedOutOfSheetAttendance = 0;
      let deactivatedOutOfSheetWorkers = 0;
      if (outOfSheetWorkerIds.length > 0) {
        // Delete ALL attendance records across all dates for every non-sheet worker
        for (let i = 0; i < outOfSheetWorkerIds.length; i += 400) {
          const delAtt = await tx
            .delete(attendanceRecords)
            .where(
              and(
                eq(attendanceRecords.userUid, uid),
                inArray(attendanceRecords.workerId, outOfSheetWorkerIds.slice(i, i + 400))
              )
            )
            .returning({ id: attendanceRecords.id });
          removedOutOfSheetAttendance += delAtt.length;
        }

        // Mark all non-sheet workers still active/afastado as 'desligado' so they are removed from attendance & travel everywhere
        const toDeactivateIds = outOfSheetWorkers
          .filter((w) => w.status !== 'desligado')
          .map((w) => w.id);
        if (toDeactivateIds.length > 0) {
          for (let i = 0; i < toDeactivateIds.length; i += 400) {
            await tx
              .update(workers)
              .set({ status: 'desligado' })
              .where(
                and(
                  eq(workers.userUid, uid),
                  inArray(workers.id, toDeactivateIds.slice(i, i + 400))
                )
              );
          }
          deactivatedOutOfSheetWorkers = toDeactivateIds.length;
        }
      }

      // 3. Clean scheduled (non-concluded) travel trips: keep all confirmed 105-sheet passengers & their statuses, remove non-sheet
      const userTrips = await tx
        .select()
        .from(travelTrips)
        .where(eq(travelTrips.userUid, uid));

      const scheduledTrips = userTrips.filter((t) => {
        const overrides = parseMealOverrides(t.mealOverridesJson);
        return overrides.tripStatus !== 'concluida';
      });

      let removedPassengersCount = 0;
      let cleanedTripsCount = 0;

      for (const trip of scheduledTrips) {
        const tripPassengersList = await tx
          .select()
          .from(travelPassengers)
          .where(and(eq(travelPassengers.userUid, uid), eq(travelPassengers.tripId, trip.id)));

        const toRemoveIds: number[] = [];
        for (const p of tripPassengersList) {
          const linkedWorker = p.workerId ? workerById.get(p.workerId) : undefined;
          const inSheet =
            findMatchingDec2026RosterEntry(p.workerName) !== null ||
            (linkedWorker ? findMatchingDec2026RosterEntry(linkedWorker.fullName) !== null : false);
          if (!inSheet) {
            toRemoveIds.push(p.id);
          }
        }

        if (toRemoveIds.length > 0) {
          for (let i = 0; i < toRemoveIds.length; i += 400) {
            await tx
              .delete(travelPassengers)
              .where(
                and(
                  eq(travelPassengers.userUid, uid),
                  inArray(travelPassengers.id, toRemoveIds.slice(i, i + 400))
                )
              );
          }
          removedPassengersCount += toRemoveIds.length;
        }

        // Clean mealOverridesJson references to removed passengers or out-of-sheet workers
        const overrides = parseMealOverrides(trip.mealOverridesJson);
        const removedSet = new Set(toRemoveIds);
        let overridesChanged = false;

        if (Array.isArray(overrides.returnedPassengerIds)) {
          const filteredReturned = overrides.returnedPassengerIds.filter(
            (pid) => !removedSet.has(pid)
          );
          if (filteredReturned.length !== overrides.returnedPassengerIds.length) {
            overrides.returnedPassengerIds = filteredReturned;
            overridesChanged = true;
          }
        }
        if (overrides.returnedDates && typeof overrides.returnedDates === 'object') {
          for (const pid of toRemoveIds) {
            if (String(pid) in overrides.returnedDates) {
              delete overrides.returnedDates[String(pid)];
              overridesChanged = true;
            }
          }
        }
        if (Array.isArray(overrides.noDinnerWorkerIds)) {
          const filteredNoDinner = overrides.noDinnerWorkerIds.filter((wid) => {
            const wk = workerById.get(wid);
            return wk ? findMatchingDec2026RosterEntry(wk.fullName) !== null : false;
          });
          if (filteredNoDinner.length !== overrides.noDinnerWorkerIds.length) {
            overrides.noDinnerWorkerIds = filteredNoDinner;
            overridesChanged = true;
          }
        }

        if (overridesChanged) {
          await tx
            .update(travelTrips)
            .set({ mealOverridesJson: JSON.stringify(overrides), updatedAt: new Date() })
            .where(and(eq(travelTrips.userUid, uid), eq(travelTrips.id, trip.id)));
        }

        if (toRemoveIds.length > 0 || overridesChanged) {
          cleanedTripsCount++;
        }
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: DEC2026_TRAVEL_SHEET_SYNC_ACTION,
        entityType: 'travel_trip',
        entityId: 0,
        summary: `Alinhamento completo à planilha de dezembro (105 ativos, sem Elton Gomes da Silva que estava em vermelho): ${deactivatedOutOfSheetWorkers} colaborador(es) fora da planilha marcados como desligados, ${removedOutOfSheetAttendance} registro(s) de ponto removidos, ${removedPassengersCount} passageiro(s) fora da planilha removidos em ${cleanedTripsCount} viagem(ns) agendada(s), preservando todos os confirmados e seus status.`,
      });
    });
  } catch (err) {
    console.error('ensureDec2026TravelSheetSyncForUser error:', err);
  }
}

const DEC2026_JOSIEL_EDIVALDO_EDSON_FIX_ACTION = 'DEC2026_JOSIEL_EDIVALDO_EDSON_ATTENDANCE_FIX_V1';

/**
 * One-time idempotent attendance adjustment for December 2026:
 * 1. Josiel da Silva Soares & Edivaldo Lima da Silva:
 *    - Ensures hireDate does not block Dec 1–7, 2026.
 *    - Marks worked days from 2026-12-01 to 2026-12-07 as 'presente' with +1h overtime where missing
 *      (Mon–Fri always included; Sat 2026-12-05 included automatically if the worksite worked that Saturday;
 *       Sun 2026-12-06 excluded unless team worked Sunday).
 * 2. Édson Flávio Batista da Silva:
 *    - Marks 2026-12-16, 2026-12-17, and 2026-12-18 as 'falta' (expired paternity leave),
 *      preserving all earlier paternity leave days and subsequent recesso days.
 */
async function ensureDec2026JosielEdivaldoEdsonFixForUser(uid: string) {
  try {
    const alreadyDone = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.userUid, uid),
          eq(auditLogs.action, DEC2026_JOSIEL_EDIVALDO_EDSON_FIX_ACTION)
        )
      )
      .limit(1);
    if (alreadyDone.length > 0) return;

    await db.transaction(async (tx) => {
      const doneInsideTx = await tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.userUid, uid),
            eq(auditLogs.action, DEC2026_JOSIEL_EDIVALDO_EDSON_FIX_ACTION)
          )
        )
        .limit(1);
      if (doneInsideTx.length > 0) return;

      const userSites = await tx
        .select({ id: worksites.id, name: worksites.name })
        .from(worksites)
        .where(eq(worksites.userUid, uid));
      if (userSites.length === 0) return;

      const primarySite =
        userSites.find((s) => normPersonKey(s.name).includes('atmosphere')) ?? userSites[0];

      const allUserWorkers = await tx
        .select({
          id: workers.id,
          fullName: workers.fullName,
          worksiteId: workers.worksiteId,
          teamId: workers.teamId,
          hireDate: workers.hireDate,
        })
        .from(workers)
        .where(eq(workers.userUid, uid));

      const josiel = allUserWorkers.find((w) => {
        const k = normPersonKey(w.fullName);
        return k === 'josiel da silva soares' || k.startsWith('josiel da silva');
      });
      const edivaldo = allUserWorkers.find((w) => {
        const k = normPersonKey(w.fullName);
        return k === 'edivaldo lima da silva' || k.startsWith('edivaldo lima');
      });
      const edsonFlavio = allUserWorkers.find((w) => {
        const k = normPersonKey(w.fullName);
        return k === 'edson flavio batista da silva' || k.startsWith('edson flavio');
      });

      const targetPresentWorkers = [josiel, edivaldo].filter(
        (w): w is NonNullable<typeof w> => Boolean(w)
      );

      // Inspect existing Dec 1–7 records across the team to detect whether Sat 05/12 was a worked day
      const earlyDecRecords = await tx
        .select({
          workerId: attendanceRecords.workerId,
          date: attendanceRecords.date,
          status: attendanceRecords.status,
        })
        .from(attendanceRecords)
        .where(
          and(
            eq(attendanceRecords.userUid, uid),
            gte(attendanceRecords.date, '2026-12-01'),
            lte(attendanceRecords.date, '2026-12-07')
          )
        );

      const presentCountByDate = new Map<string, number>();
      for (const r of earlyDecRecords) {
        if (r.status === 'presente') {
          presentCountByDate.set(r.date, (presentCountByDate.get(r.date) ?? 0) + 1);
        }
      }

      const workedDatesDec1To7: string[] = [
        '2026-12-01',
        '2026-12-02',
        '2026-12-03',
        '2026-12-04',
      ];
      if ((presentCountByDate.get('2026-12-05') ?? 0) >= 5) {
        workedDatesDec1To7.push('2026-12-05');
      }
      if ((presentCountByDate.get('2026-12-06') ?? 0) >= 20) {
        workedDatesDec1To7.push('2026-12-06');
      }
      workedDatesDec1To7.push('2026-12-07');

      let presentInsertedOrUpdated = 0;

      for (const wk of targetPresentWorkers) {
        // Ensure hireDate doesn't accidentally hide Dec 1–7
        if (wk.hireDate && /^\d{4}-\d{2}-\d{2}$/.test(wk.hireDate) && wk.hireDate > '2026-12-01') {
          await tx
            .update(workers)
            .set({ hireDate: '2026-12-01' })
            .where(and(eq(workers.userUid, uid), eq(workers.id, wk.id)));
        }

        const existingRows = await tx
          .select()
          .from(attendanceRecords)
          .where(
            and(
              eq(attendanceRecords.userUid, uid),
              eq(attendanceRecords.workerId, wk.id),
              gte(attendanceRecords.date, '2026-12-01'),
              lte(attendanceRecords.date, '2026-12-07')
            )
          );
        const existingByDate = new Map(existingRows.map((r) => [r.date, r]));

        const targetWorksiteId = wk.worksiteId ?? primarySite.id;

        for (const d of workedDatesDec1To7) {
          const clockOut = getDefaultClockOutForDate(d);
          const calc = calculateJourneyHours('presente', '07:00', '11:30', '12:30', clockOut);
          const existing = existingByDate.get(d);

          if (!existing) {
            await tx.insert(attendanceRecords).values({
              userUid: uid,
              worksiteId: targetWorksiteId,
              workerId: wk.id,
              teamId: wk.teamId ?? null,
              date: d,
              status: 'presente',
              clockIn: '07:00',
              lunchOut: '11:30',
              lunchIn: '12:30',
              clockOut,
              regularHours: calc.regularHours,
              overtimeHours: 1,
              notes: '',
              isFinalized: false,
            });
            presentInsertedOrUpdated++;
          } else if (
            existing.status === 'pre_admissao' ||
            (existing.status === 'presente' && Number(existing.overtimeHours || 0) < 0.01)
          ) {
            await tx
              .update(attendanceRecords)
              .set({
                status: 'presente',
                clockIn: '07:00',
                lunchOut: '11:30',
                lunchIn: '12:30',
                clockOut,
                regularHours: calc.regularHours,
                overtimeHours: 1,
                updatedAt: new Date(),
              })
              .where(and(eq(attendanceRecords.userUid, uid), eq(attendanceRecords.id, existing.id)));
            presentInsertedOrUpdated++;
          }
        }
      }

      // 2. Édson Flávio Batista da Silva: mark 2026-12-16, 2026-12-17, 2026-12-18 as 'falta'
      const edsonFaltaDates = ['2026-12-16', '2026-12-17', '2026-12-18'];
      let edsonFaltaUpdated = 0;

      if (edsonFlavio) {
        const existingEdsonRows = await tx
          .select()
          .from(attendanceRecords)
          .where(
            and(
              eq(attendanceRecords.userUid, uid),
              eq(attendanceRecords.workerId, edsonFlavio.id),
              inArray(attendanceRecords.date, edsonFaltaDates)
            )
          );
        const existingByDate = new Map(existingEdsonRows.map((r) => [r.date, r]));
        const targetWorksiteId = edsonFlavio.worksiteId ?? primarySite.id;

        for (const d of edsonFaltaDates) {
          const existing = existingByDate.get(d);
          if (existing) {
            await tx
              .update(attendanceRecords)
              .set({
                status: 'falta',
                clockIn: '',
                lunchOut: '',
                lunchIn: '',
                clockOut: '',
                regularHours: 0,
                overtimeHours: 0,
                notes: 'Falta — licença paternidade expirada',
                updatedAt: new Date(),
              })
              .where(and(eq(attendanceRecords.userUid, uid), eq(attendanceRecords.id, existing.id)));
          } else {
            await tx.insert(attendanceRecords).values({
              userUid: uid,
              worksiteId: targetWorksiteId,
              workerId: edsonFlavio.id,
              teamId: edsonFlavio.teamId ?? null,
              date: d,
              status: 'falta',
              clockIn: '',
              lunchOut: '',
              lunchIn: '',
              clockOut: '',
              regularHours: 0,
              overtimeHours: 0,
              notes: 'Falta — licença paternidade expirada',
              isFinalized: false,
            });
          }
          edsonFaltaUpdated++;
        }
      }

      await tx.insert(auditLogs).values({
        userUid: uid,
        action: DEC2026_JOSIEL_EDIVALDO_EDSON_FIX_ACTION,
        entityType: 'attendance',
        entityId: primarySite.id,
        summary: `Ajuste pontual de dezembro/2026: Josiel da Silva Soares e Edivaldo Lima da Silva lançados como Presente + 1h extra em 01–07/12 (${presentInsertedOrUpdated} registro(s) em ${workedDatesDec1To7.length} dia(s) útil(eis)); Édson Flávio Batista da Silva marcado como Falta nos dias 16, 17 e 18/12 (${edsonFaltaUpdated} registro(s)).`,
      });
    });
  } catch (err) {
    console.error('ensureDec2026JosielEdivaldoEdsonFixForUser error:', err);
  }
}




