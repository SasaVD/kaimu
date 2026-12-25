import type { NativeClient } from "@/modules/ai/lib/native";

/**
 * KAIMU.md: a project's layout tokens, motion rules and viewport guidance.
 * Read from the workspace root only; it describes one site, so unlike KAI.md
 * it is never inherited from parent directories.
 */
export const DESIGN_RULES_FILE = "KAIMU.md";
const MAX_CHARS = 32 * 1024;

export async function loadDesignRules(
  workspaceRoot: string,
  client: Pick<NativeClient, "readFile">,
): Promise<string> {
  const root = workspaceRoot.replace(/\\/g, "/").replace(/\/+$/, "");
  try {
    const file = await client.readFile(`${root}/${DESIGN_RULES_FILE}`);
    return file.kind === "text" ? file.content.slice(0, MAX_CHARS).trim() : "";
  } catch {
    // Most projects have no KAIMU.md.
    return "";
  }
}

/**
 * Subscription CLIs (Claude Code, Codex) never see KAI's system prompt, so the
 * rules travel with the first message of each CLI process.
 */
export function withDesignRules(text: string, rules: string): string {
  if (!rules) return text;
  return `<project-design-rules source="${DESIGN_RULES_FILE}">\n${rules}\n</project-design-rules>\n\n${text}`;
}
