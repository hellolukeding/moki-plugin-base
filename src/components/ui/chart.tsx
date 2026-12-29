import * as React from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cn } from "@/lib/utils";
import type { ChartKind, MetricPoint } from "@/types/plugin";

export interface MokiChartSeries {
  label: string;
  color: string;
}

export interface MokiChartTooltipProps {
  active?: boolean;
  label?: string;
  unit?: string;
  payload?: Array<{
    name?: string;
    value?: number | string;
    color?: string;
    dataKey?: string;
  }>;
  seriesLabels?: Record<string, string>;
}

const CHART_PALETTE = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];

/**
 * 适配 Moki 双套明暗主题的统一 Tooltip 浮层。
 */
export function MokiChartTooltip({
  active,
  label,
  unit = "",
  payload,
  seriesLabels,
}: MokiChartTooltipProps) {
  if (!active || !payload?.length) return null;

  return (
    <div className="min-w-[128px] rounded-lg border border-border bg-popover/95 px-2.5 py-2 text-xs shadow-md backdrop-blur-sm">
      {label ? (
        <div className="mb-1 font-medium text-foreground">{label}</div>
      ) : null}
      <div className="flex flex-col gap-1">
        {payload.map((entry, idx) => {
          const key = String(entry.dataKey ?? entry.name ?? idx);
          const displayLabel = seriesLabels?.[key] ?? entry.name ?? key;
          return (
            <div key={key} className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <span
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ backgroundColor: entry.color || CHART_PALETTE[idx % CHART_PALETTE.length] }}
                />
                {displayLabel}
              </span>
              <span className="font-mono font-semibold text-foreground">
                {entry.value}
                {unit ? ` ${unit}` : ""}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface MetricChartViewProps {
  type: ChartKind;
  points: MetricPoint[];
  height?: number;
  unit?: string;
  primaryLabel?: string;
  secondaryLabel?: string;
  className?: string;
}

/**
 * Moki 插件通用图表容器：
 * - 固定明确容器高度（默认 188px），避免在消息内卡片 ResizeObserver 自动撑高时出现高度反馈死循环。
 * - 自动绑定 --chart-1..5 CSS 变量，在 Moki 明暗切换时零刷新响应。
 */
export function MetricChartView({
  type,
  points,
  height = 188,
  unit = "",
  primaryLabel = "主指标",
  secondaryLabel = "对比基准",
  className,
}: MetricChartViewProps) {
  const gradientId = React.useId().replace(/:/g, "");
  const hasSecondary = points.some((p) => typeof p.secondary === "number");
  const seriesLabels: Record<string, string> = {
    value: primaryLabel,
    secondary: secondaryLabel,
  };

  if (!points.length) {
    return (
      <div
        className={cn(
          "flex items-center justify-center rounded-md border border-dashed border-border text-xs text-muted-foreground",
          className
        )}
        style={{ height }}
      >
        暂无图表数据
      </div>
    );
  }

  return (
    <div className={cn("w-full min-w-0 select-none", className)} style={{ height }}>
      <ResponsiveContainer width="100%" height={height} minWidth={0}>
        {type === "bar" ? (
          <BarChart data={points} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            />
            <Tooltip
              cursor={{ fill: "var(--accent)", opacity: 0.55 }}
              content={<MokiChartTooltip unit={unit} seriesLabels={seriesLabels} />}
            />
            <Bar dataKey="value" name={primaryLabel} fill="var(--chart-1)" radius={[5, 5, 0, 0]} maxBarSize={32} />
            {hasSecondary && (
              <Bar
                dataKey="secondary"
                name={secondaryLabel}
                fill="var(--chart-2)"
                radius={[5, 5, 0, 0]}
                maxBarSize={32}
              />
            )}
          </BarChart>
        ) : type === "line" ? (
          <LineChart data={points} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            />
            <Tooltip content={<MokiChartTooltip unit={unit} seriesLabels={seriesLabels} />} />
            <Line
              type="monotone"
              dataKey="value"
              name={primaryLabel}
              stroke="var(--chart-1)"
              strokeWidth={2.2}
              dot={{ r: 3, fill: "var(--chart-1)", strokeWidth: 0 }}
              activeDot={{ r: 4.5 }}
            />
            {hasSecondary && (
              <Line
                type="monotone"
                dataKey="secondary"
                name={secondaryLabel}
                stroke="var(--chart-2)"
                strokeWidth={1.8}
                strokeDasharray="4 3"
                dot={false}
              />
            )}
          </LineChart>
        ) : type === "donut" ? (
          <PieChart>
            <Tooltip content={<MokiChartTooltip unit={unit} />} />
            <Pie
              data={points}
              dataKey="value"
              nameKey="label"
              cx="50%"
              cy="50%"
              innerRadius="52%"
              outerRadius="82%"
              paddingAngle={3}
              stroke="var(--card)"
              strokeWidth={2}
            >
              {points.map((item, idx) => (
                <Cell key={item.label} fill={CHART_PALETTE[idx % CHART_PALETTE.length]} />
              ))}
            </Pie>
          </PieChart>
        ) : (
          <AreaChart data={points} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--chart-1)" stopOpacity={0.34} />
                <stop offset="95%" stopColor="var(--chart-1)" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            />
            <Tooltip content={<MokiChartTooltip unit={unit} seriesLabels={seriesLabels} />} />
            <Area
              type="monotone"
              dataKey="value"
              name={primaryLabel}
              stroke="var(--chart-1)"
              strokeWidth={2}
              fill={`url(#${gradientId})`}
            />
            {hasSecondary && (
              <Line
                type="monotone"
                dataKey="secondary"
                name={secondaryLabel}
                stroke="var(--chart-2)"
                strokeWidth={1.6}
                strokeDasharray="4 3"
                dot={false}
              />
            )}
          </AreaChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
