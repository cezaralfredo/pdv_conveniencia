// "Baixar PDF" das etiquetas de preço: mesmas folhas A4 da impressão
// (print.ts → printPriceLabelsA4), desenhadas direto no PDF em milímetros —
// tamanho exato (8 × 3,5 cm) e cores sempre saindo, sem depender da opção
// "gráficos de plano de fundo" do navegador. jsPDF só é carregado ao clicar.
import {
  LABEL_LAYOUT, LABELS_PER_SHEET, labelColors, labelFooterParts, labelPriceText,
  type PriceLabel,
} from './print';
import { canShareNatively, shareFileNatively } from './nativeShare';

const PT = 0.3528; // 1 pt em mm
const PROMO_PT = 9.5; // marquinha OFERTA (mesmo tamanho da impressão)
const hex = (c: string): [number, number, number] => {
  const n = parseInt(c.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

export async function buildPriceLabelsPdf(labels: PriceLabel[]) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const L = LABEL_LAYOUT;

  labels.forEach((label, i) => {
    const pos = i % LABELS_PER_SHEET;
    if (i > 0 && pos === 0) doc.addPage();
    const col = pos % L.cols;
    const row = Math.floor(pos / L.cols);
    const x = L.marginX + col * (L.w + L.gapX);
    const y = L.marginY + row * (L.h + L.gapY);
    drawLabel(doc, label, x, y);
  });
  return doc;
}

function drawLabel(doc: any, l: PriceLabel, x: number, y: number) {
  const L = LABEL_LAYOUT;
  const c = labelColors(l.theme);
  const setFill = (col: string) => doc.setFillColor(...hex(col));
  const setText = (col: string) => doc.setTextColor(...hex(col));
  const setDraw = (col: string) => doc.setDrawColor(...hex(col));

  // Fundo
  setFill(c.bg);
  doc.rect(x, y, L.w, L.h, 'F');

  // Faixa com o nome (até 2 linhas; diminui a letra se precisar)
  const bandH = 10;
  setFill(c.band);
  doc.rect(x, y, L.w, bandH, 'F');
  doc.setFont('helvetica', 'bold');
  setText(c.bandInk);
  const name = l.name.toUpperCase();
  let size = 10.5;
  let lines: string[] = [];
  for (; size >= 7.5; size -= 0.5) {
    doc.setFontSize(size);
    lines = doc.splitTextToSize(name, L.w - 4);
    if (lines.length <= 2) break;
  }
  lines = lines.slice(0, 2);
  const lineH = size * PT * 1.1;
  const firstBaseline = y + bandH / 2 - (lines.length * lineH) / 2 + lineH * 0.78;
  lines.forEach((t, k) => doc.text(t, x + L.w / 2, firstBaseline + k * lineH, { align: 'center' }));

  // Rodapé
  const foot = labelFooterParts(l);
  const footH = foot.length ? 4.6 : 0;
  if (foot.length) {
    const lineY = y + L.h - footH;
    setDraw(c.line);
    doc.setLineWidth(0.3);
    doc.setLineDashPattern([], 0);
    doc.line(x + 2.5, lineY, x + L.w - 2.5, lineY);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    setText('#000000');
    doc.text(foot.join('     '), x + L.w / 2, lineY + 3, { align: 'center' });
  }

  // Preço: "R$" + valor + (unidade / OFERTA), tudo centralizado
  const priceSize = l.price >= 1000 ? 30 : 38;
  const value = labelPriceText(l.price);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  const wRs = doc.getTextWidth('R$');
  doc.setFontSize(priceSize);
  const wValue = doc.getTextWidth(value);
  doc.setFontSize(7);
  const unit = (l.unit || '').toUpperCase();
  const wUnit = unit ? doc.getTextWidth(unit) + 2 : 0;
  doc.setFontSize(PROMO_PT);
  const wPromo = l.isPromo ? doc.getTextWidth('OFERTA') + 3.6 : 0;
  const wSide = Math.max(wUnit, wPromo);
  const total = wRs + 1.5 + wValue + (wSide ? 2 + wSide : 0);

  const areaTop = y + bandH;
  const areaBottom = y + L.h - footH;
  const midY = (areaTop + areaBottom) / 2;
  const capH = priceSize * PT * 0.72;
  const baseline = midY + capH / 2;
  let cx = x + (L.w - total) / 2;

  setText(c.price);
  doc.setFontSize(16);
  doc.text('R$', cx, midY + (16 * PT * 0.72) / 2); // centralizado na altura, como na impressão
  cx += wRs + 1.5;
  doc.setFontSize(priceSize);
  doc.text(value, cx, baseline);
  cx += wValue + 2;

  if (wSide) {
    const unitH = 3.1;
    const promoH = 4.6;
    const stackH = (unit ? unitH : 0) + (unit && l.isPromo ? 1 : 0) + (l.isPromo ? promoH : 0);
    let sy = midY - stackH / 2;
    doc.setFontSize(7);
    if (unit) {
      setDraw(c.price);
      doc.setLineWidth(0.25);
      doc.roundedRect(cx, sy, wUnit, unitH, 0.6, 0.6, 'S');
      setText(c.price);
      doc.text(unit, cx + wUnit / 2, sy + unitH / 2 + 7 * PT * 0.36, { align: 'center' });
      sy += unitH + 1;
    }
    if (l.isPromo) {
      setFill(c.tag);
      doc.roundedRect(cx, sy, wPromo, promoH, 1.2, 1.2, 'F');
      setText(c.tagInk);
      doc.setFontSize(PROMO_PT);
      doc.text('OFERTA', cx + wPromo / 2, sy + promoH / 2 + PROMO_PT * PT * 0.36, { align: 'center' });
    }
  }

  // Linha de corte tracejada
  setDraw('#a8a29e');
  doc.setLineWidth(0.2);
  doc.setLineDashPattern([1, 0.8], 0);
  doc.rect(x, y, L.w, L.h, 'S');
  doc.setLineDashPattern([], 0);
}

/** Gera e baixa o PDF (no app Android abre o menu de compartilhar). */
export async function downloadPriceLabelsPdf(labels: PriceLabel[], fileName: string) {
  const doc = await buildPriceLabelsPdf(labels);
  if (canShareNatively()) {
    await shareFileNatively(doc.output('blob'), fileName, 'Etiquetas de preço');
    return;
  }
  doc.save(fileName);
}
