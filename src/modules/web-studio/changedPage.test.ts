import { expect, it } from "vitest";
import { changedPage } from "./changedPage";

it.each([
  [["src/pages/index.astro"], "/"],
  [["src/components/Card.astro", "src/pages/about.astro"], "/about"],
  [["src/pages/blog/index.astro"], "/blog"],
  [["src/pages/blog/[slug].astro", "src/pages/_draft.md", "src/pages/blog/a.md"], "/blog/a"],
  [["src/app/(site)/pricing/page.tsx"], "/pricing"],
  [["app/page.tsx"], "/"],
  [["src/styles/global.css"], "/"],
])("%j opens %s", (paths, page) => {
  expect(changedPage(paths)).toBe(page);
});
