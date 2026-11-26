// Utilitários de imagem para o gerador de artes (story 9:16).
// Tudo roda no navegador via Canvas — sem dependências externas.

export type ProcessedImage = {
  dataUrl: string;
  width: number;
  height: number;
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
 * Remove o fundo claro (branco, cinza claro ou "xadrez" de PNG falso) que
 * encosta nas bordas da imagem, por preenchimento a partir das bordas — o
 * miolo do produto (inclusive partes claras cercadas por contorno) é mantido.
 * Depois recorta a imagem no limite do conteúdo.
 *
 * @param minLight  canal mais escuro do pixel precisa ser >= isto para contar como fundo
 * @param maxChroma diferença máx. entre canais (fundo é neutro, sem cor)
 */
export async function processArtImage(
  src: string,
  opts: { removeBackground: boolean; minLight?: number; maxChroma?: number; maxDimension?: number },
): Promise<ProcessedImage> {
  const img = await loadImage(src);
  const maxDim = opts.maxDimension ?? 1600;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { dataUrl: src, width: img.naturalWidth, height: img.naturalHeight };
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);

  const imageData = ctx.getImageData(0, 0, w, h);
  const px = imageData.data;

  if (opts.removeBackground) {
    const minLight = opts.minLight ?? 240;
    const maxChroma = opts.maxChroma ?? 14;
    const isBg = (i: number) => {
      const r = px[i], g = px[i + 1], b = px[i + 2], a = px[i + 3];
      if (a < 16) return true;
      const mn = Math.min(r, g, b);
      const mx = Math.max(r, g, b);
      return mn >= minLight && mx - mn <= maxChroma;
    };

    const bg = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    let top = 0;
    const push = (p: number) => {
      if (bg[p]) return;
      if (!isBg(p * 4)) return;
      bg[p] = 1;
      stack[top++] = p;
    };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (top > 0) {
      const p = stack[--top];
      const x = p % w;
      if (x > 0) push(p - 1);
      if (x < w - 1) push(p + 1);
      if (p >= w) push(p - w);
      if (p < w * (h - 1)) push(p + w);
    }

    for (let p = 0; p < w * h; p++) {
      if (bg[p]) { px[p * 4 + 3] = 0; continue; }
      // Suaviza o contorno: pixel de conteúdo encostado no fundo fica semitransparente
      const x = p % w;
      const touches =
        (x > 0 && bg[p - 1]) || (x < w - 1 && bg[p + 1]) ||
        (p >= w && bg[p - w]) || (p < w * (h - 1) && bg[p + w]);
      if (touches) px[p * 4 + 3] = Math.min(px[p * 4 + 3], 150);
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
  if (maxX < 0) return { dataUrl: canvas.toDataURL('image/png'), width: w, height: h };

  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const out = document.createElement('canvas');
  out.width = cw;
  out.height = ch;
  out.getContext('2d')!.drawImage(canvas, minX, minY, cw, ch, 0, 0, cw, ch);
  return { dataUrl: out.toDataURL('image/png'), width: cw, height: ch };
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
