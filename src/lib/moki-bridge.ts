/**
 * Moki (EZ Assistant) MCP Apps 全栈通信桥接层（零外部依赖、类型完备）。
 *
 * 严格遵循 Moki 插件开发规范：
 * 1. 握手前使用 matchMedia 做暗黑兜底；收到 ui/initialize 后立即同步主题与样式变量，再发 ui/notifications/initialized。
 * 2. 任何 tools/call 与宿主扩展请求均等待握手完成后才发出，杜绝竞态。
 * 3. 能力协商向后兼容旧版宿主（updateModelContext / workbenchActions / openApp / sendMessage / setComposerDraft / saveSnapshot）。
 * 4. 严禁通过 modelContext 上报任何敏感凭据；载荷防抖且严格 < 64 KiB。
 * 5. 一键直发主会话（ez-assistant/send-message / ui/message）内置本地单飞锁与冷却防抖，并保证点击事件同步发出以保留真实用户手势。
 */

export type MokiTheme = "light" | "dark";

export interface MokiHostContext {
  theme?: MokiTheme;
  styles?: {
    variables?: Record<string, string>;
  };
  [key: string]: unknown;
}

export interface MokiHostCapabilities {
  serverTools?: Record<string, unknown>;
  updateModelContext?: Record<string, unknown>;
  message?: Record<string, unknown>;
  experimental?: {
    "ez-assistant"?: {
      cardState?: { version: number };
      saveSnapshot?: { version: number };
      cardInteraction?: { version: number };
      workbenchActions?: { version: number };
      openApp?: { version: number };
      postMessage?: { version: number };
      sendMessage?: { version: number };
      setComposerDraft?: { version: number };
      pickFiles?: { version: number };
      saveFile?: { version: number };
    };
  };
}

export interface MokiSendMessageResult {
  sent: boolean;
  queued?: boolean;
  debounced?: boolean;
  reason?: "in_flight" | "cooldown" | "duplicate" | string;
}

export interface MokiSendOrDraftResult {
  mode: "sent" | "debounced" | "draft" | "unsupported";
  queued?: boolean;
  reason?: string;
}

export interface MokiDeclaredAction {
  name: string;
  description: string;
  input_schema?: Record<string, unknown>;
  destructive?: boolean;
}

export interface MokiActionResult {
  ok: boolean;
  state?: Record<string, unknown>;
  error?: string;
}

export type MokiActionHandler = (
  args: Record<string, unknown>
) => Promise<MokiActionResult> | MokiActionResult;

export interface MokiCardState {
  snapshot: { schema: string; value: unknown } | null;
  revision: number;
  schema: string | null;
}

export interface MokiModelContextPayload {
  content?: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
}

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code?: number; message?: string };
}

export interface MokiBridgeOptions {
  appName: string;
  appVersion: string;
  protocolVersion?: string;
  requestTimeoutMs?: number;
}

export interface MokiBridgeSnapshot {
  ready: boolean;
  standalone: boolean;
  theme: MokiTheme;
  hostContext: MokiHostContext;
  capabilities: MokiHostCapabilities;
  toolInput: Record<string, unknown> | null;
  toolResult: Record<string, unknown> | null;
  cardState: MokiCardState | null;
  error: string | null;
}

const DEFAULT_PROTOCOL_VERSION = "2026-01-26";
const MAX_MODEL_CONTEXT_BYTES = 60 * 1024;
const MODEL_CONTEXT_DEBOUNCE_MS = 250;
const MAX_DECLARED_ACTIONS = 32;
const SEND_MESSAGE_COOLDOWN_MS = 800;
const SEND_MESSAGE_DUPLICATE_WINDOW_MS = 2000;

function detectFallbackTheme(): MokiTheme {
  if (typeof window === "undefined") return "light";
  const current = document.documentElement.dataset.theme;
  if (current === "dark" || current === "light") return current;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyMokiTheme(theme: MokiTheme, cssVars?: Record<string, string>): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  if (cssVars && typeof cssVars === "object") {
    for (const [key, val] of Object.entries(cssVars)) {
      if (key.startsWith("--") && typeof val === "string") {
        root.style.setProperty(key, val);
      }
    }
  }
}

export function parseMcpToolPayload<T = Record<string, unknown>>(rawResult: unknown): T {
  if (!rawResult || typeof rawResult !== "object") {
    return {} as T;
  }
  const obj = rawResult as Record<string, unknown>;
  if (obj.isError) {
    const content = Array.isArray(obj.content) ? obj.content : [];
    const firstText = content.find(
      (item): item is { type: string; text: string } =>
        Boolean(item && typeof item === "object" && "text" in item && typeof item.text === "string")
    );
    throw new Error(firstText?.text || "工具调用返回错误");
  }
  if (obj.structuredContent && typeof obj.structuredContent === "object") {
    return obj.structuredContent as T;
  }
  if (Array.isArray(obj.content)) {
    const textItem = obj.content.find(
      (item): item is { type: string; text: string } =>
        Boolean(item && typeof item === "object" && "text" in item && typeof item.text === "string")
    );
    if (textItem?.text) {
      try {
        return JSON.parse(textItem.text) as T;
      } catch {
        return { text: textItem.text } as T;
      }
    }
  }
  return obj as T;
}

export class MokiBridge {
  readonly #options: Required<MokiBridgeOptions>;
  readonly #pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (reason: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  readonly #listeners = new Set<() => void>();
  readonly #actionHandlers = new Map<string, MokiActionHandler>();
  #seq = 0;
  #disposed = false;
  #readyPromise: Promise<void> | null = null;
  #contextTimer: ReturnType<typeof setTimeout> | null = null;
  #pendingContext: MokiModelContextPayload | null = null;
  #lastContextJson = "";
  #lastReportedHeight = -1;
  #lastReportedWidth = -1;
  #registeredActions: MokiDeclaredAction[] = [];
  #sendInFlight = false;
  #lastSentAt = 0;
  #lastSentText = "";

  #snapshot: MokiBridgeSnapshot;

  constructor(options: MokiBridgeOptions) {
    this.#options = {
      appName: options.appName,
      appVersion: options.appVersion,
      protocolVersion: options.protocolVersion ?? DEFAULT_PROTOCOL_VERSION,
      requestTimeoutMs: options.requestTimeoutMs ?? 15_000,
    };

    const initialTheme = detectFallbackTheme();
    applyMokiTheme(initialTheme);

    const standalone = typeof window === "undefined" || window.parent === window;
    this.#snapshot = {
      ready: false,
      standalone,
      theme: initialTheme,
      hostContext: { theme: initialTheme },
      capabilities: {},
      toolInput: null,
      toolResult: null,
      cardState: null,
      error: null,
    };

    if (typeof window !== "undefined") {
      window.addEventListener("message", this.#handleMessage);
      if (standalone) {
        const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
        mq?.addEventListener?.("change", this.#handleSystemTheme);
      }
    }
  }

  get snapshot(): MokiBridgeSnapshot {
    return this.#snapshot;
  }

  get supportsModelContext(): boolean {
    return Boolean(this.#snapshot.capabilities.updateModelContext);
  }

  get supportsWorkbenchActions(): boolean {
    return Boolean(this.#snapshot.capabilities.experimental?.["ez-assistant"]?.workbenchActions);
  }

  get supportsOpenApp(): boolean {
    return Boolean(this.#snapshot.capabilities.experimental?.["ez-assistant"]?.openApp);
  }

  get supportsComposerDraft(): boolean {
    return Boolean(this.#snapshot.capabilities.experimental?.["ez-assistant"]?.setComposerDraft);
  }

  get supportsSendMessage(): boolean {
    return Boolean(
      this.#snapshot.capabilities.experimental?.["ez-assistant"]?.sendMessage ||
        this.#snapshot.capabilities.message
    );
  }

  get supportsSaveSnapshot(): boolean {
    return Boolean(this.#snapshot.capabilities.experimental?.["ez-assistant"]?.saveSnapshot);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  connect(): Promise<void> {
    if (this.#readyPromise) return this.#readyPromise;

    if (this.#snapshot.standalone) {
      this.#updateSnapshot({
        ready: true,
        capabilities: {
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
      this.#readyPromise = Promise.resolve();
      return this.#readyPromise;
    }

    this.#readyPromise = (async () => {
      try {
        const result = (await this.#sendRequestRaw("ui/initialize", {
          protocolVersion: this.#options.protocolVersion,
          appInfo: {
            name: this.#options.appName,
            version: this.#options.appVersion,
          },
          appCapabilities: {},
        })) as {
          hostContext?: MokiHostContext;
          hostCapabilities?: MokiHostCapabilities;
        };

        const hostContext = result?.hostContext ?? {};
        const capabilities = result?.hostCapabilities ?? {};
        const theme: MokiTheme =
          hostContext.theme === "dark" || hostContext.theme === "light"
            ? hostContext.theme
            : this.#snapshot.theme;

        applyMokiTheme(theme, hostContext.styles?.variables);
        this.#sendNotificationRaw("ui/notifications/initialized", {});

        this.#updateSnapshot({
          ready: true,
          theme,
          hostContext: { ...hostContext, theme },
          capabilities,
          error: null,
        });

        // 若组件在握手前已声明动作或待发送上下文，握手后自动补发
        if (this.#registeredActions.length > 0 && this.supportsWorkbenchActions) {
          void this.#flushRegisteredActions();
        }
        if (this.#pendingContext && this.supportsModelContext) {
          this.#scheduleModelContextFlush();
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Moki 宿主握手失败";
        this.#updateSnapshot({ error: message });
        throw err;
      }
    })();

    return this.#readyPromise;
  }

  async waitUntilReady(): Promise<void> {
    await this.connect();
  }

  async callTool<T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown> = {}
  ): Promise<T> {
    await this.waitUntilReady();
    if (this.#snapshot.standalone) {
      throw new Error(`Standalone 模式未连接 MCP 后端：${name}`);
    }
    const raw = await this.#sendRequestRaw("tools/call", {
      name,
      arguments: args,
    });
    return parseMcpToolPayload<T>(raw);
  }

  updateModelContext(payload: MokiModelContextPayload): void {
    this.#pendingContext = payload;
    if (!this.#snapshot.ready) return;
    if (!this.supportsModelContext) return;
    this.#scheduleModelContextFlush();
  }

  registerActions(
    actions: MokiDeclaredAction[],
    handlers: Record<string, MokiActionHandler>
  ): void {
    const capped = actions.slice(0, MAX_DECLARED_ACTIONS);
    this.#registeredActions = capped;
    this.#actionHandlers.clear();
    for (const [name, fn] of Object.entries(handlers)) {
      this.#actionHandlers.set(name, fn);
    }
    if (this.#snapshot.ready && this.supportsWorkbenchActions) {
      void this.#flushRegisteredActions();
    }
  }

  reportSize(height: number, width?: number): void {
    const roundedHeight = Math.round(Math.max(120, Math.min(height, 600)));
    const roundedWidth = width !== undefined ? Math.round(Math.max(200, width)) : undefined;
    if (
      roundedHeight === this.#lastReportedHeight &&
      (roundedWidth === undefined || roundedWidth === this.#lastReportedWidth)
    ) {
      return;
    }
    this.#lastReportedHeight = roundedHeight;
    if (roundedWidth !== undefined) this.#lastReportedWidth = roundedWidth;
    if (this.#snapshot.standalone) return;
    this.#sendNotificationRaw("ui/notifications/size-changed", {
      height: roundedHeight,
      ...(roundedWidth !== undefined ? { width: roundedWidth } : {}),
    });
  }

  async openApp(
    entryId: string,
    args: Record<string, unknown> = {},
    pluginName?: string
  ): Promise<void> {
    await this.waitUntilReady();
    if (this.#snapshot.standalone) return;
    if (!this.supportsOpenApp) {
      throw new Error("当前宿主未授予此卡片展开工作台能力");
    }
    const resolvedPlugin =
      pluginName ??
      (typeof __MOKI_PLUGIN_NAME__ !== "undefined" ? __MOKI_PLUGIN_NAME__ : this.#options.appName);
    await this.#sendRequestRaw("ez-assistant/open-app", {
      target: {
        type: "plugin",
        name: resolvedPlugin,
        entry_id: entryId,
      },
      arguments: args,
    });
  }

  async setComposerDraft(text: string): Promise<void> {
    if (!this.#snapshot.ready) {
      await this.waitUntilReady();
    }
    if (!this.supportsComposerDraft || this.#snapshot.standalone) return;
    await this.#sendRequestRaw("ez-assistant/set-composer-draft", {
      text,
    });
  }

  /**
   * 由用户真实点击/回车手势触发的一键发送消息接口（内置单飞锁 + 800ms 冷却 + 2s 同文去重）。
   * 当 bridge 已就绪时会同步 postMessage，不额外 await 微任务，确保沙箱代理捕获可信点击手势。
   */
  sendMessage(text: string): Promise<MokiSendMessageResult> {
    const normalized = text.trim();
    if (!normalized) {
      return Promise.reject(new Error("发送内容不能为空"));
    }
    if (this.#sendInFlight) {
      return Promise.resolve({ sent: false, debounced: true, reason: "in_flight" });
    }
    const now = Date.now();
    if (this.#lastSentAt > 0 && now - this.#lastSentAt < SEND_MESSAGE_COOLDOWN_MS) {
      return Promise.resolve({ sent: false, debounced: true, reason: "cooldown" });
    }
    if (
      this.#lastSentText === normalized &&
      this.#lastSentAt > 0 &&
      now - this.#lastSentAt < SEND_MESSAGE_DUPLICATE_WINDOW_MS
    ) {
      return Promise.resolve({ sent: false, debounced: true, reason: "duplicate" });
    }

    if (this.#snapshot.ready && this.#snapshot.standalone) {
      this.#lastSentAt = now;
      this.#lastSentText = normalized;
      return Promise.resolve({ sent: true, queued: false });
    }

    const dispatch = (): Promise<MokiSendMessageResult> => {
      if (this.#snapshot.standalone) {
        this.#lastSentAt = Date.now();
        this.#lastSentText = normalized;
        return Promise.resolve({ sent: true, queued: false });
      }
      const useEz = Boolean(this.#snapshot.capabilities.experimental?.["ez-assistant"]?.sendMessage);
      const useStandard = Boolean(this.#snapshot.capabilities.message);
      if (!useEz && !useStandard) {
        return Promise.reject(new Error("当前宿主不支持一键发送消息"));
      }

      this.#sendInFlight = true;
      const req = useEz
        ? this.#sendRequestRaw("ez-assistant/send-message", { text: normalized })
        : this.#sendRequestRaw("ui/message", {
            role: "user",
            content: { type: "text", text: normalized },
          });

      return req
        .then((raw) => {
          const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
          if (obj.debounced === true || obj.sent === false) {
            return {
              sent: false,
              debounced: true,
              reason: typeof obj.reason === "string" ? obj.reason : "cooldown",
            };
          }
          if (obj.isError === true) {
            throw new Error("宿主拒绝了消息发送请求");
          }
          this.#lastSentAt = Date.now();
          this.#lastSentText = normalized;
          return { sent: true, queued: Boolean(obj.queued) };
        })
        .finally(() => {
          this.#sendInFlight = false;
        });
    };

    if (this.#snapshot.ready) {
      return dispatch();
    }
    return this.waitUntilReady().then(dispatch);
  }

  /**
   * 优先一键发送至主会话（带防抖）；若旧版宿主不支持或缺少点击手势，自动降级为填充主会话输入框草稿。
   */
  sendOrDraft(text: string): Promise<MokiSendOrDraftResult> {
    const normalized = text.trim();
    if (!normalized) {
      return Promise.reject(new Error("发送内容不能为空"));
    }

    const run = (): Promise<MokiSendOrDraftResult> => {
      if (this.supportsSendMessage) {
        return this.sendMessage(normalized).then(
          (res) => {
            if (res.debounced || !res.sent) {
              return { mode: "debounced" as const, reason: res.reason };
            }
            return { mode: "sent" as const, queued: Boolean(res.queued) };
          },
          async (err) => {
            const msg = err instanceof Error ? err.message : String(err);
            const canFallback =
              this.supportsComposerDraft &&
              /gesture|unsupported|not found|not supported|不支持|Method not found/i.test(msg);
            if (canFallback) {
              await this.setComposerDraft(normalized);
              return { mode: "draft" as const };
            }
            throw err;
          }
        );
      }
      if (this.supportsComposerDraft) {
        return this.setComposerDraft(normalized).then(() => ({ mode: "draft" as const }));
      }
      return Promise.resolve({ mode: "unsupported" as const });
    };

    if (this.#snapshot.ready) {
      return run();
    }
    return this.waitUntilReady().then(run);
  }

  async saveSnapshot(
    schema: string,
    expectedRevision: number,
    snapshot: unknown
  ): Promise<{ saved: boolean; revision: number; snapshot?: unknown }> {
    await this.waitUntilReady();
    if (!this.supportsSaveSnapshot || this.#snapshot.standalone) {
      return { saved: true, revision: expectedRevision + 1, snapshot };
    }
    const result = (await this.#sendRequestRaw("ez-assistant/save-snapshot", {
      schema,
      expected_revision: expectedRevision,
      snapshot,
    })) as { saved: boolean; revision: number; snapshot?: { schema: string; value: unknown } | null };

    if (result?.saved) {
      this.#updateSnapshot({
        cardState: {
          schema,
          revision: result.revision,
          snapshot: result.snapshot ?? { schema, value: snapshot },
        },
      });
    }
    return result;
  }

  async completeInteraction(result: unknown): Promise<void> {
    await this.waitUntilReady();
    if (this.#snapshot.standalone) return;
    await this.#sendRequestRaw("ez-assistant/complete-interaction", { result });
  }

  async cancelInteraction(): Promise<void> {
    await this.waitUntilReady();
    if (this.#snapshot.standalone) return;
    await this.#sendRequestRaw("ez-assistant/cancel-interaction", {});
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    if (this.#contextTimer) {
      clearTimeout(this.#contextTimer);
      this.#contextTimer = null;
    }
    for (const [id, item] of this.#pending) {
      clearTimeout(item.timer);
      item.reject(new Error("MokiBridge disposed"));
      this.#pending.delete(id);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("message", this.#handleMessage);
      window.matchMedia?.("(prefers-color-scheme: dark)")?.removeEventListener?.(
        "change",
        this.#handleSystemTheme
      );
    }
    this.#listeners.clear();
  }

  async #flushRegisteredActions(): Promise<void> {
    if (this.#snapshot.standalone || !this.#registeredActions.length) return;
    try {
      await this.#sendRequestRaw("ez-assistant/register-actions", {
        actions: this.#registeredActions,
      });
    } catch {
      // 宿主不支持或版本不匹配时静默降级
    }
  }

  #scheduleModelContextFlush(): void {
    if (this.#contextTimer) {
      clearTimeout(this.#contextTimer);
    }
    this.#contextTimer = setTimeout(() => {
      this.#contextTimer = null;
      if (this.#disposed || !this.#pendingContext || this.#snapshot.standalone) return;
      const payload = this.#pendingContext;
      this.#pendingContext = null;
      const encoded = JSON.stringify(payload);
      if (encoded === this.#lastContextJson) return;
      if (new TextEncoder().encode(encoded).length > MAX_MODEL_CONTEXT_BYTES) return;
      this.#lastContextJson = encoded;
      void this.#sendRequestRaw("ui/update-model-context", payload as Record<string, unknown>).catch(
        () => undefined
      );
    }, MODEL_CONTEXT_DEBOUNCE_MS);
  }

  #sendRequestRaw(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (this.#disposed) {
      return Promise.reject(new Error("MokiBridge 已释放"));
    }
    const id = ++this.#seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`请求超时: ${method}`));
      }, this.#options.requestTimeoutMs);

      this.#pending.set(id, { resolve, reject, timer });
      window.parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
    });
  }

  #sendNotificationRaw(method: string, params: Record<string, unknown>): void {
    if (this.#disposed || typeof window === "undefined") return;
    window.parent.postMessage({ jsonrpc: "2.0", method, params }, "*");
  }

  #sendResponseRaw(id: string | number, result?: unknown, error?: { code: number; message: string }): void {
    if (this.#disposed || typeof window === "undefined") return;
    if (error) {
      window.parent.postMessage({ jsonrpc: "2.0", id, error }, "*");
    } else {
      window.parent.postMessage({ jsonrpc: "2.0", id, result: result ?? {} }, "*");
    }
  }

  #handleSystemTheme = (event: MediaQueryListEvent): void => {
    const nextTheme: MokiTheme = event.matches ? "dark" : "light";
    applyMokiTheme(nextTheme);
    this.#updateSnapshot({
      theme: nextTheme,
      hostContext: { ...this.#snapshot.hostContext, theme: nextTheme },
    });
  };

  #handleMessage = (event: MessageEvent): void => {
    if (this.#disposed) return;
    if (event.source !== window.parent) return;
    const msg = event.data as JsonRpcRequest | null;
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;

    // 1. 响应我方发出的请求
    if (msg.id !== undefined && !msg.method) {
      const numId = typeof msg.id === "number" ? msg.id : Number(msg.id);
      const pending = this.#pending.get(numId);
      if (!pending) return;
      this.#pending.delete(numId);
      clearTimeout(pending.timer);
      if (msg.error) {
        pending.reject(new Error(msg.error.message || "RPC 调用失败"));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    // 2. 宿主主动推送的通知
    if (msg.method === "ui/notifications/host-context-changed") {
      const nextCtx = (msg.params ?? {}) as MokiHostContext;
      const merged: MokiHostContext = {
        ...this.#snapshot.hostContext,
        ...nextCtx,
        styles: {
          ...this.#snapshot.hostContext.styles,
          ...nextCtx.styles,
          variables: {
            ...(this.#snapshot.hostContext.styles?.variables ?? {}),
            ...(nextCtx.styles?.variables ?? {}),
          },
        },
      };
      const nextTheme: MokiTheme =
        nextCtx.theme === "dark" || nextCtx.theme === "light"
          ? nextCtx.theme
          : this.#snapshot.theme;
      applyMokiTheme(nextTheme, merged.styles?.variables);
      this.#updateSnapshot({ theme: nextTheme, hostContext: merged });
      return;
    }

    if (
      msg.method === "ui/notifications/tool-input" ||
      msg.method === "ez-assistant/notifications/link-opened"
    ) {
      const args = (msg.params?.arguments ?? msg.params ?? {}) as Record<string, unknown>;
      // 每次通知生成新对象引用，保证重复点击卡片或同类参数时工作台也能触发即时刷新
      this.#updateSnapshot({ toolInput: { ...args } });
      return;
    }

    if (msg.method === "ui/notifications/tool-result") {
      const parsed = parseMcpToolPayload<Record<string, unknown>>(msg.params);
      this.#updateSnapshot({ toolResult: parsed });
      return;
    }

    if (msg.method === "ez-assistant/notifications/card-state") {
      const params = msg.params ?? {};
      this.#updateSnapshot({
        cardState: {
          snapshot: (params.snapshot as MokiCardState["snapshot"]) ?? null,
          revision: typeof params.revision === "number" ? params.revision : 0,
          schema: typeof params.schema === "string" ? params.schema : null,
        },
      });
      return;
    }

    // 3. 宿主发起的反向请求（例如语义动作执行或优雅销毁）
    if (msg.method === "ez-assistant/invoke-action" && msg.id !== undefined) {
      const name = typeof msg.params?.name === "string" ? msg.params.name : "";
      const args =
        msg.params?.arguments && typeof msg.params.arguments === "object"
          ? (msg.params.arguments as Record<string, unknown>)
          : {};
      const handler = this.#actionHandlers.get(name);
      if (!handler) {
        this.#sendResponseRaw(msg.id, { ok: false, error: `未注册的动作: ${name}` });
        return;
      }
      void Promise.resolve(handler(args))
        .then((res) => {
          this.#sendResponseRaw(msg.id!, res);
        })
        .catch((err: unknown) => {
          this.#sendResponseRaw(msg.id!, {
            ok: false,
            error: err instanceof Error ? err.message : "动作执行失败",
          });
        });
      return;
    }

    if (msg.method === "ui/resource-teardown" && msg.id !== undefined) {
      this.#sendResponseRaw(msg.id, {});
    }
  };

  #updateSnapshot(patch: Partial<MokiBridgeSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) {
      listener();
    }
  }
}
