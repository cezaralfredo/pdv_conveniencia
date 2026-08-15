import { purgeCatalog } from '../utils/cloudflare.js';
import { requireAuth } from '../middleware/auth.js';

// Push de settings sem a logo (~2 MB base64) — o frontend preserva a logo em memória
// e a re-busca via /api/company/logo quando necessário.
const stripLogo = (cfg) => {
  if (!cfg) return cfg;
  const { logoUrl: _logo, ...lean } = cfg;
  return lean;
};

export function registerSettingsRoutes(app, { prisma, emitPush, io }) {

  // --- CONFIGURAÇÕES DA EMPRESA (rota dedicada para evitar conflitos de campos) ---
  app.get('/api/print/shortcut', (req, res) => {
    const frontendPort = 5173;
    const bat = [
      '@echo off',
      'set CHROME="C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"',
      'if not exist %CHROME% set CHROME="C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"',
      `start "" %CHROME% --kiosk-printing http://localhost:${frontendPort}`,
    ].join('\r\n');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="Geladao Sul - Impressao Direta.bat"');
    res.send(bat);
  });

  app.get('/api/print/shortcut-desktop', (req, res) => {
    const frontendPort = 5173;
    const vbs = [
      'Set oWS = WScript.CreateObject("WScript.Shell")',
      'Dim sChrome',
      'sChrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"',
      'If Not CreateObject("Scripting.FileSystemObject").FileExists(sChrome) Then',
      '  sChrome = "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"',
      'End If',
      'sLink = oWS.SpecialFolders("Desktop") & "\\Geladao Sul.lnk"',
      'Set oLink = oWS.CreateShortcut(sLink)',
      'oLink.TargetPath = sChrome',
      `oLink.Arguments = "--kiosk-printing http://localhost:${frontendPort}"`,
      'oLink.WorkingDirectory = Left(sChrome, InStrRev(sChrome, "\\") - 1)',
      'oLink.IconLocation = sChrome & ", 0"',
      'oLink.Description = "Geladao Sul - PDV com impressao direta"',
      'oLink.Save',
      'MsgBox "Atalho criado na area de trabalho!", 64, "Geladao Sul"',
    ].join('\r\n');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="Criar Atalho Geladao Sul.vbs"');
    res.send(vbs);
  });

  app.get('/api/companySettings', requireAuth, async (req, res) => {
    try {
      const settings = await prisma.companySettings.findUnique({ where: { id: 'company' } });
      if (settings) {
        res.json([settings]);
      } else {
        res.json([]);
      }
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  app.post('/api/companySettings/sync', requireAuth, async (req, res) => {
    try {
      const body = Array.isArray(req.body) ? req.body[0] : req.body;

      // Lê valores existentes para não sobrescrever dados reais com vazios/nulos acidentais
      const existing = await prisma.companySettings.findUnique({ where: { id: 'company' } }) || {};

      // Função auxiliar: usa o valor do body se vier preenchido, senão mantém o que já está no banco
      const keep = (field, fallback = null) => body[field] != null && body[field] !== '' ? body[field] : (existing[field] ?? fallback);

      const settingsData = {
        name:                  body.name || existing.name || 'MR Bebidas',
        subtitle:              keep('subtitle'),
        cnpj:                  keep('cnpj'),
        phone:                 keep('phone'),
        address:               keep('address'),
        logoUrl:               keep('logoUrl'),
        managerPassword:       keep('managerPassword'),
        retailSectionLabel:    keep('retailSectionLabel'),
        wholesaleSectionLabel: keep('wholesaleSectionLabel'),
        costPriceLabel:        keep('costPriceLabel'),
        retailPriceLabel:      keep('retailPriceLabel'),
        wholesalePriceLabel:   keep('wholesalePriceLabel'),
        atacarejoPriceLabel:   keep('atacarejoPriceLabel'),
        atacarejoEnabled:      body.atacarejoEnabled ?? existing.atacarejoEnabled ?? true,
        repricePriceLabel:     keep('repricePriceLabel'),
        debitoFeeType:         body.debitoFeeType  || existing.debitoFeeType  || 'percent',
        debitoFeeValue:        body.debitoFeeValue  != null ? body.debitoFeeValue  : (existing.debitoFeeValue  ?? 0),
        creditoFeeType:        body.creditoFeeType  || existing.creditoFeeType  || 'percent',
        creditoFeeValue:       body.creditoFeeValue != null ? body.creditoFeeValue : (existing.creditoFeeValue ?? 0),
        parceladoFeeType:      body.parceladoFeeType || existing.parceladoFeeType || 'percent',
        parceladoFeeValue:     body.parceladoFeeValue != null ? body.parceladoFeeValue : (existing.parceladoFeeValue ?? 0),
        businessDescription:   keep('businessDescription'),
        businessHours:         keep('businessHours'),
        acceptedPayments:      keep('acceptedPayments'),
        autoPrint:             body.autoPrint ?? existing.autoPrint ?? false,
        printMode:             body.printMode ?? existing.printMode ?? 'browser',
        showBluetoothPrint:    body.showBluetoothPrint ?? existing.showBluetoothPrint ?? false,
        showUsbPrint:          body.showUsbPrint ?? existing.showUsbPrint ?? false,
        deliveryEnabled:       body.deliveryEnabled ?? existing.deliveryEnabled ?? false,
        deliveryTiers:         keep('deliveryTiers'),
        storeLatitude:         body.storeLatitude  != null ? body.storeLatitude  : (existing.storeLatitude  ?? null),
        storeLongitude:        body.storeLongitude != null ? body.storeLongitude : (existing.storeLongitude ?? null),
        priceFieldsConfig:     keep('priceFieldsConfig'),
        packagesGlobalConfig:  keep('packagesGlobalConfig'),
        catalogOnline:         body.catalogOnline ?? existing.catalogOnline ?? true,
        ifoodFeePct:           body.ifoodFeePct         != null ? body.ifoodFeePct         : (existing.ifoodFeePct         ?? 12),
        ifoodDeliveryFeePct:   body.ifoodDeliveryFeePct != null ? body.ifoodDeliveryFeePct : (existing.ifoodDeliveryFeePct ?? 23),
        ifoodPaymentFeePct:    body.ifoodPaymentFeePct  != null ? body.ifoodPaymentFeePct  : (existing.ifoodPaymentFeePct  ?? 3.2),
      };

      await prisma.companySettings.upsert({
        where: { id: 'company' },
        update: settingsData,
        create: { id: 'company', ...settingsData }
      });

      const _updCfg = await prisma.companySettings.findUnique({ where: { id: 'company' } }).catch(() => null);
      if (_updCfg) emitPush('companySettings', 'update', stripLogo(_updCfg));
      else io.emit('data:changed', { model: 'companySettings' });
      purgeCatalog();
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // Atualiza apenas packagesGlobalConfig — evita sobrescrever outros campos das configurações
  app.patch('/api/companySettings/packagesGlobalConfig', requireAuth, async (req, res) => {
    try {
      const { packagesGlobalConfig } = req.body;
      await prisma.companySettings.upsert({
        where: { id: 'company' },
        update: { packagesGlobalConfig: packagesGlobalConfig || null },
        create: { id: 'company', name: 'MR Bebidas', packagesGlobalConfig: packagesGlobalConfig || null }
      });
      const _updCfg = await prisma.companySettings.findUnique({ where: { id: 'company' } }).catch(() => null);
      if (_updCfg) emitPush('companySettings', 'update', stripLogo(_updCfg));
      else io.emit('data:changed', { model: 'companySettings' });
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  app.patch('/api/companySettings/priceFieldsConfig', requireAuth, async (req, res) => {
    try {
      const { priceFieldsConfig } = req.body;
      await prisma.companySettings.upsert({
        where: { id: 'company' },
        update: { priceFieldsConfig: priceFieldsConfig || null },
        create: { id: 'company', name: 'MR Bebidas', priceFieldsConfig: priceFieldsConfig || null }
      });
      const _updCfg = await prisma.companySettings.findUnique({ where: { id: 'company' } }).catch(() => null);
      if (_updCfg) emitPush('companySettings', 'update', stripLogo(_updCfg));
      else io.emit('data:changed', { model: 'companySettings' });
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

}
