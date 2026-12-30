import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChartCardApp } from "@/entries/chart-card/ChartCardApp";
import { WorkbenchApp } from "@/entries/workbench/WorkbenchApp";
import { MokiBridge, applyMokiTheme, parseMcpToolPayload } from "@/lib/moki-bridge";

afterEach(() => {
  cleanup();
});

describe("Moki React Plugin Base", () => {
  it("applies light and dark native theme attributes and host CSS variables", () => {
    applyMokiTheme("dark", { "--ez-primary": "#34c79a" });
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(document.documentElement.style.getPropertyValue("--ez-primary")).toBe("#34c79a");

    applyMokiTheme("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("parses MCP structuredContent and JSON text payloads safely", () => {
    expect(parseMcpToolPayload({ structuredContent: { ok: true, count: 3 } })).toEqual({
      ok: true,
      count: 3,
    });
    expect(
      parseMcpToolPayload({ content: [{ type: "text", text: '{"mode":"external"}' }] })
    ).toEqual({ mode: "external" });
    expect(() =>
      parseMcpToolPayload({ isError: true, content: [{ type: "text", text: "连接失败" }] })
    ).toThrow("连接失败");
  });

  it("renders inline ChartCardApp and allows switching chart modes", () => {
    render(<ChartCardApp />);
    expect(screen.getByText("近 7 日业务处理趋势")).toBeInTheDocument();

    const barBtn = screen.getByRole("button", { name: "切换为柱状图" });
    expect(barBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(barBtn);
    expect(barBtn.getAttribute("aria-pressed")).toBe("true");

    const donutBtn = screen.getByRole("button", { name: "切换为占比图" });
    fireEvent.click(donutBtn);
    expect(donutBtn.getAttribute("aria-pressed")).toBe("true");
  });

  it("renders WorkbenchApp with tabs, record filtering, and data-sensitive credential isolation", () => {
    render(<WorkbenchApp />);
    expect(screen.getByText("近 7 日运行趋势")).toBeInTheDocument();

    // 切到记录与筛选并测试关键词搜索
    fireEvent.mouseDown(screen.getByRole("tab", { name: /记录与筛选/ }));
    fireEvent.click(screen.getByRole("tab", { name: /记录与筛选/ }));
    const searchInput = screen.getByLabelText("搜索业务记录");
    fireEvent.change(searchInput, { target: { value: "延迟" } });
    expect(screen.getAllByText("异常峰值延迟预警").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("Q4 渠道转化日报生成")).not.toBeInTheDocument();

    // 切到服务设置，验证本地 Docker / 外部服务切换与 data-sensitive 硬隔离
    fireEvent.mouseDown(screen.getByRole("tab", { name: /服务设置/ }));
    fireEvent.click(screen.getByRole("tab", { name: /服务设置/ }));
    const apiKeyInput = screen.getByLabelText(/鉴权凭据/);
    expect(apiKeyInput).toHaveAttribute("data-sensitive", "true");
    expect(apiKeyInput.closest('[data-sensitive="true"]')).not.toBeNull();

    // 切换到外部服务模式时隐藏 Docker 本地配置块
    fireEvent.click(screen.getByRole("button", { name: /外部 \/ 托管服务/ }));
    expect(screen.queryByText("本地 Docker 可覆盖参数")).not.toBeInTheDocument();
  });

  it("debounces repeated sendOrDraft calls in standalone mode", async () => {
    vi.useFakeTimers();
    try {
      const bridge = new MokiBridge({ appName: "test-app", appVersion: "0.4.0" });
      await bridge.connect();

      const first = await bridge.sendOrDraft("请分析本周趋势");
      expect(first).toEqual({ mode: "sent", queued: false });

      // 冷却窗口内连点自动防抖拦截
      const rapid = await bridge.sendOrDraft("请分析另一条记录");
      expect(rapid).toEqual({ mode: "debounced", reason: "cooldown" });

      // 超过 800ms 冷却但仍在 2000ms 同文去重窗口内
      vi.advanceTimersByTime(900);
      const dup = await bridge.sendOrDraft("请分析本周趋势");
      expect(dup).toEqual({ mode: "debounced", reason: "duplicate" });

      // 不同文本允许发送
      const diff = await bridge.sendOrDraft("请生成下周排期");
      expect(diff).toEqual({ mode: "sent", queued: false });

      bridge.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
