import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const baseUrl = process.env.BASE_URL || 'https://mrbebidas.rsetbrasil.com.br';
const events = [];
const startedAt = Date.now();

const log = (type, data = {}) => events.push({ t: Date.now() - startedAt, type, ...data });

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });

try {
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('text=Entrar no Sistema', { timeout: 30000 });
  await page.locator('input[type="text"], input:not([type])').first().fill('rafael');
  await page.locator('input[type="password"]').first().fill('123456');
  await page.getByRole('button', { name: /entrar no sistema/i }).click();
  await page.waitForURL(url => !url.toString().includes('/login'), { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(4000);

  await page.goto(`${baseUrl}/caixa`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(5000);

  const historyTrigger = page.getByText(/Histórico/i).first();
  await historyTrigger.click({ timeout: 10000 });
  await page.waitForTimeout(1500);

  const modalState = await page.evaluate(() => {
    const savedUserRaw = localStorage.getItem('geladao_user');
    let savedUser = null;
    try {
      savedUser = savedUserRaw ? JSON.parse(savedUserRaw) : null;
    } catch {}
    const text = document.body.innerText;
    const hasNoHistory = text.includes('Nenhum caixa finalizado');
    const hasLoading = text.includes('Carregando histórico');
    const summaryButtons = Array.from(document.querySelectorAll('button'))
      .map(node => (node.textContent || '').trim())
      .filter(text => text === 'Resumo');
    return {
      hasNoHistory,
      hasLoading,
      summaryButtons: summaryButtons.length,
      savedUser,
      textSample: text.slice(0, 1500),
    };
  });
  log('modalState', modalState);

  await page.screenshot({ path: 'temp-cash-history-modal-check.png', fullPage: true });
  await fs.writeFile('temp-cash-history-modal-check.json', JSON.stringify(events, null, 2), 'utf8');
} finally {
  await browser.close();
}
