package mcp

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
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
	if !strings.Contains(string(rawInit), `"ez-assistant"`) || !strings.Contains(string(rawInit), `"hot_tools"`) {
		t.Fatalf("initialize missing v0.39.0 ez-assistant setup/hot_tools declaration: %s", string(rawInit))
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

func TestHeadlessSecretRefAndAuthRequiredContract(t *testing.T) {
	t.Setenv("EZ_ASSISTANT_PLUGIN_CONFIG_DIR", t.TempDir())
	srv := NewServer()

	// 1. tools/list 声明 secret_ref_fields 与 hot 标记
	listResp := srv.Handle(Request{
		JSONRPC: "2.0",
		ID:      json.RawMessage(`10`),
		Method:  "tools/list",
	})
	rawList, _ := json.Marshal(listResp.Result)
	if !strings.Contains(string(rawList), `"secret_ref_fields":{"api_key_ref":"api_key"}`) {
		t.Fatalf("tools/list missing secret_ref_fields mapping: %s", string(rawList))
	}
	if !strings.Contains(string(rawList), `"hot":true`) {
		t.Fatalf("tools/list missing hot tool metadata: %s", string(rawList))
	}

	// 2. 拒绝未被宿主 SecretVault 解析的原始 sec_ref_* 令牌
	unresolvedParams, _ := json.Marshal(map[string]any{
		"name": "save_settings",
		"arguments": map[string]any{
			"api_key_ref": "sec_ref_unreplaced_token",
		},
	})
	unresolvedResp := srv.Handle(Request{
		JSONRPC: "2.0",
		ID:      json.RawMessage(`11`),
		Method:  "tools/call",
		Params:  unresolvedParams,
	})
	unresolvedRaw, _ := json.Marshal(unresolvedResp.Result)
	if !strings.Contains(string(unresolvedRaw), `"isError":true`) {
		t.Fatalf("expected unresolved sec_ref_* to fail closed, got: %s", string(unresolvedRaw))
	}

	// 3. 接受宿主解析后的 api_key_ref 注入值且绝不回显明文
	resolvedSecret := "sk-vault-resolved-8888"
	resolvedParams, _ := json.Marshal(map[string]any{
		"name": "save_settings",
		"arguments": map[string]any{
			"mode":        "external",
			"api_key_ref": resolvedSecret,
		},
	})
	resolvedResp := srv.Handle(Request{
		JSONRPC: "2.0",
		ID:      json.RawMessage(`12`),
		Method:  "tools/call",
		Params:  resolvedParams,
	})
	resolvedRaw, _ := json.Marshal(resolvedResp.Result)
	if strings.Contains(string(resolvedRaw), resolvedSecret) {
		t.Fatalf("api_key_ref response leaked resolved secret!")
	}
	if !strings.Contains(string(resolvedRaw), `"api_key_configured":true`) {
		t.Fatalf("expected api_key_configured=true via api_key_ref, got: %s", string(resolvedRaw))
	}

	// 4. 上游返回 HTTP 401 时必须返回结构化 auth_required
	unauthServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer unauthServer.Close()

	testParams, _ := json.Marshal(map[string]any{
		"name": "test_connection",
		"arguments": map[string]any{
			"mode":     "external",
			"base_url": unauthServer.URL,
		},
	})
	testResp := srv.Handle(Request{
		JSONRPC: "2.0",
		ID:      json.RawMessage(`13`),
		Method:  "tools/call",
		Params:  testParams,
	})
	testRaw, _ := json.Marshal(testResp.Result)
	if !strings.Contains(string(testRaw), `"isError":true`) || !strings.Contains(string(testRaw), `"error_code":"auth_required"`) {
		t.Fatalf("expected structured auth_required on HTTP 401, got: %s", string(testRaw))
	}
}
