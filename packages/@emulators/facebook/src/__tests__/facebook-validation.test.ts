import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import facebookPlugin, { issueUserToken } from "../index.js";
import { getFacebookStore } from "../store.js";

const base = "http://localhost:4020";

type Server = ReturnType<typeof setup>;

function setup() {
  const server = createServer(facebookPlugin, { baseUrl: base });
  facebookPlugin.seed?.(server.store, base);
  return server;
}

function api(server: Server, path: string, accessToken: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${accessToken}`);
  return server.app.request(`${base}${path}`, { ...init, headers });
}

function userToken(server: Server, facebookId: string, scopes: string[]): string {
  const user = getFacebookStore(server.store).users.findOneBy("facebook_id", facebookId)!;
  return issueUserToken(server.store, undefined, user, "facebook-local-app", scopes);
}

function json(data: Record<string, unknown>): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  };
}

describe("Facebook post response validation", () => {
  it("rejects unsupported Page response fields before publishing", async () => {
    const server = setup();
    const before = getFacebookStore(server.store).posts.all().length;
    const token = userToken(server, "102245991210130", [
      "public_profile",
      "pages_show_list",
      "pages_read_engagement",
      "pages_manage_posts",
    ]);

    const response = await api(
      server,
      "/v25.0/1353269864728879/feed?fields=id,not_a_post_field",
      token,
      json({
        message: "must not publish",
      }),
    );
    expect(response.status).toBe(400);
    expect(getFacebookStore(server.store).posts.all()).toHaveLength(before);
  });

  it("rejects unsupported user response fields before publishing", async () => {
    const server = setup();
    const before = getFacebookStore(server.store).posts.all().length;
    const token = userToken(server, "102245991210130", ["public_profile", "user_posts"]);

    const response = await api(
      server,
      "/v25.0/me/feed?fields=id,not_a_post_field",
      token,
      json({
        message: "must not publish",
      }),
    );
    expect(response.status).toBe(400);
    expect(getFacebookStore(server.store).posts.all()).toHaveLength(before);
  });
});
