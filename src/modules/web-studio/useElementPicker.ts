import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { native } from "@/modules/ai/lib/native";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { useProjectRuntime } from "@/modules/workspace/runtimeContext";
import { describeElement, parsePickedElement } from "./elementContext";

/** Port of a dev server the proxy can stand in front of, else null. */
export function localDevPort(url: string): number | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(u.hostname)) return null;
    return u.port ? Number(u.port) : 80;
  } catch {
    return null;
  }
}

export function withPort(url: string, port: number): string {
  const u = new URL(url);
  u.port = String(port);
  return u.toString();
}

/** Escape cancels, except while it is closing an input-method popup. */
export function cancelsPicking(e: Pick<KeyboardEvent, "key" | "isComposing">): boolean {
  return e.key === "Escape" && !e.isComposing;
}

/**
 * Click an element in the preview, get it attached to the agent's composer.
 * The page is served through the preview proxy only once the picker has been
 * used, so an ordinary preview still talks straight to the dev server.
 */
export function useElementPicker(url: string, frame: RefObject<HTMLIFrameElement | null>) {
  const root = useProjectRuntime()?.root ?? null;
  const attachSelection = useChatStore((s) => s.attachSelection);
  const target = localDevPort(url);
  const [proxy, setProxy] = useState<{ target: number; port: number } | null>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const frameUrl = proxy && proxy.target === target ? withPort(url, proxy.port) : url;
  const proxied = frameUrl !== url;
  const activeRef = useRef(active);
  activeRef.current = active;

  const tellPage = useCallback(
    (on: boolean) => {
      if (!proxied) return;
      frame.current?.contentWindow?.postMessage(
        { type: "kaimu:pick", on },
        new URL(frameUrl).origin,
      );
    },
    [frame, frameUrl, proxied],
  );

  useEffect(() => tellPage(active), [active, tellPage]);
  useEffect(() => setActive(false), [url]);

  // The page handles Escape itself, but only once it has keyboard focus. After
  // the toolbar click the focus is still here.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (!cancelsPicking(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setActive(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active]);

  useEffect(() => {
    if (!proxied) return;
    const origin = new URL(frameUrl).origin;
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.origin !== origin) return;
      const type = (e.data as { type?: unknown } | null)?.type;
      if (type === "kaimu:ready") {
        if (activeRef.current) tellPage(true);
      } else if (type === "kaimu:pick-cancel") {
        setActive(false);
      } else if (type === "kaimu:picked" && activeRef.current) {
        setActive(false);
        const picked = parsePickedElement(e.data);
        if (picked) {
          void describeElement(picked, root, native).then((text) =>
            attachSelection(text, "preview"),
          );
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [attachSelection, frame, frameUrl, proxied, root, tellPage]);

  const toggle = useCallback(async () => {
    if (target === null) return;
    if (activeRef.current) {
      setActive(false);
      return;
    }
    try {
      const port = await invoke<number>("preview_proxy_start", { port: target });
      setProxy({ target, port });
      setError(null);
      setActive(true);
    } catch (e) {
      setError(`Element picker could not start: ${String(e)}`);
    }
  }, [target]);

  return { available: target !== null, active, error, frameUrl, toggle };
}
