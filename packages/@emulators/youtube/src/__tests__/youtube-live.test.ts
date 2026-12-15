import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import youtubePlugin from "../index.js";

const base = "http://localhost:4022";
const token = "dev-token";
const channelId = "UCseedchan1";

type Server = ReturnType<typeof setup>;

function setup() {
  const server = createServer(youtubePlugin, { baseUrl: base });
  youtubePlugin.seed?.(server.store, base);
  return server;
}

function api(server: Server, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return server.app.request(`${base}${path}`, { ...init, headers });
}

function postJson(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

async function json(response: Response): Promise<any> {
  return response.json();
}

async function createBroadcast(server: Server, enableAutoStart = true) {
  const response = await api(
    server,
    "/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails",
    postJson({
      snippet: {
        title: "Meltiply live event",
        description: "Broadcast through the local emulator",
        scheduledStartTime: new Date(Date.now() + 60_000).toISOString(),
      },
      status: { privacyStatus: "unlisted", selfDeclaredMadeForKids: false },
      contentDetails: {
        enableAutoStart,
        enableAutoStop: true,
        monitorStream: { enableMonitorStream: false },
      },
    }),
  );
  expect(response.status).toBe(200);
  return json(response);
}

async function createStream(server: Server) {
  const response = await api(
    server,
    "/youtube/v3/liveStreams?part=snippet,cdn,status,contentDetails",
    postJson({
      snippet: { title: "Meltiply live event" },
      cdn: { ingestionType: "rtmp", resolution: "variable", frameRate: "variable" },
      contentDetails: { isReusable: false },
    }),
  );
  expect(response.status).toBe(200);
  return json(response);
}

describe("YouTube live broadcasts", () => {
  it("creates, binds, auto-starts, and completes the Meltiply live flow", async () => {
    const server = setup();
    const broadcast = await createBroadcast(server);
    expect(broadcast.kind).toBe("youtube#liveBroadcast");
    expect(broadcast.snippet.channelId).toBe(channelId);
    expect(broadcast.status.lifeCycleStatus).toBe("created");

    const stream = await createStream(server);
    expect(stream.status.streamStatus).toBe("active");
    expect(stream.cdn.ingestionInfo.rtmpsIngestionAddress).toMatch(/^rtmps:\/\//);
    expect(stream.cdn.ingestionInfo.streamName).toBeTruthy();

    const bound = await api(
      server,
      `/youtube/v3/liveBroadcasts/bind?id=${broadcast.id}&streamId=${stream.id}&part=id,contentDetails,status`,
      { method: "POST" },
    );
    expect(bound.status).toBe(200);
    const boundBody = await json(bound);
    expect(boundBody.id).toBe(broadcast.id);
    expect(boundBody.contentDetails.boundStreamId).toBe(stream.id);
    expect(boundBody.status.lifeCycleStatus).toBe("live");

    const readBroadcast = await api(
      server,
      `/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails&id=${broadcast.id}`,
    );
    expect(readBroadcast.status).toBe(200);
    const broadcastBody = await json(readBroadcast);
    expect(broadcastBody.items).toHaveLength(1);
    expect(broadcastBody.items[0].snippet.channelId).toBe(channelId);
    expect(broadcastBody.items[0].status.lifeCycleStatus).toBe("live");

    const readStream = await api(server, `/youtube/v3/liveStreams?part=cdn,status&id=${stream.id}`);
    expect(readStream.status).toBe(200);
    const streamBody = await json(readStream);
    expect(streamBody.items[0].cdn.ingestionInfo.streamName).toBe(stream.cdn.ingestionInfo.streamName);

    const completed = await api(
      server,
      `/youtube/v3/liveBroadcasts/transition?broadcastStatus=complete&id=${broadcast.id}&part=id,status`,
      { method: "POST" },
    );
    expect(completed.status).toBe(200);
    const completedBody = await json(completed);
    expect(completedBody.id).toBe(broadcast.id);
    expect(completedBody.status.lifeCycleStatus).toBe("complete");

    const video = await api(server, `/youtube/v3/videos?part=snippet,status&id=${broadcast.id}`);
    expect(video.status).toBe(200);
    const videoBody = await json(video);
    expect(videoBody.items[0].snippet.title).toBe("Meltiply live event");
    expect(videoBody.items[0].status.privacyStatus).toBe("unlisted");

    const invalid = await api(
      server,
      `/youtube/v3/liveBroadcasts/transition?broadcastStatus=complete&id=${broadcast.id}&part=id,status`,
      { method: "POST" },
    );
    expect(invalid.status).toBe(400);
    expect(((await json(invalid)) as any).error.errors[0].reason).toBe("invalidTransition");
  });

  it("keeps broadcasts ready without auto-start and supports delete cleanup", async () => {
    const server = setup();
    const broadcast = await createBroadcast(server, false);
    const stream = await createStream(server);
    const bound = await api(
      server,
      `/youtube/v3/liveBroadcasts/bind?id=${broadcast.id}&streamId=${stream.id}&part=id,contentDetails,status`,
      { method: "POST" },
    );
    const boundBody = await json(bound);
    expect(boundBody.status.lifeCycleStatus).toBe("ready");

    const rejectDelete = await api(server, `/youtube/v3/liveStreams?id=${stream.id}`, { method: "DELETE" });
    expect(rejectDelete.status).toBe(400);

    const deleted = await api(server, `/youtube/v3/liveBroadcasts?id=${broadcast.id}`, { method: "DELETE" });
    expect(deleted.status).toBe(204);
    const missing = await api(server, `/youtube/v3/liveBroadcasts?part=id&id=${broadcast.id}`);
    expect(((await json(missing)) as any).items).toEqual([]);

    const streamDeleted = await api(server, `/youtube/v3/liveStreams?id=${stream.id}`, { method: "DELETE" });
    expect(streamDeleted.status).toBe(204);
  });

  it("rejects malformed live resources and invalid selectors", async () => {
    const server = setup();
    const missingTitle = await api(server, "/youtube/v3/liveBroadcasts?part=snippet,status", postJson({ snippet: {} }));
    expect(missingTitle.status).toBe(400);
    expect(((await json(missingTitle)) as any).error.errors[0].reason).toBe("titleRequired");

    const invalidPart = await api(server, "/youtube/v3/liveBroadcasts?part=bad&id=anything");
    expect(invalidPart.status).toBe(400);
    expect(((await json(invalidPart)) as any).error.errors[0].reason).toBe("invalidPart");

    const noSelector = await api(server, "/youtube/v3/liveBroadcasts?part=id");
    expect(noSelector.status).toBe(400);

    const badResolution = await api(
      server,
      "/youtube/v3/liveStreams?part=snippet,cdn",
      postJson({
        snippet: { title: "stream" },
        cdn: { ingestionType: "rtmp", resolution: "4k", frameRate: "variable" },
      }),
    );
    expect(badResolution.status).toBe(400);
    expect(((await json(badResolution)) as any).error.errors[0].reason).toBe("invalidResolution");
  });
});
