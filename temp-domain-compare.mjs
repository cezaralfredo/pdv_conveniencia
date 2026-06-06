import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const domains = [
  'https://geladaosul.rsetbrasil.com.br',
  'https://mrbebidas.rsetbrasil.com.br',
];

const results = [];

for (const baseUrl of domains) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const record = { baseUrl, syncFast: [], api: [], pageState: null, errors: [] };

  page.on('response', async (res) => {
    const url = res.url();
    if (!url.includes('/api/sync/fast') && !url.includes('/api/product') && !url.includes('/api/cashRegister') && !url.includes('/api/sale') && !url.includes('/api/cashFlow')) {
      return;
    }
    try {
      const ct = res.headers()['content-type'] || '';
      const item = { url, status: res.status() };
      if (ct.includes('application/json')) {
        const data = await res.json();
        if (url.includes('/api/sync/fast')) {
          item.counts = {
            products: Array.isArray(data.products) ? data.products.length : -1,
            categories: Array.isArray(data.category) ? data.category.length : -1,
            units: Array.isArray(data.unit) ? data.unit.length : -1,
            customers: Array.isArray(data.customer) ? data.customer.length : -1,
            registers: Array.isArray(data.cashRegister) ? data.cashRegister.length : -1,
            users: Array.isArray(data.user) ? data.user.length : -1,
            roles: Array.isArray(data.role) ? data.role.length : -1,
            settings: Array.isArray(data.companySettings) ? data.companySettings.length : (data.companySettings ? 1 : 0),
          };
          record.syncFast.push(item);
        } else if (Array.isArray(data)) {
          item.count = data.length;
          record.api.push(item);
        } else {
          record.api.push(item);
        }
      }
    } catch (error) {
      record.errors.push({ type: 'response-parse', url, message: String(error) });
    }
  });

  try {
    await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('text=Entrar no Sistema', { timeout: 30000 });
    await page.locator('input[type="text"], input:not([type])').first().fill('rafael');
    await page.locator('input[type="password"]').first().fill('123456');
    await page.getByRole('button', { name: /entrar no sistema/i }).click();
    await page.waitForURL(url => !url.toString().includes('/login'), { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(5000);

    await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(5000);

    record.pageState = await page.evaluate(() => ({
      url: window.location.href,
      bodyText: document.body.innerText.slice(0, 2000),
      savedUser: (() => {
        try {
          const raw = localStorage.getItem('geladao_user');
          return raw ? JSON.parse(raw) : null;
        } catch {
          return null;
        }
      })(),
    }));
  } catch (error) {
    record.errors.push({ type: 'run', message: String(error) });
  } finally {
    await browser.close();
  }

  results.push(record);
}

await fs.writeFile('temp-domain-compare.json', JSON.stringify(results, null, 2), 'utf8');
