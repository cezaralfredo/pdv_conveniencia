import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getClientIp, isCloudflareIp } from './clientIp.js';

const req = (headers, remoteAddress = '172.18.0.5') => ({ headers, socket: { remoteAddress } });

test('atrás do Cloudflare: usa CF-Connecting-IP', () => {
  assert.equal(getClientIp(req({ 'x-forwarded-for': '162.158.10.20', 'cf-connecting-ip': '177.10.20.30' })), '177.10.20.30');
  // Traefik que preserva o XFF do Cloudflare: último item continua sendo o Cloudflare
  assert.equal(getClientIp(req({ 'x-forwarded-for': '177.10.20.30, 172.70.1.2', 'cf-connecting-ip': '177.10.20.30' })), '177.10.20.30');
});

test('Cloudflare IPv6 também vale', () => {
  assert.equal(getClientIp(req({ 'x-forwarded-for': '2606:4700:10::ac43:1', 'cf-connecting-ip': '2804:14c::1' })), '2804:14c::1');
});

test('acesso direto ao Traefik: CF-Connecting-IP forjado é ignorado', () => {
  assert.equal(getClientIp(req({ 'x-forwarded-for': '200.1.2.3', 'cf-connecting-ip': '8.8.8.8' })), '200.1.2.3');
});

test('sem proxy: IP do socket (IPv4 mapeado normalizado)', () => {
  assert.equal(getClientIp(req({}, '::ffff:192.168.0.10')), '192.168.0.10');
});

test('CF-Connecting-IP inválido cai no IP do salto', () => {
  assert.equal(getClientIp(req({ 'x-forwarded-for': '104.16.0.1', 'cf-connecting-ip': 'lixo' })), '104.16.0.1');
});

test('faixas', () => {
  assert.equal(isCloudflareIp('104.16.5.5'), true);
  assert.equal(isCloudflareIp('8.8.8.8'), false);
  assert.equal(isCloudflareIp('::ffff:172.64.1.1'), true);
});
