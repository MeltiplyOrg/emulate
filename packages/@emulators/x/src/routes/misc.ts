import type { RouteContext } from "@emulators/core";
import { queryList } from "../helpers.js";
import { getXStore } from "../store.js";

export function miscRoutes(ctx: RouteContext): void {
  const { app, store } = ctx;
  const xs = getXStore(store);

  app.get("/2/usage/tweets", (c) => {
    const today = new Date().toISOString().slice(0, 10);
    const count = xs.posts.all().filter((post) => !post.deleted).length;
    const fields = new Set(queryList(c, "usage.fields"));
    const data: Record<string, unknown> = {
      cap_reset_day: 1,
      project_cap: "0",
      project_id: "x_project",
      project_usage: String(count),
    };
    if (fields.has("daily_project_usage")) {
      data.daily_project_usage = {
        project_id: "x_project",
        usage: [{ date: `${today}T00:00:00.000Z`, usage: String(count) }],
      };
    }
    if (fields.has("daily_client_app_usage")) {
      data.daily_client_app_usage = [
        {
          client_app_id: "x_example_client_id",
          usage: [{ date: `${today}T00:00:00.000Z`, usage: String(count) }],
          usage_result_count: 1,
        },
      ];
    }
    return c.json({ data, errors: [] });
  });

  app.get("/2/users/personalized_trends", (c) => {
    return c.json({ data: [] });
  });

  app.get("/2/tweets/search/stream", () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("\n"));
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  });

  app.get("/2/tweets/search/stream/rules", (c) => c.json({ data: [], meta: { result_count: 0 } }));
  app.post("/2/tweets/search/stream/rules", (c) => c.json({ data: [], meta: { result_count: 0, processed: 0 } }));
  app.get("/2/tweets/search/stream/rules/counts", (c) => c.json({ data: [], meta: { result_count: 0 } }));
}
