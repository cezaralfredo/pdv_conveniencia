/**
 * PRINT UTILS - GELADÃO SUL
 */
import { toast } from 'sonner';
import { getElectronAPI, type ElectronAPI } from './electronBridge';
import { Capacitor } from '@capacitor/core';
import { BleClient, numbersToDataView, type BleService } from '@capacitor-community/bluetooth-le';

// ─────────────────────────────────────────────
// ESC/POS (CUPOM)
// ─────────────────────────────────────────────

const ESC = 0x1B;
const GS  = 0x1D;
const LF  = 0x0A;

const BLE_PRINT_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
];

const toBytes = (text: string): number[] => {
  const norm = text.normalize('NFD').replace(/[̀-ͯ]/g, '');
  return Array.from(norm).map(c => c.charCodeAt(0) & 0xff);
};

const buildESCPOS = (lines: string[]): Uint8Array => {
  const bytes: number[] = [ESC, 0x40, ESC, 0x74, 0x00];

  for (const l of lines) {
    bytes.push(...toBytes(l), LF);
  }

  bytes.push(ESC, 0x64, 0x04, GS, 0x56, 0x41, 0x03);
  return new Uint8Array(bytes);
};

export const printViaUSBSerial = async (lines: string[]) => {
  const serial = (navigator as any).serial;
  if (!serial) throw new Error('Web Serial não suportado. Use Chrome ou Edge.');

  let port: any;
  try {
    const existingPorts = await serial.getPorts();
    port = existingPorts.length > 0 ? existingPorts[0] : await serial.requestPort();
  } catch {
    throw new Error('Nenhuma porta serial selecionada.');
  }

  const data = buildESCPOS(lines);

  // Open only if not already open
  if (!port.readable) {
    try {
      await port.open({ baudRate: 9600 });
    } catch (e: any) {
      throw new Error('Não foi possível abrir a porta serial: ' + (e?.message || e));
    }
  }

  if (!port.writable) {
    throw new Error('Porta serial não está pronta. Verifique se a impressora está ligada e selecione a porta correta.');
  }

  const writer = port.writable.getWriter();
  try {
    await writer.write(data);
  } finally {
    writer.releaseLock();
    try { await port.close(); } catch {}
  }
};

// ─────────────────────────────────────────────
// BLUETOOTH NATIVO (Android/Capacitor)
// Web Bluetooth (navigator.bluetooth) não funciona dentro da WebView do app
// Android — só o Chrome propriamente dito implementa o seletor nativo de
// dispositivo que o requestDevice() precisa. No app empacotado usamos o
// plugin @capacitor-community/bluetooth-le, que fala com o mesmo hardware
// (BLE) através da ponte nativa do Capacitor.
// ─────────────────────────────────────────────

type BleTarget = { deviceId: string; serviceUuid: string; characteristicUuid: string; writeWithoutResponse: boolean };

const findWritableCharacteristic = (services: BleService[]): { serviceUuid: string; characteristicUuid: string; writeWithoutResponse: boolean } | null => {
  const wanted = new Set(BLE_PRINT_SERVICES.map(u => u.toLowerCase()));
  for (const service of services) {
    if (!wanted.has(service.uuid.toLowerCase())) continue;
    const characteristic = service.characteristics.find(c => c.properties.write || c.properties.writeWithoutResponse);
    if (characteristic) {
      return {
        serviceUuid: service.uuid,
        characteristicUuid: characteristic.uuid,
        writeWithoutResponse: !!characteristic.properties.writeWithoutResponse,
      };
    }
  }
  return null;
};

const connectToPrinterNative = async (): Promise<BleTarget> => {
  await BleClient.initialize({ androidNeverForLocation: true });
  const device = await BleClient.requestDevice({ optionalServices: BLE_PRINT_SERVICES });
  await BleClient.connect(device.deviceId);

  const services = await BleClient.getServices(device.deviceId);
  const target = findWritableCharacteristic(services);
  if (!target) {
    await BleClient.disconnect(device.deviceId).catch(() => {});
    throw new Error('Impressora não encontrada');
  }
  return { deviceId: device.deviceId, ...target };
};

const writeInChunksNative = async (target: BleTarget, data: Uint8Array) => {
  for (let i = 0; i < data.length; i += 200) {
    const chunk = numbersToDataView(Array.from(data.slice(i, i + 200)));
    if (target.writeWithoutResponse) {
      await BleClient.writeWithoutResponse(target.deviceId, target.serviceUuid, target.characteristicUuid, chunk);
    } else {
      await BleClient.write(target.deviceId, target.serviceUuid, target.characteristicUuid, chunk);
    }
    await new Promise(r => setTimeout(r, 30));
  }
};

const printViaBluetoothNative = async (lines: string[]) => {
  const target = await connectToPrinterNative();
  try {
    await writeInChunksNative(target, buildESCPOS(lines));
  } finally {
    await BleClient.disconnect(target.deviceId).catch(() => {});
  }
};

export const printViaBluetooth = async (lines: string[]) => {
  if (Capacitor.isNativePlatform()) {
    return printViaBluetoothNative(lines);
  }

  const device = await (navigator as any).bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: BLE_PRINT_SERVICES,
  });

  const server = await device.gatt.connect();

  let characteristic: any = null;

  for (const uuid of BLE_PRINT_SERVICES) {
    try {
      const service = await server.getPrimaryService(uuid);
      const chars = await service.getCharacteristics();

      characteristic = chars.find((c: any) =>
        c.properties.write || c.properties.writeWithoutResponse
      );

      if (characteristic) break;
    } catch {}
  }

  if (!characteristic) throw new Error('Impressora não encontrada');

  const data = buildESCPOS(lines);

  for (let i = 0; i < data.length; i += 200) {
    const chunk = data.slice(i, i + 200);

    if (characteristic.properties.writeWithoutResponse) {
      await characteristic.writeValueWithoutResponse(chunk);
    } else {
      await characteristic.writeValue(chunk);
    }

    await new Promise(r => setTimeout(r, 30));
  }

  await device.gatt.disconnect();
};

// ─────────────────────────────────────────────
// ETIQUETA BLUETOOTH (CPCL)
// ─────────────────────────────────────────────

const buildCPCLLabel = (product: any): Uint8Array => {
  const name = product.name.toUpperCase().substring(0, 28);
  const price = product.sellPrice.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });

  const cpcl = `
! 0 200 200 238 1
TEXT 4 0 10 40 ${name}
TEXT 5 0 10 200 ${price}
PRINT
`;

  return new TextEncoder().encode(cpcl);
};

const sendBLEData = async (data: Uint8Array) => {
  if (Capacitor.isNativePlatform()) {
    const target = await connectToPrinterNative();
    try {
      await writeInChunksNative(target, data);
    } finally {
      await BleClient.disconnect(target.deviceId).catch(() => {});
    }
    return;
  }

  const device = await (navigator as any).bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: BLE_PRINT_SERVICES,
  });

  const server = await device.gatt.connect();
  const service = await server.getPrimaryService(BLE_PRINT_SERVICES[0]);
  const characteristic = (await service.getCharacteristics())[0];

  await characteristic.writeValue(data);
  await device.gatt.disconnect();
};

// ✅ CORRIGIDO: EXPORT GARANTIDO
export const printLabelViaBluetooth = async (product: any) => {
  const data = buildCPCLLabel(product);
  await sendBLEData(data);
};

const escapeHtml = (value: string) =>
  String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// Imprime um documento HTML completo (comprovante de vale, devolução,
// etiqueta) num IFRAME escondido da própria página.
//
// Antes abria uma janela pop-up e chamava print() lá dentro, sem nunca
// fechá-la. No Chrome, enquanto a caixa de impressão dessa janela fica
// aberta, a aba do sistema congela — e como a janela muitas vezes abria
// POR TRÁS, o sistema parecia travado ("registrei um vale e não consigo
// mexer mais"). Com iframe a caixa de impressão aparece por cima da tela
// e, fechando ou imprimindo, tudo volta ao normal; o iframe é removido.
// App de computador: a impressão é silenciosa, então uma falha (impressora
// desligada, sem papel, nome inexistente) não aparecia em lugar nenhum.
const PRINT_FAILED_MSG = 'Não foi possível imprimir. Confira se a impressora está ligada e escolhida em Configurações → Impressão.';
const notifyIfPrintFailed = (result: Promise<boolean>) => {
  result.then(ok => { if (ok === false) toast.error(PRINT_FAILED_MSG); }).catch(() => {});
};
if (typeof window !== 'undefined') {
  window.addEventListener('electronPrintFailed', () => toast.error(PRINT_FAILED_MSG));
}

// Leva para Configurações → "Impressora do app desktop" sem recarregar a
// página (o React Router escuta o popstate).
const goToPrinterSettings = () => {
  window.history.pushState({}, '', '/painel/configuracoes?tab=empresa&foco=impressora');
  window.dispatchEvent(new PopStateEvent('popstate'));
};

// App de computador: a impressão é silenciosa e vai para a impressora salva
// NO APP. Sem nenhuma salva, ia para a padrão do Windows (ex.: uma laser) e
// "não saía nada" na térmica, sem aviso. Confere antes de cada impressão e
// avisa (no máximo 1x por minuto) — a impressão segue normalmente.
let lastPrinterWarningAt = 0;
const warnIfNoAppPrinter = async (api: ElectronAPI) => {
  try {
    const [selected, printers] = await Promise.all([api.getSelectedPrinter(), api.getPrinters()]);
    if (selected && printers.some(p => p.name === selected)) return;
    if (Date.now() - lastPrinterWarningAt < 60_000) return;
    lastPrinterWarningAt = Date.now();
    const def = printers.find(p => p.isDefault)?.name;
    const msg = selected
      ? `A impressora "${selected}" não foi encontrada neste computador.`
      : `Nenhuma impressora escolhida no app: o comprovante foi para ${def ? `"${def}" (padrão do Windows)` : 'a impressora padrão do Windows'}.`;
    toast.warning(msg, {
      duration: 15000,
      description: 'Escolha a impressora térmica em Configurações → Impressora do app desktop.',
      action: { label: 'Escolher impressora', onClick: goToPrinterSettings },
    });
  } catch { /* sem resposta do app: não atrapalha a impressão */ }
};

const runPrintInWindow = (html: string) => {
  // App de computador: impressão silenciosa direto na impressora escolhida
  const api = getElectronAPI();
  if (api?.printHtml) {
    const styles = Array.from(html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)).map(m => m[1]).join('\n');
    const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
    void warnIfNoAppPrinter(api);
    notifyIfPrintFailed(api.printHtml(body, styles));
    return;
  }

  document.getElementById('_print_doc_frame')?.remove();
  const frame = document.createElement('iframe');
  frame.id = '_print_doc_frame';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  document.body.appendChild(frame);

  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    setTimeout(() => frame.remove(), 300);
  };

  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) {
    frame.remove();
    toast.error('Não foi possível preparar a impressão.');
    return;
  }

  try {
    doc.open();
    doc.write(html);
    doc.close();
  } catch (err) {
    console.error('Erro ao montar a impressão:', err);
    frame.remove();
    toast.error('Não foi possível preparar a impressão.');
    return;
  }

  // Espera o conteúdo renderizar (fontes/imagens) antes de abrir a caixa
  setTimeout(() => {
    try {
      win.addEventListener('afterprint', remove, { once: true });
      win.focus();
      win.print();
    } catch (err) {
      console.error('Erro ao imprimir:', err);
      toast.error('Não foi possível abrir a impressão.');
    } finally {
      // Garantia: alguns navegadores não disparam afterprint
      setTimeout(remove, 60_000);
    }
  }, 350);
};

// ─────────────────────────────────────────────
// ETIQUETAS DE GÔNDOLA — folha A4, 16 etiquetas de 8 × 3,5 cm
// ─────────────────────────────────────────────

// Cores da etiqueta (escolhidas na tela de Etiquetas). Usadas na impressão
// (HTML) e no PDF (labelsPdf.ts).
export type LabelTheme = 'preto' | 'amarelo' | 'vermelho' | 'amarelo-preto';
export type LabelColors = { bg: string; band: string; bandInk: string; price: string; tag: string; tagInk: string; line: string };
export const LABEL_THEMES: { id: LabelTheme; name: string; colors: LabelColors }[] = [
  { id: 'preto', name: 'Preto', colors: { bg: '#ffffff', band: '#000000', bandInk: '#ffffff', price: '#000000', tag: '#000000', tagInk: '#ffffff', line: '#000000' } },
  { id: 'amarelo', name: 'Amarelo e vermelho', colors: { bg: '#ffd400', band: '#d50000', bandInk: '#ffffff', price: '#000000', tag: '#d50000', tagInk: '#ffffff', line: '#000000' } },
  { id: 'vermelho', name: 'Vermelho', colors: { bg: '#ffffff', band: '#d50000', bandInk: '#ffffff', price: '#d50000', tag: '#d50000', tagInk: '#ffffff', line: '#d50000' } },
  { id: 'amarelo-preto', name: 'Amarelo e preto', colors: { bg: '#ffd400', band: '#000000', bandInk: '#ffd400', price: '#000000', tag: '#000000', tagInk: '#ffd400', line: '#000000' } },
];
export const labelColors = (theme?: LabelTheme) => (LABEL_THEMES.find(t => t.id === theme) || LABEL_THEMES[0]).colors;

export type PriceLabel = {
  name: string;
  price: number;
  unit?: string; // UN, KIT, CX, KG…
  isPromo?: boolean;
  promoStart?: string | null; // "AAAA-MM-DD"
  promoEnd?: string | null;
  barcode?: string | null;
  theme?: LabelTheme;
};

// "2026-10-11" → "11/10/2026"
const labelDate = (iso?: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
};

export const labelPriceText = (price: number) =>
  price.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Rodapé: validade da oferta (quando tem data de fim) e código de barras
export const labelFooterParts = (l: PriceLabel): string[] => {
  const start = labelDate(l.promoStart);
  const end = labelDate(l.promoEnd);
  const validity = l.isPromo && end ? `OFERTA VÁLIDA ${start ? `DE ${start} ` : ''}ATÉ ${end}` : '';
  return [validity, (l.barcode || '').trim()].filter(Boolean);
};

// 2 colunas x 8 linhas, com um espaço pequeno entre as etiquetas (mm)
export const LABELS_PER_SHEET = 16;
export const LABEL_LAYOUT = { w: 80, h: 35, cols: 2, rows: 8, gapX: 3, gapY: 1, marginX: 23.5, marginY: 5 };

export const printPriceLabelsA4 = (labels: PriceLabel[]) => {
  if (labels.length === 0) return;
  const labelHtml = (l: PriceLabel) => {
    const c = labelColors(l.theme);
    const foot = labelFooterParts(l);
    const vars = `--bg:${c.bg};--band:${c.band};--band-ink:${c.bandInk};--price:${c.price};--tag:${c.tag};--tag-ink:${c.tagInk};--line:${c.line}`;
    return `<div class="label" style="${vars}">
      <div class="name">${escapeHtml(l.name)}</div>
      <div class="price${l.price >= 1000 ? ' long' : ''}"><small>R$</small>${labelPriceText(l.price)}<span class="side">${l.unit ? `<span class="unit">${escapeHtml(l.unit)}</span>` : ''}${l.isPromo ? '<span class="promo">OFERTA</span>' : ''}</span></div>
      ${foot.length ? `<div class="foot">${foot.map(t => `<span>${escapeHtml(t)}</span>`).join('')}</div>` : ''}
    </div>`;
  };
  const sheets: string[] = [];
  for (let i = 0; i < labels.length; i += LABELS_PER_SHEET) {
    sheets.push(`<div class="sheet">${labels.slice(i, i + LABELS_PER_SHEET).map(labelHtml).join('')}</div>`);
  }

  runPrintInWindow(`<!DOCTYPE html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8">
    <title>Etiquetas de preço</title>
    <style>
      @page { size: A4; margin: 0; }
      * { box-sizing: border-box; }
      html, body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #000;
        -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      /* largura: 2 x 80 mm + 3 mm de espaço = 163 mm (sobra 23,5 mm de cada lado)
         altura: 8 x 35 mm + 7 x 1 mm de espaço = 287 mm (sobra 5 mm em cima e embaixo) */
      .sheet { width: 210mm; height: 297mm; padding: 5mm 23.5mm; display: grid;
        grid-template-columns: repeat(2, 80mm); grid-auto-rows: 35mm; column-gap: 3mm; row-gap: 1mm; align-content: start;
        page-break-after: always; break-after: page; }
      .sheet:last-child { page-break-after: auto; break-after: auto; }
      .label { width: 80mm; height: 35mm; border: 0.2mm dashed #a8a29e; display: flex; flex-direction: column; overflow: hidden; background: var(--bg); }
      .name { background: var(--band); color: var(--band-ink); height: 10mm; padding: 1mm 2mm; display: flex; align-items: center; justify-content: center;
        text-align: center; font-weight: 700; font-size: 10.5pt; line-height: 1.1; text-transform: uppercase; overflow: hidden; }
      .price { flex: 1; display: flex; align-items: center; justify-content: center; font-weight: 900; font-size: 38pt; letter-spacing: -0.5pt; white-space: nowrap; color: var(--price); }
      .price.long { font-size: 30pt; }
      .price small { font-size: 16pt; font-weight: 800; margin-right: 1.5mm; }
      .side { display: flex; flex-direction: column; align-items: flex-start; gap: 1mm; margin-left: 2mm; letter-spacing: 0; }
      .unit { border: 0.25mm solid currentColor; font-size: 7pt; font-weight: 800; line-height: 1; padding: 0.4mm 1mm; border-radius: 0.8mm; }
      .promo { background: var(--tag); color: var(--tag-ink); font-size: 9.5pt; font-weight: 800; line-height: 1; padding: 0.8mm 1.8mm; border-radius: 1.2mm; }
      .foot { display: flex; justify-content: center; gap: 4mm; margin: 0 2.5mm; padding: 0.6mm 0 1mm; border-top: 0.3mm solid var(--line); font-size: 7.5pt; font-weight: 700; color: #000; }
    </style>
  </head>
  <body>${sheets.join('')}</body>
</html>`);
};

// ─────────────────────────────────────────────
// ETIQUETA NORMAL (HTML)
// ─────────────────────────────────────────────

export const printProductLabel = (product: any) => {
  const price = product.sellPrice.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });

  runPrintInWindow(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>Etiqueta</title>
      </head>
      <body style="font-family: Arial, Helvetica, sans-serif; text-align: center; margin: 0; padding: 16px;">
        <h3>${escapeHtml(product.name)}</h3>
        <h1>${escapeHtml(price)}</h1>
      </body>
    </html>
  `);
};

// ─────────────────────────────────────────────
// OFERTA A4 (CORRIGIDA E BONITA)
// ─────────────────────────────────────────────

export const printOfferA4 = (product: any) => {
  const priceParts = product.sellPrice
    .toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    .split(',');

  const reais = (priceParts[0] || 'R$ 0').replace('R$', '').trim();
  const cents = priceParts[1] || '00';
  const unit = String(product.unit || 'UND').toUpperCase();
  const imageBlock = product.imageUrl
    ? `<img class="product-image" src="${escapeHtml(product.imageUrl)}" alt="${escapeHtml(product.name)}" />`
    : `<div class="product-image placeholder"></div>`;

  runPrintInWindow(`<!DOCTYPE html>
    <html>
      <head>
        <title>Oferta</title>
        <style>
          @page { size: A4 portrait; margin: 0; }
          * { box-sizing: border-box; margin: 0; padding: 0; }
          html, body {
            width: 210mm;
            height: 297mm;
            overflow: hidden;
          }
          body {
            font-family: Arial, Helvetica, sans-serif;
            background: linear-gradient(180deg, #ff0000 0%, #ffcc00 100%);
          }
          .sheet {
            width: 210mm;
            height: 297mm;
            display: flex;
            flex-direction: column;
            align-items: center;
            padding: 8mm 8mm 10mm;
            gap: 4mm;
          }
          .header {
            width: 100%;
            text-align: center;
            padding: 3mm 0 1mm;
          }
          .header span {
            display: block;
            font-size: 56pt;
            line-height: 0.95;
            font-weight: 900;
            color: #fff;
            text-transform: uppercase;
            letter-spacing: -1px;
          }
          .image-wrap {
            width: 100%;
            display: flex;
            justify-content: center;
            align-items: center;
            min-height: 70mm;
            max-height: 78mm;
          }
          .product-image {
            max-width: 68%;
            max-height: 76mm;
            width: auto;
            height: auto;
            object-fit: contain;
            display: block;
          }
          .product-image.placeholder {
            width: 68%;
            height: 68mm;
            background: rgba(255,255,255,0.18);
          }
          .product-name {
            width: 100%;
            text-align: center;
            font-size: 28pt;
            line-height: 1.02;
            font-weight: 900;
            color: #111;
            text-transform: uppercase;
            background: rgba(255,255,255,0.78);
            padding: 3mm 2mm;
          }
          .price-panel {
            flex: 1;
            width: 100%;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 0;
          }
          .price-container {
            width: 100%;
            display: flex;
            align-items: flex-end;
            justify-content: center;
            gap: 2mm;
          }
          .currency {
            font-size: 52pt;
            line-height: 1;
            font-weight: 900;
            color: #fff;
            margin-bottom: 28mm;
            text-shadow: 3px 3px 0 #000;
          }
          .reais {
            font-size: 220pt;
            line-height: 0.78;
            font-weight: 900;
            color: #fff;
            letter-spacing: -5px;
            text-shadow: 5px 5px 0 #000;
          }
          .cents-unit {
            display: flex;
            flex-direction: column;
            align-items: flex-start;
            gap: 4mm;
            padding-bottom: 19mm;
          }
          .cents {
            font-size: 58pt;
            line-height: 1;
            font-weight: 900;
            color: #fff;
            text-shadow: 3px 3px 0 #000;
          }
          .unit {
            font-size: 28pt;
            line-height: 1;
            font-weight: 900;
            color: #fff;
            background: #000;
            border-radius: 999px;
            padding: 2mm 4mm;
            text-transform: uppercase;
          }
          .footer {
            width: 100%;
            text-align: center;
            font-size: 22pt;
            line-height: 1;
            font-weight: 900;
            color: #111;
            text-transform: uppercase;
            letter-spacing: 1px;
            padding-top: 2mm;
          }
        </style>
      </head>
      <body>
        <div class="sheet">
          <div class="header">
            <span>OFERTA IMPERDÍVEL</span>
          </div>
          <div class="image-wrap">
            ${imageBlock}
          </div>
          <div class="product-name">${escapeHtml(product.name)}</div>
          <div class="price-panel">
            <div class="price-container">
              <div class="currency">R$</div>
              <div class="reais">${escapeHtml(reais)}</div>
              <div class="cents-unit">
                <div class="cents">,${escapeHtml(cents)}</div>
                <div class="unit">${escapeHtml(unit)}</div>
              </div>
            </div>
          </div>
          <div class="footer">ESTOQUE LIMITADO</div>
        </div>
      </body>
    </html>`);
};

export const buildReceiptLines = (data: {
  companyName: string;
  date: string;
  customerName?: string;
  deliveryAddress?: string;
  items: { name: string; quantity: number; price: number }[];
  total: number;
  paymentMethod: string;
  discount?: number;
  deliveryFee?: number;
  amountReceived?: number;
  /** Crédito do cliente abatido do total */
  usedCredit?: number;
  /** Saldo de crédito do cliente depois da venda */
  creditBalance?: number;
  /** Pagamento parcial prévio (caso venha de pedido parcialmente recebido) */
  orderPreviouslyPaid?: number;
  /** Rótulo das formas pagas anteriormente */
  orderPreviousPaymentsLabel?: string;
}): string[] => {
  const width = 32;
  const sep = '='.repeat(width);
  const lines: string[] = [];

  lines.push(sep);
  lines.push((data.companyName || 'GELADAO SUL').toUpperCase().slice(0, width));
  lines.push(data.date);
  if (data.customerName) lines.push(`CLI: ${String(data.customerName).toUpperCase().slice(0, width - 5)}`);
  if (data.deliveryAddress) lines.push(`END: ${String(data.deliveryAddress).toUpperCase().slice(0, width - 5)}`);
  lines.push(sep);

  data.items.forEach((item) => {
    const name = String(item.name || 'ITEM').toUpperCase().slice(0, 20).padEnd(20, ' ');
    const qty = String(item.quantity || 0).padStart(2, ' ');
    const subtotal = ((Number(item.price) || 0) * (Number(item.quantity) || 0)).toFixed(2).replace('.', ',').padStart(8, ' ');
    lines.push(`${name} ${qty} ${subtotal}`);
  });

  lines.push(sep);
  if (data.deliveryFee && data.deliveryFee > 0) {
    lines.push(`ENTREGA: ${data.deliveryFee.toFixed(2).replace('.', ',')}`);
  }
  if (data.discount && data.discount > 0) {
    lines.push(`DESCONTO: -${data.discount.toFixed(2).replace('.', ',')}`);
  }
  const credit = data.usedCredit && data.usedCredit > 0 ? data.usedCredit : 0;
  if (credit > 0) {
    lines.push(`SUBTOTAL: ${(data.total + credit).toFixed(2).replace('.', ',')}`);
    lines.push(`CREDITO CLIENTE: -${credit.toFixed(2).replace('.', ',')}`);
  }
  lines.push(`${credit > 0 ? 'A PAGAR' : 'TOTAL'}: ${data.total.toFixed(2).replace('.', ',')}`);

  const dueToPay = Math.max(0, data.total - (data.orderPreviouslyPaid || 0));
  if (data.orderPreviouslyPaid && data.orderPreviouslyPaid > 0) {
    const prevLbl = data.orderPreviousPaymentsLabel ? ` (${data.orderPreviousPaymentsLabel.toUpperCase().slice(0, 15)})` : '';
    lines.push(`PAGO ANTERIOR${prevLbl}: ${data.orderPreviouslyPaid.toFixed(2).replace('.', ',')}`);
    lines.push(`RESTANTE: ${dueToPay.toFixed(2).replace('.', ',')}`);
  }

  lines.push(`PGTO: ${credit > 0 && data.total <= 0.005 ? 'CREDITO DO CLIENTE' : String(data.paymentMethod).toUpperCase()}`);

  if (data.amountReceived && data.amountReceived > 0) {
    lines.push(`PAGO: ${data.amountReceived.toFixed(2).replace('.', ',')}`);
    if (data.amountReceived > dueToPay) {
      lines.push(`TROCO: ${(data.amountReceived - dueToPay).toFixed(2).replace('.', ',')}`);
    }
  }
  if (data.creditBalance != null && (credit > 0 || data.creditBalance > 0)) {
    lines.push(`SALDO CREDITO: ${data.creditBalance.toFixed(2).replace('.', ',')}`);
  }

  lines.push(sep);
  lines.push('OBRIGADO PELA PREFERENCIA!');
  lines.push('');
  lines.push('');

  return lines;
};

export const printReturnReceipt = (data: {
  companyName: string;
  returnId: string;
  date: string;
  originalSaleId: string;
  customerName?: string;
  returnItems: { name: string; quantity: number; price: number; reason?: string }[];
  exchangeItems: { name: string; quantity: number; price: number }[];
  returnedTotal: number;
  exchangeTotal: number;
  balance: number;
  resolution: 'refund' | 'credit' | 'exchange';
  refundMethod?: string;
}) => {
  const fmt = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const resolutionLabel = data.resolution === 'refund' ? 'ESTORNO EM DINHEIRO' : data.resolution === 'credit' ? 'CRÉDITO EM CONTA' : 'TROCA DE PRODUTO';

  const returnRowsHtml = data.returnItems.map(i => `
    <tr>
      <td style="padding:2px 4px">${escapeHtml(String(i.quantity))}x ${escapeHtml(i.name)}</td>
      <td style="padding:2px 4px;text-align:right">${fmt(i.price * i.quantity)}</td>
    </tr>
    ${i.reason ? `<tr><td colspan="2" style="padding:0 4px 4px 16px;font-size:9px;color:#666">Motivo: ${escapeHtml(i.reason)}</td></tr>` : ''}
  `).join('');

  const exchangeRowsHtml = data.exchangeItems.length > 0 ? `
    <tr><td colspan="2" style="padding:6px 4px 2px;font-weight:bold;border-top:1px dashed #000">ITENS DA TROCA:</td></tr>
    ${data.exchangeItems.map(i => `
      <tr>
        <td style="padding:2px 4px">${escapeHtml(String(i.quantity))}x ${escapeHtml(i.name)}</td>
        <td style="padding:2px 4px;text-align:right">${fmt(i.price * i.quantity)}</td>
      </tr>
    `).join('')}
    <tr>
      <td style="padding:4px 4px 2px;font-weight:bold;border-top:1px solid #000">TOTAL TROCA:</td>
      <td style="padding:4px 4px 2px;text-align:right;font-weight:bold;border-top:1px solid #000">${fmt(data.exchangeTotal)}</td>
    </tr>
  ` : '';

  const balanceHtml = data.balance !== 0 ? `
    <tr>
      <td style="padding:4px 4px 2px;font-weight:bold">${data.balance > 0 ? 'A RECEBER:' : 'A COBRAR:'}</td>
      <td style="padding:4px 4px 2px;text-align:right;font-weight:bold">${fmt(Math.abs(data.balance))}</td>
    </tr>
  ` : '';

  runPrintInWindow(`<!DOCTYPE html>
    <html>
      <head>
        <title>Comprovante Devolução</title>
        <style>
          @page { size: 80mm auto; margin: 4mm; }
          body { font-family: Arial, sans-serif; font-size: 11px; color: #000; margin: 0; padding: 0; }
          table { width: 100%; border-collapse: collapse; }
          .center { text-align: center; }
          .sep { border-top: 1px dashed #000; margin: 5px 0; }
        </style>
      </head>
      <body>
        <div class="center" style="font-size:14px;font-weight:900;margin-bottom:2px">${escapeHtml(data.companyName)}</div>
        <div class="center" style="font-size:9px;border-bottom:1px dashed #000;padding-bottom:4px;margin-bottom:4px">
          COMPROVANTE DE DEVOLUÇÃO / TROCA<br>
          Não é Documento Fiscal
        </div>
        <div style="font-size:10px;margin-bottom:4px">
          <div>Nº: ${escapeHtml(data.returnId)}</div>
          <div>Data: ${escapeHtml(data.date)}</div>
          <div>Venda Original: #${escapeHtml(data.originalSaleId.slice(-6).padStart(6,'0'))}</div>
          ${data.customerName ? `<div>Cliente: ${escapeHtml(data.customerName)}</div>` : ''}
        </div>
        <div class="sep"></div>
        <div style="font-weight:bold;margin-bottom:2px">ITENS DEVOLVIDOS:</div>
        <table>
          ${returnRowsHtml}
          <tr>
            <td style="padding:4px 4px 2px;font-weight:bold;border-top:1px solid #000">TOTAL DEVOLVIDO:</td>
            <td style="padding:4px 4px 2px;text-align:right;font-weight:bold;border-top:1px solid #000">${fmt(data.returnedTotal)}</td>
          </tr>
          ${exchangeRowsHtml}
          ${balanceHtml}
        </table>
        <div class="sep"></div>
        <div class="center" style="font-weight:900;font-size:13px;margin:4px 0">${resolutionLabel}</div>
        ${data.resolution === 'refund' && data.refundMethod ? `<div class="center" style="font-size:10px">Método: ${escapeHtml(data.refundMethod)}</div>` : ''}
        ${data.resolution === 'credit' ? `<div class="center" style="font-size:10px">Crédito: ${fmt(data.balance > 0 ? data.balance : data.returnedTotal)}</div>` : ''}
        <div class="sep" style="margin-top:12px"></div>
        <div class="center" style="font-size:10px">Assinatura: ______________________</div>
        <div class="center" style="font-size:10px;margin-top:6px">Obrigado pela preferência!</div>
      </body>
    </html>`);
};

export const printEmployeeAdvanceReceipt = (data: {
  companyName: string;
  advanceId: string;
  date: string;
  employeeName: string;
  amount: number;
  paymentMethod: string;
  notes?: string | null;
  authorizedBy?: string | null;
  openBalance: number;
}) => {
  const fmt = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  runPrintInWindow(`<!DOCTYPE html>
    <html>
      <head>
        <title>Comprovante de Vale</title>
        <style>
          @page { size: 80mm auto; margin: 4mm; }
          body { font-family: Arial, sans-serif; font-size: 11px; color: #000; margin: 0; padding: 0; }
          .center { text-align: center; }
          .sep { border-top: 1px dashed #000; margin: 6px 0; }
          .row { display: flex; justify-content: space-between; margin: 2px 0; }
        </style>
      </head>
      <body>
        <div class="center" style="font-size:14px;font-weight:900;margin-bottom:2px">${escapeHtml(data.companyName)}</div>
        <div class="center" style="font-size:10px;font-weight:bold;border-bottom:1px dashed #000;padding-bottom:4px;margin-bottom:4px">
          COMPROVANTE DE VALE (ADIANTAMENTO)
        </div>
        <div style="font-size:10px">
          <div>Nº: ${escapeHtml(data.advanceId)}</div>
          <div>Data: ${escapeHtml(data.date)}</div>
          <div>Funcionário: <b>${escapeHtml(data.employeeName)}</b></div>
          <div>Forma: ${escapeHtml(data.paymentMethod)}</div>
          ${data.notes ? `<div>Obs.: ${escapeHtml(data.notes)}</div>` : ''}
          ${data.authorizedBy ? `<div>Autorizado por: ${escapeHtml(data.authorizedBy)}</div>` : ''}
        </div>
        <div class="sep"></div>
        <div class="center" style="font-size:16px;font-weight:900;margin:6px 0">${fmt(data.amount)}</div>
        <div class="row" style="font-size:10px"><span>Saldo de vales em aberto:</span><b>${fmt(data.openBalance)}</b></div>
        <div class="sep"></div>
        <div style="font-size:9px;margin:4px 0">
          Declaro ter recebido o valor acima como adiantamento salarial,
          a ser descontado no próximo pagamento.
        </div>
        <div class="center" style="margin-top:26px">______________________________</div>
        <div class="center" style="font-size:10px">${escapeHtml(data.employeeName)}</div>
      </body>
    </html>`);
};

export const printReceipt = (elementId: string) => {
  const element = document.getElementById(elementId);
  if (!element) {
    toast.error('Conteúdo de impressão não encontrado.');
    return;
  }

  const api = getElectronAPI();
  if (api?.printHtml) {
    const styleTexts: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        const rules = Array.from((sheet as CSSStyleSheet).cssRules)
          .map(r => r.cssText)
          .join('\n');
        styleTexts.push(rules);
      } catch { /* cross-origin sheet, skip */ }
    }
    void warnIfNoAppPrinter(api);
    notifyIfPrintFailed(api.printHtml(element.outerHTML, styleTexts.join('\n')));
    return;
  }

  // Fallback navegador
  printDetachedCopy(element, '@page { margin: 4mm; size: 80mm auto; }');
};

/**
 * Imprime uma CÓPIA do elemento colocada direto no <body>, com o resto da
 * página escondido (display:none) só durante a impressão.
 *
 * Antes o elemento era impresso no lugar onde está, escondendo o resto com
 * visibility:hidden. Só que ele fica dentro do layout do sistema (altura da
 * tela + rolagem própria), e o navegador cortava tudo que passava de uma
 * página: o "Relatório de vendas" do caixa parava na 13ª venda de 109.
 * Fora do layout, sem altura fixa, o conteúdo quebra em quantas páginas
 * precisar.
 */
let pendingPrintCleanup: (() => void) | null = null;
const printDetachedCopy = (element: HTMLElement, pageRule: string) => {
  // Termina a impressão anterior (devolve o id ao original) antes de começar
  pendingPrintCleanup?.();
  document.getElementById('_print_root')?.remove();
  document.getElementById('_print_root_style')?.remove();

  const root = document.createElement('div');
  root.id = '_print_root';
  const copy = element.cloneNode(true) as HTMLElement;
  // A cópia fica com o id do original (estilos de impressão como os do
  // #printable-receipt em index.css dependem dele); o original perde o id
  // só durante a impressão, pra não ficar repetido na página.
  const originalId = element.id;
  if (originalId) element.removeAttribute('id');
  root.appendChild(copy);
  document.body.appendChild(root);

  const styleEl = document.createElement('style');
  styleEl.id = '_print_root_style';
  styleEl.textContent = `
    #_print_root { display: none; }
    @media print {
      html, body { height: auto !important; min-height: 0 !important; overflow: visible !important; background: white !important; }
      body > *:not(#_print_root) { display: none !important; }
      #_print_root { display: block !important; position: static !important; width: 100% !important; }
      #_print_root > * {
        display: block !important; position: static !important;
        height: auto !important; max-height: none !important; overflow: visible !important; background: white !important;
      }
      /* index.css esconde tudo na impressão (body * { visibility: hidden }):
         a cópia inteira, com tudo que tem dentro, precisa voltar a aparecer */
      #_print_root, #_print_root * { visibility: visible !important; }
      ${pageRule}
    }
  `;
  document.head.appendChild(styleEl);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.getElementById('_print_root')?.remove();
    document.getElementById('_print_root_style')?.remove();
    if (originalId && !element.id) element.id = originalId;
    if (pendingPrintCleanup === cleanup) pendingPrintCleanup = null;
  };
  pendingPrintCleanup = cleanup;
  window.addEventListener('afterprint', cleanup, { once: true });
  window.print();
  // Garantia: alguns navegadores não disparam afterprint
  setTimeout(cleanup, 60_000);
};

/**
 * Imprime uma seção em papel A4 (relatórios gerenciais, não cupom térmico).
 * Sempre via window.print() do navegador — não usa o popup 80mm do Electron
 * (printReceipt), que forçaria formatação de cupom numa impressora comum.
 * No app Electron, window.print() é interceptado e imprime silenciosamente
 * respeitando o @page definido aqui.
 */
export const printA4Section = (elementId: string) => {
  const element = document.getElementById(elementId);
  if (!element) {
    toast.error('Conteúdo de impressão não encontrado.');
    return;
  }

  printDetachedCopy(element, '@page { margin: 14mm; size: A4 portrait; }');
};
