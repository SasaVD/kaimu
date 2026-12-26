/**
 * Isolated agents: a session that works in its own copy of the project.
 *
 * The main agent and the user share the real project. Every isolated session
 * gets a separate copy, so any number of them can run side by side, and their
 * changes reach the project only through the user's review.
 *
 * Isolation is part of the session id. It therefore survives restarts and
 * cannot be lost by a missed preference load, which would silently point the
 * agent at the real files.
 */

import { type ReviewEntry, type ShadowInfo, native } from "./native";
import { newSessionId } from "./sessions";

const PREFIX = "s-iso-";

/** For models. Attached context names files by their path in the real project. */
export function isolatedNote(projectRoot: string | null): string {
  return `<isolated-copy>
You are working in an ISOLATED COPY of the project at "${projectRoot}". Your changes reach the real project only when the user reviews and applies them. Work only inside your working directory: when a path starts with the real project's folder, use the same relative path in your working directory. Do not commit. Finish by listing the files you changed.
</isolated-copy>`;
}

export function newIsolatedSessionId(): string {
  return newSessionId().replace(/^s-/, PREFIX);
}

export function isIsolatedSession(sessionId: string | null | undefined): boolean {
  return !!sessionId?.startsWith(PREFIX);
}

const copies = new Map<string, ShadowInfo>();
const opening = new Map<string, Promise<ShadowInfo>>();
const listeners = new Set<() => void>();

export function onCopyChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function changed(): void {
  for (const fn of [...listeners]) fn();
}

/** The session's copy, created on first use. Rejects when it cannot exist. */
export async function openCopy(sessionId: string, projectRoot: string | null): Promise<ShadowInfo> {
  if (!projectRoot) throw new Error("no project is open");
  const pending = opening.get(sessionId);
  if (pending) return pending;
  const open = (async () => {
    const info =
      (await native.shadowInstanceStatus(projectRoot, sessionId)) ??
      (await native.shadowInstanceCreate(projectRoot, sessionId));
    copies.set(sessionId, info);
    changed();
    return info;
  })();
  opening.set(sessionId, open);
  try {
    return await open;
  } finally {
    opening.delete(sessionId);
  }
}

/** Points an isolated session's paths at its copy; others pass through. */
export function withIsolation<
  T extends { getCwd(): string | null; getWorkspaceRoot(): string | null },
>(sessionId: string, base: T): T {
  if (!isIsolatedSession(sessionId)) return base;
  // Null until the copy is open: never fall back to the real project.
  const root = () => copies.get(sessionId)?.shadowRoot ?? null;
  return { ...base, getCwd: root, getWorkspaceRoot: root };
}

/** Why a chat could not be deleted, shown in its strip. */
const notices = new Map<string, string>();
export const copyNotice = (sessionId: string): string => notices.get(sessionId) ?? "";

/**
 * Makes room for deleting the chat: removes its copy unless that would lose
 * work. False means the chat has to stay.
 */
export async function releaseCopy(
  sessionId: string,
  projectRoot: string | null,
): Promise<boolean> {
  let reason: string;
  try {
    if (!projectRoot) throw new Error("its project is not known");
    const open = await pendingChanges(sessionId, projectRoot);
    if (open.length === 0) {
      await discardCopy(sessionId, projectRoot);
      return true;
    }
    reason = "This chat has changes you have not applied. Review or discard them, then delete it.";
  } catch (e) {
    reason = `The chat was kept because its copy could not be checked: ${e instanceof Error ? e.message : String(e)}`;
  }
  notices.set(sessionId, reason);
  changed();
  return false;
}

/** Changes waiting for review. Empty when the session has no copy. */
export async function pendingChanges(
  sessionId: string,
  projectRoot: string,
): Promise<ReviewEntry[]> {
  if (!(await native.shadowInstanceStatus(projectRoot, sessionId))) return [];
  return native.shadowReview(projectRoot, sessionId);
}

/** Call after the copy was applied in full or thrown away. */
export function forgetCopy(sessionId: string): void {
  copies.delete(sessionId);
  notices.delete(sessionId);
  changed();
}

export async function discardCopy(sessionId: string, projectRoot: string): Promise<void> {
  if (await native.shadowInstanceStatus(projectRoot, sessionId)) {
    await native.shadowInstanceDiscard(projectRoot, sessionId);
  }
  forgetCopy(sessionId);
}
