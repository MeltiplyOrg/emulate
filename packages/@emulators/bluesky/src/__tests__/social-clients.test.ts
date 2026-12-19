import { once } from "node:events";
import { describe, expect, it } from "vitest";
import { BskyAgent } from "@atproto/api";
import { Hono, Store, WebhookDispatcher, serve, type AppEnv } from "@emulators/core";
import { blueskyPlugin, seedFromConfig } from "../index.js";

const base = "http://localhost:4000";
const password = "bluesky_test_password";
const videoBytes = Buffer.from("contract mp4 bytes");

function fixture() {
  const app = new Hono<AppEnv>();
  const store = new Store();
  blueskyPlugin.register(app, store, new WebhookDispatcher(), base);
  blueskyPlugin.seed?.(store, base);
  seedFromConfig(store, base, {
    follows: [{ follower: "testuser.bsky.social", following: "dev.bsky.social" }],
  });

  async function xrpc(
    methodWithQuery: string,
    options: { token?: string; body?: unknown; raw?: Buffer; contentType?: string; emptyPost?: boolean } = {},
  ): Promise<{ status: number; json: any; response: Response }> {
    const headers: Record<string, string> = {};
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    let body: string | Buffer | undefined;
    if (options.raw) {
      headers["Content-Type"] = options.contentType ?? "application/octet-stream";
      body = options.raw;
    } else if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.body);
    }
    const response = await app.request(`${base}/xrpc/${methodWithQuery}`, {
      method: body || options.emptyPost ? "POST" : "GET",
      headers,
      body,
    });
    const json = (await response.json().catch(() => ({}))) as any;
    return { status: response.status, json, response };
  }

  async function login(identifier = "testuser.bsky.social") {
    const result = await xrpc("com.atproto.server.createSession", { body: { identifier, password } });
    expect(result.status).toBe(200);
    return result.json;
  }

  async function createPost(session: any, record: Record<string, unknown>, rkey?: string) {
    const result = await xrpc("com.atproto.repo.createRecord", {
      token: session.accessJwt,
      body: {
        repo: session.did,
        collection: "app.bsky.feed.post",
        ...(rkey ? { rkey } : {}),
        record: { $type: "app.bsky.feed.post", createdAt: new Date().toISOString(), ...record },
      },
    });
    return result;
  }

  return { app, store, xrpc, login, createPost };
}

describe("social-manager client contracts", () => {
  it("supports Postbase session, profile, image upload, publishing, and metrics calls", async () => {
    const { xrpc, login } = fixture();
    const session = await login();

    const profile = await xrpc(`app.bsky.actor.getProfile?actor=${encodeURIComponent(session.did)}`, {
      token: session.accessJwt,
    });
    expect(profile.status).toBe(200);
    expect(profile.json.handle).toBe("testuser.bsky.social");

    const upload = await xrpc("com.atproto.repo.uploadBlob", {
      token: session.accessJwt,
      raw: Buffer.from("postbase jpeg bytes"),
      contentType: "image/jpeg",
    });
    expect(upload.status).toBe(200);

    const created = await xrpc("com.atproto.repo.createRecord", {
      token: session.accessJwt,
      body: {
        repo: session.did,
        collection: "app.bsky.feed.post",
        record: {
          $type: "app.bsky.feed.post",
          text: "Postbase contract post",
          createdAt: new Date().toISOString(),
          embed: { $type: "app.bsky.embed.images", images: [{ image: upload.json.blob, alt: "" }] },
        },
      },
    });
    expect(created.status).toBe(200);

    const metrics = await xrpc(`app.bsky.feed.getPosts?uris=${encodeURIComponent(created.json.uri)}`, {
      token: session.accessJwt,
    });
    expect(metrics.status).toBe(200);
    expect(metrics.json.posts[0]).toMatchObject({ likeCount: 0, repostCount: 0, replyCount: 0 });
  });

  it("supports Postfalcon login by DID, rich-text facets, image publishing, and public metrics shape", async () => {
    const { xrpc, login } = fixture();
    const initial = await login();
    const session = await login(initial.did);
    expect(session.did).toBe(initial.did);

    const upload = await xrpc("com.atproto.repo.uploadBlob", {
      token: session.accessJwt,
      raw: Buffer.from("postfalcon png bytes"),
      contentType: "image/png",
    });
    const created = await xrpc("com.atproto.repo.createRecord", {
      token: session.accessJwt,
      body: {
        repo: session.did,
        collection: "app.bsky.feed.post",
        record: {
          $type: "app.bsky.feed.post",
          text: "Postfalcon https://example.com post",
          createdAt: new Date().toISOString(),
          facets: [
            {
              index: { byteStart: 11, byteEnd: 30 },
              features: [{ $type: "app.bsky.richtext.facet#link", uri: "https://example.com" }],
            },
          ],
          embed: { $type: "app.bsky.embed.images", images: [{ image: upload.json.blob, alt: "postfalcon image" }] },
        },
      },
    });
    expect(created.status).toBe(200);

    const metrics = await xrpc(`app.bsky.feed.getPosts?uris=${encodeURIComponent(created.json.uri)}`);
    expect(metrics.status).toBe(200);
    expect(metrics.json.posts[0]).toMatchObject({ likeCount: 0, replyCount: 0, repostCount: 0 });
  });

  it("supports Postflare refresh, mention resolution, deterministic retry, service auth, and video publishing", async () => {
    const { xrpc, login } = fixture();
    const session = await login();
    const refreshed = await xrpc("com.atproto.server.refreshSession", {
      token: session.refreshJwt,
      emptyPost: true,
    });
    expect(refreshed.status).toBe(200);
    session.accessJwt = refreshed.json.accessJwt;
    session.refreshJwt = refreshed.json.refreshJwt;

    const resolved = await xrpc("com.atproto.identity.resolveHandle?handle=dev.bsky.social");
    expect(resolved.status).toBe(200);

    const rkey = "3postflarecontract";
    const body = {
      repo: session.did,
      collection: "app.bsky.feed.post",
      rkey,
      record: {
        $type: "app.bsky.feed.post",
        text: "Postflare retry-safe post",
        createdAt: new Date().toISOString(),
        embed: {
          $type: "app.bsky.embed.external",
          external: { uri: "https://example.com", title: "Example", description: "Link card" },
        },
      },
    };
    const first = await xrpc("com.atproto.repo.createRecord", { token: session.accessJwt, body });
    expect(first.status).toBe(200);
    const duplicate = await xrpc("com.atproto.repo.createRecord", { token: session.accessJwt, body });
    expect(duplicate.status).toBe(400);
    const retryLookup = await xrpc(
      `com.atproto.repo.getRecord?repo=${encodeURIComponent(session.did)}&collection=app.bsky.feed.post&rkey=${rkey}`,
      { token: session.accessJwt },
    );
    expect(retryLookup.status).toBe(200);
    expect(retryLookup.json.uri).toBe(first.json.uri);

    const serviceAuth = await xrpc(
      `com.atproto.server.getServiceAuth?aud=${encodeURIComponent("did:web:video.bsky.app")}&lxm=com.atproto.repo.uploadBlob`,
      { token: session.accessJwt },
    );
    expect(serviceAuth.status).toBe(200);
    const upload = await xrpc(`app.bsky.video.uploadVideo?did=${encodeURIComponent(session.did)}&name=clip.mp4`, {
      token: serviceAuth.json.token,
      raw: videoBytes,
      contentType: "video/mp4",
    });
    expect(upload.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 1050));
    const job = await xrpc(`app.bsky.video.getJobStatus?jobId=${encodeURIComponent(upload.json.jobId)}`);
    expect(job.json.jobStatus.state).toBe("JOB_STATE_COMPLETED");

    const videoPost = await xrpc("com.atproto.repo.createRecord", {
      token: session.accessJwt,
      body: {
        repo: session.did,
        collection: "app.bsky.feed.post",
        record: {
          $type: "app.bsky.feed.post",
          text: "Postflare video post",
          createdAt: new Date().toISOString(),
          embed: { $type: "app.bsky.embed.video", video: job.json.jobStatus.blob },
        },
      },
    });
    expect(videoPost.status).toBe(200);
  });

  it("supports Mixpost account metrics, upload limits, video jobs, deletion, and author-feed imports", async () => {
    const { xrpc, login } = fixture();
    const session = await login();

    const metrics = await xrpc(`app.bsky.actor.getProfile?actor=${encodeURIComponent(session.did)}`, {
      token: session.accessJwt,
    });
    expect(metrics.json.followersCount).toBe(42);

    const limitAuth = await xrpc(
      `com.atproto.server.getServiceAuth?aud=${encodeURIComponent("did:web:video.bsky.app")}&lxm=app.bsky.video.getUploadLimits`,
      { token: session.accessJwt },
    );
    const limits = await xrpc("app.bsky.video.getUploadLimits", { token: limitAuth.json.token });
    expect(limits.status).toBe(200);
    expect(limits.json.canUpload).toBe(true);

    const uploadAuth = await xrpc(
      `com.atproto.server.getServiceAuth?aud=${encodeURIComponent("did:web:localhost%3A4000")}&lxm=com.atproto.repo.uploadBlob`,
      { token: session.accessJwt },
    );
    const upload = await xrpc(`app.bsky.video.uploadVideo?did=${encodeURIComponent(session.did)}&name=mixpost.mp4`, {
      token: uploadAuth.json.token,
      raw: videoBytes,
      contentType: "video/mp4",
    });
    expect(upload.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 1050));
    const job = await xrpc(`app.bsky.video.getJobStatus?jobId=${encodeURIComponent(upload.json.jobId)}`);
    expect(job.json.jobStatus.blob).toBeTruthy();

    const created = await xrpc("com.atproto.repo.createRecord", {
      token: session.accessJwt,
      body: {
        repo: session.did,
        collection: "app.bsky.feed.post",
        record: { $type: "app.bsky.feed.post", text: "Mixpost imported post", createdAt: new Date().toISOString() },
      },
    });
    const feed = await xrpc(
      `app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(session.did)}&filter=posts_no_replies&limit=100`,
      { token: session.accessJwt },
    );
    expect(feed.json.feed.map((row: any) => row.post.uri)).toContain(created.json.uri);

    const rkey = created.json.uri.split("/").pop();
    const deleted = await xrpc("com.atproto.repo.deleteRecord", {
      token: session.accessJwt,
      body: { repo: session.did, collection: "app.bsky.feed.post", rkey },
    });
    expect(deleted.status).toBe(200);
  });

  it("supports TryPost body-less refresh, session inspection, mentions, threads, record inventory, and batch reads", async () => {
    const { xrpc, login } = fixture();
    const session = await login();
    const inspect = await xrpc("com.atproto.server.getSession", { token: session.accessJwt });
    expect(inspect.status).toBe(200);

    const refresh = await xrpc("com.atproto.server.refreshSession", {
      token: session.refreshJwt,
      emptyPost: true,
    });
    expect(refresh.status).toBe(200);

    const dev = await xrpc("com.atproto.identity.resolveHandle?handle=dev.bsky.social");
    const root = await xrpc("com.atproto.repo.createRecord", {
      token: session.accessJwt,
      body: {
        repo: session.did,
        collection: "app.bsky.feed.post",
        record: {
          $type: "app.bsky.feed.post",
          text: "TryPost root mentioning @dev.bsky.social",
          createdAt: new Date().toISOString(),
          facets: [
            {
              index: { byteStart: 23, byteEnd: 39 },
              features: [{ $type: "app.bsky.richtext.facet#mention", did: dev.json.did }],
            },
          ],
        },
      },
    });
    expect(root.status).toBe(200);

    const reply = await xrpc("com.atproto.repo.createRecord", {
      token: session.accessJwt,
      body: {
        repo: session.did,
        collection: "app.bsky.feed.post",
        record: {
          $type: "app.bsky.feed.post",
          text: "TryPost reply",
          createdAt: new Date().toISOString(),
          reply: {
            root: { uri: root.json.uri, cid: root.json.cid },
            parent: { uri: root.json.uri, cid: root.json.cid },
          },
        },
      },
    });
    expect(reply.status).toBe(200);

    const inventory = await xrpc(
      `com.atproto.repo.listRecords?repo=${encodeURIComponent(session.did)}&collection=app.bsky.feed.post&limit=100`,
      { token: session.accessJwt },
    );
    expect(inventory.json.records.length).toBeGreaterThanOrEqual(2);

    const thread = await xrpc(
      `app.bsky.feed.getPostThread?uri=${encodeURIComponent(root.json.uri)}&depth=1&parentHeight=0`,
    );
    expect(thread.status).toBe(200);
    expect(thread.json.thread.replies[0].post.uri).toBe(reply.json.uri);

    const batch = await xrpc(
      `app.bsky.feed.getPosts?uris=${encodeURIComponent(root.json.uri)}&uris=${encodeURIComponent(reply.json.uri)}`,
    );
    expect(batch.json.posts).toHaveLength(2);
  });

  it("supports the official BskyAgent flows used by Postiz and Posthive", async () => {
    const app = new Hono<AppEnv>();
    const store = new Store();
    const port = 4300 + Math.floor(Math.random() * 500);
    const liveBase = `http://localhost:${port}`;
    blueskyPlugin.register(app, store, new WebhookDispatcher(), liveBase);
    blueskyPlugin.seed?.(store, liveBase);
    const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
    await once(server, "listening");

    try {
      const agent = new BskyAgent({ service: liveBase });
      await agent.login({ identifier: "testuser.bsky.social", password });
      expect(agent.pdsUrl?.origin).toBe(liveBase);

      const upload = await agent.uploadBlob(new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" }));
      const post = await agent.post({
        text: "Official agent contract post",
        createdAt: new Date().toISOString(),
        embed: { $type: "app.bsky.embed.images", images: [{ image: upload.data.blob, alt: "tiny image" }] },
      });
      const thread = await agent.getPostThread({ uri: post.uri, depth: 0 });
      expect(thread.data.thread.$type).toBe("app.bsky.feed.defs#threadViewPost");

      const second = new BskyAgent({ service: liveBase });
      await second.login({ identifier: "dev.bsky.social", password });
      await second.like(post.uri, post.cid);
      await second.repost(post.uri, post.cid);
      const hydrated = await agent.getPosts({ uris: [post.uri] });
      expect(hydrated.data.posts[0].likeCount).toBe(1);
      expect(hydrated.data.posts[0].repostCount).toBe(1);

      const videoUpload = await agent.uploadBlob(new Blob([new Uint8Array([5, 6, 7, 8])], { type: "video/mp4" }));
      const videoPost = await agent.post({
        text: "Official agent video post",
        createdAt: new Date().toISOString(),
        embed: { $type: "app.bsky.embed.video", video: videoUpload.data.blob },
      });
      const hydratedVideo = await agent.getPosts({ uris: [videoPost.uri] });
      expect((hydratedVideo.data.posts[0].embed as any).cid).toBeTruthy();

      const notifications = await agent.listNotifications();
      expect(notifications.data.notifications.map((row) => row.reason)).toEqual(
        expect.arrayContaining(["like", "repost"]),
      );
      await agent.upsertProfile((existing) => ({ ...(existing ?? {}), displayName: "Official SDK User" }));
      expect((await agent.getProfile({ actor: agent.session!.did })).data.displayName).toBe("Official SDK User");
    } finally {
      server.close();
      await once(server, "close").catch(() => undefined);
    }
  });
});
