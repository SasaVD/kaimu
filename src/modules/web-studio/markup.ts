/** Just enough Astro/HTML parsing to edit one element without reformatting. */

export type Attr = {
  name: string;
  /** Range of the whole value, including quotes or braces. */
  start: number;
  end: number;
  quote: '"' | "'" | "`" | "" | "{" | null;
  /** Raw text between the delimiters. */
  value: string;
};

export type OpenTag = { name: string; start: number; end: number; selfClosing: boolean; attrs: Attr[] };

/** Offset just past a JS expression's closing brace, given its opening one. */
function endOfBraces(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i + 1;
    else if (c === '"' || c === "'") i = endOfString(src, i) - 1;
    else if (c === "`") i = endOfTemplate(src, i) - 1;
    else if (c === "/" && src[i + 1] === "*") i = until(src, "*/", i + 2) - 1;
    else if (c === "/" && src[i + 1] === "/") i = until(src, "\n", i + 2) - 1;
  }
  return src.length;
}

function until(src: string, text: string, from: number): number {
  const at = src.indexOf(text, from);
  return at < 0 ? src.length : at + text.length;
}

function endOfString(src: string, open: number): number {
  for (let i = open + 1; i < src.length; i++) {
    if (src[i] === "\\") i++;
    else if (src[i] === src[open]) return i + 1;
  }
  return src.length;
}

function endOfTemplate(src: string, open: number): number {
  for (let i = open + 1; i < src.length; i++) {
    if (src[i] === "\\") i++;
    else if (src[i] === "`") return i + 1;
    else if (src[i] === "$" && src[i + 1] === "{") i = endOfBraces(src, i + 1) - 1;
  }
  return src.length;
}

export function parseOpenTag(src: string, start: number): OpenTag | null {
  const name = /^<([A-Za-z][\w.:-]*)/.exec(src.slice(start, start + 100))?.[1];
  if (!name) return null;
  const attrs: Attr[] = [];
  let i = start + 1 + name.length;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) i++;
    else if (c === ">") return { name, start, end: i + 1, selfClosing: false, attrs };
    else if (c === "/" && src[i + 1] === ">") {
      return { name, start, end: i + 2, selfClosing: true, attrs };
    } else if (c === "{") {
      // {...spread} or {shorthand}
      const end = endOfBraces(src, i);
      attrs.push({ name: src.slice(i + 1, end - 1).trim(), start: i, end, quote: "{", value: "" });
      i = end;
    } else {
      const from = i;
      while (i < src.length && !/[\s=>{]/.test(src[i]) && !(src[i] === "/" && src[i + 1] === ">")) i++;
      if (i === from) return null;
      const attr = src.slice(from, i);
      let v = i;
      while (/\s/.test(src[v] ?? "")) v++;
      if (src[v] !== "=") {
        attrs.push({ name: attr, start: i, end: i, quote: null, value: "" });
        continue;
      }
      v++;
      while (/\s/.test(src[v] ?? "")) v++;
      const q = src[v];
      let end: number;
      if (q === '"' || q === "'") end = until(src, q, v + 1);
      else if (q === "`") end = endOfTemplate(src, v);
      else if (q === "{") end = endOfBraces(src, v);
      else {
        end = v;
        while (end < src.length && !/[\s>]/.test(src[end])) end++;
        attrs.push({ name: attr, start: v, end, quote: "", value: src.slice(v, end) });
        i = end;
        continue;
      }
      attrs.push({ name: attr, start: v, end, quote: q, value: src.slice(v + 1, end - 1) });
      i = end;
    }
  }
  return null;
}

/**
 * The opening tag behind Astro's `line:column`. Astro reports the position just
 * past the tag for elements with a closing tag, and just past the `<` for void
 * and self-closing ones (checked against 5.18). Null unless a tag of that name
 * fits exactly, so a stale position is never edited.
 */
export function locateTag(src: string, loc: string, name: string): OpenTag | null {
  const m = /^(\d+):(\d+)$/.exec(loc);
  if (!m) return null;
  let at = 0;
  for (let line = 1; line < Number(m[1]); line++) {
    at = src.indexOf("\n", at) + 1;
    if (at === 0) return null;
  }
  at += Number(m[2]) - 1;
  const matches = (tag: OpenTag | null) => tag?.name.toLowerCase() === name.toLowerCase();

  const here = parseOpenTag(src, at - 1);
  if (matches(here)) return here;
  if (src[at - 1] !== ">") return null;
  for (let s = src.lastIndexOf("<", at - 1); s >= 0; s = src.lastIndexOf("<", s - 1)) {
    const tag = parseOpenTag(src, s);
    if (matches(tag) && tag!.end === at) return tag;
    if (s === 0) break;
  }
  return null;
}

export function lineAt(src: string, offset: number): number {
  return src.slice(0, offset).split("\n").length;
}
