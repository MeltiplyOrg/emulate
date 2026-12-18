import { describe, expect, it } from "vitest";
import { Hono, Store, WebhookDispatcher, authMiddleware, type AppEnv, type TokenMap } from "@emulators/core";
import { xPlugin, seedFromConfig } from "../index.js";

const base = "http://localhost:4000";
const token = "x_test_token";

function fixture() {
  const app = new Hono<AppEnv>();
  const store = new Store();
  const tokens: TokenMap = new Map();
  const fallback = { login: "testuser", id: 1, scopes: [] };
  app.use("*", authMiddleware(tokens, undefined, fallback));
  xPlugin.register(app, store, new WebhookDispatcher(), base, tokens);
  app.notFound((c) => xPlugin.formatError?.(new Error("Not Found"), c, 404) ?? c.text("Not Found", 404));
  xPlugin.seed?.(store, base);
  seedFromConfig(store, base, {
    users: [{ username: "alice", name: "Alice Example" }],
    oauth_clients: [
      { client_id: "client", client_secret: "secret", redirect_uris: ["http://client.example/callback"] },
    ],
  });

  function request(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);
    return app.request(`${base}${path}`, { ...init, headers });
  }

  function json(path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
    return request(path, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  function form(path: string, body: Record<string, string>, method = "POST") {
    return request(path, {
      method,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body).toString(),
    });
  }

  return { app, store, request, json, form };
}

async function createTweet(json: ReturnType<typeof fixture>["json"], text = "hello world") {
  const response = await json("/2/tweets", { text });
  expect(response.status).toBe(201);
  return (await response.json()) as any as { data: { id: string; text: string; edit_history_post_ids: string[] } };
}

describe("X users and authentication", () => {
  it("returns only default fields unless user.fields is requested", async () => {
    const { json } = fixture();
    const response = await json("/2/users/me?user.fields=created_at,description,public_metrics,verified");
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.data).toMatchObject({ id: "2244994945", username: "testuser", name: "Test User", verified: true });
    expect(body.data.public_metrics.followers_count).toBe(42);
    expect(body.data.created_at).toEqual(expect.any(String));

    const minimal = (await (await json("/2/users/me")).json()) as any;
    expect(minimal.data).toEqual({ id: "2244994945", name: "Test User", username: "testuser" });
  });

  it("returns an X problem response without a token", async () => {
    const { request } = fixture();
    const response = await request("/2/users/me", { headers: { Authorization: "" } });
    expect(response.status).toBe(401);
    expect((await response.json()) as any).toMatchObject({ status: 401, title: "Unauthorized", type: "about:blank" });
  });

  it("requires authentication on v2 and legacy API reads", async () => {
    const { request } = fixture();
    const v2 = await request("/2/tweets/search/recent?query=hello", { headers: { Authorization: "" } });
    expect(v2.status).toBe(401);
    const legacy = await request("/1.1/statuses/user_timeline.json", { headers: { Authorization: "" } });
    expect(legacy.status).toBe(401);
  });

  it("reaches static user batch, username batch, search, and trends routes", async () => {
    const { json } = fixture();
    const byIds = (await (await json("/2/users?ids=2244994945,2244994946")).json()) as any;
    expect(byIds.data).toHaveLength(2);
    const byNames = (await (await json("/2/users/by?usernames=testuser,dev")).json()) as any;
    expect(byNames.data.map((user: { username: string }) => user.username)).toEqual(["testuser", "dev"]);
    const search = (await (await json("/2/users/search?query=dev")).json()) as any;
    expect(search.data[0].username).toBe("dev");
    const trends = await json("/2/users/personalized_trends");
    expect(trends.status).toBe(200);
  });

  it("returns connection_status relative to the authenticated user", async () => {
    const { json } = fixture();
    expect((await json("/2/users/2244994945/following", { target_user_id: "dev" })).status).toBe(201);
    const response = await json("/2/users/by/username/dev?user.fields=connection_status");
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.data.connection_status).toContain("following");
  });

  it("completes OAuth2 authorization code flow with PKCE and rotates refresh tokens", async () => {
    const { form, json } = fixture();
    const verifier = "correct-horse-battery-staple";
    const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString(
      "base64url",
    );
    const callback = await form("/i/oauth2/authorize/callback", {
      user_id: "2244994945",
      redirect_uri: "http://client.example/callback",
      scope: "tweet.read tweet.write users.read offline.access",
      state: "state123",
      client_id: "client",
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    expect(callback.status).toBe(302);
    const target = new URL(callback.headers.get("Location")!);
    expect(target.searchParams.get("state")).toBe("state123");
    const code = target.searchParams.get("code")!;

    const bad = await form("/2/oauth2/token", {
      grant_type: "authorization_code",
      client_id: "client",
      client_secret: "secret",
      redirect_uri: "http://client.example/callback",
      code,
      code_verifier: "wrong",
    });
    expect(bad.status).toBe(400);

    const retry = await form("/i/oauth2/authorize/callback", {
      user_id: "2244994945",
      redirect_uri: "http://client.example/callback",
      scope: "tweet.read tweet.write users.read offline.access",
      client_id: "client",
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    const secondCode = new URL(retry.headers.get("Location")!).searchParams.get("code")!;
    const exchange = await form("/2/oauth2/token", {
      grant_type: "authorization_code",
      client_id: "client",
      client_secret: "secret",
      redirect_uri: "http://client.example/callback",
      code: secondCode,
      code_verifier: verifier,
    });
    expect(exchange.status).toBe(200);
    const issued = (await exchange.json()) as any;
    expect(issued).toMatchObject({
      token_type: "bearer",
      expires_in: 7200,
      scope: "tweet.read tweet.write users.read offline.access",
    });
    expect(issued.refresh_token).toEqual(expect.any(String));

    const refreshed = await form("/2/oauth2/token", {
      grant_type: "refresh_token",
      client_id: "client",
      client_secret: "secret",
      refresh_token: issued.refresh_token,
    });
    expect(refreshed.status).toBe(200);
    const rotated = (await refreshed.json()) as any;
    expect(rotated.access_token).not.toBe(issued.access_token);

    const oldRefresh = await form("/2/oauth2/token", {
      grant_type: "refresh_token",
      client_id: "client",
      client_secret: "secret",
      refresh_token: issued.refresh_token,
    });
    expect(oldRefresh.status).toBe(400);

    const jsonCallback = await form("/i/oauth2/authorize/callback", {
      user_id: "2244994945",
      redirect_uri: "http://client.example/callback",
      scope: "tweet.read users.read",
      client_id: "client",
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    const jsonCode = new URL(jsonCallback.headers.get("Location")!).searchParams.get("code")!;
    const jsonExchange = await json("/2/oauth2/token", {
      grant_type: "authorization_code",
      client_id: "client",
      client_secret: "secret",
      redirect_uri: "http://client.example/callback",
      code: jsonCode,
      code_verifier: verifier,
    });
    expect(jsonExchange.status).toBe(200);
  });

  it("rejects a mismatched OAuth2 redirect URI at the token exchange", async () => {
    const { form } = fixture();
    const callback = await form("/i/oauth2/authorize/callback", {
      user_id: "2244994945",
      redirect_uri: "http://client.example/callback",
      scope: "tweet.read",
      client_id: "client",
    });
    const code = new URL(callback.headers.get("Location")!).searchParams.get("code")!;
    const response = await form("/2/oauth2/token", {
      grant_type: "authorization_code",
      client_id: "client",
      client_secret: "secret",
      redirect_uri: "http://client.example/other",
      code,
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as any).error).toBe("invalid_grant");
  });

  it("accepts OAuth1 callback parameters from the authorization header", async () => {
    const { request, form } = fixture();
    const response = await request(`/oauth/request_token`, {
      method: "POST",
      headers: {
        Authorization:
          'OAuth oauth_consumer_key="x_consumer_key", oauth_signature_method="HMAC-SHA1", oauth_timestamp="1", oauth_nonce="n", oauth_version="1.0", oauth_callback="http%3A%2F%2Flocalhost%2Fcallback", oauth_signature="signed"',
      },
    });
    const requestParams = new URLSearchParams(await response.text());
    expect(requestParams.get("oauth_callback_confirmed")).toBe("true");
    const requestToken = requestParams.get("oauth_token")!;
    const callback = await form("/oauth/authorize/callback", {
      oauth_token: requestToken,
      user_id: "2244994945",
    });
    const verifier = new URL(callback.headers.get("location")!).searchParams.get("oauth_verifier")!;
    const access = await form("/oauth/access_token", {
      oauth_token: requestToken,
      oauth_verifier: verifier,
    });
    expect(access.status).toBe(200);
    expect(new URLSearchParams(await access.text()).get("screen_name")).toBe("testuser");
  });

  it("completes the OAuth1 three-legged flow and accepts the issued access token", async () => {
    const { form, request } = fixture();
    const requestToken = await form("/oauth/request_token", { oauth_callback: "http://client.example/oauth1" });
    expect(requestToken.status).toBe(200);
    const requestParams = new URLSearchParams(await requestToken.text());
    expect(requestParams.get("oauth_callback_confirmed")).toBe("true");

    const authorize = await form("/oauth/authorize/callback", {
      oauth_token: requestParams.get("oauth_token")!,
      user_id: "2244994945",
    });
    expect(authorize.status).toBe(302);
    const target = new URL(authorize.headers.get("Location")!);
    const access = await form("/oauth/access_token", {
      oauth_token: target.searchParams.get("oauth_token")!,
      oauth_verifier: target.searchParams.get("oauth_verifier")!,
    });
    expect(access.status).toBe(200);
    const accessParams = new URLSearchParams(await access.text());
    expect(accessParams.get("screen_name")).toBe("testuser");

    const oauth1Me = await request("/2/users/me", {
      headers: {
        Authorization: `OAuth oauth_token="${accessParams.get("oauth_token")}", oauth_consumer_key="x_consumer_key"`,
      },
    });
    expect(oauth1Me.status).toBe(200);
  });
});

describe("X posts", () => {
  it("creates, reads, edits, and deletes posts with X response shapes", async () => {
    const { json } = fixture();
    const created = await createTweet(json);
    expect(created.data.text).toBe("hello world");
    expect((created as any).errors).toBeUndefined();

    const fetched = await json(
      `/2/tweets/${created.data.id}?tweet.fields=author_id,created_at,public_metrics&expansions=author_id`,
    );
    expect(fetched.status).toBe(200);
    const body = (await fetched.json()) as any;
    expect(body.data).toMatchObject({
      id: created.data.id,
      text: "hello world",
      author_id: "2244994945",
      public_metrics: { like_count: 0, retweet_count: 0, reply_count: 0 },
    });
    expect(body.includes.users[0].username).toBe("testuser");
    const legacyHistory = (await (
      await json(`/2/tweets/${created.data.id}?tweet.fields=edit_history_tweet_ids`)
    ).json()) as any;
    expect(legacyHistory.data.edit_history_tweet_ids).toEqual([created.data.id]);
    const modernHistory = (await (
      await json(`/2/tweets/${created.data.id}?post.fields=edit_history_post_ids`)
    ).json()) as any;
    expect(modernHistory.data.edit_history_post_ids).toEqual([created.data.id]);

    const edited = await json(`/2/tweets/${created.data.id}`, { text: "edited hello" }, "PUT");
    expect(edited.status).toBe(200);
    const editedBody = (await edited.json()) as any;
    expect(editedBody.data.text).toBe("edited hello");
    const controls = (await (await json(`/2/tweets/${editedBody.data.id}?tweet.fields=edit_controls`)).json()) as any;
    expect(controls.data.edit_controls.edits_remaining).toBe(4);
    expect(controls.data.edit_controls.is_edit_eligible).toBe(true);
    const historyIncludes = (await (
      await json(
        `/2/tweets/${editedBody.data.id}?expansions=edit_history_tweet_ids&tweet.fields=edit_history_tweet_ids`,
      )
    ).json()) as any;
    expect(historyIncludes.includes.tweets).toHaveLength(1);
    expect(historyIncludes.includes.tweets[0]).toMatchObject({ id: created.data.id, text: "hello world" });
    const deleted = await json(`/2/tweets/${editedBody.data.id}`, undefined, "DELETE");
    expect(deleted.status).toBe(200);
    expect((await json(`/2/tweets/${editedBody.data.id}`)).status).toBe(404);
    expect((await json(`/2/tweets/${created.data.id}`)).status).toBe(404);
  });

  it("rejects empty, overlong, duplicate, and mutually exclusive posts", async () => {
    const { json } = fixture();
    expect((await json("/2/tweets", {})).status).toBe(400);
    expect((await json("/2/tweets", { text: "x".repeat(281) })).status).toBe(400);
    expect((await json("/2/tweets", { text: "汉".repeat(141) })).status).toBe(400);
    expect((await json("/2/tweets", { text: `${"\u{1F47E}".repeat(141)}` })).status).toBe(400);

    await createTweet(json, "duplicate text");
    const duplicate = await json("/2/tweets", { text: "duplicate text" });
    expect(duplicate.status).toBe(403);
    const duplicateBody = (await duplicate.json()) as any;
    expect(duplicateBody.detail).toContain("duplicate content");
    expect(duplicateBody.errors).toEqual([{ code: 187, message: "Status is a duplicate." }]);

    const first = await createTweet(json, "reference target");
    const invalid = await json("/2/tweets", {
      text: "invalid references",
      quote_tweet_id: first.data.id,
      reply: { in_reply_to_tweet_id: first.data.id },
    });
    expect(invalid.status).toBe(400);
  });

  it("supports replies, quotes, timelines, and recent search operators", async () => {
    const { json } = fixture();
    const original = await createTweet(json, "original #launch news");
    const reply = await json("/2/tweets", { text: "a reply", reply: { in_reply_to_tweet_id: original.data.id } });
    expect(reply.status).toBe(201);
    const quote = await json("/2/tweets", { text: "a quote", quote_tweet_id: original.data.id });
    expect(quote.status).toBe(201);

    const fetched = (await (await json(`/2/tweets/${original.data.id}?tweet.fields=public_metrics`)).json()) as any;
    expect(fetched.data.public_metrics.reply_count).toBe(1);
    expect(fetched.data.public_metrics.quote_count).toBe(1);

    const timeline = (await (
      await json("/2/users/2244994945/tweets?exclude=replies,retweets&tweet.fields=referenced_tweets")
    ).json()) as any;
    expect(timeline.data.some((post: { id: string }) => post.id === original.data.id)).toBe(true);
    expect(timeline.data.some((post: { text: string }) => post.text === "a reply")).toBe(false);

    const search = (await (
      await json("/2/tweets/search/recent?query=%23launch%20from:testuser&tweet.fields=entities")
    ).json()) as any;
    expect(search.meta.result_count).toBe(1);
    expect(search.data[0].entities.hashtags[0].tag).toBe("launch");
  });

  it("lists quote posts through the quote_tweets endpoint", async () => {
    const { json } = fixture();
    const original = await createTweet(json, `quote source ${Date.now()}`);
    const quote = await json("/2/tweets", { text: `quote response ${Date.now()}`, quote_tweet_id: original.data.id });
    expect(quote.status).toBe(201);
    const quoted = (await (await json(`/2/tweets/${original.data.id}/quote_tweets`)).json()) as any;
    expect(quoted.data.map((post: { id: string }) => post.id)).toContain(((await quote.json()) as any).data.id);
    const expanded = (await (
      await json(
        `/2/tweets/${original.data.id}/quote_tweets?expansions=author_id,referenced_tweets.id&tweet.fields=author_id,referenced_tweets&user.fields=public_metrics`,
      )
    ).json()) as any;
    expect(expanded.includes.users[0].username).toEqual(expect.any(String));
    expect(expanded.includes.tweets[0].referenced_tweets).toEqual(expect.any(Array));
    const unexpanded = (await (await json(`/2/tweets/${original.data.id}/quote_tweets`)).json()) as any;
    expect(unexpanded.includes).toBeUndefined();
  });

  it("likes, unlikes, retweets, unretweets, and bookmarks posts", async () => {
    const { json } = fixture();
    const created = await createTweet(json, "social target");
    const like = await json("/2/users/2244994945/likes", { tweet_id: created.data.id });
    expect(like.status).toBe(200);
    expect(((await like.json()) as any).data.liked).toBe(true);
    let fetched = (await (await json(`/2/tweets/${created.data.id}?tweet.fields=public_metrics`)).json()) as any;
    expect(fetched.data.public_metrics.like_count).toBe(1);

    const liked = (await (await json("/2/users/2244994945/liked_tweets")).json()) as any;
    expect(liked.data.some((post: { id: string }) => post.id === created.data.id)).toBe(true);
    expect((await json(`/2/users/2244994945/likes/${created.data.id}`, undefined, "DELETE")).status).toBe(200);
    fetched = (await (await json(`/2/tweets/${created.data.id}?tweet.fields=public_metrics`)).json()) as any;
    expect(fetched.data.public_metrics.like_count).toBe(0);

    expect((await json("/2/users/2244994945/retweets", { tweet_id: created.data.id })).status).toBe(200);
    fetched = (await (await json(`/2/tweets/${created.data.id}?tweet.fields=public_metrics`)).json()) as any;
    expect(fetched.data.public_metrics.retweet_count).toBe(1);
    const reposts = (await (await json(`/2/tweets/${created.data.id}/retweets`)).json()) as any;
    expect(reposts.data[0].referenced_tweets ?? reposts.data[0].referenced_posts ?? []).toEqual(expect.any(Array));
    const mine = (await (await json("/2/users/reposts_of_me")).json()) as any;
    expect(mine.data.length).toBeGreaterThan(0);
    expect((await json(`/2/users/2244994945/retweets/${created.data.id}`, undefined, "DELETE")).status).toBe(200);
    fetched = (await (await json(`/2/tweets/${created.data.id}?tweet.fields=public_metrics`)).json()) as any;
    expect(fetched.data.public_metrics.retweet_count).toBe(0);

    expect((await json("/2/users/2244994945/bookmarks", { tweet_id: created.data.id })).status).toBe(200);
    const bookmarks = (await (await json("/2/users/2244994945/bookmarks")).json()) as any;
    expect(bookmarks.data.some((post: { id: string }) => post.id === created.data.id)).toBe(true);
    expect((await json(`/2/users/2244994945/bookmarks/${created.data.id}`, undefined, "DELETE")).status).toBe(200);
  });

  it("creates drafts and publishes articles", async () => {
    const { json } = fixture();
    const draft = await json("/2/posts/drafts", { text: "draft text" });
    expect(draft.status).toBe(201);
    const drafts = (await (await json("/2/posts/drafts")).json()) as any;
    expect(drafts.data.some((row: { text: string }) => row.text === "draft text")).toBe(true);
    const draftId = ((await draft.json()) as any).data.id;
    expect((await json(`/2/posts/drafts/${draftId}`, undefined, "DELETE")).status).toBe(200);

    const article = await json("/2/articles/draft", {
      title: "Long form",
      content_state: {
        blocks: [
          { key: "title", text: "Long form", type: "header-one" },
          {
            key: "body",
            text: "A long article body",
            type: "unstyled",
            inline_style_ranges: [{ offset: 0, length: 6, style: "bold" }],
            entity_ranges: [],
          },
        ],
        entities: [],
      },
    });
    expect(article.status).toBe(201);
    const articleBody = (await article.json()) as any;
    const published = await json(`/2/articles/${articleBody.data.id}/publish`, {});
    expect(published.status).toBe(200);
    expect(((await published.json()) as any).data.post_id).toEqual(expect.any(String));

    const legacyShape = await json("/2/articles/draft", { title: "Legacy shape", text: "A compatibility body" });
    expect(legacyShape.status).toBe(201);
  });
});

describe("X media", () => {
  it("accepts a v2 simple multipart upload and alt text metadata", async () => {
    const { request, json } = fixture();
    const formData = new FormData();
    formData.set("media_category", "tweet_image");
    formData.set("media", new File([Buffer.from("png bytes")], "image.png", { type: "image/png" }));
    const response = await request("/2/media/upload", { method: "POST", body: formData });
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.data).toMatchObject({ size: 9, expires_after_secs: expect.any(Number) });
    expect(body.data.id).toEqual(expect.any(String));

    const metadata = await json("/2/media/metadata", {
      id: body.data.id,
      metadata: { alt_text: { text: "alt text" } },
    });
    expect(metadata.status).toBe(200);
  });

  it("runs the v2 chunked upload INIT, APPEND, FINALIZE, STATUS state machine", async () => {
    const { request, json } = fixture();
    const init = await json("/2/media/upload/initialize", {
      media_type: "video/mp4",
      total_bytes: 8,
      media_category: "tweet_video",
    });
    expect(init.status).toBe(200);
    const mediaId = ((await init.json()) as any).data.id;

    for (const [index, bytes] of [
      [0, "abcd"],
      [1, "efgh"],
    ] as const) {
      const formData = new FormData();
      formData.set("segment_index", String(index));
      formData.set("media", new File([Buffer.from(bytes)], "chunk.bin", { type: "application/octet-stream" }));
      const append = await request(`/2/media/upload/${mediaId}/append`, { method: "POST", body: formData });
      expect(append.status).toBe(200);
    }

    const finalize = await json(`/2/media/upload/${mediaId}/finalize`, {});
    expect(finalize.status).toBe(200);
    expect(((await finalize.json()) as any).data.processing_info.state).toBe("pending");

    await new Promise((resolve) => setTimeout(resolve, 1100));
    const status = await json(`/2/media/upload?command=STATUS&media_id=${mediaId}`);
    expect(((await status.json()) as any).data.processing_info.state).toBe("succeeded");
  });

  it("preserves endpoint-style multipart bytes when twitter-api-v2 omits a filename", async () => {
    const { request, json } = fixture();
    const binary = Buffer.from([0x21, 0xff, 0x00, 0xfa, 0x42]);
    const init = await json("/2/media/upload/initialize", {
      media_type: "image/png",
      total_bytes: binary.length,
      media_category: "tweet_image",
    });
    expect(init.status).toBe(200);
    const mediaId = ((await init.json()) as any).data.id;

    const boundary = "--------------------------012345678901234567890123";
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="segment_index"\r\n\r\n0\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="media"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      binary,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const append = await request(`/2/media/upload/${mediaId}/append`, {
      method: "POST",
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
      body,
    });
    expect(append.status).toBe(200);

    const finalize = await json(`/2/media/upload/${mediaId}/finalize`, {});
    expect(finalize.status).toBe(200);
    const media = await request(`/x-media/${mediaId}`);
    expect(Buffer.from(await media.arrayBuffer())).toEqual(binary);
  });

  it("supports the legacy v1.1 simple media upload shape", async () => {
    const { request } = fixture();
    const formData = new FormData();
    formData.set("media", new File([Buffer.from("image")], "image.png", { type: "image/png" }));
    const response = await request("/1.1/media/upload.json", { method: "POST", body: formData });
    expect(response.status).toBe(201);
    const body = (await response.json()) as any;
    expect(body.media_id_string).toEqual(expect.any(String));
    expect(body.media_id).toEqual(expect.any(Number));
    expect(body.image.image_type).toBe("image/png");
  });
});

describe("X social resources", () => {
  it("creates lists, manages members, and serves list timelines", async () => {
    const { json } = fixture();
    const list = await json("/2/lists", { name: "Builders", description: "People building", private: false });
    expect(list.status).toBe(201);
    const listId = ((await list.json()) as any).data.id;
    expect((await json(`/2/lists/${listId}/members`, { user_id: "2244994946" })).status).toBe(200);
    const members = (await (await json(`/2/lists/${listId}/members`)).json()) as any;
    expect(members.data[0].username).toBe("dev");
    const timeline = (await (await json(`/2/lists/${listId}/tweets`)).json()) as any;
    expect(timeline.data.length).toBeGreaterThan(0);
    expect((await json(`/2/lists/${listId}/members/2244994946`, undefined, "DELETE")).status).toBe(200);
  });

  it("sends direct messages in new and existing conversations", async () => {
    const { json } = fixture();
    const created = await json("/2/dm_conversations", {
      participant_ids: ["2244994945", "2244994946"],
      message: { text: "hello dm" },
    });
    expect(created.status).toBe(201);
    const ids = ((await created.json()) as any).data;
    expect(ids.dm_event_id).toEqual(expect.any(String));
    const events = (await (await json(`/2/dm_conversations/${ids.dm_conversation_id}/dm_events`)).json()) as any;
    expect(events.data[0].text).toBe("hello dm");
    const reply = await json(`/2/dm_conversations/${ids.dm_conversation_id}/messages`, { text: "second" });
    expect(reply.status).toBe(201);
  });

  it("supports legacy post creation, verification, likes, and timelines", async () => {
    const { form, json, request } = fixture();
    const created = await form("/1.1/statuses/update.json", { status: "legacy status" });
    expect(created.status).toBe(201);
    const body = (await created.json()) as any;
    expect(body.id_str).toEqual(expect.any(String));
    expect(body.created_at).toMatch(/\w{3} \w{3} \d{2} \d{2}:\d{2}:\d{2} \+0000 \d{4}/);

    const queryCreated = await request(
      `/1.1/statuses/update.json?status=${encodeURIComponent("legacy query status")}`,
      {
        method: "POST",
      },
    );
    expect(queryCreated.status).toBe(201);
    expect(((await queryCreated.json()) as any).text).toBe("legacy query status");

    const credentials = await json("/1.1/account/verify_credentials.json");
    expect(((await credentials.json()) as any).screen_name).toBe("testuser");
    const favorite = await form("/1.1/favorites/create.json", { id: body.id_str });
    expect(favorite.status).toBe(200);
    const timeline = await json("/1.1/statuses/user_timeline.json");
    expect(((await timeline.json()) as any).some((post: { id_str: string }) => post.id_str === body.id_str)).toBe(true);
  });

  it("supports legacy update_with_media and returns retweeted_status", async () => {
    const { request, form } = fixture();
    const formData = new FormData();
    formData.set("status", "legacy media post");
    formData.set("media", new File([Buffer.from("image")], "image.png", { type: "image/png" }));
    const created = await request("/1.1/statuses/update_with_media.json", { method: "POST", body: formData });
    expect(created.status).toBe(201);
    const body = (await created.json()) as any;
    expect(body.extended_entities.media[0].type).toBe("photo");

    const retweet = await form(`/1.1/statuses/retweet/${body.id_str}.json`, {});
    expect(retweet.status).toBe(201);
    const retweetBody = (await retweet.json()) as any;
    expect(retweetBody.id_str).not.toBe(body.id_str);
    expect(retweetBody.text).toBe(`RT @testuser: ${body.text}`);
    expect(retweetBody.retweeted_status.id_str).toBe(body.id_str);
  });

  it("returns X problem responses for unimplemented v2 endpoints", async () => {
    const { json } = fixture();
    const response = await json("/2/spaces/search?query=test");
    expect(response.status).toBe(404);
    expect((await response.json()) as any).toMatchObject({ status: 404, title: "Not Found Error" });
  });
});
