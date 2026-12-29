package ui

import (
	"embed"
	"fmt"
)

const (
	MimeType     = "text/html;profile=mcp-app"
	WorkbenchURI = "ui://moki-plugin-base/workbench-app"
	ChartCardURI = "ui://moki-plugin-base/chart-card"
)

//go:embed assets/*.html
var assetsFS embed.FS

func ReadResource(uri string) (string, error) {
	var file string
	switch uri {
	case WorkbenchURI:
		file = "assets/workbench-app.html"
	case ChartCardURI:
		file = "assets/chart-card.html"
	default:
		return "", fmt.Errorf("unknown ui resource uri: %s", uri)
	}
	data, err := assetsFS.ReadFile(file)
	if err != nil {
		return "", fmt.Errorf("read embedded asset %s: %w", file, err)
	}
	return string(data), nil
}
