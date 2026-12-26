import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { buildSharedExtensions } from "@/modules/editor/lib/extensions";
import { resolveLanguage } from "@/modules/editor/lib/languageResolver";
import { EDITOR_THEME_EXT } from "@/modules/editor/lib/themes";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { unifiedMergeView } from "@codemirror/merge";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { useCallback, useEffect, useMemo, useState } from "react";
import { changedPage } from "@/modules/web-studio/changedPage";
import { type ReviewEntry, native } from "../lib/native";
import { AgentPreview } from "./AgentPreview";

export type ReviewView = "code" | "ui";

type Props = {
  title: string;
  projectRoot: string;
  /** Key of the isolated copy: a session id, or a swarm member's key. */
  copyKey: string;
  /** The agent is running, so its copy must not be touched. */
  isBusy: boolean;
  /** Releases the copy before files move; the last apply removes it. */
  beforeApply?: () => Promise<void>;
  /** Called after an apply, with the number of changes still open. */
  onApplied: (applied: number, open: number) => void;
  onClose: () => void;
  initialView?: ReviewView;
};

const KIND: Record<ReviewEntry["kind"], { label: string; className: string; note?: string }> = {
  added: { label: "New", className: "text-emerald-600 dark:text-emerald-400" },
  modified: { label: "Changed", className: "text-muted-foreground" },
  deleted: {
    label: "Deleted",
    className: "text-rose-600 dark:text-rose-400",
    note: "The agent deleted this file. Applying deletes it from the project too.",
  },
  conflict: {
    label: "Conflict",
    className: "text-amber-600 dark:text-amber-400",
    note: "The project's version changed after the agent got its copy. Applying replaces it with the agent's version.",
  },
};

const BASE_EXT: Extension[] = [
  ...buildSharedExtensions(),
  EditorState.readOnly.of(true),
  EditorView.editable.of(false),
];

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function AgentReview({
  title,
  projectRoot,
  copyKey,
  isBusy,
  beforeApply,
  onApplied,
  onClose,
  initialView = "code",
}: Props) {
  const [view, setView] = useState(initialView);
  const [previewOpened, setPreviewOpened] = useState(initialView === "ui");
  const [copyRoot, setCopyRoot] = useState("");
  const [entries, setEntries] = useState<ReviewEntry[] | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");

  const show = useCallback((next: ReviewEntry[]) => {
    setEntries(next);
    // Deletions and conflicts destroy something, so they need a deliberate tick.
    setPicked(
      new Set(next.filter((e) => e.kind === "added" || e.kind === "modified").map((e) => e.path)),
    );
    setOpenPath((path) => (next.some((e) => e.path === path) ? path : (next[0]?.path ?? null)));
  }, []);

  const load = useCallback(async () => {
    const info = await native.shadowInstanceStatus(projectRoot, copyKey);
    setCopyRoot(info?.shadowRoot ?? "");
    show(info ? await native.shadowReview(projectRoot, copyKey) : []);
  }, [projectRoot, copyKey, show]);

  useEffect(() => {
    load().catch((e) => setError(errorText(e)));
  }, [load]);

  const apply = async () => {
    const chosen = entries?.filter((e) => picked.has(e.path)) ?? [];
    setApplying(true);
    setError("");
    try {
      await beforeApply?.();
      const open = await native.shadowReviewApply(projectRoot, copyKey, chosen);
      onApplied(chosen.length, open.length);
      if (open.length === 0) onClose();
      else show(open);
    } catch (e) {
      setError(errorText(e));
      // The list on screen is out of date; a failure here keeps the first error.
      await load().catch(() => undefined);
    } finally {
      setApplying(false);
    }
  };

  const toggle = (path: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  const open = entries?.find((e) => e.path === openPath);

  return (
    <Dialog open onOpenChange={(o) => !o && !applying && onClose()}>
      <DialogContent className="flex h-[88vh] flex-col gap-3 rounded-xl p-4 sm:max-w-[min(92vw,90rem)]">
        <div className="flex items-center gap-4 pr-10">
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-sm">{title}</DialogTitle>
            <DialogDescription className="text-xs">
              Applying copies the ticked files into the project. The rest stays in the agent's copy.
            </DialogDescription>
          </div>
          <div role="group" aria-label="View" className="flex shrink-0 rounded-full bg-muted p-0.5">
            {(["code", "ui"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => {
                  setView(v);
                  if (v === "ui") setPreviewOpened(true);
                }}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                  view === v ? "bg-background text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {v === "code" ? "Review" : "UI Review"}
              </button>
            ))}
          </div>
        </div>
        <div
          className={cn(
            "flex min-h-0 flex-1 overflow-hidden rounded-md border border-border/60",
            view === "ui" && "hidden",
          )}
        >
          <ul className="w-72 shrink-0 overflow-y-auto border-r border-border/60 py-1">
            {entries?.map((e) => (
              <li
                key={e.path}
                className={cn(
                  "flex items-center gap-2 px-2 py-1 text-xs",
                  e.path === openPath && "bg-accent",
                )}
              >
                <Checkbox
                  checked={picked.has(e.path)}
                  onCheckedChange={() => toggle(e.path)}
                  disabled={applying}
                  aria-label={`Apply ${e.path}`}
                />
                <button
                  type="button"
                  onClick={() => setOpenPath(e.path)}
                  title={e.path}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  {/* Paths differ at the end, so that is the part kept visible. */}
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] [direction:rtl]">
                    <bdi>{e.path}</bdi>
                  </span>
                  <span className={cn("shrink-0 text-[10px]", KIND[e.kind].className)}>
                    {KIND[e.kind].label}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="flex min-w-0 flex-1 flex-col">
            {open ? (
              <ReviewDiff
                key={`${open.path}:${open.projectHash}:${open.copyHash}`}
                entry={open}
                projectRoot={projectRoot}
                copyRoot={copyRoot}
              />
            ) : (
              <p className="m-auto text-xs text-muted-foreground">
                {entries ? "No changes to review." : error ? "" : "Comparing files…"}
              </p>
            )}
          </div>
        </div>
        {/* Kept running while the code is shown, so switching back is instant. */}
        {previewOpened && entries && entries.length > 0 ? (
          <div
            className={cn(
              "flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border/60",
              view === "code" && "hidden",
            )}
          >
            <AgentPreview
              projectRoot={projectRoot}
              copyKey={copyKey}
              firstPage={changedPage(entries.map((e) => e.path))}
            />
          </div>
        ) : view === "ui" ? (
          <p className="m-auto text-xs text-muted-foreground">
            {entries ? "No changes to review." : error ? "" : "Comparing files…"}
          </p>
        ) : null}
        <div className="flex items-center gap-3">
          <p
            role={error ? "alert" : undefined}
            className={cn("min-w-0 flex-1 text-xs", error ? "text-destructive" : "text-muted-foreground")}
          >
            {error ||
              (isBusy
                ? "The agent is still working. Stop it or wait before applying."
                : picked.has("package.json")
                  ? "package.json changes: install dependencies in the project after applying."
                  : "")}
          </p>
          <Button size="sm" variant="ghost" onClick={onClose} disabled={applying}>
            Close
          </Button>
          <Button
            size="sm"
            onClick={() => void apply()}
            disabled={applying || isBusy || picked.size === 0}
          >
            {applying ? "Applying…" : `Apply ${picked.size} ${picked.size === 1 ? "file" : "files"}`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

async function readSide(root: string, path: string, exists: boolean): Promise<string | null> {
  if (!exists) return "";
  const file = await native.readFile(`${root}/${path}`);
  return file.kind === "text" ? file.content : null;
}

function ReviewDiff({
  entry,
  projectRoot,
  copyRoot,
}: {
  entry: ReviewEntry;
  projectRoot: string;
  copyRoot: string;
}) {
  const themeId = usePreferencesStore((s) => s.editorTheme);
  const [sides, setSides] = useState<{ before: string; after: string; lang: Extension } | null>(null);
  const [message, setMessage] = useState("Loading…");

  useEffect(() => {
    let alive = true;
    Promise.all([
      readSide(projectRoot, entry.path, entry.projectHash !== null),
      readSide(copyRoot, entry.path, entry.copyHash !== null),
      resolveLanguage(entry.path),
    ]).then(
      ([before, after, lang]) => {
        if (!alive) return;
        if (before === null || after === null) setMessage("This file cannot be shown as text.");
        else setSides({ before, after, lang: lang ?? [] });
      },
      (e) => alive && setMessage(errorText(e)),
    );
    return () => {
      alive = false;
    };
  }, [entry, projectRoot, copyRoot]);

  const extensions = useMemo(
    () =>
      sides && [
        ...BASE_EXT,
        sides.lang,
        unifiedMergeView({
          original: sides.before,
          mergeControls: false,
          collapseUnchanged: { margin: 3, minSize: 6 },
        }),
      ],
    [sides],
  );

  const note =
    entry.kind === "conflict" && entry.copyHash === null
      ? "The project's version changed, but the agent deleted this file. Applying deletes it from the project."
      : KIND[entry.kind].note;
  return (
    <>
      {note ? <p className="border-b border-border/60 px-3 py-1.5 text-xs">{note}</p> : null}
      {sides && extensions ? (
        <CodeMirror
          value={sides.after}
          theme={EDITOR_THEME_EXT[themeId] ?? EDITOR_THEME_EXT.atomone}
          extensions={extensions}
          editable={false}
          height="100%"
          className="min-h-0 flex-1 overflow-hidden"
          basicSetup={{ highlightActiveLine: false, highlightActiveLineGutter: false }}
        />
      ) : (
        <p className="m-auto text-xs text-muted-foreground">{message}</p>
      )}
    </>
  );
}
