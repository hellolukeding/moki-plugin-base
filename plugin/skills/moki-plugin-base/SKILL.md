---
name: moki-plugin-base
description: 当用户希望查看数据趋势图表卡片、打开插件右侧工作台或配置插件后端服务（本地 Docker / 外部托管服务）时触发。
---

# Moki React 插件基础模板技能

## 常用交互引导

1. **展示消息内交互图表卡片**：
   - 调用 MCP 工具 `render_chart_card`，传入 `title`、`chart_type`（`area` | `bar` | `line` | `donut`）、`unit`、`summary` 和 `points` 数组；
   - 卡片会自动在聊天流中渲染交互图表，用户可切换图表形态或一键在右侧工作台展开。
2. **联动右侧工作台**：
   - 可通过 `ui/update-model-context` 读取工作台当前 Tab、图表类型、记录筛选条件与选中记录 ID；
   - 可通过已注册的 `workbenchActions`（如 `switch_tab`、`set_chart_type`、`filter_records`、`prefill_service_settings`）协助操作工作台。
   - 严禁通过语义动作或对话传递任何 API Key / Token 原文，鉴权凭据须由用户在工作台「服务设置」的 `data-sensitive="true"` 密码框中亲自填写。
