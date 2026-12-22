import { formatCombinedTowerLabel, parseTeamTowers } from './teamRoster.ts';

export interface RuleItemLike {
  id: number;
  name: string;
  category?: string | null;
}

export interface RuleTeamLike {
  id: number;
  name: string;
  specialty: string;
}

export interface RuleWorkerLike {
  id: number;
  fullName: string;
  teamId?: number | null;
}

export interface RuleUnitLike {
  id: number;
  unitCode: string;
}

export interface RuleCheckoutLike {
  id: number;
  worksiteId: number;
  itemId: number;
  unitId?: number | null;
  workerId: number;
  tower: string;
  date: string;
  status: string;
}

export interface ElectricToolTowerConflict {
  checkoutId: number;
  holderWorkerId: number;
  holderName: string;
  holderRegisteredTower: string;
  itemName: string;
  unitCode: string | null;
  sharedTowers: string[];
  sharedTowersLabel: string;
  checkoutDate: string;
  message: string;
}

export interface ActiveElectricToolSummary {
  checkoutId: number;
  itemId: number;
  itemName: string;
  unitCode: string | null;
  workerId: number;
  workerName: string;
  towers: string[];
  towerLabel: string;
  date: string;
  status: string;
}

function normText(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const EXCLUDED_NON_POWER_TOOL_REGEX =
  /\b(discos?|brocas?|ponteiros?|ponteiras?|talhadeiras?|laminas?|escovas?\s*(de\s*)?carvao|carvao|extens(?:ao|oes)|cabos?|plugs?|tomadas?|adaptador|luvas?|oculos|capacetes?|botas?|botinas?|mascaras?|cintos?|coletes?|auricular|abafador|trenas?|niveis|nivel|prumos?|esquadros?|martelos?|marretas?|turquesa|torques|alicates?|chaves?|serrotes?|espatulas?|desempenadeiras?|colher\s*de\s*pedreiro|carriolas?|pas?)\b/i;

const ELECTRIC_TOOL_KEYWORD_REGEX =
  /\b(makita|maquita|serra\s*marmore|serra\s*circular|serra\s*tico[\s-]*tico|tico[\s-]*tico|furadeira|martelete|esmerilhadeira|lixadeira|parafusadeira|politriz|misturador\s*eletrico|tupia|plaina\s*eletrica|cortadora\s*eletrica|maquina\s*de\s*solda|inversora\s*de\s*solda|soprador\s*termico|vibrador\s*de\s*concreto)\b/i;

/**
 * Returns true ONLY for electric power tools (Maquita/Serra Mármore, Furadeira, Martelete,
 * Lixadeira, Esmerilhadeira, Serra Tico-Tico, Parafusadeira, etc.).
 * Explicitly excludes manual tools, EPIs, measurement tools (including Nível a Laser), and accessories.
 */
export function isElectricToolForTowerRule(item: { name: string; category?: string | null } | null | undefined): boolean {
  if (!item) return false;
  const n = normText(item.name);
  if (!n) return false;

  // Never block consumables, accessories, EPIs, or measurement tools even if mis-tagged
  if (EXCLUDED_NON_POWER_TOOL_REGEX.test(n) && !ELECTRIC_TOOL_KEYWORD_REGEX.test(n)) {
    return false;
  }

  if (item.category === 'ferramenta_eletrica') {
    return true;
  }

  // Only fallback to name matching when category is missing or ambiguous (never override EPI / medicao / acessorio)
  if (item.category === 'epi' || item.category === 'medicao' || item.category === 'acessorio') {
    return false;
  }

  return ELECTRIC_TOOL_KEYWORD_REGEX.test(n);
}

/**
 * Normalizes an electric tool into its operational tool family so two units or variants
 * of the same power tool type (e.g. "Maquita (Serra Mármore)" MAQ-01 & MAQ-02, or two Furadeiras)
 * are recognized as the same tool type under the per-tower rule.
 */
export function getElectricToolFamily(item: RuleItemLike): string {
  const n = normText(item.name);
  if (/\b(makita|maquita)\b/.test(n) && /\b9\s*(pol|polegadas?|")\b/.test(n)) {
    return 'makita_9pol';
  }
  if (/\b(makita|maquita|serra\s*marmore)\b/.test(n)) return 'makita_serra_marmore';
  if (/\bfuradeira\b/.test(n)) return 'furadeira';
  if (/\bmartelete\b/.test(n)) return 'martelete';
  if (/\besmerilhadeira\b/.test(n)) return 'esmerilhadeira';
  if (/\blixadeira\b/.test(n)) return 'lixadeira';
  if (/\bparafusadeira\b/.test(n)) return 'parafusadeira';
  if (/\btico[\s-]*tico\b/.test(n)) return 'serra_tico_tico';
  if (/\bserra\s*circular\b/.test(n)) return 'serra_circular';
  if (/\bpolitriz\b/.test(n)) return 'politriz';
  if (/\bmisturador\b/.test(n)) return 'misturador';
  if (/\bvibrador\b/.test(n)) return 'vibrador';
  if (/\bsolda\b/.test(n)) return 'maquina_solda';
  return `item:${item.id}`;
}

function filterConcreteTowers(towers: string[]): string[] {
  return towers.filter((tw) => !/^adm\b/i.test(tw) && !/^obra\b/i.test(tw));
}

/**
 * Resolves the concrete operational tower(s) for a worker/checkout:
 * 1. If an explicit tower/area was informed (e.g. "Torre A", "Torre G / H", "Serra"), uses it.
 * 2. Otherwise (when checkout destination is generic like "Obra" or empty), falls back to the
 *    worker's registered team tower(s) from Equipes (e.g. "Torre A").
 */
export function resolveOperationalTowersForRule(
  explicitTower: string | null | undefined,
  workerTeam: { name?: string; specialty?: string } | null | undefined
): string[] {
  const cleanedExplicit = (explicitTower || '').trim();
  if (
    cleanedExplicit &&
    !/^(obra|obra\s*geral|geral|sem\s*torre|almoxarifado|area\s*comum|área\s*comum|adm|adm\s*\/\s*obra)$/i.test(
      cleanedExplicit
    )
  ) {
    const fromExplicit = filterConcreteTowers(
      parseTeamTowers({ name: cleanedExplicit, specialty: '' })
    );
    if (fromExplicit.length > 0) {
      return fromExplicit;
    }
  }

  if (workerTeam) {
    return filterConcreteTowers(parseTeamTowers(workerTeam));
  }

  return [];
}

/**
 * Returns the concrete registered tower label for a worker from their team (e.g. "Torre A", "Torre A / B", "Serra"),
 * or empty string if the worker has no concrete tower (e.g. Adm / Liderança or unassigned).
 */
export function getWorkerRegisteredTowerLabel(
  workerTeam: { name?: string; specialty?: string } | null | undefined
): string {
  if (!workerTeam) return '';
  const towers = filterConcreteTowers(parseTeamTowers(workerTeam));
  if (towers.length === 0) return '';
  return formatCombinedTowerLabel(towers);
}

/**
 * Checks whether withdrawing `requestedItem` by `requestingWorkerId` for `requestedTower`
 * conflicts with the per-tower electric tool rule:
 * - Applies ONLY to electric tools (`isElectricToolForTowerRule`).
 * - Blocks when ANOTHER worker already holds an open (unreturned: `retirado` or `nao_devolvido`)
 *   checkout of the same electric tool (same itemId or same tool family) for an overlapping tower.
 */
export function findElectricToolTowerConflict(params: {
  worksiteId: number;
  requestingWorkerId: number;
  requestedTower: string | null | undefined;
  requestedItem: RuleItemLike;
  openCheckouts: RuleCheckoutLike[];
  itemMap: Map<number, RuleItemLike>;
  workerMap: Map<number, RuleWorkerLike>;
  teamMap: Map<number, RuleTeamLike>;
  unitMap?: Map<number, RuleUnitLike>;
}): ElectricToolTowerConflict | null {
  const {
    worksiteId,
    requestingWorkerId,
    requestedTower,
    requestedItem,
    openCheckouts,
    itemMap,
    workerMap,
    teamMap,
    unitMap,
  } = params;

  if (!isElectricToolForTowerRule(requestedItem)) {
    return null;
  }

  const requester = workerMap.get(requestingWorkerId);
  const requesterTeam = requester?.teamId ? teamMap.get(requester.teamId) : null;
  const requesterTowers = resolveOperationalTowersForRule(requestedTower, requesterTeam);
  if (requesterTowers.length === 0) {
    return null;
  }

  const requesterTowerKeys = new Set(requesterTowers.map((t) => t.toLowerCase()));
  const requestedFamily = getElectricToolFamily(requestedItem);

  for (const c of openCheckouts) {
    if (c.worksiteId !== worksiteId) continue;
    if (c.status !== 'retirado' && c.status !== 'nao_devolvido') continue;
    if (c.workerId === requestingWorkerId) continue;

    const existingItem = itemMap.get(c.itemId);
    if (!existingItem || !isElectricToolForTowerRule(existingItem)) continue;

    const sameItem =
      existingItem.id === requestedItem.id ||
      getElectricToolFamily(existingItem) === requestedFamily;
    if (!sameItem) continue;

    const holder = workerMap.get(c.workerId);
    const holderTeam = holder?.teamId ? teamMap.get(holder.teamId) : null;
    const holderTowers = resolveOperationalTowersForRule(c.tower, holderTeam);
    if (holderTowers.length === 0) continue;

    const sharedTowers = holderTowers.filter((ht) => requesterTowerKeys.has(ht.toLowerCase()));
    if (sharedTowers.length === 0) continue;

    const unitCode = c.unitId && unitMap ? unitMap.get(c.unitId)?.unitCode ?? null : null;
    const holderName = holder?.fullName || 'outro funcionário';
    const sharedTowersLabel = formatCombinedTowerLabel(sharedTowers);
    const holderRegisteredTower = getWorkerRegisteredTowerLabel(holderTeam);
    const unitTag = unitCode ? ` [${unitCode}]` : '';

    return {
      checkoutId: c.id,
      holderWorkerId: c.workerId,
      holderName,
      holderRegisteredTower,
      itemName: existingItem.name,
      unitCode,
      sharedTowers,
      sharedTowersLabel,
      checkoutDate: c.date,
      message: `Regra de ferramenta elétrica (${sharedTowersLabel}): "${existingItem.name}"${unitTag} já está retirada por ${holderName} nessa torre. Devolva a ferramenta atual antes de outro funcionário da mesma torre retirar outra igual.`,
    };
  }

  return null;
}

/**
 * Returns all currently open electric tool checkouts enriched with resolved tower(s),
 * for live visibility in Almoxarifado and Dashboard.
 */
export function getActiveElectricToolsSummary(params: {
  worksiteId?: number | null;
  checkouts: RuleCheckoutLike[];
  itemMap: Map<number, RuleItemLike>;
  workerMap: Map<number, RuleWorkerLike>;
  teamMap: Map<number, RuleTeamLike>;
  unitMap?: Map<number, RuleUnitLike>;
}): ActiveElectricToolSummary[] {
  const { worksiteId, checkouts, itemMap, workerMap, teamMap, unitMap } = params;
  const list: ActiveElectricToolSummary[] = [];

  for (const c of checkouts) {
    if (worksiteId && c.worksiteId !== worksiteId) continue;
    if (c.status !== 'retirado' && c.status !== 'nao_devolvido') continue;
    const item = itemMap.get(c.itemId);
    if (!item || !isElectricToolForTowerRule(item)) continue;

    const worker = workerMap.get(c.workerId);
    const team = worker?.teamId ? teamMap.get(worker.teamId) : null;
    const towers = resolveOperationalTowersForRule(c.tower, team);
    const towerLabel = towers.length > 0 ? formatCombinedTowerLabel(towers) : c.tower || 'Obra';
    const unitCode = c.unitId && unitMap ? unitMap.get(c.unitId)?.unitCode ?? null : null;

    list.push({
      checkoutId: c.id,
      itemId: item.id,
      itemName: item.name,
      unitCode,
      workerId: c.workerId,
      workerName: worker?.fullName || 'Funcionário',
      towers,
      towerLabel,
      date: c.date,
      status: c.status,
    });
  }

  return list.sort((a, b) =>
    a.towerLabel.localeCompare(b.towerLabel, 'pt-BR', { numeric: true, sensitivity: 'base' }) ||
    a.itemName.localeCompare(b.itemName, 'pt-BR', { sensitivity: 'base' })
  );
}
