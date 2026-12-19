import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import threadsPlugin, {
  buildDefaultThreadsConfig,
  issueUserToken,
  seedFromConfig,
  type ThreadsSeedConfig,
} from "../index.js";

const base = "http://localhost:4020";
const token = "dev-token";
const testUserId = "17841405793187218";
const firstPostId = "18014300000000001";
const clientId = "threads-local-app";
const clientSecret = "threads-local-secret";
const redirectUri = "https://example.com/callback";

type Server = ReturnType<typeof setup>;

function setup(config?: ThreadsSeedConfig) {
  const server = createServer(threadsPlugin, { baseUrl: base });
  threadsPlugin.seed?.(server.store, base);
  if (config) seedFromConfig(server.store, base, config, server.webhooks);
  return server;
}

function setupExtra(extra: ThreadsSeedConfig) {
  const defaults = buildDefaultThreadsConfig();
  return setup({
    ...defaults,
    ...extra,
    users: [...(defaults.users ?? []), ...(extra.users ?? [])],
    posts: [...(defaults.posts ?? []), ...(extra.posts ?? [])],
    locations: [...(defaults.locations ?? []), ...(extra.locations ?? [])],
  } as ThreadsSeedConfig);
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

async function createTextPost(server: Server, text: string, extra: Record<string, string> = {}) {
  const create = await api(server, "/v1.0/me/threads", form({ media_type: "TEXT", text, ...extra }));
  expect(create.status).toBe(200);
  const created = await json(create);
  const publish = await api(server, "/v1.0/me/threads_publish", form({ creation_id: created.id }));
  expect(publish.status).toBe(200);
  return (await json(publish)).id as string;
}

describe("Threads control inspector coverage", () => {
  it("renders every inspector tab and exposes JSON state endpoints", async () => {
    const server = setup();
    for (const path of ["/_threads/media", "/_threads/oauth", "/_threads/webhooks"]) {
      const response = await api(server, path, {}, null);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
    }
    const state = await api(server, "/_threads/state", {}, null);
    const body = await json(state);
    expect(body.data.users.length).toBeGreaterThan(0);
    expect(body.data.oauth_clients[0].client_secret).toBe("[redacted]");

    const deliveries = await api(server, "/_threads/webhook-deliveries", {}, null);
    expect((await json(deliveries)).data).toEqual([]);
  });

  it("redirects browser reset requests back to the inspector", async () => {
    const server = setup();
    const reset = await server.app.request(`${base}/_threads/reset`, {
      method: "POST",
      headers: { Accept: "text/html" },
    });
    expect(reset.status).toBe(302);
    expect(reset.headers.get("location")).toBe("/_threads");
  });

  it("dispatches publish webhooks for configured subscriptions", async () => {
    const server = setup({
      webhooks: [{ url: "https://example.com/hook", events: ["publish"] }],
    });
    await createTextPost(server, "webhook test post");
    await new Promise((resolve) => setTimeout(resolve, 20));
    const deliveries = await api(server, "/_threads/webhook-deliveries", {}, null);
    const body = await json(deliveries);
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data[0].event).toBe("publish");
  });
});

describe("Threads OAuth coverage", () => {
  function authorizeUrl(extra: Record<string, string> = {}) {
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "threads_basic",
      ...extra,
    });
    return `/oauth/authorize?${params.toString()}`;
  }

  it("rejects unsupported response types, bad clients, and redirect problems", async () => {
    const server = setup();
    const badType = await server.app.request(`${base}${authorizeUrl({ response_type: "token" })}`);
    expect(badType.status).toBe(400);

    const badClient = await server.app.request(`${base}${authorizeUrl({ client_id: "nope" })}`);
    expect(badClient.status).toBe(400);
    expect(await badClient.text()).toContain("Invalid client_id");

    const noRedirect = await server.app.request(
      `${base}/oauth/authorize?client_id=${clientId}&response_type=code&scope=threads_basic`,
    );
    expect(noRedirect.status).toBe(400);

    const mismatched = await server.app.request(
      `${base}${authorizeUrl({ redirect_uri: "https://evil.example.com/x" })}`,
    );
    expect(mismatched.status).toBe(400);
  });

  it("requires threads_basic scope and rejects unknown scopes", async () => {
    const server = setup();
    const noScope = await server.app.request(`${base}${authorizeUrl({ scope: "" })}`);
    expect(noScope.status).toBe(400);

    const unknown = await server.app.request(`${base}${authorizeUrl({ scope: "threads_basic,nonsense" })}`);
    expect(unknown.status).toBe(400);
    expect(await unknown.text()).toContain("Unsupported scope");
  });

  it("rejects invalid user selections in the callback", async () => {
    const server = setup();
    const callback = await server.app.request(`${base}/oauth/authorize/callback`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: "threads_basic",
        user_id: "999999",
      }).toString(),
    });
    expect(callback.status).toBe(400);
  });

  async function authorizeAndGetCode(server: Server, scope = "threads_basic") {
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

  it("rejects bad secrets, unsupported grants, and unknown codes", async () => {
    const server = setup();
    const unsupported = await exchange(server, {
      grant_type: "password",
      client_id: clientId,
      client_secret: clientSecret,
    });
    expect(unsupported.status).toBe(400);

    const badSecret = await exchange(server, {
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: "wrong",
      redirect_uri: redirectUri,
      code: "x",
    });
    expect(badSecret.status).toBe(400);

    const unknownCode = await exchange(server, {
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code: "THCODE-unknown",
    });
    expect(unknownCode.status).toBe(400);

    const badClientCredentials = await exchange(server, {
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: "wrong",
    });
    expect(badClientCredentials.status).toBe(400);
  });

  it("rejects redirect mismatches and expired codes", async () => {
    const server = setup();
    const codeA = await authorizeAndGetCode(server);
    const mismatch = await exchange(server, {
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: "https://example.com/other",
      code: codeA,
    });
    expect(mismatch.status).toBe(400);

    const codeB = await authorizeAndGetCode(server);
    const pending = server.store.getData<Map<string, any>>("threads.oauth.pendingCodes")!;
    pending.get(codeB)!.created_at = Date.now() - 2 * 60 * 60 * 1000;
    const expired = await exchange(server, {
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code: codeB,
    });
    expect(expired.status).toBe(400);
  });

  it("rejects invalid input to long-lived exchange, refresh, and debug endpoints", async () => {
    const server = setup();
    const wrongGrant = await server.app.request(`${base}/access_token?grant_type=nope&access_token=x`);
    expect(wrongGrant.status).toBe(400);

    const unknownToken = await server.app.request(
      `${base}/access_token?grant_type=th_exchange_token&client_secret=${clientSecret}&access_token=unknown`,
    );
    expect(unknownToken.status).toBe(400);

    const users = server.store.collection<any>("threads.users", ["threads_id", "username"]);
    const user = users.findOneBy("threads_id", testUserId);
    const shortToken = issueUserToken(server.store, undefined, user, clientId, ["threads_basic"]);

    const badSecret = await server.app.request(
      `${base}/access_token?grant_type=th_exchange_token&client_secret=wrong&access_token=${shortToken}`,
    );
    expect(badSecret.status).toBe(400);

    const wrongRefreshGrant = await server.app.request(`${base}/refresh_access_token?grant_type=nope&access_token=x`);
    expect(wrongRefreshGrant.status).toBe(400);

    const refreshShort = await server.app.request(
      `${base}/refresh_access_token?grant_type=th_refresh_token&access_token=${shortToken}`,
    );
    expect(refreshShort.status).toBe(400);

    const missingInput = await server.app.request(`${base}/debug_token`);
    expect(missingInput.status).toBe(400);

    const invalidDebug = await server.app.request(`${base}/debug_token?input_token=nonsense`);
    const invalidBody = await json(invalidDebug);
    expect(invalidBody.data.is_valid).toBe(false);

    const validDebug = await server.app.request(`${base}/debug_token?input_token=${shortToken}`);
    const validBody = await json(validDebug);
    expect(validBody.data).toMatchObject({ is_valid: true, user_id: testUserId });
  });
});

describe("Threads publishing validation coverage", () => {
  it("rejects invalid container creation input combinations", async () => {
    const server = setup();
    const cases: Array<[Record<string, string>, string]> = [
      [{ media_type: "BOGUS", text: "hi" }, "media_type"],
      [{ media_type: "TEXT", text: "  " }, "text is required"],
      [{ media_type: "TEXT", text: "x".repeat(501) }, "500"],
      [{ media_type: "IMAGE", image_url: "not-a-url" }, "image_url"],
      [{ media_type: "VIDEO", video_url: "not-a-url" }, "video_url"],
      [{ media_type: "TEXT", text: "hi", link_attachment: "not-a-url" }, "link_attachment"],
      [{ media_type: "TEXT", text: "hi", alt_text: "x".repeat(1001) }, "alt_text"],
      [{ media_type: "TEXT", text: "hi", is_carousel_item: "true" }, "Carousel items"],
      [{ media_type: "TEXT", text: "hi", auto_publish_text: "maybe" }, "boolean"],
      [{ media_type: "IMAGE", image_url: "https://example.com/a.jpg", auto_publish_text: "true" }, "auto_publish_text"],
      [{ media_type: "TEXT", text: "hi", topic_tag: "has.period" }, "topic_tag"],
      [{ media_type: "TEXT", text: "hi", topic_tag: "has&ampersand" }, "topic_tag"],
      [{ media_type: "TEXT", text: "hi", reply_control: "nobody" }, "reply_control"],
      [{ media_type: "TEXT", text: "hi", reply_to_id: "999999" }, "reply_to_id"],
      [{ media_type: "TEXT", text: "hi", quote_post_id: "999999" }, "quote_post_id"],
      [
        { media_type: "TEXT", text: "hi", reply_to_id: firstPostId, quote_post_id: firstPostId },
        "both a reply and a quote",
      ],
      [{ media_type: "TEXT", text: "hi", location_id: "999999" }, "location_id"],
      [{ media_type: "TEXT", text: "hi", allowlisted_country_codes: "usa" }, "ISO 3166-1"],
      [{ media_type: "TEXT", text: "hi", is_ghost_post: "true", enable_reply_approvals: "true" }, "ghost posts"],
      [{ media_type: "CAROUSEL", children: "a,b", is_ghost_post: "true" }, "carousel"],
      [{ media_type: "TEXT", text: "hi", gif_attachment: "[1]" }, "gif_attachment"],
      [{ media_type: "TEXT", text: "hi", poll_attachment: "[1]" }, "poll_attachment"],
    ];
    for (const [params, expected] of cases) {
      const response = await api(server, "/v1.0/me/threads", form(params));
      expect(response.status).toBe(400);
      expect((await json(response)).error.message).toContain(expected);
    }
  });

  it("validates carousel child requirements", async () => {
    const server = setup();
    const fewChildren = await api(server, "/v1.0/me/threads", form({ media_type: "CAROUSEL", children: "onlyone" }));
    expect((await json(fewChildren)).error.message).toContain("between 2 and 20");

    const dupes = await api(server, "/v1.0/me/threads", form({ media_type: "CAROUSEL", children: "x,x" }));
    expect((await json(dupes)).error.message).toContain("duplicate");

    const missing = await api(server, "/v1.0/me/threads", form({ media_type: "CAROUSEL", children: "x,y" }));
    expect((await json(missing)).error.message).toContain("not found");

    const child = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "IMAGE", image_url: "https://example.com/c1.jpg", is_carousel_item: "true" }),
    );
    const childId = (await json(child)).id;

    const plain = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "IMAGE", image_url: "https://example.com/p.jpg" }),
    );
    const plainId = (await json(plain)).id;
    const notItem = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "CAROUSEL", children: `${childId},${plainId}` }),
    );
    expect((await json(notItem)).error.message).toContain("is_carousel_item=true");

    const second = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "IMAGE", image_url: "https://example.com/c2.jpg", is_carousel_item: "true" }),
    );
    const secondId = (await json(second)).id;
    const parent = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "CAROUSEL", children: `${childId},${secondId}` }),
    );
    expect(parent.status).toBe(200);
    const publish = await api(server, "/v1.0/me/threads_publish", form({ creation_id: (await json(parent)).id }));
    expect(publish.status).toBe(200);

    const reuseSecond = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "IMAGE", image_url: "https://example.com/c3.jpg", is_carousel_item: "true" }),
    );
    const reuseId = (await json(reuseSecond)).id;
    const reused = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "CAROUSEL", children: `${childId},${reuseId}` }),
    );
    expect((await json(reused)).error.message).toContain("cannot be reused");
  });

  it("rejects publish requests with missing, unknown, in-progress, and expired containers", async () => {
    const server = setup({ publish_processing_ms: 60000 });
    const missing = await api(server, "/v1.0/me/threads_publish", form({}));
    expect((await json(missing)).error.message).toContain("creation_id is required");

    const unknown = await api(server, "/v1.0/me/threads_publish", form({ creation_id: "999" }));
    expect((await json(unknown)).error.message).toContain("must identify");

    const create = await api(server, "/v1.0/me/threads", form({ media_type: "TEXT", text: "pending" }));
    const created = await json(create);
    const inProgress = await api(server, "/v1.0/me/threads_publish", form({ creation_id: created.id }));
    expect((await json(inProgress)).error.message).toContain("still being processed");

    const containers = server.store.collection<any>("threads.containers", ["container_id", "owner_threads_id"]);
    const record = containers.findOneBy("container_id", created.id);
    containers.update(record.id, { status_override: "ERROR", error_message: "boom" });
    const errored = await api(server, "/v1.0/me/threads_publish", form({ creation_id: created.id }));
    expect((await json(errored)).error.message).toContain("boom");

    containers.update(record.id, { status_override: null, error_message: null, expires_ms: Date.now() - 1000 });
    const expired = await api(server, "/v1.0/me/threads_publish", form({ creation_id: created.id }));
    expect((await json(expired)).error.message).toContain("expired");
  });

  it("rejects creation and publishing for other users", async () => {
    const server = setup();
    const create = await api(server, "/v1.0/17841400000000001/threads", form({ media_type: "TEXT", text: "hi" }));
    expect(create.status).toBe(403);
    const publish = await api(server, "/v1.0/17841400000000001/threads_publish", form({ creation_id: "x" }));
    expect(publish.status).toBe(403);
    const limit = await api(server, "/v1.0/17841400000000001/threads_publishing_limit");
    expect(limit.status).toBe(403);
    const missingUser = await api(server, "/v1.0/999999999/threads", form({ media_type: "TEXT", text: "hi" }));
    expect(missingUser.status).toBe(404);
  });

  it("supports valid optional attachments and topic tags", async () => {
    const server = setup();
    const gif = await api(
      server,
      "/v1.0/me/threads",
      form({
        media_type: "TEXT",
        text: "gif post",
        gif_attachment: JSON.stringify({ gif_id: "abc", provider: "giphy" }),
      }),
    );
    expect(gif.status).toBe(200);

    const poll = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "TEXT", text: "poll post", poll_attachment: JSON.stringify({ options: ["a", "b"] }) }),
    );
    expect(poll.status).toBe(200);

    const tagged = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "TEXT", text: "tagged", topic_tag: "validtag" }),
    );
    expect(tagged.status).toBe(200);

    const located = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "TEXT", text: "located", location_id: "106000000000001" }),
    );
    expect(located.status).toBe(200);

    const allowlisted = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "TEXT", text: "geo", allowlisted_country_codes: "US,VN" }),
    );
    expect(allowlisted.status).toBe(200);

    for (const control of [
      "everyone",
      "accounts_you_follow",
      "mentioned_only",
      "parent_post_author_only",
      "followers_only",
    ]) {
      const response = await api(
        server,
        "/v1.0/me/threads",
        form({ media_type: "TEXT", text: `rc ${control}`, reply_control: control }),
      );
      expect(response.status).toBe(200);
    }
  });
});

describe("Threads discovery and insights coverage", () => {
  it("validates keyword search parameters", async () => {
    const server = setup();
    const noQuery = await api(server, "/v1.0/keyword_search");
    expect((await json(noQuery)).error.message).toContain("q is required");

    const badType = await api(server, "/v1.0/keyword_search?q=test&search_type=BAD");
    expect((await json(badType)).error.message).toContain("search_type");

    const badMode = await api(server, "/v1.0/keyword_search?q=test&search_mode=BAD");
    expect((await json(badMode)).error.message).toContain("search_mode");

    const badMediaType = await api(server, "/v1.0/keyword_search?q=test&media_type=CAROUSEL");
    expect((await json(badMediaType)).error.message).toContain("media_type");

    const recent = await api(
      server,
      "/v1.0/keyword_search?q=emulation&search_type=RECENT&search_mode=TAG&media_type=TEXT",
    );
    expect(recent.status).toBe(200);
  });

  it("validates since and until on listing endpoints", async () => {
    const server = setup();
    const badSince = await api(server, "/v1.0/keyword_search?q=test&since=not-a-date");
    expect((await json(badSince)).error.message).toContain("since is not a valid");

    const badUntil = await api(server, "/v1.0/keyword_search?q=test&until=not-a-date");
    expect((await json(badUntil)).error.message).toContain("until is not a valid");

    const earlySince = await api(server, "/v1.0/keyword_search?q=test&since=2020-01-01T00:00:00Z");
    expect((await json(earlySince)).error.message).toContain("launch");

    const inverted = await api(
      server,
      "/v1.0/keyword_search?q=test&since=2026-01-01T00:00:00Z&until=2025-01-01T00:00:00Z",
    );
    expect((await json(inverted)).error.message).toContain("before until");

    const futureUntil = await api(server, "/v1.0/keyword_search?q=test&until=2999-01-01T00:00:00Z");
    expect((await json(futureUntil)).error.message).toContain("current time");
  });

  it("validates location search input and sorts by distance", async () => {
    const server = setup();
    const empty = await api(server, "/v1.0/location_search");
    expect((await json(empty)).error.message).toContain("Provide q");

    const latOnly = await api(server, "/v1.0/location_search?q=x&latitude=10");
    expect((await json(latOnly)).error.message).toContain("together");

    const nonNumeric = await api(server, "/v1.0/location_search?latitude=abc&longitude=def");
    expect((await json(nonNumeric)).error.message).toContain("numeric");

    const sorted = await api(server, "/v1.0/location_search?latitude=10.8&longitude=106.6");
    const body = await json(sorted);
    expect(body.data[0].name).toBe("Ho Chi Minh City");

    const invalidField = await api(server, "/v1.0/location_search?q=meta&fields=id,bogus");
    expect(invalidField.status).toBe(400);

    const limited = await api(server, "/v1.0/location_search?q=a&limit=1");
    expect((await json(limited)).data).toHaveLength(1);
  });

  it("validates profile lookup and posts input", async () => {
    const server = setup();
    const missingUsername = await api(server, "/v1.0/profile_lookup");
    expect((await json(missingUsername)).error.message).toContain("username is required");

    const unknown = await api(server, "/v1.0/profile_lookup?username=nobody");
    expect(unknown.status).toBe(404);

    const missingPosts = await api(server, "/v1.0/profile_posts");
    expect((await json(missingPosts)).error.message).toContain("username is required");

    const unknownPosts = await api(server, "/v1.0/profile_posts?username=nobody");
    expect(unknownPosts.status).toBe(404);
  });

  it("validates user and media insights input", async () => {
    const server = setup();
    const noMetric = await api(server, "/v1.0/me/threads_insights");
    expect((await json(noMetric)).error.message).toContain("metric is required");

    const badMetric = await api(server, "/v1.0/me/threads_insights?metric=bogus");
    expect((await json(badMetric)).error.message).toContain("Invalid metric");

    const earlySince = await api(server, "/v1.0/me/threads_insights?metric=views&since=2020-01-01T00:00:00Z");
    expect((await json(earlySince)).error.message).toContain("April 13, 2024");

    const badBreakdown = await api(server, "/v1.0/me/threads_insights?metric=follower_demographics&breakdown=planet");
    expect((await json(badBreakdown)).error.message).toContain("breakdown");

    const other = await api(server, "/v1.0/17841400000000001/threads_insights?metric=views");
    expect(other.status).toBe(403);

    const missingUserInsights = await api(server, "/v1.0/999999999/threads_insights?metric=views");
    expect(missingUserInsights.status).toBe(404);

    const mediaNoMetric = await api(server, `/v1.0/${firstPostId}/insights`);
    expect((await json(mediaNoMetric)).error.message).toContain("metric is required");

    const mediaBadMetric = await api(server, `/v1.0/${firstPostId}/insights?metric=bogus`);
    expect((await json(mediaBadMetric)).error.message).toContain("Invalid metric");

    const missingMedia = await api(server, "/v1.0/999999999/insights?metric=views");
    expect(missingMedia.status).toBe(404);
  });

  it("returns follower demographics breakdowns for high-follower profiles", async () => {
    const server = setup();
    for (const breakdown of ["country", "city", "age", "gender"]) {
      const response = await api(
        server,
        `/v1.0/me/threads_insights?metric=follower_demographics&breakdown=${breakdown}`,
      );
      expect(response.status).toBe(200);
    }
    const demographics = await api(server, "/v1.0/me/threads_insights?metric=follower_demographics");
    const body = await json(demographics);
    expect(body.data[0].total_value.value).toEqual({ VN: 61, US: 19, JP: 8 });

    const clicks = await api(
      server,
      "/v1.0/me/threads_insights?metric=clicks,views,likes,reposts,quotes,followers_count,replies",
    );
    expect(clicks.status).toBe(200);
    const clicksBody = await json(clicks);
    expect(clicksBody.data.map((item: any) => item.name)).toEqual([
      "clicks",
      "views",
      "likes",
      "reposts",
      "quotes",
      "followers_count",
      "replies",
    ]);
  });

  it("validates oEmbed input and resolves posts and profiles", async () => {
    const server = setup();
    const noUrl = await api(server, "/v1.0/oembed");
    expect((await json(noUrl)).error.message).toContain("url is required");

    const badWidth = await api(
      server,
      `/v1.0/oembed?url=${encodeURIComponent("https://www.threads.com/@meta")}&maxwidth=100`,
    );
    expect((await json(badWidth)).error.message).toContain("maxwidth");

    const badTheme = await api(
      server,
      `/v1.0/oembed?url=${encodeURIComponent("https://www.threads.com/@meta")}&theme=neon`,
    );
    expect((await json(badTheme)).error.message).toContain("theme");

    const unknownPost = await api(
      server,
      `/v1.0/oembed?url=${encodeURIComponent("https://www.threads.com/@meta/post/unknownshortcode")}`,
    );
    expect(unknownPost.status).toBe(404);

    const unsupported = await api(server, `/v1.0/oembed?url=${encodeURIComponent("https://example.com/random")}`);
    expect((await json(unsupported)).error.message).toContain("not a supported");

    const unknownProfile = await api(
      server,
      `/v1.0/oembed?url=${encodeURIComponent("https://www.threads.com/@ghost")}`,
    );
    expect(unknownProfile.status).toBe(404);

    const profile = await api(server, `/v1.0/oembed?url=${encodeURIComponent("https://www.threads.com/@meta")}`);
    expect(profile.status).toBe(200);
    const profileBody = await json(profile);
    expect(profileBody.provider_name).toBe("Threads");

    const shortPost = await api(
      server,
      `/v1.0/oembed?url=${encodeURIComponent("https://www.threads.com/t/localthread")}`,
    );
    expect(shortPost.status).toBe(200);

    const darkTheme = await api(
      server,
      `/v1.0/oembed?url=${encodeURIComponent("https://www.threads.com/@threadsapitestuser/post/localthread")}&theme=dark`,
    );
    expect(darkTheme.status).toBe(200);
    expect((await json(darkTheme)).html).toContain('data-theme="dark"');
  });
});

describe("Threads replies, mentions, ghost posts, and moderation coverage", () => {
  it("lists mentions for the authenticated user", async () => {
    const server = setupExtra({
      posts: [
        {
          id: "18014300000000010",
          username: "meta",
          media_type: "TEXT_POST",
          text: "hi @threadsapitestuser",
        } as any,
      ],
    });
    const mentions = await api(server, "/v1.0/me/mentions?fields=id,text");
    const body = await json(mentions);
    expect(body.data[0].id).toBe("18014300000000010");

    const missingUser = await api(server, "/v1.0/999999999/mentions");
    expect(missingUser.status).toBe(404);
  });

  it("lists only owned ghost posts", async () => {
    const server = setup();
    const create = await api(
      server,
      "/v1.0/me/threads",
      form({ media_type: "TEXT", text: "ghost", is_ghost_post: "true" }),
    );
    const created = await json(create);
    const publish = await api(server, "/v1.0/me/threads_publish", form({ creation_id: created.id }));
    expect(publish.status).toBe(200);

    const ghosts = await api(server, "/v1.0/me/ghost_posts?fields=id,text");
    expect((await json(ghosts)).data).toHaveLength(1);

    const other = await api(server, "/v1.0/17841400000000001/ghost_posts");
    expect(other.status).toBe(403);
  });

  it("rejects replies listing for other users", async () => {
    const server = setup();
    const other = await api(server, "/v1.0/17841400000000001/replies");
    expect(other.status).toBe(403);
    const missing = await api(server, "/v1.0/999999999/replies");
    expect(missing.status).toBe(404);
  });

  it("validates pending reply filters and ownership", async () => {
    const server = setup();
    const badStatus = await api(server, `/v1.0/${firstPostId}/pending_replies?approval_status=bogus`);
    expect((await json(badStatus)).error.message).toContain("approval_status");

    const missingMedia = await api(server, "/v1.0/999999999/pending_replies");
    expect(missingMedia.status).toBe(404);

    const notOwned = await api(server, "/v1.0/18014300000000002/pending_replies");
    expect(notOwned.status).toBe(403);
  });

  it("validates manage_reply and manage_pending_reply input", async () => {
    const server = setup();
    const notReply = await api(server, `/v1.0/${firstPostId}/manage_reply`, form({ hide: "true" }));
    expect((await json(notReply)).error.message).toContain("requires a Threads reply ID");

    const replyId = await createTextPost(server, "a reply", { reply_to_id: firstPostId });

    const missingHide = await api(server, `/v1.0/${replyId}/manage_reply`, form({}));
    expect((await json(missingHide)).error.message).toContain("hide is required");

    const notPendingReply = await api(server, `/v1.0/${firstPostId}/manage_pending_reply`, form({ approve: "true" }));
    expect((await json(notPendingReply)).error.message).toContain("requires a Threads reply ID");

    const missingApprove = await api(server, `/v1.0/${replyId}/manage_pending_reply`, form({}));
    expect((await json(missingApprove)).error.message).toContain("approve is required");

    const missingMedia = await api(server, "/v1.0/999999999/manage_reply", form({ hide: "true" }));
    expect(missingMedia.status).toBe(404);
  });

  it("rejects moderation of replies on posts owned by others", async () => {
    const server = setupExtra({
      posts: [
        {
          id: "18014300000000011",
          username: "meta",
          media_type: "TEXT_POST",
          text: "meta parent",
        } as any,
        {
          id: "18014300000000012",
          username: "meta",
          media_type: "TEXT_POST",
          text: "meta reply",
          replied_to_id: "18014300000000011",
          is_reply: true,
        } as any,
      ],
    });
    const response = await api(server, "/v1.0/18014300000000012/manage_reply", form({ hide: "true" }));
    expect(response.status).toBe(403);

    const pending = await api(server, "/v1.0/18014300000000012/manage_pending_reply", form({ approve: "true" }));
    expect(pending.status).toBe(403);
  });

  it("rejects deleting posts owned by other users", async () => {
    const server = setup();
    const response = await api(server, "/v1.0/18014300000000002", { method: "DELETE" });
    expect(response.status).toBe(403);

    const missing = await api(server, "/v1.0/999999999", { method: "DELETE" });
    expect(missing.status).toBe(404);
  });

  it("rejects conversation and replies for unknown media", async () => {
    const server = setup();
    const conversation = await api(server, "/v1.0/999999999/conversation");
    expect(conversation.status).toBe(404);
    const repost = await api(server, "/v1.0/999999999/repost", form({}));
    expect(repost.status).toBe(404);
  });
});

describe("Threads object read coverage", () => {
  it("reads media, container, and location objects with field filtering", async () => {
    const server = setup();
    const media = await api(server, `/v1.0/${firstPostId}?fields=id,text,shortcode`);
    expect(media.status).toBe(200);

    const invalidMedia = await api(server, `/v1.0/${firstPostId}?fields=id,bogus`);
    expect(invalidMedia.status).toBe(400);

    const location = await api(server, "/v1.0/106000000000001?fields=id,name,city");
    expect((await json(location)).name).toBe("Meta HQ");

    const missing = await api(server, "/v1.0/999999999");
    expect(missing.status).toBe(404);

    const create = await api(server, "/v1.0/me/threads", form({ media_type: "TEXT", text: "container read" }));
    const containerId = (await json(create)).id;
    const container = await api(server, `/v1.0/${containerId}?fields=id,status`);
    expect(container.status).toBe(200);

    const invalidContainer = await api(server, `/v1.0/${containerId}?fields=id,bogus`);
    expect(invalidContainer.status).toBe(400);
  });

  it("rejects unknown tokens in strict mode for reads", async () => {
    const server = setup({ strict_scopes: true });
    const response = await api(server, `/v1.0/${firstPostId}`);
    expect(response.status).toBe(401);
  });

  it("rejects expired tokens", async () => {
    const server = setup();
    const users = server.store.collection<any>("threads.users", ["threads_id", "username"]);
    const user = users.findOneBy("threads_id", testUserId);
    const expiring = issueUserToken(server.store, undefined, user, clientId, ["threads_basic"]);
    server.store.getData<Map<string, any>>("threads.oauth.accessTokens")!.get(expiring)!.expires_at = Date.now() - 1000;
    const response = await api(server, "/v1.0/me", {}, expiring);
    expect(response.status).toBe(401);
  });
});
