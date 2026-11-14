import { purgeCatalog } from '../utils/cloudflare.js';
import { requireAuth, getPermissionInfo } from '../middleware/auth.js';
import { hashPassword, looksHashed } from '../utils/crypto.js';
import { withoutSettingsSecrets } from '../utils/formatting.js';

// Push de settings sem a logo (~2 MB base64) — o frontend preserva a logo em memória
// e a re-busca via /api/company/logo quando necessário. Nunca leva a senha gerencial.
const stripLogo = (cfg) => {
  if (!cfg) return cfg;
  const { logoUrl: _logo, ...lean } = withoutSettingsSecrets(cfg);
  return lean;
};

// Quem não tem 'configuracoes' só pode mexer no que a própria tela dele edita:
// abrir/fechar a loja (botão do topo, visível pra todos) e, com 'taxas_cartao',
// as taxas de cartão. Todo o resto — inclusive a senha gerencial — é ignorado.
const CARD_FEE_FIELDS = [
  'debitoFeeType', 'debitoFeeValue',
  'creditoFeeType', 'creditoFeeValue',
  'parceladoFeeType', 'parceladoFeeValue',
  'passCardFeeToCustomer', 'cardFeesConfig',
];

const allowedSettingsFields = (info) => {
  if (info.isAdmin || info.permissions.includes('configuracoes')) return null; // tudo
  const fields = ['catalogOnline'];
  if (info.permissions.includes('taxas_cartao')) fields.push(...CARD_FEE_FIELDS);
  return fields;
};

// Embalagens globais são salvas pela tela Produtos — libera quem tem
// 'configuracoes' ou 'produtos' (antes: qualquer usuário logado).
const requireConfigOrProducts = async (req, res, next) => {
  const info = await getPermissionInfo(req.sessionData?.userId);
  if (info.isAdmin || info.permissions.includes('configuracoes') || info.permissions.includes('produtos')) return next();
  return res.status(403).json({ error: 'Você não tem permissão para esta ação.' });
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
        res.json([withoutSettingsSecrets(settings)]);
      } else {
        res.json([]);
      }
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  app.post('/api/companySettings/sync', requireAuth, async (req, res) => {
    try {
      const rawBody = (Array.isArray(req.body) ? req.body[0] : req.body) || {};
      const allowed = allowedSettingsFields(await getPermissionInfo(req.sessionData.userId));
      const body = allowed
        ? Object.fromEntries(Object.entries(rawBody).filter(([k]) => allowed.includes(k)))
        : rawBody;

      // Lê valores existentes para não sobrescrever dados reais com vazios/nulos acidentais
      const existing = await prisma.companySettings.findUnique({ where: { id: 'company' } }) || {};

      // Senha gerencial: o navegador não recebe mais a senha salva, então campo
      // vazio = manter a atual. Valor novo é gravado com hash (antes ia em texto
      // puro). verifyPassword aceita hash e o texto legado, então nada quebra.
      const incomingManagerPassword = typeof body.managerPassword === 'string' ? body.managerPassword.trim() : '';
      const managerPassword = !incomingManagerPassword
        ? (existing.managerPassword ?? null)
        : looksHashed(incomingManagerPassword) ? incomingManagerPassword : hashPassword(incomingManagerPassword);

      // Função auxiliar: usa o valor do body se vier preenchido, senão mantém o que já está no banco
      const keep = (field, fallback = null) => body[field] != null && body[field] !== '' ? body[field] : (existing[field] ?? fallback);

      const settingsData = {
        name:                  body.name || existing.name || 'MR Bebidas',
        subtitle:              keep('subtitle'),
        cnpj:                  keep('cnpj'),
        phone:                 keep('phone'),
        address:               keep('address'),
        logoUrl:               keep('logoUrl'),
        managerPassword,
        retailSectionLabel:    keep('retailSectionLabel'),
        wholesaleSectionLabel: keep('wholesaleSectionLabel'),
        costPriceLabel:        keep('costPriceLabel'),
        retailPriceLabel:      keep('retailPriceLabel'),
        wholesalePriceLabel:   keep('wholesalePriceLabel'),
        atacarejoPriceLabel:   keep('atacarejoPriceLabel'),
        atacarejoEnabled:      body.atacarejoEnabled ?? existing.atacarejoEnabled ?? true,
        pdv2Enabled:           body.pdv2Enabled ?? existing.pdv2Enabled ?? true,
        repricePriceLabel:     keep('repricePriceLabel'),
        debitoFeeType:         body.debitoFeeType  || existing.debitoFeeType  || 'percent',
        debitoFeeValue:        body.debitoFeeValue  != null ? body.debitoFeeValue  : (existing.debitoFeeValue  ?? 0),
        creditoFeeType:        body.creditoFeeType  || existing.creditoFeeType  || 'percent',
        creditoFeeValue:       body.creditoFeeValue != null ? body.creditoFeeValue : (existing.creditoFeeValue ?? 0),
        parceladoFeeType:      body.parceladoFeeType || existing.parceladoFeeType || 'percent',
        parceladoFeeValue:     body.parceladoFeeValue != null ? body.parceladoFeeValue : (existing.parceladoFeeValue ?? 0),
        passCardFeeToCustomer: body.passCardFeeToCustomer !== undefined ? Boolean(body.passCardFeeToCustomer) : (existing.passCardFeeToCustomer ?? false),
        cardFeesConfig:        keep('cardFeesConfig'),
        businessDescription:   keep('businessDescription'),
        businessHours:         keep('businessHours'),
        acceptedPayments:      keep('acceptedPayments'),
        autoPrint:             body.autoPrint ?? existing.autoPrint ?? false,
        printMode:             body.printMode ?? existing.printMode ?? 'browser',
        showBluetoothPrint:    body.showBluetoothPrint ?? existing.showBluetoothPrint ?? false,
        showUsbPrint:          body.showUsbPrint ?? existing.showUsbPrint ?? false,
        deliveryEnabled:       body.deliveryEnabled ?? existing.deliveryEnabled ?? false,
        deliveryTiers:         keep('deliveryTiers'),
        // Vazio = sem limite de horário (por isso não usa keep(), que mantém o antigo)
        deliveryUntil:         body.deliveryUntil !== undefined ? (body.deliveryUntil || null) : (existing.deliveryUntil ?? null),
        storeLatitude:         body.storeLatitude  != null ? body.storeLatitude  : (existing.storeLatitude  ?? null),
        storeLongitude:        body.storeLongitude != null ? body.storeLongitude : (existing.storeLongitude ?? null),
        priceFieldsConfig:     keep('priceFieldsConfig'),
        packagesGlobalConfig:  keep('packagesGlobalConfig'),
        catalogOnline:         body.catalogOnline ?? existing.catalogOnline ?? true,
        freeDeliveryMinOrder:       body.freeDeliveryMinOrder != null ? Math.max(0, Number(body.freeDeliveryMinOrder) || 0) : (existing.freeDeliveryMinOrder ?? 30),
        ifoodFeePct:           body.ifoodFeePct         != null ? body.ifoodFeePct         : (existing.ifoodFeePct         ?? 12),
        ifoodDeliveryFeePct:   body.ifoodDeliveryFeePct != null ? body.ifoodDeliveryFeePct : (existing.ifoodDeliveryFeePct ?? 23),
        ifoodPaymentFeePct:    body.ifoodPaymentFeePct  != null ? body.ifoodPaymentFeePct  : (existing.ifoodPaymentFeePct  ?? 3.2),
      };

      await prisma.companySettings.upsert({
        where: { id: 'company' },
        update: settingsData,
        create: { id: 'company', ...settingsData }
      });

      purgeCatalog();
      const _updCfg = await prisma.companySettings.findUnique({ where: { id: 'company' } }).catch(() => null);
      if (_updCfg) emitPush('companySettings', 'update', stripLogo(_updCfg));
      io.emit('data:changed', { model: 'companySettings' });
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // Atualiza apenas packagesGlobalConfig — evita sobrescrever outros campos das configurações
  app.patch('/api/companySettings/packagesGlobalConfig', requireAuth, requireConfigOrProducts, async (req, res) => {
    try {
      const { packagesGlobalConfig } = req.body;
      await prisma.companySettings.upsert({
        where: { id: 'company' },
        update: { packagesGlobalConfig: packagesGlobalConfig || null },
        create: { id: 'company', name: 'MR Bebidas', packagesGlobalConfig: packagesGlobalConfig || null }
      });
      purgeCatalog();
      const _updCfg = await prisma.companySettings.findUnique({ where: { id: 'company' } }).catch(() => null);
      if (_updCfg) emitPush('companySettings', 'update', stripLogo(_updCfg));
      io.emit('data:changed', { model: 'companySettings' });
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  app.patch('/api/companySettings/priceFieldsConfig', requireAuth, requireConfigOrProducts, async (req, res) => {
    try {
      const { priceFieldsConfig } = req.body;
      await prisma.companySettings.upsert({
        where: { id: 'company' },
        update: { priceFieldsConfig: priceFieldsConfig || null },
        create: { id: 'company', name: 'MR Bebidas', priceFieldsConfig: priceFieldsConfig || null }
      });
      purgeCatalog();
      const _updCfg = await prisma.companySettings.findUnique({ where: { id: 'company' } }).catch(() => null);
      if (_updCfg) emitPush('companySettings', 'update', stripLogo(_updCfg));
      io.emit('data:changed', { model: 'companySettings' });
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

}
