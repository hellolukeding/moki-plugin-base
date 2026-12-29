# 03. MCP Apps UI 协议与宿主双向接口参考

Moki 的插件界面（`kind: "card"` 与 `kind: "app"`）运行在 **opaque origin 沙箱代理 iframe**（`/ui/sandbox-proxy`）内，通过 `window.parent.postMessage` 使用 **JSON-RPC 2.0** 与宿主通信。

本文档列出 Moki 桌面端宿主实现（`AppPageConnection` + `AppLinkEndpoint` + `nativeFileBridge` + `ui_sandbox/proxy.js`）支持的所有标准与扩展协议方法、数据结构、限制与最佳实践。

---

## 1. 连接建立与严格握手时序

```text
插件页面 (iframe)                                      Moki 宿主 (AppPageConnection)
    │                                                              │
    ├─ 0. <head> 同步脚本读取 prefers-color-scheme 设置 data-theme   │
    │                                                              │
    ├────────────── 1. Request: ui/initialize ────────────────────►│
    │   { protocolVersion, appInfo: { name, version },             │
    │     appCapabilities: {} }                                    │
    │                                                              │
    │◄───────────── 2. Response: InitializeResult ─────────────────┤
    │   { hostInfo, hostCapabilities, hostContext }                │
    │                                                              │
    ├─ 3. 应用 hostContext.theme 与 styles.variables               │
    │                                                              │
    ├────────────── 4. Notification: ui/notifications/initialized ►│
    │                                                              │
    │◄───────────── 5. 宿主按需推送初始化数据 ──────────────────────┤
    │   - ui/notifications/tool-input                              │
    │   - ui/notifications/tool-result                             │
    │   - ez-assistant/notifications/card-state (仅 card)           │
    │   - ez-assistant/notifications/link-opened (若由链接拉起)      │
    │                                                              │
    │◄═════════════ 6. 业务通信阶段（双向 JSON-RPC 2.0）════════════►│
```

> **红线**：握手超时时间为 **12 秒**；在收到 `ui/initialize` 响应并发送 `ui/notifications/initialized` **之前**，禁止发送任何 `tools/call` 或 `ez-assistant/*` 请求，否则宿主会直接拒绝（`应用未连接`）。

### 1.1 `ui/initialize` 返回的 `hostCapabilities`

前端必须按能力协商启用增强功能，确保在旧版宿主上零报错降级：

```json
{
  "serverTools": {},
  "updateModelContext": { "text": {}, "image": {} },
  "message": { "text": {} },
  "experimental": {
    "ez-assistant": {
      "cardState": { "version": 1 },
      "saveSnapshot": { "version": 1 },
      "cardInteraction": { "version": 1 },
      "workbenchActions": { "version": 1 },
      "openApp": { "version": 1 },
      "postMessage": { "version": 1 },
      "setComposerDraft": { "version": 1 },
      "sendMessage": { "version": 1 },
      "pickFiles": { "version": 1 },
      "saveFile": { "version": 1 }
    }
  }
}
```

---

## 2. 主题同步规范（双套明暗色板）

`hostContext` 包含 `theme`（`"light"` | `"dark"`）以及 `styles.variables`（宿主当前强调色等 CSS 变量，如 `--ez-primary`）。当用户在 Moki 设置中切换外观时，宿主会实时推送通知：

```json
{
  "jsonrpc": "2.0",
  "method": "ui/notifications/host-context-changed",
  "params": {
    "theme": "dark",
    "styles": {
      "variables": {
        "--ez-primary": "#2fc49b"
      }
    }
  }
}
```

插件必须同时提供 `:root[data-theme="light"]` 与 `:root[data-theme="dark"]` 两套变量，并同步设置 `color-scheme: light | dark`：

| 语义角色 | `default_light` | `default_dark` | 模板 CSS Token |
| --- | --- | --- | --- |
| 主背景 | `#f8f9fb` | `#141518` | `--background` (`bg-background`) |
| 卡片 / 顶栏 | `#ffffff` | `#1b1d22` | `--card` (`bg-card`) |
| 次级表面 | `#f1f3f6` | `#24272e` | `--secondary` / `--muted` |
| 侧栏表面 | `#f7f8fa` | `#101114` | `--moki-sidebar` |
| 边框 | `#e2e5eb` | `#2a2e38` | `--border` (`border-border`) |
| 主文字 | `#252932` | `#eceef2` | `--foreground` (`text-foreground`) |
| 次文字 | `#5f6673` | `#a6adb9` | `--muted-foreground` |
| 强调色 | `var(--ez-primary, #10a37f)` | `var(--ez-primary, #2fc49b)` | `--primary` |

---

## 3. 宿主 → 插件：推送通知与反向请求全表

### 3.1 通知（Notification，无需回复）

| Method | 触发时机 | `params` 结构 |
| --- | --- | --- |
| `ui/notifications/host-context-changed` | 用户切换明暗主题、强调色等上下文 | `{ theme?: "light" \| "dark", styles?: { variables?: Record<string, string> } }` |
| `ui/notifications/tool-input` | 宿主向卡片/工作台传入打开参数或工具入参 | `{ arguments: Record<string, unknown> }` |
| `ui/notifications/tool-result` | MCP 工具绑定渲染卡片时推送工具返回结果 | `{ content: [...], structuredContent?: Record<string, unknown>, isError?: boolean }` |
| `ez-assistant/notifications/card-state` | 卡片挂载完成后下发当前持久化快照 | `{ snapshot: { schema: string, value: unknown } \| null, revision: number, schema: string \| null }` |
| `ez-assistant/notifications/link-opened` | 工作台被另一个页面通过 `open-app` 拉起/重新聚焦 | `{ handle: string, arguments: Record<string, unknown> }` |
| `ez-assistant/notifications/link-message` | 关联对端调用 `ez-assistant/post-message` | `{ handle: string, payload: unknown }` |
| `ez-assistant/notifications/link-closed` | 关联对端页面关闭或释放 | `{ handle: string }` |

### 3.2 反向请求（Host Request，插件须返回 JSON-RPC Response）

| Method | 用途 | `params` | 期望返回 `result` |
| --- | --- | --- | --- |
| `ez-assistant/invoke-action` | 主会话 Agent 通过 `act_ui_app(app_action=...)` 调用插件声明的语义动作 | `{ name: string, arguments: Record<string, unknown> }` | `{ ok: boolean, state?: Record<string, unknown>, error?: string }`（超时 `4500ms`） |
| `ui/resource-teardown` | 页面即将关闭时的优雅清理通知 | `{}` | `{}`（宿主最多等待 `300ms`） |

> 注：`ez-assistant/inspect-page` 与 `ez-assistant/act-page` 由 Moki 沙箱代理脚本（`proxy.js`）透明接管并采集/操作 DOM，插件业务代码无需手动处理这两个方法。

---

## 4. 插件 → 宿主：请求与通知接口大全

### 4.1 调用 MCP 后端工具：`tools/call`
- **前提**：`capabilities` 声明 `"call-tool"`，且 `hostCapabilities.serverTools` 存在。
- **请求**：
  ```json
  { "name": "bootstrap_workbench", "arguments": { "limit": 20 } }
  ```
- **返回**：标准 MCP `CallToolResult`（`{ content: [...], structuredContent?: {...}, isError?: boolean }`）。
- **最佳实践**：右侧工作台首屏初始化务必聚合为**单次 bootstrap 工具调用**，避免打开工作台即连续弹出多次工具授权确认窗。

### 4.2 卡片高度自适应：`ui/notifications/size-changed`（Notification）
- **适用**：`kind: "card"` 消息内卡片。
- **参数**：`{ "height": 320, "width": 560 }`（`width` 可选）。
- **宿主约束**：
  - 宿主将高度裁剪在 **`120px ~ 600px`** 区间内；
  - 卡片重新挂载时宿主设有 **`350ms` 稳定窗口**，防止骨架屏占位高度引发页面骤缩抖动；
  - **图表卡片避坑**：使用 Recharts / SVG 图表时，外层容器必须设置**明确固定像素高度**（如 `height={178}`），禁止 `height="100%"` 防止与 `ResizeObserver` 产生无限撑高死循环。

### 4.3 主动同步工作台上下文：`ui/update-model-context`
- **前提**：`hostCapabilities.updateModelContext` 存在。
- **请求**：
  ```json
  {
    "content": [
      { "type": "text", "text": "当前位于「记录列表」Tab，已选中记录 rec-001，筛选词：华东" }
    ],
    "structuredContent": {
      "active_tab": "records",
      "selected_record_id": "rec-001",
      "search_query": "华东",
      "service_mode": "external",
      "api_key_configured": true
    }
  }
  ```
- **约束与红线**：
  - 宿主侧节流 **`350ms`**，前端建议防抖 `250ms` 并做 JSON 同内容去重；
  - 单次载荷 UTF-8 字节数严格 **`<= 64 KiB`**（超出直接报错）；
  - **严禁上报任何 API Key、Token、密码、Cookie、JWT 原文**，鉴权状态仅上报布尔值（如 `api_key_configured: true`）。

### 4.4 注册语义操控动作：`ez-assistant/register-actions`
- **前提**：`hostCapabilities.experimental?.["ez-assistant"]?.workbenchActions` 存在。
- **请求**：
  ```json
  {
    "actions": [
      {
        "name": "switch_tab",
        "description": "切换工作台标签页（overview / records / settings）",
        "input_schema": {
          "type": "object",
          "required": ["tab"],
          "properties": {
            "tab": { "type": "string", "enum": ["overview", "records", "settings"] }
          }
        },
        "destructive": false
      },
      {
        "name": "save_service_settings",
        "description": "保存并覆盖当前服务配置（高危写入，触发宿主确认）",
        "input_schema": { "type": "object" },
        "destructive": true
      }
    ]
  }
  ```
- **返回**：`{ "registered": 2 }`
- **约束**：
  - 单个工作台最多注册 **32 个**动作，动作名最长 `64` 字符，描述最长 `256` 字符；
  - 凡涉及外发消息、写入/删除远端或持久化数据、消耗积分/配额、开启自动托管的动作，**必须标注 `destructive: true`**，触发 Moki 二次确认护栏；
  - 表单预填类动作**禁止接收明文密钥参数**，密钥必须由用户在 `data-sensitive="true"` 密码框内 HITL 亲自输入。

### 4.5 一键直发主会话：`ez-assistant/send-message` 与标准 `ui/message`
- **前提**：`capabilities` 声明 `"set-composer-draft"`（推荐，新旧兼容）或 `"send-message"`，且握手探测到 `hostCapabilities.experimental?.["ez-assistant"]?.sendMessage` 或 `hostCapabilities.message`。
- **请求**：
  - Moki 扩展：`ez-assistant/send-message`，参数 `{ "text": "请深入分析华东区 Q4 营收波动原因" }`（UTF-8 `<= 64 KiB`）；
  - 标准兼容：`ui/message`，参数 `{ "role": "user", "content": [{ "type": "text", "text": "..." }] }`。
- **返回**：
  ```json
  { "sent": true, "queued": false }
  ```
  或触发宿主三级防抖时返回（**非错误，前端静默忽略或轻提示即可**）：
  ```json
  { "sent": false, "debounced": true, "reason": "in_flight" | "cooldown" | "duplicate" }
  ```
- **安全与手势铁律**：
  - **必须由用户真实点击或键盘回车同步触发**（不可在 `useEffect` / 定时器 / `await` 之后延迟发出），否则沙箱代理判定无有效手势而拒绝；
  - 宿主内置三级防抖：单飞锁（`in_flight`）、**800ms 冷却**（`cooldown`）、**2000ms 同文去重**（`duplicate`）；
  - 推荐直接调用模板封装的 `bridge.sendOrDraft(text)`：支持时直发，旧版宿主自动降级为 `ez-assistant/set-composer-draft`。

### 4.6 填充主会话输入框草稿：`ez-assistant/set-composer-draft`
- **前提**：`capabilities` 声明 `"set-composer-draft"`。
- **请求**：`{ "text": "草稿文本..." }`（非空，`<= 64 KiB`）。
- **返回**：`{ "filled": true }`
- **适用场景**：需要用户继续手动补充或确认后再发出的内容（例如带占位符的提示词、对外邮件草稿）。

### 4.7 展开/聚焦应用与页间通信：`ez-assistant/open-app` & `ez-assistant/post-message`
- **前提**：`capabilities` 分别声明 `"open-app"` / `"post-message"`。
- **展开插件工作台请求**：
  ```json
  {
    "target": { "type": "plugin", "name": "moki-plugin-base", "entry_id": "workbench-app" },
    "arguments": { "tab": "records", "record_id": "rec-001" },
    "instance_key": "default"
  }
  ```
- **返回**：`{ "handle": "<uuid>" }`（目标页面同时收到 `ez-assistant/notifications/link-opened`）。
- **页间定向发消息**（`ez-assistant/post-message`）：
  ```json
  { "handle": "<uuid>", "payload": { "action": "highlight", "id": "rec-001" } }
  ```
  - 单页最多维护 **32 条**活跃关联；单条 `payload` 上限 **`128 KiB`**。

### 4.8 卡片状态持久化快照：`ez-assistant/save-snapshot`
- **前提**：仅 `kind: "card"` 且清单声明了 `snapshot_schema`、`capabilities` 含 `"save-snapshot"`。
- **请求**（乐观锁 CAS）：
  ```json
  {
    "schema": "moki_base_chart_card_v1",
    "expected_revision": 0,
    "snapshot": { "chart_type": "bar", "metric_key": "revenue" }
  }
  ```
- **返回**：`{ "saved": true, "revision": 1, "snapshot": { "schema": "...", "value": { ... } } }`（若并发冲突则返回 `saved: false` 及最新 `revision`）。

### 4.9 HITL 卡片交互完成 / 取消：`ez-assistant/complete-interaction` & `ez-assistant/cancel-interaction`
- **适用场景**：当 Agent 调用 `publish_card(..., wait_for_result: true)` 发布一张需用户操作的卡片（如扫码登录、多选确认、审批表单）并挂起当前 Run 时，`hostCapabilities.experimental?.["ez-assistant"]?.cardInteraction` 为可用。
- **完成交互**：
  ```json
  { "result": { "approved": true, "selected_account": "user@example.com" } }
  ```
  宿主唤醒挂起的 `publish_card` 工具并将 `result` 交还 Agent 继续同一轮推理循环。
- **取消交互**：`ez-assistant/cancel-interaction`，参数 `{}`。

### 4.10 原生文件选择与导出保存：`ez-assistant/pick-files` & `ez-assistant/save-file`
- **前提**：`hostCapabilities.experimental?.["ez-assistant"]?.pickFiles` / `saveFile` 存在（默认对沙箱插件页面开放，突破沙箱内原生下载与文件选择限制）。
- **`ez-assistant/pick-files`**：
  - 请求：`{ "accept": ".csv,.xlsx,.png", "multiple": true }`
  - 返回：`{ "files": [{ "name": "data.csv", "size": 1024, "type": "text/csv", "content_base64": "..." }] }`
  - 限制：单文件 **`<= 32 MiB`**。
- **`ez-assistant/save-file`**：
  - 请求（`content_base64` 与 `text` 二选一）：
    ```json
    { "filename": "report.csv", "mime_type": "text/csv;charset=utf-8", "text": "col1,col2\n1,2\n" }
    ```
  - 返回：`{ "saved": true, "filename": "report.csv" }`
  - 限制：单文件 **`<= 32 MiB`**。

---

## 5. 通用 DOM 感知与敏感区硬隔离规范

即使插件尚未注册语义动作，Moki 沙箱代理也支持在用户允许的权限下（`仅可读` / `可读可操`）采集结构化 DOM 快照并分配短期 Ref-ID（`e1`、`e2`...）供 Agent 通过 `read_ui_app_context` 和 `act_ui_app` 交互。

为确保精准识别与零凭据泄露，前端 HTML/JSX 必须遵守：

1. **敏感区硬隔离（强制）**：
   - 所有密码框、API Key / Token / Secret 输入域、凭据粘贴区、含密钥前缀的状态徽章容器，**必须添加 `data-sensitive="true"`**；
   - 沙箱代理在采集与执行 DOM 步骤时会通过 `el.closest('[data-sensitive]')` 整块跳过，永不读取值也不分配 Ref-ID。
2. **语义与无障碍标注**：
   - 所有纯图标按钮必须提供 `aria-label` 与 `title`；
   - Tab 项维护 `role="tab"` 与 `aria-selected`；
   - 筛选 Chip、模式切换按钮、列表选中项维护 `aria-pressed`。

---

## 6. 本模板前端桥接层与 Hooks 速查

本模板已在 [`src/lib/moki-bridge.ts`](../src/lib/moki-bridge.ts) 与 [`src/hooks/useMokiApp.ts`](../src/hooks/useMokiApp.ts) 中提供零依赖、全类型的完整封装：

| Hook / 方法 | 用途 |
| --- | --- |
| `useMokiApp(appName)` | 自动完成握手、主题与样式变量实时同步，返回 `{ bridge, ready, standalone, theme, capabilities, toolInput, toolResult, cardState, error }` |
| `useMokiModelContext(bridge, payload)` | 自动在 `payload` 变化时防抖（`250ms`）+ 去重上报 `ui/update-model-context` |
| `useMokiWorkbenchActions(bridge, actions, handlers)` | 自动注册语义动作并绑定 `ez-assistant/invoke-action` 回调 |
| `useCardAutoSize(bridge, ready)` | 消息卡片专用，`ResizeObserver` 自动防抖上报 `ui/notifications/size-changed` |
| `bridge.callTool<T>(name, args)` | 握手就绪后调用插件 MCP 工具并自动解包 `structuredContent` / JSON 文本 |
| `bridge.sendOrDraft(text)` | 用户点击手势内优先直发主会话（内置三层防抖），旧宿主自动降级为填草稿 |
| `bridge.openApp(entryId, args, pluginName?)` | 从卡片展开或聚焦工作台 |
| `bridge.saveSnapshot(schema, rev, value)` | 乐观锁保存卡片状态快照 |
| `bridge.completeInteraction(result)` / `cancelInteraction()` | 完成或取消 HITL 挂起卡片交互 |
