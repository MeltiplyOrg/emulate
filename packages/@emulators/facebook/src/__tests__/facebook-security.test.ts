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

async function json(response: Response): Promise<any> {
  return response.json();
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
    expect((await json(ownAccounts)).data[0].access_token).toEqual(expect.any(String));
  });

  it("rejects crossposts of unpublished videos owned by another Page", async () => {
    const server = setup();
    const fs = getFacebookStore(server.store);
    const now = "2026-01-01T00:00:00+0000";
    fs.posts.insert({
      post_id: "1755847768034402_hidden-source",
      owner_type: "page",
      owner_id: "1755847768034402",
      author_type: "page",
      author_id: "1755847768034402",
      author_name: "Meta",
      message: "Hidden source",
      story: null,
      link: null,
      created_time: now,
      updated_time: now,
      permalink_url: "https://www.facebook.com/1755847768034402/posts/hidden-source",
      privacy: { value: "SELF", description: "Only admins" },
      is_published: false,
      scheduled_publish_time: null,
      targeting: null,
      feed_targeting: null,
      shares_count: 0,
      full_picture: null,
      object_id: "hidden-source-video",
      object_type: "video",
      status_type: "added_video",
      application: null,
      created_by_client_id: null,
      is_hidden: false,
      parent_id: null,
      tagged_page_ids: [],
      backdated_time: null,
      impressions: 0,
      clicks: 0,
      reactions_total: 0,
      attached_media_ids: [],
      child_attachments: [],
      deleted: false,
    });
    fs.videos.insert({
      video_id: "hidden-source-video",
      owner_type: "page",
      owner_id: "1755847768034402",
      author_type: "page",
      author_id: "1755847768034402",
      author_name: "Meta",
      post_id: "1755847768034402_hidden-source",
      name: "Hidden source",
      description: null,
      source: "https://example.com/hidden.mp4",
      picture: null,
      embed_html: "",
      length: 10,
      video_kind: "video",
      status: {
        video_status: "ready",
        uploading_phase: { status: "complete" },
        processing_phase: { status: "complete" },
        publishing_phase: { status: "complete" },
      },
      live_status: null,
      secure_stream_url: null,
      view_count: 0,
      share_count: 0,
      created_time: now,
      updated_time: now,
      deleted: false,
    });
    const ownerToken = userToken(server, "102245991210130", [
      "public_profile",
      "pages_show_list",
      "pages_read_engagement",
      "pages_manage_posts",
      "publish_video",
    ]);

    const response = await api(server, "/v25.0/1353269864728879/videos", ownerToken, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ crossposted_video_id: "hidden-source-video" }),
    });
    expect(response.status).toBe(403);
    expect(fs.videos.all().filter((video) => video.source === "https://example.com/hidden.mp4")).toHaveLength(1);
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
    const draftId = (await json(created)).id;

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
    expect((await json(outsiderFeed)).data.map((post: any) => post.id)).not.toContain(draftId);
    const ownerFeed = await api(server, "/v25.0/1353269864728879/feed?fields=id,message,is_published", ownerToken);
    expect((await json(ownerFeed)).data.map((post: any) => post.id)).toContain(draftId);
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
    const broadPageToken = (await json(broadAccounts)).data[0].access_token;
    const narrowPageToken = (await json(narrowAccounts)).data[0].access_token;
    expect(narrowPageToken).not.toBe(broadPageToken);
    expect(getAccessTokens(server.store).get(narrowPageToken)?.scopes).toEqual(["public_profile", "pages_show_list"]);
  });

  it("returns Page link on /me/accounts and scopes /business_users to the authenticated user", async () => {
    const server = setup();
    const owner = userToken(server, "102245991210130", ["pages_show_list", "business_management"]);
    const outsider = userToken(server, "102245000000001", ["business_management"]);

    const accounts = await api(server, "/v25.0/me/accounts?fields=id,name,access_token,tasks,picture,link", owner);
    expect(accounts.status).toBe(200);
    expect((await json(accounts)).data[0]).toMatchObject({
      id: "1353269864728879",
      link: expect.stringMatching(/^https:\/\/www\.facebook\.com\//),
    });

    const ownBusinessUsers = await api(server, "/v25.0/me/business_users?fields=id", owner);
    expect(ownBusinessUsers.status).toBe(200);
    expect(await json(ownBusinessUsers)).toEqual({ data: [] });

    const otherBusinessUsers = await api(server, "/v25.0/102245991210130/business_users?fields=id", outsider);
    expect(otherBusinessUsers.status).toBe(403);
  });

  it("allows Page video uploads with pages_manage_posts while keeping publish_video on live_videos", async () => {
    const server = setup();
    const pagePostingToken = userToken(server, "102245991210130", [
      "pages_show_list",
      "pages_read_engagement",
      "pages_manage_posts",
    ]);

    const video = await api(server, "/v25.0/1353269864728879/videos", pagePostingToken, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ file_url: "https://example.com/clip.mp4", description: "Page video" }),
    });
    expect(video.status).toBe(200);
    expect((await json(video)).id).toEqual(expect.any(String));

    const live = await api(server, "/v25.0/1353269864728879/live_videos", pagePostingToken, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "LIVE_NOW", title: "Page live" }),
    });
    expect(live.status).toBe(403);
    expect((await json(live)).error.message).toContain("publish_video");
  });
});
