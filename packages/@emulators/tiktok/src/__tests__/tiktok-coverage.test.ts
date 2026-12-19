import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import tiktokPlugin, { issueUserToken, seedFromConfig, type TikTokSeedConfig } from "../index.js";
import { getAccessTokens } from "../store.js";

const base = "http://localhost:4021";
const token = "dev-token";
const clientKey = "tiktok-local-app";
const clientSecret = "tiktok-local-secret";
const redirectUri = "http://localhost:3000/api/auth/callback/tiktok";
const userOpenId = "6920000000000000001";
const userVideoId = "7330000000000000001";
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

describe("TikTok control inspector coverage", () => {
  it("renders every inspector tab and exposes JSON state endpoints", async () => {
    const server = setup();
    for (const path of ["/_tiktok/content", "/_tiktok/oauth", "/_tiktok/webhooks"]) {
      const response = await api(server, path, {}, null);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
    }
    const state = await api(server, "/_tiktok/state", {}, null);
    const body = await json(state);
    expect(body.data.users.length).toBeGreaterThan(0);
    expect(body.data.oauth_clients[0].client_secret).toBe("[redacted]");

    const deliveries = await api(server, "/_tiktok/webhook-deliveries", {}, null);
    expect((await json(deliveries)).data).toEqual([]);
  });

  it("redirects browser reset requests back to the inspector", async () => {
    const server = setup();
    const reset = await server.app.request(`${base}/_tiktok/reset`, {
      method: "POST",
      headers: { Accept: "text/html" },
    });
    expect(reset.status).toBe(302);
    expect(reset.headers.get("location")).toBe("/_tiktok");
  });
});

describe("TikTok OAuth coverage", () => {
  function authorizeUrl(extra: Record<string, string> = {}) {
    const params = new URLSearchParams({
      client_key: clientKey,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "user.info.basic",
      ...extra,
    });
    return `/v2/auth/authorize/?${params.toString()}`;
  }

  it("rejects unsupported response types, bad clients, and redirect problems", async () => {
    const server = setup();
    const badType = await server.app.request(`${base}${authorizeUrl({ response_type: "token" })}`);
    expect(badType.status).toBe(400);
    expect(await badType.text()).toContain("response_type");

    const badClient = await server.app.request(`${base}${authorizeUrl({ client_key: "nope" })}`);
    expect((await badClient.text()).length).toBeGreaterThan(0);
    expect(badClient.status).toBe(400);

    const noRedirect = await server.app.request(
      `${base}/v2/auth/authorize/?client_key=${clientKey}&response_type=code&scope=user.info.basic`,
    );
    expect(noRedirect.status).toBe(400);

    const mismatched = await server.app.request(
      `${base}${authorizeUrl({ redirect_uri: "https://evil.example.com/" })}`,
    );
    expect(mismatched.status).toBe(400);
  });

  it("rejects invalid user selection in the callback and redirects on cancel", async () => {
    const server = setup();
    const badUser = await server.app.request(`${base}/v2/auth/authorize/callback/`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: clientKey,
        redirect_uri: redirectUri,
        scope: "user.info.basic",
        open_id: "999999",
      }).toString(),
    });
    expect(badUser.status).toBe(400);

    const cancel = await server.app.request(`${base}/v2/auth/authorize/callback/`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: clientKey,
        redirect_uri: redirectUri,
        scope: "user.info.basic",
        state: "abc123",
        cancel: "1",
      }).toString(),
    });
    expect(cancel.status).toBe(302);
    const location = new URL(cancel.headers.get("location")!);
    expect(location.searchParams.get("error")).toBeTruthy();
  });

  async function authorizeAndGetCode(server: Server, scope = "user.info.basic") {
    const callback = await server.app.request(`${base}/v2/auth/authorize/callback/`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: clientKey,
        redirect_uri: redirectUri,
        scope,
        open_id: userOpenId,
      }).toString(),
    });
    const location = new URL(callback.headers.get("location")!);
    return location.searchParams.get("code")!;
  }

  it("rejects invalid client secrets, grants, and codes on token exchange", async () => {
    const server = setup();
    const badSecret = await server.app.request(
      `${base}/v2/oauth/token/`,
      form({ client_key: clientKey, client_secret: "wrong", grant_type: "authorization_code", code: "x" }),
    );
    expect(badSecret.status).toBe(401);

    const badGrant = await server.app.request(
      `${base}/v2/oauth/token/`,
      form({ client_key: clientKey, client_secret: clientSecret, grant_type: "password" }),
    );
    expect((await json(badGrant)).error).toBeTruthy();

    const unknownCode = await server.app.request(
      `${base}/v2/oauth/token/`,
      form({
        client_key: clientKey,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code: "unknown",
      }),
    );
    expect((await json(unknownCode)).error).toBe("invalid_grant");

    const badRefresh = await server.app.request(
      `${base}/v2/oauth/token/`,
      form({ client_key: clientKey, client_secret: clientSecret, grant_type: "refresh_token", refresh_token: "nope" }),
    );
    expect(badRefresh.status).toBe(401);
  });

  it("rejects redirect mismatches during exchange", async () => {
    const server = setup();
    const code = await authorizeAndGetCode(server);
    const response = await server.app.request(
      `${base}/v2/oauth/token/`,
      form({
        client_key: clientKey,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        redirect_uri: "http://localhost:3000/other",
        code,
      }),
    );
    expect((await json(response)).error).toBe("invalid_grant");
  });

  it("issues client credentials tokens", async () => {
    const server = setup();
    const response = await server.app.request(
      `${base}/v2/oauth/client_credentials/`,
      form({ client_key: clientKey, client_secret: clientSecret, grant_type: "client_credentials" }),
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.access_token).toBeTruthy();
  });

  it("revoke validates client and token input", async () => {
    const server = setup();
    const badClient = await server.app.request(
      `${base}/v2/oauth/revoke/`,
      form({ client_key: "unknown", client_secret: clientSecret, token }),
    );
    expect(badClient.status).toBe(401);

    const noToken = await server.app.request(
      `${base}/v2/oauth/revoke/`,
      form({ client_key: clientKey, client_secret: clientSecret }),
    );
    expect((await json(noToken)).error).toBe("invalid_request");
  });

  it("reports token info for valid tokens and rejects invalid ones", async () => {
    const server = setup();
    const users = server.store.collection<any>("tiktok.users", ["open_id", "union_id", "username"]);
    const user = users.findOneBy("open_id", userOpenId);
    const userToken = issueUserToken(server.store, undefined, user, clientKey, ["user.info.basic"]).accessToken;

    const invalid = await server.app.request(`${base}/v2/oauth/token/info/?access_token=nonsense`);
    expect(invalid.status).toBe(401);

    const valid = await server.app.request(`${base}/v2/oauth/token/info/?access_token=${userToken}`);
    expect(valid.status).toBe(200);

    const tokens = getAccessTokens(server.store);
    const record = tokens.get(userToken)!;
    record.revoked = true;
    const revoked = await server.app.request(`${base}/v2/oauth/token/info/?access_token=${userToken}`);
    expect(revoked.status).toBe(401);
  });
});

describe("TikTok user info and video coverage", () => {
  it("requires fields and validates user fields", async () => {
    const server = setup();
    const missing = await api(server, "/v2/user/info/");
    expect((await json(missing)).error.code).toBe("invalid_param");

    const invalid = await api(server, "/v2/user/info/?fields=bogus_field");
    expect((await json(invalid)).error.message).toContain("Invalid user field");

    const scopedOut = await api(server, "/v2/user/info/?fields=follower_count");
    expect(scopedOut.status).toBe(200);
  });

  it("validates video list pagination bounds", async () => {
    const server = setup();
    const tooHigh = await api(server, "/v2/video/list/?fields=id,title", jsonBody({ max_count: 21 }));
    expect((await json(tooHigh)).error.message).toContain("max_count");

    const zero = await api(server, "/v2/video/list/?fields=id,title", jsonBody({ max_count: 0 }));
    expect((await json(zero)).error.message).toContain("max_count");

    const missingFields = await api(server, "/v2/video/list/", jsonBody({}));
    expect((await json(missingFields)).error.message).toContain("fields");

    const invalidField = await api(server, "/v2/video/list/?fields=bogus", jsonBody({}));
    expect((await json(invalidField)).error.message).toContain("Invalid field");
  });

  it("validates video query input", async () => {
    const server = setup();
    const empty = await api(server, "/v2/video/query/?fields=id", jsonBody({ filters: { video_ids: [] } }));
    expect((await json(empty)).error.message).toContain("video_ids");

    const tooMany = await api(
      server,
      "/v2/video/query/?fields=id",
      jsonBody({ filters: { video_ids: Array.from({ length: 21 }, (_, i) => String(i)) } }),
    );
    expect((await json(tooMany)).error.message).toContain("video_ids");

    const unknownIds = await api(server, "/v2/video/query/?fields=id", jsonBody({ filters: { video_ids: ["999"] } }));
    expect(unknownIds.status).toBe(200);
    expect((await json(unknownIds)).data.videos).toEqual([]);
  });
});

describe("TikTok publish validation coverage", () => {
  function initVideo(server: Server, data: Record<string, unknown>) {
    return api(server, "/v2/post/publish/video/init/", jsonBody(data));
  }

  it("rejects invalid source info and post modes", async () => {
    const server = setup();
    const noSource = await initVideo(server, { post_info: {} });
    expect((await json(noSource)).error.message).toContain("source_info.source");

    const badPostMode = await initVideo(server, {
      post_info: {},
      source_info: { source: "PULL_FROM_URL", video_url: "https://example.com/v.mp4" },
      post_mode: "BOGUS",
    });
    expect((await json(badPostMode)).error.message).toContain("post_mode");

    const badSource = await initVideo(server, {
      post_info: {},
      source_info: { source: "MAGIC" },
    });
    expect((await json(badSource)).error.message).toContain("FILE_UPLOAD or PULL_FROM_URL");

    const badVideoUrl = await initVideo(server, {
      post_info: {},
      source_info: { source: "PULL_FROM_URL", video_url: "not-a-url" },
    });
    expect((await json(badVideoUrl)).error.message).toContain("video_url");
  });

  it("validates post info privacy and boolean fields", async () => {
    const server = setup();
    const source = { source: "PULL_FROM_URL", video_url: "https://example.com/v.mp4" };

    const badPrivacy = await initVideo(server, { post_info: { privacy_level: "EVERYONE" }, source_info: source });
    expect((await json(badPrivacy)).error.message).toContain("privacy_level");

    const followerVideo = await initVideo(server, {
      post_info: { privacy_level: "FOLLOWER_OF_CREATOR" },
      source_info: source,
    });
    expect((await json(followerVideo)).error.code).toBe("privacy_level_option_mismatch");

    const badBoolean = await initVideo(server, {
      post_info: { privacy_level: "SELF_ONLY", disable_comment: "yes" },
      source_info: source,
    });
    expect((await json(badBoolean)).error.message).toContain("boolean");

    const brandedNoPrivacy = await initVideo(server, {
      post_info: { brand_content_toggle: true },
      source_info: source,
    });
    expect((await json(brandedNoPrivacy)).error.message).toContain("privacy_level is required");
  });

  it("validates file upload sizing parameters", async () => {
    const server = setup();
    const baseSource = { source: "FILE_UPLOAD", video_size: 1000, chunk_size: 1000, total_chunk_count: 1 };
    const zeroSize = await initVideo(server, {
      post_info: { privacy_level: "SELF_ONLY" },
      source_info: { ...baseSource, video_size: 0 },
    });
    expect((await json(zeroSize)).error.message).toContain("video_size");

    const smallChunks = await initVideo(server, {
      post_info: { privacy_level: "SELF_ONLY" },
      source_info: { source: "FILE_UPLOAD", video_size: 6 * 1024 * 1024, chunk_size: 1024, total_chunk_count: 6144 },
    });
    expect((await json(smallChunks)).error.message).toContain("5 MB");

    const hugeChunks = await initVideo(server, {
      post_info: { privacy_level: "SELF_ONLY" },
      source_info: {
        source: "FILE_UPLOAD",
        video_size: 65 * 1024 * 1024,
        chunk_size: 65 * 1024 * 1024,
        total_chunk_count: 1,
      },
    });
    expect((await json(hugeChunks)).error.message).toContain("64 MB");

    const mismatch = await initVideo(server, {
      post_info: { privacy_level: "SELF_ONLY" },
      source_info: { source: "FILE_UPLOAD", video_size: 1000, chunk_size: 1000, total_chunk_count: 5 },
    });
    expect((await json(mismatch)).error.message).toContain("total_chunk_count");
  });

  it("validates photo post input", async () => {
    const server = setup();
    const fileUpload = await api(
      server,
      "/v2/post/publish/content/init/",
      jsonBody({ post_info: { privacy_level: "SELF_ONLY" }, source_info: { source: "FILE_UPLOAD", video_size: 1 } }),
    );
    expect((await json(fileUpload)).error.message).toContain("PULL_FROM_URL");

    const noImages = await api(
      server,
      "/v2/post/publish/content/init/",
      jsonBody({
        post_info: { privacy_level: "SELF_ONLY" },
        source_info: { source: "PULL_FROM_URL", photo_images: [] },
      }),
    );
    expect((await json(noImages)).error.message).toContain("photo_images");

    const badImages = await api(
      server,
      "/v2/post/publish/content/init/",
      jsonBody({
        post_info: { privacy_level: "SELF_ONLY" },
        source_info: { source: "PULL_FROM_URL", photo_images: ["not-a-url"] },
      }),
    );
    expect((await json(badImages)).error.message).toContain("photo_images");

    const badCover = await api(
      server,
      "/v2/post/publish/content/init/",
      jsonBody({
        post_info: { privacy_level: "SELF_ONLY" },
        source_info: { source: "PULL_FROM_URL", photo_images: ["https://example.com/a.jpg"], photo_cover_index: 4 },
      }),
    );
    expect((await json(badCover)).error.message).toContain("photo_cover_index");

    const valid = await api(
      server,
      "/v2/post/publish/content/init/",
      jsonBody({
        post_info: { privacy_level: "SELF_ONLY" },
        source_info: { source: "PULL_FROM_URL", photo_images: ["https://example.com/a.jpg"] },
      }),
    );
    expect(valid.status).toBe(200);
  });

  it("enforces the inbox pending limit", async () => {
    const server = setup();
    for (let index = 0; index < 5; index += 1) {
      const response = await api(
        server,
        "/v2/post/publish/inbox/video/init/",
        jsonBody({
          post_info: {},
          source_info: { source: "PULL_FROM_URL", video_url: `https://example.com/v${index}.mp4` },
        }),
      );
      expect(response.status).toBe(200);
    }
    const overLimit = await api(
      server,
      "/v2/post/publish/inbox/video/init/",
      jsonBody({ post_info: {}, source_info: { source: "PULL_FROM_URL", video_url: "https://example.com/vx.mp4" } }),
    );
    expect((await json(overLimit)).error.code).toBe("spam_risk_too_many_posts");
  });

  it("rejects creator info without publish scopes", async () => {
    const server = setup({ strict_tokens: true } as any);
    const users = server.store.collection<any>("tiktok.users", ["open_id", "union_id", "username"]);
    const user = users.findOneBy("open_id", userOpenId);
    const limitedToken = issueUserToken(server.store, undefined, user, clientKey, ["user.info.basic"]).accessToken;
    const response = await api(server, "/v2/post/publish/creator_info/query/", jsonBody({}), limitedToken);
    expect((await json(response)).error.code).toBe("scope_not_authorized");
  });
});

describe("TikTok upload and publish lifecycle coverage", () => {
  async function initFileUpload(server: Server, size = 11) {
    const response = await api(
      server,
      "/v2/post/publish/video/init/",
      jsonBody({
        post_info: { privacy_level: "SELF_ONLY" },
        source_info: { source: "FILE_UPLOAD", video_size: size, chunk_size: size, total_chunk_count: 1 },
      }),
    );
    return json(response);
  }

  it("validates upload chunk requests", async () => {
    const server = setup();
    const created = await initFileUpload(server);
    const uploadUrl = new URL(created.data.upload_url);
    const path = `${uploadUrl.pathname}${uploadUrl.search}`;

    const badType = await server.app.request(`${base}${path}`, {
      method: "PUT",
      headers: { "Content-Type": "text/plain", "Content-Range": "bytes 0-10/11" },
      body: Buffer.from("hello video"),
    });
    expect((await json(badType)).error.message).toContain("Content-Type");

    const badRange = await server.app.request(`${base}${path}`, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4", "Content-Range": "bogus" },
      body: Buffer.from("hello video"),
    });
    expect((await json(badRange)).error.message).toContain("Content-Range");

    const wrongTotal = await server.app.request(`${base}${path}`, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4", "Content-Range": "bytes 0-10/12" },
      body: Buffer.from("hello video"),
    });
    expect((await json(wrongTotal)).error.message).toContain("video_size");

    const outOfOrder = await server.app.request(`${base}${path}`, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4", "Content-Range": "bytes 1-10/11" },
      body: Buffer.from("hello vide"),
    });
    expect(outOfOrder.status).toBe(409);

    const badBounds = await server.app.request(`${base}${path}`, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4", "Content-Range": "bytes 0-11/11" },
      body: Buffer.from("abc"),
    });
    expect((await json(badBounds)).error.message).toContain("bounds");

    const unknownPublish = await server.app.request(`${base}/v2/upload/publish/v.f_InvalidPublish/?upload_token=x`, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4", "Content-Range": "bytes 0-1/2" },
      body: Buffer.from("ab"),
    });
    expect((await json(unknownPublish)).error.code).toBe("invalid_publish_id");
  });

  it("rejects uploads without authorization", async () => {
    const server = setup();
    const created = await initFileUpload(server);
    const uploadUrl = new URL(created.data.upload_url);
    const noAuth = await server.app.request(`${base}${uploadUrl.pathname}`, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4", "Content-Range": "bytes 0-10/11" },
      body: Buffer.from("hello video"),
    });
    expect(noAuth.status).toBe(403);
  });

  it("rejects expired upload URLs", async () => {
    const server = setup();
    const created = await initFileUpload(server);
    const publishes = server.store.collection<any>("tiktok.publishes", ["publish_id", "user_open_id", "video_id"]);
    const record = publishes.findOneBy("publish_id", created.data.publish_id);
    publishes.update(record.id, { upload_expires_at: Date.now() - 1000 });
    const uploadUrl = new URL(created.data.upload_url);
    const response = await server.app.request(`${base}${uploadUrl.pathname}${uploadUrl.search}`, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4", "Content-Range": "bytes 0-10/11" },
      body: Buffer.from("hello video"),
    });
    expect((await json(response)).error.message).toContain("expired");
  });

  it("validates publish status and cancel input", async () => {
    const server = setup();
    const missing = await api(server, "/v2/post/publish/status/fetch/", jsonBody({}));
    expect((await json(missing)).error.code).toBe("invalid_publish_id");

    const cancelMissing = await api(server, "/v2/post/publish/cancel/", jsonBody({ publish_id: "nope" }));
    expect((await json(cancelMissing)).error.code).toBe("invalid_publish_id");

    const created = await api(
      server,
      "/v2/post/publish/video/init/",
      jsonBody({
        post_info: { privacy_level: "SELF_ONLY" },
        source_info: { source: "PULL_FROM_URL", video_url: "https://example.com/v.mp4" },
      }),
    );
    const publishId = (await json(created)).data.publish_id;
    const status = await api(server, "/v2/post/publish/status/fetch/", jsonBody({ publish_id: publishId }));
    expect(status.status).toBe(200);

    const cancelCompleted = await api(server, "/v2/post/publish/cancel/", jsonBody({ publish_id: publishId }));
    expect((await json(cancelCompleted)).error.code).toBe("publish_not_cancellable");
  });
});

describe("TikTok comment coverage", () => {
  it("validates comment creation input", async () => {
    const server = setup();
    const empty = await api(server, "/v2/comment/publish/", jsonBody({ video_id: userVideoId, text: " " }));
    expect((await json(empty)).error.message).toContain("150");

    const tooLong = await api(
      server,
      "/v2/comment/publish/",
      jsonBody({ video_id: userVideoId, text: "x".repeat(151) }),
    );
    expect((await json(tooLong)).error.message).toContain("150");

    const noVideo = await api(server, "/v2/comment/publish/", jsonBody({ video_id: "999", text: "hi" }));
    expect(noVideo.status).toBe(404);

    const badParent = await api(
      server,
      "/v2/comment/publish/",
      jsonBody({ video_id: userVideoId, text: "hi", comment_id: "999" }),
    );
    expect(noVideo.status).toBe(404);
    expect(badParent.status).toBe(404);

    const reply = await api(
      server,
      "/v2/comment/publish/",
      jsonBody({ video_id: userVideoId, text: "a reply", comment_id: seedCommentId }),
    );
    expect(reply.status).toBe(200);
  });

  it("validates comment deletion", async () => {
    const server = setup();
    const missing = await api(server, "/v2/comment/delete/", jsonBody({ comment_id: "999" }));
    expect(missing.status).toBe(404);

    const foreign = await api(server, "/v2/comment/delete/", jsonBody({ comment_id: seedCommentId }));
    expect(foreign.status).toBe(403);
  });
});

describe("TikTok research API coverage", () => {
  function clientTokenSetup() {
    return setup();
  }

  async function clientToken(server: Server) {
    const response = await server.app.request(
      `${base}/v2/oauth/client_credentials/`,
      form({ client_key: clientKey, client_secret: clientSecret, grant_type: "client_credentials" }),
    );
    return (await json(response)).access_token as string;
  }

  it("validates comment list input", async () => {
    const server = clientTokenSetup();
    const research = await clientToken(server);
    const neither = await api(server, "/v2/research/video/comment/list/?fields=id,text", jsonBody({}), research);
    expect((await json(neither)).error.message).toContain("exactly one");

    const both = await api(
      server,
      "/v2/research/video/comment/list/?fields=id,text",
      jsonBody({ video_id: userVideoId, comment_id: seedCommentId }),
      research,
    );
    expect((await json(both)).error.message).toContain("exactly one");

    const badCount = await api(
      server,
      "/v2/research/video/comment/list/?fields=id,text",
      jsonBody({ video_id: userVideoId, max_count: 101 }),
      research,
    );
    expect((await json(badCount)).error.message).toContain("max_count");

    const replies = await api(
      server,
      "/v2/research/video/comment/list/?fields=id,text",
      jsonBody({ comment_id: seedCommentId }),
      research,
    );
    expect(replies.status).toBe(200);

    const missingFields = await api(
      server,
      "/v2/research/video/comment/list/",
      jsonBody({ video_id: userVideoId }),
      research,
    );
    expect((await json(missingFields)).error.message).toContain("fields");
  });

  it("validates research video query input and filters", async () => {
    const server = clientTokenSetup();
    const research = await clientToken(server);

    const noDates = await api(server, "/v2/research/video/query/?fields=id", jsonBody({}), research);
    expect((await json(noDates)).error.message).toContain("start_date");

    const badOrder = await api(
      server,
      "/v2/research/video/query/?fields=id",
      jsonBody({ start_date: "20260102", end_date: "20260101" }),
      research,
    );
    expect((await json(badOrder)).error.message).toContain("start_date");

    const badCount = await api(
      server,
      "/v2/research/video/query/?fields=id",
      jsonBody({ start_date: "20200101", end_date: "20300101", max_count: 0 }),
      research,
    );
    expect((await json(badCount)).error.message).toContain("max_count");

    const byUsername = await api(
      server,
      "/v2/research/video/query/?fields=id,username",
      jsonBody({
        start_date: "20200101",
        end_date: "20300101",
        query: { and: [{ field_name: "username", field_values: ["tiktokapitestuser"] }] },
      }),
      research,
    );
    const body = await json(byUsername);
    expect(body.data.videos.every((video: any) => video.username === "tiktokapitestuser")).toBe(true);

    const byKeyword = await api(
      server,
      "/v2/research/video/query/?fields=id",
      jsonBody({
        start_date: "20200101",
        end_date: "20300101",
        query: { and: [{ field_name: "keyword", field_values: ["second count"] }] },
      }),
      research,
    );
    expect((await json(byKeyword)).data.videos.length).toBe(1);

    const byHashtag = await api(
      server,
      "/v2/research/video/query/?fields=id",
      jsonBody({
        start_date: "20200101",
        end_date: "20300101",
        query: { and: [{ field_name: "hashtag_name", field_values: ["emulation"] }] },
      }),
      research,
    );
    expect((await json(byHashtag)).data.videos.length).toBeGreaterThan(0);

    const byDate = await api(
      server,
      "/v2/research/video/query/?fields=id",
      jsonBody({
        start_date: "20200101",
        end_date: "20300101",
        query: { and: [{ field_name: "create_date", operation: "GT", field_values: ["20250101"] }] },
      }),
      research,
    );
    expect((await json(byDate)).data.videos.length).toBeGreaterThan(0);

    const byVideoId = await api(
      server,
      "/v2/research/video/query/?fields=id",
      jsonBody({
        start_date: "20200101",
        end_date: "20300101",
        query: { or: [{ field_name: "video_id", field_values: [userVideoId] }] },
      }),
      research,
    );
    expect((await json(byVideoId)).data.videos.length).toBe(1);
  });

  it("validates research user info input", async () => {
    const server = clientTokenSetup();
    const research = await clientToken(server);

    const missingFields = await api(server, "/v2/research/user/info/", jsonBody({ username: "tiktok" }), research);
    expect((await json(missingFields)).error.message).toContain("fields");

    const invalidField = await api(
      server,
      "/v2/research/user/info/?fields=bogus",
      jsonBody({ username: "tiktok" }),
      research,
    );
    expect((await json(invalidField)).error.message).toContain("Invalid user field");

    const unknown = await api(
      server,
      "/v2/research/user/info/?fields=display_name",
      jsonBody({ username: "ghost" }),
      research,
    );
    expect(unknown.status).toBe(404);

    const valid = await api(
      server,
      "/v2/research/user/info/?fields=display_name",
      jsonBody({ username: "tiktok" }),
      research,
    );
    expect(valid.status).toBe(200);
  });
});
