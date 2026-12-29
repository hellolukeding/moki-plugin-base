#!/usr/bin/env node
/**
 * 依次将每个 React 入口使用 Vite + vite-plugin-singlefile 构建为独立的单文件 HTML，
 * 复制到 plugin/resources/<entry>.html 并同步到 server/internal/ui/assets/<entry>.html，
 * 同时校验产物严格小于 Moki 2 MiB 沙箱硬上限。
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const tmpRoot = path.join(rootDir, ".build-tmp");
const pluginResourcesDir = path.join(rootDir, "plugin", "resources");
const serverAssetsDir = path.join(rootDir, "server", "internal", "ui", "assets");

const MAX_HTML_BYTES = 2 * 1024 * 1024;
const ENTRIES = ["workbench-app", "chart-card"];

fs.mkdirSync(pluginResourcesDir, { recursive: true });
fs.mkdirSync(serverAssetsDir, { recursive: true });

function findSingleHtml(dir) {
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.name.endsWith(".html")) {
        return full;
      }
    }
  }
  return null;
}

const viteBin = path.join(
  rootDir,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "vite.cmd" : "vite"
);

for (const entry of ENTRIES) {
  console.log(`\n==> Building single-file UI entry: ${entry}`);
  execFileSync(viteBin, ["build"], {
    cwd: rootDir,
    stdio: "inherit",
    env: {
      ...process.env,
      MOKI_UI_ENTRY: entry,
    },
  });

  const entryTmpDir = path.join(tmpRoot, entry);
  const builtHtml = findSingleHtml(entryTmpDir);
  if (!builtHtml) {
    throw new Error(`No HTML output generated for entry "${entry}" in ${entryTmpDir}`);
  }

  const stat = fs.statSync(builtHtml);
  const kb = (stat.size / 1024).toFixed(1);
  const pct = ((stat.size / MAX_HTML_BYTES) * 100).toFixed(1);
  if (stat.size >= MAX_HTML_BYTES) {
    throw new Error(
      `[FAIL] ${entry}.html size ${kb} KiB exceeds Moki 2 MiB limit (${MAX_HTML_BYTES} bytes)!`
    );
  }

  const targetPluginHtml = path.join(pluginResourcesDir, `${entry}.html`);
  const targetServerHtml = path.join(serverAssetsDir, `${entry}.html`);
  fs.copyFileSync(builtHtml, targetPluginHtml);
  fs.copyFileSync(builtHtml, targetServerHtml);

  console.log(
    `[OK] ${entry}.html -> ${kb} KiB (${pct}% of 2 MiB limit) synced to plugin/resources & server/internal/ui/assets`
  );
}

fs.rmSync(tmpRoot, { recursive: true, force: true });
