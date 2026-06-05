import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const baseUrl = 'https://geladaosul.rsetbrasil.com.br';
const startedAt = Date.now();
const events = [];

const log = (type, data = {}) => {
  events.push({
    t: Date.now() - startedAt,
    type,
    ...data,
  });
};

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });

page.on('console', msg => {
  log('console', { level: msg.type(), text: msg.text() });
});

page.on('pageerror', error => {
  log('pageerror', { message: error.message, stack: error.stack || '' });
});

page.on('requestfailed', request => {
  log('requestfailed', {
    url: request.url(),
    method: request.method(),
    failure: request.failure()?.errorText || 'unknown',
  });
});

try {
  log('step', { name: 'goto-login:start' });
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('text=Entrar no Sistema', { timeout: 30000 });
  log('step', { name: 'goto-login:done' });

  await page.locator('input[type="text"], input:not([type])').first().fill('rafael');
  await page.locator('input[type="password"]').first().fill('123456');
  await page.getByRole('button', { name: /entrar no sistema/i }).click();
  await page.waitForTimeout(3000);
  log('step', { name: 'login:done', url: page.url() });

  log('step', { name: 'goto-pdv:start' });
  await page.goto(`${baseUrl}/pdv`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  log('step', { name: 'goto-pdv:done', url: page.url() });

  for (const ms of [1000, 3000, 5000, 8000, 12000, 18000]) {
    await page.waitForTimeout(ms === 1000 ? 1000 : ms - (events.filter(e => e.type === 'snapshot').slice(-1)[0]?.atMs || 0));
    const snapshot = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('button'))
        .map(node => (node.textContent || '').trim().replace(/\s+/g, ' '))
        .filter(text => text && /R\$/.test(text) && /(estoque|Esgotado)/i.test(text));
      const hasEmpty = document.body.innerText.includes('Nenhum produto encontrado');
      const hasCartEmpty = document.body.innerText.includes('Carrinho vazio');
      const hasOpenCash = document.body.innerText.includes('Abrir Caixa');
      const hasSearch = !!document.getElementById('pos-search-input');
      return {
        cardsCount: cards.length,
        sampleCards: cards.slice(0, 5),
        hasEmpty,
        hasCartEmpty,
        hasOpenCash,
        hasSearch,
      };
    });
    log('snapshot', { atMs: ms, ...snapshot });
  }

  await page.screenshot({ path: 'temp-pos-load-check.png', fullPage: true });
  await fs.writeFile('temp-pos-load-check.json', JSON.stringify(events, null, 2), 'utf8');
} finally {
  await browser.close();
}
