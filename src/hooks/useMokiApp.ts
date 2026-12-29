import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import {
  MokiBridge,
  type MokiActionHandler,
  type MokiDeclaredAction,
  type MokiModelContextPayload,
} from "@/lib/moki-bridge";

/**
 * 在 React 组件中建立并复用一个 Moki MCP Apps 桥接实例：
 * - 自动执行 ui/initialize 握手与主题实时同步
 * - 组件卸载时清理事件监听与计时器
 */
export function useMokiApp(appName: string, appVersion = __MOKI_PLUGIN_VERSION__) {
  const bridge = useMemo(
    () => new MokiBridge({ appName, appVersion }),
    [appName, appVersion]
  );

  useEffect(() => {
    void bridge.connect().catch(() => undefined);
    return () => {
      bridge.dispose();
    };
  }, [bridge]);

  const snapshot = useSyncExternalStore(
    bridge.subscribe,
    () => bridge.snapshot,
    () => bridge.snapshot
  );

  return { bridge, ...snapshot };
}

/**
 * 向主会话防抖上报当前工作台结构化上下文（经能力协商，绝不传任何密钥原文）。
 */
export function useMokiModelContext(
  bridge: MokiBridge,
  payload: MokiModelContextPayload | null
) {
  const serialized = payload ? JSON.stringify(payload) : "";
  useEffect(() => {
    if (!payload) return;
    bridge.updateModelContext(payload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, serialized]);
}

/**
 * 向 Moki 宿主注册工作台语义动作（ez-assistant/register-actions）。
 * handlers 通过 ref 保持最新引用，避免频繁重复向宿主发送注册请求。
 */
export function useMokiWorkbenchActions(
  bridge: MokiBridge,
  actions: MokiDeclaredAction[],
  handlers: Record<string, MokiActionHandler>
) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const schemaSignature = JSON.stringify(actions);

  useEffect(() => {
    const proxyHandlers: Record<string, MokiActionHandler> = {};
    for (const action of actions) {
      proxyHandlers[action.name] = (args) => {
        const fn = handlersRef.current[action.name];
        if (!fn) {
          return { ok: false, error: `未找到动作处理器：${action.name}` };
        }
        return fn(args);
      };
    }
    bridge.registerActions(actions, proxyHandlers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, schemaSignature]);
}

/**
 * 专为消息内卡片（kind: "card"）准备的自动高度上报 Hook：
 * 使用 ResizeObserver 监听根节点内容高度并通过 ui/notifications/size-changed 同步给 Moki。
 */
export function useCardAutoSize(bridge: MokiBridge, ready: boolean) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = containerRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;

    const measure = () => {
      const rect = node.getBoundingClientRect();
      const naturalHeight = Math.ceil(Math.max(rect.height, node.scrollHeight));
      if (naturalHeight > 0) {
        bridge.reportSize(naturalHeight);
      }
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    const rafId = window.requestAnimationFrame(measure);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [bridge, ready]);

  return containerRef;
}
