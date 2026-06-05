import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const baseUrl = 'https://geladaosul.rsetbrasil.com.br';
const startedAt = Date.now();
const events = [];

const log = (type, data = {}) => {
  events.push({ t: Date.now() - startedAt, type, ...data });
};

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });

page.on('console', msg => log('console', { level: msg.type(), text: msg.text() }));
page.on('pageerror', error => log('pageerror', { message: error.message }));
page.on('requestfailed', request => log('requestfailed', {
  url: request.url(),
  method: request.method(),
  failure: request.failure()?.errorText || 'unknown',
}));
page.on('response', response => {
  const url = response.url();
  if (url.includes('/api/sync/fast')) {
    log('fast-sync-response', { status: response.status(), url });
  }
});

try {
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('text=Entrar no Sistema', { timeout: 30000 });
  await page.locator('input[type="text"], input:not([type])').first().fill('rafael');
  await page.locator('input[type="password"]').first().fill('123456');
  await page.getByRole('button', { name: /entrar no sistema/i }).click();
  log('step', { name: 'login-clicked' });

  await page.waitForURL(url => !url.toString().includes('/login'), { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(6000);
  log('step', { name: 'post-login', url: page.url() });

  const pdvButton = page.getByRole('button', { name: /^PDV$/i }).first();
  await pdvButton.click({ timeout: 10000 }).catch(() => {});
  await page.waitForURL(url => url.toString().includes('/pdv'), { timeout: 30000 }).catch(() => {});
  log('step', { name: 'pdv-opened', url: page.url() });

  for (const ms of [1000, 3000, 5000, 8000, 12000, 18000]) {
    await page.waitForTimeout(ms === 1000 ? 1000 : ms - (events.filter(e => e.type === 'snapshot').slice(-1)[0]?.atMs || 0));
    const snapshot = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('button'))
        .map(node => (node.textContent || '').trim().replace(/\s+/g, ' '))
        .filter(text => text && /R\$/.test(text) && /(estoque|Esgotado)/i.test(text));
      return {
        cardsCount: cards.length,
        sampleCards: cards.slice(0, 4),
        hasEmpty: document.body.innerText.includes('Nenhum produto encontrado'),
        hasOpenCash: document.body.innerText.includes('Abrir Caixa'),
        hasSearch: !!document.getElementById('pos-search-input'),
        url: window.location.href,
      };
    });
    log('snapshot', { atMs: ms, ...snapshot });
  }

  await page.screenshot({ path: 'temp-pos-load-ui-check.png', fullPage: true });
  await fs.writeFile('temp-pos-load-ui-check.json', JSON.stringify(events, null, 2), 'utf8');
} finally {
  await browser.close();
}
