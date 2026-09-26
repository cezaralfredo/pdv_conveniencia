import dns from 'dns';
import net from 'net';
import { requireAuth } from '../middleware/auth.js';
import { saveUpload, readUpload, recompressStoredUploads } from '../services/uploadStore.js';

// Bloqueia SSRF: recusa URLs que resolvem para loopback, rede privada (RFC1918),
// link-local (inclui 169.254.169.254 — metadados de nuvem AWS/GCP/Azure) ou
// qualquer host não-HTTP(S). Resolve o hostname via DNS antes de checar o IP
// (uma checagem só de string no hostname não pega rebinding/redirecionamento de DNS).
const isPrivateIp = (ip) => {
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return lower === '::1' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd');
  }
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => Number.isNaN(n))) return true; // formato inesperado — bloqueia por segurança
  const [a, b] = parts;
  return (
    a === 127 ||                              // loopback
    a === 10 ||                               // 10.0.0.0/8
    (a === 172 && b >= 16 && b <= 31) ||       // 172.16.0.0/12
    (a === 192 && b === 168) ||                // 192.168.0.0/16
    (a === 169 && b === 254) ||                // link-local / metadados de nuvem
    a === 0
  );
};

export const assertSafeUrl = async (rawUrl) => {
  let parsed;
  try { parsed = new URL(rawUrl); } catch { throw new Error('URL inválida'); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Protocolo não permitido');
  const hostname = parsed.hostname;
  if (hostname === 'localhost') throw new Error('Host não permitido');
  const addresses = await dns.promises.lookup(hostname, { all: true }).catch(() => []);
  if (addresses.length === 0) throw new Error('Não foi possível resolver o host');
  if (addresses.some(a => isPrivateIp(a.address))) throw new Error('Host não permitido');
};

export function registerMediaRoutes(app, { prisma, uploadsDir, recompressOnBoot = false }) {
  if (recompressOnBoot) {
    // Fotos enviadas antes da compactação viram WebP (uma vez, em segundo plano)
    setTimeout(() => {
      recompressStoredUploads(prisma, uploadsDir)
        .catch(err => console.warn('⚠️ Recompactação das fotos enviadas (não crítico):', err.message));
    }, 15_000).unref();
  }

  // Foto enviada: do disco (cache) ou, em container novo após deploy, do
  // banco — sempre com o tipo real do arquivo (fotos antigas recompactadas
  // em WebP mantêm o nome .jpg).
  app.get('/uploads/:file', async (req, res) => {
    try {
      const found = await readUpload(prisma, uploadsDir, req.params.file);
      if (!found) return res.status(404).end();
      res.set('Cache-Control', 'public, max-age=86400');
      res.type(found.mimeType || 'application/octet-stream').send(found.data);
    } catch (err) {
      console.warn('[UPLOADS]', err.message);
      res.status(500).end();
    }
  });

  // Resolve qualquer URL de imagem → baixa no servidor → retorna URL local /uploads/
  // Suporta: (a) viewer pages (ibb.co, imgur) via og:image  (b) URLs diretas de imagem
  app.get('/api/resolve-image-url', requireAuth, async (req, res) => {
    const { url } = req.query;
    if (!url || typeof url !== 'string') return res.status(400).json({ error: 'URL não fornecida' });
    try {
      await assertSafeUrl(url);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }

    const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';

    const downloadAndSave = async (imageUrl, referer) => {
      const imgRes = await fetch(imageUrl, {
        headers: {
          'User-Agent': userAgent,
          'Referer': referer || new URL(imageUrl).origin + '/',
          'Accept': 'image/webp,image/apng,image/*,*/*;q=0.8',
        }
      });
      if (!imgRes.ok) throw new Error(`HTTP ${imgRes.status}`);
      return saveUpload(prisma, uploadsDir, Buffer.from(await imgRes.arrayBuffer()));
    };

    try {
      // Step 1: HEAD or GET the URL to check content-type
      const pageRes = await fetch(url, { headers: { 'User-Agent': userAgent } });
      const contentType = pageRes.headers.get('content-type') || '';

      if (contentType.startsWith('image/')) {
        // Direct image URL — save the bytes we already fetched
        return res.json({ url: await saveUpload(prisma, uploadsDir, Buffer.from(await pageRes.arrayBuffer())) });
      }

      // HTML viewer page — extract og:image then download
      const html = await pageRes.text();
      const match = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
                  ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
      if (!match) return res.status(404).json({ error: 'Imagem não encontrada na página' });
      await assertSafeUrl(match[1]); // og:image extraído da página — também precisa ser revalidado

      const localUrl = await downloadAndSave(match[1], new URL(url).origin + '/');
      return res.json({ url: localUrl });
    } catch (err) {
      console.error('resolve-image-url:', err);
      res.status(500).json({ error: 'Falha ao resolver URL' });
    }
  });

  // Proxy de busca de imagens via DuckDuckGo (sem API key)
  app.get('/api/image-search', requireAuth, async (req, res) => {
    const { q } = req.query;
    if (!q || typeof q !== 'string') return res.status(400).json({ results: [] });
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36';
    try {
      const pageRes = await fetch(`https://duckduckgo.com/?q=${encodeURIComponent(q)}&ia=images`, { headers: { 'User-Agent': ua } });
      const html = await pageRes.text();
      const vqdMatch = html.match(/vqd=['"]([^'"]+)['"]/);
      if (!vqdMatch) return res.json({ results: [] });
      const vqd = vqdMatch[1];
      const imgRes = await fetch(
        `https://duckduckgo.com/i.js?q=${encodeURIComponent(q)}&vqd=${encodeURIComponent(vqd)}&o=json&l=br-pt&p=1&s=0&u=bing`,
        { headers: { 'User-Agent': ua, 'Referer': 'https://duckduckgo.com/' } }
      );
      const data = await imgRes.json();
      const results = (data.results || []).slice(0, 16).map(r => ({
        thumbnail: r.thumbnail,
        image: r.image,
        title: r.title,
      }));
      res.json({ results });
    } catch (err) {
      console.error('image-search:', err);
      res.json({ results: [] });
    }
  });

  app.post('/api/upload-image', requireAuth, async (req, res) => {
    try {
      const { image } = req.body;
      if (!image || typeof image !== 'string') return res.status(400).json({ error: 'Imagem não fornecida' });
      const base64Data = image.replace(/^data:image\/\w+;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');
      res.json({ url: await saveUpload(prisma, uploadsDir, buffer) });
    } catch (err) {
      if (/imagem|unsupported image|Input buffer/i.test(err.message)) {
        return res.status(400).json({ error: 'Arquivo inválido: envie uma foto (JPG, PNG ou WebP) de até 15 MB.' });
      }
      console.error('Erro no upload de imagem:', err);
      res.status(500).json({ error: 'Falha no upload' });
    }
  });

}
