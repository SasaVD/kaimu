import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_MODEL_ID, getModel } from "../config";
import { firstRunModel } from "./useSubscriptionCli";

describe("chat with only a Claude Code subscription", () => {
  it("starts on Claude Code when nothing else is set up", () => {
    const model = firstRunModel(DEFAULT_MODEL_ID, true, false);
    expect(model && getModel(model).provider).toBe("claude-cli");
  });

  it("never replaces a choice or a provider the user already has", () => {
    expect(firstRunModel("claude-opus-cli", true, false)).toBeNull();
    expect(firstRunModel(DEFAULT_MODEL_ID, true, true)).toBeNull();
    expect(firstRunModel(DEFAULT_MODEL_ID, false, false)).toBeNull();
  });

  it("an installed CLI unlocks the composer", () => {
    const app = readFileSync(new URL("../../../app/App.tsx", import.meta.url), "utf8");
    expect(app).toContain("const hasComposer = hasProvider || hasSubscriptionCli;");
  });
});
