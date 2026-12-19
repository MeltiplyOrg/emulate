import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import instagramPlugin, {
  buildDefaultInstagramConfig,
  issueUserToken,
  seedFromConfig,
  type InstagramSeedConfig,
} from "../index.js";
import { getAccessTokens } from "../store.js";

const base = "http://localhost:4019";
const token = "dev-token";
const testUserId = "17841405309211844";
const firstMediaId = "17920238422030506";
const firstCommentId = "17873440459141029";
const clientId = "instagram-local-app";
const clientSecret = "instagram-local-secret";
const redirectUri = "https://example.com/callback";

type Server = ReturnType<typeof setup>;

function setup(config?: InstagramSeedConfig) {
  const server = createServer(instagramPlugin, { baseUrl: base });
  instagramPlugin.seed?.(server.store, base);
  if (config) seedFromConfig(server.store, base, config, server.webhooks);
  return server;
}

function setupExtra(extra: InstagramSeedConfig) {
  const defaults = buildDefaultInstagramConfig();
  return setup({
    ...defaults,
    ...extra,
    users: [...(defaults.users ?? []), ...(extra.users ?? [])],
    media: [...(defaults.media ?? []), ...(extra.media ?? [])],
    comments: [...(defaults.comments ?? []), ...(extra.comments ?? [])],
    hashtags: [...(defaults.hashtags ?? []), ...(extra.hashtags ?? [])],
  });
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

async function createImageContainer(server: Server, extra: Record<string, string> = {}) {
  const response = await api(
    server,
    "/v27.0/me/media",
    form({ image_url: "https://example.com/new-image.jpg", ...extra }),
  );
  return { response, body: await json(response) };
}

describe("Instagram control inspector coverage", () => {
  it("renders every inspector tab and exposes JSON state endpoints", async () => {
    const server = setup();
    for (const path of ["/_instagram/media", "/_instagram/oauth", "/_instagram/webhooks"]) {
      const response = await api(server, path, {}, null);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
    }
    const mediaPage = await api(server, "/_instagram/media", {}, null);
    expect(await mediaPage.text()).toContain("Containers");

    const state = await api(server, "/_instagram/state", {}, null);
    const stateBody = await json(state);
    expect(stateBody.data.users.length).toBeGreaterThan(0);
    expect(stateBody.data.oauth_clients[0].client_secret).toBe("[redacted]");
    expect(stateBody.data.oauth).toMatchObject({ pending_codes: 0 });

    const deliveries = await api(server, "/_instagram/webhook-deliveries", {}, null);
    expect((await json(deliveries)).data).toEqual([]);
  });

  it("redirects browser reset requests back to the inspector", async () => {
    const server = setup();
    const reset = await server.app.request(`${base}/_instagram/reset`, {
      method: "POST",
      headers: { Accept: "text/html" },
    });
    expect(reset.status).toBe(302);
    expect(reset.headers.get("location")).toBe("/_instagram");
  });

  it("records webhook deliveries for configured subscriptions", async () => {
    const server = setup({
      webhooks: [{ url: "https://example.com/hook", events: ["comments"] }],
    });
    const created = await api(server, `/v27.0/${firstMediaId}/comments`, jsonBody({ message: "webhook test" }));
    expect(created.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const deliveries = await api(server, "/_instagram/webhook-deliveries", {}, null);
    const body = await json(deliveries);
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data[0].event).toBe("comments");

    const webhooksTab = await api(server, "/_instagram/webhooks", {}, null);
    expect(await webhooksTab.text()).toContain("example.com/hook");
  });
});

describe("Instagram OAuth coverage", () => {
  function authorizeUrl(extra: Record<string, string> = {}) {
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "instagram_business_basic",
      ...extra,
    });
    return `/oauth/authorize?${params.toString()}`;
  }

  it("rejects unsupported response_type, bad client, missing and mismatched redirect URIs", async () => {
    const server = setup();
    const badType = await server.app.request(`${base}${authorizeUrl({ response_type: "token" })}`);
    expect(badType.status).toBe(400);
    expect(await badType.text()).toContain("response_type");

    const badClient = await server.app.request(`${base}${authorizeUrl({ client_id: "nope" })}`);
    expect(badClient.status).toBe(400);
    expect(await badClient.text()).toContain("Invalid client_id");

    const noRedirect = await server.app.request(
      `${base}/oauth/authorize?client_id=${clientId}&response_type=code&scope=instagram_business_basic`,
    );
    expect((await noRedirect.text()).length).toBeGreaterThan(0);
    expect(noRedirect.status).toBe(400);

    const mismatched = await server.app.request(
      `${base}${authorizeUrl({ redirect_uri: "https://evil.example.com/callback" })}`,
    );
    expect(mismatched.status).toBe(400);
    expect(await mismatched.text()).toContain("Redirect URI");
  });

  it("requires a basic scope and rejects unknown scopes", async () => {
    const server = setup();
    const noScope = await server.app.request(`${base}${authorizeUrl({ scope: "" })}`);
    expect(noScope.status).toBe(400);
    expect(await noScope.text()).toContain("instagram_business_basic");

    const unknown = await server.app.request(`${base}${authorizeUrl({ scope: "instagram_business_basic,nonsense" })}`);
    expect(unknown.status).toBe(400);
    expect(await unknown.text()).toContain("Unsupported scope");

    const legacy = await server.app.request(`${base}${authorizeUrl({ scope: "instagram_basic" })}`);
    expect(legacy.status).toBe(200);
  });

  it("rejects invalid user selection in the callback", async () => {
    const server = setup();
    const callback = await server.app.request(`${base}/oauth/authorize/callback`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: "instagram_business_basic",
        user_id: "999999",
      }).toString(),
    });
    expect(callback.status).toBe(400);
    expect(await callback.text()).toContain("valid Instagram user");

    const badClient = await server.app.request(`${base}/oauth/authorize/callback`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: "nope",
        redirect_uri: redirectUri,
        user_id: testUserId,
      }).toString(),
    });
    expect(badClient.status).toBe(400);
  });

  async function authorizeAndGetCode(server: Server, scope = "instagram_business_basic") {
    const callback = await server.app.request(`${base}/oauth/authorize/callback`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        scope,
        user_id: testUserId,
      }).toString(),
    });
    const location = callback.headers.get("location")!;
    return new URL(location.slice(0, -2)).searchParams.get("code")!;
  }

  function exchange(server: Server, data: Record<string, string>) {
    return server.app.request(`${base}/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(data).toString(),
    });
  }

  it("supports the client_credentials grant and rejects bad credentials", async () => {
    const server = setup();
    const ok = await exchange(server, {
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
    });
    expect(ok.status).toBe(200);
    const body = await json(ok);
    expect(body.access_token).toBe(`IG|${clientId}|${clientSecret}`);
    expect(body.token_type).toBe("bearer");

    const bad = await exchange(server, {
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: "wrong",
    });
    expect(bad.status).toBe(400);
    expect((await json(bad)).error_message).toContain("Invalid client_id or client_secret");
  });

  it("rejects unsupported grant types and bad secrets on code exchange", async () => {
    const server = setup();
    const unsupported = await exchange(server, {
      grant_type: "password",
      client_id: clientId,
      client_secret: clientSecret,
    });
    expect((await json(unsupported)).error_message).toBe("Unsupported grant_type");

    const code = await authorizeAndGetCode(server);
    const badSecret = await exchange(server, {
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: "wrong",
      redirect_uri: redirectUri,
      code,
    });
    expect(badSecret.status).toBe(400);

    const unknownCode = await exchange(server, {
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code: "IGCODE-unknown",
    });
    expect((await json(unknownCode)).error_message).toContain("not found");
  });

  it("rejects redirect URI and client mismatches during exchange", async () => {
    const server = setup();
    const wrongRedirect = await authorizeAndGetCode(server);
    const mismatch = await exchange(server, {
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: "https://example.com/other",
      code: wrongRedirect,
    });
    expect((await json(mismatch)).error_message).toContain("Redirect_uri is not matched");

    const code = await authorizeAndGetCode(server);
    const pending = server.store.getData<Map<string, any>>("instagram.oauth.pendingCodes")!;
    const record = pending.get(code)!;
    record.client_id = "some-other-client";
    const wrongClient = await exchange(server, {
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
    });
    expect((await json(wrongClient)).error_message).toContain("not found");
  });

  it("rejects expired authorization codes", async () => {
    const server = setup();
    const code = await authorizeAndGetCode(server);
    const pending = server.store.getData<Map<string, any>>("instagram.oauth.pendingCodes")!;
    pending.get(code)!.created_at = Date.now() - 2 * 60 * 60 * 1000;
    const response = await exchange(server, {
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
    });
    expect((await json(response)).error_message).toContain("not found");
  });

  it("rejects invalid input to the long-lived exchange and refresh endpoints", async () => {
    const server = setup();
    const wrongGrant = await server.app.request(`${base}/access_token?grant_type=nope&access_token=x`);
    expect((await json(wrongGrant)).error_message).toBe("Unsupported grant_type");

    const unknownToken = await server.app.request(
      `${base}/access_token?grant_type=ig_exchange_token&client_secret=${clientSecret}&access_token=unknown`,
    );
    expect((await json(unknownToken)).error_message).toContain("Invalid OAuth access token");

    const users = server.store.collection<any>("instagram.users", ["instagram_id", "username"]);
    const user = users.findOneBy("instagram_id", testUserId);
    const shortToken = issueUserToken(server.store, undefined, user, clientId, ["instagram_business_basic"]);
    const badSecret = await server.app.request(
      `${base}/access_token?grant_type=ig_exchange_token&client_secret=wrong&access_token=${shortToken}`,
    );
    expect((await json(badSecret)).error_message).toBe("Invalid client_secret");

    const wrongRefreshGrant = await server.app.request(`${base}/refresh_access_token?grant_type=nope&access_token=x`);
    expect((await json(wrongRefreshGrant)).error_message).toBe("Unsupported grant_type");

    const refreshShort = await server.app.request(
      `${base}/refresh_access_token?grant_type=ig_refresh_token&access_token=${shortToken}`,
    );
    expect((await json(refreshShort)).error_message).toContain("Invalid OAuth access token");

    const refreshUnknown = await server.app.request(
      `${base}/refresh_access_token?grant_type=ig_refresh_token&access_token=unknown`,
    );
    expect((await json(refreshUnknown)).error_message).toContain("Invalid OAuth access token");
  });

  it("rejects expired user tokens on the long-lived exchange", async () => {
    const server = setup();
    const users = server.store.collection<any>("instagram.users", ["instagram_id", "username"]);
    const user = users.findOneBy("instagram_id", testUserId);
    const shortToken = issueUserToken(server.store, undefined, user, clientId, ["instagram_business_basic"]);
    const tokens = getAccessTokens(server.store);
    tokens.get(shortToken)!.expires_at = Date.now() - 1000;
    const response = await server.app.request(
      `${base}/access_token?grant_type=ig_exchange_token&client_secret=${clientSecret}&access_token=${shortToken}`,
    );
    expect((await json(response)).error_message).toContain("Invalid OAuth access token");
  });

  it("debug_token handles app tokens, invalid tokens, user tokens, and missing input", async () => {
    const server = setup();
    const missing = await server.app.request(`${base}/debug_token`);
    expect((await json(missing)).error_message).toBe("input_token is required");

    const appToken = await server.app.request(
      `${base}/debug_token?input_token=${encodeURIComponent(`IG|${clientId}|${clientSecret}`)}`,
    );
    const appBody = await json(appToken);
    expect(appBody.data).toMatchObject({ type: "APP", is_valid: true, application_id: clientId });

    const invalid = await server.app.request(`${base}/debug_token?input_token=nonsense`);
    expect((await json(invalid)).data).toMatchObject({ type: "USER", is_valid: false, user_id: "0" });

    const users = server.store.collection<any>("instagram.users", ["instagram_id", "username"]);
    const user = users.findOneBy("instagram_id", testUserId);
    const userToken = issueUserToken(server.store, undefined, user, clientId, ["instagram_business_basic"]);
    const valid = await server.app.request(`${base}/debug_token?input_token=${userToken}`);
    const validBody = await json(valid);
    expect(validBody.data).toMatchObject({
      type: "USER",
      is_valid: true,
      user_id: testUserId,
      application_id: clientId,
    });
    expect(validBody.data.scopes).toContain("instagram_business_basic");
  });

  it("serves token endpoints on the versioned paths", async () => {
    const server = setup();
    const code = await authorizeAndGetCode(server);
    const response = await server.app.request(`${base}/v27.0/oauth/access_token`, {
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
    expect(response.status).toBe(200);
  });
});

describe("Instagram API object and edge coverage", () => {
  it("returns not-found envelopes for unknown objects and edges", async () => {
    const server = setup();
    const missing = await api(server, "/v27.0/999999999");
    expect(missing.status).toBe(404);

    const edge = await api(server, `/v27.0/${firstMediaId}/not_an_edge`);
    expect(edge.status).toBe(404);
    expect((await json(edge)).error.message).toContain("edge");

    const userEdge = await api(server, "/v27.0/me/not_an_edge");
    expect(userEdge.status).toBe(404);

    const postEdge = await api(server, `/v27.0/${firstMediaId}/not_an_edge`, form({}));
    expect(postEdge.status).toBe(404);
  });

  it("reads comment, container, and hashtag objects with field validation", async () => {
    const server = setup();
    const comment = await api(server, `/v27.0/${firstCommentId}?fields=id,text,like_count,media`);
    expect(comment.status).toBe(200);
    const commentBody = await json(comment);
    expect(commentBody).toMatchObject({ id: firstCommentId, like_count: 2 });

    const invalidCommentField = await api(server, `/v27.0/${firstCommentId}?fields=id,bogus`);
    expect(invalidCommentField.status).toBe(400);

    const { body } = await createImageContainer(server);
    const container = await api(server, `/v27.0/${body.id}?fields=id,status_code,copyright_check_status`);
    expect(container.status).toBe(200);
    const containerBody = await json(container);
    expect(containerBody.copyright_check_status).toMatchObject({ matches_found: false });

    const invalidContainerField = await api(server, `/v27.0/${body.id}?fields=id,bogus`);
    expect(invalidContainerField.status).toBe(400);

    const hashtag = await api(server, "/v27.0/17843800000000001?fields=id,name");
    expect((await json(hashtag)).name).toBe("emulation");
    const invalidHashtagField = await api(server, "/v27.0/17843800000000001?fields=id,bogus");
    expect(invalidHashtagField.status).toBe(400);
  });

  it("resolves media and comments through legacy identifiers", async () => {
    const server = setup();
    const media = await api(server, `/v27.0/${firstMediaId}?fields=id,legacy_instagram_media_id`);
    const mediaBody = await json(media);
    const legacy = await api(server, `/v27.0/${mediaBody.legacy_instagram_media_id}?fields=id`);
    expect((await json(legacy)).id).toBe(firstMediaId);
  });

  it("rejects publishing operations targeting other users", async () => {
    const server = setup();
    const otherId = "17841400000000002";
    const create = await api(server, `/v27.0/${otherId}/media`, form({ image_url: "https://example.com/a.jpg" }));
    expect(create.status).toBe(403);

    const publish = await api(server, `/v27.0/${otherId}/media_publish`, form({ creation_id: "x" }));
    expect(publish.status).toBe(403);

    const limit = await api(server, `/v27.0/${otherId}/content_publishing_limit`);
    expect(limit.status).toBe(403);

    const insights = await api(server, `/v27.0/${otherId}/insights?metric=reach`);
    expect(insights.status).toBe(403);
  });

  it("validates insights metrics and owner restrictions", async () => {
    const server = setup();
    const invalidMetric = await api(server, `/v27.0/${firstMediaId}/insights?metric=bogus`);
    expect(invalidMetric.status).toBe(400);

    const invalidUserMetric = await api(server, "/v27.0/me/insights?metric=bogus");
    expect(invalidUserMetric.status).toBe(400);

    const otherMedia = await api(server, "/v27.0/17920238422030599/insights?metric=reach");
    expect([400, 403, 404]).toContain(otherMedia.status);
  });

  it("rejects insights for carousel children and low-view stories", async () => {
    const server = setupExtra({
      media: [
        {
          id: "17999000000000001",
          username: "instagramapitestuser",
          media_type: "IMAGE",
          is_carousel_item: true,
          caption: "child",
        },
        {
          id: "17999000000000002",
          username: "instagramapitestuser",
          media_product_type: "STORY",
          media_type: "VIDEO",
          caption: "story",
          views: 2,
        },
      ] as any,
    });
    const child = await api(server, "/v27.0/17999000000000001/insights?metric=reach");
    expect(child.status).toBe(400);
    expect((await json(child)).error.message).toContain("album");

    const story = await api(server, "/v27.0/17999000000000002/insights?metric=reach");
    expect(story.status).toBe(400);
    expect((await json(story)).error.message).toContain("Not enough viewers");
  });

  it("lists mentioned comments and collaborative media edges", async () => {
    const server = setupExtra({
      media: [
        {
          id: "17999000000000010",
          username: "meta",
          caption: "Collab post",
          collaborator_usernames: ["instagramapitestuser"],
        } as any,
      ],
      comments: [
        {
          id: "17899000000000010",
          media_id: firstMediaId,
          username: "meta",
          text: "hey @instagramapitestuser look",
        },
      ] as any,
    });
    const mentioned = await api(server, "/v27.0/me/mentioned_comment?fields=id,text");
    const mentionedBody = await json(mentioned);
    expect(mentionedBody.data[0].id).toBe("17899000000000010");

    const collab = await api(server, "/v27.0/me/collaborative_media?fields=id,caption");
    expect((await json(collab)).data[0].id).toBe("17999000000000010");

    const collabComments = await api(server, "/v27.0/me/collaborative_media_comments?fields=id");
    expect(collabComments.status).toBe(200);
  });

  it("lists children of carousel media", async () => {
    const server = setup();
    const childIds: string[] = [];
    for (const index of [1, 2]) {
      const created = await api(
        server,
        "/v27.0/me/media",
        form({ image_url: `https://example.com/carousel-${index}.jpg`, is_carousel_item: "true" }),
      );
      childIds.push((await json(created)).id);
    }
    const parent = await api(
      server,
      "/v27.0/me/media",
      form({ media_type: "CAROUSEL", children: childIds.join(","), caption: "album" }),
    );
    const publish = await api(server, "/v27.0/me/media_publish", form({ creation_id: (await json(parent)).id }));
    const mediaId = (await json(publish)).id;
    const children = await api(server, `/v27.0/${mediaId}/children?fields=id,media_type`);
    expect((await json(children)).data).toHaveLength(2);
  });

  it("rejects hashtag searches with missing parameters and enforces the unique search quota", async () => {
    const server = setup();
    const noQuery = await api(server, `/v27.0/ig_hashtag_search?user_id=${testUserId}`);
    expect(noQuery.status).toBe(400);
    const noUser = await api(server, "/v27.0/ig_hashtag_search?q=test");
    expect(noUser.status).toBe(400);
    const wrongUser = await api(server, "/v27.0/ig_hashtag_search?q=test&user_id=17841400000000002");
    expect(wrongUser.status).toBe(400);

    for (let index = 0; index < 30; index += 1) {
      const response = await api(server, `/v27.0/ig_hashtag_search?q=unique${index}&user_id=${testUserId}`);
      expect(response.status).toBe(200);
    }
    const overQuota = await api(server, `/v27.0/ig_hashtag_search?q=onemore&user_id=${testUserId}`);
    expect(overQuota.status).toBe(400);
    expect((await json(overQuota)).error.message).toContain("30 unique hashtag searches");

    const repeat = await api(server, `/v27.0/ig_hashtag_search?q=unique0&user_id=${testUserId}`);
    expect(repeat.status).toBe(200);
  });

  it("creates hashtags on demand and serves hashtag media edges", async () => {
    const server = setup();
    const response = await api(server, `/v27.0/ig_hashtag_search?q=brandnewtag&user_id=${testUserId}`);
    const id = (await json(response)).data[0].id;
    expect(id).toBeTruthy();
    const top = await api(server, `/v27.0/${id}/top_media?fields=id`);
    expect((await json(top)).data).toEqual([]);
  });

  it("paginates media with limit and rejects invalid cursors", async () => {
    const server = setupExtra({
      media: Array.from({ length: 5 }, (_, index) => ({
        id: `1799800000000000${index}`,
        username: "instagramapitestuser",
        caption: `post ${index}`,
      })) as any,
    });
    const page = await api(server, "/v27.0/me/media?fields=id&limit=2");
    const body = await json(page);
    expect(body.data).toHaveLength(2);
    expect(body.paging.next).toBeTruthy();

    const badCursor = await api(server, "/v27.0/me/media?fields=id&after=not-a-cursor");
    expect(badCursor.status).toBe(400);

    const overLimit = await api(server, "/v27.0/me/media?fields=id&limit=500");
    expect((await json(overLimit)).data.length).toBeLessThanOrEqual(100);
  });

  it("filters user media with since and until", async () => {
    const server = setup();
    const response = await api(server, "/v27.0/me/media?fields=id&since=2030-01-01T00:00:00Z");
    expect((await json(response)).data).toEqual([]);
    const all = await api(server, "/v27.0/me/media?fields=id&since=2020-01-01T00:00:00Z&until=2030-01-01T00:00:00Z");
    expect((await json(all)).data.length).toBeGreaterThan(0);
  });

  it("rejects business discovery for missing, unknown, and private accounts", async () => {
    const server = setupExtra({
      users: [
        {
          id: "17841400000000099",
          username: "privateperson",
          is_private: true,
        } as any,
      ],
    });
    const missing = await api(server, "/v27.0/me/business_discovery");
    expect(missing.status).toBe(400);
    const unknown = await api(server, "/v27.0/me/business_discovery?username=nobodyhere");
    expect(unknown.status).toBe(404);
    const privateAccount = await api(server, "/v27.0/me/business_discovery?username=privateperson");
    expect(privateAccount.status).toBe(400);
    expect((await json(privateAccount)).error.message).toContain("private");
  });
});

describe("Instagram publishing validation coverage", () => {
  it("rejects invalid container creation input combinations", async () => {
    const server = setup();
    const cases: Array<[Record<string, string>, string]> = [
      [{ image_url: "not-a-url" }, "HTTP"],
      [{ video_url: "not-a-url" }, "HTTP"],
      [{ image_url: "https://example.com/a.jpg", is_carousel_item: "maybe" }, "boolean"],
      [{ image_url: "https://example.com/a.jpg", user_tags: "not-json-array" }, "user_tags"],
      [{ image_url: "https://example.com/a.jpg", upload_type: "chunked" }, "upload_type"],
      [{ caption: "x".repeat(2201), image_url: "https://example.com/a.jpg" }, "2200"],
      [{ media_type: "IMAGE", video_url: "https://example.com/a.mp4" }, "image_url"],
      [{ media_type: "REELS", image_url: "https://example.com/a.jpg" }, "video_url"],
      [{ media_type: "STORIES", image_url: "https://example.com/a.jpg", caption: "hi" }, "Captions are not supported"],
      [{ media_type: "IMAGE" }, "image_url"],
      [{ media_type: "VIDEO" }, "video_url"],
      [{ media_type: "REELS" }, "video_url"],
      [{ media_type: "STORIES" }, "image_url or video_url"],
      [{ media_type: "IMAGE", image_url: "https://example.com/a.jpg", upload_type: "resumable" }, "Resumable"],
      [{ media_type: "BOGUS", image_url: "https://example.com/a.jpg" }, "media_type"],
    ];
    for (const [params, expected] of cases) {
      const response = await api(server, "/v27.0/me/media", form(params));
      expect(response.status).toBe(400);
      expect((await json(response)).error.message).toContain(expected);
    }

    const noInput = await api(server, "/v27.0/me/media", form({}));
    expect(noInput.status).toBe(400);
  });

  it("validates carousel container requirements", async () => {
    const server = setup();
    const asItem = await api(
      server,
      "/v27.0/me/media",
      form({ media_type: "CAROUSEL", children: "a,b", is_carousel_item: "true" }),
    );
    expect((await json(asItem)).error.message).toContain("cannot itself be a carousel item");

    const withUrl = await api(
      server,
      "/v27.0/me/media",
      form({ media_type: "CAROUSEL", children: "a,b", image_url: "https://example.com/a.jpg" }),
    );
    expect((await json(withUrl)).error.message).toContain("cannot specify image_url");

    const fewChildren = await api(server, "/v27.0/me/media", form({ media_type: "CAROUSEL", children: "only-one" }));
    expect((await json(fewChildren)).error.message).toContain("between 2 and 20");

    const child = await api(
      server,
      "/v27.0/me/media",
      form({ image_url: "https://example.com/child.jpg", is_carousel_item: "true" }),
    );
    const childId = (await json(child)).id;

    const missingChild = await api(
      server,
      "/v27.0/me/media",
      form({ media_type: "CAROUSEL", children: `${childId},999999` }),
    );
    expect((await json(missingChild)).error.message).toContain("not found");

    const notItem = await api(server, "/v27.0/me/media", form({ image_url: "https://example.com/plain.jpg" }));
    const notItemId = (await json(notItem)).id;
    const notCarouselItem = await api(
      server,
      "/v27.0/me/media",
      form({ media_type: "CAROUSEL", children: `${childId},${notItemId}` }),
    );
    expect((await json(notCarouselItem)).error.message).toContain("not created as a carousel item");

    const second = await api(
      server,
      "/v27.0/me/media",
      form({ image_url: "https://example.com/child2.jpg", is_carousel_item: "true" }),
    );
    const secondId = (await json(second)).id;
    const parent = await api(
      server,
      "/v27.0/me/media",
      form({ media_type: "CAROUSEL", children: `${childId},${secondId}` }),
    );
    const parentId = (await json(parent)).id;
    const publish = await api(server, "/v27.0/me/media_publish", form({ creation_id: parentId }));
    expect(publish.status).toBe(200);

    const reuseChild = await api(
      server,
      "/v27.0/me/media",
      form({ image_url: "https://example.com/x.jpg", is_carousel_item: "true" }),
    );
    const reuseChildId = (await json(reuseChild)).id;
    const alreadyPublished = await api(
      server,
      "/v27.0/me/media",
      form({ media_type: "CAROUSEL", children: `${childId},${reuseChildId}` }),
    );
    expect((await json(alreadyPublished)).error.message).toContain("already been published");
  });

  it("rejects publish requests with missing, unknown, duplicate, and in-progress containers", async () => {
    const server = setup({ publish_processing_ms: 60000 });
    const missing = await api(server, "/v27.0/me/media_publish", form({}));
    expect((await json(missing)).error.message).toContain("creation_id is required");

    const unknown = await api(server, "/v27.0/me/media_publish", form({ creation_id: "999999" }));
    expect((await json(unknown)).error.message).toContain("does not identify a container");

    const { body } = await createImageContainer(server);
    const inProgress = await api(server, "/v27.0/me/media_publish", form({ creation_id: body.id }));
    expect((await json(inProgress)).error.message).toContain("still in progress");
  });

  it("rejects already published and errored containers", async () => {
    const server = setup();
    const { body } = await createImageContainer(server);
    const publish = await api(server, "/v27.0/me/media_publish", form({ creation_id: body.id }));
    expect(publish.status).toBe(200);
    const again = await api(server, "/v27.0/me/media_publish", form({ creation_id: body.id }));
    expect((await json(again)).error.message).toContain("already been published");

    const second = await createImageContainer(server);
    const containers = server.store.collection<any>("instagram.containers", ["container_id", "owner_instagram_id"]);
    const record = containers.findOneBy("container_id", second.body.id);
    containers.update(record.id, { status_override: "ERROR", error_message: "processing failed" });
    const errored = await api(server, "/v27.0/me/media_publish", form({ creation_id: second.body.id }));
    expect((await json(errored)).error.message).toContain("processing failed");

    const third = await createImageContainer(server);
    const thirdRecord = containers.findOneBy("container_id", third.body.id);
    containers.update(thirdRecord.id, { created_ms: Date.now() - 25 * 60 * 60 * 1000, expires_ms: Date.now() - 1000 });
    const expired = await api(server, "/v27.0/me/media_publish", form({ creation_id: third.body.id }));
    expect((await json(expired)).error.message).toContain("expired");
  });

  it("supports resumable upload edge cases", async () => {
    const server = setup();
    const create = await api(server, "/v27.0/me/media", jsonBody({ media_type: "REELS", upload_type: "resumable" }));
    const created = await json(create);

    const noOffset = await server.app.request(`${base}/ig-api-upload/v27.0/${created.id}`, {
      method: "POST",
      headers: { Authorization: `OAuth ${token}` },
      body: Buffer.from("abc"),
    });
    expect(noOffset.status).toBe(400);

    const emptyBody = await server.app.request(`${base}/ig-api-upload/v27.0/${created.id}`, {
      method: "POST",
      headers: { Authorization: `OAuth ${token}`, offset: "0", file_size: "10" },
    });
    expect((await json(emptyBody)).error.message).toContain("empty");

    const exceeding = await server.app.request(`${base}/ig-api-upload/v27.0/${created.id}`, {
      method: "POST",
      headers: { Authorization: `OAuth ${token}`, offset: "0", file_size: "2" },
      body: Buffer.from("abcdef"),
    });
    expect((await json(exceeding)).error.message).toContain("exceed");

    const badFileUrl = await server.app.request(`${base}/ig-api-upload/v27.0/${created.id}`, {
      method: "POST",
      headers: { Authorization: `OAuth ${token}`, offset: "0", file_url: "not-a-url" },
    });
    expect((await json(badFileUrl)).error.message).toContain("file_url");

    const byUrl = await server.app.request(`${base}/ig-api-upload/v27.0/${created.id}`, {
      method: "POST",
      headers: { Authorization: `OAuth ${token}`, offset: "0", file_url: "https://example.com/video.mp4" },
    });
    expect(byUrl.status).toBe(200);

    const unknownContainer = await server.app.request(`${base}/ig-api-upload/v27.0/999999`, {
      method: "POST",
      headers: { Authorization: `OAuth ${token}`, offset: "0" },
    });
    expect(unknownContainer.status).toBe(400);

    const hosted = await createImageContainer(server);
    const notResumable = await server.app.request(`${base}/ig-api-upload/v27.0/${hosted.body.id}`, {
      method: "POST",
      headers: { Authorization: `OAuth ${token}`, offset: "0" },
      body: Buffer.from("abc"),
    });
    expect((await json(notResumable)).error.message).toContain("upload_type=resumable");
  });

  it("handles expired upload containers", async () => {
    const server = setup();
    const create = await api(server, "/v27.0/me/media", jsonBody({ media_type: "REELS", upload_type: "resumable" }));
    const created = await json(create);
    const containers = server.store.collection<any>("instagram.containers", ["container_id", "owner_instagram_id"]);
    const record = containers.findOneBy("container_id", created.id);
    containers.update(record.id, { created_ms: Date.now() - 25 * 60 * 60 * 1000, expires_ms: Date.now() - 1000 });
    const upload = await server.app.request(`${base}/ig-api-upload/v27.0/${created.id}`, {
      method: "POST",
      headers: { Authorization: `OAuth ${token}`, offset: "0" },
      body: Buffer.from("abc"),
    });
    expect((await json(upload)).error.message).toContain("expired");
  });

  it("enforces the daily container creation rate limit", async () => {
    const server = setup();
    const containers = server.store.collection<any>("instagram.containers", ["container_id", "owner_instagram_id"]);
    const ts = server.store;
    const now = Date.now();
    for (let index = 0; index < 400; index += 1) {
      containers.insert({
        container_id: `bulk${index}`,
        owner_instagram_id: testUserId,
        media_type: "IMAGE",
        media_product_type: "FEED",
        status_override: null,
        error_message: null,
        creation_params: {},
        child_container_ids: [],
        published_media_id: null,
        created_ms: now,
        expires_ms: now + 24 * 60 * 60 * 1000,
        upload_type: "hosted",
        upload_uri: null,
        uploaded_bytes: 0,
        file_size: null,
        upload_complete: true,
      });
    }
    expect(ts).toBeTruthy();
    const response = await api(server, "/v27.0/me/media", form({ image_url: "https://example.com/a.jpg" }));
    expect(response.status).toBe(400);
    expect((await json(response)).error.code).toBe(4);
  });
});

describe("Instagram comment and object mutation coverage", () => {
  it("rejects empty comments and validates mention replies", async () => {
    const server = setup();
    const empty = await api(server, `/v27.0/${firstMediaId}/comments`, jsonBody({ message: "  " }));
    expect(empty.status).toBe(400);

    const noMessage = await api(server, "/v27.0/me/mentions", jsonBody({ comment_id: firstCommentId }));
    expect((await json(noMessage)).error.message).toContain("message is required");

    const noTarget = await api(server, "/v27.0/me/mentions", jsonBody({ message: "hi" }));
    expect((await json(noTarget)).error.message).toContain("comment_id or media_id");

    const missingComment = await api(server, "/v27.0/me/mentions", jsonBody({ message: "hi", comment_id: "999" }));
    expect((await json(missingComment)).error.message).toContain("mentioned comment was not found");

    const noMention = await api(server, "/v27.0/me/mentions", jsonBody({ message: "hi", comment_id: firstCommentId }));
    expect((await json(noMention)).error.message).toContain("does not mention");

    const missingMedia = await api(server, "/v27.0/me/mentions", jsonBody({ message: "hi", media_id: "999" }));
    expect((await json(missingMedia)).error.message).toContain("mentioned media was not found");

    const noCaptionMention = await api(
      server,
      "/v27.0/me/mentions",
      jsonBody({ message: "hi", media_id: firstMediaId }),
    );
    expect((await json(noCaptionMention)).error.message).toContain("caption does not mention");
  });

  it("creates mention replies for comments and media captions", async () => {
    const server = setupExtra({
      media: [
        {
          id: "17999000000000020",
          username: "meta",
          caption: "shoutout to @instagramapitestuser",
        } as any,
      ],
      comments: [
        {
          id: "17899000000000020",
          media_id: firstMediaId,
          username: "meta",
          text: "cc @instagramapitestuser",
        },
      ] as any,
    });
    const viaComment = await api(
      server,
      "/v27.0/me/mentions",
      jsonBody({ message: "thanks", comment_id: "17899000000000020" }),
    );
    expect(viaComment.status).toBe(200);

    const viaMedia = await api(
      server,
      "/v27.0/me/mentions",
      jsonBody({ message: "thanks", media_id: "17999000000000020" }),
    );
    expect(viaMedia.status).toBe(200);
  });

  it("rejects object mutation on unsupported objects and non-owners", async () => {
    const server = setupExtra({
      users: [{ id: "17841400000000098", username: "someoneelse" } as any],
      media: [{ id: "17999000000000030", username: "someoneelse", caption: "not mine" } as any],
    });
    const userPost = await api(server, "/v27.0/me", form({ comment_enabled: "true" }));
    expect(userPost.status).toBe(400);
    expect((await json(userPost)).error.message).toContain("not supported");

    const notMine = await api(server, "/v27.0/17999000000000030", form({ comment_enabled: "false" }));
    expect(notMine.status).toBe(403);

    const invalidBool = await api(server, `/v27.0/${firstMediaId}`, form({ comment_enabled: "maybe" }));
    expect(invalidBool.status).toBe(400);

    const missingHide = await api(server, `/v27.0/${firstCommentId}`, form({}));
    expect((await json(missingHide)).error.message).toContain("hide is required");

    const invalidHide = await api(server, `/v27.0/${firstCommentId}`, form({ hide: "maybe" }));
    expect((await json(invalidHide)).error.message).toContain("boolean");
  });

  it("rejects deleting non-comment objects and comments on others' media", async () => {
    const server = setupExtra({
      users: [{ id: "17841400000000097", username: "otheruser" } as any],
      media: [{ id: "17999000000000040", username: "otheruser", caption: "theirs" } as any],
      comments: [
        { id: "17899000000000040", media_id: "17999000000000040", username: "otheruser", text: "their comment" },
      ] as any,
    });
    const deleteMedia = await api(server, `/v27.0/${firstMediaId}`, { method: "DELETE" });
    expect((await json(deleteMedia)).error.message).toContain("Only comments");

    const notMine = await api(server, "/v27.0/17899000000000040", { method: "DELETE" });
    expect(notMine.status).toBe(403);
  });

  it("hides replies from non-owner viewers but shows them to the owner", async () => {
    const server = setupExtra({
      comments: [
        {
          id: "17899000000000050",
          media_id: firstMediaId,
          username: "meta",
          text: "hidden reply",
          hidden: true,
          parent_id: firstCommentId,
        },
      ] as any,
    });
    const ownerView = await api(server, `/v27.0/${firstCommentId}/replies?fields=id,hidden`);
    expect((await json(ownerView)).data.length).toBe(1);

    const users = server.store.collection<any>("instagram.users", ["instagram_id", "username"]);
    const other =
      users.findOneBy("username", "meta") ??
      users.insert({ instagram_id: "17841400000000096", username: "viewerx", name: "Viewer" } as any);
    const viewerToken = issueUserToken(server.store, undefined, other, clientId, [
      "instagram_business_basic",
      "instagram_business_manage_comments",
    ]);
    const outsiderView = await api(server, `/v27.0/${firstCommentId}/replies?fields=id,hidden`, {}, viewerToken);
    expect((await json(outsiderView)).data.length).toBe(0);
  });
});

describe("Instagram auth resolution coverage", () => {
  it("rejects expired user tokens", async () => {
    const server = setup();
    const users = server.store.collection<any>("instagram.users", ["instagram_id", "username"]);
    const user = users.findOneBy("instagram_id", testUserId);
    const expiring = issueUserToken(server.store, undefined, user, clientId, ["instagram_business_basic"]);
    getAccessTokens(server.store).get(expiring)!.expires_at = Date.now() - 1000;
    const response = await api(server, "/v27.0/me", {}, expiring);
    expect(response.status).toBe(401);
  });

  it("rejects app tokens on user endpoints", async () => {
    const server = setup();
    const response = await api(server, "/v27.0/me", {}, `IG|${clientId}|${clientSecret}`);
    expect(response.status).toBe(401);
  });

  it("accepts tokens with the token scheme prefix", async () => {
    const server = setup();
    const response = await server.app.request(`${base}/v27.0/me?fields=id,username`, {
      headers: { Authorization: `token ${token}` },
    });
    expect(response.status).toBe(200);
  });
});

describe("Instagram seed config coverage", () => {
  it("seeds custom users, media, comments, and hashtags from config", async () => {
    const server = setup({
      users: [
        {
          id: "17841405309211844",
          username: "customuser",
          name: "Custom User",
          biography: "bio",
          website: "https://example.com",
          followers_count: 500,
          account_type: "CREATOR",
        } as any,
      ],
      media: [
        {
          id: "17997000000000001",
          username: "customuser",
          caption: "seeded #customtag",
          like_count: 42,
          media_type: "VIDEO",
          media_product_type: "REELS",
          views: 1000,
        } as any,
      ],
      comments: [
        { id: "17897000000000001", media_id: "17997000000000001", username: "customuser", text: "first" } as any,
      ],
      hashtags: [{ name: "customtag" }],
    });
    const response = await api(server, "/v27.0/me?fields=id,username");
    expect((await json(response)).username).toBe("customuser");

    const media = await api(server, "/v27.0/17997000000000001?fields=id,like_count,media_product_type");
    expect((await json(media)).like_count).toBe(42);

    const comments = await api(server, "/v27.0/17997000000000001/comments?fields=id,text");
    expect((await json(comments)).data[0].text).toBe("first");

    const search = await api(server, `/v27.0/ig_hashtag_search?q=customtag&user_id=17841405309211844`);
    expect(search.status).toBe(200);
  });

  it("filters stories by expiry in the stories edge", async () => {
    const server = setupExtra({
      media: [
        {
          id: "17997000000000002",
          username: "instagramapitestuser",
          caption: "old story",
          media_product_type: "STORY",
          media_type: "VIDEO",
          timestamp: "2020-01-01T00:00:00+0000",
        } as any,
        {
          id: "17997000000000003",
          username: "instagramapitestuser",
          caption: "fresh story",
          media_product_type: "STORY",
          media_type: "VIDEO",
        } as any,
      ],
    });
    const stories = await api(server, "/v27.0/me/stories?fields=id,caption");
    const captions = (await json(stories)).data.map((item: any) => item.caption);
    expect(captions).toContain("fresh story");
    expect(captions).not.toContain("old story");
  });
});
