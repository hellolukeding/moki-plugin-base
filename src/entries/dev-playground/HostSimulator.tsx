import { useEffect, useRef, useState } from "react";
import { Moon, Play, Sun, Terminal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DEFAULT_BOOTSTRAP_DATA, DEFAULT_CHART_CARD_PAYLOAD } from "@/data/mockData";
import { applyMokiTheme, type MokiDeclaredAction, type MokiTheme } from "@/lib/moki-bridge";

interface EventLog {
  id: number;
  time: string;
  source: "workbench" | "card";
  method: string;
  detail: string;
}

const ACCENT_PRESETS = [
  { label: "莫器绿", value: "#10a37f" },
  { label: "晴空蓝", value: "#2563eb" },
  { label: "琥珀橙", value: "#d97706" },
  { label: "曜石紫", value: "#7c3aed" },
];

/**
 * 仅开发环境使用的 Moki 宿主模拟器：
 * 通过真实 postMessage JSON-RPC 2.0 驱动右侧工作台与消息内卡片，无需反复打包 .zip 即可调试明暗主题、
 * 高度自适应、modelContext 上报与 workbenchActions 双向操控。
 */
export function HostSimulator() {
  const [theme, setTheme] = useState<MokiTheme>("light");
  const [accent, setAccent] = useState<string>(ACCENT_PRESETS[0].value);
  const [cardHeight, setCardHeight] = useState<number>(320);
  const [modelContext, setModelContext] = useState<Record<string, unknown> | null>(null);
  const [actions, setActions] = useState<MokiDeclaredAction[]>([]);
  const [composerDraft, setComposerDraft] = useState<string>("");
  const [sentMessages, setSentMessages] = useState<string[]>([]);
  const [logs, setLogs] = useState<EventLog[]>([]);

  const workbenchRef = useRef<HTMLIFrameElement>(null);
  const cardRef = useRef<HTMLIFrameElement>(null);
  const logSeq = useRef(0);
  const invokeSeq = useRef(0);
  const settingsState = useRef({ ...DEFAULT_BOOTSTRAP_DATA.settings });

  const pushLog = (source: "workbench" | "card", method: string, detail: unknown) => {
    const time = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    setLogs((prev) => [
      {
        id: ++logSeq.current,
        time,
        source,
        method,
        detail: typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 220),
      },
      ...prev.slice(0, 29),
    ]);
  };

  useEffect(() => {
    applyMokiTheme(theme, { "--ez-primary": accent });
    const notification = {
      jsonrpc: "2.0",
      method: "ui/notifications/host-context-changed",
      params: {
        theme,
        styles: { variables: { "--ez-primary": accent } },
      },
    };
    workbenchRef.current?.contentWindow?.postMessage(notification, "*");
    cardRef.current?.contentWindow?.postMessage(notification, "*");
  }, [theme, accent]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const source: "workbench" | "card" | null =
        event.source === workbenchRef.current?.contentWindow
          ? "workbench"
          : event.source === cardRef.current?.contentWindow
            ? "card"
            : null;
      if (!source) return;
      const msg = event.data as {
        jsonrpc?: string;
        id?: string | number;
        method?: string;
        params?: Record<string, unknown>;
        result?: unknown;
      };
      if (!msg || msg.jsonrpc !== "2.0") return;

      const reply = (result: unknown) => {
        if (msg.id === undefined) return;
        (event.source as Window).postMessage({ jsonrpc: "2.0", id: msg.id, result }, "*");
      };

      if (msg.method === "ui/initialize") {
        pushLog(source, msg.method, msg.params?.appInfo ?? {});
        reply({
          protocolVersion: "2026-01-26",
          hostInfo: { name: "Moki Dev Simulator", version: "0.39.0" },
          hostContext: { theme, styles: { variables: { "--ez-primary": accent } } },
          hostCapabilities: {
            serverTools: {},
            updateModelContext: { text: {} },
            message: { text: {} },
            experimental: {
              "ez-assistant": {
                workbenchActions: { version: 1 },
                openApp: { version: 1 },
                sendMessage: { version: 1 },
                setComposerDraft: { version: 1 },
                saveSnapshot: { version: 1 },
                cardState: { version: 1 },
              },
            },
          },
        });
        return;
      }

      if (msg.method === "ui/notifications/initialized") {
        pushLog(source, msg.method, "ready");
        if (source === "card") {
          (event.source as Window).postMessage(
            {
              jsonrpc: "2.0",
              method: "ui/notifications/tool-result",
              params: { structuredContent: DEFAULT_CHART_CARD_PAYLOAD },
            },
            "*"
          );
          (event.source as Window).postMessage(
            {
              jsonrpc: "2.0",
              method: "ez-assistant/notifications/card-state",
              params: { snapshot: null, revision: 0, schema: "moki_base_chart_card_v1" },
            },
            "*"
          );
        }
        return;
      }

      if (msg.method === "ui/notifications/size-changed") {
        const h = Number(msg.params?.height);
        if (Number.isFinite(h) && h >= 120) setCardHeight(Math.min(600, h));
        pushLog(source, msg.method, msg.params);
        return;
      }

      if (msg.method === "ui/update-model-context") {
        setModelContext((msg.params?.structuredContent as Record<string, unknown>) ?? msg.params ?? {});
        pushLog(source, msg.method, msg.params?.structuredContent ?? {});
        reply({});
        return;
      }

      if (msg.method === "ez-assistant/register-actions") {
        const list = Array.isArray(msg.params?.actions)
          ? (msg.params?.actions as MokiDeclaredAction[])
          : [];
        setActions(list);
        pushLog(source, msg.method, `${list.length} actions registered`);
        reply({ registered: list.length });
        return;
      }

      if (msg.method === "ez-assistant/open-app") {
        pushLog(source, msg.method, msg.params);
        const handle = "sim-link";
        workbenchRef.current?.contentWindow?.postMessage(
          {
            jsonrpc: "2.0",
            method: "ez-assistant/notifications/link-opened",
            params: { handle, arguments: msg.params?.arguments ?? {} },
          },
          "*"
        );
        reply({ handle });
        return;
      }

      if (msg.method === "ez-assistant/send-message" || msg.method === "ui/message") {
        const text =
          typeof msg.params?.text === "string"
            ? msg.params.text
            : typeof (msg.params?.content as { text?: unknown } | undefined)?.text === "string"
              ? String((msg.params?.content as { text?: string }).text)
              : "";
        setSentMessages((prev) => [text, ...prev.slice(0, 4)]);
        pushLog(source, msg.method, text);
        reply(msg.method === "ui/message" ? { isError: false } : { sent: true, queued: false });
        return;
      }

      if (msg.method === "ez-assistant/set-composer-draft") {
        const text = typeof msg.params?.text === "string" ? msg.params.text : "";
        setComposerDraft(text);
        pushLog(source, msg.method, text);
        reply({ ok: true });
        return;
      }

      if (msg.method === "ez-assistant/save-snapshot") {
        pushLog(source, msg.method, msg.params?.snapshot);
        reply({
          saved: true,
          revision: Number(msg.params?.expected_revision ?? 0) + 1,
          snapshot: { schema: msg.params?.schema, value: msg.params?.snapshot },
        });
        return;
      }

      if (msg.method === "tools/call") {
        const name = String(msg.params?.name ?? "");
        const args = (msg.params?.arguments as Record<string, unknown>) ?? {};
        pushLog(source, `tools/call:${name}`, args);
        if (name === "bootstrap_workbench") {
          reply({
            structuredContent: {
              ...DEFAULT_BOOTSTRAP_DATA,
              settings: settingsState.current,
            },
          });
          return;
        }
        if (name === "save_settings") {
          settingsState.current = {
            ...settingsState.current,
            mode: (args.mode as "docker_local" | "external") ?? settingsState.current.mode,
            base_url: String(args.base_url ?? settingsState.current.base_url),
            docker_image: String(args.docker_image ?? settingsState.current.docker_image),
            docker_port: Number(args.docker_port ?? settingsState.current.docker_port),
            docker_data_dir: String(args.docker_data_dir ?? settingsState.current.docker_data_dir),
            api_key_configured:
              settingsState.current.api_key_configured || Boolean(typeof args.api_key === "string" && args.api_key),
          };
          reply({ structuredContent: { settings: settingsState.current } });
          return;
        }
        if (name === "test_connection") {
          const ok = String(args.base_url ?? "").startsWith("http");
          settingsState.current = {
            ...settingsState.current,
            health_status: ok ? "healthy" : "unreachable",
          };
          reply({
            structuredContent: {
              reachable: ok,
              latency_ms: 28,
              message: ok ? "模拟健康检查返回 200 OK" : "地址需以 http:// 或 https:// 开头",
              settings: settingsState.current,
            },
          });
          return;
        }
        reply({ structuredContent: { ok: true } });
        return;
      }

      if (!msg.method && msg.id !== undefined) {
        pushLog(source, `action-result#${msg.id}`, msg.result);
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [theme, accent]);

  const invokeDemoAction = (name: string, args: Record<string, unknown>) => {
    const id = `dev-act-${++invokeSeq.current}`;
    pushLog("workbench", `invoke:${name}`, args);
    workbenchRef.current?.contentWindow?.postMessage(
      {
        jsonrpc: "2.0",
        id,
        method: "ez-assistant/invoke-action",
        params: { name, arguments: args },
      },
      "*"
    );
  };

  return (
    <div className="min-h-screen bg-background p-4 text-foreground">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3">
        <div>
          <h1 className="text-sm font-semibold">Moki Plugin Dev Host Simulator</h1>
          <p className="text-xs text-muted-foreground">
            使用真实 JSON-RPC 2.0 协议同时预览「消息内图表卡片」与「右侧 React 工作台」
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-md border border-border bg-secondary/50 p-1">
            {ACCENT_PRESETS.map((preset) => (
              <button
                key={preset.value}
                type="button"
                title={preset.label}
                aria-label={`切换主题色：${preset.label}`}
                onClick={() => setAccent(preset.value)}
                className={`h-5 w-5 rounded-full border-2 cursor-pointer ${
                  accent === preset.value ? "border-foreground" : "border-transparent"
                }`}
                style={{ backgroundColor: preset.value }}
              />
            ))}
          </div>

          <Button
            size="sm"
            variant="outline"
            onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
          >
            {theme === "light" ? <Moon /> : <Sun />}
            切换为{theme === "light" ? "深色" : "浅色"}主题
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* 左侧：模拟主会话气泡区 + 消息内卡片 + 宿主观测 */}
        <div className="space-y-4 lg:col-span-6">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle>消息内轻量图表卡片（kind: &quot;card&quot;）</CardTitle>
              <Badge variant="secondary">height: {cardHeight}px</Badge>
            </CardHeader>
            <CardContent>
              <iframe
                ref={cardRef}
                title="Chart Card Preview"
                src="/src/entries/chart-card/index.html"
                className="w-full rounded-lg border border-dashed border-border bg-transparent transition-[height] duration-150"
                style={{ height: `${cardHeight}px` }}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle>主会话消息联动（send-message / set-composer-draft）</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="min-h-[44px] rounded-md border border-border bg-secondary/50 px-3 py-2 text-xs text-foreground">
                {sentMessages.length > 0 ? (
                  <div className="space-y-1">
                    <div className="text-[10.5px] font-medium text-primary">最新一键直发消息：</div>
                    <div>{sentMessages[0]}</div>
                  </div>
                ) : composerDraft ? (
                  composerDraft
                ) : (
                  <span className="text-muted-foreground">
                    点击卡片或工作台中的「追问分析 / 发给主会话分析」将触发一键直发或草稿回填...
                  </span>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle>工作台双向控制（workbenchActions &amp; modelContext）</CardTitle>
              <Badge variant="outline">{actions.length} 个动作</Badge>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="outline" onClick={() => invokeDemoAction("set_chart_type", { chart_type: "bar" })}>
                  <Play /> 切柱状图
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => invokeDemoAction("filter_records", { category: "alert", query: "延迟" })}
                >
                  <Play /> 筛选异常预警
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    invokeDemoAction("prefill_service_settings", {
                      mode: "external",
                      base_url: "https://hosted.moki.example/v1",
                    })
                  }
                >
                  <Play /> 预填外部服务设置
                </Button>
              </div>

              <pre className="max-h-40 overflow-auto rounded-md bg-secondary/60 p-2.5 font-mono text-[11px] text-foreground">
                {modelContext ? JSON.stringify(modelContext, null, 2) : "等待工作台上报 modelContext..."}
              </pre>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="inline-flex items-center gap-1.5">
                <Terminal className="h-3.5 w-3.5" /> 宿主通信日志
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="max-h-44 space-y-1 overflow-auto font-mono text-[11px]">
                {logs.map((entry) => (
                  <div key={entry.id} className="flex gap-2 border-b border-border/50 pb-1">
                    <span className="shrink-0 text-muted-foreground">{entry.time}</span>
                    <Badge variant={entry.source === "workbench" ? "default" : "secondary"} className="shrink-0">
                      {entry.source}
                    </Badge>
                    <span className="shrink-0 font-semibold text-foreground">{entry.method}</span>
                    <span className="truncate text-muted-foreground">{entry.detail}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* 右侧：模拟 Moki 右侧应用工作台 */}
        <div className="lg:col-span-6">
          <Card className="overflow-hidden">
            <CardHeader className="flex flex-row items-center justify-between border-b border-border py-2.5">
              <CardTitle>右侧工作台预览（kind: &quot;app&quot;）</CardTitle>
              <Badge variant="outline">iframe postMessage</Badge>
            </CardHeader>
            <iframe
              ref={workbenchRef}
              title="Workbench App Preview"
              src="/src/entries/workbench/index.html"
              className="h-[780px] w-full border-0 bg-background"
            />
          </Card>
        </div>
      </div>
    </div>
  );
}
