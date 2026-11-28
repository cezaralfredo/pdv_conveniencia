import net from 'net';

// IP real do cliente.
//
// Caminho em produção: cliente → Cloudflare → Traefik → Node. O último item do
// X-Forwarded-For é quem se conectou ao Traefik (ele mesmo anota, o cliente
// não consegue forjar). Com o domínio no proxy do Cloudflare, esse "quem" é um
// servidor do Cloudflare — compartilhado por muitos clientes ao mesmo tempo.
// Antes o código usava esse IP direto: o limite de pedidos do catálogo (5 a
// cada 10 min) virava um limite para todos os clientes que caíam no mesmo
// servidor do Cloudflare, e a auditoria gravava o IP do proxy.
//
// Agora: se o salto anterior é do Cloudflare, vale o CF-Connecting-IP (que o
// Cloudflare preenche com o IP do cliente). Se não é (acesso direto ao
// Traefik, rede local, dev), o header é ignorado — senão bastaria mandar
// "CF-Connecting-IP" forjado para escapar do limite.
//
// Faixas oficiais: https://www.cloudflare.com/ips-v4 e /ips-v6 (conferidas em
// nov/2026 — atualizar se o Cloudflare publicar faixas novas).
const CLOUDFLARE_V4 = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22',
  '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20',
  '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
];
const CLOUDFLARE_V6 = [
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32',
  '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];

const cloudflare = new net.BlockList();
for (const cidr of CLOUDFLARE_V4) {
  const [addr, bits] = cidr.split('/');
  cloudflare.addSubnet(addr, Number(bits), 'ipv4');
}
for (const cidr of CLOUDFLARE_V6) {
  const [addr, bits] = cidr.split('/');
  cloudflare.addSubnet(addr, Number(bits), 'ipv6');
}

// "::ffff:1.2.3.4" (IPv4 dentro de IPv6) → "1.2.3.4"
const normalize = (ip) => {
  const s = String(ip || '').trim();
  return s.startsWith('::ffff:') && net.isIPv4(s.slice(7)) ? s.slice(7) : s;
};

export const isCloudflareIp = (ip) => {
  const s = normalize(ip);
  const family = net.isIP(s);
  if (family === 4) return cloudflare.check(s, 'ipv4');
  if (family === 6) return cloudflare.check(s, 'ipv6');
  return false;
};

export const getClientIp = (req) => {
  const xff = String(req.headers?.['x-forwarded-for'] || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  const peer = normalize(xff.pop() || req.socket?.remoteAddress || '');

  if (isCloudflareIp(peer)) {
    const cf = normalize(req.headers?.['cf-connecting-ip']);
    if (net.isIP(cf)) return cf;
  }
  return peer || 'unknown';
};

// Middleware: faz `req.ip` devolver o IP real em todas as rotas (auditoria,
// sessões, limites). Sombreia o getter do Express só neste request.
export const clientIpMiddleware = (req, res, next) => {
  Object.defineProperty(req, 'ip', { value: getClientIp(req), configurable: true, enumerable: true });
  next();
};
