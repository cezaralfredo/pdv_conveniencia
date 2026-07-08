import { chromium } from 'playwright';

// Mede o que /catalogo baixa e quando renderiza, com rede 4G simulada
const products = [];
const cats = ['CERVEJA', 'ÁGUA', 'REFRIGERANTE', 'ENERGÉTICO', 'CIGARRO'];
for (let i = 1; i <= 159; i++) {
  const promo = i <= 8;
  products.push({
    id: `p${i}`, code: i, name: `Produto Exemplo ${i}`, category: cats[i % cats.length],
    unit: 'un', sellPrice: 10 + (i % 20), promoPrice: promo ? 5 + i : 0, promoActive: promo,
    superPromo: i <= 3, stock: 50, isActive: true, imageUrl: null, isKit: false,
    boxQuantity: 6, wholesalePrice: 0, atacarejoPrice: 0, boxPrice: 0,
  });
}
const payload = { products, settings: { name: 'Geladão Sul', catalogOnline: true, businessHours: '{}' } };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();

// 4G mediano: 9 Mbps down, latência 60ms
const cdp = await ctx.newCDPSession(page);
await cdp.send('Network.emulateNetworkConditions', {
  offline: false, latency: 60, downloadThroughput: 9 * 1024 * 1024 / 8, uploadThroughput: 1.5 * 1024 * 1024 / 8,
});
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 }); // CPU de celular médio

const reqs = [];
page.on('response', async r => {
  const url = r.url();
  if (url.includes('/assets/') || url.includes('/api/')) {
    let size = 0;
    try { size = (await r.body()).length; } catch {}
    reqs.push({ url: url.split('/').pop().split('?')[0], size });
  }
});
await page.route('**/api/public/catalog*', r => r.fulfill({ json: payload }));
await page.route('**/api/company/logo*', r => r.fulfill({ json: { logoUrl: null } }));

const t0 = Date.now();
await page.goto('http://localhost:3010/catalogo', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('text=Produto Exemplo 1', { timeout: 30000 });
const tRender = Date.now() - t0;

const perf = await page.evaluate(() => {
  const nav = performance.getEntriesByType('navigation')[0];
  const fcp = performance.getEntriesByName('first-contentful-paint')[0];
  return { domContentLoaded: Math.round(nav.domContentLoadedEventEnd), fcp: fcp ? Math.round(fcp.startTime) : null };
});

console.log(`PRODUTOS VISÍVEIS EM: ${tRender} ms | FCP: ${perf.fcp} ms | DCL: ${perf.domContentLoaded} ms`);
console.log('— recursos baixados (JS/CSS/API):');
reqs.sort((a, b) => b.size - a.size).forEach(r => console.log(`  ${String(Math.round(r.size / 1024)).padStart(5)} KB  ${r.url}`));
console.log(`  TOTAL: ${Math.round(reqs.reduce((s, r) => s + r.size, 0) / 1024)} KB`);
await browser.close();
