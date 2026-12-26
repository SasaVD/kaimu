import Delete02Icon from "@hugeicons/core-free-icons/Delete02Icon";
import GitCompareIcon from "@hugeicons/core-free-icons/GitCompareIcon";
import Globe02Icon from "@hugeicons/core-free-icons/Globe02Icon";
import Shield01Icon from "@hugeicons/core-free-icons/Shield01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { stopCliTurn } from "../lib/cliTurn";
import {
  copyNotice,
  discardCopy,
  forgetCopy,
  isIsolatedSession,
  onCopyChange,
  pendingChanges,
} from "../lib/shadow";
import { useChatStore } from "../store/chatStore";
import type { ReviewView } from "./AgentReview";

// The diff view brings the whole editor with it.
const AgentReview = lazy(() =>
  import("./AgentReview").then((m) => ({ default: m.AgentReview })),
);

type Props = {
  sessionId: string | null;
  isBusy: boolean;
};

/**
 * Shown under an isolated agent's chat. "Review" opens its changes, where the
 * user applies them; "Discard" deletes the copy. Never call either "Merge":
 * that word belongs to the session menu's merge-into-another-chat action.
 */
export function ShadowStrip({ sessionId, isBusy }: Props) {
  if (!sessionId || !isIsolatedSession(sessionId)) return null;
  return <IsolatedStrip key={sessionId} sessionId={sessionId} isBusy={isBusy} />;
}

function IsolatedStrip({ sessionId, isBusy }: { sessionId: string; isBusy: boolean }) {
  const session = useChatStore((s) => s.sessions.find((x) => x.id === sessionId));
  const liveRoot = useChatStore((s) => s.live.getWorkspaceRoot());
  const root = session?.workspaceRoot ?? liveRoot;
  const [count, setCount] = useState(0);
  const [version, setVersion] = useState(0);
  const [reviewing, setReviewing] = useState<ReviewView | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => onCopyChange(() => setVersion((v) => v + 1)), []);

  // Counted when the agent stops, not while it writes.
  useEffect(() => {
    if (!root || isBusy) return;
    let alive = true;
    pendingChanges(sessionId, root).then(
      (open) => alive && setCount(open.length),
      (e) => alive && setMessage(String(e)),
    );
    return () => {
      alive = false;
    };
  }, [sessionId, root, isBusy, version]);

  if (!root) return null;

  const discard = async () => {
    setConfirming(false);
    setWorking(true);
    try {
      // The CLI process runs inside the folder that is about to go.
      await stopCliTurn(sessionId);
      await discardCopy(sessionId, root);
      setMessage("Discarded. The next message starts from the current project.");
    } catch (e) {
      setMessage(String(e));
    } finally {
      setWorking(false);
    }
  };

  const status =
    copyNotice(sessionId) ||
    message ||
    (isBusy
      ? "Working in its own copy"
      : count > 0
        ? `${count} ${count === 1 ? "file" : "files"} to review`
        : "Works in its own copy. No changes yet.");

  return (
    <div className="flex shrink-0 items-center gap-2 border-t border-border/80 bg-primary/5 px-3 py-1.5 text-[11px]">
      <HugeiconsIcon icon={Shield01Icon} size={12} strokeWidth={1.75} className="shrink-0 text-primary" />
      <span className="min-w-0 flex-1 truncate" title={status}>
        <span className="font-medium">Isolated agent</span>
        <span className="text-muted-foreground"> · {status}</span>
      </span>
      {confirming ? (
        <>
          <span className="shrink-0">Delete {count === 1 ? "this change" : `these ${count} changes`}?</span>
          <Button size="sm" variant="destructive" className="h-6 px-2 text-[11px]" onClick={() => void discard()}>
            Delete
          </Button>
          <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => setConfirming(false)}>
            Keep
          </Button>
        </>
      ) : count > 0 ? (
        <>
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2 text-[11px]"
            disabled={isBusy || working}
            onClick={() => setReviewing("code")}
            title="See what the agent changed and choose what goes into the project"
          >
            <HugeiconsIcon icon={GitCompareIcon} size={11} strokeWidth={1.75} />
            Review
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2 text-[11px]"
            disabled={isBusy || working}
            onClick={() => setReviewing("ui")}
            title="Run the site from the agent's copy and look at the result"
          >
            <HugeiconsIcon icon={Globe02Icon} size={11} strokeWidth={1.75} />
            UI Review
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[11px]"
            disabled={isBusy || working}
            onClick={() => setConfirming(true)}
            title="Delete the agent's copy. The project keeps nothing from it."
          >
            <HugeiconsIcon icon={Delete02Icon} size={11} strokeWidth={1.75} />
            Discard
          </Button>
        </>
      ) : null}
      {reviewing ? (
        <Suspense fallback={null}>
          <AgentReview
            title={`Review changes: ${session?.title ?? "isolated agent"}`}
            projectRoot={root}
            copyKey={sessionId}
            initialView={reviewing}
            isBusy={isBusy}
            beforeApply={() => stopCliTurn(sessionId)}
            onApplied={(applied, open) => {
              setMessage(
                `Applied ${applied} ${applied === 1 ? "file" : "files"}${open > 0 ? `, ${open} still to review` : ""}.`,
              );
              if (open === 0) forgetCopy(sessionId);
              else setVersion((v) => v + 1);
            }}
            onClose={() => setReviewing(null)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
