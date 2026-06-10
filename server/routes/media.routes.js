import fs from 'fs';
import path from 'path';
import { requireAuth } from '../middleware/auth.js';

export function registerMediaRoutes(app, { uploadsDir }) {

  // Resolve qualquer URL de imagem → baixa no servidor → retorna URL local /uploads/
  // Suporta: (a) viewer pages (ibb.co, imgur) via og:image  (b) URLs diretas de imagem
  app.get('/api/resolve-image-url', async (req, res) => {
    const { url } = req.query;
    if (!url || typeof url !== 'string') return res.status(400).json({ error: 'URL não fornecida' });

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
      const buf = Buffer.from(await imgRes.arrayBuffer());
      const filename = `${Date.now()}-${Math.random().toString(36).substring(2, 8)}.jpg`;
      fs.writeFileSync(path.join(uploadsDir, filename), buf);
      return `/uploads/${filename}`;
    };

    try {
      // Step 1: HEAD or GET the URL to check content-type
      const pageRes = await fetch(url, { headers: { 'User-Agent': userAgent } });
      const contentType = pageRes.headers.get('content-type') || '';

      if (contentType.startsWith('image/')) {
        // Direct image URL — save the bytes we already fetched
        const buf = Buffer.from(await pageRes.arrayBuffer());
        const filename = `${Date.now()}-${Math.random().toString(36).substring(2, 8)}.jpg`;
        fs.writeFileSync(path.join(uploadsDir, filename), buf);
        return res.json({ url: `/uploads/${filename}` });
      }

      // HTML viewer page — extract og:image then download
      const html = await pageRes.text();
      const match = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
                  ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
      if (!match) return res.status(404).json({ error: 'Imagem não encontrada na página' });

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

  app.post('/api/upload-image', async (req, res) => {
    try {
      const { image } = req.body;
      if (!image || typeof image !== 'string') return res.status(400).json({ error: 'Imagem não fornecida' });
      const base64Data = image.replace(/^data:image\/\w+;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');
      const filename = `${Date.now()}-${Math.random().toString(36).substring(2, 8)}.jpg`;
      await fs.promises.writeFile(path.join(uploadsDir, filename), buffer);
      res.json({ url: `/uploads/${filename}` });
    } catch (err) {
      console.error('Erro no upload de imagem:', err);
      res.status(500).json({ error: 'Falha no upload' });
    }
  });

}
