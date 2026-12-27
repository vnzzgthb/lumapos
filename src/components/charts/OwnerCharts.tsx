'use client';

import { useReducedMotion } from "framer-motion";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  ReferenceLine,
} from "recharts";
import { formatCompactIDR, formatIDR } from "@/lib/utils";

interface SplineProps {
  data: { label: string; revenue: number; gross_profit: number }[];
  metric: "revenue" | "gross_profit";
}

export function PastelSplineChart({ data, metric }: SplineProps) {
  const reduced = useReducedMotion();
  return (
    <div className="h-[220px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
          <defs>
            <linearGradient id="pastelLavenderArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#C8A8E9" stopOpacity={0.48} />
              <stop offset="65%" stopColor="#E3AADD" stopOpacity={0.14} />
              <stop offset="100%" stopColor="#F4E7F8" stopOpacity={0.0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="#EFEAF6" />
          <XAxis
            dataKey="label"
            axisLine={false}
            tickLine={false}
            tick={{ fill: "#9B96B3", fontSize: 11 }}
          />
          <YAxis
            width={56}
            axisLine={false}
            tickLine={false}
            tickFormatter={(v) => formatCompactIDR(v)}
            tick={{ fill: "#9B96B3", fontSize: 11 }}
          />
          <Tooltip
            isAnimationActive={!reduced}
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              return (
                <div className="rounded-xl border border-pastel-lilac bg-white/95 px-3 py-2 shadow-bento backdrop-blur-md">
                  <p className="text-[11px] font-medium text-ink-secondary">{label}</p>
                  <p className="text-sm font-bold text-ink-primary tabular-nums">
                    {formatIDR(Number(payload[0].value))}
                  </p>
                </div>
              );
            }}
          />
          <Area
            isAnimationActive={!reduced}
            type="monotone"
            dataKey={metric}
            stroke="#7C5CBF"
            strokeWidth={2.5}
            fill="url(#pastelLavenderArea)"
            activeDot={{ r: 5, fill: "#7C5CBF", stroke: "#FFFFFF", strokeWidth: 2 }}
            animationDuration={450}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

interface DonutProps {
  data: { name: string; amount: number; pct: number; color: string }[];
  total: number;
}

export function PastelDonutChart({ data, total }: DonutProps) {
  const reduced = useReducedMotion();
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div className="relative h-[176px] w-[176px] shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              isAnimationActive={!reduced}
              data={data}
              dataKey="amount"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius={56}
              outerRadius={78}
              paddingAngle={2.5}
              stroke="none"
              animationDuration={450}
            >
              {data.map((entry) => (
                <Cell key={entry.name} fill={entry.color} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-xs font-bold text-ink-primary tabular-nums">
            {formatCompactIDR(total)}
          </span>
          <span className="text-[11px] text-ink-secondary">Total</span>
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-2.5 w-full">
        {data.map((item) => (
          <div key={item.name} className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: item.color }}
              />
              <span className="truncate font-medium text-ink-primary">{item.name}</span>
            </div>
            <div className="text-right tabular-nums shrink-0 ml-2">
              <span className="font-semibold text-ink-primary">{item.pct}%</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface CashFlowProps {
  data: { day: string; inflow: number; outflow: number }[];
}

export function PastelCashFlowBars({ data }: CashFlowProps) {
  const reduced = useReducedMotion();
  return (
    <div className="h-[184px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} stackOffset="sign" margin={{ top: 8, right: 4, left: -18, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="#EFEAF6" />
          <XAxis
            dataKey="day"
            axisLine={false}
            tickLine={false}
            tick={{ fill: "#9B96B3", fontSize: 10 }}
          />
          <YAxis
            width={56}
            axisLine={false}
            tickLine={false}
            tickFormatter={(v) => formatCompactIDR(v)}
            tick={{ fill: "#9B96B3", fontSize: 10 }}
          />
          <ReferenceLine y={0} stroke="#E4DCEF" />
          <Tooltip
            isAnimationActive={!reduced}
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              return (
                <div className="rounded-xl border border-pastel-lilac bg-white/95 px-3 py-2 text-xs shadow-bento">
                  <p className="mb-1 font-semibold text-ink-primary">{label}</p>
                  <p className="text-semantic-up tabular-nums">
                    Masuk: {formatIDR(Number(payload[0]?.value ?? 0))}
                  </p>
                  <p className="text-semantic-down tabular-nums">
                    Keluar: {formatIDR(Math.abs(Number(payload[1]?.value ?? 0)))}
                  </p>
                </div>
              );
            }}
          />
          <Bar animationDuration={380} isAnimationActive={!reduced} dataKey="inflow" fill="#9E7BE0" radius={[6, 6, 0, 0]} maxBarSize={14} />
          <Bar animationDuration={380} isAnimationActive={!reduced} dataKey="outflow" fill="#F6BCBA" radius={[0, 0, 6, 6]} maxBarSize={14} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
