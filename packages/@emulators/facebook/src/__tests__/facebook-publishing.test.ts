import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import facebookPlugin from "../index.js";

const base = "http://localhost:4020";
const token = "dev-token";
const testPageId = "1353269864728879";

type Server = ReturnType<typeof setup>;

function setup() {
  const server = createServer(facebookPlugin, { baseUrl: base });
  facebookPlugin.seed?.(server.store, base);
  return server;
}

function api(server: Server, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return server.app.request(`${base}${path}`, { ...init, headers });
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

async function stagePhoto(server: Server, url: string): Promise<string> {
  const response = await api(server, `/v25.0/${testPageId}/photos`, jsonBody({ url, published: false }));
  expect(response.status).toBe(200);
  const body = await json(response);
  expect(body.id).toEqual(expect.any(String));
  expect(body.post_id).toBeUndefined();
  return body.id;
}

describe("Facebook publishing compatibility", () => {
  it("stages unpublished photos and publishes media-only Page posts with stats fields", async () => {
    const server = setup();
    const photoId = await stagePhoto(server, "https://example.com/photo-one.jpg");

    const created = await api(
      server,
      `/v25.0/${testPageId}/feed`,
      jsonBody({ message: "", published: true, attached_media: [{ media_fbid: photoId }] }),
    );
    expect(created.status).toBe(200);
    const createdBody = await json(created);
    expect(createdBody.id).toMatch(new RegExp(`^${testPageId}_`));

    const read = await api(
      server,
      `/v25.0/${createdBody.id}?fields=id,message,is_published,attachments,shares,likes.summary(true).limit(0),comments.summary(true).limit(0)`,
    );
    expect(read.status).toBe(200);
    const post = await json(read);
    expect(post).toMatchObject({
      id: createdBody.id,
      message: "",
      is_published: true,
      likes: { summary: { total_count: 0 } },
      comments: { summary: { total_count: 0 } },
    });
    expect(post.attachments.data.some((item: any) => item.target?.id === photoId)).toBe(true);

    const insights = await api(
      server,
      `/v25.0/${createdBody.id}/insights?metric=post_impressions,post_clicks,post_comments_and_shares`,
    );
    expect(insights.status).toBe(200);
    const metrics = (await json(insights)).data;
    expect(metrics.map((metric: any) => metric.name)).toEqual([
      "post_impressions",
      "post_clicks",
      "post_comments_and_shares",
    ]);
    expect(metrics.every((metric: any) => metric.values.length === 1)).toBe(true);

    const modernInsights = await api(
      server,
      `/v25.0/${createdBody.id}/insights?metric=post_media_view,post_total_media_view_unique,post_video_views,post_clicks_by_type,post_reactions_by_type_total`,
    );
    expect(modernInsights.status).toBe(200);
    const modernMetrics = (await json(modernInsights)).data;
    expect(modernMetrics.map((metric: any) => metric.name)).toEqual([
      "post_media_view",
      "post_total_media_view_unique",
      "post_video_views",
      "post_clicks_by_type",
      "post_reactions_by_type_total",
    ]);
    expect(modernMetrics[3].values[0].value).toMatchObject({ other_clicks: 0, link_clicks: 0 });
    expect(modernMetrics[4].values[0].value).toMatchObject({ like: 0 });

    const metricPath = await api(server, `/v25.0/${createdBody.id}/insights/post_media_view`);
    expect(metricPath.status).toBe(200);
    expect((await json(metricPath)).data[0]).toMatchObject({ name: "post_media_view" });

    const linkCards = await api(
      server,
      `/v25.0/${testPageId}/feed`,
      jsonBody({
        message: "Link cards",
        link: "https://example.com/landing",
        child_attachments: [
          { link: "https://example.com/one", picture: "https://example.com/one.jpg", name: "One" },
          { link: "https://example.com/two", picture: "https://example.com/two.jpg", name: "Two" },
        ],
        multi_share_optimized: false,
      }),
    );
    expect(linkCards.status).toBe(200);

    const invalidCards = await api(
      server,
      `/v25.0/${testPageId}/feed`,
      jsonBody({ message: "Invalid cards", child_attachments: [{ link: "https://example.com/one" }] }),
    );
    expect(invalidCards.status).toBe(400);

    const draft = await api(
      server,
      `/v25.0/${testPageId}/feed`,
      jsonBody({ message: "Native draft", published: false }),
    );
    expect(draft.status).toBe(200);
    const draftBody = await json(draft);
    const draftLookup = await api(server, `/v25.0/${draftBody.id}?fields=id,is_published`);
    expect(await json(draftLookup)).toMatchObject({ is_published: false });
  });

  it("supports Reel upload phases, reel status reads, engagement summaries, and video insights", async () => {
    const server = setup();
    const started = await api(server, `/v25.0/${testPageId}/video_reels?upload_phase=start`, { method: "POST" });
    expect(started.status).toBe(200);
    const start = await json(started);
    expect(start.upload_url).toBe(`https://rupload.facebook.com/video-upload/v25.0/${start.video_id}`);

    const premature = await api(
      server,
      `/v25.0/${testPageId}/video_reels?upload_phase=finish&video_id=${start.video_id}&video_state=PUBLISHED`,
      { method: "POST" },
    );
    expect(premature.status).toBe(400);

    const uploaded = await api(server, `/video-upload/v25.0/${start.video_id}`, {
      method: "POST",
      headers: { file_url: "https://example.com/reel.mp4" },
    });
    expect(uploaded.status).toBe(200);
    expect(await json(uploaded)).toEqual({ success: true });

    const finished = await api(
      server,
      `/v25.0/${testPageId}/video_reels?upload_phase=finish&video_id=${start.video_id}&video_state=PUBLISHED&description=Reel`,
      { method: "POST" },
    );
    expect(finished.status).toBe(200);
    expect(await json(finished)).toEqual({ success: true, post_id: expect.any(String) });

    const video = await api(
      server,
      `/v25.0/${start.video_id}?fields=id,status,likes.summary(true).limit(0),comments.summary(true).limit(0)`,
    );
    expect(video.status).toBe(200);
    expect(await json(video)).toMatchObject({
      id: start.video_id,
      status: {
        video_status: "ready",
        uploading_phase: { status: "complete" },
        processing_phase: { status: "complete" },
        publishing_phase: { status: "complete" },
      },
      likes: { summary: { total_count: 0 } },
      comments: { summary: { total_count: 0 } },
    });

    const insights = await api(
      server,
      `/v25.0/${start.video_id}/video_insights?metric=blue_reels_play_count,post_video_social_actions&period=lifetime`,
    );
    expect(insights.status).toBe(200);
    const metrics = (await json(insights)).data;
    expect(metrics).toEqual([
      expect.objectContaining({ name: "blue_reels_play_count", values: [{ value: 0 }] }),
      expect.objectContaining({ name: "post_video_social_actions", values: [{ value: 0 }] }),
    ]);

    const reels = await api(server, `/v25.0/${testPageId}/video_reels?fields=id,description,status`);
    expect(reels.status).toBe(200);
    expect((await json(reels)).data).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: start.video_id, description: "Reel" })]),
    );

    const scheduledStartResponse = await api(server, `/v25.0/${testPageId}/video_reels?upload_phase=START`, {
      method: "POST",
    });
    const scheduledStart = await json(scheduledStartResponse);
    await api(server, `/video-upload/v25.0/${scheduledStart.video_id}`, {
      method: "POST",
      headers: { file_url: "https://example.com/scheduled-reel.mp4" },
    });
    const scheduledAt = Math.floor(Date.now() / 1000) + 7200;
    const scheduledFinish = await api(
      server,
      `/v25.0/${testPageId}/video_reels?upload_phase=FINISH&video_id=${scheduledStart.video_id}&video_state=SCHEDULED&scheduled_publish_time=${scheduledAt}`,
      { method: "POST" },
    );
    expect(scheduledFinish.status).toBe(200);
    const scheduledBody = await json(scheduledFinish);
    const scheduledPost = await api(
      server,
      `/v25.0/${scheduledBody.post_id}?fields=id,is_published,scheduled_publish_time`,
    );
    expect(await json(scheduledPost)).toMatchObject({
      id: scheduledBody.post_id,
      is_published: false,
      scheduled_publish_time: scheduledAt,
    });
  });

  it("supports photo and video stories with Page story lookup", async () => {
    const server = setup();
    const photoId = await stagePhoto(server, "https://example.com/story-photo.jpg");
    const photoStory = await api(server, `/v25.0/${testPageId}/photo_stories`, jsonBody({ photo_id: photoId }));
    expect(photoStory.status).toBe(200);
    const photoStoryBody = await json(photoStory);
    expect(photoStoryBody).toEqual({ success: true, post_id: expect.any(String) });

    const started = await api(server, `/v25.0/${testPageId}/video_stories?upload_phase=start`, { method: "POST" });
    const start = await json(started);
    const storyBytes = Buffer.from("local story video bytes");
    await api(server, `/video-upload/v25.0/${start.video_id}`, {
      method: "POST",
      headers: {
        "content-type": "application/octet-stream",
        file_size: String(storyBytes.length),
        offset: "0",
      },
      body: storyBytes,
    });
    const finished = await api(
      server,
      `/v25.0/${testPageId}/video_stories?upload_phase=finish&video_id=${start.video_id}`,
      { method: "POST" },
    );
    expect(finished.status).toBe(200);
    const videoStoryBody = await json(finished);
    expect(videoStoryBody).toEqual({ success: true, post_id: expect.any(String) });

    const stories = await api(server, `/v25.0/${testPageId}/stories?limit=100`);
    expect(stories.status).toBe(200);
    const rows = (await json(stories)).data;
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ media_id: photoId, post_id: photoStoryBody.post_id, status: "PUBLISHED" }),
        expect.objectContaining({ media_id: start.video_id, post_id: videoStoryBody.post_id, status: "PUBLISHED" }),
      ]),
    );
  });

  it("supports live videos, ending broadcasts, crossposts, slideshows, and video A/B tests", async () => {
    const server = setup();
    const live = await api(
      server,
      `/v25.0/${testPageId}/live_videos`,
      jsonBody({ status: "LIVE_NOW", title: "Live", description: "Live description" }),
    );
    expect(live.status).toBe(200);
    const liveBody = await json(live);
    expect(liveBody.secure_stream_url).toMatch(/^rtmps:\/\//);

    const liveRead = await api(server, `/v25.0/${liveBody.id}?fields=id,status,secure_stream_url`);
    expect(await json(liveRead)).toMatchObject({ id: liveBody.id, status: "LIVE_NOW" });
    const ended = await api(server, `/v25.0/${liveBody.id}?end_live_video=true`, { method: "POST" });
    expect(await json(ended)).toEqual({ id: liveBody.id });
    const vod = await api(server, `/v25.0/${liveBody.id}?fields=id,status`);
    expect(await json(vod)).toMatchObject({ id: liveBody.id, status: "VOD" });

    const source = await api(
      server,
      `/v25.0/${testPageId}/videos`,
      jsonBody({ file_url: "https://example.com/source.mp4", description: "Source", published: false }),
    );
    const sourceId = (await json(source)).id;
    const crosspost = await api(
      server,
      `/v25.0/${testPageId}/videos`,
      jsonBody({ crossposted_video_id: sourceId, description: "Crosspost" }),
    );
    expect(crosspost.status).toBe(200);

    const slideshow = await api(
      server,
      `/v25.0/${testPageId}/videos`,
      jsonBody({
        slideshow_spec: {
          images_urls: ["https://example.com/one.jpg", "https://example.com/two.jpg", "https://example.com/three.jpg"],
        },
        description: "Slideshow",
      }),
    );
    expect(slideshow.status).toBe(200);

    const variant = await api(
      server,
      `/v25.0/${testPageId}/videos`,
      jsonBody({ file_url: "https://example.com/variant.mp4", description: "Variant", published: false }),
    );
    const variantId = (await json(variant)).id;
    const test = await api(
      server,
      `/v25.0/${testPageId}/ab_tests`,
      jsonBody({
        name: "Experiment",
        description: "Compare two unpublished videos.",
        control_video_id: sourceId,
        experiment_video_ids: [sourceId, variantId],
        optimization_goal: "VIDEO_VIEWS_60S",
        duration: 1800,
      }),
    );
    expect(test.status).toBe(200);
    const testBody = await json(test);
    const readTest = await api(server, `/v25.0/${testBody.id}`);
    expect(await json(readTest)).toMatchObject({
      id: testBody.id,
      name: "Experiment",
      control_video_id: sourceId,
      publish_status: "CREATED",
    });
    const listTests = await api(server, `/v25.0/${testPageId}/ab_tests`);
    expect((await json(listTests)).data).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: testBody.id })]),
    );
  });
});
