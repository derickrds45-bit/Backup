import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatDateBR } from './api';

export interface MealOrderPdfWorkerRow {
  fullName: string;
  tower: string;
  role: string;
  statusLabel: string;
}

export interface MealOrderPdfInput {
  siteName: string;
  tripTitle: string;
  departureDate: string;
  returnDate: string;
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
  mealNotes?: string;
  workers: MealOrderPdfWorkerRow[];
}

export function exportMealOrderPdf(input: MealOrderPdfInput): string {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 14;
  const navy: [number, number, number] = [30, 58, 95]; // #1E3A5F
  const amber: [number, number, number] = [180, 83, 9];
  const slateText: [number, number, number] = [71, 85, 105];
  const darkText: [number, number, number] = [24, 24, 27];

  // Top Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(113, 113, 122);
  doc.text(`AVA CONSTRUÇÕES · ${(input.siteName || 'ATMOSPHERE').toUpperCase()}`, marginX, 15);

  doc.setFontSize(15);
  doc.setTextColor(...navy);
  doc.text('PEDIDO DE REFEIÇÕES — FIM DE SEMANA', marginX, 22);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...slateText);
  const subtitle = `Referência: ${input.tripTitle} · Período: ${formatDateBR(input.departureDate)} a ${formatDateBR(input.returnDate)}`;
  doc.text(subtitle, marginX, 27.5);

  // Right-side summary KPIs
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...darkText);
  doc.text(`Ficam na obra: ${input.stayingBaseCount}`, pageWidth - marginX, 16, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...slateText);
  doc.text(`Não jantam: ${input.noDinnerCount}`, pageWidth - marginX, 21, { align: 'right' });
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...amber);
  doc.text(`Jantas/noite: ${input.dinnerBaseCount}`, pageWidth - marginX, 26, { align: 'right' });

  // Divider line
  doc.setDrawColor(...navy);
  doc.setLineWidth(0.7);
  doc.line(marginX, 31, pageWidth - marginX, 31);

  const mealRows = [
    ['Sexta-feira', formatDateBR(input.fridayDate), 'Janta', String(input.fridayDinner)],
    ['Sábado', formatDateBR(input.saturdayDate), 'Café da manhã', String(input.satBreakfast)],
    ['Sábado', formatDateBR(input.saturdayDate), 'Almoço', String(input.satLunch)],
    ['Sábado', formatDateBR(input.saturdayDate), 'Janta', String(input.satDinner)],
    ['Domingo', formatDateBR(input.sundayDate), 'Café da manhã', String(input.sunBreakfast)],
    ['Domingo', formatDateBR(input.sundayDate), 'Almoço', String(input.sunLunch)],
    ['Domingo', formatDateBR(input.sundayDate), 'Janta', String(input.sunDinner)],
  ];

  const totalMeals =
    input.fridayDinner +
    input.satBreakfast +
    input.satLunch +
    input.satDinner +
    input.sunBreakfast +
    input.sunLunch +
    input.sunDinner;

  autoTable(doc, {
    startY: 36,
    margin: { left: marginX, right: marginX },
    head: [['Dia', 'Data', 'Refeição', 'Quantidade']],
    body: mealRows,
    foot: [['TOTAL GERAL', '', 'Total de refeições no fim de semana', String(totalMeals)]],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 9.5,
      textColor: darkText,
      cellPadding: { top: 2.8, right: 3.5, bottom: 2.8, left: 3.5 },
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: navy,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 9.5,
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: navy,
      fontStyle: 'bold',
      fontSize: 9.5,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 36 },
      1: { halign: 'center', cellWidth: 32 },
      2: { cellWidth: 'auto' },
      3: { halign: 'center', fontStyle: 'bold', cellWidth: 30 },
    },
    didParseCell: (hookData) => {
      if (hookData.section === 'head' && (hookData.column.index === 1 || hookData.column.index === 3)) {
        hookData.cell.styles.halign = 'center';
      }
      if (hookData.section === 'foot' && hookData.column.index === 3) {
        hookData.cell.styles.halign = 'center';
      }
    },
  });

  let nextY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 108) + 6;

  // Optional Notes box
  if (input.mealNotes && input.mealNotes.trim()) {
    const noteText = `Observações: ${input.mealNotes.trim()}`;
    const wrapped = doc.splitTextToSize(noteText, pageWidth - marginX * 2 - 6);
    const boxHeight = wrapped.length * 4.5 + 5;
    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(252, 211, 77);
    doc.setLineWidth(0.3);
    doc.roundedRect(marginX, nextY, pageWidth - marginX * 2, boxHeight, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(120, 53, 15);
    doc.text(wrapped, marginX + 3, nextY + 5);
    nextY += boxHeight + 6;
  }

  // Workers Staying Table
  if (input.workers.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...navy);
    doc.text(`COLABORADORES QUE FICAM NA OBRA (${input.workers.length})`, marginX, nextY + 2);

    autoTable(doc, {
      startY: nextY + 5,
      margin: { left: marginX, right: marginX, bottom: 16 },
      head: [['Nº', 'Nome do Funcionário', 'Torre / Área', 'Função', 'Situação']],
      body: input.workers.map((w, idx) => [
        String(idx + 1),
        w.fullName,
        w.tower,
        w.role,
        w.statusLabel,
      ]),
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8.2,
        textColor: darkText,
        cellPadding: { top: 2, right: 2.5, bottom: 2, left: 2.5 },
        lineColor: [226, 232, 240],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: navy,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8.3,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: {
        0: { halign: 'center', cellWidth: 11 },
        1: { fontStyle: 'bold', cellWidth: 'auto' },
        2: { cellWidth: 28 },
        3: { cellWidth: 32 },
        4: { halign: 'center', cellWidth: 26 },
      },
      didParseCell: (hookData) => {
        if (hookData.section === 'head' && (hookData.column.index === 0 || hookData.column.index === 4)) {
          hookData.cell.styles.halign = 'center';
        }
      },
    });
  }

  // Footer with page numbers on every page
  const pageCount = doc.getNumberOfPages();
  const emittedDate = new Date().toLocaleDateString('pt-BR');
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    const pageHeight = doc.internal.pageSize.getHeight();
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(`AVA Control · Pedido de Refeições · Emitido em ${emittedDate}`, marginX, pageHeight - 8);
    doc.text(`Página ${i} de ${pageCount}`, pageWidth - marginX, pageHeight - 8, { align: 'right' });
  }

  const safeDate = (input.fridayDate || input.departureDate || 'fim-de-semana').replace(/[^0-9-]/g, '');
  const filename = `Pedido_Refeicoes_${safeDate}.pdf`;
  doc.save(filename);
  return filename;
}
