/** Finds plain CSS rules and the exact range of each value. */

export type CssDecl = { prop: string; value: string; start: number; end: number };
export type CssRule = { selector: string; at: string[]; start: number; decls: CssDecl[] };

/** At-rules that merely wrap ordinary rules. */
const GROUPING = /^@(media|supports|layer|container|scope)\b/i;

export function parseCssRules(src: string, from = 0, to = src.length): CssRule[] {
  const rules: CssRule[] = [];

  /** Next `{`, `}` or `;` outside comments, strings and parentheses. */
  const delimiter = (i: number): number => {
    let depth = 0;
    for (; i < to; i++) {
      const c = src[i];
      if (c === "/" && src[i + 1] === "*") {
        const end = src.indexOf("*/", i + 2);
        i = end < 0 ? to : end + 1;
      } else if (c === '"' || c === "'") {
        for (i++; i < to && src[i] !== c; i++) if (src[i] === "\\") i++;
      } else if (c === "(" || c === "[") depth++;
      else if (c === ")" || c === "]") depth--;
      else if (depth <= 0 && (c === "{" || c === "}" || c === ";")) return i;
    }
    return to;
  };
  /** Skips whitespace and comments. */
  const skip = (i: number): number => {
    for (;;) {
      while (i < to && /\s/.test(src[i])) i++;
      if (!src.startsWith("/*", i)) return i;
      const end = src.indexOf("*/", i + 2);
      if (end < 0) return to;
      i = end + 2;
    }
  };
  const skipBlock = (i: number): number => {
    for (;;) {
      const d = delimiter(i);
      if (d >= to || src[d] === "}") return d + 1;
      i = src[d] === "{" ? skipBlock(d + 1) : d + 1;
    }
  };
  const declarations = (i: number): [CssDecl[], number] => {
    const decls: CssDecl[] = [];
    for (;;) {
      i = skip(i);
      const d = delimiter(i);
      if (d < to && src[d] === "{") {
        i = skipBlock(d + 1);
        continue;
      }
      const m = /^([-\w]+)\s*:\s*/.exec(src.slice(i, d));
      if (m) {
        const start = i + m[0].length;
        const value = src.slice(start, d).trimEnd();
        decls.push({ prop: m[1], value, start, end: start + value.length });
      }
      if (d >= to || src[d] === "}") return [decls, d + 1];
      i = d + 1;
    }
  };
  const block = (i: number, at: string[]): number => {
    for (;;) {
      i = skip(i);
      const d = delimiter(i);
      if (d >= to || src[d] === "}") return d + 1;
      const prelude = src.slice(i, d).replace(/\/\*[\s\S]*?\*\//g, "").trim();
      if (src[d] === ";") i = d + 1;
      else if (GROUPING.test(prelude)) i = block(d + 1, [...at, prelude]);
      else if (prelude.startsWith("@")) i = skipBlock(d + 1);
      else {
        const [decls, end] = declarations(d + 1);
        rules.push({ selector: prelude, at, start: i, decls });
        i = end;
      }
    }
  };
  // A stray `}` ends a block early; carry on after it like browsers do.
  for (let i = from; i < to; ) i = block(i, []);
  return rules;
}

/**
 * One spelling for a selector written by hand and the same one read back from
 * the browser, where Astro has added its scope attribute.
 */
export function normalizeSelector(selector: string): string {
  return selector
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\[data-astro-cid-[\w-]+\]|:where\(\.astro-[\w-]+\)|\.astro-[\w-]+/g, "")
    .replace(/:global\(((?:[^()]|\([^()]*\))*)\)/g, "$1")
    .replace(/["']/g, "")
    .replace(/\s+/g, " ")
    .replace(/ ?([>+~,()=]) ?/g, "$1")
    .trim()
    .toLowerCase();
}

/** Rules in a file: the whole file for .css, the <style> blocks for .astro. */
export function rulesInFile(file: string, src: string): CssRule[] {
  if (/\.css$/i.test(file)) return parseCssRules(src);
  if (!/\.astro$/i.test(file)) return [];
  const rules: CssRule[] = [];
  for (const m of src.matchAll(/<style(\s[^>]*)?>([\s\S]*?)<\/style>/gi)) {
    // Sass, Less and Stylus are not plain CSS.
    if (/\blang\s*=\s*["']?(?!css\b|postcss\b)\w/i.test(m[1] ?? "")) continue;
    const start = m.index + m[0].length - "</style>".length - m[2].length;
    rules.push(...parseCssRules(src, start, start + m[2].length));
  }
  return rules;
}
