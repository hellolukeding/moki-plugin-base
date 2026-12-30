# moki-plugin-base

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Moki Manifest](https://img.shields.io/badge/Moki%20Manifest-v3-10a37f.svg)](./docs/02-manifest-and-packaging-spec.md)
[![Min Host](https://img.shields.io/badge/Moki%20Host-%3E%3D%200.38.0%20%7C%20v0.39.0%20Headless-6366f1.svg)](./docs/04-mcp-server-and-bridge-api.md)
[![Stack](https://img.shields.io/badge/Stack-React%2019%20%2B%20Go%20MCP-0ea5e9.svg)](#技术栈与核心特性)

**Moki（原 EZ Assistant）官方风格插件开发基础模板与系统化开发规范文档库。**

本仓库既是可直接 `clone` 使用的 **Manifest v3 全栈插件脚手架**（Vite 6 + React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui + Recharts + `vite-plugin-singlefile` + Go 零依赖静态交叉编译 MCP Server），也是一份覆盖清单规范、MCP Apps UI 协议、本机回调桥 HTTP API、Agent 内置工具联动、官方零依赖校验发布 CLI 与沙箱安全红线的**完整 Moki 插件开发权威手册**。

---

## 系统开发文档导航（`docs/`）

无论你是开发纯 Skill 插件、轻量消息卡片，还是带 Docker/外部服务与右侧工作台的全栈插件，均可按需查阅以下 7 份系统文档：

| 文档 | 核心内容 |
| --- | --- |
| **[01. 架构总览与插件生命周期](./docs/01-architecture-and-lifecycle.md)** | 双进程拓扑、四大能力形态、运行期目录与 Host 注入环境变量、跨来源切换（`source_conflict`）与 MCP 自动热刷新 |
| **[02. Manifest v3 清单、图标资产与打包规范](./docs/02-manifest-and-packaging-spec.md)** | `format_version` v1/v2/v3 兼容矩阵、压缩包白名单与体量红线、`plugin.json` 全量字段、8 大分类枚举、图标与 SVG 静态安全规范、Skill/MCP/UI 声明细则 |
| **[03. MCP Apps UI 协议与宿主双向接口参考](./docs/03-mcp-apps-ui-protocol.md)** | 严格握手时序、双套明暗主题色板、`tools/call`、`size-changed`、`ui/update-model-context`、`workbenchActions`、`send-message` 三级防抖、`open-app`/`post-message`、`save-snapshot`、HITL 卡片交互、原生文件桥（`pick-files`/`save-file`）与通用 DOM 感知 |
| **[04. MCP 服务端开发、v0.39.0 无头协议与本机回调桥 API](./docs/04-mcp-server-and-bridge-api.md)** | stdio JSON-RPC 规范、`_meta.ui` 卡片绑定、**`hot_tools` 高频直出、`SecretVault` `*_ref` 零明文注入、结构化 `auth_required`、`destructiveHint`/`undoable`**、Docker/外部托管双模式与订阅载荷精简，以及 `/plugin-bridge/v1` 完整 HTTP API 参考 |
| **[05. Agent 内置插件联动工具与 Skill 指南](./docs/05-agent-tools-and-skill-guide.md)** | `publish_card`（含 `wait_for_result` HITL 与助理模式 `CardRef`）、`open_ui_app`（协作侧栏/助理居中 Modal）、`read_ui_app_context`、`act_ui_app`、**`request_credential`**、`notify_user` 完整 Schema 与 `SKILL.md` 编写范式 |
| **[06. 静态校验、诊断码大全与企业中心发布](./docs/06-validation-diagnostics-and-publishing.md)** | `validate_plugin.py`、`moki-plugin-vetter`（**`MKI-001`–`MKI-005`**）与官方零依赖 CLI [`scripts/moki-plugin.mjs`](./scripts/moki-plugin.mjs) 用法、全部结构化诊断码排错表、三态版本生命周期、多组织分发治理与 GitHub Actions CI/CD 发布示例 |
| **[07. 沙箱安全模型、避坑指南与发版清单](./docs/07-security-sandbox-and-checklist.md)** | 沙箱代理 CSP 上界、禁用 API 替代方案、`data-sensitive="true"` 硬隔离铁律、高频 FAQ 与发版交付前终极自检表 |
| **[快速开发 SOP（单页速览）](./PLUGIN_DEVELOPMENT_GUIDE.md)** | 基于本模板新建插件的 7 步实战 SOP 速查 |

---

## 技术栈与核心特性

1. **Manifest v3 + Moki `0.39.0` 无头协议开箱即用（向下兼容 `0.38.0+`）**
   - 内置 `icon`（WebP 512×512）、`category`、`tags`、`release_notes`、`author`、`homepage` 全套展示元数据；
   - Go MCP 服务端完整示范 `capabilities.experimental["ez-assistant"].setup`、`hot_tools` 高频工具直出、`_meta["ez-assistant/setup"].secret_ref_fields`（`api_key_ref` 零明文注入 + 拒绝未解析 `sec_ref_*`）与结构化 `auth_required` 错误响应，零告警通过 `MKI-005` 体检；
   - 随仓附带官方零依赖三端一致校验与发布 CLI [`scripts/moki-plugin.mjs`](./scripts/moki-plugin.mjs)。
2. **双入口单文件 React 打包（严格 `< 2 MiB`）**
   - `workbench-app.html`（`kind: "app"`）：右侧完整工作台，含概览图表、记录检索筛选与本地 Docker / 外部托管服务设置面板；
   - `chart-card.html`（`kind: "card"`）：消息内轻量交互图表卡片，支持面积 / 柱状 / 折线 / 环形切换、`ResizeObserver` 自动高度上报、展开工作台、防抖一键直发主会话与卡片状态快照持久化。
3. **原生双套明暗主题零刷新同步**
   - [`src/styles/globals.css`](./src/styles/globals.css) 完整映射 Moki `default_light` / `default_dark` 色板至 shadcn/ui Token 与 `--chart-1..5`，握手前 `matchMedia` 防闪白，握手后实时响应 `ui/notifications/host-context-changed`。
4. **主会话可见性与受控双向联动**
   - 防抖上报 `ui/update-model-context`（`< 64 KiB`、零密钥），注册 `workbenchActions`（高危动作标注 `destructive: true`），全部密码/凭据区强制标注 `data-sensitive="true"` 硬隔离。
5. **内置本地宿主模拟器（无需反复打 `.zip`）**
   - 运行 `npm run dev` 即可在浏览器中通过真实 JSON-RPC 2.0 `postMessage` 同时调试卡片与工作台、切换明暗主题、实时观测 `model_context` 并触发 `workbenchActions`。
6. **零外部依赖 Go MCP 后端静态交叉编译**
   - `server/` 使用纯 Go 标准库 + `//go:embed` 内嵌单文件 HTML，一键 `CGO_ENABLED=0` 产出 `macos-arm64` 与 `windows-x64` 静态二进制。

---

## 5 分钟快速上手

### 环境要求
- Node.js `>= 20`（推荐 22+）
- Go `>= 1.23`
- Python `>= 3.9`（用于模板源码安全校验）与 `zip`

### 常用命令

```bash
# 1. 安装前端依赖
npm install

# 2. 启动本地开发宿主模拟器（支持 Vite HMR、双主题切换与 workbenchActions 调试）
npm run dev

# 3. 仅构建单文件 React UI（输出至 plugin/resources/ 与 server/internal/ui/assets/）
npm run build

# 4. 运行全量测试（TypeScript 类型检查 + Vitest 前端单测 + Go MCP 服务端单测）
npm test

# 5. 一键构建、测试、跨平台编译、打 zip 并执行双重静态契约校验（Python + 官方 CLI）
npm run package

# 6. 单独调用官方零依赖 CLI 校验任意插件包
npm run validate:cli -- ./dist/moki-plugin-base-0.4.0.zip
```

---

## 仓库目录结构

```text
moki-plugin-base/
├── docs/                              # 系统化 Moki 插件开发规范与接口权威手册（01–07）
├── src/
│   ├── styles/globals.css             # Tailwind v4 + Moki 双主题色板 + shadcn/ui Token
│   ├── lib/moki-bridge.ts             # Moki MCP Apps JSON-RPC 2.0 通信桥接层
│   ├── hooks/useMokiApp.ts            # useMokiApp / useMokiModelContext / useMokiWorkbenchActions / useCardAutoSize
│   ├── components/ui/                 # shadcn/ui 基础组件 + MetricChartView (Recharts)
│   └── entries/
│       ├── workbench/                 # 右侧工作台入口 -> workbench-app.html
│       ├── chart-card/                # 消息内图表卡片入口 -> chart-card.html
│       └── dev-playground/            # 开发期宿主模拟器（不进入生产包）
├── server/                            # 零第三方依赖 Go MCP Server（//go:embed UI 资源）
├── plugin/                            # Manifest v3 plugin.json、平台 server.*.json、SKILL.md、icon、licenses
├── scripts/
│   ├── build_ui.mjs                   # 单文件构建与体积校验（< 2 MiB）
│   ├── build_plugin_zip.sh            # 一键全栈构建、测试、跨平台编译、打 zip 与双校验
│   ├── validate_plugin.py             # 模板源码安全、HTML 语法与版本一致性校验
│   └── moki-plugin.mjs                # 官方零依赖三端一致校验与企业中心发布 CLI
├── .github/workflows/ci.yml           # GitHub Actions 自动测试、打包与校验流水线
├── PLUGIN_DEVELOPMENT_GUIDE.md        # 7 步快速开发 SOP 速查
├── CONTRIBUTING.md                    # 贡献指南
└── LICENSE                            # MIT License
```

---

## 基于本模板新建插件（4 步清单）

1. **替换插件标识与元数据**：将 `moki-plugin-base` 替换为你的 `kebab-case` 插件编码（同步修改 `plugin/plugin.json`、`package.json`、`server/internal/config/config.go`、`plugin/mcp/<name>/server.*.json`、`plugin/skills/<name>/SKILL.md`），并替换 `plugin/resources/icon.webp`（或 `icon.svg` / `icon.png`）。
2. **扩展 UI 组件**：可直接运行 `npx shadcn@latest add <component>` 或在 `src/components/ui/` 中按需扩展（避开依赖 `eval` / `localStorage` 的包）。
3. **新增卡片或工作台入口**：在 `src/entries/<new-entry>/` 新增入口后，同步登记到 `vite.config.ts`、`scripts/build_ui.mjs`、`server/internal/ui/embed.go`、`server/internal/mcp/server.go` 与 `plugin/plugin.json`。
4. **打包与双重校验**：执行 `npm run package`，确认 `validate_plugin.py` 与 `moki-plugin.mjs validate` 均输出通过后，即可直接导入 Moki 桌面端或通过 `moki-plugin.mjs publish` 推送到企业插件中心。

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源，欢迎提 Issue 与 PR 共建 Moki 插件生态。
