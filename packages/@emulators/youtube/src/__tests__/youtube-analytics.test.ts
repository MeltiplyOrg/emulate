import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import youtubePlugin from "../index.js";

const base = "http://localhost:4022";
const token = "dev-token";
const channelId = "UCseedchan1";
const videoId = "seedvideo01";

type Server = ReturnType<typeof setup>;

function setup() {
  const server = createServer(youtubePlugin, { baseUrl: base });
  youtubePlugin.seed?.(server.store, base);
  return server;
}

function api(server: Server, path: string, init: RequestInit = {}, accessToken: string | null = token) {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  return server.app.request(`${base}${path}`, { ...init, headers });
}

function reportQuery(extra: Record<string, string> = {}) {
  return new URLSearchParams({
    ids: `channel==${channelId}`,
    startDate: "2005-02-14",
    endDate: "2026-01-02",
    metrics: "views,likes,comments,shares",
    filters: `video==${videoId}`,
    ...extra,
  });
}

describe("YouTube Analytics reports", () => {
  it("returns per-video lifetime metrics in the YouTube Analytics response shape", async () => {
    const server = setup();
    const response = await api(server, `/v2/reports?${reportQuery()}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      kind: "youtubeAnalytics#resultTable",
      columnHeaders: [
        { name: "views", columnType: "METRIC", dataType: "INTEGER" },
        { name: "likes", columnType: "METRIC", dataType: "INTEGER" },
        { name: "comments", columnType: "METRIC", dataType: "INTEGER" },
        { name: "shares", columnType: "METRIC", dataType: "INTEGER" },
      ],
      rows: [[120, 12, 1, 3]],
    });
  });

  it("supports channel==mine, aggregate reports, and video dimensions", async () => {
    const server = setup();
    const mine = await api(
      server,
      `/v2/reports?${reportQuery({ ids: "channel==mine", filters: "", dimensions: "video" })}`,
    );
    expect(mine.status).toBe(200);
    expect(await mine.json()).toEqual({
      kind: "youtubeAnalytics#resultTable",
      columnHeaders: [
        { name: "video", columnType: "DIMENSION", dataType: "STRING" },
        { name: "views", columnType: "METRIC", dataType: "INTEGER" },
        { name: "likes", columnType: "METRIC", dataType: "INTEGER" },
        { name: "comments", columnType: "METRIC", dataType: "INTEGER" },
        { name: "shares", columnType: "METRIC", dataType: "INTEGER" },
      ],
      rows: [[videoId, 120, 12, 1, 3]],
    });
  });

  it("returns empty rows for unknown videos and rejects invalid requests with Google error envelopes", async () => {
    const server = setup();
    const unknown = await api(server, `/v2/reports?${reportQuery({ filters: "video==unknown" })}`);
    expect(unknown.status).toBe(200);
    expect(((await unknown.json()) as any).rows).toEqual([]);

    const missing = await api(server, "/v2/reports");
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as any).error).toMatchObject({ code: 400 });

    const wrongChannel = await api(server, `/v2/reports?${reportQuery({ ids: "channel==UCseedchan2" })}`);
    expect(wrongChannel.status).toBe(403);

    const badMetric = await api(server, `/v2/reports?${reportQuery({ metrics: "not_a_metric" })}`);
    expect(badMetric.status).toBe(400);

    const invalidDate = await api(server, `/v2/reports?${reportQuery({ startDate: "2026-02-30" })}`);
    expect(invalidDate.status).toBe(400);

    const beforePublish = await api(
      server,
      `/v2/reports?${reportQuery({ startDate: "2025-01-01", endDate: "2025-12-31" })}`,
    );
    expect(beforePublish.status).toBe(200);
    expect(((await beforePublish.json()) as any).rows).toEqual([]);

    const unauthenticated = await api(server, `/v2/reports?${reportQuery()}`, {}, null);
    expect(unauthenticated.status).toBe(401);
  });
});
