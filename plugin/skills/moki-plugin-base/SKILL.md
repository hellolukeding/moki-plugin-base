---
name: moki-plugin-base
description: 当用户希望查看数据趋势图表卡片、打开插件工作台或配置插件后端服务（本地 Docker / 外部托管服务）时触发。
---

# Moki React 插件基础模板技能

## 常用交互引导（v0.39.0 规范）

1. **快捷直办（1–3 步查询 / 卡片 / 工作台）**：
   - 在助理模式下，高频工具（`bootstrap_workbench`、`render_chart_card`、`test_connection`）已通过 `hot_tools` 直接暴露，可直接单步调用并回复，无需拆成多轮委托任务。
   - 需要展示消息内交互图表卡片时，调用 `render_chart_card`（支持 `area` | `bar` | `line` | `donut`）；卡片会自动内联渲染（协作模式聊天流与助理模式私聊 `CardRef` 均受支持）。
2. **无头凭据配置与 `auth_required` 闭环**：
   - 当工具返回结构化 `error_code: "auth_required"` 时，在 Owner 桌面会话中优先调用宿主 `request_credential` 安全卡片采集凭据，拿到一次性 `secretRef` 后再通过 `save_settings(api_key_ref=...)` 写入（全程零明文进入模型上下文与日志）。
   - 严禁在聊天中索要明文 API Key / Password；外部联系人接待或纯语音终端场景下仅做脱敏引导，请主人在桌面端完成配置。
3. **联动插件工作台**：
   - 调用 `open_ui_app(plugin="moki-plugin-base", entry="workbench-app", arguments={"tab": "..."})` 可在协作模式展开右侧工作台，或在助理模式弹出居中工作台 Modal；调用后勿在工作台处于 `connecting` 状态时循环轮询 `read_ui_app_context`。
   - 可通过 `read_ui_app_context` 读取工作台当前 `model_context`（Tab、图表类型、筛选条件与选中记录 ID），并通过 `act_ui_app` 调用 `workbenchActions`（如 `switch_tab`、`set_chart_type`、`filter_records`、`prefill_service_settings`）协助操作；敏感密码输入区受 `data-sensitive="true"` 硬隔离。
