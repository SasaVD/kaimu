import type { NativeClient } from "@/modules/ai/lib/native";

/** What `pick.js` reports. It comes from the previewed page: untrusted. */
export type PickedElement = {
  file: string | null;
  loc: string | null;
  tag: string;
  className: string;
  text: string;
};

export function parsePickedElement(data: unknown): PickedElement | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  if (typeof d.tag !== "string" || !/^[a-z][\w.:-]{0,60}$/i.test(d.tag)) return null;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  return {
    file: str(d.file, 4096) || null,
    loc: str(d.loc, 32) || null,
    tag: d.tag,
    className: str(d.className, 1000),
    text: str(d.text, 200),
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

/**
 * Line where the element's tag opens. Astro reports the END of the opening tag,
 * which is lines away when attributes wrap, so search back from there.
 */
export function openingLine(source: string, loc: string, tag: string): number | null {
  const [line, column] = loc.split(":").map(Number);
  const lines = source.split("\n");
  if (!Number.isInteger(line) || line < 1 || line > lines.length) return null;
  const before = [
    ...lines.slice(0, line - 1),
    lines[line - 1].slice(0, Number.isInteger(column) ? column - 1 : undefined),
  ].join("\n");
  const name = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let start = -1;
  for (const m of before.matchAll(new RegExp(`<${name}(?=[\\s/>]|$)`, "gi"))) start = m.index;
  // A dynamic tag (`<Tag>`) renders under another name: keep Astro's line.
  return start < 0 ? line : before.slice(0, start).split("\n").length;
}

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
      if (file.kind === "text" && picked.loc) line = openingLine(file.content, picked.loc, picked.tag);
    } catch {
      // Unreadable right now; the path alone is still useful.
    }
    where = `source: ${rel}${line ? `:${line}` : ""}`;
  }
  // Page text must not be able to close the <selection> block it sits in.
  const clean = (s: string) => s.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  return [
    "Element picked in the live preview",
    where,
    `tag: ${picked.tag}`,
    picked.className && `class: ${clean(picked.className)}`,
    picked.text && `text: ${clean(picked.text)}`,
  ]
    .filter(Boolean)
    .join("\n");
}
