package mcp

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"moki-plugin-base/server/internal/config"
	"moki-plugin-base/server/internal/ui"
)

type Request struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type Response struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Result  any             `json:"result,omitempty"`
	Error   *RPCError       `json:"error,omitempty"`
}

type RPCError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type Server struct {
	httpClient *http.Client
}

func NewServer() *Server {
	return &Server{
		httpClient: &http.Client{Timeout: 4 * time.Second},
	}
}

func (s *Server) RunStdio(r io.Reader, w io.Writer) error {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 0, 64*1024), 8*1024*1024)
	enc := json.NewEncoder(w)

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var req Request
		if err := json.Unmarshal([]byte(line), &req); err != nil {
			_ = enc.Encode(fail(nil, -32700, "parse error"))
			continue
		}
		resp := s.Handle(req)
		if resp == nil {
			continue
		}
		if err := enc.Encode(resp); err != nil {
			return err
		}
	}
	return scanner.Err()
}

func (s *Server) Handle(req Request) *Response {
	if len(req.ID) == 0 && strings.HasPrefix(req.Method, "notifications/") {
		return nil
	}

	switch req.Method {
	case "initialize":
		proto := "2025-03-26"
		var p struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		if err := json.Unmarshal(req.Params, &p); err == nil && p.ProtocolVersion != "" {
			proto = p.ProtocolVersion
		}
		return ok(req.ID, map[string]any{
			"protocolVersion": proto,
			"serverInfo": map[string]any{
				"name":    config.PluginName,
				"version": config.Version,
			},
			"capabilities": map[string]any{
				"tools":     map[string]any{},
				"resources": map[string]any{},
				"experimental": map[string]any{
					"ez-assistant": map[string]any{
						"setup": map[string]any{
							"mode":          "flat",
							"config_tool":   "save_settings",
							"status_tool":   "bootstrap_workbench",
							"secret_fields": []string{"api_key"},
							"hot_tools": []string{
								"bootstrap_workbench",
								"render_chart_card",
								"test_connection",
							},
						},
					},
				},
			},
		})

	case "ping":
		return ok(req.ID, map[string]any{})

	case "resources/list":
		return ok(req.ID, map[string]any{
			"resources": []map[string]any{
				{
					"uri":         ui.ChartCardURI,
					"name":        "指标趋势图表卡片",
					"description": "消息内轻量级 React + Recharts 交互图表卡片，支持面积/柱状/折线/占比切换与工作台展开",
					"mimeType":    ui.MimeType,
				},
				{
					"uri":         ui.WorkbenchURI,
					"name":        "Moki 插件工作台",
					"description": "右侧 React + shadcn/ui 完整工作台，含概览图表、记录筛选、可配置服务设置与主会话双向联动",
					"mimeType":    ui.MimeType,
				},
			},
		})

	case "resources/read":
		var p struct {
			URI string `json:"uri"`
		}
		if err := json.Unmarshal(req.Params, &p); err != nil {
			return fail(req.ID, -32602, "invalid resources/read params")
		}
		html, err := ui.ReadResource(p.URI)
		if err != nil {
			return fail(req.ID, -32002, err.Error())
		}
		return ok(req.ID, map[string]any{
			"contents": []map[string]any{
				{
					"uri":      p.URI,
					"mimeType": ui.MimeType,
					"text":     html,
				},
			},
		})

	case "tools/list":
		return ok(req.ID, map[string]any{"tools": toolDefinitions()})

	case "tools/call":
		var p struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &p); err != nil {
			return fail(req.ID, -32602, "invalid tools/call params")
		}
		if p.Arguments == nil {
			p.Arguments = map[string]any{}
		}
		return ok(req.ID, s.callTool(p.Name, p.Arguments))

	default:
		return fail(req.ID, -32601, fmt.Sprintf("method not found: %s", req.Method))
	}
}

func hotMeta() map[string]any {
	return map[string]any{
		"ez-assistant/setup": map[string]any{
			"hot": true,
		},
	}
}

func toolDefinitions() []map[string]any {
	return []map[string]any{
		{
			"name":        "bootstrap_workbench",
			"description": "单次聚合拉取右侧工作台首屏所需的 KPI、图表序列、业务记录与脱敏服务配置",
			"inputSchema": map[string]any{
				"type":       "object",
				"properties": map[string]any{},
			},
			"_meta": hotMeta(),
		},
		{
			"name":        "render_chart_card",
			"description": "在主会话消息流中渲染一张轻量级交互图表卡片（支持 area / bar / line / donut）",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"title":      map[string]any{"type": "string", "description": "图表卡片标题"},
					"subtitle":   map[string]any{"type": "string", "description": "副标题说明"},
					"chart_type": map[string]any{"type": "string", "enum": []string{"area", "bar", "line", "donut"}},
					"unit":       map[string]any{"type": "string", "description": "数值单位，如 次 / % / ms"},
					"metric_key": map[string]any{"type": "string"},
					"summary":    map[string]any{"type": "string", "description": "核心结论摘要"},
					"points": map[string]any{
						"type": "array",
						"items": map[string]any{
							"type":     "object",
							"required": []string{"label", "value"},
							"properties": map[string]any{
								"label":     map[string]any{"type": "string"},
								"value":     map[string]any{"type": "number"},
								"secondary": map[string]any{"type": "number"},
							},
						},
					},
				},
			},
			"_meta": map[string]any{
				"ui": map[string]any{
					"resourceUri": ui.ChartCardURI,
				},
				"ez-assistant/entry": map[string]any{
					"id":   "chart-card",
					"kind": "card",
				},
				"ez-assistant/setup": map[string]any{
					"hot": true,
				},
			},
		},
		{
			"name":        "save_settings",
			"description": "持久化保存工作台服务设置（部署模式、服务地址、Docker 参数及可选脱敏密钥，支持宿主 SecretVault 通过 api_key_ref 零明文注入）到插件配置目录",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"mode":            map[string]any{"type": "string", "enum": []string{"docker_local", "external"}},
					"base_url":        map[string]any{"type": "string"},
					"docker_image":    map[string]any{"type": "string"},
					"docker_port":     map[string]any{"type": "integer"},
					"docker_data_dir": map[string]any{"type": "string"},
					"api_key":         map[string]any{"type": "string"},
					"api_key_ref":     map[string]any{"type": "string", "description": "宿主 SecretVault 解析后的服务 API Key 引用"},
					"clear_api_key":   map[string]any{"type": "boolean"},
				},
			},
			"_meta": map[string]any{
				"ez-assistant/setup": map[string]any{
					"mode":          "flat",
					"config_tool":   "save_settings",
					"status_tool":   "bootstrap_workbench",
					"secret_fields": []string{"api_key"},
					"secret_ref_fields": map[string]any{
						"api_key_ref": "api_key",
					},
				},
			},
		},
		{
			"name":        "test_connection",
			"description": "检测当前配置的本地 Docker 或外部托管服务地址连通性；若上游返回 401/403 鉴权失败则返回结构化 auth_required",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"mode":     map[string]any{"type": "string", "enum": []string{"docker_local", "external"}},
					"base_url": map[string]any{"type": "string"},
				},
			},
			"_meta": hotMeta(),
		},
	}
}

func (s *Server) callTool(name string, args map[string]any) map[string]any {
	switch name {
	case "bootstrap_workbench":
		stored := config.Load()
		payload := map[string]any{
			"plugin_version": config.Version,
			"settings":       stored.Public(),
			"kpis": []map[string]any{
				{"key": "throughput", "label": "本周处理量", "value": "1,428", "delta": "+18.4%", "positive": true},
				{"key": "latency", "label": "平均响应耗时", "value": "240 ms", "delta": "-12.1%", "positive": true},
				{"key": "success_rate", "label": "任务成功率", "value": "99.3%", "delta": "+0.4%", "positive": true},
			},
			"trend": defaultTrendPoints(),
			"distribution": []map[string]any{
				{"label": "自动同步", "value": 46},
				{"label": "风控巡检", "value": 29},
				{"label": "图表报告", "value": 17},
				{"label": "人工复核", "value": 8},
			},
			"records": []map[string]any{
				{
					"id":           "rec-1001",
					"title":        "Q4 渠道转化日报生成",
					"category":     "report",
					"status":       "done",
					"metric_value": "268 条",
					"updated_at":   "10 分钟前",
					"note":         "已同步汇总本周 7 日核心指标，支持在聊天流中插入趋势图表卡片。",
				},
				{
					"id":           "rec-1002",
					"title":        "本地 Docker 节点定时巡检",
					"category":     "sync",
					"status":       "running",
					"metric_value": "240 ms",
					"updated_at":   "2 分钟前",
					"note":         "服务响应平稳，可在「服务设置」切换至外部托管服务地址。",
				},
				{
					"id":           "rec-1003",
					"title":        "异常峰值延迟预警",
					"category":     "alert",
					"status":       "warning",
					"metric_value": "680 ms",
					"updated_at":   "1 小时前",
					"note":         "周四晚间批处理时段出现短时抖动，建议在主会话中发起根因追问。",
				},
			},
		}
		return toolOK(payload, "已加载工作台首屏数据")

	case "render_chart_card":
		title := strArg(args, "title", "近 7 日业务处理趋势")
		subtitle := strArg(args, "subtitle", "主指标对比历史基准 · 支持卡片内切换图表形态")
		chartType := strArg(args, "chart_type", "area")
		if chartType != "area" && chartType != "bar" && chartType != "line" && chartType != "donut" {
			chartType = "area"
		}
		unit := strArg(args, "unit", "次")
		metricKey := strArg(args, "metric_key", "throughput")
		summary := strArg(args, "summary", "周五达到本周峰值 268 次，整体较基准线高出 18.4%。")
		points := args["points"]
		if points == nil {
			points = defaultTrendPoints()
		}
		payload := map[string]any{
			"title":      title,
			"subtitle":   subtitle,
			"chart_type": chartType,
			"unit":       unit,
			"metric_key": metricKey,
			"summary":    summary,
			"points":     points,
		}
		return toolOK(payload, fmt.Sprintf("已生成图表卡片：%s（%s）", title, chartType))

	case "save_settings":
		stored := config.Load()
		if v := strings.TrimSpace(strArg(args, "mode", "")); v == "docker_local" || v == "external" {
			stored.Mode = v
		}
		if v := strings.TrimSpace(strArg(args, "base_url", "")); v != "" {
			stored.BaseURL = v
		}
		if v := strings.TrimSpace(strArg(args, "docker_image", "")); v != "" {
			stored.DockerImage = v
		}
		if rawPort, ok := args["docker_port"].(float64); ok && int(rawPort) > 0 && int(rawPort) <= 65535 {
			stored.DockerPort = int(rawPort)
		}
		if v := strings.TrimSpace(strArg(args, "docker_data_dir", "")); v != "" {
			stored.DockerDataDir = v
		}
		if clearFlag, ok := args["clear_api_key"].(bool); ok && clearFlag {
			stored.APIKey = ""
		}
		apiKey, apiKeySet, err := resolveSecretArg(args, "api_key", "api_key_ref")
		if err != nil {
			return toolError(err.Error())
		}
		if apiKeySet {
			stored.APIKey = apiKey
		}
		if err := config.Save(stored); err != nil {
			return toolError(fmt.Sprintf("保存配置失败：%v", err))
		}
		return toolOK(map[string]any{"settings": stored.Public()}, "服务配置已保存")

	case "test_connection":
		stored := config.Load()
		mode := strings.TrimSpace(strArg(args, "mode", stored.Mode))
		target := strings.TrimSpace(strArg(args, "base_url", stored.BaseURL))
		if !strings.HasPrefix(target, "http://") && !strings.HasPrefix(target, "https://") {
			stored.HealthStatus = "unreachable"
			stored.LastCheckedAt = time.Now().Format("15:04:05")
			_ = config.Save(stored)
			return toolOK(map[string]any{
				"reachable": false,
				"message":   "服务地址必须以 http:// 或 https:// 开头",
				"settings":  stored.Public(),
			}, "地址格式无效")
		}
		start := time.Now()
		req, err := http.NewRequest(http.MethodGet, target, nil)
		if err != nil {
			return toolError(fmt.Sprintf("构造请求失败：%v", err))
		}
		if stored.APIKey != "" {
			req.Header.Set("Authorization", "Bearer "+stored.APIKey)
		}
		resp, err := s.httpClient.Do(req)
		latency := time.Since(start).Milliseconds()
		stored.LastCheckedAt = time.Now().Format("15:04:05")
		if err != nil {
			stored.HealthStatus = "unreachable"
			_ = config.Save(stored)
			return toolOK(map[string]any{
				"reachable":  false,
				"latency_ms": latency,
				"message":    fmt.Sprintf("无法连接 %s，请确认服务已启动或前往设置修改地址", target),
				"settings":   stored.Public(),
			}, "服务不可达")
		}
		_ = resp.Body.Close()
		if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
			stored.HealthStatus = "unreachable"
			_ = config.Save(stored)
			return toolAuthRequired(
				[]string{"api_key"},
				fmt.Sprintf("%s (%s)", mode, target),
				fmt.Sprintf("服务 %s 返回 HTTP %d 鉴权失败，请补充或更新有效的 API Key。", target, resp.StatusCode),
			)
		}
		reachable := resp.StatusCode >= 200 && resp.StatusCode < 500
		if reachable {
			stored.HealthStatus = "healthy"
		} else {
			stored.HealthStatus = "unreachable"
		}
		_ = config.Save(stored)
		return toolOK(map[string]any{
			"reachable":   reachable,
			"status_code": resp.StatusCode,
			"latency_ms":  latency,
			"message":     fmt.Sprintf("HTTP %d", resp.StatusCode),
			"settings":    stored.Public(),
		}, fmt.Sprintf("连通性检测结果：HTTP %d", resp.StatusCode))

	default:
		return toolError(fmt.Sprintf("unknown tool: %s", name))
	}
}

func defaultTrendPoints() []map[string]any {
	return []map[string]any{
		{"label": "周一", "value": 162, "secondary": 140},
		{"label": "周二", "value": 198, "secondary": 165},
		{"label": "周三", "value": 225, "secondary": 182},
		{"label": "周四", "value": 214, "secondary": 190},
		{"label": "周五", "value": 268, "secondary": 215},
		{"label": "周六", "value": 184, "secondary": 158},
		{"label": "周日", "value": 177, "secondary": 150},
	}
}

func strArg(args map[string]any, key, fallback string) string {
	if raw, ok := args[key]; ok {
		if s, ok := raw.(string); ok && strings.TrimSpace(s) != "" {
			return s
		}
	}
	return fallback
}

func toolOK(structured map[string]any, summary string) map[string]any {
	encoded, _ := json.Marshal(structured)
	return map[string]any{
		"content": []map[string]any{
			{"type": "text", "text": string(encoded)},
		},
		"structuredContent": structured,
		"isError":           false,
		"_summary":          summary,
	}
}

func toolError(message string) map[string]any {
	return map[string]any{
		"content": []map[string]any{
			{"type": "text", "text": message},
		},
		"isError": true,
	}
}

// toolAuthRequired 返回 Moki v0.39.0 规范的结构化 auth_required 响应，
// 供宿主识别后在桌面端拉起 Owner 专用 request_credential 安全卡片或在 IM/Device 端做脱敏降级引导。
func toolAuthRequired(missingFields []string, profileHint, message string) map[string]any {
	if len(missingFields) == 0 {
		missingFields = []string{"api_key"}
	}
	sc := map[string]any{
		"ok":             false,
		"error_code":     "auth_required",
		"auth_mode":      "credential",
		"missing_fields": missingFields,
		"message":        message,
	}
	if strings.TrimSpace(profileHint) != "" {
		sc["profile_hint"] = profileHint
	}
	encoded, _ := json.Marshal(sc)
	return map[string]any{
		"content": []map[string]any{
			{"type": "text", "text": string(encoded)},
		},
		"structuredContent": sc,
		"isError":           true,
	}
}

// resolveSecretArg 同时兼容工作台 UI 直传字段与宿主 SecretVault 解析注入的 *_ref 字段，
// 并防御性拒绝任何未被宿主解析的原始 sec_ref_* 令牌字符串。
func resolveSecretArg(args map[string]any, directKey, refKey string) (string, bool, error) {
	if raw, ok := args[directKey].(string); ok && strings.TrimSpace(raw) != "" {
		if strings.HasPrefix(strings.TrimSpace(raw), "sec_ref_") {
			return "", false, fmt.Errorf("unresolved secret reference in %s; must be resolved by Moki host", directKey)
		}
		return raw, true, nil
	}
	if rawRef, ok := args[refKey].(string); ok && strings.TrimSpace(rawRef) != "" {
		if strings.HasPrefix(strings.TrimSpace(rawRef), "sec_ref_") {
			return "", false, fmt.Errorf("unresolved secret reference in %s; must be resolved by Moki host", refKey)
		}
		return rawRef, true, nil
	}
	return "", false, nil
}

func ok(id json.RawMessage, result any) *Response {
	return &Response{JSONRPC: "2.0", ID: id, Result: result}
}

func fail(id json.RawMessage, code int, msg string) *Response {
	return &Response{JSONRPC: "2.0", ID: id, Error: &RPCError{Code: code, Message: msg}}
}
