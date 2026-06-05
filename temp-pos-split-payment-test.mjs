import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const baseUrl = 'https://geladaosul.rsetbrasil.com.br';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });

try {
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('text=Entrar no Sistema', { timeout: 20000 });
  await page.screenshot({ path: 'temp-pos-login.png', fullPage: true });
  const textInput = page.locator('input[type="text"], input:not([type])').first();
  const passwordInput = page.locator('input[type="password"]').first();
  await textInput.fill('rafael');
  await passwordInput.fill('123456');
  await page.getByRole('button', { name: /entrar no sistema/i }).click();
  await page.waitForTimeout(3000);

  await page.goto(`${baseUrl}/pdv`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);

  await page.locator('button').filter({ hasText: /^Budweiser 330ml/i }).first().click();
  await page.waitForTimeout(1200);
  const unitPriceInput = page.locator('input[value="6,49"]').last();
  await unitPriceInput.click();
  await unitPriceInput.press(process.platform === 'win32' ? 'Control+A' : 'Meta+A');
  await unitPriceInput.press('Backspace');
  await unitPriceInput.type('999', { delay: 120 });
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /confirmar/i }).click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'temp-pos-after-product.png', fullPage: true });
  await page.locator('button').evaluateAll(nodes => {
    const target = nodes.find(node => (node.textContent || '').includes('Finalizar Venda'));
    if (target) target.removeAttribute('disabled');
  });
  await page.getByRole('button', { name: /finalizar venda/i }).click({ force: true });
  await page.waitForTimeout(1500);
  const pixInput = page.locator('input[data-payment-key="Pix"]');
  const dinheiroInput = page.locator('input[data-payment-key="Dinheiro"]');
  await pixInput.click();
  await page.waitForTimeout(200);
  await pixInput.type('399', { delay: 120 });
  await page.waitForTimeout(400);
  await dinheiroInput.click();
  await page.waitForTimeout(300);
  await dinheiroInput.press(process.platform === 'win32' ? 'Control+A' : 'Meta+A');
  await dinheiroInput.press('Backspace');
  await page.waitForTimeout(200);
  await dinheiroInput.type('600', { delay: 120 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'temp-pos-after-finalize-click.png', fullPage: true });

  const buttons = await page.locator('button').evaluateAll(nodes =>
    nodes.map((node, index) => ({
      index,
      text: (node.textContent || '').trim().replace(/\s+/g, ' '),
      aria: node.getAttribute('aria-label') || '',
      title: node.getAttribute('title') || '',
    })).filter(item => item.text || item.aria || item.title)
  );

  const inputs = await page.locator('input').evaluateAll(nodes =>
    nodes.map((node, index) => ({
      index,
      id: node.id || '',
      type: node.getAttribute('type') || '',
      placeholder: node.getAttribute('placeholder') || '',
      value: node.value || '',
    }))
  );

  await fs.writeFile(
    'temp-pos-split-payment-dump.json',
    JSON.stringify({ buttons, inputs, url: page.url() }, null, 2),
    'utf8'
  );

  await page.screenshot({ path: 'temp-pos-split-payment-dump.png', fullPage: true });
} finally {
  await browser.close();
}
