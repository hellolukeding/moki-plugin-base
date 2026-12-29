# 01. 架构总览与插件生命周期

本文档说明 **Moki（原 EZ Assistant）** 的运行时架构拓扑、插件能力模型、运行期目录与环境变量边界，以及插件的完整安装/更新/热刷新生命周期。

> 适用宿主版本：Moki Runtime `0.38.0+`（Manifest v3；完全兼容存量 v1 / v2 插件包）。

---

## 1. 系统运行架构（双进程 + 三层解耦）

Moki 桌面端采用 **桌面客户端（Tauri WebView）** 与 **独立 Assistant Runtime Host 进程** 分离的架构。业务插件由 Runtime Host 统一托管其包文件、Skill、MCP 服务与回调桥；前端界面由桌面端在强隔离沙箱 iframe 中渲染，并通过标准 **MCP Apps JSON-RPC 2.0** 协议与宿主双向联动。

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│                        Moki Desktop（Tauri WebView UI）                       │
│  ┌────────────────────────────┐      ┌────────────────────────────────────┐  │
│  │ 主会话 / 助理会话            │      │ 沙箱代理 iframe（opaque origin）    │  │
│  │  - 聊天流中的消息卡片 (card) │◄────►│  - 右侧工作台 (kind: "app")        │  │
│  │  - 右侧资源工作台标签 (app)  │      │  - 消息内交互卡片 (kind: "card")    │  │
│  │  - 顶栏通知中心 / 插件市场   │      │  协议：MCP Apps JSON-RPC 2.0       │  │
│  └─────────────┬──────────────┘      └─────────────────┬──────────────────┘  │
└────────────────┼───────────────────────────────────────┼─────────────────────┘
                 │ HTTP Command / SSE / /ui/sandbox-proxy │ tools/call (经宿主鉴权)
┌────────────────▼───────────────────────────────────────▼─────────────────────┐
│                      Assistant Runtime Host（产品进程）                       │
│  - PluginManager（包安装 / 启停 / 配置 CAS / 租约隔离 / 跨来源切换）           │
│  - Skill Discovery（自动发现已启用插件的 skills/<name>/SKILL.md）             │
│  - McpRegistry（拉起 stdio 子进程或连接远程 HTTP/SSE，热刷新工具目录）         │
│  - PluginBridgeRegistry（/plugin-bridge/v1 本机回环一次性令牌桥）              │
│  - UiAppContextRegistry（model_context + DOM 实时巡检 + 语义动作路由）         │
└────────────────┬───────────────────────────────────────▲─────────────────────┘
                 │ stdio JSON-RPC 2.0                    │ HTTP Loopback + Bearer
┌────────────────▼───────────────────────────────────────┴─────────────────────┐
│                  插件后端进程（本地 stdio MCP / 远程 HTTP MCP）                │
│  - 提供业务 tools/call、ui:// HTML 资源（//go:embed 或包内文件）               │
│  - 读写 $EZ_ASSISTANT_PLUGIN_CONFIG_DIR 与 $EZ_ASSISTANT_PLUGIN_DATA_DIR      │
│  - 可选调用 /plugin-bridge/v1 实现外部客户托管接待与主动通知                    │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. 插件四大能力形态与组合原则

一个 Moki 插件可按业务复杂度自由组合以下 4 类能力（`format_version: 3` 要求 `skills`、`mcp`、`ui` 至少一项非空）：

| 能力形态 | 清单字段 | 载体 | 典型用途 |
| --- | --- | --- | --- |
| **Skill（技能指令）** | `skills` | `skills/<name>/SKILL.md` + `references/` + `assets/` + `scripts/` | 教导 Agent 按 SOP 执行任务、调用插件 MCP 工具、串联卡片与工作台 |
| **MCP 服务** | `mcp` | `mcp/<server>/server*.json` + `runtimes/<os>-<arch>/`（或远程 `url`） | 提供确定性工具执行、外部系统读写、Docker/托管服务代理与 `ui://` 资源 |
| **UI 界面（卡片 / 工作台）** | `ui.entries` | 包内 `resources/*.html` 或 MCP `ui://` 单文件 HTML（`< 2 MiB`） | `kind: "card"` 嵌入消息流交互/HITL 确认；`kind: "app"` 驻留右侧工作台 |
| **本机受控回调桥** | 自动注入（仅本地 stdio MCP） | `EZ_ASSISTANT_PLUGIN_BRIDGE_URL` + `EZ_ASSISTANT_PLUGIN_BRIDGE_TOKEN` | 渠道类插件委托 Moki Agent/助理托管回复外部客户，或主动向顶栏发通知 |

### 常见插件形态参考

1. **纯 Skill 插件**：仅声明 `skills`，适合 SOP 方法论、规范审查、脚手架指引。
2. **Skill + 轻量卡片插件**：声明 `skills` + `ui.entries`（`type: "package"` 静态 HTML），无需独立后端进程，由 Agent 调用 `publish_card` 渲染卡片。
3. **全栈工作台插件（本模板形态）**：`skills` + `mcp`（Go 静态编译二进制）+ `ui.entries`（`card` + `app` 单文件 React UI），具备配置管理、图表看板、主会话双向联动与跨平台离线运行能力。
4. **渠道接待 / 哨兵插件**：在全栈插件基础上，通过 `/plugin-bridge/v1` 回调桥接入 WhatsApp / 邮件 / 工单等外部事件源，实现自动化托管回复与主动通知提醒。

---

## 3. 安装后目录布局与环境变量边界

以下路径均位于当前连接 Host 的**用户数据目录**下（非硬编码系统 Home，企业多用户域与远程 Host 下均以运行时实际目录为准）：

```text
<user_data_root>/plugins/<plugin-name>/
├── packages/<sha256>/    # Host 管理的当前生效包解包目录（严格只读）
├── config/               # 插件自有配置目录（mcp-overrides.json 由 Host 管理）
└── data/                 # 插件运行期数据、缓存、SQLite、临时文件目录
```

### Host 注入的环境变量（本地 stdio MCP 子进程）

以下环境变量由 Moki Runtime Host 在启动本地 stdio MCP 子进程时自动注入，**插件严禁在 `server*.json` 的 `env` 字段中声明或覆盖它们**：

| 环境变量 | 是否始终注入 | 读写权限 | 职责与规范 |
| --- | --- | --- | --- |
| `EZ_ASSISTANT_PLUGIN_ROOT` | 是 | **只读** | 当前生效包的解压根目录（与模板变量 `${plugin_root}` 对应）。严禁写入配置、缓存、日志或产物 |
| `EZ_ASSISTANT_PLUGIN_CONFIG_DIR` | 是 | 读写 | 插件配置目录。右侧工作台设置面板建议持久化至 `$EZ_ASSISTANT_PLUGIN_CONFIG_DIR/settings.json`（权限 `0600`） |
| `EZ_ASSISTANT_PLUGIN_DATA_DIR` | 是 | 读写 | 插件运行数据、本地数据库与临时缓存目录。不要将其作为面向用户的最终文件交付目录 |
| `EZ_ASSISTANT_PLUGIN_BRIDGE_URL` | 本地 stdio 启用时 | 只读 | 本机受控回调桥基地址（如 `http://127.0.0.1:7240/plugin-bridge/v1`） |
| `EZ_ASSISTANT_PLUGIN_BRIDGE_TOKEN` | 本地 stdio 启用时 | 只读（高敏） | 64 位十六进制 256-bit 一次性内存 Bearer 令牌，绑定当前子进程生命周期；**严禁落盘、严禁打印到日志或暴露给前端** |

> **安全边界提示**：插件本地 MCP 进程以当前操作系统用户权限运行，目录约定不构成 OS 级强沙盒。插件不得越界读写其他插件目录或 Host 内部 SQLite 数据库。

---

## 4. 插件生命周期与状态流转

```text
上传 / 从企业市场安装
       │
       ▼
  [准备与校验] ──► 静态校验 Manifest / 归档 / 图标 / 平台入口 / 来源一致性检查
       │           （若已安装同名不同来源插件，返回 source_conflict，须显式允许跨来源切换）
       ▼
  [原子提交]   ──► 写入 packages/<sha256>/，更新激活记录（失败自动回滚保留旧版本）
       │
       ├──► 自动触发绑定 MCP 热刷新（bind_mcp_refresh），无需用户手动刷新 MCP
       ├──► 通知前端刷新插件目录、应用启动器与图标缓存
       └──► 若为显式跨来源切换，自动清空旧来源凭据参数（parameters_json = "{}"）
       │
  [运行态管理]
   ├── 启用 / 停用：停用时自动退役运行中的 MCP 进程、撤销待审批弹窗与旧包 UI 绑定
   ├── 修改配置：采用 settings_revision 内容 CAS，变更后自动重载 MCP 与撤销旧页绑定
   ├── 升级版本：等待短期包租约释放后原子切换，保留 config/ 与 data/
   └── 卸载插件：等待活跃租约释放后移除激活包、撤销持久化授权并清理未占用包文件
```

### 4.1 跨来源切换（`source_conflict`）语义

Moki 严格区分插件来源：`upload`（本地手动上传）、`center`（企业中心平台共享或本组织私有）。
- 当本地已通过「上传插件」安装了同名插件，再从企业市场安装/更新同名插件（或反之）时，Runtime 会在下载包之前即返回 `source_conflict`；
- 桌面端会弹出明确确认框提示用户是否切换来源；用户确认后携带 `allow_source_switch: true` 重新提交，Runtime 将原子切换来源并重置 `configuration` 凭据参数以防跨源凭据泄露。

### 4.2 会话内 MCP 工具热发现

当插件安装、升级、启停或用户通过内置 `refresh_mcp` 刷新服务后：
- Runtime 会自动重连并同步受影响的插件 MCP 服务（兼容 `server_key != plugin_name`）；
- 在当前 Build 模式会话中，成功刷新且具备非显式拒绝工具的 MCP 服务会被自动热扩展进当前 Run 的 `McpDisclosureScope`，Agent 可在同一轮对话中直接发现并调用新工具，无需用户重新发起对话。
