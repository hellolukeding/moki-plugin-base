#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PLUGIN_NAME="$(python3 -c 'import json; print(json.load(open("'"$ROOT_DIR"'/plugin/plugin.json"))["name"])')"
VERSION="$(python3 -c 'import json; print(json.load(open("'"$ROOT_DIR"'/plugin/plugin.json"))["version"])')"
DIST_DIR="$ROOT_DIR/dist"
STAGE_DIR="$DIST_DIR/stage"
ZIP_PATH="$DIST_DIR/${PLUGIN_NAME}-${VERSION}.zip"

echo "==> 1. Typecheck & build single-file React UI resources"
(cd "$ROOT_DIR" && npm run typecheck && npm run build:ui)

echo "==> 2. Run frontend & Go unit tests"
(cd "$ROOT_DIR" && npm run test:ui)
(cd "$ROOT_DIR/server" && go test ./...)

echo "==> 3. Cross-compile Go MCP server (CGO_ENABLED=0)"
rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR/runtimes/macos-arm64" "$STAGE_DIR/runtimes/windows-x64"
(cd "$ROOT_DIR/server" && CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 go build -ldflags="-s -w" -o "$STAGE_DIR/runtimes/macos-arm64/${PLUGIN_NAME}-mcp" ./cmd/moki-plugin-base-mcp)
(cd "$ROOT_DIR/server" && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -ldflags="-s -w" -o "$STAGE_DIR/runtimes/windows-x64/${PLUGIN_NAME}-mcp.exe" ./cmd/moki-plugin-base-mcp)
chmod +x "$STAGE_DIR/runtimes/macos-arm64/${PLUGIN_NAME}-mcp"

echo "==> 4. Stage plugin archive (zip root directly contains plugin.json)"
cp "$ROOT_DIR/plugin/plugin.json" "$STAGE_DIR/"
cp -R "$ROOT_DIR/plugin/skills" "$STAGE_DIR/"
cp -R "$ROOT_DIR/plugin/mcp" "$STAGE_DIR/"
cp -R "$ROOT_DIR/plugin/resources" "$STAGE_DIR/"
cp -R "$ROOT_DIR/plugin/licenses" "$STAGE_DIR/"
find "$STAGE_DIR" \( -name ".DS_Store" -o -name ".gitkeep" \) -delete

echo "==> 5. Package zip artifact: $ZIP_PATH"
mkdir -p "$DIST_DIR"
rm -f "$ZIP_PATH"
(cd "$STAGE_DIR" && zip -qr "$ZIP_PATH" .)

echo "==> 6. Validate manifest, React source safety, single-file HTML syntax & zip contract"
python3 "$ROOT_DIR/scripts/validate_plugin.py" "$ZIP_PATH"
node "$ROOT_DIR/scripts/moki-plugin.mjs" validate "$ZIP_PATH"

echo "==> Done: $ZIP_PATH"
