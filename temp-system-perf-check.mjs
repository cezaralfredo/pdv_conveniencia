import { chromium } from 'playwright';

const DEBUG_URL = 'http://127.0.0.1:7777/event';
const sessionId = 'system-slow-flow';
const runId = process.env.RUN_ID || 'pre-fix-perf';

const report = async (hypothesisId, msg, data = {}) => {
  try {
    await fetch(DEBUG_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        runId,
        hypothesisId,
        location: 'temp-system-perf-check.mjs',
        msg: `[DEBUG] ${msg}`,
        data,
        ts: Date.now(),
      }),
    });
  } catch {}
};

const fetchTimed = async (page, url, headers = {}) => {
  const t0 = Date.now();
  let status = 0;
  let ok = false;
  let contentType = '';
  let text = '';
  try {
    const res = await page.evaluate(async ({ url, headers }) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);
      try {
        const r = await fetch(url, { headers, signal: controller.signal });
        const ct = r.headers.get('content-type') || '';
        const tx = await r.text();
        return { status: r.status, ok: r.ok, contentType: ct, text: tx };
      } finally {
        clearTimeout(timeout);
      }
    }, { url, headers });
    status = res.status;
    ok = res.ok;
    contentType = res.contentType;
    text = res.text;
  } catch (e) {
    text = String(e);
  }
  const t1 = Date.now();
  return { url, status, ok, contentType, ms: t1 - t0, bytes: text.length, preview: text.slice(0, 120) };
};

const runForDomain = async (baseUrl) => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  await report('A', 'domain start', { baseUrl });

  const nav0 = Date.now();
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const userInput = page.locator('input[placeholder="Seu usuário"]');
  if (await userInput.count()) {
    await userInput.first().fill('rafael', { timeout: 60000 });
    await page.locator('input[type="password"]').first().fill('123456', { timeout: 60000 });
    await page.getByRole('button', { name: /entrar no sistema/i }).click({ timeout: 60000 });
  }
  await page.waitForTimeout(3000);
  const nav1 = Date.now();

  const sid = await page.evaluate(() => localStorage.getItem('geladao_session_id') || '');

  await report('A', 'login done', { baseUrl, ms: nav1 - nav0, sidLen: sid.length });

  const fast = await fetchTimed(page, '/api/sync/fast', { 'X-Session-Id': sid });
  await report('A', 'sync fast', { baseUrl, ...fast });

  const products = await fetchTimed(page, '/api/products', { 'X-Session-Id': sid });
  await report('A', 'products list', { baseUrl, ...products });

  const dash0 = Date.now();
  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(2500);
  const dash1 = Date.now();
  await report('B', 'dashboard domcontentloaded + settle', { baseUrl, ms: dash1 - dash0 });

  const prodPage0 = Date.now();
  await page.goto(`${baseUrl}/produtos`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(2500);
  const prodPage1 = Date.now();
  const prodDom = await page.evaluate(() => document.body.innerText.slice(0, 800));
  await report('B', 'products page domcontentloaded + settle', { baseUrl, ms: prodPage1 - prodPage0, preview: prodDom });

  await browser.close();
  await report('A', 'domain finish', { baseUrl });
};

await runForDomain('https://geladaosul.rsetbrasil.com.br');
await runForDomain('https://mrbebidas.rsetbrasil.com.br');
