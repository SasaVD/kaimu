# Kaimu

**Flow-state web design wrapper for KAI.**

Kaimu is a web-design fork of [KAI](https://github.com/Omodaka9375/kai) built for
uninterrupted visual flow: pairing agentic terminal workflows with live layout
composition, spacing rules, and motion states.

> Early work in progress, developed for macOS on Apple Silicon. There are no
> prebuilt releases.

## Status

| | |
| --- | --- |
| Runs next to an installed KAI, with separate data, keychain entries and settings | done |
| `KAIMU.md` design rules reach API models and subscription CLIs | done |
| `kaimu <folder>` opens a project | done |
| Click an element in the Astro preview, and the agent gets its file and line | planned |
| Edit Tailwind classes, CSS values, text and images directly | planned |
| Review and apply changes from agents working in isolated copies | planned |
| Webflow projects: staging preview, with the agent working over MCP | planned |

Everything KAI does is still here: see the
[KAI README](https://github.com/Omodaka9375/kai#readme).

## Build

Requires Rust (stable), Node 20+, pnpm and the Xcode Command Line Tools.

```bash
pnpm install
pnpm tauri dev
pnpm tauri build --bundles app
```

Copy `Kaimu.app` to `/Applications` and put `bin/kaimu` on your `PATH`.

## Project files

- `KAI.md`: architecture and working rules, compatible with upstream KAI.
- `KAIMU.md`: layout tokens, motion rules and viewport guidance.

## Differences from KAI

- Auto-update is off. New KAI versions are merged by hand from upstream.
- App state lives in `~/.kaimu`. Project-level `.kai/` folders work in both apps.

## License

Apache-2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Kaimu is an independent
fork and is not affiliated with the KAI project.
