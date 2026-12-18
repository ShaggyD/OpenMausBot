// @vitest-environment happy-dom
import { createElement, type Dispatch } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { initialState, StoreProvider, useStore, type Action, type AppState, type Bot, type Message } from "./store";
import { usePrefetchedSwitch } from "./use-thread-prefetch";
import { openBotRow } from "./thread-navigation";

const profile: Bot = {
  id: "B", name: "B", threadId: "B-old", title: "", description: "", color: "green", unread: false, notifications: true,
  messages: [], modelSelection: { instanceId: "fake", model: "test" },
  tasks: [{ threadId: "B-old", title: "Existing", createdAt: 1 }, { threadId: "B-other", title: "Other", createdAt: 2 }],
};
class OfflineEvents {
  onopen = null;
  onerror = null;
  onmessage = null;
  close() {}
}

const original = { bots: initialState.bots, selectedId: initialState.selectedId };
let root: Root;
let host: HTMLDivElement;
let dispatch: Dispatch<Action>;
let state: AppState;
let requests: ReturnType<typeof vi.fn<typeof fetch>>;
let drawn: Bot | undefined;
function Probe() {
  ({ state, dispatch } = useStore());
  drawn = usePrefetchedSwitch(state.bots[0], state.recentThreads);
  return null;
}

beforeEach(() => {
  Object.assign(initialState, { bots: [profile], selectedId: "B" });
  requests = vi.fn<typeof fetch>(() => new Promise(() => {}));
  vi.stubGlobal("fetch", requests);
  vi.stubGlobal("EventSource", OfflineEvents);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(StoreProvider, null, createElement(Probe))));
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  Object.assign(initialState, original);
  vi.unstubAllGlobals();
});

it("asks for the newest 24 messages when switching to a bot's chat", async () => {
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other" }));
  await vi.waitFor(() => expect(requests).toHaveBeenCalledWith("/api/bots/B/tasks/B-other?messages=24", expect.objectContaining({ method: "POST" })));
});

it("still asks for the whole chat when a jump needs it", async () => {
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other", whole: true }));
  await vi.waitFor(() => expect(requests).toHaveBeenCalledWith("/api/bots/B/tasks/B-other", expect.objectContaining({ method: "POST" })));
});

const oldHandoff: Message = {
  id: "old-handoff", at: 1, role: "bot", kind: "signin",
  signIn: { url: "", site: "GitHub", place: "browser", instruction: "Sign in to GitHub." },
};
const destinationQuestion: Message = {
  id: "destination-question", at: 2, role: "bot", kind: "options",
  card: { title: "Which report?", subtitle: "", options: ["Weekly"], requestId: "request" },
};

it.each([
  { name: "a different thread", threadId: "B-other", resolved: false, moved: false, focus: true },
  { name: "an older card in the current thread", threadId: "B-old", resolved: false, moved: false, focus: true },
  { name: "a wait resolved before the response", threadId: "B-other", resolved: true, moved: false, focus: false },
  { name: "a response after navigation away", threadId: "B-other", resolved: false, moved: true, focus: false },
])("handles a waiting row opening $name", async ({ threadId, resolved, moved, focus }) => {
  const current = threadId === profile.threadId;
  const bot: Bot = {
    ...profile,
    messages: current ? [] : [oldHandoff],
    hasMore: current,
    tasks: profile.tasks?.map((task) => task.threadId === threadId ? { ...task, activity: "waiting-on-you" } : task),
  };
  const destination: Bot = {
    ...bot,
    threadId,
    hasMore: false,
    messages: [resolved ? { ...destinationQuestion, card: { ...destinationQuestion.card!, answered: "Weekly" } } : destinationQuestion],
  };
  const url = `/api/bots/B/tasks/${threadId}?messages=80`;
  const response = Promise.withResolvers<Response>();
  requests.mockImplementation((path) => path === url ? response.promise : new Promise(() => {}));
  flushSync(() => dispatch({ type: "taskSwitched", bot }));
  flushSync(() => openBotRow(dispatch, state.bots[0]!, false, current));
  expect(state.focusMessage).toBeNull();
  await vi.waitFor(() => expect(requests).toHaveBeenCalledWith(url, expect.objectContaining({ method: "POST" })));
  if (moved) flushSync(() => dispatch({ type: "showFiles" }));

  response.resolve(Response.json({ bot: destination }));
  await vi.waitFor(() => expect(state.bots[0]).toMatchObject({ threadId, messages: destination.messages, switchingTo: undefined }));
  if (focus) expect(state.focusMessage).toMatchObject({ threadId, messageId: "destination-question" });
  else expect(state.focusMessage).toBeNull();
});

it("loads the newest page first and the whole chat only when that page does not reach the wait", async () => {
  const bot: Bot = { ...profile, tasks: profile.tasks?.map((task) => task.threadId === "B-other" ? { ...task, activity: "waiting-on-you" } : task) };
  const page: Bot = { ...bot, threadId: "B-other", hasMore: true, messages: [{ id: "tail", at: 3, role: "bot", kind: "text", text: "Still checking." }] };
  const whole: Bot = { ...page, hasMore: false, messages: [destinationQuestion, ...page.messages] };
  const answers: Record<string, Bot> = { "/api/bots/B/tasks/B-other?messages=80": page, "/api/bots/B/tasks/B-other": whole };
  requests.mockImplementation((path) => typeof path === "string" && answers[path] ? Promise.resolve(Response.json({ bot: answers[path] })) : new Promise(() => {}));
  flushSync(() => dispatch({ type: "taskSwitched", bot }));
  flushSync(() => openBotRow(dispatch, state.bots[0]!, false, false));
  await vi.waitFor(() => expect(state.focusMessage).toMatchObject({ threadId: "B-other", messageId: "destination-question" }));
  expect(requests.mock.calls.map(([path]) => path).filter((path) => typeof path === "string" && path.startsWith("/api/bots/B/tasks/")))
    .toEqual(["/api/bots/B/tasks/B-other?messages=80", "/api/bots/B/tasks/B-other"]);
});

it("loads the whole chat before choosing a wait when the newest page lacks the selected branch", async () => {
  const bot: Bot = { ...profile, tasks: profile.tasks?.map((task) => task.threadId === "B-other" ? { ...task, activity: "waiting-on-you" } : task) };
  const ask: Message = { id: "ask", at: 1, role: "user", kind: "text", text: "Make a report." };
  const branchQuestion: Message = { ...destinationQuestion, id: "branch-question", at: 2, parentId: "ask" };
  const otherBranch: Message = { ...destinationQuestion, at: 3, parentId: "ask" };
  const page: Bot = { ...bot, threadId: "B-other", hasMore: true, activeLeafId: "branch-question", messages: [otherBranch] };
  const whole: Bot = { ...page, hasMore: false, messages: [ask, branchQuestion, otherBranch] };
  const answers: Record<string, Bot> = { "/api/bots/B/tasks/B-other?messages=80": page, "/api/bots/B/tasks/B-other": whole };
  requests.mockImplementation((path) => typeof path === "string" && answers[path] ? Promise.resolve(Response.json({ bot: answers[path] })) : new Promise(() => {}));
  flushSync(() => dispatch({ type: "taskSwitched", bot }));
  flushSync(() => openBotRow(dispatch, state.bots[0]!, false, false));
  await vi.waitFor(() => expect(requests.mock.calls.map(([path]) => path)).toContain("/api/bots/B/tasks/B-other"));
  await vi.waitFor(() => expect(state.focusMessage).toMatchObject({ threadId: "B-other", messageId: "branch-question" }));
});

const switched = (threadId: string, text: string) => flushSync(() => dispatch({ type: "taskSwitched", bot: {
  ...profile, threadId, messages: [{ id: text.slice(0, 4), at: 3, role: "bot", kind: "text", text }],
} }));
const back = () => flushSync(() => dispatch({ type: "switchTask", botId: profile.id, threadId: profile.threadId }));

it("previews a recently opened thread without replacing the live transcript until the reply arrives", async () => {
  switched("B-old", "previous");
  switched("B-other", "current");
  back();
  expect(drawn?.messages[0]?.text).toBe("previous");
  expect(state.bots[0]?.threadId).toBe("B-other");
  await vi.waitFor(() => expect(requests).toHaveBeenCalledWith("/api/bots/B/tasks/B-old?messages=24", expect.anything()));
  switched("B-old", "fresh");
  expect(drawn?.messages[0]?.text).toBe("fresh");
});

it("forgets a preview on a background change or disconnect", () => {
  for (const action of [{ type: "messagePatched", threadId: "B-old", message: destinationQuestion }, { type: "connected", value: false }] as const) {
    switched("B-old", "previous");
    switched("B-other", "current");
    flushSync(() => dispatch(action));
    back();
    expect(drawn?.messages[0]?.text).toBe("current");
  }
});

it("does not retain an oversized page", () => {
  switched("B-old", "x".repeat(600_000));
  switched("B-other", "current");
  back();
  expect(drawn?.messages[0]?.text).toBe("current");
});

it("bounds retained history by count, age, task membership and owner", async () => {
  const { rememberThread, recentPage } = await import("./recent-threads");
  const tasks = Array.from({ length: 15 }, (_, i) => ({ threadId: `t${i}`, createdAt: i, title: `Task ${i}` }));
  const owner = (i: number): Bot => ({ ...profile, threadId: tasks[i]!.threadId, tasks,
    messages: Array.from({ length: 40 }, (_, n) => ({ id: `m${n}`, role: "bot", kind: "text", at: n, text: "Test" })) });
  let pages: ReturnType<typeof rememberThread> = [];
  for (let i = 0; i < 14; i++) pages = rememberThread(pages, owner(i), owner(i + 1));
  expect(pages).toHaveLength(12);
  expect(recentPage(pages, owner(14), "t0")).toBeUndefined();
  const last = recentPage(pages, owner(14), "t13");
  expect(last?.messages).toHaveLength(24);
  expect(last?.messages[0]?.id).toBe("m16");
  expect(last?.hasMore).toBe(true);
  expect(recentPage(pages, { ...owner(14), id: "someone-else" }, "t13")).toBeUndefined();
  expect(recentPage(pages, { ...owner(14), tasks: [] }, "t13")).toBeUndefined();
  expect(recentPage(pages, { ...owner(14), tasks: [{ ...tasks[13]!, updatedAt: 99 }] }, "t13")).toBeUndefined();
  expect(recentPage(pages.map(p => ({ ...p, at: Date.now() - 121_000 })), owner(14), "t13")).toBeUndefined();
});
