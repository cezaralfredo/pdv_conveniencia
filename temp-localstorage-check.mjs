import { chromium } from 'playwright';

const DEBUG_URL = 'http://127.0.0.1:7777/event';
const sessionId = 'localstorage-slow';
const runId = process.env.RUN_ID || 'pre-fix-audit';

const report = async (hypothesisId, msg, data = {}) => {
  try {
    await fetch(DEBUG_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        runId,
        hypothesisId,
        location: 'temp-localstorage-check.mjs',
        msg: `[DEBUG] ${msg}`,
        data,
        ts: Date.now(),
      }),
    });
  } catch {}
};

const inspectDomain = async (baseUrl) => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });

  await report('A', 'domain start', { baseUrl });
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 60000 });

  const userInput = page.locator('input[placeholder="Seu usuário"]');
  if (await userInput.count()) {
    await userInput.first().fill('rafael', { timeout: 60000 });
    await page.locator('input[type="password"]').first().fill('123456', { timeout: 60000 });
    await page.getByRole('button', { name: /entrar no sistema/i }).click({ timeout: 60000 });
    await page.waitForTimeout(3000);
  }

  const inventory = await page.evaluate(() => {
    const entries = [];
    const totalStartedAt = performance.now();
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key) continue;
      const readStartedAt = performance.now();
      const value = localStorage.getItem(key);
      const readMs = performance.now() - readStartedAt;
      let jsonParseMs = 0;
      let jsonValid = false;
      if (value && (value.startsWith('{') || value.startsWith('['))) {
        const parseStartedAt = performance.now();
        try {
          JSON.parse(value);
          jsonValid = true;
        } catch {
          jsonValid = false;
        }
        jsonParseMs = performance.now() - parseStartedAt;
      }
      entries.push({
        key,
        bytes: value?.length || 0,
        readMs: Number(readMs.toFixed(3)),
        jsonLike: !!value && (value.startsWith('{') || value.startsWith('[')),
        jsonValid,
        jsonParseMs: Number(jsonParseMs.toFixed(3)),
        sample: value ? value.slice(0, 120) : '',
      });
    }

    const benchKey = '__trae_localstorage_bench__';
    const payload = 'x'.repeat(100_000);
    const writeStartedAt = performance.now();
    localStorage.setItem(benchKey, payload);
    const writeMs = performance.now() - writeStartedAt;
    const readBenchStartedAt = performance.now();
    const benchRead = localStorage.getItem(benchKey);
    const readBenchMs = performance.now() - readBenchStartedAt;
    const removeStartedAt = performance.now();
    localStorage.removeItem(benchKey);
    const removeMs = performance.now() - removeStartedAt;

    return {
      totalKeys: localStorage.length,
      totalBytes: entries.reduce((sum, entry) => sum + entry.bytes, 0),
      totalInventoryMs: Number((performance.now() - totalStartedAt).toFixed(3)),
      benchmark: {
        writeMs: Number(writeMs.toFixed(3)),
        readMs: Number(readBenchMs.toFixed(3)),
        removeMs: Number(removeMs.toFixed(3)),
        readBytes: benchRead?.length || 0,
      },
      entries: entries.sort((a, b) => b.bytes - a.bytes),
    };
  });

  await report('A', 'localStorage inventory', {
    baseUrl,
    totalKeys: inventory.totalKeys,
    totalBytes: inventory.totalBytes,
    totalInventoryMs: inventory.totalInventoryMs,
    topKeys: inventory.entries.slice(0, 10),
    benchmark: inventory.benchmark,
  });

  await browser.close();
  await report('A', 'domain finish', { baseUrl });
};

await inspectDomain('https://geladaosul.rsetbrasil.com.br');
await inspectDomain('https://mrbebidas.rsetbrasil.com.br');
