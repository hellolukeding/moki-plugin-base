# 07. 沙箱安全模型、避坑指南与发版验收清单

本文档整理 Moki 沙箱的底层安全策略、前端与后端开发中的高频避坑项，以及发版交付前必须逐条核验的完整自检清单。

---

## 1. Moki UI 沙箱安全模型

Moki 桌面端通过固定代理 `/ui/sandbox-proxy` 渲染所有插件 UI（`card` 与 `app`）：
- **Opaque Origin 强隔离**：代理页响应头强制 `sandbox allow-scripts`（**不含 `allow-same-origin`**），确保插件页面无法访问宿主 DOM、Cookie、IndexedDB 或主应用凭证。
- **默认基线 CSP 上界**（每份插件 HTML 注入的前置 `<meta>` 会进一步按 `plugin.json#/ui/entries[]/csp` 收紧）：
  ```text
  sandbox allow-scripts;
  default-src 'none';
  script-src 'unsafe-inline' https:;
  style-src 'unsafe-inline' https:;
  img-src data: blob: https:;
  media-src data: blob: https:;
  font-src data: https:;
  connect-src https: wss:;
  frame-src blob: data: https:;
  object-src 'none';
  base-uri https:;
  form-action 'none';
  ```
- **硬件权限默认全禁**：`camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-write 'none'`。
- **单次加载锁定**：沙箱监测到 iframe 发生二次 `load`（页面跳走或刷新）会直接销毁当前页面实例并报“页面已导航，请重新加载”。

---

## 2. 禁用 API 与合规替代方案速查

| 禁止用法 | 失败原因 | 正确替代方案 |
| --- | --- | --- |
| `window.alert` / `confirm` / `prompt` | 沙箱直接拦截静默失效 | 使用 React 受控弹窗、Dialog 或页内状态横幅 |
| `eval()` / `new Function()` | 被 CSP 拒绝并被校验脚本拦截 | 避免运行时动态编译表达式的库 |
| `document.write()` / `dangerouslySetInnerHTML` / `.innerHTML =` | XSS 风险，校验脚本直接阻断 | 全程使用 React JSX 声明式渲染 |
| `localStorage` / `sessionStorage` / `IndexedDB` | Opaque origin 沙箱下抛出 `SecurityError` 或不可用 | 视图临时态用 React State；持久化配置/数据走 MCP `tools/call` 落盘；卡片态走 `ez-assistant/save-snapshot` |
| `<script src="./...">` / `<link href="./...">` | `srcdoc` + opaque origin 无相对路径基准 | 使用 `vite-plugin-singlefile` 将所有 JS/CSS 全量内联 |
| `BrowserRouter` / `window.location.href = ...` | 修改 URL 或导航会触发沙箱销毁实例 | 使用 React Tab State 或 `MemoryRouter` |
| 原生 `<form action="...">` 提交 | CSP `form-action 'none'` 直接阻断 | 使用 `<form onSubmit={(e) => { e.preventDefault(); ... }}>` |
| 原生 `<a download>` 导出或 `<input type="file">` 跨域限制 | 沙箱环境可能受限 | 优先使用宿主扩展 `ez-assistant/save-file` 与 `ez-assistant/pick-files`（单文件 `<= 32 MiB`） |

---

## 3. 凭据安全与敏感区硬隔离铁律

1. **前端 DOM 隔离**：
   - 所有密码框、API Key / Token / Secret 输入域、凭据粘贴区、含密钥前缀的状态徽章容器，**必须标注 `data-sensitive="true"`**（本模板直接复用 `<SensitiveInput />` 并在外层包裹 `<div data-sensitive="true">`）。
   - 宿主沙箱 DOM 采集器与执行器（`proxy.js`）会整块跳过 `[data-sensitive]` 子树，确保凭据永不进入 `read_ui_app_context` 快照，也永不被 `act_ui_app` 读取或改写。
2. **语义动作防注入**：
   - 预填设置的 `workbenchActions` 只能接收非敏感字段（`mode`、`base_url`、`docker_image`、`docker_port`、`data_dir`），**必须显式拒绝任何 `api_key` / `token` / `secret` / `password` 字段**，强制由用户 HITL 手动填入密码框。
3. **`model_context` 脱敏**：
   - `ui/update-model-context` 严禁包含任何密钥、Token、Cookie、JWT 原文，仅允许上报布尔型配置状态（如 `api_key_configured: true`）。
4. **后端落盘与日志脱敏**：
   - 配置文件写入 `$EZ_ASSISTANT_PLUGIN_CONFIG_DIR/settings.json` 并设权限 `0600`；
   - `tools/call` 返回与 `stderr` 日志中严禁打印明文密钥及 `EZ_ASSISTANT_PLUGIN_BRIDGE_TOKEN`。
5. **无头凭据与 `SecretVault` 零明文铁律（Moki `0.39.0+`）**：
   - 严禁在插件源码、配置默认值或测试样例以外的运行时回退中硬编码默认账号、密码或 API Key；
   - 配置写入工具须支持 `*_ref` + `secret_ref_fields` 映射，并防御性拒绝任何未被宿主解析的原始 `sec_ref_*` 字符串；
   - 严禁通过 SEP-1036 `elicitation(form)` 表单收集敏感凭据字段（宿主会硬拦截），凭据采集必须统一走 `request_credential` 安全卡片或工作台 `data-sensitive="true"` 密码框；
   - OAuth 授权链接与回调须遵守 loopback 绑定与防 SSRF 校验，绝不把未校验外部 URL 当作本地回调地址。

---

## 4. 高频踩坑与排查 FAQ

### Q1：消息卡片里的图表高度不断抖动、无限增高或塌陷为 0？
- **原因**：Recharts `<ResponsiveContainer height="100%">` 依赖父容器高度，而 `ResizeObserver` 又把父容器高度上报给宿主 `ui/notifications/size-changed`，形成反馈死循环。
- **解法**：卡片图表外层**必须固定像素高度**（如 `<MetricChartView height={178} />`），并确保卡片根节点 `html[data-surface="card"] { overflow: hidden; }`。

### Q2：调用 `ez-assistant/send-message` 报错「一键发送仅允许由用户在工作台内点击触发」？
- **原因**：在按钮 `onClick` 里先执行了异步 `await`（例如先调 `tools/call` 再调 `sendMessage`），导致微任务恢复时浏览器瞬时用户激活手势已失效，或在 `useEffect` / 定时器里自动调用。
- **解法**：必须在真实点击/回车事件处理器中**同步**调用 `bridge.sendOrDraft(text)`（本模板 `MokiBridge.sendMessage` 在已就绪时会同步执行 `postMessage`）。

### Q3：连续快速点击“发送给主会话”返回 `{ sent: false, debounced: true, reason }`？
- **说明**：这是 Moki 宿主的三级防抖护栏（单飞锁 / 800ms 冷却 / 2000ms 同文去重），**不是错误**。前端不应弹出报错提示，直接静默忽略或给按钮做短暂 loading/disabled 即可。

### Q4：上传插件包提示 `ICON_SVG_UNSAFE`？
- **原因**：设计工具（Figma / Illustrator / Inkscape）导出的 SVG 有时会带 `<!DOCTYPE>`、`<foreignObject>`、`<animate>`、`data:image/...` 内嵌位图或外部 `xlink:href`。
- **解法**：清理 SVG 为纯静态矢量路径（推荐 SVGO 优化），仅保留内部 `#id` 渐变引用；若含复杂光栅效果，改用 `512×512` 以内的 `.webp` 或 `.png`（`<= 256 KiB`）。

### Q5：Windows 打包后 macOS / Linux 提示 `MCP_BINARY_NOT_EXECUTABLE`？
- **原因**：在 Windows 文件系统上直接打包 `.zip` 容易丢失 Unix 可执行位（`0755`）。
- **解法**：在 macOS / Linux CI 中构建并对 `runtimes/macos-*/*`、`runtimes/linux-*/*` 执行 `chmod +x`；或使用 Python `zipfile.ZipInfo.external_attr = 0o755 << 16` 显式写入权限位。

### Q6：在 Moki 插件市场更新本地上传过的同名插件报 `source_conflict`？
- **说明**：这是 Moki 防止跨来源静默覆盖凭据的安全保护。桌面端会弹出明确确认框，确认切换后将原子切到企业市场来源并重置旧来源 `configuration` 参数。

---

## 5. 发版交付前终极自检清单

在提交发布包给企业中心或开源用户前，请逐项勾选确认：

- [ ] **清单与版本同步**：`format_version: 3`、`min_host_version >= 0.38.0`，`plugin/plugin.json`、`package.json`、`server/internal/config/config.go` 与编译后 HTML 的 `appInfo.version` 四方严格一致且为 3 段 SemVer（`x.y.z`）。
- [ ] **元数据完备**：已填写 `icon`（`<= 256 KiB` 且通过安全校验）、`category`（8 选 1）、`tags`（<= 6）、`release_notes`、`author`、`homepage`。
- [ ] **双主题与视觉验收**：在 `npm run dev` 模拟器及 Moki 真机中切换浅色/深色主题，工作台、图表卡片与图标均无闪白、无低对比度文字。
- [ ] **卡片与主会话联动**：卡片高度平滑无纵向滚动条，刷新后快照保留；展开工作台、一键直发（含防抖）与 `read_ui_app_context` / `act_ui_app` 均验证正常。
- [ ] **配置与无头凭据安全（`v0.39.0` / `MKI-005`）**：`plugin.json#/configuration` 为 `[]`；本地 Docker 与外部托管模式可自由切换且外部模式不依赖 Docker；全部敏感输入域标注 `data-sensitive="true"`；MCP 服务端已声明 `capabilities.experimental["ez-assistant"].setup`（含 `hot_tools` `<= 5`）、`secret_ref_fields`、`*_ref` 防御性拒绝未解析 `sec_ref_*`、以及缺凭据/401/403 时返回结构化 `auth_required`；日志与响应零明文密钥。
- [ ] **订阅 / 哨兵载荷精简（如适用）**：推送至助理订阅的每条事件仅包含关键结构化字段与简短摘录（`<= 400` 字），不含完整 HTML 正文或冗长原始头部。
- [ ] **自动化测试与双校验全绿**：
  - `npm test`（`tsc` + `vitest` + `go test ./...`）全部通过；
  - `npm run package` 通过 `scripts/validate_plugin.py` **及** `scripts/moki-plugin.mjs validate` 零错误（建议同步跑 `moki-plugin-vetter` 核验 `MKI-001`–`MKI-005`）。
- [ ] **归档结构核验**（`unzip -l dist/<name>-<ver>.zip`）：
  - 根目录直接包含 `plugin.json`（无外层冗余目录）；
  - 顶层仅含白名单项，无 `.DS_Store`、`.gitkeep`、符号链接或构建缓存；
  - 每个声明的 `platforms` 均有对应 `server.<os>-<arch>.json` 与具备可执行权限的运行时二进制。
