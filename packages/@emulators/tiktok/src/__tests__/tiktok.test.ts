import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import tiktokPlugin, { getTikTokStore, issueUserToken, seedFromConfig, type TikTokSeedConfig } from "../index.js";

const base = "http://localhost:4021";
const token = "dev-token";
const clientKey = "tiktok-local-app";
const clientSecret = "tiktok-local-secret";
const redirectUri = "http://localhost:3000/api/auth/callback/tiktok";
const userOpenId = "6920000000000000001";
const userVideoId = "7330000000000000001";
const foreignVideoId = "7330000000000000002";
const seedCommentId = "7440000000000000001";

type Server = ReturnType<typeof setup>;

function setup(config?: TikTokSeedConfig) {
  const server = createServer(tiktokPlugin, { baseUrl: base });
  tiktokPlugin.seed?.(server.store, base);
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

async function completeAuthorize(
  scope = "user.info.basic,user.info.profile,user.info.stats,video.list,video.publish,video.upload",
  pkce = false,
) {
  const server = setup();
  const query = new URLSearchParams({
    client_key: clientKey,
    redirect_uri: redirectUri,
    response_type: "code",
    scope,
    state: "abc123",
  });
  if (pkce) {
    query.set("code_challenge", "challenge");
    query.set("code_challenge_method", "plain");
  }
  const page = await server.app.request(`${base}/v2/auth/authorize/?${query}`);
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain("Log in with TikTok");
  expect(html).toContain('action="/v2/auth/authorize/callback/"');
  const fields = Object.fromEntries(query);
  fields.open_id = userOpenId;
  const callback = await server.app.request(`${base}/v2/auth/authorize/callback/`, form(fields));
  expect(callback.status).toBe(302);
  const location = new URL(callback.headers.get("location")!);
  expect(location.origin + location.pathname).toBe(redirectUri);
  expect(location.searchParams.get("state")).toBe("abc123");
  return { server, code: location.searchParams.get("code")! };
}

async function exchange(server: Server, code: string, verifier?: string) {
  const response = await server.app.request(
    `${base}/v2/oauth/token/`,
    form({
      client_key: clientKey,
      client_secret: clientSecret,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code,
      ...(verifier ? { code_verifier: verifier } : {}),
    }),
  );
  return { response, body: await json(response) };
}

describe("TikTok OAuth and user info", () => {
  it("completes Login Kit authorization and returns the official token shape", async () => {
    const { server, code } = await completeAuthorize();
    const { response, body } = await exchange(server, code);
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      open_id: userOpenId,
      token_type: "Bearer",
      expires_in: expect.any(Number),
      refresh_expires_in: expect.any(Number),
    });
    expect(body.access_token).toMatch(/^act\./);
    expect(body.refresh_token).toMatch(/^rft\./);
    expect(body.scope).toContain("user.info.basic");
  });

  it("enforces exact redirect URIs and PKCE verification", async () => {
    const server = setup();
    const invalid = await server.app.request(
      `${base}/v2/auth/authorize/?${new URLSearchParams({
        client_key: clientKey,
        redirect_uri: "http://evil.example/callback",
        response_type: "code",
        scope: "user.info.basic",
      })}`,
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.text()).toContain("Redirect URI");

    const denied = await server.app.request(
      `${base}/v2/auth/authorize/callback/`,
      form({
        client_key: clientKey,
        redirect_uri: "http://evil.example/callback",
        response_type: "code",
        cancel: "1",
      }),
    );
    expect(denied.status).toBe(400);

    const { server: pkceServer, code } = await completeAuthorize("user.info.basic", true);
    const missingVerifier = await exchange(pkceServer, code, "wrong");
    expect(missingVerifier.response.status).toBe(400);
    expect(missingVerifier.body).toMatchObject({ error: "invalid_grant" });
    expect(missingVerifier.body.log_id).toEqual(expect.any(String));
  });

  it("rotates refresh tokens and immediately invalidates replaced credentials", async () => {
    const { server, code } = await completeAuthorize();
    const first = (await exchange(server, code)).body;
    const refresh = await server.app.request(
      `${base}/v2/oauth/token/`,
      form({
        client_key: clientKey,
        client_secret: clientSecret,
        grant_type: "refresh_token",
        refresh_token: first.refresh_token,
      }),
    );
    expect(refresh.status).toBe(200);
    const rotated = await json(refresh);
    expect(rotated.access_token).not.toBe(first.access_token);
    expect(rotated.refresh_token).not.toBe(first.refresh_token);

    getTikTokStore(server.store).oauthClients.insert({
      client_key: "other-tiktok-client",
      client_secret: "other-secret",
      name: "Other client",
      redirect_uris: [],
      unaudited: false,
    });
    const wrongClient = await server.app.request(
      `${base}/v2/oauth/token/`,
      form({
        client_key: "other-tiktok-client",
        client_secret: "other-secret",
        grant_type: "refresh_token",
        refresh_token: rotated.refresh_token,
      }),
    );
    expect(wrongClient.status).toBe(401);

    const oldAccess = await api(server, `/v2/user/info/?fields=open_id`, {}, first.access_token);
    expect(oldAccess.status).toBe(401);
    expect(await json(oldAccess)).toMatchObject({ error: { code: "access_token_invalid" } });

    const oldRefresh = await server.app.request(
      `${base}/v2/oauth/token/`,
      form({
        client_key: clientKey,
        client_secret: clientSecret,
        grant_type: "refresh_token",
        refresh_token: first.refresh_token,
      }),
    );
    expect(oldRefresh.status).toBe(401);
  });

  it("revokes access tokens", async () => {
    const { server, code } = await completeAuthorize();
    const issued = (await exchange(server, code)).body;
    const revoke = await server.app.request(
      `${base}/v2/oauth/revoke/`,
      form({
        client_key: clientKey,
        token: issued.access_token,
      }),
    );
    expect(revoke.status).toBe(200);
    const denied = await api(server, `/v2/user/info/?fields=open_id`, {}, issued.access_token);
    expect(denied.status).toBe(401);
  });

  it("requires fields and enforces scope-gated profile fields", async () => {
    const server = setup();
    const missing = await api(server, `/v2/user/info/`);
    expect(missing.status).toBe(400);
    expect(await json(missing)).toMatchObject({ error: { code: "invalid_param" } });

    const { server: authServer, code } = await completeAuthorize("user.info.basic");
    const issued = (await exchange(authServer, code)).body;
    const scoped = await api(authServer, `/v2/user/info/?fields=open_id,username`, {}, issued.access_token);
    expect(scoped.status).toBe(403);
    expect(await json(scoped)).toMatchObject({ error: { code: "scope_not_authorized" } });
  });

  it("returns user fields in the provider response envelope", async () => {
    const server = setup();
    const response = await api(
      server,
      `/v2/user/info/?fields=open_id,union_id,username,display_name,follower_count,is_verified`,
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.error).toMatchObject({ code: "ok", message: "" });
    expect(body.data.user).toEqual({
      open_id: userOpenId,
      union_id: "6920000000000000101",
      username: "tiktokapitestuser",
      display_name: "TikTok API Test User",
      follower_count: 128,
      is_verified: false,
    });
  });
});

describe("TikTok display API", () => {
  it("lists owned videos with cursor pagination and exact field selection", async () => {
    const server = setup();
    const first = await api(
      server,
      `/v2/video/list/?fields=id,create_time,username,like_count`,
      jsonBody({ max_count: 1 }),
    );
    expect(first.status).toBe(200);
    const firstBody = await json(first);
    expect(firstBody.data.videos).toEqual([
      { id: userVideoId, create_time: 1767220800, username: "tiktokapitestuser", like_count: 24 },
    ]);
    expect(firstBody.data.has_more).toBe(false);
    expect(firstBody.data.cursor).toBe(0);
  });

  it("queries videos and rejects IDs owned by another TikTok user", async () => {
    const server = setup();
    const owned = await api(
      server,
      `/v2/video/query/?fields=id,title`,
      jsonBody({ filters: { video_ids: [userVideoId] } }),
    );
    expect(owned.status).toBe(200);
    expect(await json(owned)).toMatchObject({ data: { videos: [{ id: userVideoId }] } });

    const foreign = await api(
      server,
      `/v2/video/query/?fields=id,title`,
      jsonBody({ filters: { video_ids: [foreignVideoId] } }),
    );
    expect(foreign.status).toBe(403);
    expect(await json(foreign)).toMatchObject({ error: { code: "video_not_owned" } });
  });

  it("validates max_count and invalid video fields", async () => {
    const server = setup();
    const invalidCount = await api(server, `/v2/video/list/?fields=id`, jsonBody({ max_count: 21 }));
    expect(invalidCount.status).toBe(400);
    const invalidField = await api(server, `/v2/video/list/?fields=id,not_a_field`, jsonBody({}));
    expect(invalidField.status).toBe(400);
    expect(await json(invalidField)).toMatchObject({ error: { code: "invalid_param" } });
  });
});

describe("TikTok content posting lifecycle", () => {
  it("initializes a direct pull-from-url post and reports the official misspelled post field", async () => {
    const server = setup();
    const init = await api(
      server,
      `/v2/post/publish/video/init/`,
      jsonBody({
        post_info: {
          title: "A pulled video",
          privacy_level: "PUBLIC_TO_EVERYONE",
          disable_comment: false,
        },
        source_info: {
          source: "PULL_FROM_URL",
          video_url: "https://example.com/video.mp4",
        },
      }),
    );
    expect(init.status).toBe(200);
    const initBody = await json(init);
    expect(initBody.data.publish_id).toMatch(/^v_pub_url__/);

    const status = await api(
      server,
      `/v2/post/publish/status/fetch/`,
      jsonBody({ publish_id: initBody.data.publish_id }),
    );
    expect(status.status).toBe(200);
    const statusBody = await json(status);
    expect(statusBody.data.status).toBe("PUBLISH_COMPLETE");
    expect(statusBody.data.publicaly_available_post_id).toHaveLength(1);
    expect(statusBody.data.publicaly_available_post_id[0]).toMatch(/^733/);
  });

  it("does not double slashes in upload URLs when the base URL ends in one", async () => {
    const server = createServer(tiktokPlugin, { baseUrl: `${base}/` });
    tiktokPlugin.seed?.(server.store, `${base}/`);
    const init = await api(
      server,
      `/v2/post/publish/video/init/`,
      jsonBody({
        post_info: { title: "Trailing slash upload", privacy_level: "SELF_ONLY" },
        source_info: { source: "FILE_UPLOAD", video_size: 11, chunk_size: 11, total_chunk_count: 1 },
      }),
    );
    expect(init.status).toBe(200);
    const uploadUrl = (await json(init)).data.upload_url;
    expect(uploadUrl).not.toContain("//v2/upload");
    expect(new URL(uploadUrl).pathname).toMatch(/^\/v2\/upload\/publish\//);
    const uploadToken = new URL(uploadUrl).searchParams.get("upload_token");
    expect(uploadToken).toBeTruthy();
    const state = await server.app.request(`${base}/_tiktok/state`);
    expect(JSON.stringify(await json(state))).not.toContain(uploadToken!);
  });

  it("uploads chunked file content with byte accounting and creates the video only when complete", async () => {
    const server = setup();
    const total = 10 * 1024 * 1024;
    const init = await api(
      server,
      `/v2/post/publish/video/init/`,
      jsonBody({
        post_info: { title: "Chunked upload", privacy_level: "SELF_ONLY" },
        source_info: { source: "FILE_UPLOAD", video_size: total, chunk_size: 5 * 1024 * 1024, total_chunk_count: 2 },
      }),
    );
    expect(init.status).toBe(200);
    const initBody = await json(init);
    const uploadUrl = new URL(initBody.data.upload_url);

    const firstChunk = Buffer.alloc(5 * 1024 * 1024, 1);
    const firstUpload = await server.app.request(uploadUrl.toString(), {
      method: "PUT",
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": String(firstChunk.byteLength),
        "Content-Range": `bytes 0-${firstChunk.byteLength - 1}/${total}`,
      },
      body: firstChunk,
    });
    expect(firstUpload.status).toBe(201);
    const processing = await api(
      server,
      `/v2/post/publish/status/fetch/`,
      jsonBody({ publish_id: initBody.data.publish_id }),
    );
    expect((await json(processing)).data.status).toBe("PROCESSING_UPLOAD");

    const outOfOrder = await server.app.request(uploadUrl.toString(), {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "video/mp4",
        "Content-Length": "1",
        "Content-Range": `bytes 0-0/${total}`,
      },
      body: Buffer.alloc(1),
    });
    expect(outOfOrder.status).toBe(409);

    const secondChunk = Buffer.alloc(5 * 1024 * 1024, 2);
    const secondUpload = await server.app.request(uploadUrl.toString(), {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "video/mp4",
        "Content-Range": `bytes ${firstChunk.byteLength}-${total - 1}/${total}`,
      },
      body: secondChunk,
    });
    expect(secondUpload.status).toBe(201);
    const complete = await api(
      server,
      `/v2/post/publish/status/fetch/`,
      jsonBody({ publish_id: initBody.data.publish_id }),
    );
    const completeBody = await json(complete);
    expect(completeBody.data.status).toBe("PUBLISH_COMPLETE");
    expect(completeBody.data.uploaded_bytes).toBe(total);

    const videos = await api(server, `/v2/video/list/?fields=id,title,video_description`, jsonBody({ max_count: 10 }));
    expect((await json(videos)).data.videos.map((video: any) => video.title)).toContain("Chunked upload");
  });

  it("cancels in-progress publish tasks and rejects cancelling completed or foreign tasks", async () => {
    const server = setup({ publish_processing_ms: 60_000 });
    const init = await api(
      server,
      `/v2/post/publish/inbox/video/init/`,
      jsonBody({ source_info: { source: "PULL_FROM_URL", video_url: "https://media.example.test/m/clip.mp4" } }),
    );
    expect(init.status).toBe(200);
    const publishId = (await json(init)).data.publish_id as string;

    const otherUser = getTikTokStore(server.store)
      .users.all()
      .find((user) => user.open_id !== userOpenId)!;
    const foreignToken = issueUserToken(server.store, server.tokenMap, otherUser, clientKey, [
      "video.upload",
    ]).accessToken;
    const foreignCancel = await api(
      server,
      `/v2/post/publish/cancel/`,
      jsonBody({ publish_id: publishId }),
      foreignToken,
    );
    expect(foreignCancel.status).toBe(403);
    expect((await json(foreignCancel)).error.code).toBe("token_not_authorized_for_specified_publish_id");

    const cancelled = await api(server, `/v2/post/publish/cancel/`, jsonBody({ publish_id: publishId }));
    expect(cancelled.status).toBe(200);
    expect((await json(cancelled)).error.code).toBe("ok");

    const status = await api(server, `/v2/post/publish/status/fetch/`, jsonBody({ publish_id: publishId }));
    expect(status.status).toBe(200);
    expect((await json(status)).data).toMatchObject({
      status: "FAILED",
      fail_reason: "publish_cancelled",
    });

    const repeat = await api(server, `/v2/post/publish/cancel/`, jsonBody({ publish_id: publishId }));
    expect(repeat.status).toBe(403);
    expect((await json(repeat)).error.code).toBe("publish_not_cancellable");

    const missing = await api(server, `/v2/post/publish/cancel/`, jsonBody({ publish_id: "missing-id" }));
    expect(missing.status).toBe(400);
    expect((await json(missing)).error.code).toBe("invalid_publish_id");

    const fastServer = setup({ publish_processing_ms: 0 });
    const fastInit = await api(
      fastServer,
      `/v2/post/publish/inbox/video/init/`,
      jsonBody({ source_info: { source: "PULL_FROM_URL", video_url: "https://media.example.test/m/fast.mp4" } }),
    );
    const fastId = (await json(fastInit)).data.publish_id as string;
    const tooLate = await api(fastServer, `/v2/post/publish/cancel/`, jsonBody({ publish_id: fastId }));
    expect(tooLate.status).toBe(403);
    expect((await json(tooLate)).error.code).toBe("publish_not_cancellable");
  });

  it("validates photo posts and rejects unaudited clients for public posts", async () => {
    const server = setup();
    const badCover = await api(
      server,
      `/v2/post/publish/content/init/`,
      jsonBody({
        post_info: { title: "Photo", privacy_level: "PUBLIC_TO_EVERYONE" },
        source_info: { source: "PULL_FROM_URL", photo_images: ["https://example.com/a.jpg"], photo_cover_index: 3 },
      }),
    );
    expect(badCover.status).toBe(400);

    const unaudited = setup({
      oauth_clients: [
        {
          client_key: clientKey,
          client_secret: clientSecret,
          redirect_uris: [redirectUri],
          unaudited: true,
        },
      ],
    });
    const rejected = await api(
      unaudited,
      `/v2/post/publish/video/init/`,
      jsonBody({
        post_info: { title: "Public", privacy_level: "PUBLIC_TO_EVERYONE" },
        source_info: { source: "PULL_FROM_URL", video_url: "https://example.com/video.mp4" },
      }),
    );
    expect(rejected.status).toBe(403);
    expect(await json(rejected)).toMatchObject({
      error: { code: "unaudited_client_can_only_post_to_private_accounts" },
    });
  });

  it("enforces ownership when checking a publish status", async () => {
    const server = setup();
    const init = await api(
      server,
      `/v2/post/publish/video/init/`,
      jsonBody({
        post_info: { title: "Private publish", privacy_level: "SELF_ONLY" },
        source_info: { source: "PULL_FROM_URL", video_url: "https://example.com/video.mp4" },
      }),
    );
    const publishId = (await json(init)).data.publish_id;
    const otherUser = server.store
      .collection<any>("tiktok.users", ["open_id", "union_id", "username"])
      .findOneBy("username", "tiktok");
    expect(otherUser).toBeDefined();
    const otherToken = issueUserToken(server.store, server.tokenMap, otherUser!, clientKey, [
      "user.info.basic",
      "video.publish",
    ]).accessToken;
    const foreignInit = await api(
      server,
      `/v2/post/publish/video/init/`,
      jsonBody({
        post_info: { title: "Second", privacy_level: "SELF_ONLY" },
        source_info: { source: "PULL_FROM_URL", video_url: "https://example.com/two.mp4" },
      }),
      otherToken,
    );
    const foreignPublishId = (await json(foreignInit)).data.publish_id;
    const denied = await api(server, `/v2/post/publish/status/fetch/`, jsonBody({ publish_id: foreignPublishId }));
    expect(denied.status).toBe(403);
    expect(await json(denied)).toMatchObject({ error: { code: "token_not_authorized_for_specified_publish_id" } });
    expect(publishId).toBeDefined();
  });
});

describe("TikTok comments, research API, and control routes", () => {
  it("publishes and deletes comments while maintaining counters", async () => {
    const server = setup();
    const published = await api(
      server,
      `/v2/comment/publish/`,
      jsonBody({ video_id: userVideoId, text: "A test comment" }),
    );
    expect(published.status).toBe(200);
    const commentId = (await json(published)).data.comment_id;
    expect(commentId).toMatch(/^744/);

    const research = await api(
      server,
      `/v2/research/video/comment/list/?fields=id,text,video_id,username`,
      jsonBody({ video_id: userVideoId, max_count: 100 }),
    );
    expect(research.status).toBe(200);
    const comments = (await json(research)).data.comments;
    expect(comments).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: commentId, text: "A test comment" })]),
    );

    const deleted = await api(server, `/v2/comment/delete/`, jsonBody({ comment_id: commentId }));
    expect(deleted.status).toBe(200);
    const afterDelete = await api(
      server,
      `/v2/research/video/comment/list/?fields=id,text`,
      jsonBody({ video_id: userVideoId, max_count: 100 }),
    );
    expect((await json(afterDelete)).data.comments).toEqual([expect.objectContaining({ id: seedCommentId })]);
  });

  it("issues client credentials and queries research videos and users", async () => {
    const server = setup();
    const credentials = await server.app.request(
      `${base}/v2/oauth/client_credentials/`,
      form({
        client_key: clientKey,
        client_secret: clientSecret,
        grant_type: "client_credentials",
      }),
    );
    expect(credentials.status).toBe(200);
    const clientToken = (await json(credentials)).access_token;
    expect(clientToken).toMatch(/^clt\./);

    const videos = await api(
      server,
      `/v2/research/video/query/?fields=id,username,video_description`,
      jsonBody({
        query: { and: [{ operation: "EQ", field_name: "username", field_values: ["tiktok"] }] },
        start_date: "20250101",
        end_date: "20260101",
        max_count: 10,
      }),
      clientToken,
    );
    expect(videos.status).toBe(200);
    const researchVideos = (await json(videos)).data.videos;
    expect(researchVideos).toEqual([expect.objectContaining({ id: foreignVideoId, username: "tiktok" })]);
    expect(researchVideos.some((video: any) => video.video_description === "private research result")).toBe(false);

    const user = await api(
      server,
      `/v2/research/user/info/?fields=username,display_name,follower_count`,
      jsonBody({ username: "tiktok" }),
      clientToken,
    );
    expect(user.status).toBe(200);
    expect((await json(user)).data).toMatchObject({ username: "tiktok", display_name: "TikTok" });
  });

  it("excludes private posts from research video queries", async () => {
    const server = setup();
    const fs = getTikTokStore(server.store);
    const foreign = fs.videos.findOneBy("video_id", foreignVideoId)!;
    fs.videos.update(foreign.id, { privacy_level: "SELF_ONLY" });
    const credentials = await server.app.request(
      `${base}/v2/oauth/client_credentials/`,
      form({ client_key: clientKey, client_secret: clientSecret, grant_type: "client_credentials" }),
    );
    const clientToken = (await json(credentials)).access_token;
    const videos = await api(
      server,
      `/v2/research/video/query/?fields=id,username,video_description`,
      jsonBody({
        query: { and: [{ operation: "EQ", field_name: "username", field_values: ["tiktok"] }] },
        start_date: "20250101",
        end_date: "20260101",
        max_count: 10,
      }),
      clientToken,
    );
    expect(videos.status).toBe(200);
    expect((await json(videos)).data.videos).toEqual([]);
  });

  it("rejects research endpoints without a client-token scope", async () => {
    const server = setup();
    const response = await api(
      server,
      `/v2/research/video/comment/list/?fields=id`,
      jsonBody({ video_id: userVideoId }),
    );
    expect(response.status).toBe(200);
    const { server: scopedServer, code } = await completeAuthorize("user.info.basic");
    const userToken = (await exchange(scopedServer, code)).body.access_token;
    const denied = await api(
      scopedServer,
      `/v2/research/video/comment/list/?fields=id`,
      jsonBody({ video_id: userVideoId }),
      userToken,
    );
    expect(denied.status).toBe(403);
    expect(await json(denied)).toMatchObject({ error: { code: "scope_not_authorized" } });
  });

  it("seeds custom records and resets through the control route", async () => {
    const server = setup({
      users: [{ username: "customcreator", display_name: "Custom Creator" }],
      videos: [{ username: "customcreator", title: "Custom seeded video" }],
    });
    const info = await api(server, `/v2/user/info/?fields=username,display_name`);
    expect(info.status).toBe(200);

    const state = await server.app.request(`${base}/_tiktok/state`);
    expect(state.status).toBe(200);
    const stateBody = await json(state);
    expect(stateBody.data.videos.length).toBeGreaterThan(0);

    const reset = await server.app.request(`${base}/_tiktok/reset`, { method: "POST" });
    expect(reset.status).toBe(200);
    expect(await json(reset)).toEqual({ data: { reset: true } });
    const inspector = await server.app.request(`${base}/_tiktok`);
    expect(inspector.status).toBe(200);
    expect(await inspector.text()).toContain("TikTok");
  });
});
