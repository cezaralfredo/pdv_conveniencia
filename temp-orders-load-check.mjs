import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const baseUrl = process.env.BASE_URL || 'https://geladaosul.rsetbrasil.com.br';
const startedAt = Date.now();
const events = [];

const log = (type, data = {}) => {
  events.push({ t: Date.now() - startedAt, type, ...data });
};

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });

page.on('console', msg => log('console', { level: msg.type(), text: msg.text() }));
page.on('pageerror', error => log('pageerror', { message: error.message }));
page.on('requestfailed', req => log('requestfailed', {
  url: req.url(),
  method: req.method(),
  failure: req.failure()?.errorText || 'unknown',
}));
page.on('response', async res => {
  const url = res.url();
  if (url.includes('/api/presale') || url.includes('/api/sync/fast')) {
    log('response', { url, status: res.status() });
  }
});

try {
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('text=Entrar no Sistema', { timeout: 30000 });
  await page.locator('input[type="text"], input:not([type])').first().fill('rafael');
  await page.locator('input[type="password"]').first().fill('123456');
  await page.getByRole('button', { name: /entrar no sistema/i }).click();
  await page.waitForURL(url => !url.toString().includes('/login'), { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(4000);

  await page.goto(`${baseUrl}/pedidos`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  log('step', { name: 'goto-pedidos', url: page.url() });

  for (const ms of [1000, 3000, 5000, 8000, 12000, 18000]) {
    await page.waitForTimeout(ms === 1000 ? 1000 : ms - (events.filter(e => e.type === 'snapshot').slice(-1)[0]?.atMs || 0));
    const snapshot = await page.evaluate(() => ({
      url: window.location.href,
      hasLoading: document.body.innerText.includes('Carregando pedidos'),
      hasEmpty: document.body.innerText.includes('Nenhum pedido pendente'),
      cards: Array.from(document.querySelectorAll('[class*="rounded-xl"]'))
        .map(node => (node.textContent || '').trim().replace(/\s+/g, ' '))
        .filter(text => text.includes('#'))
        .slice(0, 5),
    }));
    log('snapshot', { atMs: ms, ...snapshot });
  }

  await page.screenshot({ path: 'temp-orders-load-check.png', fullPage: true });
  await fs.writeFile('temp-orders-load-check.json', JSON.stringify(events, null, 2), 'utf8');
} finally {
  await browser.close();
}
