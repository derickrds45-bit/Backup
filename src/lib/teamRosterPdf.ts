import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

export interface PrintableTeamMember {
  fullName: string;
  role: string;
  cpf: string;
  statusLabel: string;
}

export interface PrintableTeamSheet {
  teamName: string;
  towerLabel: string;
  specialty: string;
  leaderName: string;
  members: PrintableTeamMember[];
}

export interface TeamListsPdfInput {
  siteName: string;
  filenameHint?: string;
  sheets: PrintableTeamSheet[];
}

function slugifyFilename(raw: string): string {
  return (raw || 'equipes')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

export function exportTeamListsPdf(input: TeamListsPdfInput): string {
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
  const emittedDate = new Date().toLocaleDateString('pt-BR');

  input.sheets.forEach((sheet, sheetIdx) => {
    if (sheetIdx > 0) doc.addPage();

    // Header
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(113, 113, 122);
    doc.text(`AVA CONSTRUÇÕES · ${(input.siteName || 'ATMOSPHERE').toUpperCase()}`, marginX, 15);

    doc.setFontSize(14);
    doc.setTextColor(...navy);
    doc.text(`LISTA DE EQUIPE — ${sheet.teamName.toUpperCase()}`, marginX, 22, {
      maxWidth: pageWidth - marginX * 2 - 36,
    });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...slateText);
    const metaLine = `Torre / Área: ${sheet.towerLabel} · Encarregado: ${sheet.leaderName || 'Não definido'}`;
    doc.text(metaLine, marginX, 28);

    doc.setFontSize(8.2);
    doc.text(`Especialidade: ${sheet.specialty || 'Obra Geral'}`, marginX, 32.5);

    // Right KPI
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...amber);
    doc.text(`${sheet.members.length} funcionário(s)`, pageWidth - marginX, 16, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...slateText);
    doc.text(`Emitido em ${emittedDate}`, pageWidth - marginX, 21.5, { align: 'right' });

    // Divider
    doc.setDrawColor(...navy);
    doc.setLineWidth(0.7);
    doc.line(marginX, 35.5, pageWidth - marginX, 35.5);

    const bodyRows =
      sheet.members.length > 0
        ? sheet.members.map((m, idx) => [
            String(idx + 1),
            m.fullName,
            m.role,
            m.cpf || '—',
            m.statusLabel,
          ])
        : [['—', 'Nenhum funcionário vinculado a esta equipe.', '—', '—', '—']];

    autoTable(doc, {
      startY: 40,
      margin: { left: marginX, right: marginX, bottom: 26 },
      head: [['Nº', 'Nome Completo', 'Função', 'CPF', 'Situação']],
      body: bodyRows,
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8.6,
        textColor: darkText,
        cellPadding: { top: 2.3, right: 2.8, bottom: 2.3, left: 2.8 },
        lineColor: [226, 232, 240],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: navy,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8.8,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: {
        0: { halign: 'center', cellWidth: 11 },
        1: { fontStyle: 'bold', cellWidth: 'auto' },
        2: { cellWidth: 34 },
        3: { halign: 'center', cellWidth: 32 },
        4: { halign: 'center', cellWidth: 22 },
      },
      didParseCell: (hookData) => {
        if (
          hookData.section === 'head' &&
          (hookData.column.index === 0 || hookData.column.index === 3 || hookData.column.index === 4)
        ) {
          hookData.cell.styles.halign = 'center';
        }
      },
    });

    // Signature lines below table if room remains
    const finalY =
      ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 120) + 14;
    const pageHeight = doc.internal.pageSize.getHeight();
    const sigY = finalY > pageHeight - 24 ? (doc.addPage(), 30) : finalY;

    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.3);
    const colW = (pageWidth - marginX * 2 - 18) / 2;
    doc.line(marginX, sigY, marginX + colW, sigY);
    doc.line(marginX + colW + 18, sigY, pageWidth - marginX, sigY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...slateText);
    doc.text(
      sheet.leaderName ? `Encarregado: ${sheet.leaderName}` : 'Encarregado / Responsável',
      marginX + colW / 2,
      sigY + 4.5,
      { align: 'center' }
    );
    doc.text('Conferência / Obra', marginX + colW + 18 + colW / 2, sigY + 4.5, { align: 'center' });
  });

  // Footer with page numbers
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    const pageHeight = doc.internal.pageSize.getHeight();
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(`AVA Control · Listas de Equipes · Emitido em ${emittedDate}`, marginX, pageHeight - 8);
    doc.text(`Página ${i} de ${totalPages}`, pageWidth - marginX, pageHeight - 8, { align: 'right' });
  }

  const baseSlug =
    input.sheets.length === 1
      ? `Equipe_${slugifyFilename(input.sheets[0].teamName)}`
      : `Equipes_${slugifyFilename(input.filenameHint || input.siteName || 'Obra')}`;
  const filename = `${baseSlug}.pdf`;
  doc.save(filename);
  return filename;
}
