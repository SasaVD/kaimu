import { describe, expect, it } from "vitest";
import { cancelsPicking, localDevPort, withPort } from "./useElementPicker";

describe("element picker URLs", () => {
  it("serves local http dev servers only", () => {
    expect(localDevPort("http://localhost:4321/blog")).toBe(4321);
    expect(localDevPort("http://127.0.0.1:3000")).toBe(3000);
    expect(localDevPort("https://localhost:4321")).toBeNull();
    expect(localDevPort("https://site.webflow.io")).toBeNull();
    expect(localDevPort("http://localhost.evil.example:4321")).toBeNull();
    expect(localDevPort("")).toBeNull();
  });
  it("keeps path and query when moving to the proxy port", () => {
    expect(withPort("http://localhost:4321/a?b=1#c", 5000)).toBe("http://localhost:5000/a?b=1#c");
  });
});

describe("cancelsPicking", () => {
  it("reacts to Escape only, and not during text composition", () => {
    expect(cancelsPicking({ key: "Escape", isComposing: false })).toBe(true);
    expect(cancelsPicking({ key: "Escape", isComposing: true })).toBe(false);
    expect(cancelsPicking({ key: "Enter", isComposing: false })).toBe(false);
  });
});
