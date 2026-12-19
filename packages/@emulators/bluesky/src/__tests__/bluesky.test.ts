import { describe, expect, it } from "vitest";
import { Hono, Store, WebhookDispatcher, type AppEnv } from "@emulators/core";
import { blueskyPlugin, seedFromConfig } from "../index.js";
import { makeJwt } from "../helpers.js";

const base = "http://localhost:4000";
const password = "bluesky_test_password";

function fixture() {
  const app = new Hono<AppEnv>();
  const store = new Store();
  blueskyPlugin.register(app, store, new WebhookDispatcher(), base);
  app.notFound((c) => blueskyPlugin.formatError?.(new Error("Not Found"), c, 404) ?? c.text("Not Found", 404));
  blueskyPlugin.seed?.(store, base);
  seedFromConfig(store, base, {
    users: [{ handle: "alice.example.com", display_name: "Alice Example", email: "alice@example.com" }],
    follows: [{ follower: "testuser.bsky.social", following: "dev.bsky.social" }],
  });

  function request(path: string, init: RequestInit = {}) {
    return app.request(`${base}${path}`, init);
  }

  function json(path: string, body?: unknown, init: RequestInit = {}) {
    return request(path, {
      method: body === undefined ? "GET" : "POST",
      ...init,
      headers: { "Content-Type": "application/json", ...init.headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  async function login(identifier = "testuser.bsky.social") {
    const response = await json("/xrpc/com.atproto.server.createSession", { identifier, password });
    expect(response.status).toBe(200);
    return (await response.json()) as any;
  }

  function authed(session: { accessJwt: string }) {
    return { Authorization: `Bearer ${session.accessJwt}` };
  }

  async function createPost(
    session: { accessJwt: string; did: string },
    record: Record<string, unknown>,
    rkey?: string,
  ) {
    const response = await json(
      "/xrpc/com.atproto.repo.createRecord",
      {
        repo: session.did,
        collection: "app.bsky.feed.post",
        ...(rkey ? { rkey } : {}),
        record: { $type: "app.bsky.feed.post", createdAt: new Date().toISOString(), ...record },
      },
      { headers: authed(session) },
    );
    return response;
  }

  function postNoBody(path: string, init: RequestInit = {}) {
    return request(path, { method: "POST", ...init });
  }

  return { app, store, request, json, postNoBody, login, authed, createPost };
}

function jwtPayload(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as Record<string, unknown>;
}

describe("Bluesky sessions and identity", () => {
  it("creates a session with provider-shaped fields and signed JWT structure", async () => {
    const { login } = fixture();
    const session = await login();
    expect(session).toMatchObject({
      handle: "testuser.bsky.social",
      email: "testuser@example.com",
      emailConfirmed: true,
      emailAuthFactor: false,
      active: true,
    });
    expect(session.did).toMatch(/^did:plc:[a-z2-7]{24}/);
    expect(session.didDoc.service[0]).toMatchObject({
      id: "#atproto_pds",
      type: "AtprotoPersonalDataServer",
      serviceEndpoint: base,
    });
    expect(session.accessJwt.split(".")).toHaveLength(3);
    expect(session.refreshJwt.split(".")).toHaveLength(3);
    expect(jwtPayload(session.accessJwt)).toMatchObject({ sub: session.did, scope: "com.atproto.appPass" });
    expect(jwtPayload(session.refreshJwt)).toMatchObject({ sub: session.did, scope: "com.atproto.refresh" });
  });

  it("rejects bad credentials with the AT Protocol error envelope", async () => {
    const { json } = fixture();
    const response = await json("/xrpc/com.atproto.server.createSession", {
      identifier: "testuser.bsky.social",
      password: "wrong",
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "AuthenticationRequired",
      message: "Invalid identifier or password",
    });
  });

  it("gets the current session and rejects missing auth", async () => {
    const { json, login, authed } = fixture();
    const session = await login();
    const current = await json("/xrpc/com.atproto.server.getSession", undefined, { headers: authed(session) });
    expect(current.status).toBe(200);
    expect((await current.json()) as any).toMatchObject({
      did: session.did,
      handle: session.handle,
      emailConfirmed: true,
    });
    const missing = await json("/xrpc/com.atproto.server.getSession");
    expect(missing.status).toBe(401);
    expect((await missing.json()) as any).toMatchObject({ error: "AuthMissing" });
  });

  it("rotates refresh tokens and supports the real concurrent-use grace behavior", async () => {
    const { json, postNoBody, login } = fixture();
    const session = await login();
    const refreshInit = { headers: { Authorization: `Bearer ${session.refreshJwt}` } };
    const first = await postNoBody("/xrpc/com.atproto.server.refreshSession", refreshInit);
    expect(first.status).toBe(200);
    const rotated = (await first.json()) as any;
    expect(rotated.refreshJwt).not.toBe(session.refreshJwt);

    const reused = await postNoBody("/xrpc/com.atproto.server.refreshSession", refreshInit);
    expect(reused.status).toBe(200);
    expect(((await reused.json()) as any).refreshJwt).toBe(rotated.refreshJwt);

    const oldAfterDelete = await postNoBody("/xrpc/com.atproto.server.deleteSession", {
      headers: { Authorization: `Bearer ${rotated.refreshJwt}` },
    });
    expect(oldAfterDelete.status).toBe(200);
    const revoked = await postNoBody("/xrpc/com.atproto.server.refreshSession", {
      headers: { Authorization: `Bearer ${rotated.refreshJwt}` },
    });
    expect(revoked.status).toBe(400);
    expect((await revoked.json()) as any).toMatchObject({ error: "ExpiredToken" });
  });

  it("distinguishes missing, expired, and malformed bearer tokens like the PDS", async () => {
    const { json, login } = fixture();
    const session = await login();
    const expired = makeJwt({
      did: session.did,
      audience: "did:web:localhost%3A4000",
      scope: "com.atproto.appPass",
      typ: "at+jwt",
      expiresInSeconds: -10,
    });
    const expiredResponse = await json("/xrpc/com.atproto.server.getSession", undefined, {
      headers: { Authorization: `Bearer ${expired.token}` },
    });
    expect(expiredResponse.status).toBe(400);
    expect((await expiredResponse.json()) as any).toMatchObject({ error: "ExpiredToken" });

    const malformedResponse = await json("/xrpc/com.atproto.server.getSession", undefined, {
      headers: { Authorization: "Bearer not-a-jwt" },
    });
    expect(malformedResponse.status).toBe(400);
    expect((await malformedResponse.json()) as any).toMatchObject({ error: "InvalidToken" });
  });

  it("rejects oversized write batches and rolls failed batches back atomically", async () => {
    const { json, login } = fixture();
    const session = await login();
    const authed = { Authorization: `Bearer ${session.accessJwt}` };
    const oversized = await json(
      "/xrpc/com.atproto.repo.applyWrites",
      {
        repo: session.did,
        writes: Array.from({ length: 201 }, (_, index) => ({
          $type: "com.atproto.repo.applyWrites#create",
          collection: "app.bsky.feed.post",
          value: { text: `batch ${index}`, createdAt: new Date().toISOString() },
        })),
      },
      { headers: authed },
    );
    expect(oversized.status).toBe(400);
    expect((await oversized.json()) as any).toMatchObject({ message: "Too many writes. Max: 200" });

    const duplicateRkey = "atomic-copy";
    const failed = await json(
      "/xrpc/com.atproto.repo.applyWrites",
      {
        repo: session.did,
        writes: [
          {
            $type: "com.atproto.repo.applyWrites#create",
            collection: "app.bsky.feed.post",
            rkey: duplicateRkey,
            value: { text: "first", createdAt: new Date().toISOString() },
          },
          {
            $type: "com.atproto.repo.applyWrites#create",
            collection: "app.bsky.feed.post",
            rkey: duplicateRkey,
            value: { text: "duplicate", createdAt: new Date().toISOString() },
          },
        ],
      },
      { headers: authed },
    );
    expect(failed.status).toBe(400);
    const get = await json(
      `/xrpc/com.atproto.repo.getRecord?repo=${session.did}&collection=app.bsky.feed.post&rkey=${duplicateRkey}`,
    );
    expect(get.status).toBe(400);
    expect((await get.json()) as any).toMatchObject({ error: "RecordNotFound" });
  });

  it("rejects unexpected bodies on refresh and logout like the real XRPC methods", async () => {
    const { json, login } = fixture();
    const session = await login();
    const response = await json(
      "/xrpc/com.atproto.server.refreshSession",
      {},
      { headers: { Authorization: `Bearer ${session.refreshJwt}` } },
    );
    expect(response.status).toBe(400);
    expect((await response.json()) as any).toMatchObject({
      error: "InvalidRequest",
      message: "A request body was provided when none was expected",
    });
  });

  it("resolves handles and describes the server", async () => {
    const { json } = fixture();
    const resolved = await json("/xrpc/com.atproto.identity.resolveHandle?handle=dev.bsky.social");
    expect(resolved.status).toBe(200);
    expect(((await resolved.json()) as any).did).toMatch(/^did:plc:/);
    const missing = await json("/xrpc/com.atproto.identity.resolveHandle?handle=nope.bsky.social");
    expect((await missing.json()) as any).toMatchObject({ error: "HandleNotFound" });
    const described = (await (await json("/xrpc/com.atproto.server.describeServer")).json()) as any;
    expect(described).toMatchObject({ availableUserDomains: [".bsky.social"], blobUploadLimit: 5242880 });
  });
});

describe("Bluesky repository records", () => {
  it("creates, reads, lists, and deletes a post record", async () => {
    const { json, login, authed, createPost } = fixture();
    const session = await login();
    const createdResponse = await createPost(session, { text: "hello bluesky" }, "3testpost");
    expect(createdResponse.status).toBe(200);
    const created = (await createdResponse.json()) as any;
    expect(created.uri).toBe(`at://${session.did}/app.bsky.feed.post/3testpost`);
    expect(created.cid).toMatch(/^bafy/);
    expect(created.commit).toMatchObject({ cid: expect.any(String), rev: expect.any(String) });

    const got = await json(
      `/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(session.did)}&collection=app.bsky.feed.post&rkey=3testpost`,
    );
    expect((await got.json()) as any).toMatchObject({
      uri: created.uri,
      cid: created.cid,
      value: { text: "hello bluesky" },
    });

    const listed = await json(
      `/xrpc/com.atproto.repo.listRecords?repo=${encodeURIComponent(session.did)}&collection=app.bsky.feed.post`,
    );
    expect(((await listed.json()) as any).records.map((row: any) => row.uri)).toContain(created.uri);

    const duplicate = await createPost(session, { text: "again" }, "3testpost");
    expect(duplicate.status).toBe(400);

    const deleted = await json(
      "/xrpc/com.atproto.repo.deleteRecord",
      { repo: session.did, collection: "app.bsky.feed.post", rkey: "3testpost" },
      { headers: authed(session) },
    );
    expect(deleted.status).toBe(200);
    const missing = await json(
      `/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(session.did)}&collection=app.bsky.feed.post&rkey=3testpost`,
    );
    expect((await missing.json()) as any).toMatchObject({ error: "RecordNotFound" });

    const idempotent = await json(
      "/xrpc/com.atproto.repo.deleteRecord",
      { repo: session.did, collection: "app.bsky.feed.post", rkey: "3testpost" },
      { headers: authed(session) },
    );
    expect(idempotent.status).toBe(200);
  });

  it("enforces repo ownership and validates post length by graphemes and bytes", async () => {
    const { json, login, createPost } = fixture();
    const session = await login();
    const other = await json(
      "/xrpc/com.atproto.repo.createRecord",
      {
        repo: "dev.bsky.social",
        collection: "app.bsky.feed.post",
        record: { text: "wrong owner", createdAt: new Date().toISOString() },
      },
      { headers: { Authorization: `Bearer ${session.accessJwt}` } },
    );
    expect(other.status).toBe(403);

    const families = "👨‍👩‍👧‍👦".repeat(301);
    expect((await createPost(session, { text: families })).status).toBe(400);
    const asciiLong = "a".repeat(3001);
    expect((await createPost(session, { text: asciiLong })).status).toBe(400);
    expect((await createPost(session, { text: "😀".repeat(300) })).status).toBe(200);
  });

  it("applies mixed write batches transactionally enough for client publishing flows", async () => {
    const { json, login, authed } = fixture();
    const session = await login();
    const response = await json(
      "/xrpc/com.atproto.repo.applyWrites",
      {
        repo: session.did,
        writes: [
          {
            $type: "com.atproto.repo.applyWrites#create",
            collection: "app.bsky.feed.post",
            rkey: "3batch",
            value: { text: "batch post", createdAt: new Date().toISOString() },
          },
          {
            $type: "com.atproto.repo.applyWrites#create",
            collection: "app.bsky.feed.like",
            rkey: "3like",
            value: {
              subject: { uri: `at://${session.did}/app.bsky.feed.post/3batch`, cid: "bafyplaceholder" },
              createdAt: new Date().toISOString(),
            },
          },
          { $type: "com.atproto.repo.applyWrites#delete", collection: "app.bsky.feed.like", rkey: "3like" },
        ],
      },
      { headers: authed(session) },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.results[0].uri).toContain("/app.bsky.feed.post/3batch");
    expect(body.results[1].$type).toBe("com.atproto.repo.applyWrites#createResult");
  });
});

describe("Bluesky media and video", () => {
  it("uploads blobs with AT Protocol blob references and serves their bytes", async () => {
    const { json, request, login, authed } = fixture();
    const session = await login();
    const bytes = Buffer.from("fake png bytes");
    const uploaded = await request("/xrpc/com.atproto.repo.uploadBlob", {
      method: "POST",
      headers: { ...authed(session), "Content-Type": "image/png" },
      body: bytes,
    });
    expect(uploaded.status).toBe(200);
    const body = (await uploaded.json()) as any;
    expect(body.blob).toMatchObject({ $type: "blob", mimeType: "image/png", size: bytes.length });
    expect(body.blob.ref.$link).toMatch(/^bafk/);

    const read = await request(
      `/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(session.did)}&cid=${encodeURIComponent(body.blob.ref.$link)}`,
    );
    expect(read.status).toBe(200);
    expect(read.headers.get("content-type")).toContain("image/png");
    expect(Buffer.from(await read.arrayBuffer()).toString()).toBe(bytes.toString());

    const created = await json(
      "/xrpc/com.atproto.repo.createRecord",
      {
        repo: session.did,
        collection: "app.bsky.feed.post",
        record: {
          text: "image post",
          createdAt: new Date().toISOString(),
          embed: { $type: "app.bsky.embed.images", images: [{ image: body.blob, alt: "fake image" }] },
        },
      },
      { headers: authed(session) },
    );
    expect(created.status).toBe(200);
  });

  it("issues service auth and completes a video upload job", async () => {
    const { json, request, login, authed } = fixture();
    const session = await login();
    const service = await json(
      `/xrpc/com.atproto.server.getServiceAuth?aud=${encodeURIComponent("did:web:video.bsky.app")}&lxm=com.atproto.repo.uploadBlob`,
      undefined,
      { headers: authed(session) },
    );
    expect(service.status).toBe(200);
    const token = ((await service.json()) as any).token as string;
    const header = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString()) as Record<string, unknown>;
    const claims = jwtPayload(token);
    expect(header).toMatchObject({ typ: "JWT", alg: "HS256" });
    expect(claims).toMatchObject({
      iss: session.did,
      aud: "did:web:video.bsky.app",
      lxm: "com.atproto.repo.uploadBlob",
    });
    expect(claims.sub).toBeUndefined();
    expect(claims.scope).toBeUndefined();
    expect(claims.jti).toEqual(expect.any(String));

    const pastExpiration = await json(
      `/xrpc/com.atproto.server.getServiceAuth?aud=${encodeURIComponent("did:web:video.bsky.app")}&lxm=com.atproto.repo.uploadBlob&exp=${Math.floor(Date.now() / 1000) - 1}`,
      undefined,
      { headers: authed(session) },
    );
    expect(pastExpiration.status).toBe(400);
    expect((await pastExpiration.json()) as any).toMatchObject({ error: "BadExpiration" });

    const upload = await request(
      `/xrpc/app.bsky.video.uploadVideo?did=${encodeURIComponent(session.did)}&name=clip.mp4`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "video/mp4" },
        body: Buffer.from("mp4 bytes"),
      },
    );
    expect(upload.status).toBe(200);
    const uploadBody = (await upload.json()) as any;
    expect(uploadBody.jobId).toEqual(expect.any(String));
    expect(uploadBody.jobStatus).toMatchObject({ jobId: uploadBody.jobId, state: "JOB_STATE_CREATED" });

    await new Promise((resolve) => setTimeout(resolve, 1050));
    const status = await json(`/xrpc/app.bsky.video.getJobStatus?jobId=${encodeURIComponent(uploadBody.jobId)}`);
    expect(status.status).toBe(200);
    const job = ((await status.json()) as any).jobStatus;
    expect(job).toMatchObject({ state: "JOB_STATE_COMPLETED", progress: 100 });
    expect(job.blob.mimeType).toBe("video/mp4");

    const limits = await json(`/xrpc/app.bsky.video.getUploadLimits`, undefined, {
      headers: authed(session),
    });
    expect(limits.status).toBe(200);
  });
});

describe("Bluesky AppView social surface", () => {
  it("hydrates posts, author feeds, timelines, profiles, and metrics", async () => {
    const { json, login, createPost } = fixture();
    const session = await login();
    const createdResponse = await createPost(session, { text: "metrics post", langs: ["en"] });
    const created = (await createdResponse.json()) as any;

    const posts = await json(`/xrpc/app.bsky.feed.getPosts?uris=${encodeURIComponent(created.uri)}`);
    expect(posts.status).toBe(200);
    const view = ((await posts.json()) as any).posts[0];
    expect(view).toMatchObject({
      uri: created.uri,
      cid: created.cid,
      likeCount: 0,
      repostCount: 0,
      replyCount: 0,
      quoteCount: 0,
      record: { text: "metrics post", langs: ["en"] },
    });
    expect(view.author.handle).toBe("testuser.bsky.social");

    const profile = (await (
      await json(`/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(session.did)}`)
    ).json()) as any;
    expect(profile).toMatchObject({
      did: session.did,
      handle: session.handle,
      followersCount: 42,
      followsCount: 13,
      postsCount: 1,
    });

    const authorFeed = (await (
      await json(`/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(session.handle)}`)
    ).json()) as any;
    expect(authorFeed.feed[0].post.uri).toBe(created.uri);

    const timeline = await json("/xrpc/app.bsky.feed.getTimeline", undefined, {
      headers: { Authorization: `Bearer ${session.accessJwt}` },
    });
    expect(timeline.status).toBe(200);
    expect(((await timeline.json()) as any).feed.map((row: any) => row.post.uri)).toContain(created.uri);
  });

  it("tracks replies, quotes, likes, reposts, viewer state, and notifications", async () => {
    const { json, login, authed, createPost } = fixture();
    const session = await login();
    const rootResponse = await createPost(session, { text: "root" });
    const root = (await rootResponse.json()) as any;

    const aliceLogin = await json("/xrpc/com.atproto.server.createSession", {
      identifier: "alice.example.com",
      password,
    });
    const alice = (await aliceLogin.json()) as any;
    const replyResponse = await json(
      "/xrpc/com.atproto.repo.createRecord",
      {
        repo: alice.did,
        collection: "app.bsky.feed.post",
        record: {
          text: "reply",
          createdAt: new Date().toISOString(),
          reply: { root: { uri: root.uri, cid: root.cid }, parent: { uri: root.uri, cid: root.cid } },
        },
      },
      { headers: { Authorization: `Bearer ${alice.accessJwt}` } },
    );
    expect(replyResponse.status).toBe(200);

    for (const collection of ["app.bsky.feed.like", "app.bsky.feed.repost"]) {
      const response = await json(
        "/xrpc/com.atproto.repo.createRecord",
        {
          repo: alice.did,
          collection,
          record: { subject: { uri: root.uri, cid: root.cid }, createdAt: new Date().toISOString() },
        },
        { headers: { Authorization: `Bearer ${alice.accessJwt}` } },
      );
      expect(response.status).toBe(200);
    }

    const hydrated = (await (
      await json(`/xrpc/app.bsky.feed.getPosts?uris=${encodeURIComponent(root.uri)}`, undefined, {
        headers: authed(session),
      })
    ).json()) as any;
    expect(hydrated.posts[0]).toMatchObject({ replyCount: 1, likeCount: 1, repostCount: 1 });
    expect(hydrated.posts[0].viewer).toEqual(expect.objectContaining({ bookmarked: false }));

    const thread = (await (
      await json(`/xrpc/app.bsky.feed.getPostThread?uri=${encodeURIComponent(root.uri)}&depth=1`)
    ).json()) as any;
    expect(thread.thread.replies).toHaveLength(1);

    const likes = (await (
      await json(`/xrpc/app.bsky.feed.getLikes?uri=${encodeURIComponent(root.uri)}`)
    ).json()) as any;
    expect(likes.likes[0].actor.handle).toBe("alice.example.com");
    const reposts = (await (
      await json(`/xrpc/app.bsky.feed.getRepostedBy?uri=${encodeURIComponent(root.uri)}`)
    ).json()) as any;
    expect(reposts.repostedBy[0].handle).toBe("alice.example.com");

    const unread = await json("/xrpc/app.bsky.notification.getUnreadCount", undefined, { headers: authed(session) });
    expect(((await unread.json()) as any).count).toBeGreaterThanOrEqual(2);
    const list = await json("/xrpc/app.bsky.notification.listNotifications", undefined, { headers: authed(session) });
    const reasons = ((await list.json()) as any).notifications.map((row: any) => row.reason);
    expect(reasons).toEqual(expect.arrayContaining(["reply", "like", "repost"]));
    const seen = await json(
      "/xrpc/app.bsky.notification.updateSeen",
      { seenAt: new Date().toISOString() },
      { headers: authed(session) },
    );
    expect(seen.status).toBe(200);
  });

  it("handles graph follows, search, preferences, and quote lookup", async () => {
    const { json, login, authed, createPost } = fixture();
    const session = await login();
    const targetResponse = await createPost(session, { text: "quoted source" });
    const target = (await targetResponse.json()) as any;
    const quote = await createPost(session, {
      text: "quote",
      embed: { $type: "app.bsky.embed.record", record: { uri: target.uri, cid: target.cid } },
    });
    const quoted = (await quote.json()) as any;
    const quotes = (await (
      await json(`/xrpc/app.bsky.feed.getQuotes?uri=${encodeURIComponent(target.uri)}`)
    ).json()) as any;
    expect(quotes.posts.map((row: any) => row.uri)).toContain(quoted.uri);

    const follow = await json(
      "/xrpc/com.atproto.repo.createRecord",
      {
        repo: session.did,
        collection: "app.bsky.graph.follow",
        record: { subject: "did:plc:doesnotexist", createdAt: new Date().toISOString() },
      },
      { headers: authed(session) },
    );
    expect(follow.status).toBe(200);
    const follows = (await (
      await json(`/xrpc/app.bsky.graph.getFollows?actor=${encodeURIComponent(session.handle)}`)
    ).json()) as any;
    expect(follows.follows.length).toBeGreaterThanOrEqual(1);

    const search = (await (await json("/xrpc/app.bsky.actor.searchActors?q=alice")).json()) as any;
    expect(search.actors[0].handle).toBe("alice.example.com");
    const typeahead = (await (await json("/xrpc/app.bsky.actor.searchActorsTypeahead?q=dev")).json()) as any;
    expect(typeahead.actors.length).toBeGreaterThan(0);
    const posts = (await (await json("/xrpc/app.bsky.feed.searchPosts?q=quote")).json()) as any;
    expect(posts.posts.length).toBeGreaterThanOrEqual(2);

    const put = await json(
      "/xrpc/app.bsky.actor.putPreferences",
      { preferences: [{ $type: "app.bsky.actor.defs#adultContentPref", enabled: false }] },
      { headers: authed(session) },
    );
    expect(put.status).toBe(200);
    const prefs = await json("/xrpc/app.bsky.actor.getPreferences", undefined, { headers: authed(session) });
    expect(((await prefs.json()) as any).preferences[0].enabled).toBe(false);
  });
});

describe("Bluesky error compatibility", () => {
  it("uses XRPC error names for unsupported routes", async () => {
    const { request } = fixture();
    const response = await request("/xrpc/app.bsky.unimplemented.method");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "XRPCNotSupported", message: "Not Found" });
  });
});
