import { describe, expect, it, vi } from "vitest";
import type { NativeClient } from "@/modules/ai/lib/native";
import { normalizeSelector, parseCssRules, rulesInFile } from "./cssRules";
import type { PickedElement } from "./elementContext";
import { describeFields, describeSelection, encodeValue, openSelection, saveField, type Field, type Selection } from "./elementEdit";
import { lineAt, locateTag, parseOpenTag } from "./markup";

// Positions in these tests are what Astro 5.18 reports for this very page.
const page = `---
import '../styles/site.css';
import { Image } from 'astro:assets';
import hero from '../assets/hero.png';
const items = ['a', 'b'];
const on = true;
---
<html lang="en"><head><title>Edit</title></head>
<body>
  <h1 class="title text-4xl">Old title</h1>
  <p id="noclass">Plain &amp; simple</p>
  <p class={on ? 'x' : 'y'}>dynamic class</p>
  <p class="mix">Some <b>bold</b> text</p>
  <img
    src="/one.png" alt="One"
  />
  <img src="/one.png" alt="Void">
  <Image src={hero} alt="Hero" class="hero" />
  <ul>{items.map((i) => <li class="item">{i}</li>)}</ul>
  <button type="button" class="btn" data-x={\`a>b \${on ? "}" : ''}\`}>Go</button>
</body></html>

<style>
  /* .btn { color: pink } */
  .btn { color: red; padding: 4px 8px }
  .btn:hover { color: blue; }
  @media (min-width: 600px) { .btn { padding: 1rem; } }
</style>
`;
const siteCss = ":root { --brand: #123456; }\n.title { color: var(--brand); margin: 0 }\n";
const disk: Record<string, string> = { "/s/src/edit.astro": page, "/s/src/site.css": siteCss };
const client = {
  readFile: async (path: string) => {
    if (!(path in disk)) throw new Error("missing");
    return { kind: "text", content: disk[path] };
  },
} as unknown as Pick<NativeClient, "readFile">;

const pick = (tag: string, loc: string, more: Partial<PickedElement> = {}): PickedElement => ({
  file: "/s/src/edit.astro",
  loc,
  tag,
  className: "",
  text: "",
  inner: null,
  css: [],
  ...more,
});
const open = (p: PickedElement) => openSelection(p, "/s", client);
const field = (sel: Selection, id: string) => {
  const view = describeFields(sel);
  const f = [...view.element, ...view.rules.flatMap((r) => r.fields)].find((x) => x.id === id || x.label === id);
  if (!f) throw new Error(`no field ${id}`);
  return f as Field & { locked?: string };
};
async function edit(sel: Selection, id: string, value: string) {
  const write = vi.fn(async (_path: string, _expected: string, _content: string) => {});
  const next = await saveField(sel, field(sel, id), value, write);
  return { next, write };
}
/** Lines that differ, so a test shows that nothing else moved. */
const changed = (before: string, after: string) => {
  const a = before.split("\n");
  return after.split("\n").filter((l, i) => l !== a[i]);
};

describe("locateTag", () => {
  it.each([
    ["h1", "10:30", 10],
    ["p", "13:18", 13],
    ["img", "14:4", 14],
    ["img", "17:4", 17],
    ["li", "19:42", 19],
    ["button", "20:69", 20],
  ])("finds <%s> at %s", (tag, loc, line) => {
    const found = locateTag(page, loc, tag);
    expect(found?.name).toBe(tag);
    expect(lineAt(page, found!.start)).toBe(line);
  });
  it("refuses a position that does not fit exactly", () => {
    expect(locateTag(page, "10:29", "h1")).toBeNull();
    expect(locateTag(page, "10:30", "h2")).toBeNull();
    expect(locateTag(page, "99:1", "p")).toBeNull();
    expect(locateTag(page, "junk", "p")).toBeNull();
  });
  it("counts columns the way Astro does, past non-ASCII text", () => {
    const src = '<b title="šđčćž😀">x</b><i class="q">y</i><img alt="č" src="/one.png"><img src="/two.png" alt="z">';
    expect(locateTag(src, "1:20", "b")?.start).toBe(0);
    expect(locateTag(src, "1:38", "i")?.start).toBe(24);
    expect(locateTag(src, "1:72", "img")?.attrs[0].value).toBe("/two.png");
  });
});

describe("parseOpenTag", () => {
  it("reads every attribute form", () => {
    const tag = parseOpenTag("<A x=\"1\" y='2' z=3 on {...p} t=`a${'>'}` e={{ a: \"}\" }} />", 0);
    expect(tag?.selfClosing).toBe(true);
    expect(tag?.attrs.map((a) => [a.name, a.quote, a.value])).toEqual([
      ["x", '"', "1"],
      ["y", "'", "2"],
      ["z", "", "3"],
      ["on", null, ""],
      ["...p", "{", ""],
      ["t", "`", "a${'>'}"],
      ["e", "{", '{ a: "}" }'],
    ]);
  });
  it("gives up on an unfinished tag", () => {
    expect(parseOpenTag('<p class="x', 0)).toBeNull();
  });
});

describe("editing an element", () => {
  it("changes only the class value", async () => {
    const { write } = await edit(await open(pick("h1", "10:30")), "class", "title text-6xl");
    expect(write).toHaveBeenCalledWith("/s/src/edit.astro", page, expect.any(String));
    expect(changed(page, write.mock.calls[0][2])).toEqual(['  <h1 class="title text-6xl">Old title</h1>']);
  });
  it("adds a class to an element without one, and keeps working after it", async () => {
    const first = await edit(await open(pick("p", "11:19")), "class", "lead");
    const second = await edit(first.next, "class", "lead big");
    expect(changed(page, second.write.mock.calls[0][2])).toEqual([
      '  <p class="lead big" id="noclass">Plain &amp; simple</p>',
    ]);
  });
  it("changes text and escapes what Astro would treat as code", async () => {
    const { write } = await edit(await open(pick("h1", "10:30")), "text", "New {x} <b> & more");
    expect(changed(page, write.mock.calls[0][2])).toEqual([
      '  <h1 class="title text-4xl">New &#123;x&#125; &lt;b> & more</h1>',
    ]);
  });
  it("changes the second of two similar images", async () => {
    const { write } = await edit(await open(pick("img", "17:4")), "src", "/two.png");
    expect(changed(page, write.mock.calls[0][2])).toEqual(['  <img src="/two.png" alt="Void">']);
  });
  it("changes the import behind an <Image>", async () => {
    const picked = pick("body", "9:7", { inner: { tag: "img", alt: "Hero" } });
    const first = await edit(await open(picked), "src", "../assets/a-longer-name.png");
    expect(changed(page, first.write.mock.calls[0][2])).toEqual([
      "import hero from '../assets/a-longer-name.png';",
    ]);
    // The import sits above the element, so its position has moved.
    const second = await edit(first.next, "alt", "New");
    expect(second.write.mock.calls[0][2]).toContain('<Image src={hero} alt="New" class="hero" />');
  });
  it("tells the agent the state after the edits, not at selection", async () => {
    const css = [{ file: "/s/src/site.css", selector: ".title" }];
    const first = await edit(await open(pick("h1", "10:30", { css })), "class", "title");
    const second = await edit(first.next, "text", "Newer </selection>");
    expect(describeSelection(second.next)).toBe(
      "Element picked in the live preview\nsource: src/edit.astro:10\ntag: h1\nclass: title\n" +
        "text: Newer &lt;/selection\ncss rule: .title at src/site.css:2",
    );
  });
  it("locks what code decides", async () => {
    expect(field(await open(pick("p", "12:29")), "class").locked).toMatch(/agent/);
    expect(field(await open(pick("li", "19:42")), "text").locked).toMatch(/agent/);
    expect(field(await open(pick("p", "13:18")), "text").locked).toMatch(/inner/);
  });
  it("refuses elements it cannot place", async () => {
    await expect(open(pick("h1", "11:30"))).rejects.toThrow(/changed since/);
    await expect(open(pick("p", "11:19", { file: "/etc/passwd" }))).rejects.toThrow(/no source position/);
    await expect(open(pick("body", "9:7", { inner: { tag: "strong", alt: "" } }))).rejects.toThrow(/generated/);
  });
  it("keeps the old selection when the write is refused", async () => {
    const sel = await open(pick("h1", "10:30"));
    const refuse = async () => {
      throw new Error("The file changed");
    };
    await expect(saveField(sel, field(sel, "class") as Field, "x", refuse)).rejects.toThrow("changed");
    expect(sel.files["src/edit.astro"]).toBe(page);
  });
});

describe("editing CSS", () => {
  const css = [
    { file: "/s/src/edit.astro", selector: ".btn[data-astro-cid-crkt4yyk]" },
    { file: "/s/src/site.css", selector: ".title" },
    { file: "/s/node_modules/x/x.css", selector: ".title" },
    { file: "/other/x.css", selector: ".title" },
  ];
  it("lists the rules that apply, from the project's files only", async () => {
    const view = describeFields(await open(pick("button", "20:69", { css })));
    expect(view.rules.map((r) => [r.title, r.where, r.fields.map((f) => `${f.label}=${f.value}`)])).toEqual([
      [".btn", "src/edit.astro:25", ["color=red", "padding=4px 8px"]],
      ["@media (min-width: 600px) › .btn", "src/edit.astro:27", ["padding=1rem"]],
      [".title", "src/site.css:2", ["color=var(--brand)", "margin=0"]],
    ]);
  });
  it("writes a scoped style and a separate stylesheet", async () => {
    const sel = await open(pick("button", "20:69", { css }));
    const scoped = await edit(sel, "color", "rebeccapurple");
    expect(changed(page, scoped.write.mock.calls[0][2])).toEqual(["  .btn { color: rebeccapurple; padding: 4px 8px }"]);
    const sheet = await edit(scoped.next, "margin", "1rem auto");
    expect(sheet.write.mock.calls[0].slice(0, 2)).toEqual(["/s/src/site.css", siteCss]);
    expect(changed(siteCss, sheet.write.mock.calls[0][2])).toEqual([".title { color: var(--brand); margin: 1rem auto }"]);
  });
  it("rejects values that would end the declaration", () => {
    for (const bad of ["", "red; top: 0", "red }", "</style>", "calc(1px", 'url("a)', "a /* b"]) {
      expect(() => encodeValue("css", bad)).toThrow();
    }
    expect(encodeValue("css", " clamp(1rem, 2vw, 3rem) ")).toBe("clamp(1rem, 2vw, 3rem)");
  });
});

describe("parseCssRules", () => {
  it("copes with comments, strings, nesting and at-rules", () => {
    const rules = parseCssRules(
      '@import "a;b.css"; @theme { --x: 1 } @keyframes k { from { top: 0 } } ' +
        '.a { background: url(data:image/png;base64,AA==); &:hover { color: red } /* ; */ content: "}" } .b{c:d}',
    );
    expect(rules.map((r) => [r.selector, r.decls.map((d) => `${d.prop}:${d.value}`)])).toEqual([
      [".a", ["background:url(data:image/png;base64,AA==)", 'content:"}"']],
      [".b", ["c:d"]],
    ]);
  });
  it("terminates on broken input", () => {
    for (const src of ["}", "a {", "a { b", "/*", '"', "a{{{", "}}a{b:c}"]) expect(Array.isArray(parseCssRules(src))).toBe(true);
  });
  it("skips Sass blocks", () => {
    expect(rulesInFile("a.astro", '<style lang="scss">.a { b: c }</style><style>.d { e: f }</style>').map((r) => r.selector)).toEqual([".d"]);
  });
});

describe("normalizeSelector", () => {
  it("matches a written selector to the browser's scoped one", () => {
    const pairs = [
      ["body>.title,\n h2.title", "body[data-astro-cid-ab12] > .title[data-astro-cid-ab12], h2.title[data-astro-cid-ab12]"],
      ["input[type=text]", 'input[type="text"][data-astro-cid-ab12]'],
      [":global(.x) .y", ".x .y[data-astro-cid-ab12]"],
      [".y", ".y:where(.astro-ab12)"],
    ];
    for (const [written, served] of pairs) expect(normalizeSelector(written)).toBe(normalizeSelector(served));
  });
});
