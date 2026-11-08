// Gráficos do Início no tema Apple: área suave (vendas por hora/dia), anel
// das formas de pagamento e minigráficos dos cartões. SVG puro, cores pelas
// variáveis do tema (src/styles/apple-theme.css) — funciona no claro e escuro.
import React, { useEffect, useRef, useState } from 'react';
import { formatCurrency } from '@/lib/utils';

const useWidth = <T extends HTMLElement>() => {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
};

// Catmull-Rom → Bézier: curva suave passando pelos pontos, sem passar do chão
const smoothPath = (pts: [number, number][], floor: number) => {
  if (pts.length === 0) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1y = Math.min(floor, p1[1] + (p2[1] - p0[1]) / 6);
    const c2y = Math.min(floor, p2[1] - (p3[1] - p1[1]) / 6);
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6},${c1y} ${p2[0] - (p3[0] - p1[0]) / 6},${c2y} ${p2[0]},${p2[1]}`;
  }
  return d;
};

type Point = { name: string; total: number };

export function AreaChart({ data, height, tick, peakName }: {
  data: Point[]; height: number; tick: (name: string) => string; peakName?: string | null;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const top = 44, bottom = height - 26, left = 6;
  const right = Math.max(left + 10, width - 6);
  const max = Math.max(1, ...data.map(d => d.total)) * 1.06;
  const step = data.length > 1 ? (right - left) / (data.length - 1) : 0;
  const pts: [number, number][] = data.map((d, i) => [
    data.length > 1 ? left + i * step : (left + right) / 2,
    bottom - (d.total / max) * (bottom - top),
  ]);
  const line = smoothPath(pts, bottom);
  const labelEvery = data.length > 16 ? Math.ceil(data.length / 10) : data.length > 12 ? 2 : 1;
  const peakIdx = peakName ? data.findIndex(d => d.name === peakName) : -1;
  const focus = hover ?? (peakIdx >= 0 ? peakIdx : null);

  return (
    <div
      ref={ref}
      className="gs-area"
      style={{ height }}
      onMouseLeave={() => setHover(null)}
      onMouseMove={(e) => {
        if (!step) return;
        const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
        setHover(Math.max(0, Math.min(data.length - 1, Math.round((x - left) / step))));
      }}
    >
      {width > 0 && (
        <svg width={width} height={height} aria-hidden>
          <defs>
            <linearGradient id="gsAreaFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--gs-accent)" stopOpacity="0.3" />
              <stop offset="1" stopColor="var(--gs-accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0.25, 0.5, 0.75].map(f => (
            <line key={f} x1={left} x2={right} y1={bottom - f * (bottom - top)} y2={bottom - f * (bottom - top)} stroke="var(--gs-hair)" strokeDasharray="3 5" />
          ))}
          <line x1={left} x2={right} y1={bottom} y2={bottom} stroke="var(--gs-hair-strong)" />
          {pts.length > 1 && <path d={`${line} L${right},${bottom} L${left},${bottom} Z`} fill="url(#gsAreaFill)" />}
          {pts.length > 1 && <path d={line} fill="none" stroke="var(--gs-accent)" strokeWidth={2.5} strokeLinejoin="round" />}
          {focus !== null && pts[focus] && (
            <line x1={pts[focus][0]} x2={pts[focus][0]} y1={pts[focus][1]} y2={bottom} stroke="var(--gs-accent)" strokeOpacity={0.4} strokeDasharray="2 4" />
          )}
          {data.map((d, i) => (i % labelEvery === 0 || i === data.length - 1) && (
            <text key={d.name} x={pts[i][0]} y={height - 6} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} fontSize={11} fontWeight={500} fill="var(--gs-ink-3)">
              {tick(d.name)}
            </text>
          ))}
        </svg>
      )}
      {width > 0 && focus !== null && pts[focus] && (
        <div className="gs-area-tip" style={{ left: Math.min(Math.max(pts[focus][0], 60), width - 60), top: pts[focus][1] }}>
          <span className="gs-num">{tick(data[focus].name)} · {formatCurrency(data[focus].total)}</span>
          <i />
        </div>
      )}
    </div>
  );
}

export function Donut({ parts, size = 132, center, caption }: {
  parts: { value: number; color: string }[]; size?: number; center: string; caption: string;
}) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const r = 46, c = 2 * Math.PI * r;
  let off = 0;
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} className="gs-donut" aria-hidden>
      <circle cx="60" cy="60" r={r} fill="none" stroke="var(--gs-fill)" strokeWidth="13" />
      {total > 0 && parts.map((p, i) => {
        const len = (p.value / total) * c;
        const gap = parts.length > 1 ? 9 : 0;
        const el = (
          <circle key={i} cx="60" cy="60" r={r} fill="none" stroke={p.color} strokeWidth="13" strokeLinecap="round"
            strokeDasharray={`${Math.max(0.1, len - gap)} ${c}`} strokeDashoffset={-off - gap / 2} transform="rotate(-90 60 60)" />
        );
        off += len;
        return el;
      })}
      <text x="60" y="55" textAnchor="middle" fontSize="10" fontWeight={500} fill="var(--gs-ink-3)">{caption}</text>
      <text x="60" y="72" textAnchor="middle" fontSize={center.length > 9 ? 13 : 15} fontWeight={600} fill="var(--gs-ink)" letterSpacing="-0.4">{center}</text>
    </svg>
  );
}

export function Spark({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2 || values.every(v => v === values[0])) return <div className="gs-spark" />;
  const max = Math.max(...values), min = Math.min(...values);
  const pts = values.map((v, i) => `${(i * 200) / (values.length - 1)},${27 - ((v - min) / (max - min || 1)) * 23}`);
  const id = `sp${color.replace(/[^a-z0-9]/gi, '')}`;
  return (
    <svg className="gs-spark" viewBox="0 0 200 30" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.22" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`M${pts.join(' L')} L200,30 L0,30 Z`} fill={`url(#${id})`} />
      <path d={`M${pts.join(' L')}`} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export const SectionCard = ({ children, className = '', ...rest }: React.HTMLAttributes<HTMLElement>) => (
  <section className={`gs-card ${className}`} {...rest}>{children}</section>
);
