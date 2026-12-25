import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { native } from "@/modules/ai/lib/native";
import type { PickedElement } from "./elementContext";
import {
  describeFields,
  describeSelection,
  openSelection,
  saveField,
  type Field,
  type Locked,
  type Selection,
} from "./elementEdit";

type Props = {
  picked: PickedElement;
  root: string | null;
  /** Null when the source could not be read: only the page's report is known. */
  onAskAgent: (current: string | null) => void;
  onClose: () => void;
};

const writeIfUnchanged = (path: string, expected: string, content: string) =>
  invoke<void>("web_write_if_unchanged", { path, expected, content });

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function ElementEditor({ picked, root, onAskAgent, onClose }: Props) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setSelection(null);
    setError(null);
    openSelection(picked, root, native).then(
      (s) => alive && setSelection(s),
      (e) => alive && setError(message(e)),
    );
    return () => {
      alive = false;
    };
  }, [picked, root]);

  const view = useMemo(() => (selection ? describeFields(selection) : null), [selection]);

  const save = async (field: Field, value: string) => {
    if (!selection || busy) return;
    setBusy(true);
    setError(null);
    try {
      setSelection(await saveField(selection, field, value, writeIfUnchanged));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const row = (f: Field | Locked) => (
    <FieldRow key={f.id} field={f} busy={busy} onSave={save} />
  );

  return (
    <aside
      aria-label="Element editor"
      className="flex w-72 shrink-0 flex-col overflow-hidden border-l border-border/60 bg-background text-foreground"
    >
      <div className="flex items-start gap-2 border-b border-border/60 px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="font-mono text-xs font-medium">{view?.title ?? `<${picked.inner?.tag ?? picked.tag}>`}</p>
          <p className="truncate text-[11px] text-muted-foreground" title={view?.where}>
            {view?.where ?? (error ? "Not editable here" : "Reading source…")}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-6 rounded-md"
          aria-label="Close element editor"
          onClick={onClose}
        >
          <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={1.75} />
        </Button>
      </div>
      {error ? (
        <p role="alert" className="border-b border-border/60 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
          {error}
        </p>
      ) : null}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {view?.element.map(row)}
        {view?.rules.map((rule) => (
          <section key={rule.id} className="space-y-1.5 border-t border-border/60 pt-3">
            <p className="font-mono text-[11px] break-words">{rule.title}</p>
            <p className="truncate text-[10px] text-muted-foreground" title={rule.where}>
              {rule.where}
            </p>
            {rule.fields.map(row)}
          </section>
        ))}
      </div>
      <div className="border-t border-border/60 p-2">
        <Button type="button" variant="secondary" size="sm" className="w-full" onClick={() => onAskAgent(selection ? describeSelection(selection) : null)}>
          Send to agent
        </Button>
      </div>
    </aside>
  );
}

function FieldRow({
  field,
  busy,
  onSave,
}: {
  field: Field | Locked;
  busy: boolean;
  onSave: (field: Field, value: string) => Promise<void>;
}) {
  const locked = "locked" in field;
  const saved = locked ? "" : field.value;
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);

  if (locked) {
    return (
      <div className="space-y-1">
        <p className="text-[11px] text-muted-foreground">{field.label}</p>
        <p className="text-[11px] italic text-muted-foreground">{field.locked}</p>
      </div>
    );
  }
  const css = field.kind === "css";
  const dirty = draft !== saved;
  return (
    <label className={css ? "flex items-start gap-2" : "block space-y-1"}>
      <span
        className={
          css
            ? "w-24 shrink-0 truncate pt-1 font-mono text-[11px] text-muted-foreground"
            : "text-[11px] text-muted-foreground"
        }
        title={field.label}
      >
        {field.label}
      </span>
      <Textarea
        value={draft}
        rows={1}
        spellCheck={field.kind === "text"}
        className="min-h-7 min-w-0 rounded-md px-2 py-1 font-mono text-xs md:text-xs"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (dirty) void onSave(field, draft);
          } else if (e.key === "Escape" && dirty) {
            e.stopPropagation();
            setDraft(saved);
          }
        }}
      />
      {dirty ? (
        <Button
          type="button"
          size="sm"
          className="h-7 shrink-0 rounded-md px-2 text-[11px]"
          disabled={busy}
          onClick={() => void onSave(field, draft)}
        >
          Save
        </Button>
      ) : null}
    </label>
  );
}
