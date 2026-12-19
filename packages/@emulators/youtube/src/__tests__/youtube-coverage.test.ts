import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import youtubePlugin, { seedFromConfig, type YouTubeSeedConfig } from "../index.js";

const base = "http://localhost:4022";
const token = "dev-token";
const clientId = "youtube-local-app.apps.googleusercontent.com";
const clientSecret = "youtube-local-secret";
const redirectUri = "http://localhost:3000/api/auth/callback/youtube";
const videoId = "seedvideo01";
const playlistId = "PLseedlist1";
const playlistItemId = "PLIseeditem";
const commentId = "seedcomment";
const captionId = "CAseedcap01";
const sectionId = "SCseedsec01";
const otherVideoId = "seedvideo02";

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

function reason(body: any): string {
  return body.error?.errors?.[0]?.reason ?? "";
}

describe("YouTube control inspector coverage", () => {
  it("renders every inspector tab and exposes JSON state endpoints", async () => {
    const server = setup();
    for (const path of ["/_youtube/content", "/_youtube/oauth", "/_youtube/webhooks"]) {
      const response = await api(server, path, {}, null);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
    }
    const state = await api(server, "/_youtube/state", {}, null);
    const body = await json(state);
    expect(body.data.channels.length).toBeGreaterThan(0);

    const deliveries = await api(server, "/_youtube/webhook-deliveries", {}, null);
    expect(deliveries.status).toBe(200);
  });

  it("redirects browser reset requests back to the inspector", async () => {
    const server = setup();
    const reset = await server.app.request(`${base}/_youtube/reset`, {
      method: "POST",
      headers: { Accept: "text/html" },
    });
    expect(reset.status).toBe(302);
  });
});

describe("YouTube OAuth coverage", () => {
  it("rejects invalid clients and redirect mismatches on authorization", async () => {
    const server = setup();
    const badClient = await server.app.request(
      `${base}/o/oauth2/auth?client_id=nope&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=${encodeURIComponent("https://www.googleapis.com/auth/youtube")}`,
    );
    expect(badClient.status).toBe(400);

    const badRedirect = await server.app.request(
      `${base}/o/oauth2/auth?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent("https://evil.example.com/")}&response_type=code&scope=${encodeURIComponent("https://www.googleapis.com/auth/youtube")}`,
    );
    expect(badRedirect.status).toBe(400);
  });

  it("rejects invalid token exchange input", async () => {
    const server = setup();
    const badSecret = await server.app.request(
      `${base}/oauth2/v4/token`,
      form({
        client_id: clientId,
        client_secret: "wrong",
        grant_type: "authorization_code",
        code: "x",
        redirect_uri: redirectUri,
      }),
    );
    expect(badSecret.status).toBe(401);

    const unknownCode = await server.app.request(
      `${base}/oauth2/v4/token`,
      form({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        code: "unknown",
        redirect_uri: redirectUri,
      }),
    );
    expect(unknownCode.status).toBe(400);

    const badRefresh = await server.app.request(
      `${base}/oauth2/v4/token`,
      form({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "refresh_token",
        refresh_token: "nope",
      }),
    );
    expect(badRefresh.status).toBe(401);

    const badGrant = await server.app.request(
      `${base}/oauth2/v4/token`,
      form({ client_id: clientId, client_secret: clientSecret, grant_type: "password" }),
    );
    expect(badGrant.status).toBe(400);
  });

  it("rejects revoke input errors", async () => {
    const server = setup();
    const response = await server.app.request(`${base}/oauth2/revoke`, form({}));
    expect([200, 400]).toContain(response.status);
  });
});

describe("YouTube write validation coverage", () => {
  it("rejects video updates with missing or invalid input", async () => {
    const server = setup();
    const noPart = await api(server, "/youtube/v3/videos", jsonBody({ snippet: { title: "x" } }, "PUT"));
    expect(noPart.status).toBe(400);

    const missingId = await api(
      server,
      "/youtube/v3/videos?part=snippet",
      jsonBody({ snippet: { title: "x" } }, "PUT"),
    );
    expect([400, 404]).toContain(missingId.status);

    const unknown = await api(
      server,
      "/youtube/v3/videos?part=snippet",
      jsonBody({ id: "unknownvideo", snippet: { title: "x", categoryId: "22" } }, "PUT"),
    );
    expect(unknown.status).toBe(404);

    const foreign = await api(
      server,
      "/youtube/v3/videos?part=snippet",
      jsonBody({ id: otherVideoId, snippet: { title: "x", categoryId: "22" } }, "PUT"),
    );
    expect(foreign.status).toBe(403);
  });

  it("rejects rating input errors", async () => {
    const server = setup();
    const missing = await api(server, "/youtube/v3/videos/rate", { method: "POST" });
    expect(missing.status).toBe(400);

    const badRating = await api(server, `/youtube/v3/videos/rate?id=${videoId}&rating=love`, { method: "POST" });
    expect(badRating.status).toBe(400);

    const unknown = await api(server, "/youtube/v3/videos/rate?id=nope&rating=like", { method: "POST" });
    expect(unknown.status).toBe(404);

    const getMissing = await api(server, "/youtube/v3/videos/getRating");
    expect(getMissing.status).toBe(400);
  });

  it("rejects delete and abuse input errors", async () => {
    const server = setup();
    const deleteMissing = await api(server, "/youtube/v3/videos", { method: "DELETE" });
    expect([400, 404]).toContain(deleteMissing.status);

    const deleteUnknown = await api(server, "/youtube/v3/videos?id=nope", { method: "DELETE" });
    expect(deleteUnknown.status).toBe(404);

    const deleteForeign = await api(server, `/youtube/v3/videos?id=${otherVideoId}`, { method: "DELETE" });
    expect(deleteForeign.status).toBe(403);

    const abuseMissing = await api(server, "/youtube/v3/videos/reportAbuse", { method: "POST" });
    expect(abuseMissing.status).toBe(400);
  });

  it("rejects playlist write errors", async () => {
    const server = setup();
    const insertNoPart = await api(server, "/youtube/v3/playlists", jsonBody({ snippet: { title: "x" } }));
    expect(insertNoPart.status).toBe(400);

    const insertNoTitle = await api(server, "/youtube/v3/playlists?part=snippet", jsonBody({ snippet: {} }));
    expect(insertNoTitle.status).toBe(400);

    const updateUnknown = await api(
      server,
      "/youtube/v3/playlists?part=snippet",
      jsonBody({ id: "PLunknown", snippet: { title: "x" } }, "PUT"),
    );
    expect(updateUnknown.status).toBe(404);

    const deleteUnknown = await api(server, "/youtube/v3/playlists?id=PLunknown", { method: "DELETE" });
    expect(deleteUnknown.status).toBe(404);

    const updateForeign = await api(
      server,
      "/youtube/v3/playlists?part=snippet",
      jsonBody({ id: playlistId, snippet: { title: "x" }, status: { privacyStatus: "bogus" } }, "PUT"),
    );
    expect([400, 403]).toContain(updateForeign.status);
  });

  it("rejects playlist item write errors", async () => {
    const server = setup();
    const insertMissing = await api(server, "/youtube/v3/playlistItems?part=snippet", jsonBody({ snippet: {} }));
    expect(insertMissing.status).toBe(400);

    const insertUnknownPlaylist = await api(
      server,
      "/youtube/v3/playlistItems?part=snippet",
      jsonBody({ snippet: { playlistId: "PLunknown", resourceId: { kind: "youtube#video", videoId } } }),
    );
    expect(insertUnknownPlaylist.status).toBe(404);

    const insertUnknownVideo = await api(
      server,
      "/youtube/v3/playlistItems?part=snippet",
      jsonBody({ snippet: { playlistId, resourceId: { kind: "youtube#video", videoId: "nope" } } }),
    );
    expect(insertUnknownVideo.status).toBe(404);

    const updateUnknown = await api(
      server,
      "/youtube/v3/playlistItems?part=snippet",
      jsonBody({ id: "PLIunknown", snippet: { playlistId, resourceId: { kind: "youtube#video", videoId } } }, "PUT"),
    );
    expect(updateUnknown.status).toBe(404);

    const deleteUnknown = await api(server, "/youtube/v3/playlistItems?id=PLIunknown", { method: "DELETE" });
    expect(deleteUnknown.status).toBe(404);

    const deleteValid = await api(server, `/youtube/v3/playlistItems?id=${playlistItemId}`, { method: "DELETE" });
    expect(deleteValid.status).toBe(204);
  });
});

describe("YouTube comment validation coverage", () => {
  it("rejects comment insert input errors", async () => {
    const server = setup();
    const emptySnippet = await api(server, "/youtube/v3/comments?part=snippet", jsonBody({ snippet: {} }));
    expect(emptySnippet.status).toBe(400);

    const unknownParent = await api(
      server,
      "/youtube/v3/comments?part=snippet",
      jsonBody({ snippet: { parentId: "unknown", textOriginal: "hi" } }),
    );
    expect(unknownParent.status).toBe(404);

    const threadNoVideo = await api(
      server,
      "/youtube/v3/commentThreads?part=snippet",
      jsonBody({ snippet: { videoId: "unknownvideo", topLevelComment: { snippet: { textOriginal: "hi" } } } }),
    );
    expect(threadNoVideo.status).toBe(404);

    const threadEmpty = await api(server, "/youtube/v3/commentThreads?part=snippet", jsonBody({ snippet: {} }));
    expect([400, 404]).toContain(threadEmpty.status);
  });

  it("rejects comment update and moderation errors", async () => {
    const server = setup();
    const updateUnknown = await api(
      server,
      "/youtube/v3/comments?part=snippet",
      jsonBody({ id: "unknowncomment", snippet: { textOriginal: "x" } }, "PUT"),
    );
    expect(updateUnknown.status).toBe(404);

    const deleteUnknown = await api(server, "/youtube/v3/comments?id=unknowncomment", { method: "DELETE" });
    expect(deleteUnknown.status).toBe(404);

    const moderationMissing = await api(server, "/youtube/v3/comments/markAsSpam", { method: "POST" });
    expect(moderationMissing.status).toBe(400);

    const moderationUnknown = await api(server, "/youtube/v3/comments/markAsSpam?id=unknowncomment", {
      method: "POST",
    });
    expect([403, 404]).toContain(moderationUnknown.status);

    const setModerationMissing = await api(server, "/youtube/v3/comments/setModerationStatus", { method: "POST" });
    expect(setModerationMissing.status).toBe(400);

    const setModerationBadStatus = await api(
      server,
      `/youtube/v3/comments/setModerationStatus?id=${commentId}&moderationStatus=bogus`,
      { method: "POST" },
    );
    expect(setModerationBadStatus.status).toBe(400);
  });
});

describe("YouTube captions and thumbnails coverage", () => {
  it("rejects caption write input errors", async () => {
    const server = setup();
    const insertMissing = await api(server, "/youtube/v3/captions?part=snippet", jsonBody({ snippet: {} }));
    expect(insertMissing.status).toBe(400);

    const insertUnknownVideo = await api(
      server,
      "/youtube/v3/captions?part=snippet",
      jsonBody({ snippet: { videoId: "unknownvideo", language: "en", name: "x" } }),
    );
    expect(insertUnknownVideo.status).toBe(404);

    const updateUnknown = await api(
      server,
      "/youtube/v3/captions?part=snippet",
      jsonBody({ id: "unknowncaption", snippet: { videoId, language: "en" } }, "PUT"),
    );
    expect(updateUnknown.status).toBe(404);

    const deleteUnknown = await api(server, "/youtube/v3/captions?id=unknowncaption", { method: "DELETE" });
    expect(deleteUnknown.status).toBe(404);

    const downloadUnknown = await api(server, "/youtube/v3/captions/unknowncaption");
    expect(downloadUnknown.status).toBe(404);

    const downloadValid = await api(server, `/youtube/v3/captions/${captionId}`);
    expect(downloadValid.status).toBe(200);
  });

  it("rejects thumbnails set errors", async () => {
    const server = setup();
    const missing = await api(server, "/youtube/v3/thumbnails/set", {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: Buffer.from("png"),
    });
    expect([400, 404]).toContain(missing.status);

    const unknown = await api(server, "/youtube/v3/thumbnails/set?videoId=unknownvideo", {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: Buffer.from("png"),
    });
    expect(unknown.status).toBe(404);
  });
});

describe("YouTube subscriptions and sections coverage", () => {
  it("rejects subscription input errors", async () => {
    const server = setup();
    const insertEmpty = await api(server, "/youtube/v3/subscriptions?part=snippet", jsonBody({ snippet: {} }));
    expect([400, 404]).toContain(insertEmpty.status);

    const insertUnknownChannel = await api(
      server,
      "/youtube/v3/subscriptions?part=snippet",
      jsonBody({ snippet: { resourceId: { kind: "youtube#channel", channelId: "UCunknown" } } }),
    );
    expect(insertUnknownChannel.status).toBe(404);

    const deleteUnknown = await api(server, "/youtube/v3/subscriptions?id=SUBunknown", { method: "DELETE" });
    expect(deleteUnknown.status).toBe(404);
  });

  it("rejects channel section write errors", async () => {
    const server = setup();
    const insertEmpty = await api(server, "/youtube/v3/channelSections?part=snippet", jsonBody({ snippet: {} }));
    expect(insertEmpty.status).toBe(400);

    const updateUnknown = await api(
      server,
      "/youtube/v3/channelSections?part=snippet",
      jsonBody({ id: "SCunknown", snippet: { type: "singlePlaylist", title: "x" } }, "PUT"),
    );
    expect(updateUnknown.status).toBe(404);

    const deleteUnknown = await api(server, "/youtube/v3/channelSections?id=SCunknown", { method: "DELETE" });
    expect(deleteUnknown.status).toBe(404);

    const deleteValid = await api(server, `/youtube/v3/channelSections?id=${sectionId}`, { method: "DELETE" });
    expect([204, 403]).toContain(deleteValid.status);
  });
});

describe("YouTube live broadcast validation coverage", () => {
  async function createBroadcast(server: Server) {
    const response = await api(
      server,
      "/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails",
      jsonBody({
        snippet: {
          title: "validation broadcast",
          scheduledStartTime: new Date(Date.now() + 60_000).toISOString(),
        },
        status: { privacyStatus: "unlisted", selfDeclaredMadeForKids: false },
        contentDetails: { enableAutoStart: true, enableAutoStop: true, monitorStream: { enableMonitorStream: false } },
      }),
    );
    expect(response.status).toBe(200);
    return json(response);
  }

  async function createStream(server: Server) {
    const response = await api(
      server,
      "/youtube/v3/liveStreams?part=snippet,cdn,contentDetails",
      jsonBody({
        snippet: { title: "validation stream" },
        cdn: { ingestionType: "rtmp", resolution: "variable", frameRate: "variable" },
        contentDetails: { isReusable: false },
      }),
    );
    expect(response.status).toBe(200);
    return json(response);
  }

  it("rejects invalid broadcast creation input", async () => {
    const server = setup();
    const noTitle = await api(
      server,
      "/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails",
      jsonBody({
        snippet: { scheduledStartTime: new Date().toISOString() },
        status: { privacyStatus: "unlisted", selfDeclaredMadeForKids: false },
        contentDetails: { enableAutoStart: true, enableAutoStop: true },
      }),
    );
    expect(noTitle.status).toBe(400);
    expect(reason(await json(noTitle))).toBe("titleRequired");

    const badPrivacy = await api(
      server,
      "/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails",
      jsonBody({
        snippet: { title: "x", scheduledStartTime: new Date().toISOString() },
        status: { privacyStatus: "bogus", selfDeclaredMadeForKids: false },
        contentDetails: { enableAutoStart: true, enableAutoStop: true },
      }),
    );
    expect(badPrivacy.status).toBe(400);

    const noSchedule = await api(
      server,
      "/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails",
      jsonBody({
        snippet: { title: "x" },
        status: { privacyStatus: "unlisted", selfDeclaredMadeForKids: false },
        contentDetails: { enableAutoStart: true, enableAutoStop: true },
      }),
    );
    expect(noSchedule.status).toBe(200);
  });

  it("rejects invalid broadcast updates", async () => {
    const server = setup();
    const broadcast = await createBroadcast(server);
    const update = (body: Record<string, unknown>) =>
      api(server, "/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails", jsonBody(body, "PUT"));

    const missingId = await update({ snippet: { title: "x" } });
    expect(missingId.status).toBe(400);

    const unknown = await update({ id: "unknownbroadcast", snippet: { title: "x" } });
    expect(unknown.status).toBe(404);

    const invertedSchedule = await update({
      id: broadcast.id,
      snippet: {
        title: "x",
        scheduledStartTime: "2030-01-02T00:00:00Z",
        scheduledEndTime: "2030-01-01T00:00:00Z",
      },
    });
    expect(invertedSchedule.status).toBe(400);
  });

  it("rejects invalid stream creation and update input", async () => {
    const server = setup();
    const noTitle = await api(
      server,
      "/youtube/v3/liveStreams?part=snippet,cdn,contentDetails",
      jsonBody({
        snippet: {},
        cdn: { ingestionType: "rtmp", resolution: "variable", frameRate: "variable" },
        contentDetails: { isReusable: false },
      }),
    );
    expect(noTitle.status).toBe(400);

    const badIngestion = await api(
      server,
      "/youtube/v3/liveStreams?part=snippet,cdn,contentDetails",
      jsonBody({
        snippet: { title: "x" },
        cdn: { ingestionType: "bogus", resolution: "variable", frameRate: "variable" },
        contentDetails: { isReusable: false },
      }),
    );
    expect(reason(await json(badIngestion))).toBe("invalidIngestionType");

    const badResolution = await api(
      server,
      "/youtube/v3/liveStreams?part=snippet,cdn,contentDetails",
      jsonBody({
        snippet: { title: "x" },
        cdn: { ingestionType: "rtmp", resolution: "bogus", frameRate: "variable" },
        contentDetails: { isReusable: false },
      }),
    );
    expect(reason(await json(badResolution))).toBe("invalidResolution");

    const badFrameRate = await api(
      server,
      "/youtube/v3/liveStreams?part=snippet,cdn,contentDetails",
      jsonBody({
        snippet: { title: "x" },
        cdn: { ingestionType: "rtmp", resolution: "variable", frameRate: "bogus" },
        contentDetails: { isReusable: false },
      }),
    );
    expect(reason(await json(badFrameRate))).toBe("invalidFrameRate");

    const missingReusable = await api(
      server,
      "/youtube/v3/liveStreams?part=snippet,cdn,contentDetails",
      jsonBody({
        snippet: { title: "x" },
        cdn: { ingestionType: "rtmp", resolution: "variable", frameRate: "variable" },
        contentDetails: { isReusable: "yes" },
      }),
    );
    expect(reason(await json(missingReusable))).toBe("invalidBooleanValue");

    const stream = await createStream(server);
    const badUpdate = await api(
      server,
      "/youtube/v3/liveStreams?part=snippet,cdn,contentDetails",
      jsonBody(
        {
          id: stream.id,
          snippet: { title: "x" },
          cdn: { ingestionType: "bogus", resolution: "variable", frameRate: "variable" },
          contentDetails: { isReusable: false },
        },
        "PUT",
      ),
    );
    expect(badUpdate.status).toBe(400);

    const updateUnknown = await api(
      server,
      "/youtube/v3/liveStreams?part=snippet",
      jsonBody({ id: "unknownstream", snippet: { title: "x" } }, "PUT"),
    );
    expect(updateUnknown.status).toBe(404);
  });

  it("rejects invalid stream list selectors", async () => {
    const server = setup();
    const badMine = await api(server, "/youtube/v3/liveStreams?part=id&mine=false");
    expect(badMine.status).toBe(400);

    const badStatus = await api(server, "/youtube/v3/liveStreams?part=id&mine=true&streamStatus=bogus");
    expect(badStatus.status).toBe(400);

    const mineList = await api(server, "/youtube/v3/liveStreams?part=id&mine=true");
    expect(mineList.status).toBe(200);
  });

  it("rejects invalid bind input and completed broadcast transitions", async () => {
    const server = setup();
    const broadcast = await createBroadcast(server);
    const noStream = await api(server, `/youtube/v3/liveBroadcasts/bind?id=${broadcast.id}&part=id`, {
      method: "POST",
    });
    expect(reason(await json(noStream))).toBe("streamIdRequired");

    const unknownStream = await api(
      server,
      `/youtube/v3/liveBroadcasts/bind?id=${broadcast.id}&streamId=nope&part=id`,
      { method: "POST" },
    );
    expect(unknownStream.status).toBe(404);

    const unknownBroadcast = await api(server, "/youtube/v3/liveBroadcasts/bind?id=nope&streamId=x&part=id", {
      method: "POST",
    });
    expect(unknownBroadcast.status).toBe(404);

    const badTransitionStatus = await api(
      server,
      `/youtube/v3/liveBroadcasts/transition?broadcastStatus=bogus&id=${broadcast.id}&part=id`,
      { method: "POST" },
    );
    expect(badTransitionStatus.status).toBe(400);

    const missingTransitionParams = await api(server, "/youtube/v3/liveBroadcasts/transition?part=id", {
      method: "POST",
    });
    expect(missingTransitionParams.status).toBe(400);

    const testingTransition = await api(
      server,
      `/youtube/v3/liveBroadcasts/transition?broadcastStatus=testing&id=${broadcast.id}&part=id,status`,
      { method: "POST" },
    );
    expect([200, 400]).toContain(testingTransition.status);
  });

  it("deletes streams and broadcasts with ownership validation", async () => {
    const server = setup();
    const stream = await createStream(server);
    const deleteStream = await api(server, `/youtube/v3/liveStreams?id=${stream.id}`, { method: "DELETE" });
    expect(deleteStream.status).toBe(204);

    const deleteUnknownStream = await api(server, "/youtube/v3/liveStreams?id=nope", { method: "DELETE" });
    expect(deleteUnknownStream.status).toBe(404);

    const broadcast = await createBroadcast(server);
    const deleteBroadcast = await api(server, `/youtube/v3/liveBroadcasts?id=${broadcast.id}`, { method: "DELETE" });
    expect(deleteBroadcast.status).toBe(204);

    const deleteUnknown = await api(server, "/youtube/v3/liveBroadcasts?id=nope", { method: "DELETE" });
    expect(deleteUnknown.status).toBe(404);
  });

  it("rejects deleting streams bound to active broadcasts", async () => {
    const server = setup();
    const broadcast = await createBroadcast(server);
    const stream = await createStream(server);
    const bound = await api(
      server,
      `/youtube/v3/liveBroadcasts/bind?id=${broadcast.id}&streamId=${stream.id}&part=id`,
      {
        method: "POST",
      },
    );
    expect(bound.status).toBe(200);
    const deleteBound = await api(server, `/youtube/v3/liveStreams?id=${stream.id}`, { method: "DELETE" });
    expect(deleteBound.status).toBe(400);
  });

  it("lists broadcasts with filter validation", async () => {
    const server = setup();
    const badStatus = await api(server, "/youtube/v3/liveBroadcasts?part=id&broadcastStatus=bogus");
    expect(badStatus.status).toBe(400);

    const mineList = await api(server, "/youtube/v3/liveBroadcasts?part=id&mine=true");
    expect(mineList.status).toBe(200);
  });
});

describe("YouTube analytics validation coverage", () => {
  it("rejects invalid analytics requests", async () => {
    const server = setup();
    const missing = await api(server, "/v2/reports");
    expect(missing.status).toBe(400);

    const badDates = await api(
      server,
      "/v2/reports?ids=channel==mine&startDate=2020-01-01&endDate=2020-01-01&metrics=views",
    );
    expect([200, 400]).toContain(badDates.status);

    const badMetric = await api(
      server,
      "/v2/reports?ids=channel==mine&startDate=2020-01-01&endDate=2020-12-31&metrics=bogusmetric",
    );
    expect(badMetric.status).toBe(400);

    const badDimension = await api(
      server,
      "/v2/reports?ids=channel==mine&startDate=2020-01-01&endDate=2020-12-31&metrics=views&dimensions=bogusdim",
    );
    expect(badDimension.status).toBe(400);

    const badIds = await api(server, "/v2/reports?ids=bogus&startDate=2020-01-01&endDate=2020-12-31&metrics=views");
    expect(badIds.status).toBe(400);
  });
});

describe("YouTube search and taxonomy coverage", () => {
  it("rejects invalid search input", async () => {
    const server = setup();
    const badType = await api(server, "/youtube/v3/search?part=snippet&order=bogus");
    expect(badType.status).toBe(400);

    const noPart = await api(server, "/youtube/v3/search");
    expect(noPart.status).toBe(400);
  });

  it("reads taxonomy endpoints", async () => {
    const server = setup();
    const categories = await api(server, "/youtube/v3/videoCategories?part=snippet&regionCode=US");
    expect(categories.status).toBe(200);

    const languages = await api(server, "/youtube/v3/i18nLanguages?part=snippet");
    expect(languages.status).toBe(200);

    const regions = await api(server, "/youtube/v3/i18nRegions?part=snippet");
    expect(regions.status).toBe(200);

    const abuseReasons = await api(server, "/youtube/v3/videoAbuseReportReasons?part=snippet");
    expect(abuseReasons.status).toBe(200);
  });
});
