import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import facebookPlugin, { issueUserToken } from "../index.js";
import { getAccessTokens, getFacebookStore } from "../store.js";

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

  it("rejects photo uploads into albums owned by another Page", async () => {
    const server = setup();
    const fs = getFacebookStore(server.store);
    fs.albums.insert({
      album_id: "other-page-album",
      owner_type: "page",
      owner_id: "1755847768034402",
      name: "Other Page album",
      description: null,
      count: 0,
      cover_photo: null,
      link: "https://www.facebook.com/album/other-page-album",
      location: null,
      privacy: "EVERYONE",
      type: "normal",
      created_time: "2026-01-01T00:00:00+0000",
      updated_time: "2026-01-01T00:00:00+0000",
    });
    const ownerToken = userToken(server, "102245991210130", [
      "public_profile",
      "pages_show_list",
      "pages_read_engagement",
      "pages_manage_posts",
    ]);

    const response = await api(server, "/v25.0/1353269864728879/photos", ownerToken, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://example.com/photo.jpg", album_id: "other-page-album", published: false }),
    });
    expect(response.status).toBe(400);
    expect(fs.albums.findOneBy("album_id", "other-page-album")?.count).toBe(0);
  });

  it("hides unpublished Page drafts from users without content tasks", async () => {
    const server = setup();
    const ownerToken = userToken(server, "102245991210130", [
      "public_profile",
      "pages_show_list",
      "pages_read_engagement",
      "pages_manage_posts",
    ]);
    const outsiderToken = userToken(server, "102245000000001", ["public_profile", "pages_read_engagement"]);
    const created = await api(server, "/v25.0/1353269864728879/feed", ownerToken, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "Draft hidden from outsiders", published: false }),
    });
    expect(created.status).toBe(200);
    const draftId = (await created.json()).id;

    const outsiderRead = await api(server, `/v25.0/${draftId}?fields=id,message,is_published`, outsiderToken);
    expect(outsiderRead.status).toBe(403);
    const ownerRead = await api(server, `/v25.0/${draftId}?fields=id,message,is_published`, ownerToken);
    expect(ownerRead.status).toBe(200);

    const outsiderFeed = await api(
      server,
      "/v25.0/1353269864728879/feed?fields=id,message,is_published",
      outsiderToken,
    );
    expect(outsiderFeed.status).toBe(200);
    expect((await outsiderFeed.json()).data.map((post: any) => post.id)).not.toContain(draftId);
    const ownerFeed = await api(server, "/v25.0/1353269864728879/feed?fields=id,message,is_published", ownerToken);
    expect((await ownerFeed.json()).data.map((post: any) => post.id)).toContain(draftId);
  });

  it("does not reuse a broader cached Page token for a narrower authorization", async () => {
    const server = setup();
    const broadUserToken = userToken(server, "102245991210130", [
      "public_profile",
      "pages_show_list",
      "pages_manage_posts",
    ]);
    const narrowUserToken = userToken(server, "102245991210130", ["public_profile", "pages_show_list"]);

    const broadAccounts = await api(server, "/v25.0/me/accounts", broadUserToken);
    const narrowAccounts = await api(server, "/v25.0/me/accounts", narrowUserToken);
    expect(broadAccounts.status).toBe(200);
    expect(narrowAccounts.status).toBe(200);
    const broadPageToken = (await broadAccounts.json()).data[0].access_token;
    const narrowPageToken = (await narrowAccounts.json()).data[0].access_token;
    expect(narrowPageToken).not.toBe(broadPageToken);
    expect(getAccessTokens(server.store).get(narrowPageToken)?.scopes).toEqual(["public_profile", "pages_show_list"]);
  });
});
