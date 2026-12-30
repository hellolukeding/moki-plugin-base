# Moki 插件开发说明文档与工程标准规范

> 适用范围：基于本模板（`moki-plugin-base v0.4.0`）构建的所有 **Moki（原 EZ Assistant）Manifest v3 + `v0.39.0` 无头协议**插件（含右侧/居中 Modal 工作台 `kind: "app"` 与消息内交互卡片 `kind: "card"`；向下兼容 `0.38.0+` 与 v1 / v2）。
> 本文档为基于模板的 7 步实战 SOP；完整的系统规范、接口 Schema、`hot_tools` / `SecretVault` / `auth_required` 无头协议、`/plugin-bridge/v1` HTTP API、Agent 内置联动工具与企业中心发布指南请参阅 **[`docs/` 目录](./README.md#系统开发文档导航docs)**。

---

## 一、架构总览与技术选型

### 1.1 运行架构（三层解耦）

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                         Moki (EZ Assistant) 宿主                         │
│  主会话 Agent ◄── MCP stdio ──► 插件后端 (Go / Python MCP Server)         │
│       │                                │                                │
│       │ ui/update-model-context        │ resources/read (ui://...)      │
│       │ ez-assistant/invoke-action     │ tools/call                     │
│       ▼                                ▼                                │
│  沙箱代理 iframe (opaque origin, sandbox="allow-scripts", CSP 隔离)      │
│   ├── 右侧工作台 (kind: "app")   -> workbench-app.html (单文件 React)     │
│   └── 消息内卡片 (kind: "card")  -> chart-card.html    (单文件 React)     │
└─────────────────────────────────────────────────────────────────────────┘
```

### 1.2 为什么采用「React 工程开发 + 单文件 HTML 交付」

* **开发期**：使用 `Vite 6 + React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui + Recharts`，享受完整组件生态、类型检查、单元测试与本地 HMR 调试。
* **构建期**：通过 `vite-plugin-singlefile` 将每个 UI 入口的所有 JS / CSS / 图标全部内联为**单个自包含 HTML 文件**（`plugin/resources/*.html`），并同步嵌入 Go 后端 `//go:embed` 中，通过 MCP `ui://` 资源（`mimeType: "text/html;profile=mcp-app"`）交付给 Moki 沙箱。
* **运行期**：Moki 沙箱通过 `iframe.srcdoc` 渲染且处于 `opaque origin`，不依赖外部相对路径静态文件，兼容 macOS / Windows 桌面端离线运行。

### 1.3 两类 UI 入口的职责边界

| 维度 | 消息内卡片（`kind: "card"`） | 右侧工作台（`kind: "app"`） |
| :--- | :--- | :--- |
| 展示位置 | 嵌入聊天消息流中，随上下文滚动 | 固定在 Moki 右侧独立工作台面板 |
| 典型场景 | 图表摘要、检索溯源、审批预警、快速确认、启动卡 | 多 Tab 控制台、画廊、表格、编辑器、服务配置面板 |
| 尺寸管理 | 必须用 `ResizeObserver` 上报 `ui/notifications/size-changed`（宿主限高 `120~600px`） | 自适应右侧容器全高，内部独立滚动 |
| 状态持久化 | 支持 `ez-assistant/save-snapshot` 乐观锁快照（需声明 `snapshot_schema`） | 通过 MCP `tools/call` 写入 `EZ_ASSISTANT_PLUGIN_CONFIG_DIR` |
| 主会话联动 | `open-app` 展开工作台、`send-message` 一键直发、`set-composer-draft` 填草稿 | `ui/update-model-context` 同步态 + `workbenchActions` 双向操控 + `send-message` 一键直发 |

---

## 二、标准开发全流程（7 步 SOP）

### Step 1：从模板初始化与命名规范

1. 复制 `moki-plugin-base` 为新插件目录（例如 `my-analytics-plugin`）。
2. 插件 `name` 必须为小写字母、数字与连字符组成的 `kebab-case`（正则：`^[a-z0-9]+(?:-[a-z0-9]+)*$`，长度 `<= 64`）。
3. **版本单一事实源**：版本号严格采用 3 段数字 SemVer（`x.y.z`，如 `0.1.0`），并同步更新以下 3 处（前端构建时自动从 `plugin.json` 注入 `__MOKI_PLUGIN_VERSION__`）：
   * `plugin/plugin.json` → `"version"`
   * `package.json` → `"version"`
   * `server/internal/config/config.go` → `Version`
4. 同步重命名 MCP 目录、技能目录及声明：
   * `plugin/mcp/<plugin-name>/server.macos-arm64.json` 与 `server.windows-x64.json`
   * `plugin/skills/<plugin-name>/SKILL.md`
   * `server/internal/ui/embed.go` 中的 `ui://<plugin-name>/...`

### Step 2：先定协议与清单契约（Manifest First）

在写业务代码前，先在 `plugin/plugin.json` 完成声明：

* `format_version`: 面向 `0.38.0+` 的新插件统一填 **`3`**（如需兼容 `0.33.x–0.37.x` 旧客户端则保持 `2`）。
* `min_host_version`: 严格 3 段 SemVer（`format_version: 3` 要求 `>= 0.38.0`；`format_version: 2` 要求 `>= 0.33.0`）。
* v3 展示元数据：声明 `icon`（`resources/` 下 `.svg`/`.png`/`.webp`，`<= 256 KiB`）、`category`（8 大标准枚举）、`tags`（`<= 6`）、`release_notes`、`author`、`homepage`。
* `configuration`: **有右侧工作台时默认保持空数组 `[]`**（原因见第四章）。
* `ui.entries`: 逐条声明所有 `card` 与 `app` 入口：
  * `id`: 唯一标识（仅允许字母/数字/`.`/`_`/`-`，`<= 64` 字符）。
  * `input_schema`: 合法 JSON Schema Draft 2020-12 对象。
  * `kind: "card"` **必须**声明 `snapshot_schema`；`kind: "app"` **禁止**声明 `snapshot_schema` 与 `readable_snapshot_schemas`。
  * `capabilities`: 按最小权限原则声明（如 `["call-tool", "set-composer-draft"]`、`["open-app", "save-snapshot", "call-tool", "set-composer-draft"]`；注意新版 Moki 宿主对声明了 `"set-composer-draft"` 的入口会自动放行并下发 `sendMessage` 一键直发能力，同时确保兼容线上旧版网页插件中心与旧版客户端）。
  * 如需加载外部 HTTPS 图片/CDN 或直连远端接口，须在 `csp.resource_domains` / `csp.connect_domains` 显式列出完整 Origin（如 `"https://cdn.example.com"`，禁止通配符 `*`、禁止带路径）。

### Step 3：实现 MCP 后端（`server/`）

* **传输协议**：标准 `stdio` JSON-RPC 2.0，严禁向 `stdout` 打印普通日志（调试日志一律写 `stderr`，且严禁输出密钥）。
* **首屏单次 Bootstrap**：为右侧工作台提供一个聚合工具（如 `bootstrap_workbench`），一次调用返回首屏所需的业务数据与脱敏配置，避免打开工作台即连续弹出多次工具授权确认窗。
* **工具绑定卡片**：若某个工具的结果需要在聊天流里直接渲染消息卡片，在 `tools/list` 定义中添加：
  ```json
  "_meta": {
    "ui": {
      "resourceUri": "ui://<plugin-name>/chart-card"
    }
  }
  ```
* **结构化返回**：`tools/call` 同时填充 `content`（JSON 文本）和 `structuredContent`（结构化对象），方便模型阅读与前端直接消费。
* **配置落盘**：读写 `$EZ_ASSISTANT_PLUGIN_CONFIG_DIR/settings.json`（权限 `0600`），对外返回结构体只暴露 `api_key_configured: bool` 与脱敏提示，**严禁回传明文密钥**。

### Step 4：开发 React 前端 UI（`src/`）

1. 在 `src/entries/<entry-name>/` 下创建入口 `index.html`、`main.tsx` 和业务根组件。
2. 入口 `index.html` 的 `<head>` 必须包含防闪白主题兜底内联脚本（读取 `prefers-color-scheme` 写入 `document.documentElement.dataset.theme`）。
3. 业务组件统一使用模板封装好的 Hooks（`src/hooks/useMokiApp.ts`）：
   * `useMokiApp(appName)`：完成握手、主题同步、接收 `toolInput` / `toolResult` / `cardState`。
   * `useMokiModelContext(bridge, payload)`：工作台向主会话上报当前视图结构化状态。
   * `useMokiWorkbenchActions(bridge, actions, handlers)`：注册供主会话 Agent 调用的语义动作。
   * `useCardAutoSize(bridge, ready)`：消息卡片专用，自动将自然内容高度上报宿主。
4. 如新增了 UI 入口，记得同步登记到：
   * `vite.config.ts` 的 `ENTRY_MAP`
   * `scripts/build_ui.mjs` 的 `ENTRIES`
   * `server/internal/ui/embed.go` 与 `server/internal/mcp/server.go`
   * `plugin/plugin.json` 的 `ui.entries`

### Step 5：本地宿主模拟器联调（`npm run dev`）

运行 `npm run dev` 打开内置的 `HostSimulator`（位于 `src/entries/dev-playground/`，**不进入生产构建**）：

* 在同一页面内通过真实 JSON-RPC 2.0 `postMessage` 同时渲染「消息内卡片」与「右侧工作台」；
* 实时切换 **浅色 / 深色主题** 与 **宿主动态主题色（`--ez-primary`）**，验证零刷新同步；
* 实时观测卡片上报的 `size-changed` 高度变化，验证无抖动、无纵向滚动条；
* 实时查看工作台上报的 `ui/update-model-context` JSON，确认无任何密钥泄露；
* 一键触发已注册的 `workbenchActions`，验证双向操控与返回结果。

### Step 6：自动化测试与单文件契约校验

```bash
npm test      # TypeScript 类型检查 + Vitest 前端单测 + Go 后端单测
npm run build # 单文件构建 workbench-app.html 与 chart-card.html 并校验体积 < 2 MiB
npm run validate
```

### Step 7：跨平台打包与真机验证

```bash
npm run package
```

脚本会自动完成：类型检查 → React 单文件打包并同步至 Go `embed` → 前端与 Go 全量单测 → `CGO_ENABLED=0` 静态交叉编译 `macos-arm64` 与 `windows-x64` → 组装 `.zip` → 运行 `scripts/validate_plugin.py` 校验最终压缩包。
产出位于 `dist/<plugin-name>-<version>.zip`，可直接导入 Moki 进行安装与双主题实测。

---

## 三、UI 与视觉体验标准规范

### 3.1 Moki 原生双套明暗主题（强制）

禁止写死单一浅色或深色背景，必须同时维护 `:root[data-theme="light"]` 与 `:root[data-theme="dark"]` 并同步 `color-scheme`：

| 语义角色 | 浅色 (`default_light`) | 深色 (`default_dark`) | 对应 Tailwind / shadcn Token |
| :--- | :--- | :--- | :--- |
| 主背景 | `#f8f9fb` | `#141518` | `bg-background` (`--background`) |
| 卡片 / 顶栏 | `#ffffff` | `#1b1d22` | `bg-card` (`--card`) |
| 次级表面 | `#f1f3f6` | `#24272e` | `bg-secondary` / `bg-muted` |
| 侧栏表面 | `#f7f8fa` | `#101114` | `--moki-sidebar` |
| 边框 | `#e2e5eb` | `#2a2e38` | `border-border` (`--border`) |
| 主文字 | `#252932` | `#eceef2` | `text-foreground` (`--foreground`) |
| 次文字 | `#5f6673` | `#a6adb9` | `text-muted-foreground` |
| 品牌主色 | `var(--ez-primary, #10a37f)` | `var(--ez-primary, #2fc49b)` | `bg-primary` / `text-primary` |

### 3.2 shadcn/ui 与组件选型规范

* **组件目录**：统一放 `src/components/ui/`，通过 `components.json` 管理别名（`@/*`）。
* **可放心引入**：Radix UI 轻量原语（Tabs / Switch / Separator / Dialog / Accordion / Collapsible）、Lucide 图标（按需具名导入）、Recharts、Tailwind v4。
* **慎用 / 禁止引入**：
  * 严禁全量引入重型 UI 框架或巨型图库（如全量 AntD、全量 ECharts、全量 Monaco Editor、内联中文字体），避免突破单页 `2 MiB` 上限；
  * 严禁引入在运行时调用 `eval()` / `new Function()` 的模板引擎或表达式求值库。

### 3.3 消息内轻量图表卡片（`kind: "card"`）专项规范

1. **固定图表像素高度（避坑核心）**：
   * 在卡片内使用 Recharts `<ResponsiveContainer>` 时，外层容器**必须指定明确像素高度**（如 `<MetricChartView height={178} />`），严禁 `height="100%"` 依赖父容器高度，否则会与 `ResizeObserver` 产生 0 高度塌陷或高度无限撑高死循环。
2. **高度边界与无内滚动**：
   * 卡片根节点标注 `html[data-surface="card"] { overflow: hidden; }`，建议卡片总高度控制在 **`240px ~ 420px`**（Moki 宿主会对 `size-changed` 做 `120px ~ 600px` 裁剪）。
3. **图表配色遵循主题变量**：
   * 图表系列颜色统一引用 `var(--chart-1)` ~ `var(--chart-5)`，网格线用 `var(--border)`，坐标轴刻度用 `var(--muted-foreground)`，Tooltip 容器用 `bg-popover`，确保明暗切换瞬间可读。
4. **卡片交互闭环**：
   * 轻量切换操作（如切换面积/柱状/折线/占比）在卡片内完成并通过 `ez-assistant/save-snapshot` 持久化，刷新会话后保留用户视角；
   * 深度分析或复杂操作通过 `ez-assistant/open-app` 拉起右侧工作台，或通过 `bridge.sendOrDraft(text)`（优先 `ez-assistant/send-message` 一键直发主会话并内置防抖，旧宿主自动降级 `ez-assistant/set-composer-draft`）交还主会话处理；仅当需要用户手动补充编辑内容（如“我的问题：”占位或对外邮件原文）时，再显式使用 `bridge.setComposerDraft(text)`。

---

## 四、服务配置与凭据安全规范（Docker / 外部服务）

凡涉及本地 Docker 容器或任意外部 / 远端 HTTP 服务的插件，必须严格执行以下规范：

1. **配置收敛至右侧工作台**：
   * `plugin.json` 中 `configuration` 默认保持 `[]`，禁止把服务地址、端口、模型名等堆在宿主平铺配置页。
   * 所有配置项收敛到工作台「服务设置」面板，持久化写入 `$EZ_ASSISTANT_PLUGIN_CONFIG_DIR`。
2. **严禁写死运行模式与地址**：
   * 必须支持切换 **「本地 Docker」** 与 **「外部 / 托管服务（自部署或官方服务）」**；
   * 选择「外部 / 托管服务」时，**不得强依赖本机已安装或启动 Docker**；
   * 必须允许配置 `Base URL / Endpoint`；本地 Docker 模式下应允许覆盖 `Image / Registry`、映射端口与数据目录；
   * 提供「测试连通性」按钮与明确的错误引导（未配置或服务不可达时给出清晰提示并引导前往设置页，禁止静默失败）。
3. **敏感凭据 HITL 与硬隔离**：
   * API Key / Token / Secret 密码框及整个敏感区域容器**必须添加 `data-sensitive="true"`**（直接使用模板提供的 `<SensitiveInput />` 并在外层包裹 `<div data-sensitive="true">`）；
   * 宿主沙箱采集器与通用 DOM 执行器会整块跳过 `data-sensitive="true"` 区域，永不读取也不分配 Ref-ID；
   * 语义动作（如 `prefill_service_settings`）可由 Agent 预填非敏感参数（模式、URL、Docker 参数），但**必须显式拒绝任何 `api_key` / `token` / `secret` / `password` 参数**，坚持由用户 HITL 手动输入。

---

## 五、主会话双向联动规范（可读可操）

### 5.1 严格握手时序

```text
插件 iframe 加载
  ├── 0. 立即用 matchMedia 设初始 data-theme（防闪白）
  ├── 1. 发送请求  ui/initialize (带 appInfo.name & appInfo.version)
  ├── 2. 收到响应  应用 hostContext.theme / styles.variables，保存 hostCapabilities
  ├── 3. 发送通知  ui/notifications/initialized
  └── 4. 握手完成  此后才允许发起 tools/call、update-model-context、register-actions 等
```

### 5.2 能力协商与向后兼容

所有增强能力在启用前必须检查 `ui/initialize` 返回的 `hostCapabilities`（模板 `MokiBridge` 已内置）：

* `hostCapabilities.updateModelContext` → 决定是否发送 `ui/update-model-context`
* `hostCapabilities.experimental?.["ez-assistant"]?.workbenchActions` → 决定是否注册 `ez-assistant/register-actions`
* `hostCapabilities.experimental?.["ez-assistant"]?.openApp` / `sendMessage`（或标准 `hostCapabilities.message`）/ `setComposerDraft` / `saveSnapshot` → 按需启用卡片与工作台主会话联动能力（`ez-assistant/send-message` 必须在用户真实点击/回车事件内同步发出，且前端需做防抖并静默兼容 `{ sent: false, debounced: true, reason }`）

### 5.3 主动状态同步（`ui/update-model-context`）

* **触发时机**：Tab 切换、筛选检索变更、条目选中、表单关键草稿变更、服务状态刷新。
* **载荷约束**：防抖 `250ms`、同内容去重、单次 UTF-8 字节数严格 `< 64 KiB`。
* **上报内容**：优先暴露 DOM 上不可见但业务必需的内部标识（如 `active_tab`、`record_id`、`kb_id`、`search_query`、`service_mode`、`service_base_url`）。
* **安全红线**：**严禁包含任何密钥、Token、Cookie、JWT 原文**，鉴权状态一律只报布尔值 `api_key_configured: true | false`。

### 5.4 声明语义操控动作（`workbenchActions`）

* 单工作台最多注册 **32 个**高内聚动作，动作名简明蛇形命名（如 `switch_tab`、`filter_records`、`select_record`）。
* 每个动作执行完毕必须返回 `{ ok: boolean, state?: object, error?: string }` 并驱动组件刷新 `modelContext`。
* **高危护栏**：凡涉及写入/覆盖持久化配置、删除远端数据、外发外部消息、消耗付费额度/积分的动作，**必须显式声明 `destructive: true`**，触发 Moki 宿主二次确认。

### 5.5 通用 DOM 识别与无障碍规范

* 所有**纯图标按钮**必须提供 `aria-label` 与 `title`；
* 所有 **Tab** 必须维护 `role="tab"` 与 `aria-selected`（模板 Radix `Tabs` 自动维护）；
* 所有 **筛选 Chip / 模式切换按钮 / 列表选中项** 必须同步维护 `aria-pressed`。

---

## 六、Moki 沙箱安全红线与避坑清单

以下规则已固化在 `scripts/validate_plugin.py` 中，违反将直接阻断打包：

| 检查项 | 规则与限制 | 正确做法 |
| :--- | :--- | :--- |
| 单页 HTML 体积 | 严格 **`< 2 MiB`**（建议卡片 `< 900 KiB`，工作台 `< 1.2 MiB`） | Tree-shaking 按需引入、禁止大字体/全量重库 |
| 外部相对路径资源 | 禁止 `<script src="./...">`、`<link href="./...">` | 使用 `vite-plugin-singlefile` 全量内联 |
| 禁用危险弹窗与执行 API | 严禁 `window.alert` / `confirm` / `prompt`、`eval()`、`new Function`、`document.write` | 使用 React 受控弹窗 / 状态横幅 |
| XSS 防护 | 严禁 `dangerouslySetInnerHTML` 与原始 `.innerHTML =` | 全程使用 React JSX 声明式渲染 |
| 浏览器存储与路由 | 严禁 `localStorage` / `sessionStorage` / `IndexedDB` / `BrowserRouter` | 状态切换用 React State / `MemoryRouter`；持久化走 MCP `tools/call` |
| 禁止顶层导航与原生提交 | 沙箱二次 `load` 会直接销毁实例；CSP 为 `form-action 'none'` | 表单用 `onSubmit` + `e.preventDefault()`；外链走宿主扩展 |

---

## 七、发版升级与交付自检 Checklist

每次发版或基于本模板交付新插件前，必须逐项确认并全部通过：

- [ ] **版本号四方一致**：`plugin/plugin.json`、`package.json`、`server/internal/config/config.go` 与构建后 HTML 中的 `appInfo.version` 完全一致，且符合 3 段 SemVer（`x.y.z`）。
- [ ] **双主题零刷新验证**：在 `npm run dev` 模拟器及 Moki 真机中切换浅色/深色主题，工作台与图表卡片无闪白、文字与图表对比度清晰。
- [ ] **卡片高度与联动验证**：消息内图表卡片无纵向滚动条、高度自适应平滑，切换图表形态后刷新不丢失快照，「工作台详情」「追问分析」正常联动。
- [ ] **配置、敏感区与 `v0.39.0` 无头协议验证（`MKI-005`）**：`plugin.json` 的 `configuration` 为 `[]`；本地 Docker 与外部服务模式可自由切换；敏感输入框均具备 `data-sensitive="true"`；MCP 服务端已声明 `capabilities.experimental["ez-assistant"].setup`（含 `hot_tools`）、`secret_ref_fields`（`*_ref` 零明文注入 + 拒绝未解析 `sec_ref_*`）与结构化 `auth_required`；后端日志与响应零明文密钥泄露。
- [ ] **全量自动化验证通过**：
  - `npm test`（`tsc --noEmit` + `vitest run` + `go test ./...`）全部绿灯；
  - `npm run package` 一次性跑通并输出 `[OK]`。
- [ ] **`.zip` 产物结构核验**（可用 `unzip -l dist/<name>-<ver>.zip` 检查）：
  - 压缩包根目录**直接包含 `plugin.json`**（严禁外包一层父目录）；
  - 顶层仅包含允许目录：`plugin.json`、`skills/`、`mcp/`、`runtimes/`、`resources/`、`licenses/`；
  - 不包含 `.DS_Store`、`.gitkeep`、符号链接、`node_modules/` 或构建缓存；
  - 每个声明的 `platforms` 均有对应的 `mcp/<name>/server.<os>-<arch>.json` 与 `runtimes/<os>-<arch>/` 可执行产物。
