// Utilitários de imagem para o gerador de artes (story 9:16).
// Tudo roda no navegador via Canvas — sem dependências externas.

export type ProcessedImage = {
  dataUrl: string;
  width: number;
  height: number;
  /** true quando a foto não pôde ser tratada (outro site, sem CORS) */
  unprocessed?: boolean;
  /** true quando a remoção comeria o produto e o fundo foi mantido */
  bgKept?: boolean;
};

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    // Imagens de /uploads e data URLs são da mesma origem; crossOrigin evita
    // "tainted canvas" se algum produto tiver URL externa com CORS liberado.
    if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Não foi possível carregar a imagem'));
    img.src = src;
  });

export const fileToDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/**
 * Prepara a foto do produto para a arte: remove o fundo e recorta.
 *
 * Remoção por preenchimento a partir das bordas:
 * - cor do fundo = mediana da borda; o "ruído" do fundo (degradê, sombra de
 *   estúdio, compressão) também é medido pela borda e define a tolerância —
 *   fundo branco liso usa tolerância bem baixa (não come lata prateada nem
 *   rótulo branco); fundo cinza com degradê usa tolerância maior;
 * - o preenchimento só avança sem "degrau" forte entre vizinhos, então o
 *   contorno do produto segura;
 * - sombra/reflexo no chão: segunda passada só nos 15% de baixo do produto;
 * - "mordidas" estreitas no contorno são fechadas e a borda fica suavizada.
 *
 * @param strength 0–100: multiplica a tolerância (20 = padrão)
 */
export async function processArtImage(
  src: string,
  opts: { removeBackground: boolean; strength?: number; removeShadow?: boolean; maxDimension?: number },
): Promise<ProcessedImage> {
  const img = await loadImage(src);
  const maxDim = opts.maxDimension ?? 1600;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const fullW = Math.max(1, Math.round(img.naturalWidth * scale));
  const fullH = Math.max(1, Math.round(img.naturalHeight * scale));
  // Descarta uma moldura fina das bordas: muitas fotos copiadas de sites vêm
  // com linha escura de 1–2px na borda, que impedia a remoção do fundo.
  const frame = fullW > 120 && fullH > 120 ? 3 : 0;
  const w = fullW - frame * 2;
  const h = fullH - frame * 2;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { dataUrl: src, width: img.naturalWidth, height: img.naturalHeight };
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, -frame, -frame, fullW, fullH);

  // Lança SecurityError se a imagem for de outro site sem CORS — quem chama
  // trata e mostra a foto original.
  const imageData = ctx.getImageData(0, 0, w, h);
  const px = imageData.data;
  const original = new Uint8ClampedArray(px);
  let bgKept = false;

  if (opts.removeBackground) {
    removeBackground(px, w, h, Math.max(0, Math.min(100, opts.strength ?? 20)), opts.removeShadow !== false);
    // Manchas soltas (marca d'água, linhas, sujeira): fica só o que tiver pelo
    // menos 3% da área da maior peça.
    dropSmallSpecks(px, w, h, 0.03);
    // Produto claro em fundo claro (ex.: maço branco): a remoção "come" o
    // próprio produto e sobram só contornos. Detecta pelo preenchimento das
    // linhas (produto inteiro ≈ 0,9–1,0; combos lado a lado ≈ 0,7; maço comido
    // ≈ 0,6) e, nesse caso, mantém a foto original com fundo.
    if (rowFill(px, w, h) < 0.65) {
      px.set(original);
      bgKept = true;
    }
    ctx.putImageData(imageData, 0, 0);
  }

  // Recorta no limite do conteúdo visível
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] > 12) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return { dataUrl: canvas.toDataURL('image/png'), width: w, height: h, bgKept };

  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const out = document.createElement('canvas');
  out.width = cw;
  out.height = ch;
  out.getContext('2d')!.drawImage(canvas, minX, minY, cw, ch, 0, 0, cw, ch);
  return { dataUrl: out.toDataURL('image/png'), width: cw, height: ch, bgKept };
}

function removeBackground(px: Uint8ClampedArray, w: number, h: number, strength: number, removeShadow: boolean) {
  const n = w * h;
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);

  // Cor do fundo = mediana da borda (ignora pixels já transparentes)
  let transparent = 0;
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  for (const p of border) {
    const i = p * 4;
    if (px[i + 3] < 16) { transparent++; continue; }
    rs.push(px[i]); gs.push(px[i + 1]); bs.push(px[i + 2]);
  }
  const alreadyCut = transparent > border.length * 0.6;
  const median = (a: number[]) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)] ?? 255; };
  const bgR = median(rs), bgG = median(gs), bgB = median(bs);
  const distBg = (i: number) => Math.hypot(px[i] - bgR, px[i + 1] - bgG, px[i + 2] - bgB);
  const distPx = (i: number, j: number) => Math.hypot(px[i] - px[j], px[i + 1] - px[j + 1], px[i + 2] - px[j + 2]);

  // Ruído do fundo: 80º percentil da distância até a cor do fundo, só entre os
  // pixels da borda que parecem fundo (o produto encostando na borda não conta)
  const near: number[] = [];
  for (const p of border) {
    if (px[p * 4 + 3] < 16) continue;
    const d = distBg(p * 4);
    if (d < 60) near.push(d);
  }
  near.sort((a, b) => a - b);
  const noise = near.length ? near[Math.floor(near.length * 0.8)] : 0;
  const k = 0.5 + strength / 40;                                   // força 20 => 1x
  const maxDist = Math.min(100, Math.max(10, noise * 3.2 + 8) * k); // até a cor do fundo
  const maxStep = Math.min(40, (6 + noise * 0.8) * k + 4);          // degrau entre vizinhos

  const bg = new Uint8Array(n);
  const stack = new Int32Array(n);
  let top = 0;
  for (const p of border) {
    const i = p * 4;
    if (!bg[p] && (px[i + 3] < 16 || (!alreadyCut && distBg(i) <= maxDist))) { bg[p] = 1; stack[top++] = p; }
  }
  const flood = (ok: (p: number, i: number) => boolean) => {
    while (top > 0) {
      const p = stack[--top];
      const x = p % w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p >= w ? p - w : -1, p < n - w ? p + w : -1]) {
        if (q < 0 || bg[q]) continue;
        const i = q * 4;
        if (px[i + 3] < 16 || (!alreadyCut && ok(q, i) && distPx(i, p * 4) <= maxStep)) { bg[q] = 1; stack[top++] = q; }
      }
    }
  };
  flood((_, i) => distBg(i) <= maxDist);

  // Sombra / reflexo no "chão", só nos 15% de baixo do produto e com fundo claro
  if (removeShadow && !alreadyCut && Math.min(bgR, bgG, bgB) >= 200) {
    let minY = h, maxY = -1;
    for (let p = 0; p < n; p++) if (!bg[p]) { const y = (p / w) | 0; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    if (maxY > minY) {
      const zoneTop = minY + (maxY - minY) * 0.85;
      const minLight = 200 - strength * 2;
      const maxChroma = 20 + strength;
      top = 0;
      for (let p = 0; p < n; p++) if (bg[p] && p / w >= zoneTop - 1) stack[top++] = p;
      flood((q, i) => {
        if (q / w < zoneTop) return false;
        const mn = Math.min(px[i], px[i + 1], px[i + 2]);
        const mx = Math.max(px[i], px[i + 1], px[i + 2]);
        return mn >= minLight && mx - mn <= maxChroma;
      });
    }
  }

  // Fecha "mordidas" estreitas no contorno (fechamento morfológico, raio 2)
  const fg = new Uint8Array(n);
  for (let p = 0; p < n; p++) fg[p] = bg[p] ? 0 : 1;
  const closed = morph(morph(fg, w, h, true), w, h, false);

  // Aplica a transparência; contorno suavizado conforme a diferença para o fundo
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (!closed[p]) { px[i + 3] = 0; continue; }
    if (alreadyCut) continue;
    const x = p % w;
    const edge = (x > 0 && !closed[p - 1]) || (x < w - 1 && !closed[p + 1]) || (p >= w && !closed[p - w]) || (p < n - w && !closed[p + w]);
    if (edge) {
      const a = Math.max(0.35, Math.min(1, (distBg(i) - maxDist * 0.5) / (maxDist * 2)));
      px[i + 3] = Math.round(px[i + 3] * a);
    }
  }
}

/** Dilatação (dilate=true) ou erosão de uma máscara 0/1, janela 5x5. */
function morph(src: Uint8Array, w: number, h: number, dilate: boolean): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = dilate ? 0 : 1;
      outer: for (let dy = -2; dy <= 2; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const s = src[yy * w + xx];
          if (dilate && s) { v = 1; break outer; }
          if (!dilate && !s) { v = 0; break outer; }
        }
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

/** Quanto de cada linha, entre o primeiro e o último pixel visível, está preenchido. */
function rowFill(px: Uint8ClampedArray, w: number, h: number): number {
  let opaque = 0, span = 0;
  for (let y = 0; y < h; y++) {
    let l = -1, r = -1, n = 0;
    for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] > 12) { if (l < 0) l = x; r = x; n++; }
    }
    if (l >= 0) { opaque += n; span += r - l + 1; }
  }
  return span ? opaque / span : 1;
}

function dropSmallSpecks(px: Uint8ClampedArray, w: number, h: number, minRatio: number) {
  const label = new Int32Array(w * h).fill(-1);
  const sizes: number[] = [];
  const stack = new Int32Array(w * h);
  for (let start = 0; start < w * h; start++) {
    if (label[start] !== -1 || px[start * 4 + 3] <= 12) continue;
    const id = sizes.length;
    let top = 0, size = 0;
    label[start] = id;
    stack[top++] = start;
    while (top > 0) {
      const p = stack[--top];
      size++;
      const x = p % w;
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p >= w ? p - w : -1, p < w * (h - 1) ? p + w : -1];
      for (const q of nb) {
        if (q < 0 || label[q] !== -1 || px[q * 4 + 3] <= 12) continue;
        label[q] = id;
        stack[top++] = q;
      }
    }
    sizes.push(size);
  }
  if (sizes.length < 2) return;
  let largest = 0;
  for (const n of sizes) if (n > largest) largest = n;
  const min = largest * minRatio;
  for (let p = 0; p < w * h; p++) {
    const id = label[p];
    if (id >= 0 && sizes[id] < min) px[p * 4 + 3] = 0;
  }
}

/** Só as dimensões (quando a foto não pôde ser processada). */
export async function imageSize(src: string): Promise<{ width: number; height: number }> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return { width: img.naturalWidth, height: img.naturalHeight };
}

/**
 * URL da foto do produto servida pelo próprio sistema (mesma origem, WebP
 * 800px). A foto cadastrada costuma ser link de outro site, que o navegador
 * não deixa editar no canvas (sem remoção de fundo, sem exportar o PNG).
 * O "v" é o mesmo hash do servidor (sha1 da URL, 12 caracteres) — com ele a
 * resposta vem com cache longo.
 */
export async function sameOriginProductImage(productId: string, imageUrl: string): Promise<string> {
  let v = '';
  try {
    const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(imageUrl));
    v = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
  } catch { /* contexto sem crypto.subtle: segue sem versão */ }
  return `/api/public/product-image/${encodeURIComponent(productId)}?w=800${v ? `&v=${v}` : ''}`;
}

/** Separa volume (350ml, 1L…) e tipo de embalagem do nome do produto. */
export function splitProductName(name: string): { title: string; detail: string } {
  let rest = ` ${name.trim()} `;
  const parts: string[] = [];

  const pack = rest.match(/\s(long\s*neck|lat[aã]o|lata|garrafa|pet|caixa|fardo|pack)\b/i);
  if (pack) {
    parts.push(titleCase(pack[1]));
    rest = rest.replace(pack[0], ' ');
  }
  const vol = rest.match(/\s(\d+(?:[.,]\d+)?)\s*(ml|l|lt|litros?)\b/i);
  if (vol) {
    const unit = vol[2].toLowerCase().startsWith('m') ? 'ml' : 'L';
    parts.push(`${vol[1]}${unit}`);
    rest = rest.replace(vol[0], ' ');
  }
  return { title: titleCase(rest.replace(/\s+/g, ' ').trim()), detail: parts.join(' · ') };
}

const KEEP_UPPER = new Set(['ipa', 'apa']);
export function titleCase(s: string): string {
  return s
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => {
      if (i > 0 && ['de', 'da', 'do', 'e', 'com'].includes(w)) return w;
      if (KEEP_UPPER.has(w)) return w.toUpperCase();
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(' ');
}
