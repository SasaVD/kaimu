import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  shadowInstanceStatus: vi.fn(),
  shadowInstanceCreate: vi.fn(),
  shadowInstanceDiscard: vi.fn(),
  shadowReview: vi.fn(),
}));
vi.mock("./native", () => ({ native }));

import {
  copyNotice,
  isIsolatedSession,
  newIsolatedSessionId,
  openCopy,
  releaseCopy,
  withIsolation,
} from "./shadow";

const ROOT = "/site";
const real = { getCwd: () => "/site/src", getWorkspaceRoot: () => ROOT };
const change = { path: "a.astro", kind: "modified", projectHash: "1", copyHash: "2" };

beforeEach(() => {
  vi.resetAllMocks();
  native.shadowInstanceStatus.mockResolvedValue(null);
  native.shadowInstanceCreate.mockImplementation(async (_root: string, key: string) => ({
    shadowRoot: `/copies/${key}`,
  }));
});

describe("which files a session works on", () => {
  it("leaves ordinary sessions on the real project while isolated ones run", async () => {
    await openCopy(newIsolatedSessionId(), ROOT);
    expect(isIsolatedSession("s-abc")).toBe(false);
    expect(withIsolation("s-abc", real)).toBe(real);
  });

  it("gives every isolated session its own copy", async () => {
    const [a, b] = [newIsolatedSessionId(), newIsolatedSessionId()];
    await Promise.all([openCopy(a, ROOT), openCopy(b, ROOT)]);
    expect(withIsolation(a, real).getCwd()).toBe(`/copies/${a}`);
    expect(withIsolation(b, real).getWorkspaceRoot()).toBe(`/copies/${b}`);
  });

  it("never falls back to the project when the copy cannot be created", async () => {
    const id = newIsolatedSessionId();
    native.shadowInstanceCreate.mockRejectedValue(new Error("disk full"));
    await expect(openCopy(id, ROOT)).rejects.toThrow("disk full");
    expect(withIsolation(id, real).getCwd()).toBeNull();
    expect(withIsolation(id, real).getWorkspaceRoot()).toBeNull();
  });

  it("opens an existing copy instead of replacing it", async () => {
    native.shadowInstanceStatus.mockResolvedValue({ shadowRoot: "/copies/old" });
    const id = newIsolatedSessionId();
    await openCopy(id, ROOT);
    expect(native.shadowInstanceCreate).not.toHaveBeenCalled();
    expect(withIsolation(id, real).getCwd()).toBe("/copies/old");
  });
});

describe("deleting an isolated chat", () => {
  beforeEach(() => native.shadowInstanceStatus.mockResolvedValue({ shadowRoot: "/copies/x" }));

  it("keeps the copy while it has unapplied changes", async () => {
    native.shadowReview.mockResolvedValue([change]);
    const id = newIsolatedSessionId();
    expect(await releaseCopy(id, ROOT)).toBe(false);
    expect(native.shadowInstanceDiscard).not.toHaveBeenCalled();
    expect(copyNotice(id)).toContain("not applied");
  });

  it("keeps the copy when it cannot be checked", async () => {
    native.shadowReview.mockRejectedValue(new Error("unreadable"));
    expect(await releaseCopy(newIsolatedSessionId(), ROOT)).toBe(false);
    expect(native.shadowInstanceDiscard).not.toHaveBeenCalled();
  });

  it("removes a copy with nothing left to apply", async () => {
    native.shadowReview.mockResolvedValue([]);
    const id = newIsolatedSessionId();
    expect(await releaseCopy(id, ROOT)).toBe(true);
    expect(native.shadowInstanceDiscard).toHaveBeenCalledWith(ROOT, id);
  });
});

it("the copy is opened before anything in a turn can run a tool", () => {
  const src = readFileSync(new URL("./transport.ts", import.meta.url), "utf8");
  const open = src.indexOf("await openCopy(sessionId");
  expect(open).toBeGreaterThan(0);
  expect(open).toBeLessThan(src.indexOf("executeReflexCalls(decision.calls"));
  expect(open).toBeLessThan(src.indexOf("await runCliTurnStream("));
});
