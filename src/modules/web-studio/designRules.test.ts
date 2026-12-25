import { describe, expect, it, vi } from "vitest";
import type { NativeClient } from "@/modules/ai/lib/native";
import { loadDesignRules, withDesignRules } from "./designRules";

const client = (readFile: unknown) =>
  ({ readFile }) as unknown as Pick<NativeClient, "readFile">;

describe("KAIMU.md design rules", () => {
  it("reads the file from the workspace root only", async () => {
    const readFile = vi.fn(async () => ({ kind: "text", content: " # Tokens \n" }));
    expect(await loadDesignRules("/sites/acme/", client(readFile))).toBe("# Tokens");
    expect(readFile.mock.calls).toEqual([["/sites/acme/KAIMU.md"]]);
  });

  it("is empty when the file is missing or not text", async () => {
    const missing = client(async () => { throw new Error("ENOENT"); });
    const binary = client(async () => ({ kind: "binary", size: 4 }));
    expect(await loadDesignRules("/p", missing)).toBe("");
    expect(await loadDesignRules("/p", binary)).toBe("");
  });

  it("caps oversized files", async () => {
    const big = client(async () => ({ kind: "text", content: "x".repeat(50_000) }));
    expect(await loadDesignRules("/p", big)).toHaveLength(32 * 1024);
  });

  it("wraps CLI prompts only when rules exist, keeping the user text last", () => {
    expect(withDesignRules("fix the hero", "")).toBe("fix the hero");
    const out = withDesignRules("fix the hero", "gap: 8px");
    expect(out).toContain("gap: 8px");
    expect(out.endsWith("\n\nfix the hero")).toBe(true);
  });
});
