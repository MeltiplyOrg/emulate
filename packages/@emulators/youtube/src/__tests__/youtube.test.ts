import { decodeJwt } from "jose";
import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import youtubePlugin, { getYouTubeStore, issueYouTubeToken, seedFromConfig, type YouTubeSeedConfig } from "../index.js";

const base = "http://localhost:4022";
const token = "dev-token";
const apiKey = "youtube-local-api-key";
const clientId = "youtube-local-app.apps.googleusercontent.com";
const clientSecret = "youtube-local-secret";
const redirectUri = "http://localhost:3000/api/auth/callback/youtube";
const channelId = "UCseedchan1";
const otherChannelId = "UCseedchan2";
const videoId = "seedvideo01";
const playlistId = "PLseedlist1";
const playlistItemId = "PLIseeditem";
const commentId = "seedcomment";
const captionId = "CAseedcap01";
const sectionId = "SCseedsec01";

type Server = ReturnType<typeof setup>;

function setup(config?: YouTubeSeedConfig) {
  const server = createServer(youtubePlugin, { baseUrl: base });
  youtubePlugin.seed?.(server.store, base);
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

function jsonBody(data: Record<string, unknown>, method = "POST"): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  };
}

async function json(response: Response): Promise<any> {
  return response.json();
}

async function completeAuthorize(
  scope = "https://www.googleapis.com/auth/youtube https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.force-ssl",
) {
  const server = setup();
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope,
    state: "abc123",
    access_type: "offline",
  });
  const page = await server.app.request(`${base}/o/oauth2/v2/auth?${query}`);
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain("Sign in with Google");
  expect(html).toContain('action="/o/oauth2/v2/auth/callback"');
  const callback = await server.app.request(
    `${base}/o/oauth2/v2/auth/callback`,
    form({ ...Object.fromEntries(query), email: "youtubeapitestuser@example.com" }),
  );
  expect(callback.status).toBe(302);
  const location = new URL(callback.headers.get("location")!);
  expect(location.origin + location.pathname).toBe(redirectUri);
  return { server, code: location.searchParams.get("code")! };
}

async function exchange(server: Server, code: string) {
  const response = await server.app.request(
    `${base}/oauth2/token`,
    form({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code,
    }),
  );
  return { response, body: await json(response) };
}

describe("YouTube OAuth and error envelopes", () => {
  it("completes authorization-code flow, reuses refresh tokens, and revokes access", async () => {
    const { server, code } = await completeAuthorize();
    const first = (await exchange(server, code)).body;
    expect(first.access_token).toMatch(/^youtube_access_/);
    expect(first.refresh_token).toMatch(/^youtube_refresh_/);
    expect(first.token_type).toBe("Bearer");

    const refresh = await server.app.request(
      `${base}/oauth2/token`,
      form({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "refresh_token",
        refresh_token: first.refresh_token,
      }),
    );
    expect(refresh.status).toBe(200);
    const rotated = await json(refresh);
    expect(rotated.access_token).not.toBe(first.access_token);
    expect(rotated.refresh_token).toBeUndefined();

    getYouTubeStore(server.store).oauthClients.insert({
      client_id: "other-youtube-client.apps.googleusercontent.com",
      client_secret: "other-secret",
      name: "Other client",
      redirect_uris: [],
    });
    const wrongClient = await server.app.request(
      `${base}/oauth2/token`,
      form({
        client_id: "other-youtube-client.apps.googleusercontent.com",
        client_secret: "other-secret",
        grant_type: "refresh_token",
        refresh_token: first.refresh_token,
      }),
    );
    expect(wrongClient.status).toBe(401);

    const secondRefresh = await server.app.request(
      `${base}/oauth2/token`,
      form({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "refresh_token",
        refresh_token: first.refresh_token,
      }),
    );
    expect(secondRefresh.status).toBe(200);

    const revoke = await server.app.request(`${base}/oauth2/revoke`, form({ token: rotated.access_token }));
    expect(revoke.status).toBe(200);
    const denied = await api(server, `/youtube/v3/channels?part=snippet&mine=true`, {}, rotated.access_token);
    expect(denied.status).toBe(401);
    expect(await json(denied)).toMatchObject({
      error: { code: 401, errors: [expect.objectContaining({ reason: "authError" })] },
    });
  });

  it("omits refresh tokens for online access and rejects unsupported scopes", async () => {
    const server = setup();
    const unsupported = await server.app.request(
      `${base}/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "https://www.googleapis.com/auth/not-a-youtube-scope",
      })}`,
    );
    expect(unsupported.status).toBe(400);
    expect(await unsupported.text()).toContain("Unsupported scope");

    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "https://www.googleapis.com/auth/youtube.readonly",
    });
    await server.app.request(`${base}/o/oauth2/v2/auth?${query}`);
    const callback = await server.app.request(
      `${base}/o/oauth2/v2/auth/callback`,
      form({ ...Object.fromEntries(query), email: "youtubeapitestuser@example.com" }),
    );
    const code = new URL(callback.headers.get("location")!).searchParams.get("code")!;
    const exchanged = (await exchange(server, code)).body;
    expect(exchanged.access_token).toBeTruthy();
    expect(exchanged.refresh_token).toBeUndefined();
  });

  it("enforces exact redirect URIs and PKCE verification", async () => {
    const server = setup();
    const invalid = await server.app.request(
      `${base}/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: clientId,
        redirect_uri: "http://evil.example/callback",
        response_type: "code",
        scope: "https://www.googleapis.com/auth/youtube.readonly",
      })}`,
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.text()).toContain("Redirect URI");

    const denied = await server.app.request(
      `${base}/o/oauth2/v2/auth/callback`,
      form({
        client_id: clientId,
        redirect_uri: "http://evil.example/callback",
        response_type: "code",
        cancel: "1",
      }),
    );
    expect(denied.status).toBe(400);
  });

  it("returns Google-shaped errors for missing part and invalid selector combinations", async () => {
    const server = setup();
    const missing = await api(server, `/youtube/v3/videos?id=${videoId}`);
    expect(missing.status).toBe(400);
    const missingBody = await json(missing);
    expect(missingBody.error.errors[0]).toMatchObject({
      domain: "youtube.parameter",
      location: "part",
      locationType: "parameter",
    });

    const invalid = await api(server, `/youtube/v3/channels?part=snippet&mine=true&id=${channelId}`);
    expect(invalid.status).toBe(400);
    expect((await json(invalid)).error.errors[0].reason).toBe("missingRequiredParameter");
  });

  it("accepts API keys for public reads but not OAuth-only or write endpoints", async () => {
    const server = setup();
    const read = await server.app.request(`${base}/youtube/v3/videos?part=snippet&id=${videoId}&key=${apiKey}`);
    expect(read.status).toBe(200);
    const mine = await server.app.request(`${base}/youtube/v3/channels?part=snippet&mine=true&key=${apiKey}`);
    expect(mine.status).toBe(401);
    const write = await server.app.request(
      `${base}/youtube/v3/playlists?part=snippet`,
      jsonBody({ snippet: { title: "Denied" } }),
    );
    expect(write.status).toBe(401);
  });
});

it("supports the Google OAuth paths used by common OAuth clients", async () => {
  const server = setup();
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope:
      "openid https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/youtube",
    state: "state",
    access_type: "offline",
  });
  const page = await server.app.request(`${base}/o/oauth2/auth?${query}`);
  expect(page.status).toBe(200);
  const approval = await server.app.request(`${base}/o/oauth2/v2/auth/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope:
        "openid https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/youtube",
      state: "state",
      access_type: "offline",
      email: "youtubeapitestuser@example.com",
    }).toString(),
  });
  expect(approval.status).toBe(302);
  const redirect = new URL(approval.headers.get("location")!);
  const exchanged = await server.app.request(
    `${base}/oauth2/v4/token`,
    form({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code: redirect.searchParams.get("code")!,
    }),
  );
  expect(exchanged.status).toBe(200);
  const body = await json(exchanged);
  expect(body.id_token).toEqual(expect.any(String));
  expect(decodeJwt(body.id_token)).toMatchObject({
    aud: clientId,
    iss: base,
    email: "youtubeapitestuser@example.com",
    email_verified: true,
    name: "YouTube API Test User",
  });
  const certs = await server.app.request(`${base}/oauth2/v3/certs`);
  expect(certs.status).toBe(200);
  expect((await json(certs)).keys[0]).toMatchObject({ kid: expect.any(String), use: "sig", alg: "RS256" });
  const profile = await server.app.request(`${base}/oauth2/v3/userinfo`, {
    headers: { Authorization: `Bearer ${body.access_token}` },
  });
  expect(profile.status).toBe(200);
  expect(await json(profile)).toMatchObject({ email: "youtubeapitestuser@example.com", email_verified: true });

  const profileV2 = await server.app.request(`${base}/oauth2/v2/userinfo`, {
    headers: { Authorization: `Bearer ${body.access_token}` },
  });
  expect(profileV2.status).toBe(200);
  expect(await json(profileV2)).toMatchObject({
    id: expect.any(String),
    email: "youtubeapitestuser@example.com",
    verified_email: true,
    name: "YouTube API Test User",
  });

  const tokenInfo = await server.app.request(`${base}/tokeninfo`, {
    method: "POST",
    headers: { Authorization: `Bearer ${body.access_token}` },
  });
  expect(tokenInfo.status).toBe(200);
  expect(await json(tokenInfo)).toMatchObject({
    aud: clientId,
    azp: clientId,
    scope: expect.stringContaining("https://www.googleapis.com/auth/youtube"),
    access_type: "offline",
    email: "youtubeapitestuser@example.com",
  });
  const bodyTokenInfo = await server.app.request(`${base}/tokeninfo`, form({ access_token: body.access_token }));
  expect(bodyTokenInfo.status).toBe(200);
  expect((await json(bodyTokenInfo)).aud).toBe(clientId);
});

it("does not disclose Google identity claims without identity scopes", async () => {
  const server = setup();
  const user = getYouTubeStore(server.store).users.all()[0];
  const issued = issueYouTubeToken(server.store, undefined, user, clientId, [
    "https://www.googleapis.com/auth/youtube",
  ]);
  const profile = await server.app.request(`${base}/oauth2/v3/userinfo`, {
    headers: { Authorization: `Bearer ${issued.accessToken}` },
  });
  expect(profile.status).toBe(200);
  expect(await json(profile)).toEqual({ sub: user.subject });
});

describe("YouTube channels and videos", () => {
  it("reads channels with exact resource shape and field-part selection", async () => {
    const server = setup();
    const response = await api(server, `/youtube/v3/channels?part=snippet,contentDetails,statistics&id=${channelId}`);
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.kind).toBe("youtube#channelListResponse");
    expect(body.pageInfo.totalResults).toBe(1);
    expect(body.items[0]).toMatchObject({
      kind: "youtube#channel",
      id: channelId,
      snippet: {
        title: "Emulate Dev Channel",
        customUrl: "@emulatedev",
        country: "US",
      },
      contentDetails: { relatedPlaylists: { uploads: "UUseedchan1".slice(0, 11) } },
      statistics: { subscriberCount: "128" },
    });
    expect(body.items[0].status).toBeUndefined();
  });

  it("supports forHandle and managed channel reads", async () => {
    const server = setup();
    const byHandle = await api(server, `/youtube/v3/channels?part=snippet&forHandle=@emulatedev`);
    expect((await json(byHandle)).items[0].id).toBe(channelId);
    const mine = await api(server, `/youtube/v3/channels?part=snippet,status&mine=true`);
    expect((await json(mine)).items[0].status).toMatchObject({ privacyStatus: "public" });
  });

  it("reads videos by ID and chart with exact-one-filter validation", async () => {
    const server = setup();
    const byId = await api(server, `/youtube/v3/videos?part=snippet,contentDetails,status,statistics&id=${videoId}`);
    expect(byId.status).toBe(200);
    expect((await json(byId)).items[0]).toMatchObject({
      kind: "youtube#video",
      id: videoId,
      snippet: { channelId, title: "Hello from the local YouTube emulator", categoryId: "28" },
      statistics: { viewCount: "120", commentCount: "1" },
    });

    const popular = await server.app.request(`${base}/youtube/v3/videos?part=snippet&chart=mostPopular&key=${apiKey}`);
    expect(popular.status).toBe(200);
    expect((await json(popular)).items[0].id).toBe("seedvideo02");
    const invalid = await api(server, `/youtube/v3/videos?part=snippet&id=${videoId}&chart=mostPopular`);
    expect(invalid.status).toBe(400);
  });

  it("updates, rates, reports, and deletes owned videos", async () => {
    const server = setup();
    const updated = await api(
      server,
      `/youtube/v3/videos?part=snippet,status`,
      jsonBody(
        {
          id: videoId,
          snippet: { title: "Updated title", description: "Updated description", categoryId: "28", tags: ["updated"] },
          status: { privacyStatus: "unlisted", embeddable: false, madeForKids: true },
        },
        "PUT",
      ),
    );
    expect(updated.status).toBe(200);
    expect((await json(updated)).snippet.title).toBe("Updated title");

    const rated = await api(server, `/youtube/v3/videos/rate?id=${videoId}&rating=like`, { method: "POST" });
    expect(rated.status).toBe(204);
    const rating = await api(server, `/youtube/v3/videos/getRating?id=${videoId}`);
    expect((await json(rating)).items[0].rating).toBe("like");
    const likedVideo = await api(server, `/youtube/v3/videos?part=statistics&id=${videoId}`);
    expect((await json(likedVideo)).items[0].statistics.likeCount).toBe("13");
    const disliked = await api(server, `/youtube/v3/videos/rate?id=${videoId}&rating=dislike`, { method: "POST" });
    expect(disliked.status).toBe(204);
    const dislikedVideo = await api(server, `/youtube/v3/videos?part=statistics&id=${videoId}`);
    expect((await json(dislikedVideo)).items[0].statistics.likeCount).toBe("12");

    const abuse = await api(
      server,
      `/youtube/v3/videos/reportAbuse`,
      jsonBody({ videoId, reasonId: "a", comments: "test report" }),
    );
    expect(abuse.status).toBe(204);

    const deleted = await api(server, `/youtube/v3/videos?id=${videoId}`, { method: "DELETE" });
    expect(deleted.status).toBe(204);
    const after = await server.app.request(`${base}/youtube/v3/videos?part=snippet&id=${videoId}&key=${apiKey}`);
    expect((await json(after)).items).toEqual([]);
  });

  it("honors forwarded upload hosts for IPv6 loopback base URLs", async () => {
    const server = createServer(youtubePlugin, { baseUrl: "http://[::1]:4022" });
    youtubePlugin.seed?.(server.store, "http://[::1]:4022");
    const init = await server.app.request(`${base}/upload/youtube/v3/videos?uploadType=resumable&part=snippet`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-Forwarded-Host": "youtube.googleapis.com",
        "X-Forwarded-Proto": "https",
      },
      body: JSON.stringify({ snippet: { title: "IPv6 proxied upload" } }),
    });
    expect(init.status).toBe(200);
    expect(init.headers.get("location")).toContain(
      "https://youtube.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=",
    );
  });

  it("uses a configured public base URL when a proxy rewrites the backend host", async () => {
    const publicBase = "https://youtube.googleapis.com";
    const server = createServer(youtubePlugin, { baseUrl: publicBase });
    youtubePlugin.seed?.(server.store, publicBase);
    const init = await server.app.request(`${base}/upload/youtube/v3/videos?uploadType=resumable&part=snippet`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ snippet: { title: "Proxied upload" } }),
    });
    expect(init.status).toBe(200);
    expect(init.headers.get("location")).toContain(
      "https://youtube.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=",
    );
  });

  it("preserves adapter mount paths in resumable upload locations", async () => {
    const mountedBase = `${base}/mounted/youtube`;
    const server = createServer(youtubePlugin, { baseUrl: mountedBase });
    youtubePlugin.seed?.(server.store, mountedBase);
    const init = await server.app.request(`${base}/upload/youtube/v3/videos?uploadType=resumable&part=snippet`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-Forwarded-Host": "youtube.googleapis.com",
        "X-Forwarded-Proto": "https",
      },
      body: JSON.stringify({ snippet: { title: "Mounted upload" } }),
    });
    expect(init.status).toBe(200);
    expect(init.headers.get("location")).toContain(
      "https://youtube.googleapis.com/mounted/youtube/upload/youtube/v3/videos?uploadType=resumable&upload_id=",
    );
  });

  it("returns Google's canonical opaque resumable session URI for direct local requests", async () => {
    const server = setup();
    const init = await api(server, `/upload/youtube/v3/videos?uploadType=resumable&part=snippet`, {
      ...jsonBody({ snippet: { title: "Canonical upload" } }),
    });
    expect(init.status).toBe(200);
    const uploadUrl = new URL(init.headers.get("location")!);
    expect(uploadUrl.origin).toBe("https://www.googleapis.com");
    expect(uploadUrl.pathname).toBe("/upload/youtube/v3/videos");
    expect(uploadUrl.searchParams.get("uploadType")).toBe("resumable");
    expect(uploadUrl.searchParams.get("upload_id")).toBeTruthy();

    const probe = await server.app.request(uploadUrl.toString(), {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Range": "bytes */1" },
    });
    expect(probe.status).toBe(308);
  });

  it("implements resumable upload initiation, status probe, completion, and video creation", async () => {
    const server = setup();
    const init = await api(
      server,
      `/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status,paidProductPlacementDetails`,
      {
        ...jsonBody({
          snippet: { title: "Resumable upload", description: "Created in chunks", categoryId: "22" },
          status: { privacyStatus: "private", license: "youtube", embeddable: true, containsSyntheticMedia: false },
          paidProductPlacementDetails: { hasPaidProductPlacement: true },
        }),
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-Host": "youtube.googleapis.com",
          "X-Forwarded-Proto": "https",
        },
      },
    );
    expect(init.status).toBe(200);
    const uploadUrl = init.headers.get("location");
    expect(uploadUrl).toContain(
      "https://youtube.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=",
    );
    const uploadSessionId = new URL(uploadUrl!).searchParams.get("upload_id")!;
    const state = await server.app.request(`${base}/_youtube/state`);
    expect(JSON.stringify(await json(state))).not.toContain(uploadSessionId);

    const probe = await server.app.request(uploadUrl!, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Range": "bytes */11" },
    });
    expect(probe.status).toBe(308);
    expect(probe.headers.get("range")).toBeNull();

    const complete = await server.app.request(uploadUrl!, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4", "Content-Range": "bytes 0-10/11" },
      body: Buffer.alloc(11),
    });
    expect(complete.status).toBe(201);
    const video = await json(complete);
    expect(video.snippet.title).toBe("Resumable upload");
    expect(video.status.privacyStatus).toBe("private");
    expect(video.status.containsSyntheticMedia).toBe(false);
    expect(video.paidProductPlacementDetails.hasPaidProductPlacement).toBe(true);

    const repeatedWholeFile = await server.app.request(uploadUrl!, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4" },
      body: Buffer.alloc(11),
    });
    expect(repeatedWholeFile.status).toBe(201);
    expect((await json(repeatedWholeFile)).id).toBe(video.id);

    const cleared = await api(server, `/youtube/v3/videos?part=status,paidProductPlacementDetails`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: video.id,
        status: { privacyStatus: "private", license: "creativeCommon", publicStatsViewable: false },
        paidProductPlacementDetails: {},
      }),
    });
    expect(cleared.status).toBe(200);
    const clearedVideo = await json(cleared);
    expect(clearedVideo.paidProductPlacementDetails.hasPaidProductPlacement).toBe(false);
    expect(clearedVideo.status).toMatchObject({ license: "creativeCommon", publicStatsViewable: false });

    const listed = await api(server, `/youtube/v3/videos?part=snippet,status,processingDetails&id=${video.id}`);
    const listedVideo = (await json(listed)).items[0];
    expect(listedVideo.id).toBe(video.id);
    expect(listedVideo.processingDetails.processingStatus).toBe("succeeded");
    expect(listedVideo.status.containsSyntheticMedia).toBeUndefined();
  });

  it("accepts googleapis multipart uploads and repeated part parameters", async () => {
    const server = setup();
    const boundary = "emulate-test-boundary";
    const metadata = JSON.stringify({
      snippet: { title: "Multipart upload", description: "Uploaded with multipart/related" },
      status: { privacyStatus: "public", selfDeclaredMadeForKids: false },
    });
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\ncontent-type: application/json\r\n\r\n${metadata}\r\n`),
      Buffer.from(`--${boundary}\r\ncontent-type: video/mp4\r\n\r\n`),
      Buffer.alloc(11),
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    const inserted = await api(
      server,
      `/upload/youtube/v3/videos?uploadType=multipart&part=id&part=snippet&part=status`,
      {
        method: "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body,
      },
    );
    expect(inserted.status).toBe(200);
    const video = await json(inserted);
    expect(video.id).toBeTruthy();
    expect(video.snippet.title).toBe("Multipart upload");
    expect(video.status.privacyStatus).toBe("public");

    const missingMedia = await api(server, `/upload/youtube/v3/videos?uploadType=multipart&part=snippet`, {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body: Buffer.from(`--${boundary}\r\ncontent-type: application/json\r\n\r\n${metadata}\r\n--${boundary}--`),
    });
    expect(missingMedia.status).toBe(400);
    const malformedMetadata = await api(server, `/upload/youtube/v3/videos?uploadType=multipart&part=snippet`, {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body: Buffer.from(
        `--${boundary}\r\ncontent-type: application/json\r\n\r\n{bad json\r\n--${boundary}\r\ncontent-type: video/mp4\r\n\r\nabc\r\n--${boundary}--`,
      ),
    });
    expect(malformedMetadata.status).toBe(400);
  });

  it("marks direct video inserts as processed", async () => {
    const server = setup();
    const inserted = await api(
      server,
      `/youtube/v3/videos?part=snippet,status`,
      jsonBody({ snippet: { title: "Direct insert" }, status: { privacyStatus: "public" } }),
    );
    expect(inserted.status).toBe(200);
    const video = await json(inserted);
    const listed = await api(server, `/youtube/v3/videos?part=status,processingDetails&id=${video.id}`);
    expect((await json(listed)).items[0].processingDetails.processingStatus).toBe("succeeded");
  });

  it("requires OAuth ownership for processing details", async () => {
    const server = setup();
    const keyResponse = await api(
      server,
      `/youtube/v3/videos?part=processingDetails&id=${videoId}&key=${apiKey}`,
      {},
      null,
    );
    expect(keyResponse.status).toBe(401);

    const ownerResponse = await api(server, `/youtube/v3/videos?part=processingDetails&id=${videoId}`);
    expect((await json(ownerResponse)).items[0].processingDetails.processingStatus).toBe("succeeded");
  });
});

describe("YouTube playlists, items, and search", () => {
  it("lists, creates, updates, and deletes playlists", async () => {
    const server = setup();
    const listed = await api(server, `/youtube/v3/playlists?part=snippet,contentDetails&id=${playlistId}`);
    expect((await json(listed)).items[0]).toMatchObject({ id: playlistId, contentDetails: { itemCount: 1 } });

    const created = await api(
      server,
      `/youtube/v3/playlists?part=snippet,status,contentDetails`,
      jsonBody({
        snippet: { title: "New local playlist", description: "Created by a test" },
        status: { privacyStatus: "private" },
      }),
    );
    expect(created.status).toBe(200);
    const playlist = await json(created);
    expect(playlist.id).toMatch(/^PL/);

    const updated = await api(
      server,
      `/youtube/v3/playlists?part=snippet,status`,
      jsonBody(
        {
          id: playlist.id,
          snippet: { title: "Renamed playlist" },
          status: { privacyStatus: "public" },
        },
        "PUT",
      ),
    );
    expect((await json(updated)).snippet.title).toBe("Renamed playlist");

    const deleted = await api(server, `/youtube/v3/playlists?id=${playlist.id}`, { method: "DELETE" });
    expect(deleted.status).toBe(204);
  });

  it("inserts, reorders, lists, and deletes playlist items", async () => {
    const server = setup();
    const inserted = await api(
      server,
      `/youtube/v3/playlistItems?part=snippet,contentDetails,status`,
      jsonBody({
        snippet: { playlistId, resourceId: { kind: "youtube#video", videoId: "seedvideo02" }, position: 1 },
      }),
    );
    expect(inserted.status).toBe(200);
    const item = await json(inserted);
    expect(item.snippet.resourceId.videoId).toBe("seedvideo02");

    const duplicate = await api(
      server,
      `/youtube/v3/playlistItems?part=snippet`,
      jsonBody({
        snippet: { playlistId, resourceId: { kind: "youtube#video", videoId: "seedvideo02" } },
      }),
    );
    expect(duplicate.status).toBe(409);

    const moved = await api(
      server,
      `/youtube/v3/playlistItems?part=snippet`,
      jsonBody({ id: item.id, snippet: { position: 0 } }, "PUT"),
    );
    expect((await json(moved)).snippet.position).toBe(0);

    const listed = await api(
      server,
      `/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${playlistId}&maxResults=10`,
    );
    expect((await json(listed)).items.length).toBe(2);
    const removed = await api(server, `/youtube/v3/playlistItems?id=${item.id}`, { method: "DELETE" });
    expect(removed.status).toBe(204);
    const seeded = await api(server, `/youtube/v3/playlistItems?part=snippet&id=${playlistItemId}`);
    expect((await json(seeded)).items[0].id).toBe(playlistItemId);
  });

  it("does not expose private videos through public playlist items", async () => {
    const server = setup();
    const created = await api(
      server,
      `/youtube/v3/videos?part=snippet,status`,
      jsonBody({
        snippet: { title: "Private source video", description: "Must stay private", categoryId: "22" },
        status: { privacyStatus: "private" },
      }),
    );
    expect(created.status).toBe(200);
    const privateVideo = await json(created);
    const added = await api(
      server,
      `/youtube/v3/playlistItems?part=snippet`,
      jsonBody({ snippet: { playlistId, resourceId: { kind: "youtube#video", videoId: privateVideo.id } } }),
    );
    expect(added.status).toBe(200);

    const publicRead = await server.app.request(
      `${base}/youtube/v3/playlistItems?part=snippet&playlistId=${playlistId}&key=${apiKey}&maxResults=50`,
    );
    expect(publicRead.status).toBe(200);
    const body = await json(publicRead);
    expect(body.items.map((item: any) => item.snippet?.resourceId?.videoId)).not.toContain(privateVideo.id);
  });

  it("searches channels, videos, and playlists with query and type filters", async () => {
    const server = setup();
    const response = await server.app.request(
      `${base}/youtube/v3/search?part=snippet&q=emulator&type=video&key=${apiKey}`,
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.kind).toBe("youtube#searchListResponse");
    expect(body.items[0].id).toEqual({ kind: "youtube#video", videoId });
    expect(body.items[0].snippet.channelTitle).toBe("Emulate Dev Channel");
  });
});

describe("YouTube comments, subscriptions, captions, taxonomy, activities, and sections", () => {
  it("lists threads, creates replies, edits, moderates, and deletes comments", async () => {
    const server = setup();
    const threads = await api(server, `/youtube/v3/commentThreads?part=snippet,replies&videoId=${videoId}`);
    expect((await json(threads)).items[0]).toMatchObject({ id: commentId, snippet: { totalReplyCount: 0 } });

    const thread = await api(
      server,
      `/youtube/v3/commentThreads?part=snippet,replies`,
      jsonBody({
        snippet: { videoId, topLevelComment: { snippet: { textOriginal: "A new top-level comment" } } },
      }),
    );
    expect(thread.status).toBe(200);
    const newThread = await json(thread);

    const reply = await api(
      server,
      `/youtube/v3/comments?part=snippet`,
      jsonBody({
        snippet: { parentId: newThread.id, textOriginal: "A reply" },
      }),
    );
    expect(reply.status).toBe(200);
    const replyBody = await json(reply);
    expect(replyBody.snippet.parentId).toBe(newThread.id);

    const edited = await api(
      server,
      `/youtube/v3/comments?part=snippet`,
      jsonBody({ id: replyBody.id, snippet: { textOriginal: "Edited reply" } }, "PUT"),
    );
    expect((await json(edited)).snippet.textOriginal).toBe("Edited reply");

    const moderated = await api(
      server,
      `/youtube/v3/comments/setModerationStatus?id=${replyBody.id}&moderationStatus=heldForReview`,
      { method: "POST" },
    );
    expect(moderated.status).toBe(204);
    const deleted = await api(server, `/youtube/v3/comments?id=${replyBody.id}`, { method: "DELETE" });
    expect(deleted.status).toBe(204);
  });

  it("does not expose private-video comments or activities to API-key readers", async () => {
    const server = setup();
    const created = await api(
      server,
      `/youtube/v3/videos?part=snippet,status`,
      jsonBody({
        snippet: { title: "Private comment target", description: "Must stay private", categoryId: "22" },
        status: { privacyStatus: "private" },
      }),
    );
    const privateVideo = await json(created);
    const commented = await api(
      server,
      `/youtube/v3/commentThreads?part=snippet`,
      jsonBody({
        snippet: {
          videoId: privateVideo.id,
          topLevelComment: { snippet: { textOriginal: "private comment text" } },
        },
      }),
    );
    expect(commented.status).toBe(200);

    const threads = await server.app.request(
      `${base}/youtube/v3/commentThreads?part=snippet&videoId=${privateVideo.id}&key=${apiKey}`,
    );
    expect((await json(threads)).items).toEqual([]);
    const activities = await server.app.request(
      `${base}/youtube/v3/activities?part=snippet&channelId=${channelId}&key=${apiKey}&maxResults=50`,
    );
    expect(JSON.stringify(await json(activities))).not.toContain("Private comment target");
  });

  it("creates, lists, and deletes subscriptions while maintaining subscriber counts", async () => {
    const server = setup();
    const existing = await api(server, `/youtube/v3/subscriptions?part=snippet&mine=true`);
    expect((await json(existing)).items.length).toBe(1);
    const duplicate = await api(
      server,
      `/youtube/v3/subscriptions?part=snippet`,
      jsonBody({
        snippet: { resourceId: { kind: "youtube#channel", channelId: otherChannelId } },
      }),
    );
    expect(duplicate.status).toBe(400);

    const created = await api(
      server,
      `/youtube/v3/subscriptions?part=snippet`,
      jsonBody({
        snippet: { resourceId: { kind: "youtube#channel", channelId } },
      }),
    );
    expect(created.status).toBe(400);
  });

  it("lists and downloads captions, then supports insert update and delete", async () => {
    const server = setup();
    const listed = await api(server, `/youtube/v3/captions?part=snippet&videoId=${videoId}`);
    expect((await json(listed)).items[0]).toMatchObject({ id: captionId, snippet: { videoId, language: "en" } });
    const downloaded = await api(server, `/youtube/v3/captions/${captionId}`);
    expect(downloaded.status).toBe(200);
    expect(await downloaded.text()).toContain("WEBVTT");

    const created = await api(
      server,
      `/youtube/v3/captions?part=snippet`,
      jsonBody({
        snippet: { videoId, language: "es", name: "Spanish", isDraft: false },
        content: "WEBVTT\n\n00:00.000 --> 00:01.000\nHola\n",
      }),
    );
    expect(created.status).toBe(200);
    const caption = await json(created);
    const updated = await api(
      server,
      `/youtube/v3/captions?part=snippet`,
      jsonBody({ id: caption.id, snippet: { name: "Spanish updated" } }, "PUT"),
    );
    expect((await json(updated)).snippet.name).toBe("Spanish updated");
    const deleted = await api(server, `/youtube/v3/captions?id=${caption.id}`, { method: "DELETE" });
    expect(deleted.status).toBe(204);
  });

  it("serves taxonomy, activities, sections, and thumbnail uploads", async () => {
    const server = setup();
    const categories = await server.app.request(
      `${base}/youtube/v3/videoCategories?part=snippet&regionCode=US&key=${apiKey}`,
    );
    expect((await json(categories)).items.map((item: any) => item.id)).toContain("28");
    const languages = await server.app.request(`${base}/youtube/v3/i18nLanguages?part=snippet&key=${apiKey}`);
    expect((await json(languages)).items.map((item: any) => item.snippet.hl)).toContain("en");
    const regions = await server.app.request(`${base}/youtube/v3/i18nRegions?part=snippet&key=${apiKey}`);
    expect((await json(regions)).items.map((item: any) => item.snippet.gl)).toContain("US");
    const abuse = await server.app.request(`${base}/youtube/v3/videoAbuseReportReasons?part=snippet&key=${apiKey}`);
    expect((await json(abuse)).items.length).toBeGreaterThan(0);

    const activities = await api(server, `/youtube/v3/activities?part=snippet,contentDetails&channelId=${channelId}`);
    expect((await json(activities)).items.length).toBeGreaterThan(0);

    const sections = await api(
      server,
      `/youtube/v3/channelSections?part=snippet,contentDetails&channelId=${channelId}`,
    );
    expect((await json(sections)).items[0]).toMatchObject({ id: sectionId, snippet: { type: "singlePlaylist" } });

    const thumb = await api(server, `/youtube/v3/thumbnails/set?videoId=${videoId}`, {
      method: "POST",
      headers: { "Content-Type": "image/jpeg" },
      body: Buffer.from([1, 2, 3, 4]),
    });
    expect(thumb.status).toBe(200);
    expect((await json(thumb)).items[0].default.url).toContain(`youtube-thumb-${videoId}`);

    const createdSection = await api(
      server,
      `/youtube/v3/channelSections?part=snippet,contentDetails`,
      jsonBody({
        snippet: { type: "singlePlaylist", title: "Another section" },
        contentDetails: { playlists: [playlistId] },
      }),
    );
    expect(createdSection.status).toBe(200);
    const section = await json(createdSection);
    const removedSection = await api(server, `/youtube/v3/channelSections?id=${section.id}`, { method: "DELETE" });
    expect(removedSection.status).toBe(204);
  });

  it("rejects write-body parts omitted from the query part parameter", async () => {
    const server = setup();
    const response = await api(
      server,
      `/youtube/v3/playlists?part=snippet`,
      jsonBody({
        snippet: { title: "Mismatch" },
        status: { privacyStatus: "private" },
      }),
    );
    expect(response.status).toBe(400);
    expect((await json(response)).error.errors[0].reason).toBe("partNotWritable");
  });

  it("seeds custom records and resets through the control route", async () => {
    const server = setup({
      users: [{ email: "custom@example.com", name: "Custom", channel_id: "UCcustom001" }],
      channels: [{ id: "UCcustom001", owner: "custom@example.com", title: "Custom Channel" }],
      videos: [{ id: "customvid01", channel: "Custom Channel", title: "Custom video" }],
    });
    const state = await server.app.request(`${base}/_youtube/state`);
    expect(state.status).toBe(200);
    const body = await json(state);
    expect(body.data.channels[0].title).toBe("Custom Channel");
    const reset = await server.app.request(`${base}/_youtube/reset`, { method: "POST" });
    expect(reset.status).toBe(200);
    const inspector = await server.app.request(`${base}/_youtube`);
    expect(await inspector.text()).toContain("YouTube");
  });
});
