# 05. Agent 内置插件联动工具与 Skill 编写指南

除了调用插件自身暴露的 MCP 工具之外，Moki 主会话 Agent 还内置了 **6 个与插件深度联动的原生工具**。理解这些内置工具的参数契约与助理模式行为差异，并在 `skills/<name>/SKILL.md` 中清晰引导 Agent 正确串联它们，是打造丝滑插件体验的关键。

---

## 1. Agent 内置插件联动工具全表

| 内置工具名 | 典型职责 | 接待沙箱会话可用 |
| --- | --- | --- |
| `publish_card` | 在当前聊天消息流发布已声明的消息卡片（支持 `wait_for_result: true` 挂起等待人工 HITL 操作后恢复循环；助理模式下自动以 `CardRef` 内联渲染到主人私聊） | 否 |
| `open_ui_app` | 自动打开或聚焦插件工作台（`kind: "app"`：协作模式在右侧资源栏展开，助理模式以居中工作台 Modal 弹出） | 否 |
| `read_ui_app_context` | 读取工作台的结构化 `model_context`、已声明的 `declared_actions`、实时 DOM 快照（含交互元素 `ref`）及可选视觉截图 | 否 |
| `act_ui_app` | 在用户授予 `interactive` 权限且处于 Build 模式时，调用工作台语义 `app_action` 或按 `snapshot_seq` 执行 1–5 步 DOM 操作 | 否 |
| `request_credential`（`0.39.0+`） | **仅 Owner 桌面端主控可用**：在对话内弹出零明文凭据安全卡片，采集后写入 `SecretVault` 并返回一次性 `secretRef` 供插件 `*_ref` 工具参数注入 | 否（外部联系人与语音终端严禁注册） |
| `notify_user` | 推送、原地更新或按 `tag` 撤回顶栏通知中心提醒 | 否 |

---

## 2. 各工具精确入参 Schema 与使用范式

### 2.1 `publish_card` — 发布消息内交互卡片（含 HITL 挂起恢复）

```json
{
  "plugin": "moki-plugin-base",
  "entry": "chart-card",
  "arguments": {
    "title": "Q4 区域营收趋势",
    "chart_type": "area",
    "unit": "万元",
    "points": [
      { "label": "10月", "value": 128 },
      { "label": "11月", "value": 156 },
      { "label": "12月", "value": 192 }
    ]
  },
  "wait_for_result": false
}
```

- **必填字段**：`plugin`（插件编码，`<= 64`）、`entry`（清单中 `kind: "card"` 的入口 ID，`<= 64`）、`arguments`（必须通过该入口 `input_schema` 校验，`<= 256 KiB`）。
- **`wait_for_result: true`（HITL 挂起/恢复模式）**：
  - 当卡片需要用户完成关键确认（如扫码登录、参数勾选、审批签署）后 Agent 才能继续当前任务时，设 `wait_for_result: true`；
  - Runtime 会保存卡片并挂起当前 Run，直到前端卡片调用 `ez-assistant/complete-interaction` 或 `ez-assistant/cancel-interaction`；
  - 唤醒后直接返回 `{ "card_id": "...", "status": "completed", "result": { ... } }`（或 `"status": "cancelled"`），Agent 无需用户重发消息即可在同一轮循环继续执行后续步骤。

---

### 2.2 `open_ui_app` — 自动展开 / 聚焦右侧插件工作台

```json
{
  "plugin": "moki-plugin-base",
  "entry": "workbench-app",
  "arguments": {
    "tab": "settings"
  },
  "instance_key": "default"
}
```

- `plugin`（必填）：已安装且已启用的插件名；
- `entry`（可选）：`kind: "app"` 的入口 ID；若该插件仅声明了**唯一一个** `app` 入口，省略 `entry` 时会自动选中；
- `arguments`（可选）：须符合该入口 `input_schema`（`<= 256 KiB`），用于定位初始 Tab、筛选条件或条目 ID；
- `instance_key`（可选，`<= 64`）：复用或聚焦同名工作台标签实例，避免重复打开多个相同标签页。

> **推荐体验与防空转红线**：
> - 当插件配置缺失或用户要求“帮我打开设置/查看看板”时，在 `SKILL.md` 中明确指示 Agent 直接调用 `open_ui_app(plugin="...", arguments={"tab": "settings"})`，用户无需手动点击「打开应用」；
> - 助理模式下，Owner 主控与 Owner 后台工作会话均可触发 `open_ui_app` 弹出居中工作台 Modal；若工作会话产出了卡片，主控 `publish_message` 时也会自动将其作为 `CardRef` 回挂到主人私聊；
> - **禁止空转轮询**：调用 `open_ui_app` 后，如 `read_ui_app_context` 返回 `connecting` 或 `unavailable`，严禁循环重试拉长响应时间，应直接向用户汇报已打开工作台。

---

### 2.3 `read_ui_app_context` — 读取右侧工作台实时内容与截图

```json
{
  "tab_id": "app:1",
  "include_dom_snapshot": true,
  "include_screenshot": false,
  "focus_tab": false
}
```

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `tab_id` | `string?` | 省略时取当前激活的工作台标签 | 支持逻辑 `tab_id`、应用标题或插件名 |
| `include_dom_snapshot` | `boolean?` | `true` | 是否按需从沙箱采集实时 DOM 语义快照（含 `snapshot_seq` 与交互元素 `ref`） |
| `include_screenshot` | `boolean?` | `false` | **仅在需要视觉审阅图片、构图、色彩、复杂图表时设为 `true`**，以节省视觉 Token |
| `focus_tab` | `boolean?` | `include_screenshot` 为 `true` 时默认 `true` | 是否先将后台标签切到前台再采样 |

- **返回结构要点**：包含 `status`、`access_mode`（`interactive` / `read_only` / `off`）、`declared_actions`（插件注册的语义动作列表）、`model_context`（插件通过 `ui/update-model-context` 上报的结构化状态）、`dom_snapshot`（含 `snapshot_seq`、`active_tabs`、`headings`、`forms`、`visible_items`、`interactive_elements`）以及多模态截图附件（如开启）。
- **权限尊重**：若用户将工作台权限设为 `off`（暂停共享），工具会返回 `status: "unreadable"` 并提示引导用户开启共享。

---

### 2.4 `act_ui_app` — 受控操控右侧工作台（语义动作优先）

支持两种互斥模式：**语义动作模式（推荐，稳定精准）** 与 **通用 DOM 步骤模式**。

#### 模式 A：调用语义动作（`app_action`）

```json
{
  "tab_id": "app:1",
  "app_action": "filter_records",
  "arguments": {
    "query": "华东",
    "status": "active"
  },
  "focus_tab": true
}
```

#### 模式 B：通用 DOM 步骤（`steps`，1–5 步）

```json
{
  "tab_id": "app:1",
  "snapshot_seq": 3,
  "steps": [
    { "op": "fill", "ref": "e4", "value": "华东" },
    { "op": "click", "ref": "e5" }
  ],
  "focus_tab": true
}
```

支持的 7 种 `op` 操作：

| `op` | 必填字段 | 可选字段 | 说明 |
| --- | --- | --- | --- |
| `click` | `ref` | — | 点击按钮、Tab、Chip 或列表项 |
| `fill` | `ref`, `value` | — | 向输入框/文本框填入内容（自动跳过 `data-sensitive="true"` 区域） |
| `clear` | `ref` | — | 清空输入框 |
| `select` | `ref`, `value` | — | 按值或显示文本选择下拉项 |
| `toggle` | `ref` | `checked?: boolean` | 切换复选框/开关状态（省略 `checked` 时取反） |
| `press_key` | `key` | `ref` | 发送按键：`Enter`、`Escape`、`Tab`、`ArrowDown`、`ArrowUp`、`ArrowLeft`、`ArrowRight`、`Space`、`Backspace` |
| `scroll` | — | `ref`, `direction`（`down`/`up`/`top`/`bottom`）, `amount`（`120..2000`） | 滚动目标元素或页面容器 |

#### 安全护栏
- 仅在工作台处于 `access_mode == "interactive"` 且会话处于 **Build 模式**时放行；**Plan 模式硬禁止**执行 `act_ui_app`；
- 动作在 `register-actions` 中声明了 `destructive: true` 时，自动触发宿主二次审批弹窗；
- 通用 DOM 步骤绑定 `snapshot_seq` 防止操作过期元素，且彻底跳过所有 `data-sensitive="true"` 敏感容器。

---

### 2.5 `request_credential` — Owner 桌面端零明文凭据安全采集（Moki `0.39.0+`）

当插件 MCP 工具返回结构化 `error_code: "auth_required"` 时，Owner 主控在桌面端会调用 `request_credential` 挂起当前 Run（Run-Boundary 异步 HITL，立即释放会话串行槽位不阻塞其他消息），向用户弹出独立安全输入卡：
- 用户提交后，密文直接写入 `SecretVault` 跨平台密钥库，绝不进入会话历史与模型上下文；
- 宿主恢复主控执行并下发带六元组作用域绑定（用户 / 会话 / 插件 / 工具 / 目标字段 / 一次性 TTL）的 `secretRef`（`sec_ref_...`）；
- Agent 将 `secretRef` 传入插件配置工具对应的 `*_ref` 字段完成写入。
- **跨端与接待降级**：钉钉、飞书与语音终端不弹出凭据卡，自动改为脱敏文字引导主人回 Moki 桌面端填写；外部联系人接待会话严禁注册 `request_credential`。

---

### 2.6 `notify_user` — 主动通知用户

```json
{
  "action": "notify",
  "title": "巡检完成",
  "summary": "本周 3 份异常报价单已完成复核，请在右侧工作台确认。",
  "level": "normal",
  "tag": "plugin:quote-audit"
}
```

- `level`：`quiet`（静默入列）/ `normal`（点亮顶栏与 Moki 动画）/ `important`（同步弹 OS 系统通知）；
- `tag` 复用于原地更新；任务处理完后传 `action: "dismiss"` + 同 `tag` 可自动消除提醒。

---

## 3. `SKILL.md` 编写最佳实践

高质量的 `skills/<skill-name>/SKILL.md` 应遵循 **渐进式披露（Progressive Disclosure）** 原则：

1. **精炼 Frontmatter**：
   - `name` 与目录名、`plugin.json#/skills` 严格一致；
   - `description` 明确写出**触发场景关键词**与**边界条件**（`<= 1024` 字符），避免宽泛描述导致误触发或漏触发。
2. **正文聚焦执行主线**：
   - 写清输入核对 → 工具调用顺序 → 异常/未配置兜底 → 交付核验；
   - 长 API 文档、行业规则表、复杂 SQL/脚本模板放到 `references/`、`assets/`、`scripts/`，由 `SKILL.md` 按相对路径引导按需读取，避免污染首轮上下文。
3. **写清 UI、无头配置与助理模式快捷直办链路**：
   - **快捷直办**：明确 1–3 步高频查询、发摘要卡片、打开工作台可直接由助理主控调用 `hot_tools` 完成，不必走多轮后台工作会话仪式；
   - **无头配置**：遇到 `auth_required` 时优先配合宿主 `request_credential` + `*_ref` 零明文配置；复杂参数管理再通过 `open_ui_app` 引导打开工作台「服务设置」；
   - **工作台联动**：说明何时调用 `read_ui_app_context` / `act_ui_app` 协助填表或定位条目（严禁引导 Agent 索要明文密码或尝试填写敏感框，敏感输入区由 `data-sensitive="true"` 硬隔离）。
4. **诚实能力边界**：
   - 不要把插件未提供的工具或未授权的系统权限写成可用能力；
   - 涉及外部软件依赖（如 Docker、CAD 引擎）时，先通过健康检查工具验证可用性，不可达时直接用 `open_ui_app` 打开设置页引导用户配置。
