/** The page to open first: the one the agent changed, else the home page. */
export function changedPage(paths: readonly string[]): string {
  for (const path of paths) {
    const page =
      // Astro
      path.match(/^src\/pages\/(.+)\.(?:astro|mdx?|html)$/)?.[1] ??
      // Next.js, whose (group) folders are not part of the address
      path
        .match(/^(?:src\/)?app\/(.*?)page\.[jt]sx?$/)?.[1]
        ?.replace(/\([^)]*\)\//g, "");
    // [slug] pages have no address of their own, and _files are not pages.
    if (page === undefined || /\[|(^|\/)_/.test(page)) continue;
    return `/${page.replace(/(^|\/)index$/, "").replace(/\/$/, "")}`;
  }
  return "/";
}
