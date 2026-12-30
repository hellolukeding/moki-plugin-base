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

### 1.4 混合 MCP 工具网关与高频热点直出（`hot_tools`，Moki `0.39.0+`）

Moki `0.39.0` 在**助理模式**启用了**混合 MCP 工具网关**以消除多余的 `discover_mcp_tools` 往返：
- **小型服务自动直出**：工具数 `<= 16` 且 Schema 体积在单服预算内的 MCP Server 自动全部直出；
- **大型服务热点直出（`hot_tools`）**：工具数 `> 16` 的大型服务须主动声明高频热点工具，单服务**最多直出 5 个**（全会话全局直出槽位上限 **40 个 / 48 KiB**，按字典序稳定选取并在首轮冻结前缀直到 Compaction / Clear 以保护 Prompt Cache）。

推荐同时在以下两处声明（完全兼容 `0.38.x` 旧宿主，旧宿主自动忽略未知扩展字段）：

1. **`initialize` 响应的 `capabilities.experimental["ez-assistant"].setup.hot_tools`**（首选，断路器或首轮初始化即可生效）：
   ```json
   {
     "capabilities": {
       "tools": {},
       "resources": {},
       "experimental": {
         "ez-assistant": {
           "setup": {
             "mode": "flat",
             "config_tool": "save_settings",
             "status_tool": "bootstrap_workbench",
             "secret_fields": ["api_key"],
             "hot_tools": ["bootstrap_workbench", "render_chart_card", "test_connection"]
           }
         }
       }
     }
   }
   ```
2. **`tools/list` 对应工具的 `_meta["ez-assistant/setup"].hot`**（单工具自描述，兼容与 `_meta.ui` 卡片绑定并存）：
   ```json
   {
     "name": "render_chart_card",
     "_meta": {
       "ui": { "resourceUri": "ui://moki-plugin-base/chart-card" },
       "ez-assistant/entry": { "id": "chart-card", "kind": "card" },
       "ez-assistant/setup": { "hot": true }
     }
   }
   ```

> **边界隔离**：协作模式仍维持既有 `discover_mcp_tools` + `call_mcp_tool` 契约；外部联系人接待模式严格按白名单交集裁剪，绝不暴露非授权工具或继承主人 `Always Allow`。

---

### 1.5 无头凭据协商、`SecretVault` 零明文引用注入与结构化 `auth_required`（Moki `0.39.0+`）

在保持 `plugin.json#/configuration` 为 `[]`、完整配置仍收纳在工作台设置面板的前提下，Moki `0.39.0` 支持**纯对话内零明文完成凭据配置与鉴权**：

1. **声明配置工具与 `secret_ref_fields` 映射**：
   在配置写入工具（如 `save_settings`、`save_account`）的 `inputSchema` 中为每个敏感字段提供对应的 `*_ref` 参数，并在 `_meta["ez-assistant/setup"]` 中声明映射关系：
   ```json
   {
     "name": "save_settings",
     "inputSchema": {
       "type": "object",
       "properties": {
         "mode": { "type": "string", "enum": ["docker_local", "external"] },
         "base_url": { "type": "string" },
         "api_key": { "type": "string" },
         "api_key_ref": { "type": "string", "description": "宿主 SecretVault 解析后的 API Key 引用" }
       }
     },
     "_meta": {
       "ez-assistant/setup": {
         "mode": "flat",
         "config_tool": "save_settings",
         "status_tool": "bootstrap_workbench",
         "secret_fields": ["api_key"],
         "secret_ref_fields": {
           "api_key_ref": "api_key"
         }
       }
     }
   }
   ```
   - `mode`：单配置插件填 `"flat"`；多账号插件（如邮箱、IM）填 `"multi_profile"`。
   - **零明文注入流程**：用户在宿主 `request_credential` 安全卡片输入密钥 → Runtime Host 将密文写入本机跨平台 `SecretVault`，仅返回一次性作用域令牌 `sec_ref_...` 给模型 → 模型携带 `api_key_ref: "sec_ref_..."` 调用 `save_settings` → Runtime 在派发给插件子进程前透明解析替换为真实密文并按 `secret_ref_fields` 注入目标字段，随后脱敏工具输出。
   - **防御性校验（必须实现）**：插件服务端收到 `api_key` 或 `api_key_ref` 时，若值仍以 `"sec_ref_"` 开头，说明未经宿主解析，**必须立即报错拒绝**，禁止把令牌原文落盘。

2. **结构化 `auth_required` 缺凭据错误契约**：
   当业务工具检测到未配置凭据、或上游接口返回 HTTP `401` / `403` / 鉴权失效时，必须返回 `isError: true` 且 `structuredContent` 满足以下契约：
   ```json
   {
     "content": [
       { "type": "text", "text": "{\"ok\":false,\"error_code\":\"auth_required\",\"auth_mode\":\"credential\",\"missing_fields\":[\"api_key\"],\"profile_hint\":\"external (https://api.example.com)\",\"message\":\"服务返回 HTTP 401 鉴权失败，请补充或更新有效的 API Key。\"}" }
     ],
     "structuredContent": {
       "ok": false,
       "error_code": "auth_required",
       "auth_mode": "credential",
       "missing_fields": ["api_key"],
       "profile_hint": "external (https://api.example.com)",
       "message": "服务返回 HTTP 401 鉴权失败，请补充或更新有效的 API Key。"
     },
     "isError": true
   }
   ```
   - `auth_mode` 取值：`"credential"`（密码/API Key/授权码）、`"oauth_url"`（外部 OAuth 授权链接）、`"qr_card"`（扫码登录卡片）。
   - 未实现 `ez-assistant/setup` 或结构化 `auth_required` 的带凭据插件在 `moki-plugin-vetter` 体检时会触发 `MKI-005` 规范建议。

---

### 1.6 风险分级标注（`destructiveHint`）与 L1a 补偿撤销（`undoable`，Moki `0.39.0+`）

- **高危写操作标注**：凡对外发信、删除远端数据、修改权限或产生计费的工具，在 `tools/list` 中声明 `annotations.destructiveHint: true` 或 `_meta["ez-assistant/setup"].destructive: true`，自动触发宿主 L2 安全底线审批护栏。
- **可逆写操作补偿收据（L1a）**：若工具写操作支持自动化撤销，可在 `tools/call` 返回的 `_meta["ez-assistant/setup"].undoable`（或 `structuredContent.undoable`）中附带补偿动作：
  ```json
  {
    "undo_token": "tok-123",
    "compensation_tool": "delete_note",
    "compensation_args": { "note_id": "n-1" }
  }
  ```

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
   - 提供 `test_service_connection` 类健康检查工具，未配置或不可达时返回明确错误信息；鉴权失败（HTTP 401/403）时返回结构化 `auth_required`（见 §1.5）。
4. **长生命周期订阅 / 哨兵事件载荷精简规范**：
   - 凡通过本地哨兵或订阅接口向助理推送 `Subscription events` 的插件（如邮件监控、IM 监听、设备告警），**每条推送事件仅保留必要结构化摘要字段**（如 ID、发件人/来源、主题、时间戳、安全状态枚举与简短正文摘录 `<= 400` 字符），**严禁把完整 HTML 邮件正文、原始长 Header（如 `Authentication-Results` 原文）或大段 Base64 塞入订阅事件**；需要全文时由助理按 ID 调用详情工具（如 `get_email`）按需拉取，避免长期运行的助理会话上下文迅速膨胀。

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
