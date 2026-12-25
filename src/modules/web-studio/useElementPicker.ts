import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { native } from "@/modules/ai/lib/native";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { useProjectRuntime } from "@/modules/workspace/runtimeContext";
import { describeElement, parsePickedElement, type PickedElement } from "./elementContext";

/** What a click does: hand the element to the agent, or open the editor. */
export type PickMode = "agent" | "edit";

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
  const [mode, setMode] = useState<PickMode | null>(null);
  const [editing, setEditing] = useState<PickedElement | null>(null);
  const active = mode !== null;
  const [error, setError] = useState<string | null>(null);

  const frameUrl = proxy && proxy.target === target ? withPort(url, proxy.port) : url;
  const proxied = frameUrl !== url;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const sendToAgent = useCallback(
    (picked: PickedElement, text?: string | null) => {
      if (text) attachSelection(text, "preview");
      else void describeElement(picked, root, native).then((t) => attachSelection(t, "preview"));
    },
    [attachSelection, root],
  );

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
  useEffect(() => {
    setMode(null);
    setEditing(null);
  }, [url]);

  // The page handles Escape itself, but only once it has keyboard focus. After
  // the toolbar click the focus is still here.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (!cancelsPicking(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setMode(null);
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
        if (modeRef.current) tellPage(true);
      } else if (type === "kaimu:pick-cancel") {
        setMode(null);
      } else if (type === "kaimu:picked" && modeRef.current) {
        const wanted = modeRef.current;
        setMode(null);
        const picked = parsePickedElement(e.data);
        if (!picked) return;
        if (wanted === "edit") setEditing(picked);
        else sendToAgent(picked);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [frame, frameUrl, proxied, sendToAgent, tellPage]);

  const toggle = useCallback(async (next: PickMode) => {
    if (target === null) return;
    if (modeRef.current === next) {
      setMode(null);
      return;
    }
    try {
      const port = await invoke<number>("preview_proxy_start", { port: target });
      setProxy({ target, port });
      setError(null);
      setMode(next);
    } catch (e) {
      setError(`Element picker could not start: ${String(e)}`);
    }
  }, [target]);

  const closeEditor = useCallback(() => setEditing(null), []);

  return {
    available: target !== null,
    mode,
    error,
    frameUrl,
    toggle,
    root,
    editing,
    closeEditor,
    sendToAgent,
  };
}
