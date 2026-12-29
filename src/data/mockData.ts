import type { ChartCardPayload, WorkbenchBootstrapData } from "@/types/plugin";

/**
 * 兜底与本地预览使用的默认示范数据（生产模式下优先由 Go MCP Server 通过 bootstrap_workbench 返回）。
 */
export const DEFAULT_BOOTSTRAP_DATA: WorkbenchBootstrapData = {
  plugin_version: typeof __MOKI_PLUGIN_VERSION__ === "string" ? __MOKI_PLUGIN_VERSION__ : "0.1.0",
  settings: {
    mode: "docker_local",
    base_url: "http://127.0.0.1:8088",
    docker_image: "ghcr.io/example/moki-plugin-service:latest",
    docker_port: 8088,
    docker_data_dir: "~/.moki-plugin-base/data",
    api_key_configured: false,
    api_key_hint: "",
    health_status: "unknown",
  },
  kpis: [
    { key: "throughput", label: "本周处理量", value: "1,428", delta: "+18.4%", positive: true },
    { key: "latency", label: "平均响应耗时", value: "240 ms", delta: "-12.1%", positive: true },
    { key: "success_rate", label: "任务成功率", value: "99.3%", delta: "+0.4%", positive: true },
  ],
  trend: [
    { label: "周一", value: 162, secondary: 140 },
    { label: "周二", value: 198, secondary: 165 },
    { label: "周三", value: 225, secondary: 182 },
    { label: "周四", value: 214, secondary: 190 },
    { label: "周五", value: 268, secondary: 215 },
    { label: "周六", value: 184, secondary: 158 },
    { label: "周日", value: 177, secondary: 150 },
  ],
  distribution: [
    { label: "自动同步", value: 46 },
    { label: "风控巡检", value: 29 },
    { label: "图表报告", value: 17 },
    { label: "人工复核", value: 8 },
  ],
  records: [
    {
      id: "rec-1001",
      title: "Q4 渠道转化日报生成",
      category: "report",
      status: "done",
      metric_value: "268 条",
      updated_at: "10 分钟前",
      note: "已同步汇总本周 7 日核心指标，支持在聊天流中插入趋势图表卡片。",
    },
    {
      id: "rec-1002",
      title: "本地 Docker 节点定时巡检",
      category: "sync",
      status: "running",
      metric_value: "240 ms",
      updated_at: "2 分钟前",
      note: "服务响应平稳，可在「服务设置」切换至外部托管服务地址。",
    },
    {
      id: "rec-1003",
      title: "异常峰值延迟预警",
      category: "alert",
      status: "warning",
      metric_value: "680 ms",
      updated_at: "1 小时前",
      note: "周四晚间批处理时段出现短时抖动，建议在主会话中发起根因追问。",
    },
  ],
};

export const DEFAULT_CHART_CARD_PAYLOAD: ChartCardPayload = {
  title: "近 7 日业务处理趋势",
  subtitle: "主指标对比历史基准 · 点击右上角可切换图表形态",
  chart_type: "area",
  unit: "次",
  metric_key: "throughput",
  summary: "周五达到本周峰值 268 次，整体较基准线高出 18.4%。",
  points: DEFAULT_BOOTSTRAP_DATA.trend,
};
