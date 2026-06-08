import { chromium } from 'playwright';

const DEBUG_URL = 'http://127.0.0.1:7777/event';
const sessionId = 'cashier-refresh-slow';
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
        location: 'temp-cashier-refresh-perf.mjs',
        msg: `[DEBUG] ${msg}`,
        data,
        ts: Date.now(),
      }),
    });
  } catch {}
};

const fetchTimed = async (page, url, headers = {}, timeoutMs = 30000) => {
  const t0 = Date.now();
  try {
    const res = await page.evaluate(async ({ url, headers, timeoutMs }) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const r = await fetch(url, { headers, signal: controller.signal });
        const tx = await r.text();
        return { status: r.status, ok: r.ok, bytes: tx.length };
      } finally {
        clearTimeout(timeout);
      }
    }, { url, headers, timeoutMs });
    return { url, ...res, ms: Date.now() - t0 };
  } catch (e) {
    return { url, status: 0, ok: false, bytes: 0, ms: Date.now() - t0, error: String(e) };
  }
};

const runDomain = async (baseUrl) => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  await report('A', 'domain start', { baseUrl });

  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const login = await page.evaluate(async () => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'rafael', password: '123456' }),
    });
    const data = await res.json().catch(() => null);
    return {
      ok: res.ok,
      status: res.status,
      sessionId: data?.sessionId || null,
    };
  });
  await report('A', 'login done', { baseUrl, ...login });
  const headers = login.sessionId ? { 'X-Session-Id': login.sessionId } : {};

  const endpoints = [
    '/api/cashRegister',
    '/api/cashFlow',
    '/api/internalConsumption',
    '/api/sale',
    '/api/presale',
  ];

  for (const endpoint of endpoints) {
    const runs = [];
    for (let i = 0; i < 10; i += 1) {
      const result = await fetchTimed(page, endpoint, headers, 60000);
      runs.push(result);
      await report('B', 'endpoint run', { baseUrl, endpoint, i: i + 1, ...result });
      await page.waitForTimeout(150);
    }
    const okRuns = runs.filter(r => r.ok);
    const avgMs = okRuns.length ? Math.round(okRuns.reduce((acc, r) => acc + r.ms, 0) / okRuns.length) : null;
    const p95Ms = okRuns.length ? okRuns.map(r => r.ms).sort((a, b) => a - b)[Math.floor(okRuns.length * 0.95) - 1] : null;
    const maxMs = okRuns.length ? Math.max(...okRuns.map(r => r.ms)) : null;
    await report('C', 'endpoint summary', { baseUrl, endpoint, avgMs, p95Ms, maxMs, okCount: okRuns.length, total: runs.length });
  }

  const ui0 = Date.now();
  await page.goto(`${baseUrl}/caixa`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2500);
  await report('D', 'cashier page domcontentloaded + settle', { baseUrl, ms: Date.now() - ui0 });

  await browser.close();
  await report('A', 'domain finish', { baseUrl });
};

await runDomain('https://geladaosul.rsetbrasil.com.br');
await runDomain('https://mrbebidas.rsetbrasil.com.br');
