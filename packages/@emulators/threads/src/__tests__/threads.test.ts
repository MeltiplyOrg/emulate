import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import threadsPlugin, { issueUserToken, seedFromConfig, type ThreadsSeedConfig } from "../index.js";

const base = "http://localhost:4020";
const token = "dev-token";
const testUserId = "17841405793187218";

type Server = ReturnType<typeof setup>;

function setup(config?: ThreadsSeedConfig) {
  const server = createServer(threadsPlugin, { baseUrl: base });
  threadsPlugin.seed?.(server.store, base);
  if (config) seedFromConfig(server.store, base, config, server.webhooks);
  return server;
}

function api(
  server: Server,
  path: string,
  init: RequestInit = {},
  accessToken: string | null = token,
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  return server.app.request(`${base}${path}`, { ...init, headers });
}

function form(data: Record<string, string>): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(data).toString(),
  };
}

async function json(response: Response): Promise<any> {
  return response.json();
}

async function createTextPost(server: Server, text: string, extra: Record<string, string> = {}, accessToken = token) {
  const create = await api(server, "/v1.0/me/threads", form({ media_type: "TEXT", text, ...extra }), accessToken);
  expect(create.status).toBe(200);
  const created = await json(create);
  const publish = await api(server, "/v1.0/me/threads_publish", form({ creation_id: created.id }), accessToken);
  expect(publish.status).toBe(200);
  return (await json(publish)).id as string;
}

describe("Threads authentication and object reads", () => {
  it("returns the Meta missing-token error envelope", async () => {
    const server = setup();
    const response = await api(server, "/v1.0/me", {}, null);
    expect(response.status).toBe(400);
    const body = await json(response);
    expect(body.error).toMatchObject({
      message: "An access token is required to request this resource.",
      type: "OAuthException",
      code: 104,
    });
    expect(body.error.fbtrace_id).toEqual(expect.any(String));
  });

  it("reads /me with comma-separated field filtering", async () => {
    const server = setup();
    const response = await api(server, "/v1.0/me?fields=id,username,threads_biography,is_verified");
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({
      id: testUserId,
      username: "threadsapitestuser",
      threads_biography: "Local Threads API test profile",
      is_verified: false,
    });
  });

  it("accepts access_token as a query parameter and supports unversioned API paths", async () => {
    const server = setup();
    const response = await server.app.request(`${base}/me?fields=id,username&access_token=${token}`);
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({ id: testUserId, username: "threadsapitestuser" });
  });

  it("rejects unknown fields with a Graph error envelope", async () => {
    const server = setup();
    const response = await api(server, "/v1.0/me?fields=id,not_a_field");
    expect(response.status).toBe(400);
    const body = await json(response);
    expect(body.error).toMatchObject({ type: "GraphMethodException", code: 100 });
  });

  it("lists the authenticated user's top-level posts in reverse chronological order", async () => {
    const server = setup();
    const response = await api(
      server,
      "/v1.0/me/threads?fields=id,media_product_type,media_type,permalink,owner,username,text,timestamp,shortcode,is_quote_post",
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.data.map((item: any) => item.id)).toEqual(["18014300000000003", "18014300000000001"]);
    expect(body.data[1]).toMatchObject({
      media_product_type: "THREADS",
      media_type: "TEXT_POST",
      owner: { id: testUserId },
      username: "threadsapitestuser",
      text: "Hello from the local Threads emulator.",
      timestamp: "2024-08-07T10:33:16+0000",
      shortcode: "localthread",
      is_quote_post: false,
    });
    expect(body.paging.cursors.before).toEqual(expect.any(String));
    expect(body.paging.cursors.after).toEqual(expect.any(String));
  });
});

describe("Threads OAuth", () => {
  const clientId = "threads-local-app";
  const clientSecret = "threads-local-secret";
  const redirectUri = "https://example.com/callback";

  function authorizeUrl(scope = "threads_basic,threads_content_publish") {
    return `/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=${encodeURIComponent(scope)}&state=abc123`;
  }

  async function completeAuthorize(server: Server, scope = "threads_basic,threads_content_publish") {
    const page = await server.app.request(`${base}${authorizeUrl(scope)}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Sign in with Threads");

    const callback = await server.app.request(`${base}/oauth/authorize/callback`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        scope,
        state: "abc123",
        user_id: testUserId,
      }).toString(),
    });
    expect(callback.status).toBe(302);
    const location = callback.headers.get("location")!;
    expect(location.endsWith("#_")).toBe(true);
    const withoutFragment = location.slice(0, -2);
    const redirected = new URL(withoutFragment);
    expect(redirected.searchParams.get("state")).toBe("abc123");
    return redirected.searchParams.get("code")!;
  }

  it("renders a local authorization page and redirects with code, state, and the Threads #_ suffix", async () => {
    const server = setup();
    const code = await completeAuthorize(server);
    expect(code).toMatch(/^THCODE/);
  });

  it("redirects the exact cancellation parameters when authorization is denied", async () => {
    const server = setup();
    const callback = await server.app.request(`${base}/oauth/authorize/callback`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: "threads_basic",
        state: "abc123",
        cancel: "1",
      }).toString(),
    });
    expect(callback.status).toBe(302);
    const location = new URL(callback.headers.get("location")!);
    expect(location.searchParams.get("error")).toBe("access_denied");
    expect(location.searchParams.get("error_reason")).toBe("user_denied");
    expect(location.searchParams.get("error_description")).toBe("The user denied your request");
    expect(location.searchParams.get("state")).toBe("abc123");
  });

  it("exchanges a single-use code for the documented short-lived token response", async () => {
    const server = setup();
    const code = await completeAuthorize(server);
    const exchange = await server.app.request(`${base}/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code,
      }).toString(),
    });
    expect(exchange.status).toBe(200);
    const body = await json(exchange);
    expect(body).toEqual({
      access_token: expect.stringMatching(/^THQVJ/),
      token_type: "bearer",
      user_id: Number(testUserId),
    });

    const reuse = await server.app.request(`${base}/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code,
      }).toString(),
    });
    expect(reuse.status).toBe(400);
    expect(await json(reuse)).toEqual({
      error_type: "OAuthException",
      code: 400,
      error_message: "Matching code was not found or was already used",
    });
  });

  it("exchanges short-lived tokens for long-lived tokens and debugs token metadata", async () => {
    const server = setup();
    const code = await completeAuthorize(server);
    const exchange = await server.app.request(`${base}/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code,
      }).toString(),
    });
    const shortToken = (await json(exchange)).access_token as string;

    const longLived = await server.app.request(
      `${base}/access_token?grant_type=th_exchange_token&client_secret=${clientSecret}&access_token=${encodeURIComponent(shortToken)}`,
    );
    expect(longLived.status).toBe(200);
    const longBody = await json(longLived);
    expect(longBody).toEqual({
      access_token: expect.stringMatching(/^THQVJ/),
      token_type: "bearer",
      expires_in: 5184000,
    });

    const debug = await server.app.request(
      `${base}/debug_token?access_token=${encodeURIComponent(longBody.access_token)}&input_token=${encodeURIComponent(longBody.access_token)}`,
    );
    expect(debug.status).toBe(200);
    const debugBody = await json(debug);
    expect(debugBody.data).toMatchObject({
      type: "USER",
      application: "Local Threads App",
      application_id: clientId,
      is_valid: true,
      scopes: ["threads_basic", "threads_content_publish"],
      user_id: testUserId,
    });
  });

  it("creates documented app access tokens with client credentials", async () => {
    const server = setup();
    const response = await server.app.request(
      `${base}/oauth/access_token?client_id=${clientId}&client_secret=${clientSecret}&grant_type=client_credentials`,
    );
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({
      access_token: `TH|${clientId}|${clientSecret}`,
      token_type: "bearer",
    });
  });

  it("accepts documented location tagging and Instagram cross-share scopes during OAuth", async () => {
    const server = setup();
    const scope = "threads_basic,threads_content_publish,threads_location_tagging,threads_share_to_instagram";
    const code = await completeAuthorize(server, scope);
    const exchange = await server.app.request(`${base}/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code,
      }).toString(),
    });
    expect(exchange.status).toBe(200);
    const shortToken = (await json(exchange)).access_token as string;
    const debug = await server.app.request(
      `${base}/v1.0/debug_token?access_token=${encodeURIComponent(`TH|${clientId}|${clientSecret}`)}&input_token=${encodeURIComponent(shortToken)}`,
    );
    expect(debug.status).toBe(200);
    expect((await json(debug)).data.scopes).toEqual([
      "threads_basic",
      "threads_content_publish",
      "threads_location_tagging",
      "threads_share_to_instagram",
    ]);
  });
});

describe("Threads publishing", () => {
  it("creates a text container, reports status, publishes it, and returns the existing post on repeat publish", async () => {
    const server = setup();
    const create = await api(server, "/v1.0/me/threads", form({ media_type: "TEXT", text: "A local post" }));
    expect(create.status).toBe(200);
    const container = await json(create);
    expect(container.id).toMatch(/^\d+$/);

    const statusResponse = await api(server, `/v1.0/${container.id}?fields=id,status`);
    expect(await json(statusResponse)).toEqual({ id: container.id, status: "FINISHED" });

    const publish = await api(server, "/v1.0/me/threads_publish", form({ creation_id: container.id }));
    expect(publish.status).toBe(200);
    const published = await json(publish);
    expect(published.id).toMatch(/^\d+$/);

    const again = await api(server, "/v1.0/me/threads_publish", form({ creation_id: container.id }));
    expect(await json(again)).toEqual({ id: published.id });

    const media = await api(
      server,
      `/v1.0/${published.id}?fields=id,media_product_type,media_type,permalink,owner,username,text,timestamp,shortcode,has_replies,is_reply`,
    );
    const mediaBody = await json(media);
    expect(mediaBody).toMatchObject({
      id: published.id,
      media_product_type: "THREADS",
      media_type: "TEXT_POST",
      owner: { id: testUserId },
      username: "threadsapitestuser",
      text: "A local post",
      has_replies: false,
      is_reply: false,
    });
    expect(mediaBody.permalink).toMatch(/^https:\/\/www\.threads\.com\/@threadsapitestuser\/post\//);
    expect(mediaBody.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+0000$/);
  });

  it("enforces the documented 500 UTF-8 byte text limit", async () => {
    const server = setup();
    const valid = await api(server, "/v1.0/me/threads", form({ media_type: "TEXT", text: "x".repeat(500) }));
    expect(valid.status).toBe(200);
    const invalid = await api(server, "/v1.0/me/threads", form({ media_type: "TEXT", text: `${"x".repeat(499)}😀` }));
    expect(invalid.status).toBe(400);
    expect((await json(invalid)).error.message).toContain("500");
  });

  it("auto-publishes text containers when auto_publish_text=true", async () => {
    const server = setup();
    const create = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "TEXT", text: "automatic", auto_publish_text: "true" }),
    );
    const created = await json(create);
    const statusResponse = await api(server, `/v1.0/${created.id}?fields=id,status`);
    expect(await json(statusResponse)).toEqual({ id: created.id, status: "PUBLISHED" });
  });

  it("creates and publishes carousel albums with child media edges", async () => {
    const server = setup();
    const childIds: string[] = [];
    for (const [type, key] of [
      ["IMAGE", "image_url"],
      ["VIDEO", "video_url"],
    ] as const) {
      const response = await api(
        server,
        "/v1.0/me/threads",
        form({ media_type: type, [key]: `https://example.com/${type.toLowerCase()}.bin`, is_carousel_item: "true" }),
      );
      expect(response.status).toBe(200);
      childIds.push((await json(response)).id);
    }

    const parent = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "CAROUSEL", children: childIds.join(","), text: "carousel text" }),
    );
    expect(parent.status).toBe(200);
    const parentId = (await json(parent)).id;
    const publish = await api(server, "/v1.0/me/threads_publish", form({ creation_id: parentId }));
    const published = await json(publish);

    const media = await api(server, `/v1.0/${published.id}?fields=id,media_type,children,text`);
    const body = await json(media);
    expect(body.media_type).toBe("CAROUSEL_ALBUM");
    expect(body.children.data).toHaveLength(2);
    expect(body.children.data[0].id).toMatch(/^\d+$/);
  });

  it("rejects invalid publishing combinations", async () => {
    const server = setup();
    const missingImage = await api(server, "/v1.0/me/threads", form({ media_type: "IMAGE" }));
    expect(missingImage.status).toBe(400);
    const invalidTopic = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "TEXT", text: "topic", topic_tag: "bad.tag" }),
    );
    expect(invalidTopic.status).toBe(400);
    const autoVideo = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "VIDEO", video_url: "https://example.com/video.mp4", auto_publish_text: "true" }),
    );
    expect(autoVideo.status).toBe(400);
  });
});

describe("Threads replies, moderation, deletion, and reposts", () => {
  it("creates reply trees and reads replies and flattened conversations", async () => {
    const server = setup();
    const rootId = await createTextPost(server, "root post");
    const replyId = await createTextPost(server, "first reply", { reply_to_id: rootId });
    const nestedId = await createTextPost(server, "nested reply", { reply_to_id: replyId });

    const replies = await api(
      server,
      `/v1.0/${rootId}/replies?fields=id,text,is_reply,root_post,replied_to,is_reply_owned_by_me`,
    );
    const repliesBody = await json(replies);
    expect(repliesBody.data.map((item: any) => item.id)).toEqual([replyId]);
    expect(repliesBody.data[0]).toMatchObject({
      is_reply: true,
      is_reply_owned_by_me: true,
      root_post: { id: rootId },
      replied_to: { id: rootId },
    });

    const conversation = await api(server, `/v1.0/${rootId}/conversation?fields=id,text,replied_to`);
    expect((await json(conversation)).data.map((item: any) => item.id)).toEqual([nestedId, replyId]);
  });

  it("supports reply approvals, approval management, and recursive hiding", async () => {
    const server = setup();
    const rootId = await createTextPost(server, "moderated root", { enable_reply_approvals: "true" });
    const tsUsers = server.store.collection<any>("threads.users", ["threads_id", "username"]);
    const meta = tsUsers.findOneBy("username", "meta");
    const metaToken = issueUserToken(server.store, server.tokenMap, meta, "threads-local-app", [
      "threads_basic",
      "threads_content_publish",
      "threads_manage_replies",
    ]);
    const pendingReply = await createTextPost(server, "please approve", { reply_to_id: rootId }, metaToken);

    const visible = await api(server, `/v1.0/${rootId}/replies?fields=id,text`);
    expect((await json(visible)).data).toEqual([]);

    const pending = await api(
      server,
      `/v1.0/${rootId}/pending_replies?fields=id,text,reply_approval_status,hide_status`,
    );
    const pendingBody = await json(pending);
    expect(pendingBody.data).toEqual([
      expect.objectContaining({ id: pendingReply, reply_approval_status: "pending", hide_status: "NOT_HUSHED" }),
    ]);

    const approve = await api(server, `/v1.0/${pendingReply}/manage_pending_reply`, form({ approve: "true" }));
    expect(await json(approve)).toEqual({ success: true });

    const hide = await api(server, `/v1.0/${pendingReply}/manage_reply`, form({ hide: "true" }));
    expect(await json(hide)).toEqual({ success: true });
    const hiddenReply = await api(server, `/v1.0/${pendingReply}?fields=id,hide_status`);
    expect((await json(hiddenReply)).hide_status).toBe("HIDDEN");
  });

  it("deletes owned posts with the documented success shape", async () => {
    const server = setup();
    const postId = await createTextPost(server, "delete me");
    const response = await api(server, `/v1.0/${postId}`, { method: "DELETE" });
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({ success: true, deleted_id: postId });
    const read = await api(server, `/v1.0/${postId}`);
    expect(read.status).toBe(404);
  });

  it("creates repost facades and increments the source repost count", async () => {
    const server = setup();
    const repost = await api(server, "/v1.0/18014300000000002/repost", { method: "POST" });
    expect(repost.status).toBe(200);
    const body = await json(repost);
    const media = await api(server, `/v1.0/${body.id}?fields=id,media_type,reposted_post`);
    expect(await json(media)).toEqual({
      id: body.id,
      media_type: "REPOST_FACADE",
      reposted_post: { id: "18014300000000002" },
    });
  });
});

describe("Threads discovery, pagination, insights, oEmbed, quotas, and reset", () => {
  it("searches keywords with documented filters and omits owner from search results", async () => {
    const server = setup();
    const response = await api(
      server,
      "/v1.0/keyword_search?q=emulation&search_type=RECENT&search_mode=KEYWORD&fields=id,text,owner,username&limit=10",
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data[0].owner).toBeUndefined();
    expect(body.data[0].username).toEqual(expect.any(String));
  });

  it("honors cursor pagination limit, next, before, and previous links", async () => {
    const server = setup();
    await createTextPost(server, "page one");
    await createTextPost(server, "page two");
    await createTextPost(server, "page three");

    const first = await api(server, "/v1.0/me/threads?limit=1&fields=id,text");
    const firstBody = await json(first);
    expect(firstBody.data).toHaveLength(1);
    expect(firstBody.paging.next).toEqual(expect.any(String));

    const nextUrl = new URL(firstBody.paging.next);
    const second = await api(server, `${nextUrl.pathname}${nextUrl.search}`);
    const secondBody = await json(second);
    expect(secondBody.data).toHaveLength(1);
    expect(secondBody.data[0].id).not.toBe(firstBody.data[0].id);
    expect(secondBody.paging.previous).toEqual(expect.any(String));

    const previousUrl = new URL(secondBody.paging.previous);
    const previous = await api(server, `${previousUrl.pathname}${previousUrl.search}`);
    expect((await json(previous)).data[0].id).toBe(firstBody.data[0].id);
  });

  it("finds public high-follower profiles and their posts", async () => {
    const server = setup();
    const profile = await api(server, "/v1.0/profile_lookup?username=meta");
    expect(await json(profile)).toEqual({
      username: "meta",
      name: "Meta",
      profile_picture_url: "https://example.com/meta.jpg",
      biography: "The official Meta profile.",
      is_verified: true,
      follower_count: 1000000,
      likes_count: 0,
      quotes_count: 0,
      replies_count: 0,
      reposts_count: 0,
      views_count: 0,
    });
    const posts = await api(server, "/v1.0/profile_posts?username=meta&fields=id,username,text");
    expect((await json(posts)).data[0]).toMatchObject({ username: "meta" });
  });

  it("searches locations by text and reads location objects", async () => {
    const server = setup();
    const search = await api(
      server,
      "/v1.0/location_search?q=menlo&fields=id,name,address,city,country,latitude,longitude,postal_code",
    );
    const body = await json(search);
    expect(body.data[0]).toMatchObject({
      id: "106000000000001",
      name: "Meta HQ",
      city: "Menlo Park",
      latitude: 37.4848,
    });
    const location = await api(server, "/v1.0/106000000000001?fields=id,name,city");
    expect(await json(location)).toEqual({ id: "106000000000001", name: "Meta HQ", city: "Menlo Park" });
  });

  it("returns documented media and user insight shapes", async () => {
    const server = setup();
    const media = await api(server, "/v1.0/18014300000000001/insights?metric=likes,replies,views");
    const mediaBody = await json(media);
    expect(mediaBody.data[0]).toMatchObject({
      name: "likes",
      period: "lifetime",
      values: [{ value: 12 }],
      id: "18014300000000001/insights/likes/lifetime",
    });

    const user = await api(server, "/v1.0/me/threads_insights?metric=views,likes,followers_count");
    const userBody = await json(user);
    expect(userBody.data.find((item: any) => item.name === "views").values[0].value).toBeGreaterThan(0);
    expect(userBody.data.find((item: any) => item.name === "followers_count").total_value.value).toBe(128);
  });

  it("returns oEmbed metadata for posts", async () => {
    const server = setup();
    const url = encodeURIComponent("https://www.threads.com/@threadsapitestuser/post/localthread");
    const response = await api(server, `/v1.0/oembed?url=${url}&maxwidth=500&theme=dark`);
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body).toMatchObject({
      provider_name: "Threads",
      provider_url: "https://www.threads.com/",
      type: "rich",
      version: "1.0",
      width: 500,
    });
    expect(body.html).toContain("threads-embed");
  });

  it("reports publishing quota usage in the documented config shape", async () => {
    const server = setup();
    await createTextPost(server, "quota test");
    const response = await api(server, "/v1.0/me/threads_publishing_limit");
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({ data: [{ quota_usage: 1 }] });

    const detailed = await api(
      server,
      "/v1.0/me/threads_publishing_limit?fields=quota_usage,config,reply_quota_usage,reply_config,delete_quota_usage,delete_config,location_search_quota_usage,location_search_config",
    );
    expect(await json(detailed)).toEqual({
      data: [
        {
          quota_usage: 1,
          config: { quota_total: 250, quota_duration: 86400 },
          reply_quota_usage: 0,
          reply_config: { quota_total: 1000, quota_duration: 86400 },
          delete_quota_usage: 0,
          delete_config: { quota_total: 100, quota_duration: 86400 },
          location_search_quota_usage: 0,
          location_search_config: { quota_total: 500, quota_duration: 86400 },
        },
      ],
    });
  });

  it("serves the control inspector before generic object routes", async () => {
    const server = setup();
    const response = await api(server, "/_threads", {}, null);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("Threads");
  });

  it("accepts the canonical localhost OAuth callback in the default seed", async () => {
    const server = setup();
    const response = await api(
      server,
      "/oauth/authorize?client_id=threads-local-app&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fapi%2Fauth%2Fcallback%2Fthreads&scope=threads_basic&response_type=code",
      {},
      null,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Sign in with Threads");
  });

  it("resets seeded state through the service control endpoint", async () => {
    const server = setup();
    const postId = await createTextPost(server, "temporary");
    const reset = await api(server, "/_threads/reset", { method: "POST" }, null);
    expect(reset.status).toBe(200);
    expect((await api(server, `/v1.0/${postId}`)).status).toBe(404);
    const me = await api(server, "/v1.0/me?fields=id,username");
    expect(await json(me)).toEqual({ id: testUserId, username: "threadsapitestuser" });
  });
});

describe("Threads strict token and scope behavior", () => {
  it("rejects unknown tokens in strict mode", async () => {
    const server = setup({ strict_scopes: true });
    const response = await api(server, "/v1.0/me");
    expect(response.status).toBe(401);
    expect((await json(response)).error).toMatchObject({ type: "OAuthException", code: 190, error_subcode: 467 });
  });

  it("enforces scopes granted to OAuth-issued tokens", async () => {
    const server = setup();
    const users = server.store.collection<any>("threads.users", ["threads_id", "username"]);
    const user = users.findOneBy("username", "threadsapitestuser");
    const basicOnly = issueUserToken(server.store, server.tokenMap, user, "threads-local-app", ["threads_basic"]);
    const create = await api(server, "/v1.0/me/threads", form({ media_type: "TEXT", text: "denied" }), basicOnly);
    expect(create.status).toBe(403);
    expect((await json(create)).error.code).toBe(10);
  });
});
