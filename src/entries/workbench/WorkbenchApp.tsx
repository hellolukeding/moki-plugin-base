import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Cloud,
  Container,
  ListFilter,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Wifi,
  WifiOff,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MetricChartView } from "@/components/ui/chart";
import { Input, SensitiveInput } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DEFAULT_BOOTSTRAP_DATA } from "@/data/mockData";
import { useMokiApp, useMokiModelContext, useMokiWorkbenchActions } from "@/hooks/useMokiApp";
import type { MokiDeclaredAction } from "@/lib/moki-bridge";
import type {
  ChartKind,
  PluginServiceSettings,
  RecordItem,
  ServiceDeployMode,
  WorkbenchBootstrapData,
} from "@/types/plugin";

type TabKey = "overview" | "records" | "settings";
type CategoryFilter = "all" | RecordItem["category"];

const CATEGORY_CHIPS: Array<{ key: CategoryFilter; label: string }> = [
  { key: "all", label: "全部" },
  { key: "report", label: "图表报告" },
  { key: "sync", label: "任务同步" },
  { key: "alert", label: "异常预警" },
];

const WORKBENCH_ACTIONS: MokiDeclaredAction[] = [
  {
    name: "switch_tab",
    description: "切换右侧工作台的当前标签页（overview / records / settings）",
    input_schema: {
      type: "object",
      required: ["tab"],
      properties: {
        tab: { type: "string", enum: ["overview", "records", "settings"] },
      },
    },
  },
  {
    name: "set_chart_type",
    description: "切换概览趋势图的展示形态（area / bar / line）",
    input_schema: {
      type: "object",
      required: ["chart_type"],
      properties: {
        chart_type: { type: "string", enum: ["area", "bar", "line"] },
      },
    },
  },
  {
    name: "filter_records",
    description: "按关键词或分类筛选记录列表并自动切到记录标签页",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string" },
        category: { type: "string", enum: ["all", "report", "sync", "alert"] },
      },
    },
  },
  {
    name: "select_record",
    description: "选中并高亮查看某一条业务记录详情",
    input_schema: {
      type: "object",
      required: ["record_id"],
      properties: {
        record_id: { type: "string" },
      },
    },
  },
  {
    name: "prefill_service_settings",
    description: "预填非敏感服务连接配置（部署模式、服务地址、Docker 参数）；严禁传入 API Key 等密钥",
    input_schema: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["docker_local", "external"] },
        base_url: { type: "string" },
        docker_image: { type: "string" },
        docker_port: { type: "integer" },
        docker_data_dir: { type: "string" },
      },
    },
  },
  {
    name: "save_service_settings",
    description: "将当前非敏感服务设置持久化写入插件配置目录（有外部持久化副作用）",
    destructive: true,
    input_schema: {
      type: "object",
      properties: {},
    },
  },
];

function statusBadgeMeta(status: RecordItem["status"]): {
  label: string;
  variant: "success" | "default" | "warning";
} {
  if (status === "done") return { label: "已完成", variant: "success" };
  if (status === "running") return { label: "运行中", variant: "default" };
  return { label: "需关注", variant: "warning" };
}

export function WorkbenchApp() {
  const { bridge, ready, standalone, theme, toolInput, error: bridgeError } = useMokiApp(
    "moki-plugin-base-workbench"
  );

  const [data, setData] = useState<WorkbenchBootstrapData>(DEFAULT_BOOTSTRAP_DATA);
  const [loading, setLoading] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ kind: "info" | "success" | "error"; text: string } | null>(null);

  const [activeTab, setActiveTab] = useState<TabKey>("overview");
  const [chartType, setChartType] = useState<Exclude<ChartKind, "donut">>("area");
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [selectedRecordId, setSelectedRecordId] = useState<string>(DEFAULT_BOOTSTRAP_DATA.records[0]?.id ?? "");

  // 服务设置表单草稿（API Key 仅保存在受控状态并置于 data-sensitive="true" 容器内，永不上报 modelContext）
  const [settingsDraft, setSettingsDraft] = useState<PluginServiceSettings>(DEFAULT_BOOTSTRAP_DATA.settings);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [testingConn, setTestingConn] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // 单次 bootstrap 工具调用初始化首屏数据，避免开屏弹出多次工具授权
  const loadBootstrap = useCallback(async () => {
    if (!ready) return;
    if (standalone) {
      setBanner({ kind: "info", text: "当前处于本地预览模式，展示内置示范数据。" });
      return;
    }
    setLoading(true);
    try {
      const result = await bridge.callTool<WorkbenchBootstrapData>("bootstrap_workbench", {});
      if (result && Array.isArray(result.kpis)) {
        setData(result);
        setSettingsDraft(result.settings);
        if (result.records?.length && !result.records.some((r) => r.id === selectedRecordId)) {
          setSelectedRecordId(result.records[0].id);
        }
        setBanner(null);
      }
    } catch (err) {
      setBanner({
        kind: "error",
        text: `首屏数据初始化失败：${err instanceof Error ? err.message : "请检查插件服务状态"}`,
      });
    } finally {
      setLoading(false);
    }
  }, [bridge, ready, standalone, selectedRecordId]);

  useEffect(() => {
    if (ready) {
      void loadBootstrap();
    }
  }, [ready, loadBootstrap]);

  // 响应从消息卡片或 Agent open-app 传入的导航参数
  useEffect(() => {
    if (!toolInput) return;
    if (toolInput.tab === "overview" || toolInput.tab === "records" || toolInput.tab === "settings") {
      setActiveTab(toolInput.tab);
    }
    if (typeof toolInput.query === "string") {
      setSearchQuery(toolInput.query);
    }
    if (typeof toolInput.record_id === "string") {
      setSelectedRecordId(toolInput.record_id);
      setActiveTab("records");
    }
  }, [toolInput]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.records.filter((item) => {
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [data.records, categoryFilter, searchQuery]);

  const selectedRecord = useMemo(
    () =>
      filteredRecords.find((r) => r.id === selectedRecordId) ??
      filteredRecords[0] ??
      null,
    [filteredRecords, selectedRecordId]
  );

  // 保存服务配置（显式支持本地 Docker / 外部服务切换与脱敏密钥落盘）
  const persistServiceSettings = useCallback(
    async (includeApiKey: boolean) => {
      if (!settingsDraft.base_url.trim()) {
        setBanner({ kind: "error", text: "请先填写有效的服务地址（Base URL）。" });
        return { ok: false, error: "服务地址不能为空" };
      }
      setSavingSettings(true);
      try {
        if (standalone) {
          const updated: PluginServiceSettings = {
            ...settingsDraft,
            api_key_configured: settingsDraft.api_key_configured || Boolean(includeApiKey && apiKeyDraft.trim()),
            api_key_hint: includeApiKey && apiKeyDraft.trim() ? "已配置（脱敏）" : settingsDraft.api_key_hint,
          };
          setData((prev) => ({ ...prev, settings: updated }));
          setSettingsDraft(updated);
          if (includeApiKey) setApiKeyDraft("");
          setBanner({ kind: "success", text: "设置已保存（本地预览模拟）。" });
          return { ok: true, state: { mode: updated.mode, base_url: updated.base_url } };
        }

        const payload: Record<string, unknown> = {
          mode: settingsDraft.mode,
          base_url: settingsDraft.base_url.trim(),
          docker_image: settingsDraft.docker_image.trim(),
          docker_port: Number(settingsDraft.docker_port) || 8088,
          docker_data_dir: settingsDraft.docker_data_dir.trim(),
        };
        if (includeApiKey && apiKeyDraft.trim()) {
          payload.api_key = apiKeyDraft.trim();
        }
        const saved = await bridge.callTool<{ settings: PluginServiceSettings }>("save_settings", payload);
        if (saved?.settings) {
          setData((prev) => ({ ...prev, settings: saved.settings }));
          setSettingsDraft(saved.settings);
        }
        if (includeApiKey) setApiKeyDraft("");
        setBanner({ kind: "success", text: "服务配置已保存到插件配置目录。" });
        return { ok: true, state: { mode: settingsDraft.mode, base_url: settingsDraft.base_url.trim() } };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "保存配置失败";
        setBanner({ kind: "error", text: msg });
        return { ok: false, error: msg };
      } finally {
        setSavingSettings(false);
      }
    },
    [apiKeyDraft, bridge, settingsDraft, standalone]
  );

  const handleTestConnection = async () => {
    setTestingConn(true);
    try {
      if (standalone) {
        const nextHealth = settingsDraft.base_url.startsWith("http") ? "healthy" : "unreachable";
        const nextSettings: PluginServiceSettings = {
          ...settingsDraft,
          health_status: nextHealth,
          last_checked_at: "刚刚",
        };
        setSettingsDraft(nextSettings);
        setData((prev) => ({ ...prev, settings: nextSettings }));
        setBanner({
          kind: nextHealth === "healthy" ? "success" : "error",
          text:
            nextHealth === "healthy"
              ? `连通性检查通过：${settingsDraft.base_url}`
              : "服务地址格式不正确，请以 http:// 或 https:// 开头。",
        });
        return;
      }
      const res = await bridge.callTool<{
        reachable: boolean;
        latency_ms?: number;
        message: string;
        settings?: PluginServiceSettings;
      }>("test_connection", {
        mode: settingsDraft.mode,
        base_url: settingsDraft.base_url.trim(),
      });
      if (res.settings) {
        setSettingsDraft(res.settings);
        setData((prev) => ({ ...prev, settings: res.settings! }));
      }
      setBanner({
        kind: res.reachable ? "success" : "error",
        text: res.reachable
          ? `连接成功（${res.latency_ms ?? 0} ms）：${res.message}`
          : `服务不可达：${res.message}`,
      });
    } catch (err) {
      setBanner({
        kind: "error",
        text: `连通性检测失败：${err instanceof Error ? err.message : "未知错误"}`,
      });
    } finally {
      setTestingConn(false);
    }
  };

  const handleSendDraftToChat = (text: string) => {
    void bridge
      .sendOrDraft(text)
      .then((res) => {
        if (res.mode === "debounced") return;
        if (res.mode === "sent") {
          setBanner({
            kind: "success",
            text: res.queued ? "已加入主会话待执行队列。" : "已一键发送给主 Agent 处理。",
          });
        } else if (res.mode === "draft") {
          setBanner({ kind: "success", text: "已写入主会话输入框草稿，按回车发送。" });
        } else {
          setBanner({ kind: "error", text: "当前宿主未开启消息发送或草稿扩展。" });
        }
      })
      .catch(() => {
        setBanner({ kind: "error", text: "发送主会话消息失败，请稍后重试。" });
      });
  };

  // 向主会话同步结构化状态（严格禁止上报 API Key / Token 原文，仅报布尔值 configured）
  useMokiModelContext(bridge, {
    content: [
      {
        type: "text",
        text: `工作台当前处于「${activeTab}」页，趋势图类型为 ${chartType}，记录筛选「${categoryFilter}」关键词「${searchQuery}」（匹配 ${filteredRecords.length} 条），选中记录 ${selectedRecord?.id ?? "无"}，服务模式 ${settingsDraft.mode}（${settingsDraft.base_url}），凭据已配置=${settingsDraft.api_key_configured}。`,
      },
    ],
    structuredContent: {
      plugin_name: __MOKI_PLUGIN_NAME__,
      plugin_version: __MOKI_PLUGIN_VERSION__,
      active_tab: activeTab,
      chart_type: chartType,
      category_filter: categoryFilter,
      search_query: searchQuery,
      visible_record_count: filteredRecords.length,
      selected_record_id: selectedRecord?.id ?? null,
      service_mode: settingsDraft.mode,
      service_base_url: settingsDraft.base_url,
      service_health: settingsDraft.health_status,
      api_key_configured: settingsDraft.api_key_configured,
    },
  });

  // 向 Moki 主会话注册受控语义动作（支持双向操控）
  useMokiWorkbenchActions(bridge, WORKBENCH_ACTIONS, {
    switch_tab: (args) => {
      const tab = args.tab;
      if (tab !== "overview" && tab !== "records" && tab !== "settings") {
        return { ok: false, error: "无效的标签页名称" };
      }
      setActiveTab(tab);
      return { ok: true, state: { active_tab: tab } };
    },
    set_chart_type: (args) => {
      const next = args.chart_type;
      if (next !== "area" && next !== "bar" && next !== "line") {
        return { ok: false, error: "仅支持 area / bar / line" };
      }
      setChartType(next);
      setActiveTab("overview");
      return { ok: true, state: { chart_type: next } };
    },
    filter_records: (args) => {
      if (typeof args.query === "string") setSearchQuery(args.query);
      if (
        args.category === "all" ||
        args.category === "report" ||
        args.category === "sync" ||
        args.category === "alert"
      ) {
        setCategoryFilter(args.category);
      }
      setActiveTab("records");
      return {
        ok: true,
        state: {
          active_tab: "records",
          query: typeof args.query === "string" ? args.query : searchQuery,
          category: typeof args.category === "string" ? args.category : categoryFilter,
        },
      };
    },
    select_record: (args) => {
      const recordId = typeof args.record_id === "string" ? args.record_id : "";
      const found = data.records.find((r) => r.id === recordId);
      if (!found) return { ok: false, error: `未找到记录：${recordId}` };
      setSelectedRecordId(found.id);
      setActiveTab("records");
      return { ok: true, state: { selected_record_id: found.id, title: found.title } };
    },
    prefill_service_settings: (args) => {
      // 安全红线：严禁通过语义动作传入明文密钥
      if ("api_key" in args || "token" in args || "secret" in args || "password" in args) {
        return { ok: false, error: "安全策略禁止通过动作传入密钥，请由用户在敏感密码框内手动输入" };
      }
      const patch: Partial<PluginServiceSettings> = {};
      if (args.mode === "docker_local" || args.mode === "external") patch.mode = args.mode;
      if (typeof args.base_url === "string") patch.base_url = args.base_url;
      if (typeof args.docker_image === "string") patch.docker_image = args.docker_image;
      if (typeof args.docker_port === "number" && Number.isInteger(args.docker_port)) {
        patch.docker_port = args.docker_port;
      }
      if (typeof args.docker_data_dir === "string") patch.docker_data_dir = args.docker_data_dir;
      setSettingsDraft((prev) => ({ ...prev, ...patch }));
      setActiveTab("settings");
      return { ok: true, state: { active_tab: "settings", prefilled: patch } };
    },
    save_service_settings: async () => persistServiceSettings(false),
  });

  const isHealthy = data.settings.health_status === "healthy";
  const isUnreachable = data.settings.health_status === "unreachable";

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      {/* 顶栏 */}
      <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border bg-card/95 px-4 py-2.5 backdrop-blur-xs">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
            <BarChart3 className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="truncate text-sm font-semibold">{__MOKI_PLUGIN_DISPLAY_NAME__}</h1>
              <Badge variant="outline" className="font-mono text-[10px]">
                v{__MOKI_PLUGIN_VERSION__}
              </Badge>
            </div>
            <p className="truncate text-[11px] text-muted-foreground">
              {settingsDraft.mode === "docker_local" ? "本地 Docker 模式" : "外部 / 托管服务模式"} ·{" "}
              {theme === "dark" ? "深色主题同步" : "浅色主题同步"}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab("settings")}
            aria-label="查看服务连接状态并进入设置"
            className="cursor-pointer"
          >
            <Badge variant={isHealthy ? "success" : isUnreachable ? "destructive" : "secondary"}>
              {isHealthy ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              {isHealthy ? "服务已连通" : isUnreachable ? "服务不可达" : "未检测连接"}
            </Badge>
          </button>

          <Button
            size="icon"
            variant="ghost"
            aria-label="刷新工作台数据"
            title="刷新工作台数据"
            disabled={loading}
            onClick={() => void loadBootstrap()}
          >
            <RefreshCw className={loading ? "animate-spin" : ""} />
          </Button>
        </div>
      </header>

      {/* 顶部反馈横幅 */}
      {(bridgeError || banner) && (
        <div
          role="status"
          className={`mx-4 mt-3 flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${
            bridgeError || banner?.kind === "error"
              ? "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400"
              : banner?.kind === "success"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                : "border-border bg-secondary/70 text-muted-foreground"
          }`}
        >
          <span className="leading-relaxed">{bridgeError || banner?.text}</span>
          {!bridgeError && (
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => setBanner(null)}
              className="shrink-0 text-[11px] opacity-75 hover:opacity-100 cursor-pointer"
            >
              关闭
            </button>
          )}
        </div>
      )}

      {/* 主体标签页 */}
      <main className="flex-1 p-4">
        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as TabKey)} className="space-y-4">
          <TabsList aria-label="工作台视图切换">
            <TabsTrigger value="overview">
              <Activity className="h-3.5 w-3.5" />
              概览与图表
            </TabsTrigger>
            <TabsTrigger value="records">
              <ListFilter className="h-3.5 w-3.5" />
              记录与筛选
            </TabsTrigger>
            <TabsTrigger value="settings">
              <Settings2 className="h-3.5 w-3.5" />
              服务设置
            </TabsTrigger>
          </TabsList>

          {/* Tab 1: 概览与图表 */}
          <TabsContent value="overview" className="space-y-3.5">
            <div className="grid grid-cols-3 gap-2.5">
              {data.kpis.map((kpi) => (
                <Card key={kpi.key}>
                  <CardContent className="p-3">
                    <div className="text-[11px] text-muted-foreground">{kpi.label}</div>
                    <div className="mt-1 text-base font-semibold tracking-tight">{kpi.value}</div>
                    <div
                      className={`mt-0.5 text-[11px] font-medium ${
                        kpi.positive
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {kpi.delta} 较上周
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                <div>
                  <CardTitle>近 7 日运行趋势</CardTitle>
                  <CardDescription>支持主会话通过语义动作切换图表形态并自动同步上下文</CardDescription>
                </div>
                <div role="group" aria-label="趋势图类型" className="inline-flex items-center gap-1">
                  {(["area", "bar", "line"] as const).map((mode) => (
                    <Button
                      key={mode}
                      size="sm"
                      variant={chartType === mode ? "default" : "ghost"}
                      aria-pressed={chartType === mode}
                      onClick={() => setChartType(mode)}
                    >
                      {mode === "area" ? "面积" : mode === "bar" ? "柱状" : "折线"}
                    </Button>
                  ))}
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <MetricChartView
                  type={chartType}
                  points={data.trend}
                  height={210}
                  unit="次"
                  primaryLabel="本周实际"
                  secondaryLabel="历史基准"
                />
                <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5">
                  <span className="text-[11px] text-muted-foreground">
                    图表基于 Recharts + Moki 双主题 CSS 变量，明暗切换零闪烁
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void handleSendDraftToChat(
                        `请基于当前工作台的近 7 日指标趋势生成一张消息内「${chartType}」图表卡片，并重点解读周五峰值原因。`
                      )
                    }
                  >
                    <MessageSquarePlus />
                    在对话中生成图表卡片
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle>任务类型分布</CardTitle>
                <CardDescription>演示环形占比图与双主题图例配色</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 items-center gap-3 sm:grid-cols-2">
                <MetricChartView type="donut" points={data.distribution} height={164} unit="%" />
                <div className="space-y-2">
                  {data.distribution.map((seg, i) => (
                    <div key={seg.label} className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-2 text-muted-foreground">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: `var(--chart-${(i % 5) + 1})` }}
                        />
                        {seg.label}
                      </span>
                      <span className="font-mono font-semibold text-foreground">{seg.value}%</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Tab 2: 记录与筛选 */}
          <TabsContent value="records" className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[180px] flex-1">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索记录标题、ID 或摘要..."
                  aria-label="搜索业务记录"
                  className="pl-8"
                />
              </div>

              <div role="group" aria-label="按分类筛选" className="flex flex-wrap items-center gap-1">
                {CATEGORY_CHIPS.map((chip) => {
                  const active = categoryFilter === chip.key;
                  return (
                    <Button
                      key={chip.key}
                      size="sm"
                      variant={active ? "default" : "outline"}
                      aria-pressed={active}
                      onClick={() => setCategoryFilter(chip.key)}
                    >
                      {chip.label}
                    </Button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              {filteredRecords.length === 0 ? (
                <Card>
                  <CardContent className="py-8 text-center text-xs text-muted-foreground">
                    没有匹配当前筛选条件的记录
                  </CardContent>
                </Card>
              ) : (
                filteredRecords.map((item) => {
                  const selected = selectedRecord?.id === item.id;
                  const meta = statusBadgeMeta(item.status);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSelectedRecordId(item.id)}
                      className={`w-full rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                        selected
                          ? "border-primary bg-primary/6"
                          : "border-border bg-card hover:bg-secondary/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-foreground">{item.title}</span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {item.metric_value}
                          </span>
                        </div>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{item.note}</p>
                      <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="font-mono">{item.id}</span>
                        <span>{item.updated_at}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {selectedRecord && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-xs">已选中条目详情（已同步给主会话上下文）</CardTitle>
                </CardHeader>
                <CardContent className="flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-foreground">{selectedRecord.title}</div>
                    <div className="text-muted-foreground">
                      ID: <span className="font-mono">{selectedRecord.id}</span> · 指标：{selectedRecord.metric_value}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void handleSendDraftToChat(
                        `请帮我核查工作台选中的记录 ${selectedRecord.id}（${selectedRecord.title}）：${selectedRecord.note}`
                      )
                    }
                  >
                    <MessageSquarePlus />
                    发给主会话分析
                  </Button>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          {/* Tab 3: 服务设置（严格遵循 Moki Docker / 外部服务可配置规范） */}
          <TabsContent value="settings" className="space-y-3.5">
            <Card>
              <CardHeader>
                <CardTitle>后端接入模式</CardTitle>
                <CardDescription>
                  支持在「本地 Docker」与「外部 / 托管服务」之间无缝切换；选择外部服务时不依赖本机 Docker。
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div role="group" aria-label="选择服务部署模式" className="grid grid-cols-2 gap-2">
                  {(
                    [
                      {
                        key: "docker_local" as ServiceDeployMode,
                        title: "本地 Docker 容器",
                        desc: "本机自建容器，可覆盖镜像与端口",
                        icon: Container,
                      },
                      {
                        key: "external" as ServiceDeployMode,
                        title: "外部 / 托管服务",
                        desc: "接入企业自部署域名或官方托管 API",
                        icon: Cloud,
                      },
                    ] as const
                  ).map(({ key, title, desc, icon: Icon }) => {
                    const active = settingsDraft.mode === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setSettingsDraft((prev) => ({
                            ...prev,
                            mode: key,
                            base_url:
                              key === "docker_local" && !prev.base_url
                                ? `http://127.0.0.1:${prev.docker_port || 8088}`
                                : prev.base_url,
                          }))
                        }
                        className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                          active
                            ? "border-primary bg-primary/8"
                            : "border-border bg-background hover:bg-secondary/50"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                          <Icon className="h-3.5 w-3.5 text-primary" />
                          {title}
                        </div>
                        <span className="text-[11px] leading-snug text-muted-foreground">{desc}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="moki-base-url" className="text-xs font-medium text-foreground">
                    服务地址（Base URL / Endpoint）
                  </label>
                  <Input
                    id="moki-base-url"
                    value={settingsDraft.base_url}
                    onChange={(e) => setSettingsDraft((prev) => ({ ...prev, base_url: e.target.value }))}
                    placeholder={
                      settingsDraft.mode === "docker_local"
                        ? "http://127.0.0.1:8088"
                        : "https://api.example.com/v1"
                    }
                  />
                </div>

                {settingsDraft.mode === "docker_local" && (
                  <div className="space-y-3 rounded-lg border border-border bg-secondary/40 p-3">
                    <div className="text-xs font-medium text-foreground">本地 Docker 可覆盖参数</div>
                    <div className="space-y-1.5">
                      <label htmlFor="moki-docker-image" className="text-[11px] text-muted-foreground">
                        镜像地址 / 仓库前缀（Image / Registry）
                      </label>
                      <Input
                        id="moki-docker-image"
                        value={settingsDraft.docker_image}
                        onChange={(e) =>
                          setSettingsDraft((prev) => ({ ...prev, docker_image: e.target.value }))
                        }
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="space-y-1.5">
                        <label htmlFor="moki-docker-port" className="text-[11px] text-muted-foreground">
                          宿主机映射端口
                        </label>
                        <Input
                          id="moki-docker-port"
                          type="number"
                          value={settingsDraft.docker_port}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              docker_port: Number(e.target.value) || 8088,
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="moki-docker-data" className="text-[11px] text-muted-foreground">
                          数据持久化目录
                        </label>
                        <Input
                          id="moki-docker-data"
                          value={settingsDraft.docker_data_dir}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({ ...prev, docker_data_dir: e.target.value }))
                          }
                        />
                      </div>
                    </div>
                  </div>
                )}

                <Separator />

                {/* 敏感鉴权区：整块标注 data-sensitive="true"，硬隔离不暴露给主会话采集器 */}
                <div
                  data-sensitive="true"
                  className="space-y-2 rounded-lg border border-border bg-secondary/35 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="moki-api-key"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground"
                    >
                      <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                      鉴权凭据（API Key / Token · HITL 脱敏输入）
                    </label>
                    <Badge variant={settingsDraft.api_key_configured ? "success" : "outline"}>
                      {settingsDraft.api_key_configured ? "已配置" : "未配置"}
                    </Badge>
                  </div>
                  <SensitiveInput
                    id="moki-api-key"
                    value={apiKeyDraft}
                    onChange={(e) => setApiKeyDraft(e.target.value)}
                    placeholder={
                      settingsDraft.api_key_configured
                        ? "留空保持现有密钥不变，或粘贴新密钥覆盖..."
                        : "请在此手动粘贴 API Key / Access Token..."
                    }
                  />
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    此区域已启用 <code className="font-mono">data-sensitive=&quot;true&quot;</code>{" "}
                    硬隔离：仅写入本地插件配置文件，永不写入日志、stdout 或主会话上下文。
                  </p>
                </div>

                <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                  <div>
                    <div className="text-xs font-medium text-foreground">打开工作台时自动同步指标</div>
                    <div className="text-[11px] text-muted-foreground">
                      聚合为单次 bootstrap 调用，减少授权弹窗干扰
                    </div>
                  </div>
                  <Switch
                    checked={autoRefresh}
                    onCheckedChange={setAutoRefresh}
                    aria-label="切换打开工作台时自动同步指标"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    variant="outline"
                    disabled={testingConn}
                    onClick={() => void handleTestConnection()}
                  >
                    {testingConn ? "检测中..." : "测试连通性"}
                  </Button>
                  <Button
                    disabled={savingSettings}
                    onClick={() => void persistServiceSettings(true)}
                  >
                    <CheckCircle2 />
                    {savingSettings ? "保存中..." : "保存设置"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
