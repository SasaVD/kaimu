import { useEffect, useState } from "react";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { setDefaultModel } from "@/modules/settings/store";
import { DEFAULT_MODEL_ID, type ModelId } from "../config";
import { useChatStore } from "../store/chatStore";
import { ensureCliInstallProbed } from "./cliInstall";

const CLAUDE_MODEL: ModelId = "claude-sonnet-cli";

/** The model to start with when the shipped default has no key behind it. */
export function firstRunModel(
  current: ModelId,
  claudeInstalled: boolean,
  hasOtherProvider: boolean,
): ModelId | null {
  return claudeInstalled && !hasOtherProvider && current === DEFAULT_MODEL_ID
    ? CLAUDE_MODEL
    : null;
}

/**
 * True when a subscription CLI (Claude Code, Codex) can back the chat. With no
 * other provider set up, Claude Code also becomes the default model.
 */
export function useSubscriptionCli(ready: boolean, hasOtherProvider: boolean): boolean {
  const [installed, setInstalled] = useState({ any: false, claude: false });
  const defaultModel = usePreferencesStore((s) => s.defaultModelId);

  useEffect(() => {
    let alive = true;
    void ensureCliInstallProbed().then((found) => {
      if (!alive) return;
      setInstalled({
        any: [...found.values()].some(Boolean),
        claude: found.get("claude-cli") ?? false,
      });
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const model = firstRunModel(defaultModel, installed.claude, hasOtherProvider);
    if (!model) return;
    void setDefaultModel(model);
    // The open project already took the old default; it is restored only once.
    const chat = useChatStore.getState();
    if (chat.selectedModelId === DEFAULT_MODEL_ID) chat.setSelectedModelId(model);
  }, [ready, installed.claude, hasOtherProvider, defaultModel]);

  return installed.any;
}
