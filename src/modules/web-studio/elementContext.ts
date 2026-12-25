import type { NativeClient } from "@/modules/ai/lib/native";
import { lineAt, locateTag } from "./markup";

/** What `pick.js` reports. It comes from the previewed page: untrusted. */
export type PickedElement = {
  file: string | null;
  loc: string | null;
  tag: string;
  className: string;
  text: string;
  /** What was clicked, when only a parent of it has a source position. */
  inner: { tag: string; alt: string } | null;
  /** CSS rules applying to the clicked element, with their source files. */
  css: { file: string; selector: string }[];
};

const isTag = (v: unknown): v is string => typeof v === "string" && /^[a-z][\w.:-]{0,60}$/i.test(v);

export function parsePickedElement(data: unknown): PickedElement | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  if (!isTag(d.tag)) return null;
  const inner = d.inner as Record<string, unknown> | null | undefined;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  return {
    file: str(d.file, 4096) || null,
    loc: str(d.loc, 32) || null,
    tag: d.tag,
    className: str(d.className, 1000),
    text: str(d.text, 200),
    inner: inner && isTag(inner.tag) ? { tag: inner.tag, alt: str(inner.alt, 1000) } : null,
    css: (Array.isArray(d.css) ? d.css : []).slice(0, 200).flatMap((r: Record<string, unknown> | null) => {
      const rule = { file: str(r?.file, 4096), selector: str(r?.selector, 2000) };
      return rule.file && rule.selector ? [rule] : [];
    }),
  };
}

/** Project-relative path, or null when the file is outside the project. */
export function relativeToRoot(file: string, root: string): string | null {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const path = norm(file);
  const base = `${norm(root)}/`;
  if (!path.startsWith(base)) return null;
  const rel = path.slice(base.length);
  return rel.split("/").includes("..") ? null : rel;
}

/** Page text must not be able to close the <selection> block it sits in. */
export const clean = (s: string) => s.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();

/** The text attached to the agent's composer for a picked element. */
export async function describeElement(
  picked: PickedElement,
  root: string | null,
  client: Pick<NativeClient, "readFile">,
): Promise<string> {
  const rel = picked.file && root ? relativeToRoot(picked.file, root) : null;
  let where = "source: unknown, find it by the tag, classes and text below";
  if (rel) {
    let line: number | null = null;
    try {
      const file = await client.readFile(`${root!.replace(/[\\/]+$/, "")}/${rel}`);
      if (file.kind === "text" && picked.loc) {
        const tag = locateTag(file.content, picked.loc, picked.tag);
        // No exact match (a dynamic tag, or an edit since the page loaded):
        // the reported line is still the best hint.
        line = tag ? lineAt(file.content, tag.start) : parseInt(picked.loc, 10) || null;
      }
    } catch {
      // Unreadable right now; the path alone is still useful.
    }
    where = `source: ${rel}${line ? `:${line}` : ""}`;
  }
  return [
    "Element picked in the live preview",
    where,
    `tag: ${picked.tag}`,
    picked.className && `class: ${clean(picked.className)}`,
    picked.text && `text: ${clean(picked.text)}`,
    picked.inner &&
      `clicked: ${picked.inner.tag} inside it${picked.inner.alt ? ` (alt: ${clean(picked.inner.alt)})` : ""}`,
  ]
    .filter(Boolean)
    .join("\n");
}
