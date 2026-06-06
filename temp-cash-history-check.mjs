import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const baseUrl = process.env.BASE_URL || 'https://mrbebidas.rsetbrasil.com.br';
const events = [];
const startedAt = Date.now();

const log = (type, data = {}) => {
  events.push({ t: Date.now() - startedAt, type, ...data });
};

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });

page.on('response', async (res) => {
  const url = res.url();
  if (!url.includes('/api/cashRegister') && !url.includes('/api/cashFlow') && !url.includes('/api/sync/fast')) return;
  const entry = { url, status: res.status() };
  try {
    const ct = res.headers()['content-type'] || '';
    if (ct.includes('application/json')) {
      const data = await res.json();
      if (Array.isArray(data)) {
        entry.count = data.length;
        entry.closed = data.filter(item => item?.status === 'closed').length;
        entry.open = data.filter(item => item?.status === 'open').length;
      }
    }
  } catch {}
  log('response', entry);
});

try {
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('text=Entrar no Sistema', { timeout: 30000 });
  await page.locator('input[type="text"], input:not([type])').first().fill('rafael');
  await page.locator('input[type="password"]').first().fill('123456');
  await page.getByRole('button', { name: /entrar no sistema/i }).click();
  await page.waitForURL(url => !url.toString().includes('/login'), { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(4000);

  await page.goto(`${baseUrl}/caixa`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(6000);

  const pageState = await page.evaluate(() => ({
    hasNoHistory: document.body.innerText.includes('Nenhum caixa finalizado'),
    hasHistoryButton: document.body.innerText.includes('Histórico'),
    hasOpenCash: document.body.innerText.includes('Abrir Caixa'),
    url: window.location.href,
    savedUser: (() => {
      try {
        const raw = localStorage.getItem('geladao_user');
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    })(),
  }));
  log('pageState', pageState);

  await page.screenshot({ path: 'temp-cash-history-check.png', fullPage: true });
  await fs.writeFile('temp-cash-history-check.json', JSON.stringify(events, null, 2), 'utf8');
} finally {
  await browser.close();
}
