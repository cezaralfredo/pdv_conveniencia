// Folha de contagem de estoque em A4: lista de produtos por grupo (categoria)
// com colunas em branco para anotar a quantidade contada à mão.
// PDF (jsPDF) em vez de window.print: no app desktop a impressão silenciosa
// vai para a térmica do caixa — o PDF abre/salva e imprime em qualquer
// impressora A4. jsPDF só é carregado ao gerar.
import { canShareNatively, shareFileNatively } from './nativeShare';

export type CountSheetItem = {
  name: string;
  code?: number | string | null;
  boxQuantity?: number | null;
  boxType?: string | null;
  systemStock?: string | null; // já formatado ("12 UN") — só quando pedido
};

export type CountSheetSection = { title: string; items: CountSheetItem[] };

export type CountSheetOptions = {
  companyName?: string;
  /** Cada seção (categoria) começa numa folha nova */
  pageBreakPerSection: boolean;
  /** Coluna com o estoque que o sistema mostra (contagem "às cegas" quando falso) */
  showSystemStock: boolean;
  /** Colunas em branco: "gelada" = GELADA + NATURAL + TOTAL; "quantidade" = uma só */
  columns: 'gelada' | 'quantidade';
};

const MARGIN = 12;
const PAGE_W = 210;
const PAGE_H = 297;
const ROW_H = 8;
const HEADER_H = 26;   // cabeçalho de cada folha
const SECTION_H = 9;   // faixa com o nome do grupo
const TABLE_HEAD_H = 7;
const FOOTER_H = 8;

export async function buildCountSheetPdf(sections: CountSheetSection[], opts: CountSheetOptions) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const contentW = PAGE_W - MARGIN * 2;
  const today = new Date().toLocaleDateString('pt-BR');

  // Colunas: Nº | Produto | Cód. | [Sistema] | colunas em branco para escrever
  // A última coluna (TOTAL) tem borda mais grossa para se destacar
  const blanks = opts.columns === 'gelada' ? ['GELADA', 'NATURAL', 'TOTAL'] : ['QUANTIDADE'];
  const colNum = 9;
  const colCode = 16;
  const colSys = opts.showSystemStock ? 20 : 0;
  const colBlank = opts.columns === 'gelada' ? 23 : 36;
  const colName = contentW - colNum - colCode - colSys - colBlank * blanks.length;
  const xNum = MARGIN;
  const xName = xNum + colNum;
  const xCode = xName + colName;
  const xSys = xCode + colCode;
  const xBlank = (i: number) => xSys + colSys + colBlank * i;
  const xEnd = MARGIN + contentW;

  let y = 0;
  let currentTitle = '';
  let firstPage = true;

  const drawPageHeader = () => {
    doc.setTextColor(0, 0, 0);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text('Contagem de estoque', MARGIN, MARGIN + 5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    if (opts.companyName) doc.text(opts.companyName, xEnd, MARGIN + 5, { align: 'right' });
    doc.text(`Impresso em ${today}`, xEnd, MARGIN + 10, { align: 'right' });
    doc.setFontSize(10);
    doc.text('Data da contagem: ____/____/________', MARGIN, MARGIN + 13);
    doc.text('Responsável: _______________________________', MARGIN + 82, MARGIN + 13);
    doc.setDrawColor(0);
    doc.setLineWidth(0.5);
    doc.line(MARGIN, MARGIN + 17, xEnd, MARGIN + 17);
    y = MARGIN + HEADER_H - 6;
  };

  const drawTableHead = () => {
    doc.setFillColor(230, 230, 230);
    doc.rect(MARGIN, y, contentW, TABLE_HEAD_H, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(0, 0, 0);
    const ty = y + 4.8;
    doc.text('Nº', xNum + 1.5, ty);
    doc.text('PRODUTO', xName + 1.5, ty);
    doc.text('CÓD.', xCode + 1.5, ty);
    if (opts.showSystemStock) doc.text('SISTEMA', xSys + colSys / 2, ty, { align: 'center' });
    blanks.forEach((label, i) => doc.text(label, xBlank(i) + colBlank / 2, ty, { align: 'center' }));
    y += TABLE_HEAD_H;
  };

  const drawSectionBand = (title: string, continued: boolean) => {
    doc.setFillColor(20, 20, 20);
    doc.rect(MARGIN, y, contentW, SECTION_H, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.text(`${title.toUpperCase()}${continued ? '  (continuação)' : ''}`, MARGIN + 3, y + 6.2);
    doc.setTextColor(0, 0, 0);
    y += SECTION_H;
    drawTableHead();
  };

  const newPage = () => {
    if (!firstPage) doc.addPage();
    firstPage = false;
    drawPageHeader();
  };

  const fitText = (text: string, maxW: number) => {
    if (doc.getTextWidth(text) <= maxW) return text;
    let t = text;
    while (t.length > 1 && doc.getTextWidth(`${t}…`) > maxW) t = t.slice(0, -1);
    return `${t}…`;
  };

  const bottomLimit = PAGE_H - MARGIN - FOOTER_H;

  sections.forEach((section, sIdx) => {
    currentTitle = section.title;
    const needsNewPage = firstPage || opts.pageBreakPerSection
      || y + SECTION_H + TABLE_HEAD_H + ROW_H * 2 > bottomLimit;
    if (needsNewPage) newPage();
    else y += 5; // respiro entre grupos na mesma folha
    drawSectionBand(section.title, false);

    section.items.forEach((item, idx) => {
      if (y + ROW_H > bottomLimit) {
        newPage();
        drawSectionBand(currentTitle, true);
      }
      if (idx % 2 === 1) {
        doc.setFillColor(245, 245, 245);
        doc.rect(MARGIN, y, contentW, ROW_H, 'F');
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(0, 0, 0);
      const ty = y + 5.3;
      doc.text(String(idx + 1), xNum + 1.5, ty);
      // Tamanho do fardo/caixa em cinza, encostado à direita da coluna do produto
      const hint = item.boxQuantity && item.boxQuantity > 1 ? `${(item.boxType || 'cx').toLowerCase()} c/ ${item.boxQuantity}` : '';
      let hintW = 0;
      if (hint) {
        doc.setFontSize(7.5);
        hintW = doc.getTextWidth(hint) + 2;
        doc.setTextColor(120, 120, 120);
        doc.text(hint, xCode - 1.5, ty, { align: 'right' });
        doc.setTextColor(0, 0, 0);
        doc.setFontSize(9.5);
      }
      doc.text(fitText(item.name, colName - 3 - hintW), xName + 1.5, ty);
      doc.setFontSize(8.5);
      doc.text(item.code != null && item.code !== '' ? fitText(String(item.code), colCode - 2) : '—', xCode + 1.5, ty);
      if (opts.showSystemStock) {
        doc.text(fitText(item.systemStock || '—', colSys - 2), xSys + colSys / 2, ty, { align: 'center' });
      }
      // Linhas: separação da linha e caixas de escrita
      doc.setDrawColor(150);
      doc.setLineWidth(0.2);
      doc.line(MARGIN, y + ROW_H, xEnd, y + ROW_H);
      doc.setDrawColor(90);
      doc.setLineWidth(0.3);
      blanks.forEach((label, i) => {
        const isTotal = label === 'TOTAL';
        doc.setDrawColor(isTotal ? 0 : 90);
        doc.setLineWidth(isTotal ? 0.6 : 0.3);
        doc.setFillColor(255, 255, 255);
        doc.rect(xBlank(i) + 1, y + 1, colBlank - 2, ROW_H - 2, 'FD');
      });
      y += ROW_H;
    });

    // Última seção sem folha própria: total de itens do grupo
    if (sIdx === sections.length - 1 || opts.pageBreakPerSection) {
      doc.setFontSize(8);
      doc.setTextColor(90, 90, 90);
      if (y + 5 <= bottomLimit) doc.text(`${section.items.length} produto(s) em ${section.title}`, MARGIN, y + 4.5);
      doc.setTextColor(0, 0, 0);
    }
  });

  // Rodapé com numeração em todas as folhas
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(110, 110, 110);
    doc.text(`Folha ${i} de ${total}`, xEnd, PAGE_H - MARGIN + 2, { align: 'right' });
    doc.text(
      opts.columns === 'gelada'
        ? 'Anote em unidades: GELADA (geladeira/freezer), NATURAL (estoque/depósito) e a soma em TOTAL.'
        : 'Anote a quantidade contada, em unidades, na coluna QUANTIDADE.',
      MARGIN, PAGE_H - MARGIN + 2
    );
  }
  return doc;
}

/**
 * Gera e entrega a folha: no celular (app) abre o compartilhar; no app
 * desktop salva o arquivo; no navegador abre o PDF numa aba (com o botão de
 * imprimir do próprio navegador) e, se a aba for bloqueada, baixa.
 */
export async function openCountSheetPdf(sections: CountSheetSection[], opts: CountSheetOptions, fileName: string) {
  const doc = await buildCountSheetPdf(sections, opts);
  if (canShareNatively()) {
    await shareFileNatively(doc.output('blob'), fileName, 'Folha de contagem');
    return;
  }
  const isElectron = typeof navigator !== 'undefined' && /Electron\//.test(navigator.userAgent);
  if (!isElectron) {
    const url = URL.createObjectURL(doc.output('blob'));
    const win = window.open(url, '_blank');
    if (win) {
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return;
    }
    URL.revokeObjectURL(url);
  }
  doc.save(fileName);
}
