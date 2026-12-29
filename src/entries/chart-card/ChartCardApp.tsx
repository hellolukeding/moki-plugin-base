import { useEffect, useMemo, useState } from "react";
import {
  AreaChart as AreaIcon,
  BarChart3,
  LineChart as LineIcon,
  MessageSquarePlus,
  PanelRightOpen,
  PieChart as PieIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { MetricChartView } from "@/components/ui/chart";
import { DEFAULT_CHART_CARD_PAYLOAD } from "@/data/mockData";
import { useCardAutoSize, useMokiApp } from "@/hooks/useMokiApp";
import type { ChartCardPayload, ChartKind, MetricPoint } from "@/types/plugin";

const CHART_MODES: Array<{ key: ChartKind; label: string; icon: typeof AreaIcon }> = [
  { key: "area", label: "面积", icon: AreaIcon },
  { key: "bar", label: "柱状", icon: BarChart3 },
  { key: "line", label: "折线", icon: LineIcon },
  { key: "donut", label: "占比", icon: PieIcon },
];

const CHART_LEGEND_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];

function normalizePayload(
  toolResult: Record<string, unknown> | null,
  toolInput: Record<string, unknown> | null
): ChartCardPayload {
  const source =
    (toolResult && Array.isArray(toolResult.points) ? toolResult : null) ??
    (toolInput && Array.isArray(toolInput.points) ? toolInput : null) ??
    (toolResult || toolInput);

  if (!source) return DEFAULT_CHART_CARD_PAYLOAD;

  const rawPoints = Array.isArray(source.points) ? source.points : DEFAULT_CHART_CARD_PAYLOAD.points;
  const points: MetricPoint[] = rawPoints
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      label: String(item.label ?? ""),
      value: Number(item.value ?? 0),
      ...(typeof item.secondary === "number" ? { secondary: item.secondary } : {}),
    }))
    .filter((p) => p.label.length > 0 && Number.isFinite(p.value));

  const rawType = source.chart_type;
  const chart_type: ChartKind =
    rawType === "bar" || rawType === "line" || rawType === "donut" || rawType === "area"
      ? rawType
      : DEFAULT_CHART_CARD_PAYLOAD.chart_type;

  return {
    title: typeof source.title === "string" && source.title.trim() ? source.title : DEFAULT_CHART_CARD_PAYLOAD.title,
    subtitle: typeof source.subtitle === "string" ? source.subtitle : DEFAULT_CHART_CARD_PAYLOAD.subtitle,
    chart_type,
    unit: typeof source.unit === "string" ? source.unit : DEFAULT_CHART_CARD_PAYLOAD.unit,
    metric_key: typeof source.metric_key === "string" ? source.metric_key : DEFAULT_CHART_CARD_PAYLOAD.metric_key,
    summary: typeof source.summary === "string" ? source.summary : DEFAULT_CHART_CARD_PAYLOAD.summary,
    points: points.length ? points : DEFAULT_CHART_CARD_PAYLOAD.points,
  };
}

export function ChartCardApp() {
  const { bridge, ready, toolInput, toolResult, cardState } = useMokiApp("moki-plugin-base-chart-card");
  const containerRef = useCardAutoSize(bridge, ready);

  const payload = useMemo(
    () => normalizePayload(toolResult, toolInput),
    [toolResult, toolInput]
  );

  const savedChartType = useMemo<ChartKind | null>(() => {
    const val = cardState?.snapshot?.value as { chart_type?: unknown } | undefined;
    if (val?.chart_type === "area" || val?.chart_type === "bar" || val?.chart_type === "line" || val?.chart_type === "donut") {
      return val.chart_type;
    }
    return null;
  }, [cardState]);

  const [chartType, setChartType] = useState<ChartKind>(savedChartType ?? payload.chart_type);
  const [statusHint, setStatusHint] = useState<string>("");

  useEffect(() => {
    setChartType(savedChartType ?? payload.chart_type);
  }, [savedChartType, payload.chart_type]);

  const peakPoint = useMemo(() => {
    if (!payload.points.length) return null;
    return payload.points.reduce((best, cur) => (cur.value > best.value ? cur : best), payload.points[0]);
  }, [payload.points]);

  const totalValue = useMemo(
    () => payload.points.reduce((acc, p) => acc + p.value, 0),
    [payload.points]
  );

  const handleSwitchChart = async (nextType: ChartKind) => {
    setChartType(nextType);
    if (cardState?.schema) {
      try {
        await bridge.saveSnapshot(cardState.schema, cardState.revision, {
          chart_type: nextType,
        });
      } catch {
        // 快照保存冲突或未授权时保留本地切换态
      }
    }
  };

  const handleOpenWorkbench = async () => {
    try {
      await bridge.openApp("workbench-app", {
        tab: "overview",
        ...(payload.metric_key ? { metric_key: payload.metric_key } : {}),
      });
      setStatusHint("已请求展开右侧工作台");
    } catch {
      setStatusHint("当前宿主不支持直接展开工作台");
    }
  };

  const handleAskFollowUp = () => {
    const draft = `请结合「${payload.title}」的图表趋势（峰值 ${peakPoint?.label ?? "-"} ${peakPoint?.value ?? ""}${payload.unit ?? ""}，合计 ${totalValue}${payload.unit ?? ""}），进一步分析波动原因并给出优化建议。`;
    void bridge
      .sendOrDraft(draft)
      .then((res) => {
        if (res.mode === "debounced") return;
        if (res.mode === "sent") {
          setStatusHint(res.queued ? "已加入主会话待执行队列" : "已一键发送给主 Agent 分析");
        } else if (res.mode === "draft") {
          setStatusHint("已将追问草稿写入主会话输入框");
        } else {
          setStatusHint("当前宿主未开启消息发送或草稿扩展");
        }
      })
      .catch(() => {
        setStatusHint("发送追问失败，请重试");
      });
  };

  return (
    <div ref={containerRef} className="p-1">
      <Card className="overflow-hidden shadow-xs">
        <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <CardTitle className="truncate">{payload.title}</CardTitle>
              {peakPoint && (
                <Badge variant="default" className="shrink-0">
                  峰值 {peakPoint.label} · {peakPoint.value}
                  {payload.unit ?? ""}
                </Badge>
              )}
            </div>
            {payload.subtitle && (
              <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">{payload.subtitle}</p>
            )}
          </div>

          <div
            role="group"
            aria-label="切换图表类型"
            className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-border bg-secondary/60 p-0.5"
          >
            {CHART_MODES.map(({ key, label, icon: Icon }) => {
              const active = chartType === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-label={`切换为${label}图`}
                  aria-pressed={active}
                  title={`${label}图`}
                  onClick={() => void handleSwitchChart(key)}
                  className={`inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    active
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              );
            })}
          </div>
        </CardHeader>

        <CardContent className="space-y-2.5 pb-3">
          <MetricChartView
            type={chartType}
            points={payload.points}
            height={178}
            unit={payload.unit}
            primaryLabel={payload.title}
            secondaryLabel="历史基准"
          />

          {chartType === "donut" && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              {payload.points.map((pt, idx) => (
                <span key={pt.label} className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: CHART_LEGEND_COLORS[idx % CHART_LEGEND_COLORS.length] }}
                  />
                  <span>{pt.label}</span>
                  <span className="font-mono text-foreground">
                    {pt.value}
                    {payload.unit ?? ""}
                  </span>
                </span>
              ))}
            </div>
          )}

          {payload.summary && (
            <p className="rounded-md bg-secondary/60 px-2.5 py-1.5 text-xs leading-relaxed text-muted-foreground">
              {payload.summary}
            </p>
          )}
        </CardContent>

        <CardFooter className="bg-secondary/30 py-2">
          <span className="truncate text-[11px] text-muted-foreground">
            {statusHint || `合计 ${totalValue}${payload.unit ?? ""} · React + Recharts 卡片`}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => void handleAskFollowUp()}>
              <MessageSquarePlus />
              追问分析
            </Button>
            <Button size="sm" variant="outline" onClick={() => void handleOpenWorkbench()}>
              <PanelRightOpen />
              工作台详情
            </Button>
          </div>
        </CardFooter>
      </Card>
    </div>
  );
}
