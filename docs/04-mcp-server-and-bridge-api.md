# 04. MCP 服务端开发与本机受控回调桥（`/plugin-bridge/v1`）

本文档说明 Moki 插件 MCP 后端服务端的协议实现规范、服务配置落盘标准，以及 Moki 为本地 stdio 插件提供的 **受控本机回调桥 HTTP API（`/plugin-bridge/v1`）**。

---

## 1. MCP 服务端实现规范

### 1.1 通信传输与日志隔离
- **本地 stdio MCP**：
  - `stdout` **严禁输出任何非 MCP JSON-RPC 2.0 帧的内容**（一行 `fmt.Println` / `print()` 都会破坏协议解析）；
  - 所有运行日志、错误堆栈一律写入 `stderr`，且**严禁输出任何 API Key、Token、Cookie、Password 或 `EZ_ASSISTANT_PLUGIN_BRIDGE_TOKEN`**。
- **跨平台零外部依赖交付**：
  - 推荐使用 Go `CGO_ENABLED=0` 静态交叉编译（如本模板 `server/`），并通过 `//go:embed` 将单文件 React HTML 嵌入二进制中；
  - 若使用 Python / Node.js，须将对应平台的解释器与依赖完整随包打入 `runtimes/<os>-<arch>/`，严禁假设目标用户机器已安装特定版本的 Python 或 Node。

### 1.2 UI 资源暴露（`resources/list` & `resources/read`）

当 `plugin.json` 的 `ui.entries[].resource` 设为 `{ "type": "mcp", "server": "<name>", "uri": "ui://..." }` 时，MCP 服务端须响应：
- `resources/list`：返回所有 `ui://<plugin-name>/<entry-id>` 资源列表，`mimeType` 固定为 `"text/html;profile=mcp-app"`；
- `resources/read`：按 `uri` 返回内嵌的完整单文件 UTF-8 HTML 文本。

### 1.3 工具与消息卡片绑定（`tools/list` & `tools/call`）

若某个 MCP 工具调用完成后需要在聊天流中自动渲染一张交互卡片，须在 `tools/list` 的对应工具定义中添加 `_meta`：

```json
{
  "name": "show_metrics_card",
  "description": "查询并展示核心指标趋势图表卡片",
  "inputSchema": { "type": "object", "properties": { "metric_key": { "type": "string" } } },
  "_meta": {
    "ui": {
      "resourceUri": "ui://moki-plugin-base/chart-card"
    },
    "ez-assistant/entry": {
      "id": "chart-card",
      "kind": "card"
    }
  }
}
```

- `tools/call` 返回结果时，建议**同时提供 `content`（面向大模型的 JSON/文本摘要）与 `structuredContent`（面向前端卡片/工作台的结构化 JSON 对象）**；
- 工作台首屏初始化务必提供一个聚合工具（如 `bootstrap_workbench`），一次调用返回数据与脱敏配置，避免打开界面时触发多次工具授权弹窗。

---

## 2. Docker 与外部托管服务可配置规范

凡涉及本地 Docker 容器或任意外部 HTTP/gRPC/数据库服务的插件，**严禁写死地址、运行模式或鉴权凭据**，必须满足：

1. **配置收敛到右侧工作台**：
   - `plugin.json` 中的 `configuration` 保持空数组 `[]`（避免把复杂配置堆在宿主平铺纯文本表单里）；
   - 所有配置持久化保存在 `$EZ_ASSISTANT_PLUGIN_CONFIG_DIR/settings.json`（文件权限 `0600`）。
2. **双模式无缝切换**：
   - 支持 **「本地 Docker」**（镜像地址/仓库前缀、映射端口、数据目录均允许覆盖）与 **「外部 / 托管服务」**（填写自部署或官方 Base URL）；
   - 选择「外部 / 托管服务」时，**不得强依赖本机安装或启动 Docker**。
3. **鉴权脱敏与健康检查**：
   - MCP 工具对外返回配置结构体时，仅返回 `api_key_configured: bool` 与脱敏掩码（如 `sk-****9999`），**永不回传明文密钥**；
   - 提供 `test_service_connection` 类健康检查工具，未配置或不可达时返回明确错误信息并引导用户打开工作台「服务设置」面板。

---

## 3. 本机受控回调桥 HTTP API（`/plugin-bridge/v1`）

Moki Runtime Host 为**已启用插件的本地 stdio MCP 子进程**提供受控本机 HTTP 回调桥，用于支持两大高级场景：
1. **渠道外部客户托管接待**：WhatsApp、邮件、企微、工单等渠道插件在收到外部消息时，委托 Moki 复用组织默认模型 / 个人助理 / 企业智能体生成受控回复；
2. **后台异步主动通知**：插件后台监听任务（如新邮件、哨兵告警、长任务完成）主动向 Moki 顶栏通知中心推送、原地更新或撤回提醒。

### 3.1 鉴权与安全边界

- **连接环境变量**：
  - `EZ_ASSISTANT_PLUGIN_BRIDGE_URL`：基地址（如 `http://127.0.0.1:7240/plugin-bridge/v1`）
  - `EZ_ASSISTANT_PLUGIN_BRIDGE_TOKEN`：64 字符 hex（256-bit）一次性内存态令牌
- **请求头**：`Authorization: Bearer <EZ_ASSISTANT_PLUGIN_BRIDGE_TOKEN>`
- **强制安全护栏**：
  - 仅接受 **TCP loopback**（`127.0.0.1` / `::1`）来源，任何局域网或公网连接返回 `403 Forbidden`；
  - 单次请求体上限 **`512 KiB`**；
  - 子进程退出、插件停用、升级退役或用户域登出时，令牌立即自动失效（`401 Unauthorized`）。

---

### 3.2 `GET /plugin-bridge/v1/targets` — 查询可委托的接待身份与已启用插件

列出当前用户可供外部客户托管接待选择的个人助理、企业/个人智能体，以及可被调用的其他已启用插件摘要（自动排除调用方插件自身）。

**响应示例（`200 OK`）**：

```json
{
  "assistants": [
    {
      "assistant_id": "asst_01j...",
      "name": "外贸业务助理"
    }
  ],
  "custom_agents": [
    {
      "selection": { "source": "enterprise", "id": "agent_01j..." },
      "description": "负责客户询盘初筛与产品手册检索",
      "source_label": "企业智能体"
    }
  ],
  "enabled_plugins": ["knowledge-base", "quote-assistant"]
}
```

---

### 3.3 `POST /plugin-bridge/v1/reply` — 在隐藏沙箱中委托托管回复外部客户

渠道类插件在收到外部客户消息后调用此接口。Moki 会在一个**一次性隐藏隔离会话**中运行推理：
- 自动复用当前组织的默认模型（或目标助理/智能体绑定模型）；
- 允许按需调用已启用的知识库及其他业务插件；
- **强制安全隔离**：禁止本机 Shell 与本机文件访问，禁止调用 `notify_user` / `publish_card` / `open_ui_app` / `read_ui_app_context` / `act_ui_app`，并**自动剔除调用方插件自身的 MCP 工具**以防无限递归循环。

**请求体（`application/json`，`<= 512 KiB`）**：

```json
{
  "target": { "kind": "default" },
  "channel_label": "WhatsApp",
  "account_label": "sales-us-01",
  "customer_name": "Alice Chen",
  "customer_id": "wa:+14155550199",
  "business_rules": "仅依据产品知识库回答交期与起订量；涉及最终折扣请提示转人工确认。",
  "history": [
    {
      "from_me": false,
      "speaker": "Alice Chen",
      "text": "Hi, what is the MOQ for model X200?",
      "timestamp_ms": 1766990000000
    },
    {
      "from_me": true,
      "speaker": "Sales",
      "text": "MOQ is 500 units. Do you need a CIF quote?",
      "timestamp_ms": 1766990060000
    }
  ],
  "incoming_text": "Yes, please quote CIF Los Angeles for 1000 units."
}
```

`target` 支持 3 种身份变体（`kind` 区分）：
- `{ "kind": "default" }`：使用默认 Agent 与组织默认模型；
- `{ "kind": "assistant", "assistant_id": "<assistant_id>" }`：委托指定个人助理；
- `{ "kind": "custom_agent", "selection": { ... } }`：委托 `GET /targets` 返回的指定智能体。

**响应体（`200 OK`）**：

```json
{
  "reply_text": "For 1,000 units of X200 CIF Los Angeles, the standard reference unit price is ...",
  "rationale": "Retrieved X200 tier pricing from knowledge-base plugin; flagged bulk discount for manual review.",
  "responder_label": "默认助手",
  "tools_used": ["call_mcp_tool"]
}
```

---

### 3.4 `POST /plugin-bridge/v1/notifications` — 主动推送 / 更新 / 撤回顶栏通知

供后台巡检、邮件哨兵、异步长任务插件主动向 Moki 顶栏通知中心发布或撤回提醒。

**请求体（`application/json`）**：

```json
{
  "action": "notify",
  "mode": "collaboration",
  "title": "Moki 邮件哨兵",
  "summary": "收到来自 VIP 客户的新询盘邮件，已自动起草回复待审核。",
  "level": "normal",
  "tag": "mail:inbox-vip-001"
}
```

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `action` | `"notify" \| "dismiss"` | 否（默认 `notify`） | `notify` 推送或原地更新；`dismiss` 按 `tag` 撤回先前通知 |
| `title` | `string` | 否（<= 120 字符） | 通知短标题 |
| `summary` | `string` | `notify` 时必填（<= 300 字符） | 1–2 句核心摘要 |
| `level` | `"quiet" \| "normal" \| "important"` | 否（默认 `normal`） | `quiet` 仅静默入列；`normal` 点亮顶栏提醒并唤醒 Moki 动画（遵循免打扰）；`important` 同时触发系统级弹窗通知 |
| `tag` | `string` | 否（<= 96 字符） | 去重键；相同 `tag` 再次 `notify` 将**原地更新**而非刷屏，`action: "dismiss"` 配合同 `tag` 即可消除 |
| `mode` | `"collaboration" \| "assistant"` | 否 | 通知点击跳转模式 |
| `session_id` / `assistant_id` | `string` | 否 | 关联会话或助理 ID（可选） |

**响应体（`200 OK`）**：

```json
{
  "status": "notified",
  "dedup_key": "agent:collab:default:mail:inbox-vip-001"
}
```
