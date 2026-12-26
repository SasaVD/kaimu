import { lazy, Suspense, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  type GroupChat,
  type GroupParticipant,
  isPersonaParticipantId,
  participantActivity,
  swarmInstanceKey,
} from "../store/groupChatStore";

const AgentReview = lazy(() =>
  import("./AgentReview").then((m) => ({ default: m.AgentReview })),
);

/** Opens a swarm member's isolated copy for review. The panel re-renders on
 *  group changes, which keeps the activity below current. */
export function SwarmReviewMenu({ group }: { group: GroupChat }) {
  const [member, setMember] = useState<GroupParticipant | null>(null);
  const members = group.participants.filter((p) => isPersonaParticipantId(p.projectId));
  if (!group.swarm || members.length === 0) return null;
  const working = (p: GroupParticipant) => participantActivity(p.sessionId, group.id) !== "idle";

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="h-6 shrink-0 rounded-full border border-border/60 px-2.5 text-[10.5px] font-medium transition-colors hover:border-foreground/30"
          >
            Review
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          {members.map((p) => (
            <DropdownMenuItem
              key={p.projectId}
              className="text-xs"
              disabled={working(p)}
              onSelect={() => setMember(p)}
            >
              <span className="flex-1">{p.name}</span>
              {working(p) ? <span className="text-muted-foreground">working</span> : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {member ? (
        <Suspense fallback={null}>
          <AgentReview
            title={`Review changes: ${member.name}`}
            projectRoot={group.swarm.root}
            copyKey={swarmInstanceKey(group.id, member.projectId)}
            isBusy={working(member)}
            onApplied={() => undefined}
            onClose={() => setMember(null)}
          />
        </Suspense>
      ) : null}
    </>
  );
}
