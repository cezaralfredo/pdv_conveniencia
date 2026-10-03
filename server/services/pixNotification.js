// Leitura das notificações de Pix do app do banco (Itaú), capturadas no
// celular da loja pelo app Geladão Sul (PixListenerService.java).
//
// O texto exato da notificação muda de banco pra banco e de versão pra
// versão — por isso o texto original sempre é guardado e esta função só
// tenta extrair: é Pix RECEBIDO? qual valor? quem pagou?
import crypto from 'crypto';

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// "1.234,56" → 1234.56
export const parseBRL = (s) => {
  const n = Number(String(s).replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};

const RECEIVED = /(receb|entrou|chegou|caiu)/i;
const SENT = /(envi(ou|ado|ada)|pagamento (efetuado|realizado)|voc[eê] pagou|transfer[eê]ncia (enviada|realizada)|agendad|devolu|estorn)/i;

export function parsePixNotification({ title, text }) {
  const t = norm(title);
  const body = norm(text);
  const all = `${t} ${body}`;

  const isPix = /\bpix\b/i.test(all);
  const isReceived = isPix && RECEIVED.test(all) && !SENT.test(all);

  const amountMatch = all.match(/R\$\s*([\d.]+,\d{2})/);
  const amount = amountMatch ? parseBRL(amountMatch[1]) : null;

  // Pagador: "... de FULANO" — pula o "de R$ 10,00"; para em "via", "no valor",
  // "em dd/mm", "às", pontuação ou fim do texto.
  let payerName = null;
  // Formato real do Itaú: "Você recebeu R$ 0,01 de NOME, CPF XXX..." ou
  // "... de 40.004.026 ANTONIO, CNPJ 40.004.026/0001.22." (MEI: começo do
  // CNPJ antes do nome)
  const itau = all.match(/R\$\s*[\d.]+,\d{2}\s+de\s+(.+?),\s*(?:CPF|CNPJ)\b/i);
  if (itau) {
    const name = norm(itau[1]).replace(/^[\d.\/-]+\s+/, '');
    if (name && !/^[\d.\/\s-]+$/.test(name)) {
      return { kind: isReceived && amount != null ? 'received' : 'other', amount, payerName: isReceived ? name : null };
    }
  }
  const re = /\bde\s+(?!R\$)([^.,;!\n]+?)(?=\s+(?:via\b|no valor\b|em\s+\d|[àa]s\s+\d|com\s|pelo\b|pela\b)|[.,;!\n]|$)/gi;
  let m;
  while ((m = re.exec(all)) !== null) {
    // MEI vem com o começo do CNPJ antes do nome: "40.004.026 ANTONIO" → "ANTONIO"
    const candidate = norm(m[1]).replace(/^[\d.\/-]+\s+/, '');
    if (!candidate || /^(um|uma)?\s*pix$/i.test(candidate) || /^[\d.\/\s-]+$/.test(candidate)) continue;
    payerName = candidate;
  }

  return {
    kind: isReceived && amount != null ? 'received' : 'other',
    amount,
    payerName: isReceived ? payerName : null,
  };
}

// Mesma notificação reenviada (retry do celular) não duplica
export const notificationDedupKey = (deviceId, n) =>
  crypto.createHash('sha256')
    .update(`${deviceId}|${n.packageName}|${n.postedAt}|${norm(n.title)}|${norm(n.text)}`)
    .digest('hex');

export const hashDeviceToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
