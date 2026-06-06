import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const baseUrl = process.env.BASE_URL || 'https://mrbebidas.rsetbrasil.com.br';
const startedAt = Date.now();
const events = [];

const log = (type, data = {}) => events.push({ t: Date.now() - startedAt, type, ...data });

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });

page.on('response', async res => {
  const url = res.url();
  if (!url.includes('/api/sync/fast') && !url.includes('/api/sale') && !url.includes('/api/cashFlow') && !url.includes('/api/cashRegister')) return;
  log('response', { url, status: res.status() });
});

try {
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('text=Entrar no Sistema', { timeout: 30000 });
  await page.locator('input[type="text"], input:not([type])').first().fill('rafael');
  await page.locator('input[type="password"]').first().fill('123456');
  await page.getByRole('button', { name: /entrar no sistema/i }).click();
  await page.waitForURL(url => !url.toString().includes('/login'), { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(4000);

  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  log('step', { name: 'goto-dashboard', url: page.url() });

  for (const ms of [1000, 3000, 5000, 8000, 12000, 18000]) {
    await page.waitForTimeout(ms === 1000 ? 1000 : ms - (events.filter(e => e.type === 'snapshot').slice(-1)[0]?.atMs || 0));
    const snapshot = await page.evaluate(() => {
      const text = document.body.innerText;
      return {
        atText: text.slice(0, 1200),
        hasLoadingCards: text.includes('VENDAS (CAIXA)') && text.includes('PEDIDOS (CAIXA)'),
        hasSkeletonHint: text.includes('Caixa Fechado') || text.includes('Abrir Caixa'),
        hasProductsMetric: text.includes('PRODUTOS'),
        hasBestSellersPlaceholder: text.includes('Sem vendas'),
      };
    });
    log('snapshot', { atMs: ms, ...snapshot });
  }

  await page.screenshot({ path: 'temp-dashboard-load-check.png', fullPage: true });
  await fs.writeFile('temp-dashboard-load-check.json', JSON.stringify(events, null, 2), 'utf8');
} finally {
  await browser.close();
}
