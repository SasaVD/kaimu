# KAIMU.md

Design rules for a web project: layout tokens, motion and viewports. Kaimu
gives this file to the agent next to `KAI.md`, and sends it to subscription CLIs
(Claude Code, Codex, Antigravity) when their session starts. Put one in the root
of each site. The values below are a starting template, so replace them with the
site's own.

## Layout tokens

- Spacing uses the Tailwind scale (4px base). No arbitrary values such as `p-[13px]`.
- Content width: `max-w-6xl`; long text: `max-w-prose`.
- Section spacing: `py-16`, from `md` up `py-24`.

## Motion

- Animate `transform` and `opacity` only.
- UI feedback 150-200ms, entrances 300-500ms, ease-out.
- Respect `prefers-reduced-motion`.

## Viewports

- Write mobile first. Check 390, 768, 1024 and 1440px.
- No horizontal scroll at any width. Touch targets are at least 44px.
