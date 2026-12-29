package config

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

const (
	PluginName = "moki-plugin-base"
	Version    = "0.3.0"
)

// StoredSettings 保存到 EZ_ASSISTANT_PLUGIN_CONFIG_DIR 的插件运行时配置（含敏感凭据，仅落盘不回传明文）。
type StoredSettings struct {
	Mode          string `json:"mode"`
	BaseURL       string `json:"base_url"`
	DockerImage   string `json:"docker_image"`
	DockerPort    int    `json:"docker_port"`
	DockerDataDir string `json:"docker_data_dir"`
	APIKey        string `json:"api_key,omitempty"`
	HealthStatus  string `json:"health_status"`
	LastCheckedAt string `json:"last_checked_at,omitempty"`
}

// PublicSettings 对外暴露给前端工作台与模型的脱敏配置视图（严禁包含明文 APIKey）。
type PublicSettings struct {
	Mode             string `json:"mode"`
	BaseURL          string `json:"base_url"`
	DockerImage      string `json:"docker_image"`
	DockerPort       int    `json:"docker_port"`
	DockerDataDir    string `json:"docker_data_dir"`
	APIKeyConfigured bool   `json:"api_key_configured"`
	APIKeyHint       string `json:"api_key_hint"`
	HealthStatus     string `json:"health_status"`
	LastCheckedAt    string `json:"last_checked_at,omitempty"`
}

func DefaultStored() StoredSettings {
	return StoredSettings{
		Mode:          "docker_local",
		BaseURL:       "http://127.0.0.1:8088",
		DockerImage:   "ghcr.io/example/moki-plugin-service:latest",
		DockerPort:    8088,
		DockerDataDir: "~/.moki-plugin-base/data",
		HealthStatus:  "unknown",
	}
}

func (s StoredSettings) Public() PublicSettings {
	trimmed := strings.TrimSpace(s.APIKey)
	hint := ""
	if len(trimmed) > 0 {
		hint = "已配置（脱敏）"
	}
	mode := s.Mode
	if mode != "docker_local" && mode != "external" {
		mode = "docker_local"
	}
	health := s.HealthStatus
	if health != "healthy" && health != "unreachable" && health != "unknown" {
		health = "unknown"
	}
	return PublicSettings{
		Mode:             mode,
		BaseURL:          s.BaseURL,
		DockerImage:      s.DockerImage,
		DockerPort:       s.DockerPort,
		DockerDataDir:    s.DockerDataDir,
		APIKeyConfigured: len(trimmed) > 0,
		APIKeyHint:       hint,
		HealthStatus:     health,
		LastCheckedAt:    s.LastCheckedAt,
	}
}

func SettingsPath() (string, error) {
	if dir := strings.TrimSpace(os.Getenv("EZ_ASSISTANT_PLUGIN_CONFIG_DIR")); dir != "" {
		return filepath.Join(dir, "settings.json"), nil
	}
	base, err := os.UserConfigDir()
	if err != nil {
		return filepath.Join(os.TempDir(), PluginName, "settings.json"), nil
	}
	return filepath.Join(base, PluginName, "settings.json"), nil
}

func Load() StoredSettings {
	cfg := DefaultStored()
	path, err := SettingsPath()
	if err != nil {
		return cfg
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return cfg
	}
	var parsed StoredSettings
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return cfg
	}
	if parsed.Mode != "" {
		cfg.Mode = parsed.Mode
	}
	if parsed.BaseURL != "" {
		cfg.BaseURL = parsed.BaseURL
	}
	if parsed.DockerImage != "" {
		cfg.DockerImage = parsed.DockerImage
	}
	if parsed.DockerPort > 0 {
		cfg.DockerPort = parsed.DockerPort
	}
	if parsed.DockerDataDir != "" {
		cfg.DockerDataDir = parsed.DockerDataDir
	}
	cfg.APIKey = parsed.APIKey
	if parsed.HealthStatus != "" {
		cfg.HealthStatus = parsed.HealthStatus
	}
	cfg.LastCheckedAt = parsed.LastCheckedAt
	return cfg
}

func Save(cfg StoredSettings) error {
	path, err := SettingsPath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, raw, 0o600)
}
