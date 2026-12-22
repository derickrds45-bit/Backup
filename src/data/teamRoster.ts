export interface RosterWorkerDef {
  fullName: string;
  role: string;
  tower?: string;
}

export interface RosterTeamDef {
  key: string;
  name: string;
  leaderName: string;
  specialty: string;
  tower: string;
  workers: RosterWorkerDef[];
}

// Bump this version whenever new tower sheets are added so only missing teams/workers are synced once
export const TEAM_ROSTER_VERSION = 'v2_all_towers';

const PT_CONNECTORS = new Set(['da', 'de', 'do', 'dos', 'das', 'e']);

function normalizePersonName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[()[\].,;:/\\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function significantTokens(name: string): string[] {
  return normalizePersonName(name)
    .split(' ')
    .filter((t) => t.length > 0 && !PT_CONNECTORS.has(t));
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[b.length];
}

/**
 * Returns true if two worker names refer to the same or very similar person
 * (ignoring accents, Portuguese connectors, minor 1-letter spelling diffs,
 * or shortened versions like "Rafael de Jesus" vs "Rafael Jesus dos Santos").
 */
export function isSimilarWorkerName(nameA: string, nameB: string): boolean {
  const normA = normalizePersonName(nameA);
  const normB = normalizePersonName(nameB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  const tokA = significantTokens(nameA);
  const tokB = significantTokens(nameB);
  if (tokA.length === 0 || tokB.length === 0) return false;

  if (tokA.join(' ') === tokB.join(' ')) return true;

  // Check if all tokens of the shorter name (with >= 2 tokens) exist in the longer name
  const [shorter, longer] = tokA.length <= tokB.length ? [tokA, tokB] : [tokB, tokA];
  if (shorter.length >= 2) {
    const allMatched = shorter.every((st) =>
      longer.some((lt) => lt === st || (st.length >= 4 && lt.length >= 4 && levenshtein(st, lt) <= 1))
    );
    if (allMatched) return true;
  }

  // Same token count with tiny 1-char typo in at most 1 token (e.g., Michel vs Michell)
  if (tokA.length === tokB.length && tokA.length >= 2) {
    let diffs = 0;
    let totalDist = 0;
    for (let i = 0; i < tokA.length; i++) {
      const d = levenshtein(tokA[i], tokB[i]);
      if (d > 1) return false;
      if (d === 1) {
        diffs++;
        totalDist += d;
      }
    }
    if (diffs <= 1 && totalDist <= 1) return true;
  }

  // Single-word nickname/first-name match when one side is a single token (e.g. "Ernane" or "Derick")
  if (shorter.length === 1 && shorter[0].length >= 5) {
    if (longer[0] === shorter[0] || (longer[0].length >= 5 && levenshtein(longer[0], shorter[0]) <= 1)) {
      return true;
    }
  }

  return false;
}

export const TEAM_TOWER_FILTERS = ['Todas', 'Torre A', 'Torre B', 'Torre G', 'Torre H', 'Adm'] as const;
export type TeamTowerFilter = string;

const NON_TOWER_AREA_WORDS = new Set([
  'serra',
  'adm',
  'obra',
  'geral',
  'bloco',
  'blocos',
  'torre',
  'torres',
  'equipe',
  'carpintaria',
  'armacao',
  'armação',
  'forma',
  'alvenaria',
  'serventes',
]);

/**
 * Normalizes a user-supplied tower or operational area name into a consistent label:
 * - "c" / "torre c" / "Torre c" -> "Torre C"
 * - "1" / "torre 1" -> "Torre 1"
 * - "bloco 2" -> "Bloco 2"
 * - "serra" / "área da serra" / "serra circular" -> "Serra"
 * - "adm" / "administração" -> "Adm / Obra"
 */
export function normalizeTowerLabel(raw: string): string {
  const cleaned = (raw || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  if (/^(adm|adm\s*\/\s*obra|administra[çc][aã]o|lideran[çc]a|escrit[oó]rio)$/i.test(cleaned)) {
    return 'Adm / Obra';
  }
  if (
    /^(?:(?:[áa]rea|setor|banca)\s+(?:da\s+)?)?serra(?:\s*(?:circular|\(t[eé]rreo\)|t[eé]rreo))?$/i.test(
      cleaned
    )
  ) {
    return 'Serra';
  }
  const serraNumMatch = cleaned.match(/^serra\s+([a-z0-9]+)$/i);
  if (serraNumMatch) {
    return `Serra ${serraNumMatch[1].toUpperCase()}`;
  }
  const blocoMatch = cleaned.match(/^bloco\s+([a-z0-9]+)$/i);
  if (blocoMatch) {
    return `Bloco ${blocoMatch[1].toUpperCase()}`;
  }
  const torreMatch = cleaned.match(/^torres?\s+([a-z0-9]+)$/i);
  if (torreMatch) {
    return `Torre ${torreMatch[1].toUpperCase()}`;
  }
  if (/^[a-z0-9]{1,3}$/i.test(cleaned)) {
    return `Torre ${cleaned.toUpperCase()}`;
  }
  if (/^torre\s+/i.test(cleaned)) {
    const rest = cleaned.replace(/^torre\s+/i, '').trim();
    return `Torre ${rest.length <= 3 ? rest.toUpperCase() : rest}`;
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/**
 * Extracts all individual tower/area labels assigned to a team
 * (e.g. ["Torre G", "Torre H"], ["Serra"], ["Torre A", "Serra"]).
 */
export function parseTeamTowers(team?: { name?: string; specialty?: string } | null): string[] {
  if (!team) return [];
  const nameStr = (team.name || '').trim();
  const specStr = (team.specialty || '').trim();
  const combined = `${nameStr} ${specStr}`;
  const found: string[] = [];
  const addUnique = (label: string) => {
    const norm = normalizeTowerLabel(label);
    if (norm && !found.some((f) => f.toLowerCase() === norm.toLowerCase())) {
      found.push(norm);
    }
  };

  // Match "Torre(s) A / B / C" or "Torre A" (short codes with word boundaries so area names like Serra aren't partially matched)
  const multiTorreRegex =
    /torres?\s+([a-z0-9]{1,3}\b(?:\s*(?:\/|&|,|\+|\be\b)\s*(?:torre\s+)?[a-z0-9]{1,3}\b)*)/gi;
  let m: RegExpExecArray | null;
  while ((m = multiTorreRegex.exec(combined)) !== null) {
    const rawList = m[1];
    const parts = rawList
      .split(/\s*(?:\/|&|,|\+|\be\b)\s*/i)
      .map((p) => p.replace(/^torre\s+/i, '').trim())
      .filter((p) => /^[a-z0-9]{1,3}$/i.test(p) && !NON_TOWER_AREA_WORDS.has(p.toLowerCase()));
    for (const p of parts) {
      addUnique(`Torre ${p.toUpperCase()}`);
    }
  }

  // Match "Bloco(s) 1 / 2" or "Bloco A"
  const multiBlocoRegex =
    /blocos?\s+([a-z0-9]{1,3}\b(?:\s*(?:\/|&|,|\+|\be\b)\s*(?:bloco\s+)?[a-z0-9]{1,3}\b)*)/gi;
  while ((m = multiBlocoRegex.exec(combined)) !== null) {
    const rawList = m[1];
    const parts = rawList
      .split(/\s*(?:\/|&|,|\+|\be\b)\s*/i)
      .map((p) => p.replace(/^bloco\s+/i, '').trim())
      .filter((p) => /^[a-z0-9]{1,3}$/i.test(p) && !NON_TOWER_AREA_WORDS.has(p.toLowerCase()));
    for (const p of parts) {
      addUnique(`Bloco ${p.toUpperCase()}`);
    }
  }

  // Match "Serra" (carpintaria / serra no térreo) or numbered "Serra 2"
  const serraRegex = /\bserra(?:\s+([0-9]{1,2}|[a-z]))?\b/gi;
  while ((m = serraRegex.exec(combined)) !== null) {
    const suffix = m[1]?.trim();
    if (suffix && !/^(e|a|o|de|da|do)$/i.test(suffix)) {
      addUnique(`Serra ${suffix.toUpperCase()}`);
    } else {
      addUnique('Serra');
    }
  }

  // Match custom non-tower areas formatted as "<Area> — <Team>" paired with "· <Area>"
  const prefixMatch = nameStr.match(/^([^—–]+?)\s*[—–]\s+.+$/);
  const suffixMatch = specStr.match(/[·|]\s*([^·|]+)$/);
  if (prefixMatch && suffixMatch) {
    const prefixParts = prefixMatch[1]
      .split(/\s*\/\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    const suffixLower = suffixMatch[1].trim().toLowerCase();
    for (const part of prefixParts) {
      if (
        !/^(?:torres?|blocos?)\b/i.test(part) &&
        !/^[a-z0-9]{1,3}$/i.test(part) &&
        !/^serra\b/i.test(part) &&
        !/^adm\b/i.test(part) &&
        suffixLower.includes(part.toLowerCase())
      ) {
        addUnique(part);
      }
    }
  }

  if (/\badm\s*\/\s*obra\b/i.test(combined)) {
    addUnique('Adm / Obra');
  } else if (found.length === 0 && /administra|lideran|escrit[oó]rio|\badm\b/i.test(combined)) {
    return ['Adm / Obra'];
  }

  return found;
}

/**
 * Formats an array of individual towers/areas into a compact display label:
 * ["Torre G", "Torre H"] -> "Torre G / H"
 * ["Torre G", "Torre H", "Serra"] -> "Torre G / H / Serra"
 * ["Serra"] -> "Serra"
 */
export function formatCombinedTowerLabel(towers: string[]): string {
  const unique: string[] = [];
  for (const t of towers) {
    const norm = normalizeTowerLabel(t);
    if (norm && !unique.some((u) => u.toLowerCase() === norm.toLowerCase())) {
      unique.push(norm);
    }
  }
  if (unique.length === 0) return 'Obra Geral';
  if (unique.length === 1) return unique[0];

  const torreItems = unique.filter((u) => /^Torre\s+/i.test(u));
  const blocoItems = unique.filter((u) => /^Bloco\s+/i.test(u));
  const otherItems = unique.filter((u) => !/^Torre\s+/i.test(u) && !/^Bloco\s+/i.test(u));

  const chunks: string[] = [];
  if (torreItems.length > 0) {
    const codes = torreItems.map((u) => u.replace(/^Torre\s+/i, '').trim());
    chunks.push(`Torre ${codes.join(' / ')}`);
  }
  if (blocoItems.length > 0) {
    const codes = blocoItems.map((u) => u.replace(/^Bloco\s+/i, '').trim());
    chunks.push(`Bloco ${codes.join(' / ')}`);
  }
  chunks.push(...otherItems);

  return chunks.join(' / ');
}

/**
 * Extracts a clean tower/area label (e.g. "Torre A", "Torre G / H", "Serra", "Adm / Obra")
 * from a team's name or specialty.
 */
export function extractTeamTower(team?: { name?: string; specialty?: string } | null): string {
  if (!team) return 'Sem torre';
  const towers = parseTeamTowers(team);
  if (towers.length > 0) return formatCombinedTowerLabel(towers);
  return 'Obra Geral';
}

/**
 * Strips any existing tower/area prefix/suffix from a team's name and specialty
 * and applies the new set of assigned towers/areas cleanly.
 */
export function replaceTeamTowers(
  team: { name: string; specialty: string },
  nextTowers: string[]
): { name: string; specialty: string } {
  const cleanedTowers: string[] = [];
  for (const t of nextTowers) {
    const norm = normalizeTowerLabel(t);
    if (norm && !cleanedTowers.some((c) => c.toLowerCase() === norm.toLowerCase())) {
      cleanedTowers.push(norm);
    }
  }

  const existingParsed = parseTeamTowers(team);

  // Strip leading "<Tower/Area> — " from name
  let baseName = (team.name || '').trim();
  const emDashMatch = baseName.match(/^([^—–]+?)\s*[—–]\s*(.+)$/);
  if (emDashMatch) {
    const prefix = emDashMatch[1].trim();
    const rest = emDashMatch[2].trim();
    const prefixLooksLikeArea =
      /^(?:torres?|blocos?|serra|adm)\b/i.test(prefix) ||
      existingParsed.some((p) => prefix.toLowerCase().includes(p.toLowerCase()));
    if (prefixLooksLikeArea && rest) {
      baseName = rest;
    }
  } else {
    baseName = baseName
      .replace(
        /^(?:torres?|blocos?)\s+[a-z0-9]{1,3}(?:\s*(?:\/|&|,|\+|\be\b)\s*(?:(?:torre|bloco)\s+)?[a-z0-9]{1,3})*\s*-\s*/i,
        ''
      )
      .replace(/^serra(?:\s+[a-z0-9]{1,2})?\s*-\s*/i, '')
      .replace(/^adm(?:\s*\/\s*obra)?\s*-\s*/i, '')
      .trim();
  }
  if (!baseName) baseName = 'Equipe';

  // Strip trailing " · <Tower/Area>" from specialty
  let baseSpecialty = (team.specialty || '').trim();
  const specSuffixMatch = baseSpecialty.match(/^(.+?)\s*[·|]\s*([^·|]+)$/);
  if (specSuffixMatch) {
    const head = specSuffixMatch[1].trim();
    const tail = specSuffixMatch[2].trim();
    const tailLooksLikeArea =
      /^(?:torres?|blocos?|serra|adm)\b/i.test(tail) ||
      existingParsed.some((p) => tail.toLowerCase().includes(p.toLowerCase()));
    if (tailLooksLikeArea && head) {
      baseSpecialty = head;
    }
  }
  if (!baseSpecialty) baseSpecialty = 'Obra Geral';

  if (cleanedTowers.length === 0) {
    return { name: baseName, specialty: baseSpecialty };
  }

  const combinedLabel = formatCombinedTowerLabel(cleanedTowers);
  const torreCount = cleanedTowers.filter((t) => /^Torre\s+/i.test(t)).length;
  const specialtyTowerPart =
    torreCount > 1 && /^Torre\s+/i.test(combinedLabel)
      ? combinedLabel.replace(/^Torre\s+/i, 'Torres ')
      : combinedLabel;

  return {
    name: `${combinedLabel} — ${baseName}`,
    specialty: `${baseSpecialty} · ${specialtyTowerPart}`,
  };
}

/**
 * Collects all distinct towers and operational areas (like Serra) dynamically from teams:
 * Towers first (alphanumeric), then non-tower areas (e.g. Serra, Bloco), then Adm / Obra.
 */
export function collectDynamicTowers(
  teamsList: Array<{ name?: string; specialty?: string }>
): string[] {
  const towerSet = new Map<string, string>();
  let hasAdm = false;
  for (const t of teamsList) {
    const parsed = parseTeamTowers(t);
    for (const tw of parsed) {
      if (/^adm/i.test(tw)) {
        hasAdm = true;
      } else {
        const key = tw.toLowerCase();
        if (!towerSet.has(key)) towerSet.set(key, tw);
      }
    }
  }
  const all = Array.from(towerSet.values());
  const torres = all
    .filter((a) => /^Torre\s+/i.test(a))
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' }));
  const otherAreas = all
    .filter((a) => !/^Torre\s+/i.test(a))
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' }));

  const sorted = [...torres, ...otherAreas];
  if (hasAdm) sorted.push('Adm / Obra');
  return sorted;
}

export function collectDynamicTowerFilters(
  teamsList: Array<{ name?: string; specialty?: string }>
): string[] {
  const dynamic = collectDynamicTowers(teamsList);
  const withoutAdm = dynamic.filter((t) => !/^adm/i.test(t));
  if (withoutAdm.length === 0) {
    return ['Todas', 'Torre A', 'Torre B', 'Torre G', 'Torre H', 'Serra', 'Adm'];
  }
  return ['Todas', ...withoutAdm, 'Adm'];
}

/**
 * Checks whether an extracted tower/area label matches the selected filter
 * (e.g. filtering "Torre A" matches "Torre A" and "Torre A / B"; filtering "Serra" matches "Serra" and "Torre A / Serra").
 */
export function matchesTeamTowerFilter(towerLabel: string, filter: TeamTowerFilter): boolean {
  if (!filter || filter === 'Todas') return true;
  if (filter === 'Adm' || filter === 'Adm / Obra') return /adm|geral/i.test(towerLabel);

  const normFilter = normalizeTowerLabel(filter);
  const parsedFromLabel = parseTeamTowers({ name: towerLabel, specialty: '' });
  if (parsedFromLabel.length > 0) {
    return parsedFromLabel.some((tw) => tw.toLowerCase() === normFilter.toLowerCase());
  }

  return towerLabel.trim().toLowerCase() === normFilter.toLowerCase();
}

/**
 * Returns true if two towers/blocks are directly consecutive (e.g. Torre A + Torre B,
 * Torre G + Torre H, Torre 1 + Torre 2, Bloco A + Bloco B).
 * Non-adjacent pairs (e.g. Torre A + Torre G) or area mixes (Torre A + Serra) return false.
 */
export function areConsecutiveTowers(towerA: string, towerB: string): boolean {
  const normA = normalizeTowerLabel(towerA);
  const normB = normalizeTowerLabel(towerB);
  if (!normA || !normB || normA.toLowerCase() === normB.toLowerCase()) return false;

  const matchA = normA.match(/^(Torre|Bloco)\s+([A-Z0-9]+)$/i);
  const matchB = normB.match(/^(Torre|Bloco)\s+([A-Z0-9]+)$/i);
  if (!matchA || !matchB) return false;
  if (matchA[1].toLowerCase() !== matchB[1].toLowerCase()) return false;

  const codeA = matchA[2].toUpperCase();
  const codeB = matchB[2].toUpperCase();

  // Single-letter consecutive towers (A+B, G+H, C+D, etc.)
  if (/^[A-Z]$/.test(codeA) && /^[A-Z]$/.test(codeB)) {
    return Math.abs(codeA.charCodeAt(0) - codeB.charCodeAt(0)) === 1;
  }

  // Numeric consecutive towers (1+2, 2+3, etc.)
  if (/^\d+$/.test(codeA) && /^\d+$/.test(codeB)) {
    return Math.abs(Number(codeA) - Number(codeB)) === 1;
  }

  return false;
}

export interface ConsecutiveTowerPair {
  label: string;
  towers: [string, string];
}

/**
 * Computes all valid consecutive 2-tower pairs from a list of available towers/areas
 * (e.g. ["Torre A", "Torre B", "Torre G", "Torre H", "Serra"] ->
 *  [{ label: "Torre A / B", towers: ["Torre A", "Torre B"] },
 *   { label: "Torre G / H", towers: ["Torre G", "Torre H"] }]).
 */
export function getConsecutiveTowerPairs(availableTowers: string[]): ConsecutiveTowerPair[] {
  const normalized: string[] = [];
  for (const t of availableTowers) {
    const n = normalizeTowerLabel(t);
    if (n && !normalized.some((x) => x.toLowerCase() === n.toLowerCase())) {
      normalized.push(n);
    }
  }
  const sorted = normalized
    .filter((t) => /^(Torre|Bloco)\s+/i.test(t))
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' }));

  const pairs: ConsecutiveTowerPair[] = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (areConsecutiveTowers(sorted[i], sorted[j])) {
        const pair: [string, string] = [sorted[i], sorted[j]];
        pairs.push({
          label: formatCombinedTowerLabel(pair),
          towers: pair,
        });
      }
    }
  }
  return pairs;
}

export const OFFICIAL_TEAM_ROSTER: RosterTeamDef[] = [
  {
    key: 'armacao_gh_kiko',
    name: 'Torre G / H — Armação (Kiko)',
    leaderName: 'Jamilson Herculano Barbosa dos Santos',
    specialty: 'Armação · Torres G / H',
    tower: 'Torre G / H',
    workers: [
      { fullName: 'Edmilson Santos Barbosa', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Alexandre Geraldo dos Santos', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Dalmira Trindade de Jesus', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Wilson Campos Santana', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Fábio Sérgio da Silva', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Wederson da Conceição Pereira', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Renato Alves Gonçalves', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Aelson Rodrigues de Souza', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'José Erisvaldo da Silva', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Evanildo Barbosa Quiteria', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Ednaldo de Souza Barbosa', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Emerson Barbosa Quitéria', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Valcrecio Leandro dos Santos', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Janiedson Rodrigues dos Santos', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Josevan Azevedo de Souza', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Vanderson Eduardo Marques de Oliveira', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Luan Santos Ferreira', role: 'Armador', tower: 'Torre G / H' },
      { fullName: 'Cesar Araujo dos Santos', role: 'Armador', tower: 'Torre G / H' },
    ],
  },
  {
    key: 'armacao_ab_ernane',
    name: 'Torre A / B — Armação (Ernane)',
    leaderName: 'Ernane Ribeiro de Sousa',
    specialty: 'Armação · Torres A / B',
    tower: 'Torre A / B',
    workers: [
      { fullName: 'Alex Nascimento dos Santos', role: 'Armador', tower: 'Torre A / B' },
      { fullName: 'Rogério Meirelles Dias', role: 'Armador', tower: 'Torre A / B' },
      { fullName: 'Genivaldo de Jesus Sena', role: 'Armador', tower: 'Torre A / B' },
      { fullName: 'Leandro Gomes da Costa', role: 'Armador', tower: 'Torre A / B' },
      { fullName: 'Fabiano Barbosa Brandão', role: 'Armador', tower: 'Torre A / B' },
      { fullName: 'José dos Santos Silva', role: 'Armador', tower: 'Torre A / B' },
      { fullName: 'Adilhins Cordeiro Moreno', role: 'Armador', tower: 'Torre A / B' },
      { fullName: 'Vagner Santos Ferreira', role: 'Carpinteiro', tower: 'Torre A / B' },
      { fullName: 'Helio Azevedo de Oliveira', role: 'Armador', tower: 'Torre A / B' },
      { fullName: 'Antonio Elisson Alves de Sousa', role: 'Armador', tower: 'Torre A / B' },
      { fullName: 'Francisco Borges Pereira', role: 'Armador', tower: 'Torre A / B' },
      { fullName: 'Francinaldo Noberto de Melo', role: 'Armador', tower: 'Torre A / B' },
      { fullName: 'Édson Flávio Batista da Silva', role: 'Armador', tower: 'Torre A / B' },
      { fullName: 'Edson Jeronimo da Silva', role: 'Armador', tower: 'Torre A / B' },
      { fullName: 'Jesuino Leandro da Silva', role: 'Armador', tower: 'Torre A / B' },
      { fullName: 'Kleber de Souza Ribeiro', role: 'Servente', tower: 'Torre A / B' },
      { fullName: 'João Paulo Barcelos da Rocha', role: 'Armador', tower: 'Torre A / B' },
    ],
  },
  {
    key: 'forma_torre_a',
    name: 'Torre A — Forma (Carpintaria)',
    leaderName: '',
    specialty: 'Forma / Carpintaria · Torre A',
    tower: 'Torre A',
    workers: [
      { fullName: 'José Marco da Silva', role: 'Carpinteiro', tower: 'Torre A' },
      { fullName: 'Damião da Silva Cunha', role: 'Carpinteiro', tower: 'Torre A' },
      { fullName: 'Eronildo Soares das Chagas', role: 'Carpinteiro', tower: 'Torre A' },
      { fullName: 'Janduí Teles de Oliveira', role: 'Carpinteiro', tower: 'Torre A' },
      { fullName: 'Jucival dos Santos de Jesus', role: 'Carpinteiro', tower: 'Torre A' },
      { fullName: 'Francisco Das Chagas Pereira Macêdo', role: 'Carpinteiro', tower: 'Torre A' },
      { fullName: 'Ednaldo Lima da Silva', role: 'Carpinteiro', tower: 'Torre A' },
      { fullName: 'Josiel da Silva Soares', role: 'Carpinteiro', tower: 'Torre A' },
      { fullName: 'José Edivan Dos Santos', role: 'Carpinteiro', tower: 'Torre A' },
      { fullName: 'Ronaldo Paulino de Araujo Junior', role: 'Carpinteiro', tower: 'Torre A' },
      { fullName: 'Edivaldo Lima da Silva', role: 'Carpinteiro', tower: 'Torre A' },
      { fullName: 'João Carlos Porfirio da Cruz', role: 'Carpinteiro', tower: 'Torre A' },
      { fullName: 'Ailton de Carvalho Meneses', role: 'Carpinteiro', tower: 'Torre A' },
      { fullName: 'Rafael Jesus dos Santos', role: 'Servente', tower: 'Torre A' },
    ],
  },
  {
    key: 'forma_torre_b',
    name: 'Torre B — Forma (Carpintaria)',
    leaderName: '',
    specialty: 'Forma / Carpintaria · Torre B',
    tower: 'Torre B',
    workers: [
      { fullName: 'José Domingos Dos Santos Gonçalves', role: 'Carpinteiro', tower: 'Torre B' },
      { fullName: 'Antônio dos Santos Cardoso Vieira', role: 'Carpinteiro', tower: 'Torre B' },
      { fullName: 'Carlos Henrique do Nascimento Barros', role: 'Carpinteiro', tower: 'Torre B' },
      { fullName: 'Antônio Eduardo de Moura Soares', role: 'Carpinteiro', tower: 'Torre B' },
      { fullName: 'Geovane Irineu Pereira', role: 'Carpinteiro', tower: 'Torre B' },
      { fullName: 'João Paulo da Silva Melo', role: 'Carpinteiro', tower: 'Torre B' },
      { fullName: 'Francisco Jardel Pereira da Silva', role: 'Carpinteiro', tower: 'Torre B' },
      { fullName: 'Jardson Reis dos Santos', role: 'Carpinteiro', tower: 'Torre B' },
      { fullName: 'Manoel José Fernandes da Silva', role: 'Carpinteiro', tower: 'Torre B' },
      { fullName: 'Lucas Farias da Silva', role: 'Carpinteiro', tower: 'Torre B' },
      { fullName: 'Jose Valmir Fernandes da Silva', role: 'Carpinteiro', tower: 'Torre B' },
    ],
  },
  {
    key: 'forma_ab_serventes',
    name: 'Torre A / B — Serventes (Forma)',
    leaderName: '',
    specialty: 'Apoio / Serventes · Torres A / B',
    tower: 'Torre A / B',
    workers: [
      { fullName: 'Marcelo Rodrigues Pereira', role: 'Servente', tower: 'Torre A / B' },
      { fullName: 'Pedro Breno Bento de Oliveira', role: 'Servente', tower: 'Torre A / B' },
      { fullName: 'Osmar Luis de Jesus Dionisio', role: 'Servente de Obra', tower: 'Torre A / B' },
      { fullName: 'Leidsson Barbosa de Jesus', role: 'Servente de Obra', tower: 'Torre A / B' },
      { fullName: 'Michell Gomes Rocha', role: 'Servente', tower: 'Torre A / B' },
    ],
  },
  {
    key: 'forma_torre_h',
    name: 'Torre H — Forma (Carpintaria)',
    leaderName: '',
    specialty: 'Forma / Carpintaria · Torre H',
    tower: 'Torre H',
    workers: [
      { fullName: 'Raimundo Germano Maciel', role: 'Carpinteiro', tower: 'Torre H' },
      { fullName: 'Jean Fernandes Ferreira', role: 'Carpinteiro', tower: 'Torre H' },
      { fullName: 'Paulo Rogério da Silva', role: 'Carpinteiro', tower: 'Torre H' },
      { fullName: 'Emerson Nascimento de Moraes', role: 'Carpinteiro', tower: 'Torre H' },
      { fullName: 'Ismael Alves da Silva', role: 'Carpinteiro', tower: 'Torre H' },
      { fullName: 'Reginaldo Campos dos Santos', role: 'Carpinteiro', tower: 'Torre H' },
      { fullName: 'Veraldino Pereira da Rocha Filho', role: 'Carpinteiro', tower: 'Torre H' },
      { fullName: 'Clécio Valdemar Antônio Silva de Jesus', role: 'Carpinteiro', tower: 'Torre H' },
      { fullName: 'Everton Pereira de Santana', role: 'Carpinteiro', tower: 'Torre H' },
      { fullName: 'Alecandro Campos dos Santos', role: 'Carpinteiro', tower: 'Torre H' },
      { fullName: 'Rafael Lima da Silva', role: 'Carpinteiro', tower: 'Torre H' },
      { fullName: 'Auri Felipe da Silva Landim', role: 'Carpinteiro', tower: 'Torre H' },
      { fullName: 'Alexandre dos Santos Silva', role: 'Carpinteiro', tower: 'Torre H' },
      { fullName: 'Moisés Araújo Machado', role: 'Carpinteiro', tower: 'Torre H' },
      { fullName: 'Itamar Gonçalo dos Santos', role: 'Carpinteiro', tower: 'Torre H' },
    ],
  },
  {
    key: 'forma_torre_g',
    name: 'Torre G — Forma (Carpintaria)',
    leaderName: '',
    specialty: 'Forma / Carpintaria · Torre G',
    tower: 'Torre G',
    workers: [
      { fullName: 'José de Campos dos Santos', role: 'Carpinteiro', tower: 'Torre G' },
      { fullName: 'Elenildo dos Santos Gonçalves', role: 'Carpinteiro', tower: 'Torre G' },
      { fullName: 'Elídio de Jesus Rocha', role: 'Carpinteiro', tower: 'Torre G' },
      { fullName: 'Willianne Cardoso Vieira', role: 'Carpinteiro', tower: 'Torre G' },
      { fullName: 'Juan Carlos de Moura', role: 'Carpinteiro', tower: 'Torre G' },
      { fullName: 'José Claudio dos Santos', role: 'Carpinteiro', tower: 'Torre G' },
      { fullName: 'Suemar Francisco das Chagas', role: 'Armador', tower: 'Torre G' },
      { fullName: 'João Climar Silvestre de Sousa', role: 'Carpinteiro', tower: 'Torre G' },
      { fullName: 'Carlos Limar Santana do Nascimento', role: 'Carpinteiro', tower: 'Torre G' },
      { fullName: 'Valdir Barbosa Vieira', role: 'Carpinteiro', tower: 'Torre G' },
    ],
  },
  {
    key: 'forma_gh_serventes',
    name: 'Torre G / H — Serventes (Forma)',
    leaderName: '',
    specialty: 'Apoio / Serventes · Torres G / H',
    tower: 'Torre G / H',
    workers: [
      { fullName: 'Alex de Jesus Conceição', role: 'Servente', tower: 'Torre G / H' },
      { fullName: 'Gabriel da Paixão Pereira', role: 'Servente de Obra', tower: 'Torre G / H' },
      { fullName: 'Jose Raimundo Rocha Silva', role: 'Servente de Obra', tower: 'Torre G / H' },
      { fullName: 'Lucas Antonio da Silva Oliveira', role: 'Servente de Obra', tower: 'Torre G / H' },
    ],
  },
  {
    key: 'adm_lideranca',
    name: 'Administração / Liderança',
    leaderName: 'Jose Ueudo Januario de Lima',
    specialty: 'Mestres, Encarregados e Apontamento',
    tower: 'Obra Atmosphere',
    workers: [
      { fullName: 'Jose Ueudo Januario de Lima', role: 'Mestre', tower: 'Adm' },
      { fullName: 'Antonio dos Reis Pereira', role: 'Mestre de Obras', tower: 'Adm' },
      { fullName: 'José Erlande Cardoso Vieira', role: 'Enc. Carpintaria', tower: 'Adm' },
      { fullName: 'José Ailton dos Santos Gonçalves', role: 'Enc. Carpintaria', tower: 'Adm' },
      { fullName: 'Jamilson Herculano Barbosa dos Santos', role: 'Enc. Armação', tower: 'Torre G / H' },
      { fullName: 'Ernane Ribeiro de Sousa', role: 'Encarregado Armação', tower: 'Torre A / B' },
      { fullName: 'Derick Soares Daniel', role: 'Servente de Obra', tower: 'Adm' },
    ],
  },
];
