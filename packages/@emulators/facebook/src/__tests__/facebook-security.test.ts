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

describe("Facebook permission boundaries", () => {
  it("does not expose another user's Page accounts or Page access tokens", async () => {
    const server = setup();
    const cinderella = userToken(server, "102245000000001", ["public_profile", "pages_show_list"]);

    const otherAccounts = await api(server, "/v25.0/102245991210130/accounts", cinderella);
    expect(otherAccounts.status).toBe(403);

    const ownAccounts = await api(
      server,
      "/v25.0/me/accounts",
      userToken(server, "102245991210130", ["public_profile", "pages_show_list"]),
    );
    expect(ownAccounts.status).toBe(200);
    expect((await ownAccounts.json()).data[0].access_token).toEqual(expect.any(String));
  });
});
