import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Fork vs isolated agent. Fork branches the CONVERSATION on the same project
 * files; an isolated agent gets its own copy of the FILES. Every entry point
 * has to make that difference clear.
 */

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const chat = read("./AiChat.tsx");
const strip = read("./ShadowStrip.tsx");
const store = read("../store/chatStore.ts");

describe("fork discoverability", () => {
  it("uses the recognizable GitFork icon, not a hand-rolled arrow SVG", () => {
    expect(chat).toContain("GitForkIcon");
    expect(chat).not.toMatch(/<svg[^>]*viewBox="0 0 16 16"[^>]*>\s*<path d="M5 3v4/);
  });

  it("the fork button reveals on message hover, same contract as CopyButton", () => {
    // 2026-11-16: hover-only again (matching CopyButton) - the two message
    // actions must behave identically. The discoverability concern the old
    // opacity-70 pin addressed is now covered by the session-menu entry and
    // tooltip. Scoped to ForkButton's own class string, not the whole file.
    const fork = chat.slice(
      chat.indexOf('title="Fork: branch the conversation'),
      chat.indexOf("function CommandSnippet"),
    );
    expect(fork).toContain("opacity-0 group-hover/msg:opacity-100");
  });

  it("the fork tooltip names the feature and cross-references Shadow", () => {
    expect(chat).toContain('title="Fork: branch the conversation');
    expect(chat).toContain("To isolate FILES, start a New isolated agent");
  });

  it("forked sessions are titled after their origin (recognizable later)", () => {
    // A session named "Fork" tells the user nothing once they have three.
    expect(store).toContain('title: `Fork \u00B7 ${originTitle}`');
    expect(store).toContain("const originTitle =");
  });
});

describe("isolated agent discoverability", () => {
  it("the session menu entry explains itself in one line plus a tooltip", () => {
    const menu = read("./AiMiniWindow.tsx");
    expect(menu).toContain("New isolated agent");
    expect(menu).toContain("(Fork branches the conversation only.)");
  });

  it("the actions are Review, Apply and Discard, never Merge", () => {
    const review = read("./AgentReview.tsx");
    expect(strip).toMatch(/>\n\s*Review\n\s*<\/Button>/);
    expect(strip).toMatch(/>\n\s*Discard\n\s*<\/Button>/);
    expect(review).toContain("Apply ${picked.size}");
    expect(strip + review).not.toMatch(/>\s*Merge\s*<\/Button>/);
  });
});
