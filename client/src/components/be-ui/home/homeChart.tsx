/**
 * Gráficos de Inicio según la referencia (app.js `draw`, `area`, `path`): curva suavizada con área degradada, ejes con
 * líneas punteadas y puntos en cada tramo. Solo dibuja series REALES; sin serie no se pinta nada (lo decide quien llama).
 */
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";

type Pt = [number, number];

/** Curva suavizada de la referencia (`path`). */
export function smoothPath(points: Pt[]): string {
  return points
    .map(([x, y], i) => {
      if (!i) return `M${x},${y}`;
      const [, b] = points[i - 1];
      const a = points[i - 1][0];
      const m = (x + a) / 2;
      return `C${m},${b} ${m},${y} ${x},${y}`;
    })
    .join(" ");
}

/** Suma una serie diaria en `n` tramos consecutivos (la referencia pinta 7 puntos en 7 días y 15 en 30 y 90). */
export function bucketSeries(values: number[], n: number): { sums: number[]; ends: number[] } {
  const len = values.length;
  const count = Math.max(1, Math.min(n, len));
  const sums: number[] = [];
  const ends: number[] = [];
  for (let b = 0; b < count; b++) {
    const from = Math.round((b * len) / count);
    const to = Math.round(((b + 1) * len) / count);
    sums.push(values.slice(from, to).reduce((s, v) => s + v, 0));
    ends.push(Math.max(from, to - 1));
  }
  return { sums, ends };
}

/** Cuatro intervalos con una unidad «redonda» (1, 2, 2,5, 5 × 10^k). */
export function niceScale(maxValue: number): { max: number; step: number } {
  if (!(maxValue > 0)) return { max: 4, step: 1 };
  const raw = maxValue / 4;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const unit = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((u) => u >= raw) ?? 10 * pow;
  return { max: unit * 4, step: unit };
}

/** Pequeña curva de tarjeta (110 × 40, `preserveAspectRatio=none`). Devuelve null si no hay serie dibujable. */
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const id = useId().replace(/:/g, "");
  if (values.length < 2 || !values.some((v) => v > 0)) return null;
  const { sums } = bucketSeries(values, 12);
  const max = Math.max(...sums);
  const min = Math.min(...sums);
  const span = max - min || 1;
  // Misma caja vertical que la referencia (39 - v·1,53 con v ≤ 23): 4–38
  const pts: Pt[] = sums.map((v, i) => [(i * 110) / (sums.length - 1), 38 - ((v - min) / span) * 33]);
  const d = smoothPath(pts);
  return (
    <svg className={className} viewBox="0 0 110 40" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`g${id}`} x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".2" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${d} L110 40 H0 Z`} fill={`url(#g${id})`} />
      <path d={d} stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" fill="none" />
    </svg>
  );
}

export interface ChartSeries {
  date: string;
  amount: number;
}

/** Gráfico «Evolución»: serie real del periodo; sin curva del periodo anterior (ese dato solo existe como total). */
export function EvolutionChart({ series, days, label, money = true }: { series: ChartSeries[]; days: number; label: string; money?: boolean }) {
  const { format: f } = useI18n();
  const id = useId().replace(/:/g, "");
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setWidth(Math.max(240, Math.round(el.clientWidth)));
    read();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(read) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  const n = days === 7 ? 7 : 15;
  const { sums, ends } = bucketSeries(series.map((s) => s.amount), n);
  const count = sums.length;
  const scale = niceScale(Math.max(...sums));
  const off = money ? 54 : 36;
  const w = width - off - 10;
  const h = 156;
  const step = count > 1 ? w / (count - 1) : w;
  const pts: Pt[] = sums.map((v, i) => [step * i, h - (h * v) / scale.max]);
  const fmt = (v: number) => (money ? f.currency(v, "EUR", { minimumFractionDigits: 0, maximumFractionDigits: 0 }) : f.number(v));
  const dateOf = (i: number) => {
    const [y, m, d] = (series[ends[i]]?.date ?? "").split("-").map(Number);
    return y ? f.date(new Date(y, m - 1, d), { day: "numeric", month: "short" }) : "";
  };
  const every = width < 470 ? (count === 7 ? 2 : 5) : count === 7 ? 1 : 3;
  const line = smoothPath(pts);
  const total = sums.reduce((s, v) => s + v, 0);
  const peak = Math.max(...sums);
  return (
    <div ref={box} className="be-home-chart" onPointerMove={(e) => {
      const r = e.currentTarget.getBoundingClientRect();
      setHover(Math.max(0, Math.min(count - 1, Math.round((e.clientX - r.left - off) / step))));
    }} onPointerLeave={() => setHover(null)}>
      <svg className="be-home-plot" viewBox={`0 0 ${width} 200`} preserveAspectRatio="none" role="img" aria-label={`${label}: ${fmt(total)}; ${fmt(peak)}`}>
        <defs>
          <linearGradient id={`m${id}`} x2="0" y2="1">
            <stop stopColor="var(--be-home-hot)" stopOpacity=".2" />
            <stop offset="1" stopColor="var(--be-home-hot)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g transform={`translate(${off},12)`}>
          {[0, 1, 2, 3, 4].map((i) => (
            <g key={i}>
              <path d={`M0 ${(i * h) / 4}h${w}`} stroke="var(--be-border)" strokeDasharray="4 4" fill="none" />
              <text x={-10} textAnchor="end" y={(i * h) / 4 + 4}>{fmt((scale.max * (4 - i)) / 4)}</text>
            </g>
          ))}
          <path d={`${line} L${w} ${h} H0 Z`} fill={`url(#m${id})`} />
          <path d={line} stroke="var(--be-home-hot)" strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" fill="none" />
          {pts.map(([x, y], i) => (
            <g key={i}>
              <circle cx={x} cy={y} r={i === count - 1 ? 4.7 : 3.3} fill="var(--be-surface-1)" stroke="var(--be-home-hot)" strokeWidth="2" />
              {((i % every === 0 && i < count - 2) || i === count - 1) && (
                <text x={x} y={180} textAnchor={i === count - 1 ? "end" : "middle"}>{dateOf(i)}</text>
              )}
            </g>
          ))}
        </g>
      </svg>
      {hover != null && (
        <div className="be-home-hint" aria-hidden="true" style={{ left: Math.min(width - 80, Math.max(80, off + hover * step)), top: pts[hover][1] }}>
          {dateOf(hover)} · {fmt(sums[hover])}
        </div>
      )}
    </div>
  );
}
