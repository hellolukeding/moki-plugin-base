package mcp

import (
	"encoding/json"
	"strings"
	"testing"

	"moki-plugin-base/server/internal/config"
	"moki-plugin-base/server/internal/ui"
)

func TestInitializeAndResources(t *testing.T) {
	srv := NewServer()

	initResp := srv.Handle(Request{
		JSONRPC: "2.0",
		ID:      json.RawMessage(`1`),
		Method:  "initialize",
		Params:  json.RawMessage(`{"protocolVersion":"2025-03-26"}`),
	})
	if initResp == nil || initResp.Error != nil {
		t.Fatalf("initialize failed: %+v", initResp)
	}
	rawInit, _ := json.Marshal(initResp.Result)
	if !strings.Contains(string(rawInit), config.Version) {
		t.Fatalf("initialize missing server version %s: %s", config.Version, string(rawInit))
	}

	for _, uri := range []string{ui.WorkbenchURI, ui.ChartCardURI} {
		params, _ := json.Marshal(map[string]string{"uri": uri})
		resp := srv.Handle(Request{
			JSONRPC: "2.0",
			ID:      json.RawMessage(`2`),
			Method:  "resources/read",
			Params:  params,
		})
		if resp == nil || resp.Error != nil {
			t.Fatalf("resources/read %s failed: %+v", uri, resp)
		}
		raw, _ := json.Marshal(resp.Result)
		if !strings.Contains(string(raw), ui.MimeType) {
			t.Fatalf("resources/read %s missing mimeType %s", uri, ui.MimeType)
		}
	}
}

func TestSaveSettingsRedactsAPIKey(t *testing.T) {
	t.Setenv("EZ_ASSISTANT_PLUGIN_CONFIG_DIR", t.TempDir())
	srv := NewServer()
	secretValue := "sk-test-never-echo-999999"

	params, _ := json.Marshal(map[string]any{
		"name": "save_settings",
		"arguments": map[string]any{
			"mode":     "external",
			"base_url": "https://api.example.com",
			"api_key":  secretValue,
		},
	})
	resp := srv.Handle(Request{
		JSONRPC: "2.0",
		ID:      json.RawMessage(`3`),
		Method:  "tools/call",
		Params:  params,
	})
	if resp == nil || resp.Error != nil {
		t.Fatalf("save_settings failed: %+v", resp)
	}
	raw, _ := json.Marshal(resp.Result)
	if strings.Contains(string(raw), secretValue) {
		t.Fatalf("response leaked plaintext api_key!")
	}
	if !strings.Contains(string(raw), `"api_key_configured":true`) {
		t.Fatalf("expected api_key_configured=true, got: %s", string(raw))
	}

	// 验证持久化后 bootstrap_workbench 读取仍脱敏
	bootParams, _ := json.Marshal(map[string]any{"name": "bootstrap_workbench", "arguments": map[string]any{}})
	bootResp := srv.Handle(Request{
		JSONRPC: "2.0",
		ID:      json.RawMessage(`4`),
		Method:  "tools/call",
		Params:  bootParams,
	})
	bootRaw, _ := json.Marshal(bootResp.Result)
	if strings.Contains(string(bootRaw), secretValue) {
		t.Fatalf("bootstrap_workbench leaked plaintext api_key!")
	}
	if !strings.Contains(string(bootRaw), `"mode":"external"`) {
		t.Fatalf("expected persisted mode=external, got: %s", string(bootRaw))
	}
}
