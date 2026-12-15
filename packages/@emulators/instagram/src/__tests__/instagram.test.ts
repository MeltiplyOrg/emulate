import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import instagramPlugin, { issueUserToken, seedFromConfig, type InstagramSeedConfig } from "../index.js";

const base = "http://localhost:4019";
const token = "dev-token";
const testUserId = "17841405309211844";
const firstMediaId = "17920238422030506";
const firstCommentId = "17873440459141029";

type Server = ReturnType<typeof setup>;

function setup(config?: InstagramSeedConfig) {
  const server = createServer(instagramPlugin, { baseUrl: base });
  instagramPlugin.seed?.(server.store, base);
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

function jsonBody(data: Record<string, unknown>): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  };
}

async function json(response: Response): Promise<any> {
  return response.json();
}

describe("Instagram authentication and object reads", () => {
  it("returns the Meta missing-token error envelope", async () => {
    const server = setup();
    const response = await api(server, "/v27.0/me", {}, null);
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
    const response = await api(server, "/v27.0/me?fields=id,user_id,username,biography,followers_count,media_count");
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({
      id: expect.not.stringMatching(testUserId),
      user_id: testUserId,
      username: "instagramapitestuser",
      biography: "Local Instagram API test profile",
      followers_count: 128,
      media_count: 2,
    });
  });

  it("accepts access_token as a query parameter and supports unversioned API paths", async () => {
    const server = setup();
    const response = await server.app.request(`${base}/me?fields=id,username&access_token=${token}`);
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.id).not.toBe(testUserId);
    expect(body).toMatchObject({ username: "instagramapitestuser" });
  });

  it("rejects unknown fields with a Graph error envelope", async () => {
    const server = setup();
    const response = await api(server, "/v27.0/me?fields=id,not_a_field");
    expect(response.status).toBe(400);
    const body = await json(response);
    expect(body.error).toMatchObject({ type: "GraphMethodException", code: 100 });
  });

  it("lists user media in reverse chronological order with Meta pagination", async () => {
    const server = setup();
    const response = await api(
      server,
      "/v27.0/me/media?fields=id,caption,media_type,media_product_type,media_url,permalink,timestamp,username",
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.data.map((item: any) => item.id)).toEqual([firstMediaId]);
    expect(body.data[0]).toMatchObject({
      id: firstMediaId,
      caption: "Hello from the local Instagram emulator. #emulation",
      media_type: "IMAGE",
      media_product_type: "FEED",
      username: "instagramapitestuser",
      timestamp: "2024-08-07T10:33:16+0000",
    });
    expect(body.data[0].permalink).toBe("https://www.instagram.com/p/localimage/");
    expect(body.paging.cursors.before).toEqual(expect.any(String));
    expect(body.paging.cursors.after).toEqual(expect.any(String));
  });

  it("reads a media object and validates media fields", async () => {
    const server = setup();
    const response = await api(
      server,
      `/v27.0/${firstMediaId}?fields=id,caption,media_type,owner,shortcode,comments_count,like_count`,
    );
    expect(response.status).toBe(200);
    expect(await json(response)).toMatchObject({
      id: firstMediaId,
      media_type: "IMAGE",
      owner: { id: testUserId },
      shortcode: "localimage",
      comments_count: 1,
      like_count: 12,
    });
    const invalid = await api(server, `/v27.0/${firstMediaId}?fields=id,not_a_media_field`);
    expect(invalid.status).toBe(400);
  });

  it("serves the control inspector before generic object routes", async () => {
    const server = setup();
    const response = await api(server, "/_instagram", {}, null);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("Instagram");
  });
});

describe("Instagram OAuth", () => {
  const clientId = "instagram-local-app";
  const clientSecret = "instagram-local-secret";
  const redirectUri = "https://example.com/callback";
  const defaultScope = "instagram_business_basic,instagram_business_content_publish,instagram_business_manage_comments";

  function authorizeUrl(scope = defaultScope) {
    return `/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=${encodeURIComponent(scope)}&state=abc123`;
  }

  async function completeAuthorize(server: Server, scope = defaultScope) {
    const page = await server.app.request(`${base}${authorizeUrl(scope)}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Sign in with Instagram");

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
    const redirected = new URL(location.slice(0, -2));
    expect(redirected.searchParams.get("state")).toBe("abc123");
    return redirected.searchParams.get("code")!;
  }

  it("renders a local authorization page and redirects with code, state, and the Instagram #_ suffix", async () => {
    const server = setup();
    const code = await completeAuthorize(server);
    expect(code).toMatch(/^IGCODE/);
  });

  it("redirects the exact cancellation parameters when authorization is denied", async () => {
    const server = setup();
    const callback = await server.app.request(`${base}/oauth/authorize/callback`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: "instagram_business_basic",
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

  it("exchanges a single-use code for the documented data array token response", async () => {
    const server = setup();
    const code = await completeAuthorize(server);
    const exchange = await server.app.request(`${base}/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code,
      }).toString(),
    });
    expect(exchange.status).toBe(200);
    const body = await json(exchange);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      user_id: testUserId,
      permissions: defaultScope,
    });
    expect(body.data[0].access_token).toMatch(/^IGQVJ/);

    const secondExchange = await server.app.request(`${base}/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code,
      }).toString(),
    });
    expect(secondExchange.status).toBe(400);
    expect(await json(secondExchange)).toMatchObject({
      error_type: "OAuthException",
      code: 400,
      error_message: "Matching code was not found or was already used",
    });
  });

  it("exchanges and refreshes long-lived tokens with ig grant types", async () => {
    const server = setup();
    const user = server.store
      .collection<any>("instagram.users", ["instagram_id", "username"])
      .findOneBy("instagram_id", testUserId);
    const shortToken = issueUserToken(server.store, undefined, user, clientId, ["instagram_business_basic"]);
    const exchanged = await server.app.request(
      `${base}/access_token?grant_type=ig_exchange_token&client_secret=${clientSecret}&access_token=${shortToken}`,
    );
    expect(exchanged.status).toBe(200);
    const longLived = await json(exchanged);
    expect(longLived).toMatchObject({ token_type: "bearer", expires_in: 5184000 });
    expect(longLived.access_token).toMatch(/^IGQVJ/);

    const earlyRefresh = await server.app.request(
      `${base}/refresh_access_token?grant_type=ig_refresh_token&access_token=${longLived.access_token}`,
    );
    expect(earlyRefresh.status).toBe(400);

    const tokens = server.store.getData<Map<string, any>>("instagram.oauth.accessTokens")!;
    const record = tokens.get(longLived.access_token)!;
    record.issued_at = Date.now() - 25 * 60 * 60 * 1000;
    const refreshed = await server.app.request(
      `${base}/refresh_access_token?grant_type=ig_refresh_token&access_token=${longLived.access_token}`,
    );
    expect(refreshed.status).toBe(200);
    expect(await json(refreshed)).toMatchObject({ token_type: "bearer", expires_in: 5184000 });
  });
});

describe("Instagram publishing", () => {
  async function createImageContainer(server: Server, extra: Record<string, string> = {}) {
    const response = await api(
      server,
      "/v27.0/me/media",
      form({ image_url: "https://example.com/new-image.jpg", caption: "A new local image #emulation", ...extra }),
    );
    return { response, body: await json(response) };
  }

  it("creates and publishes an image container", async () => {
    const server = setup();
    const { response, body } = await createImageContainer(server);
    expect(response.status).toBe(200);
    expect(body.id).toMatch(/^178894/);

    const container = await api(server, `/v27.0/${body.id}?fields=id,status_code`);
    expect(await json(container)).toEqual({ id: body.id, status_code: "FINISHED" });

    const publish = await api(server, "/v27.0/me/media_publish", form({ creation_id: body.id }));
    expect(publish.status).toBe(200);
    const published = await json(publish);
    expect(published.id).toMatch(/^179202/);

    const media = await api(
      server,
      `/v27.0/${published.id}?fields=id,caption,media_type,media_product_type,media_url,username`,
    );
    expect(await json(media)).toMatchObject({
      id: published.id,
      caption: "A new local image #emulation",
      media_type: "IMAGE",
      media_product_type: "FEED",
      media_url: "https://example.com/new-image.jpg",
      username: "instagramapitestuser",
    });
  });

  it("rejects invalid media input combinations and long captions", async () => {
    const server = setup();
    const both = await api(
      server,
      "/v27.0/me/media",
      form({ image_url: "https://example.com/a.jpg", video_url: "https://example.com/a.mp4" }),
    );
    expect(both.status).toBe(400);
    const png = await api(server, "/v27.0/me/media", form({ image_url: "https://example.com/a.png" }));
    expect(png.status).toBe(400);
    const longCaption = await api(
      server,
      "/v27.0/me/media",
      form({ image_url: "https://example.com/a.jpg", caption: "x".repeat(2201) }),
    );
    expect(longCaption.status).toBe(400);
  });

  it("creates carousel children, validates the parent, and publishes a carousel album", async () => {
    const server = setup();
    const childIds: string[] = [];
    for (const index of [1, 2]) {
      const created = await api(
        server,
        "/v27.0/me/media",
        form({
          image_url: `https://example.com/carousel-${index}.jpg`,
          is_carousel_item: "true",
        }),
      );
      expect(created.status).toBe(200);
      childIds.push((await json(created)).id);
    }

    const parent = await api(
      server,
      "/v27.0/me/media",
      form({ media_type: "CAROUSEL", caption: "Carousel #emulation", children: childIds.join(",") }),
    );
    expect(parent.status).toBe(200);
    const parentId = (await json(parent)).id;
    const publish = await api(server, "/v27.0/me/media_publish", form({ creation_id: parentId }));
    expect(publish.status).toBe(200);
    const mediaId = (await json(publish)).id;
    const media = await api(server, `/v27.0/${mediaId}?fields=id,media_type,children,caption`);
    const body = await json(media);
    expect(body.media_type).toBe("CAROUSEL_ALBUM");
    expect(body.children.data).toHaveLength(2);
  });

  it("rejects reels as carousel items", async () => {
    const server = setup();
    const response = await api(
      server,
      "/v27.0/me/media",
      form({ media_type: "REELS", video_url: "https://example.com/reel.mp4", is_carousel_item: "true" }),
    );
    expect(response.status).toBe(400);
  });

  it("supports the resumable upload lifecycle before publishing a reel", async () => {
    const server = setup();
    const create = await api(
      server,
      "/v27.0/me/media",
      jsonBody({ media_type: "REELS", upload_type: "resumable", caption: "Resumable reel" }),
    );
    expect(create.status).toBe(200);
    const created = await json(create);
    expect(created.uri).toBe(`${base}/ig-api-upload/v27.0/${created.id}`);

    const earlyPublish = await api(server, "/v27.0/me/media_publish", form({ creation_id: created.id }));
    expect(earlyPublish.status).toBe(400);

    const upload = await server.app.request(`${base}/ig-api-upload/v27.0/${created.id}`, {
      method: "POST",
      headers: {
        Authorization: `OAuth ${token}`,
        offset: "0",
        file_size: "11",
        "Content-Type": "application/octet-stream",
      },
      body: Buffer.from("hello video"),
    });
    expect(upload.status).toBe(200);
    expect(await json(upload)).toEqual({ success: true, message: "Upload successful." });

    const publish = await api(server, "/v27.0/me/media_publish", form({ creation_id: created.id }));
    expect(publish.status).toBe(200);
    const mediaId = (await json(publish)).id;
    const media = await api(server, `/v27.0/${mediaId}?fields=id,media_type,media_product_type,caption`);
    expect(await json(media)).toMatchObject({
      media_type: "VIDEO",
      media_product_type: "REELS",
      caption: "Resumable reel",
    });
  });

  it("accepts OAuth scheme credentials when shared fallback auth is configured", async () => {
    const server = createServer(instagramPlugin, {
      baseUrl: base,
      fallbackUser: { login: "instagramapitestuser", id: 1, scopes: [] },
    });
    instagramPlugin.seed?.(server.store, base);
    seedFromConfig(server.store, base, { strict_scopes: true }, server.webhooks);
    const users = server.store.collection<any>("instagram.users", ["instagram_id", "username"]);
    const user = users.findOneBy("instagram_id", testUserId);
    const scopedToken = issueUserToken(server.store, undefined, user, "instagram-local-app", [
      "instagram_business_basic",
      "instagram_business_content_publish",
    ]);

    const response = await server.app.request(`${base}/v27.0/me/media`, {
      method: "POST",
      headers: {
        Authorization: `OAuth ${scopedToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        media_type: "REELS",
        upload_type: "resumable",
      }),
    });
    expect(response.status).toBe(200);
  });

  it("reports upload offset mismatches with the documented debug envelope", async () => {
    const server = setup();
    const create = await api(server, "/v27.0/me/media", jsonBody({ media_type: "REELS", upload_type: "resumable" }));
    const created = await json(create);
    const upload = await server.app.request(`${base}/ig-api-upload/v27.0/${created.id}`, {
      method: "POST",
      headers: { Authorization: `OAuth ${token}`, offset: "4", file_size: "10" },
      body: Buffer.from("abcdef"),
    });
    expect(upload.status).toBe(400);
    expect(await json(upload)).toMatchObject({
      debug_info: { retriable: true, type: "OffsetMismatchError" },
    });
  });

  it("tracks content publishing quota and exposes the documented config", async () => {
    const server = setup();
    const initial = await api(server, "/v27.0/me/content_publishing_limit?fields=quota_usage,config");
    expect(await json(initial)).toEqual({
      data: [{ quota_usage: 0, config: { quota_total: 50, quota_duration: 86400 } }],
    });
    const { body } = await createImageContainer(server);
    const publish = await api(server, "/v27.0/me/media_publish", form({ creation_id: body.id }));
    expect(publish.status).toBe(200);
    const after = await api(server, "/v27.0/me/content_publishing_limit");
    expect(await json(after)).toEqual({ data: [{ quota_usage: 1 }] });
  });

  it("enforces publishing scopes in strict token mode", async () => {
    const server = setup({ strict_scopes: true });
    const users = server.store.collection<any>("instagram.users", ["instagram_id", "username"]);
    const user = users.findOneBy("instagram_id", testUserId);
    const limited = issueUserToken(server.store, undefined, user, "instagram-local-app", ["instagram_business_basic"]);
    const response = await api(
      server,
      "/v27.0/me/media",
      form({ image_url: "https://example.com/new-image.jpg" }),
      limited,
    );
    expect(response.status).toBe(403);
    const body = await json(response);
    expect(body.error).toMatchObject({ type: "OAuthException", code: 10 });
  });
});

describe("Instagram comments, discovery, and insights", () => {
  it("lists, creates, replies to, hides, and deletes comments", async () => {
    const server = setup();
    const list = await api(server, `/v27.0/${firstMediaId}/comments?fields=id,text,username,hidden,timestamp`);
    expect(list.status).toBe(200);
    const initial = await json(list);
    expect(initial.data).toHaveLength(1);
    expect(initial.data[0]).toMatchObject({ id: firstCommentId, username: "meta", hidden: false });

    const created = await api(server, `/v27.0/${firstMediaId}/comments`, jsonBody({ message: "A new local comment" }));
    expect(created.status).toBe(200);
    const commentId = (await json(created)).id;
    const reply = await api(server, `/v27.0/${commentId}/replies`, jsonBody({ message: "A nested reply" }));
    expect(reply.status).toBe(200);
    const replyId = (await json(reply)).id;

    const replies = await api(server, `/v27.0/${commentId}/replies?fields=id,text,parent_id`);
    const replyBody = await json(replies);
    expect(replyBody.data[0]).toMatchObject({ id: replyId, text: "A nested reply", parent_id: commentId });

    const hide = await api(server, `/v27.0/${commentId}`, form({ hide: "true" }));
    expect(hide.status).toBe(200);
    expect(await json(hide)).toEqual({ success: true });
    const comment = await api(server, `/v27.0/${commentId}?fields=id,hidden,text`);
    expect(await json(comment)).toMatchObject({ id: commentId, hidden: true });

    const deleted = await api(server, `/v27.0/${commentId}`, { method: "DELETE" });
    expect(deleted.status).toBe(200);
    expect(await json(deleted)).toEqual({ success: true });
    const afterDelete = await api(server, `/v27.0/${commentId}`);
    expect(afterDelete.status).toBe(404);
  });

  it("can disable comments on owned media", async () => {
    const server = setup();
    const update = await api(server, `/v27.0/${firstMediaId}`, form({ comment_enabled: "false" }));
    expect(update.status).toBe(200);
    const create = await api(server, `/v27.0/${firstMediaId}/comments`, jsonBody({ message: "Blocked" }));
    expect(create.status).toBe(400);
  });

  it("searches hashtags, returns top and recent media, and tracks recent searches", async () => {
    const server = setup();
    const search = await api(server, `/v27.0/ig_hashtag_search?q=emulation&user_id=${testUserId}`);
    expect(search.status).toBe(200);
    const hashtagId = (await json(search)).data[0].id;
    expect(hashtagId).toBe("17843800000000001");

    const top = await api(server, `/v27.0/${hashtagId}/top_media?fields=id,caption,like_count`);
    expect(top.status).toBe(200);
    const topBody = await json(top);
    expect(topBody.data.length).toBeGreaterThanOrEqual(2);

    const recent = await api(server, `/v27.0/${hashtagId}/recent_media?fields=id,caption,timestamp`);
    expect(recent.status).toBe(200);
    expect((await json(recent)).data.length).toBeGreaterThanOrEqual(2);

    const recentSearches = await api(server, `/v27.0/me/recently_searched_hashtags?fields=id,name`);
    expect(await json(recentSearches)).toEqual({ data: [{ id: hashtagId, name: "emulation" }] });
  });

  it("returns business discovery profile and media data", async () => {
    const server = setup();
    const response = await api(
      server,
      "/v27.0/me/business_discovery?username=meta&fields=id,username,name,biography,followers_count,media_count,media",
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body).toMatchObject({
      id: "17841400000000002",
      username: "meta",
      name: "Meta",
      followers_count: 14000000,
      media_count: 1,
    });
    expect(body.media.data[0]).toMatchObject({ username: "meta", media_product_type: "REELS" });
  });

  it("returns deterministic media and user insights", async () => {
    const server = setup();
    const mediaInsights = await api(
      server,
      `/v27.0/${firstMediaId}/insights?metric=likes,comments,reach&period=lifetime`,
    );
    expect(mediaInsights.status).toBe(200);
    const mediaBody = await json(mediaInsights);
    expect(mediaBody.data).toEqual([
      expect.objectContaining({ name: "likes", values: [{ value: 12 }] }),
      expect.objectContaining({ name: "comments", values: [{ value: 1 }] }),
      expect.objectContaining({ name: "reach", values: [{ value: 90 }] }),
    ]);

    const userInsights = await api(server, `/v27.0/me/insights?metric=follower_count,views&period=day`);
    expect(userInsights.status).toBe(200);
    const userBody = await json(userInsights);
    expect(userBody.data[0]).toMatchObject({ name: "follower_count", values: [{ value: 128 }] });
    expect(userBody.data[1].name).toBe("views");
  });

  it("requires the metric parameter for insights", async () => {
    const server = setup();
    const response = await api(server, `/v27.0/${firstMediaId}/insights`);
    expect(response.status).toBe(400);
  });

  it("supports tags, mentioned media, stories, and collaborative media edges", async () => {
    const server = setup();
    const tagged = await api(server, "/v27.0/me/tags?fields=id,caption");
    expect((await json(tagged)).data[0].id).toBe(firstMediaId);
    const mentioned = await api(server, "/v27.0/me/mentioned_media?fields=id,caption");
    expect((await json(mentioned)).data[0].id).toBe(firstMediaId);
    const stories = await api(server, "/v27.0/me/stories?fields=id,media_product_type");
    expect((await json(stories)).data[0]).toMatchObject({ media_product_type: "STORY" });
  });
});

describe("Instagram state and reset", () => {
  it("resets created media, comments, containers, tokens, and search events", async () => {
    const server = setup();
    const create = await api(
      server,
      "/v27.0/me/media",
      form({ image_url: "https://example.com/reset-image.jpg", caption: "Reset me" }),
    );
    const created = await json(create);
    const publish = await api(server, "/v27.0/me/media_publish", form({ creation_id: created.id }));
    const published = await json(publish);
    expect((await api(server, `/v27.0/${published.id}`)).status).toBe(200);

    const reset = await server.app.request(`${base}/_instagram/reset`, { method: "POST" });
    expect(reset.status).toBe(200);
    expect((await api(server, `/v27.0/${published.id}`)).status).toBe(404);
    expect((await api(server, `/v27.0/${created.id}`)).status).toBe(404);
    const media = await api(server, "/v27.0/me/media?fields=id");
    expect((await json(media)).data).toHaveLength(1);
  });

  it("rejects unknown bearer tokens when strict_scopes is enabled", async () => {
    const server = setup({ strict_scopes: true });
    const response = await api(server, "/v27.0/me");
    expect(response.status).toBe(401);
    expect((await json(response)).error).toMatchObject({ type: "OAuthException", code: 190 });
  });
});
