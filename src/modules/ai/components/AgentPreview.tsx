import { Input } from "@/components/ui/input";
import { useEffect, useState } from "react";
import { native } from "../lib/native";

type Props = {
  projectRoot: string;
  copyKey: string;
  /** Path of the page to open first. */
  firstPage: string;
};

/** The site as the agent left it, running from the agent's own copy. */
export function AgentPreview({ projectRoot, copyKey, firstPage }: Props) {
  const [origin, setOrigin] = useState("");
  const [error, setError] = useState("");
  const [page, setPage] = useState(firstPage);
  const [draft, setDraft] = useState(firstPage);

  useEffect(() => {
    let alive = true;
    const id = crypto.randomUUID();
    const stop = () => void native.copyPreviewStop(id).catch(() => undefined);
    const started = native.copyPreviewStart(projectRoot, copyKey, id).then(
      (url) => alive && setOrigin(url),
      (e) => alive && setError(String(e)),
    );
    return () => {
      alive = false;
      stop();
      // Closed before the server was registered: stop it once it is.
      void started.then(stop);
    };
  }, [projectRoot, copyKey]);

  if (error) {
    return (
      <div role="alert" className="m-auto max-w-xl px-6 text-xs">
        <p className="font-medium">The preview could not start.</p>
        <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-muted-foreground">
          {error}
        </pre>
      </div>
    );
  }
  if (!origin) {
    return (
      <p role="status" className="m-auto text-xs text-muted-foreground">
        Starting the site from the agent's copy…
      </p>
    );
  }
  return (
    <>
      <form
        className="flex items-center gap-2 border-b border-border/60 px-2 py-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(`/${draft.trim().replace(/^\/+/, "")}`);
        }}
      >
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label="Page"
          placeholder="/about"
          className="h-7 max-w-72 font-mono text-[11px]"
        />
        <span className="truncate text-[11px] text-muted-foreground">
          Shows all of the agent's changes, including files you have not ticked.
        </span>
      </form>
      <iframe
        key={page}
        src={origin + page}
        title="Site with the agent's changes"
        className="min-h-0 w-full flex-1 border-0 bg-white"
        // Same limits as PreviewPane: the page must not navigate the app.
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
      />
    </>
  );
}
