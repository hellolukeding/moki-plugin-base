import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const manifestPath = path.resolve(__dirname, "plugin/plugin.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as {
  name: string;
  version: string;
  display_name: string;
};

/**
 * Moki 单文件构建入口映射：
 * 通过环境变量 MOKI_UI_ENTRY 指定构建单个入口（workbench-app / chart-card），
 * 由 scripts/build_ui.mjs 依次构建为独立的单文件 HTML 并输出到 plugin/resources/。
 */
const ENTRY_MAP: Record<string, string> = {
  "workbench-app": path.resolve(__dirname, "src/entries/workbench/index.html"),
  "chart-card": path.resolve(__dirname, "src/entries/chart-card/index.html"),
};

export default defineConfig(({ command }) => {
  const entryKey = process.env.MOKI_UI_ENTRY || "workbench-app";
  const isBuild = command === "build";
  const inputHtml = ENTRY_MAP[entryKey];

  if (isBuild && !inputHtml) {
    throw new Error(
      `Unknown MOKI_UI_ENTRY="${entryKey}". Expected one of: ${Object.keys(ENTRY_MAP).join(", ")}`
    );
  }

  return {
    plugins: [
      react(),
      tailwindcss(),
      ...(isBuild
        ? [
            viteSingleFile({
              removeViteModuleLoader: true,
              deleteInlinedFiles: true,
            }),
          ]
        : []),
    ],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "src"),
      },
    },
    define: {
      __MOKI_PLUGIN_NAME__: JSON.stringify(manifest.name),
      __MOKI_PLUGIN_DISPLAY_NAME__: JSON.stringify(manifest.display_name),
      __MOKI_PLUGIN_VERSION__: JSON.stringify(manifest.version),
    },
    build: {
      target: "es2020",
      outDir: path.resolve(__dirname, ".build-tmp", entryKey),
      emptyOutDir: true,
      assetsInlineLimit: 100_000_000,
      cssCodeSplit: false,
      sourcemap: false,
      minify: "esbuild",
      rollupOptions: {
        input: inputHtml,
      },
    },
    server: {
      port: 5178,
      strictPort: false,
    },
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: ["./src/test/setup.ts"],
    },
  };
});
