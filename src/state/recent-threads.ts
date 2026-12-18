import { isPlaceId } from "../../shared/place-ids";
import type { Bot } from "./store";
import type { PrefetchedPage } from "./thread-prefetch";

export const SWITCH_TAIL = 24;
const MAX_THREADS = 12;
const MAX_AGE_MS = 120_000;
const MAX_PAGE_CHARS = 256 * 1024;

export interface RecentThread {
  owner: string;
  threadId: string;
  updatedAt?: number;
  at: number;
  page: PrefetchedPage;
}

export function rememberThread(recent: RecentThread[] = [], previous: Bot | undefined, next: Bot): RecentThread[] {
  const kept = recent.filter(row => row.owner !== next.id || row.threadId !== next.threadId && row.threadId !== previous?.threadId);
  if (!previous || previous.threadId === next.threadId || previous.movedTo || previous.awaitingThreadSnapshot ||
      previous.id.startsWith("link-") || isPlaceId(previous.id) || !previous.messages.length || previous.yourAccess !== next.yourAccess) return kept;
  const task = previous.tasks?.find(t => t.threadId === previous.threadId);
  if (!task || !next.tasks?.some(t => t.threadId === task.threadId) || task.busy || task.activity === "waiting-on-you") return kept;
  const messages = previous.messages.slice(-SWITCH_TAIL);
  if (previous.activeLeafId && !messages.some(m => m.id === previous.activeLeafId)) return kept;
  let chars = 0;
  for (const message of messages) {
    if ((message.text?.length ?? 0) > MAX_PAGE_CHARS) return kept;
    chars += JSON.stringify(message).length;
    if (chars > MAX_PAGE_CHARS) return kept;
  }
  const page = { messages, activeLeafId: previous.activeLeafId, hasMore: previous.hasMore || previous.messages.length > messages.length };
  return [{ owner: previous.id, threadId: task.threadId, updatedAt: task.updatedAt, at: Date.now(), page }, ...kept.slice(0, MAX_THREADS - 1)];
}

export function recentPage(recent: RecentThread[] | undefined, bot: Bot, target: string): PrefetchedPage | undefined {
  const entry = recent?.find(row => row.owner === bot.id && row.threadId === target);
  if (!entry || bot.movedTo || Date.now() - entry.at > MAX_AGE_MS) return;
  const task = bot.tasks?.find(t => t.threadId === target);
  if (task && !task.busy && task.activity !== "waiting-on-you" && task.updatedAt === entry.updatedAt) return entry.page;
}
