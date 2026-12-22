import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { ATTENDANCE_CODES } from '../data/attendanceCodes';

const MAX_SPREADSHEET_BYTES = 10 * 1024 * 1024; // 10 MB safety limit

export interface StyledExcelCell {
  value: string | number;
  bgHex?: string; // e.g. '#92D050'
  textHex?: string; // e.g. '#111827'
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
}

export interface MonthlyExcelExportPayload {
  worksiteName: string;
  worksiteCode: string;
  monthKey: string; // YYYY-MM
  monthLabel: string; // e.g. "Dezembro / 2026"
  headerCells: StyledExcelCell[];
  dataRows: StyledExcelCell[][];
  colWidths: number[];
  summary: {
    workerCount: number;
    totalWorkedDays: number;
    totalOvertime: number;
    totalAbsences: number;
    totalMedical: number;
  };
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// Prevent spreadsheet formula injection on untrusted string cells
function sanitizeExcelString(val: string): string {
  if (/^[=+\-@\t\r]/.test(val)) {
    return `'${val}`;
  }
  return val;
}

function normalizeArgb(hex?: string): string | null {
  if (!hex) return null;
  const clean = hex.replace('#', '').trim().toUpperCase();
  if (/^[0-9A-F]{6}$/.test(clean)) return `FF${clean}`;
  if (/^[0-9A-F]{8}$/.test(clean)) return clean;
  return null;
}

function colIndexToLetter(index0: number): string {
  let n = index0 + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function colLetterToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

class StyleRegistry {
  private fonts: Array<{ color: string; bold: boolean; size: number }> = [
    { color: 'FF111827', bold: false, size: 10 }, // 0: default
  ];
  private fontMap = new Map<string, number>([['FF111827|0|10', 0]]);

  private fills: Array<string | null> = [
    null, // 0: none (required by Excel)
    'GRAY125', // 1: gray125 (required by Excel)
  ];
  private fillMap = new Map<string, number>();

  private xfs: Array<{
    fontId: number;
    fillId: number;
    borderId: number;
    align: 'left' | 'center' | 'right';
    wrap: boolean;
  }> = [
    { fontId: 0, fillId: 0, borderId: 0, align: 'left', wrap: false }, // 0: default
  ];
  private xfMap = new Map<string, number>([['0|0|0|left|0', 0]]);

  getStyleId(opts: {
    bgHex?: string;
    textHex?: string;
    bold?: boolean;
    size?: number;
    align?: 'left' | 'center' | 'right';
    border?: boolean;
    wrap?: boolean;
  }): number {
    const color = normalizeArgb(opts.textHex) || 'FF111827';
    const bold = Boolean(opts.bold);
    const size = opts.size ?? 10;
    const fontKey = `${color}|${bold ? 1 : 0}|${size}`;
    let fontId = this.fontMap.get(fontKey);
    if (fontId === undefined) {
      fontId = this.fonts.length;
      this.fonts.push({ color, bold, size });
      this.fontMap.set(fontKey, fontId);
    }

    const bgArgb = normalizeArgb(opts.bgHex);
    let fillId = 0;
    if (bgArgb) {
      const existing = this.fillMap.get(bgArgb);
      if (existing !== undefined) {
        fillId = existing;
      } else {
        fillId = this.fills.length;
        this.fills.push(bgArgb);
        this.fillMap.set(bgArgb, fillId);
      }
    }

    const borderId = opts.border === false ? 0 : 1;
    const align = opts.align ?? 'left';
    const wrap = Boolean(opts.wrap);
    const xfKey = `${fontId}|${fillId}|${borderId}|${align}|${wrap ? 1 : 0}`;
    let xfId = this.xfMap.get(xfKey);
    if (xfId === undefined) {
      xfId = this.xfs.length;
      this.xfs.push({ fontId, fillId, borderId, align, wrap });
      this.xfMap.set(xfKey, xfId);
    }
    return xfId;
  }

  buildXml(): string {
    const fontsXml = this.fonts
      .map(
        (f) =>
          `<font>${f.bold ? '<b/>' : ''}<sz val="${f.size}"/><color rgb="${f.color}"/><name val="Calibri"/></font>`
      )
      .join('');

    const fillsXml = this.fills
      .map((fill) => {
        if (fill === null) return '<fill><patternFill patternType="none"/></fill>';
        if (fill === 'GRAY125') return '<fill><patternFill patternType="gray125"/></fill>';
        return `<fill><patternFill patternType="solid"><fgColor rgb="${fill}"/><bgColor indexed="64"/></patternFill></fill>`;
      })
      .join('');

    const bordersXml =
      '<border><left/><right/><top/><bottom/><diagonal/></border>' +
      '<border>' +
      '<left style="thin"><color rgb="FFCBD5E1"/></left>' +
      '<right style="thin"><color rgb="FFCBD5E1"/></right>' +
      '<top style="thin"><color rgb="FFCBD5E1"/></top>' +
      '<bottom style="thin"><color rgb="FFCBD5E1"/></bottom>' +
      '<diagonal/>' +
      '</border>';

    const xfsXml = this.xfs
      .map(
        (x) =>
          `<xf numFmtId="0" fontId="${x.fontId}" fillId="${x.fillId}" borderId="${x.borderId}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">` +
          `<alignment horizontal="${x.align}" vertical="center"${x.wrap ? ' wrapText="1"' : ''}/>` +
          `</xf>`
      )
      .join('');

    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<fonts count="${this.fonts.length}">${fontsXml}</fonts>` +
      `<fills count="${this.fills.length}">${fillsXml}</fills>` +
      `<borders count="2">${bordersXml}</borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="${this.xfs.length}">${xfsXml}</cellXfs>` +
      `</styleSheet>`
    );
  }
}

function buildWorksheetXml(
  rows: StyledExcelCell[][],
  colWidths: number[],
  styles: StyleRegistry,
  opts: { freezeCols?: number; freezeRows?: number; landscape?: boolean; rowHeights?: Record<number, number> } = {}
): string {
  const colsXml = colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('');

  const sheetViewsXml =
    opts.freezeRows || opts.freezeCols
      ? `<sheetViews><sheetView workbookViewId="0"><pane${
          opts.freezeCols ? ` xSplit="${opts.freezeCols}"` : ''
        }${opts.freezeRows ? ` ySplit="${opts.freezeRows}"` : ''} topLeftCell="${colIndexToLetter(
          opts.freezeCols ?? 0
        )}${(opts.freezeRows ?? 0) + 1}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;

  const rowsXml = rows
    .map((row, rIdx) => {
      const rowNum = rIdx + 1;
      const customHt = opts.rowHeights?.[rIdx];
      const htAttr = customHt ? ` ht="${customHt}" customHeight="1"` : '';
      const cellsXml = row
        .map((cell, cIdx) => {
          const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
          const styleId = styles.getStyleId({
            bgHex: cell.bgHex,
            textHex: cell.textHex,
            bold: cell.bold,
            align: cell.align ?? (typeof cell.value === 'number' ? 'center' : 'left'),
            border: true,
          });
          if (typeof cell.value === 'number' && Number.isFinite(cell.value)) {
            return `<c r="${ref}" s="${styleId}"><v>${cell.value}</v></c>`;
          }
          const strVal = sanitizeExcelString(String(cell.value ?? ''));
          if (!strVal) {
            return `<c r="${ref}" s="${styleId}"/>`;
          }
          return `<c r="${ref}" t="inlineStr" s="${styleId}"><is><t xml:space="preserve">${escapeXml(
            strVal
          )}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowNum}"${htAttr}>${cellsXml}</row>`;
    })
    .join('');

  const pageSetupXml = opts.landscape
    ? `<pageMargins left="0.25" right="0.25" top="0.35" bottom="0.35" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>`
    : `<pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="portrait"/>`;

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    (opts.landscape ? `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` : '') +
    sheetViewsXml +
    `<sheetFormatPr defaultRowHeight="19"/>` +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowsXml}</sheetData>` +
    pageSetupXml +
    `</worksheet>`
  );
}

export function exportStyledAttendanceWorkbook(payload: MonthlyExcelExportPayload): void {
  const styles = new StyleRegistry();

  // Sheet 1: Main colored attendance matrix
  const mainRows: StyledExcelCell[][] = [payload.headerCells, ...payload.dataRows];
  const sheet1Xml = buildWorksheetXml(mainRows, payload.colWidths, styles, {
    freezeCols: 3,
    freezeRows: 1,
    landscape: true,
    rowHeights: { 0: 26 },
  });

  // Sheet 2: Color-coded legend & month summary
  const legendRows: StyledExcelCell[][] = [
    [
      {
        value: 'RELATÓRIO MENSAL DE APONTAMENTOS — AVA CONSTRUÇÕES',
        bgHex: '#1E3A5F',
        textHex: '#FFFFFF',
        bold: true,
        align: 'left',
      },
      { value: '', bgHex: '#1E3A5F' },
      { value: '', bgHex: '#1E3A5F' },
      { value: '', bgHex: '#1E3A5F' },
    ],
    [
      { value: 'Obra', bold: true, bgHex: '#F4F4F5' },
      { value: payload.worksiteName },
      { value: 'Competência', bold: true, bgHex: '#F4F4F5' },
      { value: payload.monthLabel, bold: true },
    ],
    [
      { value: 'Total Funcionários', bold: true, bgHex: '#F4F4F5' },
      { value: payload.summary.workerCount, align: 'center' },
      { value: 'Total Dias Trabalhados', bold: true, bgHex: '#F4F4F5' },
      { value: payload.summary.totalWorkedDays, align: 'center', bold: true },
    ],
    [
      { value: 'Total Horas Extras (h)', bold: true, bgHex: '#F4F4F5' },
      { value: payload.summary.totalOvertime, align: 'center' },
      { value: 'Faltas / Atestados', bold: true, bgHex: '#F4F4F5' },
      {
        value: `${payload.summary.totalAbsences} falta(s) · ${payload.summary.totalMedical} atestado(s)`,
        align: 'center',
      },
    ],
    [{ value: '' }, { value: '' }, { value: '' }, { value: '' }],
    [
      { value: 'Código / Cor', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Significado na Planilha', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true },
      { value: 'Regra de Jornada', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true },
      { value: 'Peso', bgHex: '#1E3A5F', textHex: '#FFFFFF', bold: true, align: 'center' },
    ],
    [
      { value: 'FERIADO', bgHex: '#FFFF00', textHex: '#111827', bold: true, align: 'center' },
      { value: 'Feriado (sem expediente regular)' },
      { value: 'Destaque amarelo na coluna' },
      { value: 0, align: 'center' },
    ],
    [
      { value: 'DOMINGO', bgHex: '#FF0000', textHex: '#FFFFFF', bold: true, align: 'center' },
      { value: 'Domingo — Não trabalham' },
      { value: 'Automático pelo calendário' },
      { value: 0, align: 'center' },
    ],
    [
      { value: 'SÁBADO', bgHex: '#92D050', textHex: '#111827', bold: true, align: 'center' },
      { value: 'Sábado — Dia trabalhado' },
      { value: 'Automático pelo calendário' },
      { value: 1, align: 'center' },
    ],
    ...ATTENDANCE_CODES.filter((c) => c.id !== 'FER').map((code) => [
      {
        value: code.shortLabel || '—',
        bgHex: code.swatchHex,
        textHex: code.textHex,
        bold: true,
        align: 'center' as const,
      },
      { value: code.description },
      {
        value:
          code.workDayCredit === 1
            ? code.overtimeHours
              ? `1 dia + ${code.overtimeHours}h extra`
              : 'Dia integral'
            : code.workDayCredit === 0.5
              ? 'Meio período (0,5 dia)'
              : 'Sem contagem de diária',
      },
      { value: code.workDayCredit, align: 'center' as const },
    ]),
  ];

  const sheet2Xml = buildWorksheetXml(legendRows, [20, 44, 28, 12], styles, {
    rowHeights: { 0: 26, 5: 22 },
  });

  const safeSheet1Name = `Apontamentos ${payload.monthKey}`.slice(0, 31);

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
        `<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
        `</Types>`
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`
    ),
    'xl/workbook.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets>` +
        `<sheet name="${escapeXml(safeSheet1Name)}" sheetId="1" r:id="rId1"/>` +
        `<sheet name="Legenda e Resumo" sheetId="2" r:id="rId2"/>` +
        `</sheets>` +
        `</workbook>`
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>` +
        `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        `</Relationships>`
    ),
    'xl/styles.xml': strToU8(styles.buildXml()),
    'xl/worksheets/sheet1.xml': strToU8(sheet1Xml),
    'xl/worksheets/sheet2.xml': strToU8(sheet2Xml),
  };

  const zipped = zipSync(files, { level: 6 });
  const blob = new Blob([zipped.slice()], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const safeSite = (payload.worksiteCode || 'OBRA').replace(/[^a-zA-Z0-9_-]/g, '');
  const a = document.createElement('a');
  a.href = url;
  a.download = `Planilha_Apontamentos_${safeSite}_${payload.monthKey}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface AsoExcelSheetDef {
  name: string;
  headerCells: StyledExcelCell[];
  dataRows: StyledExcelCell[][];
  colWidths: number[];
}

export interface AsoExcelExportPayload {
  worksiteCode: string;
  fileTag?: string;
  sheetName?: string;
  headerCells: StyledExcelCell[];
  dataRows: StyledExcelCell[][];
  colWidths: number[];
  sheets?: AsoExcelSheetDef[];
}

function sanitizeSheetName(name: string): string {
  return name.replace(/[\\/*?:[\]]/g, '').trim().slice(0, 31) || 'Planilha';
}

export function exportStyledAsoWorkbook(payload: AsoExcelExportPayload): void {
  const styles = new StyleRegistry();
  const sheetDefs: AsoExcelSheetDef[] =
    payload.sheets && payload.sheets.length > 0
      ? payload.sheets
      : [
          {
            name: payload.sheetName || 'Controle ASO',
            headerCells: payload.headerCells,
            dataRows: payload.dataRows,
            colWidths: payload.colWidths,
          },
        ];

  const sheetXmlEntries: Array<{ idx: number; name: string; xml: string }> = sheetDefs.map(
    (def, i) => ({
      idx: i + 1,
      name: sanitizeSheetName(def.name),
      xml: buildWorksheetXml([def.headerCells, ...def.dataRows], def.colWidths, styles, {
        freezeCols: 2,
        freezeRows: 1,
        landscape: true,
        rowHeights: { 0: 25 },
      }),
    })
  );

  const contentTypeOverrides = sheetXmlEntries
    .map(
      (s) =>
        `<Override PartName="/xl/worksheets/sheet${s.idx}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('');

  const workbookSheetsXml = sheetXmlEntries
    .map(
      (s) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${s.idx}" r:id="rId${s.idx}"/>`
    )
    .join('');

  const workbookRelsXml =
    sheetXmlEntries
      .map(
        (s) =>
          `<Relationship Id="rId${s.idx}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.idx}.xml"/>`
      )
      .join('') +
    `<Relationship Id="rId${sheetXmlEntries.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`;

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        contentTypeOverrides +
        `</Types>`
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`
    ),
    'xl/workbook.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets>${workbookSheetsXml}</sheets>` +
        `</workbook>`
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        workbookRelsXml +
        `</Relationships>`
    ),
    'xl/styles.xml': strToU8(styles.buildXml()),
  };

  for (const s of sheetXmlEntries) {
    files[`xl/worksheets/sheet${s.idx}.xml`] = strToU8(s.xml);
  }

  const zipped = zipSync(files, { level: 6 });
  const blob = new Blob([zipped.slice()], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const safeSite = (payload.worksiteCode || 'OBRA').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeTag = payload.fileTag ? `_${payload.fileTag.replace(/[^a-zA-Z0-9_-]/g, '')}` : '';
  const todayStr = new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Controle_ASO_${safeSite}${safeTag}_${todayStr}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface TravelMealsExcelPayload {
  tripTitle: string;
  worksiteCode: string;
  sheets: Array<{
    name: string;
    headerCells: StyledExcelCell[];
    dataRows: StyledExcelCell[][];
    colWidths: number[];
  }>;
}

export function exportStyledTravelMealsWorkbook(payload: TravelMealsExcelPayload): void {
  const styles = new StyleRegistry();
  const sheetXmlEntries = payload.sheets.map((def, i) => ({
    idx: i + 1,
    name: sanitizeSheetName(def.name),
    xml: buildWorksheetXml([def.headerCells, ...def.dataRows], def.colWidths, styles, {
      freezeCols: 1,
      freezeRows: 1,
      landscape: true,
      rowHeights: { 0: 24 },
    }),
  }));

  const contentTypeOverrides = sheetXmlEntries
    .map(
      (s) =>
        `<Override PartName="/xl/worksheets/sheet${s.idx}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('');

  const workbookSheetsXml = sheetXmlEntries
    .map(
      (s) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${s.idx}" r:id="rId${s.idx}"/>`
    )
    .join('');

  const workbookRelsXml =
    sheetXmlEntries
      .map(
        (s) =>
          `<Relationship Id="rId${s.idx}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.idx}.xml"/>`
      )
      .join('') +
    `<Relationship Id="rId${sheetXmlEntries.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`;

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        contentTypeOverrides +
        `</Types>`
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`
    ),
    'xl/workbook.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets>${workbookSheetsXml}</sheets>` +
        `</workbook>`
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        workbookRelsXml +
        `</Relationships>`
    ),
    'xl/styles.xml': strToU8(styles.buildXml()),
  };

  for (const s of sheetXmlEntries) {
    files[`xl/worksheets/sheet${s.idx}.xml`] = strToU8(s.xml);
  }

  const zipped = zipSync(files, { level: 6 });
  const blob = new Blob([zipped.slice()], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const safeSite = (payload.worksiteCode || 'OBRA').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeTitle = payload.tripTitle
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 32);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Viagem_Alimentacao_${safeSite}_${safeTitle || 'Semana'}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parseCsvText(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];
  // Detect delimiter (; vs , vs \t) from first few lines
  const sample = lines.slice(0, 5).join('\n');
  const semiCount = (sample.match(/;/g) || []).length;
  const commaCount = (sample.match(/,/g) || []).length;
  const tabCount = (sample.match(/\t/g) || []).length;
  const delim = tabCount > semiCount && tabCount > commaCount ? '\t' : semiCount >= commaCount ? ';' : ',';

  return lines.map((line) => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delim && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  });
}

function findEntryIgnoreCase(
  archive: Record<string, Uint8Array>,
  targetPath: string
): Uint8Array | null {
  const norm = targetPath.replace(/^\/+/, '').toLowerCase();
  for (const key of Object.keys(archive)) {
    if (key.replace(/^\/+/, '').toLowerCase() === norm) {
      return archive[key];
    }
  }
  return null;
}

const MAX_UNZIPPED_BYTES = 25 * 1024 * 1024; // 25 MB cumulative decompressed XML guard
const MAX_EXCEL_ROWS = 10_000;
const MAX_EXCEL_COLS = 200;

export async function parseExcelOrCsvRows(file: File): Promise<string[][]> {
  if (file.size > MAX_SPREADSHEET_BYTES) {
    throw new Error('Arquivo muito grande. Envie uma planilha de até 10 MB.');
  }

  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.csv') || lowerName.endsWith('.txt')) {
    const text = await file.text();
    return parseCsvText(text).slice(0, MAX_EXCEL_ROWS);
  }

  if (!lowerName.endsWith('.xlsx')) {
    throw new Error('Formato não suportado. Salve a planilha como Excel (.xlsx) ou CSV (.csv).');
  }

  const buffer = new Uint8Array(await file.arrayBuffer());
  let totalUnzippedBytes = 0;
  const archive = unzipSync(buffer, {
    filter(entry) {
      const normalized = entry.name.replace(/^\/+/, '').toLowerCase();
      const isAllowedEntry =
        normalized === 'xl/sharedstrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(normalized);
      if (!isAllowedEntry) return false;
      totalUnzippedBytes += entry.originalSize || 0;
      if (totalUnzippedBytes > MAX_UNZIPPED_BYTES) {
        throw new Error('Planilha excede o limite seguro de descompactação (25 MB).');
      }
      return true;
    },
  });
  const parser = new DOMParser();

  // 1. Read shared strings table if present
  const sharedStrings: string[] = [];
  const ssBytes = findEntryIgnoreCase(archive, 'xl/sharedStrings.xml');
  if (ssBytes) {
    if (ssBytes.byteLength > MAX_UNZIPPED_BYTES) {
      throw new Error('Tabela de textos da planilha excede o limite seguro.');
    }
    const ssDoc = parser.parseFromString(strFromU8(ssBytes), 'application/xml');
    const siNodes = ssDoc.getElementsByTagName('si');
    for (let i = 0; i < siNodes.length; i++) {
      const tNodes = siNodes[i].getElementsByTagName('t');
      let combined = '';
      for (let j = 0; j < tNodes.length; j++) {
        combined += tNodes[j].textContent || '';
      }
      sharedStrings.push(combined);
    }
  }

  // 2. Find first worksheet XML path
  let sheetBytes = findEntryIgnoreCase(archive, 'xl/worksheets/sheet1.xml');
  if (!sheetBytes) {
    const firstSheetKey = Object.keys(archive)
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort()[0];
    if (firstSheetKey) sheetBytes = archive[firstSheetKey];
  }
  if (!sheetBytes) {
    throw new Error('Não foi encontrada nenhuma aba válida dentro do arquivo .xlsx.');
  }
  if (sheetBytes.byteLength > MAX_UNZIPPED_BYTES) {
    throw new Error('Aba da planilha excede o limite seguro de leitura.');
  }

  const sheetDoc = parser.parseFromString(strFromU8(sheetBytes), 'application/xml');
  const rowNodes = sheetDoc.getElementsByTagName('row');
  const rows: string[][] = [];
  const rowLimit = Math.min(rowNodes.length, MAX_EXCEL_ROWS);

  for (let r = 0; r < rowLimit; r++) {
    const rowEl = rowNodes[r];
    const cNodes = rowEl.getElementsByTagName('c');
    const rowArr: string[] = [];
    let fallbackCol = 0;

    for (let c = 0; c < cNodes.length; c++) {
      const cellEl = cNodes[c];
      const refAttr = cellEl.getAttribute('r') || '';
      const match = /^([A-Z]{1,3})\d+$/i.exec(refAttr);
      const colIdx = match ? colLetterToIndex(match[1].toUpperCase()) : fallbackCol;
      fallbackCol = colIdx + 1;
      if (colIdx < 0 || colIdx >= MAX_EXCEL_COLS) continue;

      const cellType = cellEl.getAttribute('t') || '';
      let val = '';
      if (cellType === 's') {
        const vNode = cellEl.getElementsByTagName('v')[0];
        const idx = Number(vNode?.textContent ?? '-1');
        val = idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
      } else if (cellType === 'inlineStr') {
        const tNodes = cellEl.getElementsByTagName('t');
        for (let t = 0; t < tNodes.length; t++) {
          val += tNodes[t].textContent || '';
        }
      } else {
        const vNode = cellEl.getElementsByTagName('v')[0];
        val = vNode?.textContent ?? '';
      }

      while (rowArr.length <= colIdx) rowArr.push('');
      rowArr[colIdx] = val.trim();
    }
    rows.push(rowArr);
  }

  return rows;
}
