export type ServiceDeployMode = "docker_local" | "external";

export interface PluginServiceSettings {
  mode: ServiceDeployMode;
  base_url: string;
  docker_image: string;
  docker_port: number;
  docker_data_dir: string;
  api_key_configured: boolean;
  api_key_hint: string;
  health_status: "unknown" | "healthy" | "unreachable";
  last_checked_at?: string;
}

export type ChartKind = "area" | "bar" | "line" | "donut";

export interface MetricPoint {
  label: string;
  value: number;
  secondary?: number;
}

export interface ChartCardPayload {
  title: string;
  subtitle?: string;
  chart_type: ChartKind;
  unit?: string;
  metric_key?: string;
  summary?: string;
  points: MetricPoint[];
}

export interface RecordItem {
  id: string;
  title: string;
  category: "sync" | "alert" | "report";
  status: "done" | "running" | "warning";
  metric_value: string;
  updated_at: string;
  note: string;
}

export interface WorkbenchBootstrapData {
  plugin_version: string;
  settings: PluginServiceSettings;
  kpis: Array<{
    key: string;
    label: string;
    value: string;
    delta: string;
    positive: boolean;
  }>;
  trend: MetricPoint[];
  distribution: MetricPoint[];
  records: RecordItem[];
}
