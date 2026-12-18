import { expect, it } from "vitest";
import type { RouteContext } from "./table.ts";
import { createTaskRoutes, type TaskRouteDeps } from "./tasks.ts";

it("bounds a switch to the selected task only for opted-in, unrestricted viewers", async () => {
  const tasks = Array.from({ length: 4000 }, (_, i) => ({ threadId: String(i) }));
  const bot = { id: "b", threadId: "42", tasks };
  const request = (prefer: string, allowed: boolean) => {
    const handler = createTaskRoutes({
      store: { bot: () => bot, switchTask: () => bot }, phoneSecretSubmissions: { hasBot: () => false },
      pageSize: () => 80, messagePage: () => ({ messages: [{ id: "latest" }] }),
      allowPartialTasks: () => allowed,
      wireBot: (value: typeof bot, only?: string) => ({ ...value, tasks: only ? tasks.filter(t => t.threadId === only) : tasks }),
    } as unknown as TaskRouteDeps);
    const url = new URL("http://localhost/api/bots/b/tasks/42?messages=80&seen=0");
    return handler({ path: url.pathname, url, method: "POST", req: { headers: { prefer } }, res: {},
      auth: { kind: "loopback" }, json: (_res: unknown, _status: number, body: unknown) => body,
    } as unknown as RouteContext);
  };
  const full = { bot: { ...bot, messages: [{ id: "latest" }] } };
  expect(await request("", true)).toEqual(full);
  expect(await request("omb-tasks=selected", false)).toEqual(full);
  const partial = await request("omb-tasks=selected", true);
  expect(JSON.stringify(partial).length).toBeLessThan(500);
  expect(partial).toEqual({ tasksPartial: true, bot: { ...full.bot, tasks: [tasks[42]] } });
});
