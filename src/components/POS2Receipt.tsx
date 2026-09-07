import React from 'react';
import type { CompanySettings, Sale } from '@/store/data';
import { formatCurrency, getDisplayPrice, getDisplayQuantity } from '@/lib/utils';

export function POS2Receipt({ sale, company, width }: { sale: Sale; company: CompanySettings | null; width: '58mm' | '80mm' }) {
  const divider = { borderTop: '2px solid #000', margin: '7px 0' };
  const columns = { display: 'grid', gridTemplateColumns: '10% 36% 16% 18% 20%', gap: 0 };
  const number = (value: number) => value.toFixed(2).replace('.', ',');
  return <div style={{ width, maxWidth: '100%', boxSizing: 'border-box', padding: 4, fontFamily: 'Arial, sans-serif', fontSize: 11, lineHeight: 1.3, fontWeight: 700, color: '#000', background: '#fff' }}>
    <div style={{ textAlign: 'center', fontSize: 10, textTransform: 'uppercase' }}><p>Documento Auxiliar de Venda (DAV)</p><p>Não é documento fiscal</p></div>
    <div style={divider} />
    <div style={{ textAlign: 'center', fontSize: 12 }}>
      <h1 style={{ fontSize: 16, fontWeight: 800, textTransform: 'uppercase' }}>{company?.name || 'Geladão Sul'}</h1>
      {company?.subtitle && <p style={{ textTransform: 'uppercase' }}>{company.subtitle}</p>}
      {company?.address && <p style={{ textTransform: 'uppercase' }}>{company.address}</p>}
      {company?.cnpj && <p>CNPJ: {company.cnpj}</p>}
      {company?.phone && <p>WhatsApp: {company.phone}</p>}
    </div>
    <div style={divider} />
    <p>No: {sale.id === 'PREVIEW' ? 'PRÉVIA — VENDA EM ABERTO' : sale.id.slice(-8).toUpperCase()}</p>
    <p>Data: {new Date(sale.date).toLocaleDateString('pt-BR')} {new Date(sale.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</p>
    <p>Cli: {(sale.customerName || 'Consumidor final').toUpperCase()}</p>
    {sale.deliveryAddress && <p>End: {sale.deliveryAddress}</p>}
    <div style={divider} />
    <div style={{ ...columns, background: '#e5e5e5', padding: '4px 0', fontSize: 10 }}><span>CÓD</span><span>DESCRIÇÃO</span><span style={{ textAlign: 'center' }}>QT</span><span style={{ textAlign: 'right' }}>UNID</span><span style={{ textAlign: 'right' }}>TOTAL</span></div>
    {sale.items.map((item, index) => <div key={index} style={{ ...columns, padding: '6px 0', background: index % 2 ? '#f0f0f0' : '#fff', alignItems: 'start', breakInside: 'avoid' }}>
      <span style={{ overflowWrap: 'anywhere' }}>{item.code || '---'}</span>
      <span style={{ textTransform: 'uppercase', overflowWrap: 'anywhere', padding: '0 3px' }}>{item.name}</span>
      <span style={{ textAlign: 'center' }}>{item.isWeighted ? `${item.quantity.toLocaleString('pt-BR')} kg` : getDisplayQuantity(item.quantity, item.boxQuantity, item.isBox)}</span>
      <span style={{ textAlign: 'right' }}>{number(getDisplayPrice(item.price, item.quantity, item.boxQuantity, item.isBox))}</span>
      <span style={{ textAlign: 'right' }}>{number(item.quantity * item.price)}</span>
    </div>)}
    <div style={divider} />
    {!!sale.discount && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>DESCONTO:</span><span>- {formatCurrency(sale.discount)}</span></div>}
    {!!sale.deliveryFee && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>TAXA ENTREGA:</span><span>{formatCurrency(sale.deliveryFee)}</span></div>}
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, fontWeight: 900, margin: '10px 0' }}><span>TOTAL GERAL:</span><span>{formatCurrency(sale.total)}</span></div>
    <p>Pagamento: {sale.paymentMethod}</p>
    {sale.amountReceived != null && <><p>Recebido: {formatCurrency(sale.amountReceived)}</p><p>Troco: {formatCurrency(Math.max(0, sale.amountReceived - sale.total))}</p></>}
    <div style={divider} />
    <p style={{ textAlign: 'center', padding: '12px 0', fontSize: 12, fontWeight: 900 }}>Obrigado pela preferência!</p>
  </div>;
}
