#!/usr/bin/env python3
"""Validate Moki Manifest v3 / v0.39.0 React plugin manifest, source safety, headless setup contract, HTML syntax/size, and zip layout."""

from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PLUGIN_DIR = ROOT / "plugin"
SRC_DIR = ROOT / "src"
ALLOWED_TOP_LEVEL = {"plugin.json", "skills", "mcp", "runtimes", "resources", "licenses"}
MAX_HTML_BYTES = 2 * 1024 * 1024

FORBIDDEN_SRC_PATTERNS = [
    (r"\bwindow\.alert\s*\(", "window.alert is blocked in Moki sandbox"),
    (r"\bwindow\.confirm\s*\(", "window.confirm is blocked in Moki sandbox"),
    (r"\bwindow\.prompt\s*\(", "window.prompt is blocked in Moki sandbox"),
    (r"\beval\s*\(", "eval() is forbidden by Moki CSP"),
    (r"\bnew\s+Function\s*\(", "new Function() is forbidden by Moki CSP"),
    (r"\bdocument\.write\s*\(", "document.write() is forbidden"),
    (r"\bdangerouslySetInnerHTML\b", "dangerouslySetInnerHTML risks XSS"),
    (r"\.innerHTML\s*=", "raw .innerHTML assignment risks XSS"),
    (r"\blocalStorage\b", "localStorage is unavailable in opaque-origin srcdoc sandbox"),
    (r"\bsessionStorage\b", "sessionStorage is unavailable in opaque-origin srcdoc sandbox"),
]


def check_manifest() -> tuple[str, str]:
    manifest_path = PLUGIN_DIR / "plugin.json"
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    fmt = data.get("format_version")
    assert fmt in (2, 3), f"format_version must be 2 or 3, got {fmt}"
    name = data.get("name", "")
    assert re.match(r"^[a-z0-9]+(?:-[a-z0-9]+)*$", name), f"invalid plugin name: {name}"
    ver = data.get("version", "")
    assert re.match(r"^\d+\.\d+\.\d+$", ver), f"invalid SemVer version: {ver}"
    min_host = data.get("min_host_version", "")
    assert re.match(r"^\d+\.\d+\.\d+$", min_host), f"invalid min_host_version: {min_host}"
    if fmt == 3:
        assert tuple(int(x) for x in min_host.split(".")) >= (0, 38, 0), (
            f"format_version=3 requires min_host_version >= 0.38.0, got {min_host}"
        )
        icon_rel = data.get("icon", "")
        if icon_rel:
            icon_file = PLUGIN_DIR / icon_rel
            assert icon_file.is_file(), f"missing declared icon: {icon_rel}"
            assert icon_file.stat().st_size <= 256 * 1024, f"icon exceeds 256 KiB: {icon_rel}"

    # Verify package.json and Go server version match plugin.json
    pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    assert pkg.get("version") == ver, f"package.json version {pkg.get('version')} != plugin.json {ver}"

    go_cfg = (ROOT / "server" / "internal" / "config" / "config.go").read_text(encoding="utf-8")
    assert f'Version    = "{ver}"' in go_cfg, f"Go config.Version mismatch with {ver}"

    # Verify cross-platform server configs exist
    for plat in data.get("platforms", []):
        cfg = PLUGIN_DIR / "mcp" / name / f"server.{plat['os']}-{plat['arch']}.json"
        assert cfg.is_file(), f"missing platform server config: {cfg}"

    return name, ver


def check_source_safety() -> None:
    for path in SRC_DIR.rglob("*"):
        if not path.is_file() or path.suffix not in {".ts", ".tsx", ".js", ".jsx"}:
            continue
        # dev-playground 与 test 文件不进入生产单文件 HTML
        rel = path.relative_to(SRC_DIR).as_posix()
        if rel.startswith("entries/dev-playground/") or rel.startswith("test/"):
            continue
        text = path.read_text(encoding="utf-8")
        for pat, reason in FORBIDDEN_SRC_PATTERNS:
            assert not re.search(pat, text), f"src/{rel} violates sandbox rule ({reason}): {pat}"


def check_html_files(expected_version: str) -> None:
    html_files = sorted((PLUGIN_DIR / "resources").glob("*.html"))
    assert html_files, "no built HTML files in plugin/resources/ (run npm run build:ui first)"

    for html_path in html_files:
        raw = html_path.read_bytes()
        assert len(raw) < MAX_HTML_BYTES, (
            f"{html_path.name} ({len(raw)} bytes) exceeds Moki 2 MiB limit"
        )
        text = raw.decode("utf-8")

        # 确认无外部相对路径 script/link（srcdoc opaque origin 无法加载）
        assert not re.search(r'<script[^>]+src=["\'](?!https://)', text, re.IGNORECASE), (
            f"{html_path.name} contains non-inlined <script src=...>"
        )
        assert not re.search(r'<link[^>]+href=["\'](?!https://)', text, re.IGNORECASE), (
            f"{html_path.name} contains non-inlined <link href=...>"
        )

        # 确认双套明暗主题与宿主上下文同步已打包进去（兼容 LightningCSS 压缩去引号）
        assert re.search(r'data-theme=["\']?dark["\']?', text) and re.search(
            r'data-theme=["\']?light["\']?', text
        ), f"{html_path.name} missing dual light/dark theme variables"
        assert "ui/notifications/host-context-changed" in text, (
            f"{html_path.name} missing host-context-changed listener"
        )
        assert expected_version in text, (
            f"{html_path.name} missing synced plugin version {expected_version}"
        )

        # 校验内联 <script> 语法合法（type="module" 使用 .mjs）
        matches = list(
            re.finditer(r"<script([^>]*)>(.*?)</script>", text, flags=re.DOTALL | re.IGNORECASE)
        )
        assert matches, f"{html_path.name} has no inline <script> blocks"
        for idx, m in enumerate(matches):
            attrs, body = m.group(1), m.group(2)
            if not body.strip():
                continue
            suffix = ".mjs" if re.search(r'type\s*=\s*["\']?module', attrs, re.IGNORECASE) else ".js"
            with tempfile.NamedTemporaryFile("w", suffix=suffix, encoding="utf-8", delete=True) as tmp:
                tmp.write(body)
                tmp.flush()
                proc = subprocess.run(["node", "--check", tmp.name], capture_output=True, text=True)
                assert proc.returncode == 0, (
                    f"{html_path.name} script #{idx} ({suffix}) syntax error:\n{proc.stderr}"
                )

    wb_text = (PLUGIN_DIR / "resources" / "workbench-app.html").read_text(encoding="utf-8")
    assert 'data-sensitive' in wb_text, "workbench-app.html missing data-sensitive isolation"
    assert "ui/update-model-context" in wb_text, "workbench-app.html missing update-model-context"
    assert "ez-assistant/register-actions" in wb_text, "workbench-app.html missing register-actions"
    assert "ez-assistant/send-message" in wb_text, "workbench-app.html missing send-message bridge"

    card_text = (PLUGIN_DIR / "resources" / "chart-card.html").read_text(encoding="utf-8")
    assert "ui/notifications/size-changed" in card_text, "chart-card.html missing size-changed reporting"
    assert "ez-assistant/open-app" in card_text, "chart-card.html missing open-app integration"
    assert "ez-assistant/send-message" in card_text, "chart-card.html missing send-message bridge"


def check_zip(zip_path: Path, plugin_name: str, expected_version: str) -> None:
    assert zip_path.is_file(), f"zip artifact not found: {zip_path}"
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = zf.namelist()
        assert "plugin.json" in names, "zip root must directly contain plugin.json"
        for n in names:
            assert ".DS_Store" not in n, f"zip contains .DS_Store: {n}"
            top = n.split("/", 1)[0]
            assert top in ALLOWED_TOP_LEVEL, f"unexpected top-level entry in zip: {top}"
        assert f"runtimes/macos-arm64/{plugin_name}-mcp" in names, "missing macos-arm64 binary"
        assert f"runtimes/windows-x64/{plugin_name}-mcp.exe" in names, "missing windows-x64 binary"
        assert "resources/workbench-app.html" in names, "missing resources/workbench-app.html"
        assert "resources/chart-card.html" in names, "missing resources/chart-card.html"
        manifest = json.loads(zf.read("plugin.json").decode("utf-8"))
        assert manifest["version"] == expected_version


def check_headless_contract() -> None:
    """Align with moki-plugin-vetter MKI-005: verify MCP server declares ez-assistant/setup, hot_tools, secret_ref_fields, and structured auth_required."""
    mcp_go = (ROOT / "server" / "internal" / "mcp" / "server.go").read_text(encoding="utf-8")
    assert "ez-assistant/setup" in mcp_go, "MCP server missing _meta[\"ez-assistant/setup\"] declaration (MKI-005)"
    assert '"hot_tools"' in mcp_go, "MCP server missing capabilities.experimental[\"ez-assistant\"].setup.hot_tools"
    assert '"secret_ref_fields"' in mcp_go, "MCP server missing secret_ref_fields mapping for SecretVault injection"
    assert '"auth_required"' in mcp_go, "MCP server missing structured auth_required error contract (MKI-005)"


def main() -> None:
    plugin_name, ver = check_manifest()
    check_source_safety()
    check_headless_contract()
    check_html_files(ver)
    if len(sys.argv) > 1:
        check_zip(Path(sys.argv[1]), plugin_name, ver)
    print(f"[OK] {plugin_name} v{ver} manifest, React source safety, v0.39.0 headless contract, single-file HTML & package checks passed.")


if __name__ == "__main__":
    main()
