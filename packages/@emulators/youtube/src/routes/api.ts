import { forwardedRequestOrigin, type Context } from "@emulators/core";
import { hasYouTubeScope, resolveYouTubeAuth, validApiKey, YOUTUBE_SCOPES, type YouTubeAuthContext } from "../auth.js";
import type { YouTubeComment, YouTubeLiveBroadcast, YouTubeLiveStream, YouTubeVideo } from "../entities.js";
import {
  googleError,
  integerParam,
  invalidPart,
  listResponse,
  parts,
  readJson,
  selectResource,
  serializeActivity,
  serializeCaption,
  serializeChannel,
  serializeChannelSection,
  serializeComment,
  serializeCommentThread,
  serializeLiveBroadcast,
  serializeLiveStream,
  serializePlaylist,
  serializePlaylistItem,
  serializeSubscription,
  serializeVideo,
  splitCommaList,
} from "../helpers.js";
import { getYouTubeStore, nextYouTubeId, randomYouTubeId } from "../store.js";
import type { YouTubeRouteContext } from "./oauth.js";

function now(): string {
  return new Date().toISOString();
}

function oauth(c: Context, ctx: YouTubeRouteContext, scope?: string): YouTubeAuthContext | Response {
  const auth = resolveYouTubeAuth(c, ctx.store);
  if (!auth)
    return googleError(c, 401, "The request does not have valid authentication credentials.", "authError", {
      domain: "global",
      location: "Authorization",
      locationType: "header",
    });
  if (scope && !hasYouTubeScope(auth, scope))
    return googleError(c, 403, "The request does not have permission for the requested operation.", "forbidden", {
      domain: "youtube.common",
    });
  return auth;
}

function readAccess(
  c: Context,
  ctx: YouTubeRouteContext,
  scope = YOUTUBE_SCOPES.readonly,
): YouTubeAuthContext | Response | null {
  const auth = resolveYouTubeAuth(c, ctx.store);
  if (auth && hasYouTubeScope(auth, scope)) return auth;
  if (validApiKey(ctx.store, c.req.query("key"))) return null;
  if (auth)
    return googleError(c, 403, "The request does not have permission for the requested operation.", "forbidden", {
      domain: "youtube.common",
    });
  return googleError(c, 401, "The request does not have valid authentication credentials.", "authError", {
    domain: "global",
    location: "Authorization",
    locationType: "header",
  });
}

function writeAccess(c: Context, ctx: YouTubeRouteContext): YouTubeAuthContext | Response {
  return oauth(c, ctx, YOUTUBE_SCOPES.youtube);
}

function writeAccessAny(c: Context, ctx: YouTubeRouteContext, scopes: string[]): YouTubeAuthContext | Response {
  const auth = resolveYouTubeAuth(c, ctx.store);
  if (!auth)
    return googleError(c, 401, "The request does not have valid authentication credentials.", "authError", {
      domain: "global",
      location: "Authorization",
      locationType: "header",
    });
  if (!scopes.some((scope) => hasYouTubeScope(auth, scope)))
    return googleError(c, 403, "The request does not have permission for the requested operation.", "forbidden", {
      domain: "youtube.common",
    });
  return auth;
}

function canSeeVideo(video: YouTubeVideo, access: YouTubeAuthContext | null): boolean {
  return video.privacy_status !== "private" || access?.channelId === video.channel_id;
}

function canSeeComment(ctx: YouTubeRouteContext, comment: YouTubeComment, access: YouTubeAuthContext | null): boolean {
  const video = getYouTubeStore(ctx.store).videos.findOneBy("video_id", comment.video_id);
  if (!video || !canSeeVideo(video, access)) return false;
  return (
    comment.moderation_status === "published" ||
    access?.channelId === comment.channel_id ||
    access?.channelId === comment.author_channel_id
  );
}

function channelTitle(ctx: YouTubeRouteContext, id: string): string {
  return getYouTubeStore(ctx.store).channels.findOneBy("channel_id", id)?.title ?? "";
}

function selectList<T>(items: T[], c: Context): { page: T[]; next?: string; prev?: string } {
  const max = integerParam(c.req.query("maxResults")) ?? 5;
  const token = integerParam(c.req.query("pageToken")) ?? 0;
  const page = items.slice(token, token + max);
  return {
    page,
    next: token + page.length < items.length ? String(token + page.length) : undefined,
    prev: token > 0 ? String(Math.max(0, token - max)) : undefined,
  };
}

function invalidSelector(c: Context, names: string[]): Response | null {
  const present = names.filter((name) => c.req.query(name) !== undefined);
  if (present.length !== 1) {
    return googleError(
      c,
      400,
      `No filter selected. Exactly one of ${names.join(", ")} must be specified.`,
      "missingRequiredParameter",
      { location: present[0] ?? names[0], locationType: "parameter" },
    );
  }
  return null;
}

function idList(c: Context, name = "id"): string[] {
  return splitCommaList(c.req.query(name));
}

function checkWriteParts(c: Context, body: Record<string, unknown>): Response | null {
  const queryParts = new Set(parts(c));
  const bodyParts = Object.keys(body).filter((key) =>
    [
      "snippet",
      "contentDetails",
      "status",
      "statistics",
      "brandingSettings",
      "contentOwnerDetails",
      "cdn",
      "monetizationDetails",
      "localizations",
      "recordingDetails",
      "paidProductPlacementDetails",
      "fileDetails",
      "processingDetails",
      "suggestions",
      "liveStreamingDetails",
      "player",
      "topicDetails",
    ].includes(key),
  );
  const extra = bodyParts.find((part) => !queryParts.has(part));
  if (extra)
    return googleError(
      c,
      400,
      `The request body specifies the part ${extra}, but the part parameter does not include it.`,
      "partNotWritable",
      { location: "part", locationType: "parameter" },
    );
  return null;
}

async function channelsList(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const access = readAccess(c, ctx);
  if (access instanceof Response) return access;
  const badPart = invalidPart(c, "channels", [
    "snippet",
    "contentDetails",
    "statistics",
    "status",
    "brandingSettings",
    "contentOwnerDetails",
    "id",
    "localizations",
  ]);
  if (badPart) return badPart;
  const badSelector = invalidSelector(c, ["forHandle", "forUsername", "id", "managedByMe", "mine"]);
  if (badSelector) return badSelector;
  const ys = getYouTubeStore(ctx.store);
  let items = ys.channels.all();
  if (c.req.query("id") !== undefined) {
    const ids = idList(c);
    items = items.filter((channel) => ids.includes(channel.channel_id));
  } else if (c.req.query("forHandle") !== undefined) {
    const handle = (c.req.query("forHandle") ?? "").replace(/^@/, "").toLowerCase();
    items = items.filter((channel) => channel.handle === handle);
  } else if (c.req.query("forUsername") !== undefined) {
    const username = (c.req.query("forUsername") ?? "").toLowerCase();
    items = items.filter(
      (channel) => channel.handle === username || channel.custom_url.replace(/^@/, "").toLowerCase() === username,
    );
  } else {
    if (!access)
      return googleError(
        c,
        401,
        "The mine or managedByMe filter requires OAuth authentication.",
        "authorizationRequired",
      );
    const mine = c.req.query("mine") === "true";
    const managed = c.req.query("managedByMe") === "true";
    if (!mine && !managed)
      return googleError(c, 400, "The mine or managedByMe parameter must be true.", "invalidBooleanValue");
    items = items.filter((channel) => channel.channel_id === access.channelId);
  }
  const selected = selectList(items, c);
  const resources = selected.page.map((channel) => selectResource(serializeChannel(channel), parts(c)));
  return c.json(listResponse("channel", resources, items.length, selected.next, selected.prev));
}

async function channelsUpdate(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "channels", ["snippet", "brandingSettings", "status"]);
  if (badPart) return badPart;
  const body = await readJson(c);
  const mismatch = checkWriteParts(c, body);
  if (mismatch) return mismatch;
  const id = typeof body.id === "string" ? body.id : "";
  const ys = getYouTubeStore(ctx.store);
  const channel = ys.channels.findOneBy("channel_id", id);
  if (!channel)
    return googleError(c, 404, "The channel specified by the request cannot be found.", "channelNotFound", {
      domain: "youtube.channel",
    });
  if (channel.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to update this channel.", "forbidden", {
      domain: "youtube.channel",
    });
  const snippet =
    typeof body.snippet === "object" && body.snippet && !Array.isArray(body.snippet)
      ? (body.snippet as Record<string, unknown>)
      : {};
  const updated = ys.channels.update(channel.id, {
    title: typeof snippet.title === "string" ? snippet.title : channel.title,
    description: typeof snippet.description === "string" ? snippet.description : channel.description,
  });
  return c.json(selectResource(serializeChannel(updated!), parts(c)));
}

async function videosList(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const access = readAccess(c, ctx);
  if (access instanceof Response) return access;
  const badPart = invalidPart(c, "videos", [
    "snippet",
    "contentDetails",
    "status",
    "statistics",
    "processingDetails",
    "paidProductPlacementDetails",
    "player",
    "topicDetails",
    "recordingDetails",
    "localizations",
    "id",
  ]);
  if (badPart) return badPart;
  const requestedParts = parts(c);
  if (requestedParts.includes("processingDetails") && !access)
    return googleError(c, 401, "The processingDetails part requires OAuth authentication.", "authorizationRequired");
  const badSelector = invalidSelector(c, ["id", "chart", "myRating"]);
  if (badSelector) return badSelector;
  const ys = getYouTubeStore(ctx.store);
  let items = ys.videos.all().filter((video) => !video.deleted && video.privacy_status === "public");
  if (c.req.query("id") !== undefined) {
    const ids = idList(c);
    const all = ys.videos.all().filter((video) => !video.deleted && ids.includes(video.video_id));
    items = access
      ? all.filter((video) => video.privacy_status === "public" || video.channel_id === access.channelId)
      : all.filter((video) => video.privacy_status === "public");
  } else if (c.req.query("chart") !== undefined) {
    if (c.req.query("chart") !== "mostPopular")
      return googleError(c, 400, "The requested chart is not supported.", "invalidChart", {
        location: "chart",
        locationType: "parameter",
      });
    const category = c.req.query("videoCategoryId");
    if (category) items = items.filter((video) => video.category_id === category);
    items = items.sort((a, b) => b.view_count - a.view_count);
  } else {
    if (!access)
      return googleError(c, 401, "The myRating filter requires OAuth authentication.", "authorizationRequired");
    return c.json(listResponse("video", [], 0));
  }
  const selected = selectList(items, c);
  return c.json(
    listResponse(
      "video",
      selected.page.map((video) => {
        const resource = serializeVideo(video, channelTitle(ctx, video.channel_id));
        if (access?.channelId !== video.channel_id) delete resource.processingDetails;
        if (resource.status && typeof resource.status === "object" && !Array.isArray(resource.status))
          delete (resource.status as Record<string, unknown>).containsSyntheticMedia;
        return selectResource(resource, parts(c));
      }),
      items.length,
      selected.next,
      selected.prev,
    ),
  );
}

async function videosUpdate(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "videos", [
    "snippet",
    "status",
    "localizations",
    "recordingDetails",
    "paidProductPlacementDetails",
  ]);
  if (badPart) return badPart;
  const body = await readJson(c);
  const mismatch = checkWriteParts(c, body);
  if (mismatch) return mismatch;
  const ys = getYouTubeStore(ctx.store);
  const video = ys.videos.findOneBy("video_id", typeof body.id === "string" ? body.id : "");
  if (!video || video.deleted)
    return googleError(c, 404, "The video specified by the request cannot be found.", "videoNotFound", {
      domain: "youtube.video",
    });
  if (video.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to update this video.", "forbidden", {
      domain: "youtube.video",
    });
  const snippet =
    typeof body.snippet === "object" && body.snippet && !Array.isArray(body.snippet)
      ? (body.snippet as Record<string, unknown>)
      : {};
  const status =
    typeof body.status === "object" && body.status && !Array.isArray(body.status)
      ? (body.status as Record<string, unknown>)
      : {};
  const updated = ys.videos.update(video.id, {
    title: typeof snippet.title === "string" ? snippet.title : video.title,
    description: typeof snippet.description === "string" ? snippet.description : video.description,
    tags: Array.isArray(snippet.tags) ? snippet.tags.map(String) : video.tags,
    category_id: typeof snippet.categoryId === "string" ? snippet.categoryId : video.category_id,
    privacy_status: typeof status.privacyStatus === "string" ? status.privacyStatus : video.privacy_status,
    license: typeof status.license === "string" ? status.license : video.license,
    embeddable: typeof status.embeddable === "boolean" ? status.embeddable : video.embeddable,
    public_stats_viewable:
      typeof status.publicStatsViewable === "boolean" ? status.publicStatsViewable : video.public_stats_viewable,
    made_for_kids:
      typeof status.selfDeclaredMadeForKids === "boolean"
        ? status.selfDeclaredMadeForKids
        : typeof status.madeForKids === "boolean"
          ? status.madeForKids
          : video.made_for_kids,
    contains_synthetic_media:
      typeof status.containsSyntheticMedia === "boolean"
        ? status.containsSyntheticMedia
        : video.contains_synthetic_media,
    has_paid_product_placement:
      typeof body.paidProductPlacementDetails === "object" &&
      body.paidProductPlacementDetails &&
      !Array.isArray(body.paidProductPlacementDetails)
        ? (body.paidProductPlacementDetails as Record<string, unknown>).hasPaidProductPlacement === true
        : video.has_paid_product_placement,
  });
  return c.json(selectResource(serializeVideo(updated!, channelTitle(ctx, updated!.channel_id)), parts(c)));
}

async function videosDelete(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const ys = getYouTubeStore(ctx.store);
  const video = ys.videos.findOneBy("video_id", c.req.query("id") ?? "");
  if (!video || video.deleted)
    return googleError(c, 404, "The video specified by the request cannot be found.", "videoNotFound", {
      domain: "youtube.video",
    });
  if (video.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to delete this video.", "forbidden", {
      domain: "youtube.video",
    });
  ys.videos.update(video.id, { deleted: true });
  return c.body(null, 204);
}

async function videosRate(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = oauth(c, ctx, YOUTUBE_SCOPES.forceSsl);
  if (auth instanceof Response) return auth;
  const rating = c.req.query("rating");
  if (!["like", "dislike", "none"].includes(rating ?? ""))
    return googleError(c, 400, "The rating parameter is invalid.", "invalidRating", {
      location: "rating",
      locationType: "parameter",
    });
  const ys = getYouTubeStore(ctx.store);
  const video = ys.videos.findOneBy("video_id", c.req.query("id") ?? "");
  if (!video || video.deleted)
    return googleError(c, 404, "The video specified by the request cannot be found.", "videoNotFound", {
      domain: "youtube.video",
    });
  const ratings = ctx.store.getData<Map<string, string>>("youtube.ratings") ?? new Map<string, string>();
  const ratingKey = `${auth.user!.subject}:${video.video_id}`;
  const previousRating = ratings.get(ratingKey) || "none";
  if (rating === "none") ratings.delete(ratingKey);
  else ratings.set(ratingKey, rating!);
  ctx.store.setData("youtube.ratings", ratings);
  const likeDelta = (rating === "like" ? 1 : 0) - (previousRating === "like" ? 1 : 0);
  ys.videos.update(video.id, { like_count: Math.max(0, video.like_count + likeDelta) });
  return c.body(null, 204);
}

async function videosGetRating(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = oauth(c, ctx, YOUTUBE_SCOPES.forceSsl);
  if (auth instanceof Response) return auth;
  const ids = idList(c);
  if (!ids.length)
    return googleError(c, 400, "The id parameter is required.", "missingRequiredParameter", {
      location: "id",
      locationType: "parameter",
    });
  const ratings = ctx.store.getData<Map<string, string>>("youtube.ratings") ?? new Map<string, string>();
  return c.json({
    kind: "youtube#videoGetRatingResponse",
    etag: "rating",
    items: ids.map((videoId) => ({ videoId, rating: ratings.get(`${auth.user!.subject}:${videoId}`) || "none" })),
  });
}

async function videosReportAbuse(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = oauth(c, ctx, YOUTUBE_SCOPES.forceSsl);
  if (auth instanceof Response) return auth;
  const body = await readJson(c);
  const videoId = typeof body.videoId === "string" ? body.videoId : "";
  const reasonId = typeof body.reasonId === "string" ? body.reasonId : "";
  if (!videoId || !reasonId)
    return googleError(c, 400, "videoId and reasonId are required.", "missingRequiredParameter");
  const reports = ctx.store.getData<Array<Record<string, unknown>>>("youtube.abuseReports") ?? [];
  reports.push({
    videoId,
    reasonId,
    secondaryReasonId: body.secondaryReasonId,
    comments: body.comments,
    reportedBy: auth.channelId,
    createdAt: now(),
  });
  ctx.store.setData("youtube.abuseReports", reports);
  return c.body(null, 204);
}

function createVideo(
  ctx: YouTubeRouteContext,
  channelId: string,
  metadata: Record<string, unknown>,
  forcedVideoId?: string,
): YouTubeVideo {
  const ys = getYouTubeStore(ctx.store);
  const snippet =
    typeof metadata.snippet === "object" && metadata.snippet && !Array.isArray(metadata.snippet)
      ? (metadata.snippet as Record<string, unknown>)
      : {};
  const status =
    typeof metadata.status === "object" && metadata.status && !Array.isArray(metadata.status)
      ? (metadata.status as Record<string, unknown>)
      : {};
  const paidProductPlacement =
    typeof metadata.paidProductPlacementDetails === "object" &&
    metadata.paidProductPlacementDetails &&
    !Array.isArray(metadata.paidProductPlacementDetails)
      ? (metadata.paidProductPlacementDetails as Record<string, unknown>)
      : {};
  const videoId = forcedVideoId ?? nextYouTubeId(ctx.store, "video");
  const video = ys.videos.insert({
    video_id: videoId,
    channel_id: channelId,
    title: typeof snippet.title === "string" && snippet.title ? snippet.title : "Untitled video",
    description: typeof snippet.description === "string" ? snippet.description : "",
    published_at: now(),
    tags: Array.isArray(snippet.tags) ? snippet.tags.map(String) : [],
    category_id: typeof snippet.categoryId === "string" ? snippet.categoryId : "22",
    default_language: typeof snippet.defaultLanguage === "string" ? snippet.defaultLanguage : null,
    duration: "PT0S",
    dimension: "2d",
    definition: "hd",
    caption: false,
    licensed_content: false,
    projection: "rectangular",
    upload_status: "processed",
    privacy_status: typeof status.privacyStatus === "string" ? status.privacyStatus : "private",
    license: typeof status.license === "string" ? status.license : "youtube",
    embeddable: typeof status.embeddable === "boolean" ? status.embeddable : true,
    public_stats_viewable: typeof status.publicStatsViewable === "boolean" ? status.publicStatsViewable : true,
    made_for_kids:
      typeof status.selfDeclaredMadeForKids === "boolean"
        ? status.selfDeclaredMadeForKids
        : status.madeForKids === true,
    contains_synthetic_media: typeof status.containsSyntheticMedia === "boolean" ? status.containsSyntheticMedia : null,
    has_paid_product_placement:
      typeof metadata.paidProductPlacementDetails === "object" &&
      metadata.paidProductPlacementDetails &&
      !Array.isArray(metadata.paidProductPlacementDetails)
        ? paidProductPlacement.hasPaidProductPlacement === true
        : null,
    view_count: 0,
    like_count: 0,
    comment_count: 0,
    share_count: 0,
    thumbnail_default: `https://i.ytimg.com/vi/${videoId}/default.jpg`,
    thumbnail_medium: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    thumbnail_high: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    source_url: null,
    deleted: false,
  });
  ys.activities.insert({
    activity_id: nextYouTubeId(ctx.store, "activity"),
    channel_id: channelId,
    type: "upload",
    video_id: videoId,
    playlist_id: null,
    published_at: now(),
  });
  const channel = ys.channels.findOneBy("channel_id", channelId);
  if (channel) ys.channels.update(channel.id, { video_count: channel.video_count + 1 });
  void ctx.webhooks.dispatch("video.upload", undefined, { channelId, videoId }, "youtube");
  return video;
}

async function readMultipartUpload(
  c: Context,
): Promise<{ metadata: Record<string, unknown>; mediaBytes: number } | null> {
  const contentType = c.req.header("Content-Type") ?? "";
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = (match?.[1] ?? match?.[2])?.trim();
  if (!boundary) return null;
  const body = Buffer.from(await c.req.arrayBuffer());
  const marker = Buffer.from(`--${boundary}`);
  const parts: Array<{ headers: string; content: Buffer }> = [];
  let partStart = body.indexOf(marker);
  while (partStart >= 0) {
    const headerStart = partStart + marker.length;
    if (body.subarray(headerStart, headerStart + 2).toString() === "--") break;
    if (body.subarray(headerStart, headerStart + 2).toString() !== "\r\n") return null;
    const headerEnd = body.indexOf("\r\n\r\n", headerStart + 2);
    if (headerEnd < 0) return null;
    const contentStart = headerEnd + 4;
    const nextBoundary = body.indexOf(Buffer.from(`\r\n--${boundary}`), contentStart);
    if (nextBoundary < 0) return null;
    parts.push({
      headers: body
        .subarray(headerStart + 2, headerEnd)
        .toString("utf8")
        .toLowerCase(),
      content: body.subarray(contentStart, nextBoundary),
    });
    partStart = nextBoundary + 2;
  }
  let metadata: Record<string, unknown> | null = null;
  let mediaBytes = 0;
  for (const part of parts) {
    if (part.headers.includes("application/json")) {
      try {
        const parsed = JSON.parse(part.content.toString("utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
        metadata = parsed as Record<string, unknown>;
      } catch {
        return null;
      }
    } else {
      mediaBytes += part.content.byteLength;
    }
  }
  if (!metadata || !mediaBytes) return null;
  return { metadata, mediaBytes };
}

function uploadSessionLocation(c: Context, ctx: YouTubeRouteContext, sessionId: string): string {
  const origin = forwardedRequestOrigin(c, ctx.baseUrl);
  const url = new URL(origin);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const localBase = ["localhost", "127.0.0.1", "::1", "0.0.0.0"].includes(hostname) || hostname.endsWith(".localhost");
  const forwarded = c.req.header("X-Forwarded-Host") !== undefined;
  const canonicalOrigin = localBase && !forwarded && url.pathname === "/" ? "https://www.googleapis.com" : origin;
  const location = new URL(`${canonicalOrigin}/upload/youtube/v3/videos`);
  location.searchParams.set("uploadType", "resumable");
  location.searchParams.set("upload_id", sessionId);
  return location.toString();
}

async function videosInsert(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccessAny(c, ctx, [YOUTUBE_SCOPES.youtube, YOUTUBE_SCOPES.upload, YOUTUBE_SCOPES.forceSsl]);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "videos", [
    "id",
    "snippet",
    "status",
    "contentDetails",
    "localizations",
    "recordingDetails",
    "paidProductPlacementDetails",
  ]);
  if (badPart) return badPart;
  const uploadType = c.req.query("uploadType");
  if (uploadType === "resumable") {
    const metadata = await readJson(c);
    const mismatch = checkWriteParts(c, metadata);
    if (mismatch) return mismatch;
    const sessionId = randomYouTubeId(24);
    const ys = getYouTubeStore(ctx.store);
    const session = ys.uploadSessions.insert({
      session_id: sessionId,
      channel_id: auth.channelId!,
      metadata,
      parts: parts(c),
      upload_bytes: 0,
      video_id: null,
      expires_at: Date.now() + 24 * 60 * 60 * 1000,
      completed: false,
    });
    return new Response(null, {
      status: 200,
      headers: {
        Location: uploadSessionLocation(c, ctx, session.session_id),
        "X-Upload-Upload-Type": "resumable",
      },
    });
  }
  const multipart = (c.req.header("Content-Type") ?? "").toLowerCase().includes("multipart/related")
    ? await readMultipartUpload(c)
    : null;
  if ((c.req.header("Content-Type") ?? "").toLowerCase().includes("multipart/related") && !multipart) {
    return googleError(c, 400, "The multipart request body is malformed or missing its media part.", "badRequest", {
      domain: "youtube.video",
    });
  }
  const metadata = multipart?.metadata ?? (await readJson(c));
  const mismatch = checkWriteParts(c, metadata);
  if (mismatch) return mismatch;
  const video = createVideo(ctx, auth.channelId!, metadata);
  return c.json(selectResource(serializeVideo(video, channelTitle(ctx, video.channel_id)), parts(c)), 200);
}

async function uploadSessionPut(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const ys = getYouTubeStore(ctx.store);
  const session = ys.uploadSessions.findOneBy(
    "session_id",
    c.req.param("session_id") || c.req.query("upload_id") || "",
  );
  if (!session || session.expires_at < Date.now())
    return googleError(c, 404, "The upload session cannot be found.", "uploadNotFound", { domain: "youtube.video" });
  if (c.req.header("Authorization")) {
    const auth = writeAccessAny(c, ctx, [YOUTUBE_SCOPES.youtube, YOUTUBE_SCOPES.upload, YOUTUBE_SCOPES.forceSsl]);
    if (auth instanceof Response) return auth;
    if (session.channel_id !== auth.channelId)
      return googleError(c, 403, "The request does not have permission for this upload session.", "forbidden", {
        domain: "youtube.video",
      });
  }
  const range = c.req.header("Content-Range") ?? "";
  const totalMatch = /^bytes \*\/(\d+)$/.exec(range);
  if (totalMatch) {
    if (!session.completed)
      return new Response(null, {
        status: 308,
        headers: session.upload_bytes ? { Range: `bytes=0-${session.upload_bytes - 1}` } : {},
      });
    const video = ys.videos.findOneBy("video_id", session.video_id ?? "");
    return video
      ? c.json(selectResource(serializeVideo(video, channelTitle(ctx, video.channel_id)), session.parts), 201)
      : c.body(null, 404);
  }
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
  const body = Buffer.from(await c.req.arrayBuffer());
  if (match) {
    const first = Number(match[1]);
    const last = Number(match[2]);
    const total = Number(match[3]);
    if (first !== session.upload_bytes || body.byteLength !== last - first + 1 || last >= total)
      return googleError(c, 400, "Invalid Content-Range for the upload.", "invalidContentRange", {
        domain: "youtube.video",
      });
  }
  ys.uploadSessions.update(session.id, { upload_bytes: session.upload_bytes + body.byteLength });
  if (!match || Number(match[2]) + 1 === Number(match[3])) {
    const video = createVideo(ctx, session.channel_id, session.metadata);
    ys.videos.update(video.id, { upload_status: "processed" });
    ys.uploadSessions.update(session.id, { completed: true, video_id: video.video_id });
    return c.json(selectResource(serializeVideo(video, channelTitle(ctx, video.channel_id)), session.parts), 201);
  }
  return c.body(null, 308);
}

async function playlistsList(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const access = readAccess(c, ctx);
  if (access instanceof Response) return access;
  const badPart = invalidPart(c, "playlists", ["snippet", "status", "contentDetails", "localizations", "player", "id"]);
  if (badPart) return badPart;
  const badSelector = invalidSelector(c, ["channelId", "id", "mine"]);
  if (badSelector) return badSelector;
  const ys = getYouTubeStore(ctx.store);
  let items = ys.playlists.all().filter((playlist) => !playlist.deleted && playlist.privacy_status === "public");
  if (c.req.query("id") !== undefined) {
    const ids = idList(c);
    items = ys.playlists
      .all()
      .filter(
        (playlist) =>
          !playlist.deleted &&
          ids.includes(playlist.playlist_id) &&
          (playlist.privacy_status === "public" || playlist.channel_id === access?.channelId),
      );
  } else if (c.req.query("channelId") !== undefined) {
    items = items.filter((playlist) => playlist.channel_id === c.req.query("channelId"));
  } else {
    if (!access) return googleError(c, 401, "The mine filter requires OAuth authentication.", "authorizationRequired");
    if (c.req.query("mine") !== "true")
      return googleError(c, 400, "The mine parameter must be true.", "invalidBooleanValue");
    items = ys.playlists.all().filter((playlist) => !playlist.deleted && playlist.channel_id === access.channelId);
  }
  const selected = selectList(items, c);
  return c.json(
    listResponse(
      "playlist",
      selected.page.map((playlist) =>
        selectResource(serializePlaylist(playlist, channelTitle(ctx, playlist.channel_id)), parts(c)),
      ),
      items.length,
      selected.next,
      selected.prev,
    ),
  );
}

async function playlistsInsert(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "playlists", ["snippet", "status", "contentDetails", "localizations"]);
  if (badPart) return badPart;
  const body = await readJson(c);
  const mismatch = checkWriteParts(c, body);
  if (mismatch) return mismatch;
  const snippet =
    typeof body.snippet === "object" && body.snippet && !Array.isArray(body.snippet)
      ? (body.snippet as Record<string, unknown>)
      : null;
  if (!snippet || typeof snippet.title !== "string" || !snippet.title)
    return googleError(c, 400, "The request must specify a playlist title.", "playlistTitleRequired", {
      domain: "youtube.playlist",
      location: "snippet.title",
      locationType: "other",
    });
  const status =
    typeof body.status === "object" && body.status && !Array.isArray(body.status)
      ? (body.status as Record<string, unknown>)
      : {};
  const playlistId = nextYouTubeId(ctx.store, "playlist");
  const ys = getYouTubeStore(ctx.store);
  const playlist = ys.playlists.insert({
    playlist_id: playlistId,
    channel_id: auth.channelId!,
    title: snippet.title,
    description: typeof snippet.description === "string" ? snippet.description : "",
    published_at: now(),
    privacy_status: typeof status.privacyStatus === "string" ? status.privacyStatus : "private",
    item_count: 0,
    thumbnail_url: `https://example.com/youtube-playlist-${playlistId}.jpg`,
    deleted: false,
  });
  ys.activities.insert({
    activity_id: nextYouTubeId(ctx.store, "activity"),
    channel_id: auth.channelId!,
    type: "playlist",
    video_id: null,
    playlist_id: playlistId,
    published_at: now(),
  });
  void ctx.webhooks.dispatch("playlist.create", undefined, { channelId: auth.channelId, playlistId }, "youtube");
  return c.json(selectResource(serializePlaylist(playlist, channelTitle(ctx, playlist.channel_id)), parts(c)), 200);
}

async function playlistsUpdate(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "playlists", ["snippet", "status", "contentDetails", "localizations"]);
  if (badPart) return badPart;
  const body = await readJson(c);
  const mismatch = checkWriteParts(c, body);
  if (mismatch) return mismatch;
  const ys = getYouTubeStore(ctx.store);
  const playlist = ys.playlists.findOneBy("playlist_id", typeof body.id === "string" ? body.id : "");
  if (!playlist || playlist.deleted)
    return googleError(c, 404, "The playlist specified by the request cannot be found.", "playlistNotFound", {
      domain: "youtube.playlist",
    });
  if (playlist.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to update this playlist.", "forbidden", {
      domain: "youtube.playlist",
    });
  const snippet =
    typeof body.snippet === "object" && body.snippet && !Array.isArray(body.snippet)
      ? (body.snippet as Record<string, unknown>)
      : {};
  const status =
    typeof body.status === "object" && body.status && !Array.isArray(body.status)
      ? (body.status as Record<string, unknown>)
      : {};
  const updated = ys.playlists.update(playlist.id, {
    title: typeof snippet.title === "string" ? snippet.title : playlist.title,
    description: typeof snippet.description === "string" ? snippet.description : playlist.description,
    privacy_status: typeof status.privacyStatus === "string" ? status.privacyStatus : playlist.privacy_status,
  });
  return c.json(selectResource(serializePlaylist(updated!, channelTitle(ctx, playlist.channel_id)), parts(c)));
}

async function playlistsDelete(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const ys = getYouTubeStore(ctx.store);
  const playlist = ys.playlists.findOneBy("playlist_id", c.req.query("id") ?? "");
  if (!playlist || playlist.deleted)
    return googleError(c, 404, "The playlist specified by the request cannot be found.", "playlistNotFound", {
      domain: "youtube.playlist",
    });
  if (playlist.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to delete this playlist.", "forbidden", {
      domain: "youtube.playlist",
    });
  ys.playlists.update(playlist.id, { deleted: true });
  return c.body(null, 204);
}

async function playlistItemsList(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const access = readAccess(c, ctx);
  if (access instanceof Response) return access;
  const badPart = invalidPart(c, "playlistItems", ["snippet", "contentDetails", "status", "id"]);
  if (badPart) return badPart;
  const badSelector = invalidSelector(c, ["playlistId", "id"]);
  if (badSelector) return badSelector;
  const ys = getYouTubeStore(ctx.store);
  let items = ys.playlistItems.all().filter((item) => !item.deleted);
  if (c.req.query("playlistId") !== undefined)
    items = items.filter((item) => item.playlist_id === c.req.query("playlistId"));
  if (c.req.query("id") !== undefined) {
    const ids = idList(c);
    items = items.filter((item) => ids.includes(item.playlist_item_id));
  }
  if (c.req.query("videoId")) items = items.filter((item) => item.video_id === c.req.query("videoId"));
  items = items
    .filter((item) => {
      const playlist = ys.playlists.findOneBy("playlist_id", item.playlist_id);
      if (!playlist || (playlist.privacy_status !== "public" && playlist.channel_id !== access?.channelId))
        return false;
      const video = ys.videos.findOneBy("video_id", item.video_id);
      return !video || canSeeVideo(video, access);
    })
    .sort((a, b) => a.position - b.position);
  const selected = selectList(items, c);
  const resources = selected.page.map((item) => {
    const video = ys.videos.findOneBy("video_id", item.video_id);
    return selectResource(serializePlaylistItem(item, video, channelTitle(ctx, item.channel_id)), parts(c));
  });
  return c.json(listResponse("playlistItem", resources, items.length, selected.next, selected.prev));
}

async function playlistItemsInsert(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "playlistItems", ["snippet", "contentDetails", "status"]);
  if (badPart) return badPart;
  const body = await readJson(c);
  const mismatch = checkWriteParts(c, body);
  if (mismatch) return mismatch;
  const snippet =
    typeof body.snippet === "object" && body.snippet && !Array.isArray(body.snippet)
      ? (body.snippet as Record<string, unknown>)
      : {};
  const resource =
    typeof snippet.resourceId === "object" && snippet.resourceId && !Array.isArray(snippet.resourceId)
      ? (snippet.resourceId as Record<string, unknown>)
      : {};
  const playlistId = typeof snippet.playlistId === "string" ? snippet.playlistId : "";
  const videoId = typeof resource.videoId === "string" ? resource.videoId : "";
  if (!playlistId || !videoId)
    return googleError(
      c,
      400,
      "snippet.playlistId and snippet.resourceId.videoId are required.",
      "missingRequiredParameter",
    );
  const ys = getYouTubeStore(ctx.store);
  const playlist = ys.playlists.findOneBy("playlist_id", playlistId);
  const video = ys.videos.findOneBy("video_id", videoId);
  if (!playlist || playlist.deleted)
    return googleError(c, 404, "The playlist specified by the request cannot be found.", "playlistNotFound", {
      domain: "youtube.playlist",
    });
  if (!video || video.deleted)
    return googleError(c, 404, "The video specified by the request cannot be found.", "videoNotFound", {
      domain: "youtube.video",
    });
  if (playlist.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to modify this playlist.", "forbidden", {
      domain: "youtube.playlist",
    });
  if (ys.playlistItems.findBy("playlist_id", playlistId).some((item) => !item.deleted && item.video_id === videoId)) {
    return googleError(c, 409, "The video is already in the playlist.", "videoDuplicationError", {
      domain: "youtube.playlistItem",
    });
  }
  const position = integerParam(snippet.position) ?? playlist.item_count;
  const item = ys.playlistItems.insert({
    playlist_item_id: nextYouTubeId(ctx.store, "playlistItem"),
    playlist_id: playlist.playlist_id,
    video_id: video.video_id,
    channel_id: playlist.channel_id,
    position,
    published_at: now(),
    deleted: false,
  });
  ys.playlists.update(playlist.id, { item_count: playlist.item_count + 1 });
  return c.json(
    selectResource(serializePlaylistItem(item, video, channelTitle(ctx, playlist.channel_id)), parts(c)),
    200,
  );
}

async function playlistItemsUpdate(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "playlistItems", ["snippet", "contentDetails", "status"]);
  if (badPart) return badPart;
  const body = await readJson(c);
  const ys = getYouTubeStore(ctx.store);
  const item = ys.playlistItems.findOneBy("playlist_item_id", typeof body.id === "string" ? body.id : "");
  if (!item || item.deleted)
    return googleError(c, 404, "The playlist item specified by the request cannot be found.", "playlistItemNotFound", {
      domain: "youtube.playlistItem",
    });
  const playlist = ys.playlists.findOneBy("playlist_id", item.playlist_id)!;
  if (playlist.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to update this playlist item.", "forbidden", {
      domain: "youtube.playlistItem",
    });
  const snippet =
    typeof body.snippet === "object" && body.snippet && !Array.isArray(body.snippet)
      ? (body.snippet as Record<string, unknown>)
      : {};
  const updated = ys.playlistItems.update(item.id, { position: integerParam(snippet.position) ?? item.position });
  const video = ys.videos.findOneBy("video_id", item.video_id);
  return c.json(selectResource(serializePlaylistItem(updated!, video, channelTitle(ctx, item.channel_id)), parts(c)));
}

async function playlistItemsDelete(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const ys = getYouTubeStore(ctx.store);
  const item = ys.playlistItems.findOneBy("playlist_item_id", c.req.query("id") ?? "");
  if (!item || item.deleted)
    return googleError(c, 404, "The playlist item specified by the request cannot be found.", "playlistItemNotFound", {
      domain: "youtube.playlistItem",
    });
  const playlist = ys.playlists.findOneBy("playlist_id", item.playlist_id)!;
  if (playlist.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to delete this playlist item.", "forbidden", {
      domain: "youtube.playlistItem",
    });
  ys.playlistItems.update(item.id, { deleted: true });
  ys.playlists.update(playlist.id, { item_count: Math.max(0, playlist.item_count - 1) });
  return c.body(null, 204);
}

async function searchList(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const access = readAccess(c, ctx);
  if (access instanceof Response) return access;
  const badPart = invalidPart(c, "search", ["snippet"]);
  if (badPart) return badPart;
  const ys = getYouTubeStore(ctx.store);
  const q = (c.req.query("q") ?? "").toLowerCase();
  const types = splitCommaList(c.req.query("type") ?? "video,channel,playlist");
  const resources: Array<Record<string, unknown>> = [];
  if (types.includes("video")) {
    for (const video of ys.videos.all().filter((item) => !item.deleted && item.privacy_status === "public")) {
      if (c.req.query("channelId") && video.channel_id !== c.req.query("channelId")) continue;
      if (q && !`${video.title} ${video.description}`.toLowerCase().includes(q)) continue;
      resources.push({
        kind: "youtube#searchResult",
        etag: `search-video-${video.video_id}`,
        id: { kind: "youtube#video", videoId: video.video_id },
        snippet: {
          publishedAt: video.published_at,
          channelId: video.channel_id,
          title: video.title,
          description: video.description,
          thumbnails:
            serializeVideo(video, channelTitle(ctx, video.channel_id)).snippet &&
            (serializeVideo(video, channelTitle(ctx, video.channel_id)).snippet as any).thumbnails,
          channelTitle: channelTitle(ctx, video.channel_id),
          liveBroadcastContent: "none",
        },
      });
    }
  }
  if (types.includes("channel")) {
    for (const channel of ys.channels.all()) {
      if (q && !`${channel.title} ${channel.description}`.toLowerCase().includes(q)) continue;
      resources.push({
        kind: "youtube#searchResult",
        etag: `search-channel-${channel.channel_id}`,
        id: { kind: "youtube#channel", channelId: channel.channel_id },
        snippet: {
          publishedAt: channel.published_at,
          channelId: channel.channel_id,
          title: channel.title,
          description: channel.description,
          thumbnails: (serializeChannel(channel).snippet as any).thumbnails,
          channelTitle: channel.title,
          liveBroadcastContent: "none",
        },
      });
    }
  }
  if (types.includes("playlist")) {
    for (const playlist of ys.playlists.all().filter((item) => !item.deleted && item.privacy_status === "public")) {
      if (q && !`${playlist.title} ${playlist.description}`.toLowerCase().includes(q)) continue;
      resources.push({
        kind: "youtube#searchResult",
        etag: `search-playlist-${playlist.playlist_id}`,
        id: { kind: "youtube#playlist", playlistId: playlist.playlist_id },
        snippet: {
          publishedAt: playlist.published_at,
          channelId: playlist.channel_id,
          title: playlist.title,
          description: playlist.description,
          thumbnails: (serializePlaylist(playlist, channelTitle(ctx, playlist.channel_id)).snippet as any).thumbnails,
          channelTitle: channelTitle(ctx, playlist.channel_id),
          liveBroadcastContent: "none",
        },
      });
    }
  }
  const order = c.req.query("order") ?? "relevance";
  if (!["date", "rating", "relevance", "title", "viewCount"].includes(order))
    return googleError(c, 400, "The order parameter is invalid.", "invalidOrder", {
      location: "order",
      locationType: "parameter",
    });
  if (order === "title")
    resources.sort((a, b) => String((a.snippet as any).title).localeCompare(String((b.snippet as any).title)));
  if (order === "date")
    resources.sort((a, b) =>
      String((b.snippet as any).publishedAt).localeCompare(String((a.snippet as any).publishedAt)),
    );
  const selected = selectList(resources, c);
  return c.json(listResponse("search", selected.page, resources.length, selected.next, selected.prev));
}

async function commentsList(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const access = readAccess(c, ctx);
  if (access instanceof Response) return access;
  const badPart = invalidPart(c, "comments", ["snippet", "id"]);
  if (badPart) return badPart;
  const badSelector = invalidSelector(c, ["id", "parentId"]);
  if (badSelector) return badSelector;
  const ys = getYouTubeStore(ctx.store);
  let items = ys.comments.all().filter((comment) => !comment.deleted && canSeeComment(ctx, comment, access));
  if (c.req.query("id") !== undefined) {
    const ids = idList(c);
    items = items.filter((comment) => ids.includes(comment.comment_id));
  } else {
    items = items.filter((comment) => comment.parent_id === c.req.query("parentId"));
  }
  const selected = selectList(items, c);
  return c.json(
    listResponse(
      "comment",
      selected.page.map((comment) => selectResource(serializeComment(comment), parts(c))),
      items.length,
      selected.next,
      selected.prev,
    ),
  );
}

function videoForComment(ctx: YouTubeRouteContext, snippet: Record<string, unknown>): YouTubeVideo | undefined {
  const ys = getYouTubeStore(ctx.store);
  const videoId = typeof snippet.videoId === "string" ? snippet.videoId : "";
  return ys.videos.findOneBy("video_id", videoId);
}

function insertCommentRecord(
  ctx: YouTubeRouteContext,
  auth: YouTubeAuthContext,
  video: YouTubeVideo,
  text: string,
  parentId: string | null,
): YouTubeComment {
  const ys = getYouTubeStore(ctx.store);
  const comment = ys.comments.insert({
    comment_id: nextYouTubeId(ctx.store, "comment"),
    video_id: video.video_id,
    channel_id: video.channel_id,
    author_channel_id: auth.channelId!,
    author_name: channelTitle(ctx, auth.channelId!),
    text,
    parent_id: parentId,
    like_count: 0,
    moderation_status: "published",
    published_at: now(),
    updated_at_google: now(),
    deleted: false,
  });
  if (!parentId) ys.videos.update(video.id, { comment_count: video.comment_count + 1 });
  void ctx.webhooks.dispatch(
    "comment.create",
    undefined,
    { videoId: video.video_id, commentId: comment.comment_id },
    "youtube",
  );
  return comment;
}

async function commentsInsert(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "comments", ["snippet"]);
  if (badPart) return badPart;
  const body = await readJson(c);
  const snippet =
    typeof body.snippet === "object" && body.snippet && !Array.isArray(body.snippet)
      ? (body.snippet as Record<string, unknown>)
      : {};
  const parentId = typeof snippet.parentId === "string" ? snippet.parentId : null;
  const text = typeof snippet.textOriginal === "string" ? snippet.textOriginal.trim() : "";
  if (!text)
    return googleError(c, 400, "snippet.textOriginal is required.", "commentTextRequired", {
      domain: "youtube.comment",
    });
  const ys = getYouTubeStore(ctx.store);
  const parent = parentId ? ys.comments.findOneBy("comment_id", parentId) : undefined;
  const video = parent ? ys.videos.findOneBy("video_id", parent.video_id) : videoForComment(ctx, snippet);
  if (!video || video.deleted)
    return googleError(c, 404, "The video specified by the request cannot be found.", "videoNotFound", {
      domain: "youtube.video",
    });
  if (parentId && !parent)
    return googleError(
      c,
      404,
      "The parent comment specified by the request cannot be found.",
      "parentCommentNotFound",
      { domain: "youtube.comment" },
    );
  const comment = insertCommentRecord(ctx, auth, video, text, parentId);
  return c.json(selectResource(serializeComment(comment), parts(c)), 200);
}

async function commentThreadsList(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const access = readAccess(c, ctx);
  if (access instanceof Response) return access;
  const badPart = invalidPart(c, "commentThreads", ["snippet", "replies", "id"]);
  if (badPart) return badPart;
  const badSelector = invalidSelector(c, ["id", "videoId", "channelId", "allThreadsRelatedToChannelId"]);
  if (badSelector) return badSelector;
  const ys = getYouTubeStore(ctx.store);
  let threads = ys.comments
    .all()
    .filter((comment) => !comment.deleted && !comment.parent_id && canSeeComment(ctx, comment, access));
  if (c.req.query("id") !== undefined) {
    const ids = idList(c);
    threads = threads.filter((comment) => ids.includes(comment.comment_id));
  } else if (c.req.query("videoId") !== undefined) {
    threads = threads.filter((comment) => comment.video_id === c.req.query("videoId"));
  } else {
    const channelId = c.req.query("channelId") ?? c.req.query("allThreadsRelatedToChannelId");
    threads = threads.filter((comment) => comment.channel_id === channelId);
  }
  const selected = selectList(threads, c);
  const resources = selected.page.map((thread) => {
    const replies = ys.comments
      .findBy("parent_id", thread.comment_id)
      .filter((comment) => !comment.deleted && canSeeComment(ctx, comment, access));
    return selectResource(serializeCommentThread(thread, replies), parts(c));
  });
  return c.json(listResponse("commentThread", resources, threads.length, selected.next, selected.prev));
}

async function commentThreadsInsert(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "commentThreads", ["snippet", "replies"]);
  if (badPart) return badPart;
  const body = await readJson(c);
  const snippet =
    typeof body.snippet === "object" && body.snippet && !Array.isArray(body.snippet)
      ? (body.snippet as Record<string, unknown>)
      : {};
  const topLevel =
    typeof snippet.topLevelComment === "object" && snippet.topLevelComment && !Array.isArray(snippet.topLevelComment)
      ? (snippet.topLevelComment as Record<string, unknown>)
      : {};
  const topSnippet =
    typeof topLevel.snippet === "object" && topLevel.snippet && !Array.isArray(topLevel.snippet)
      ? (topLevel.snippet as Record<string, unknown>)
      : {};
  const video = videoForComment(ctx, snippet);
  const text = typeof topSnippet.textOriginal === "string" ? topSnippet.textOriginal.trim() : "";
  if (!video || video.deleted)
    return googleError(c, 404, "The video specified by the request cannot be found.", "videoNotFound", {
      domain: "youtube.video",
    });
  if (!text)
    return googleError(c, 400, "snippet.topLevelComment.snippet.textOriginal is required.", "commentTextRequired", {
      domain: "youtube.comment",
    });
  const comment = insertCommentRecord(ctx, auth, video, text, null);
  return c.json(selectResource(serializeCommentThread(comment, []), parts(c)), 200);
}

async function commentsUpdate(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "comments", ["snippet"]);
  if (badPart) return badPart;
  const body = await readJson(c);
  const ys = getYouTubeStore(ctx.store);
  const comment = ys.comments.findOneBy("comment_id", typeof body.id === "string" ? body.id : "");
  if (!comment || comment.deleted)
    return googleError(c, 404, "The comment specified by the request cannot be found.", "commentNotFound", {
      domain: "youtube.comment",
    });
  if (comment.author_channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to update this comment.", "forbidden", {
      domain: "youtube.comment",
    });
  const snippet =
    typeof body.snippet === "object" && body.snippet && !Array.isArray(body.snippet)
      ? (body.snippet as Record<string, unknown>)
      : {};
  const text = typeof snippet.textOriginal === "string" ? snippet.textOriginal.trim() : "";
  if (!text)
    return googleError(c, 400, "snippet.textOriginal is required.", "commentTextRequired", {
      domain: "youtube.comment",
    });
  const updated = ys.comments.update(comment.id, { text, updated_at_google: now() });
  return c.json(selectResource(serializeComment(updated!), parts(c)));
}

async function commentsDelete(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const ys = getYouTubeStore(ctx.store);
  const comment = ys.comments.findOneBy("comment_id", c.req.query("id") ?? "");
  if (!comment || comment.deleted)
    return googleError(c, 404, "The comment specified by the request cannot be found.", "commentNotFound", {
      domain: "youtube.comment",
    });
  const video = ys.videos.findOneBy("video_id", comment.video_id);
  if (comment.author_channel_id !== auth.channelId && video?.channel_id !== auth.channelId) {
    return googleError(c, 403, "The request does not have permission to delete this comment.", "forbidden", {
      domain: "youtube.comment",
    });
  }
  ys.comments.update(comment.id, { deleted: true });
  if (video && !comment.parent_id) ys.videos.update(video.id, { comment_count: Math.max(0, video.comment_count - 1) });
  return c.body(null, 204);
}

async function commentsModeration(c: Context, ctx: YouTubeRouteContext, markAsSpam: boolean): Promise<Response> {
  const auth = oauth(c, ctx, YOUTUBE_SCOPES.forceSsl);
  if (auth instanceof Response) return auth;
  const ids = idList(c);
  if (!ids.length)
    return googleError(c, 400, "The id parameter is required.", "missingRequiredParameter", {
      location: "id",
      locationType: "parameter",
    });
  const ys = getYouTubeStore(ctx.store);
  for (const id of ids) {
    const comment = ys.comments.findOneBy("comment_id", id);
    const video = comment ? ys.videos.findOneBy("video_id", comment.video_id) : undefined;
    if (!comment || video?.channel_id !== auth.channelId)
      return googleError(c, 403, "The request does not have permission to moderate this comment.", "forbidden", {
        domain: "youtube.comment",
      });
    const moderationStatus = markAsSpam ? "likelySpam" : (c.req.query("moderationStatus") ?? "published");
    if (!["heldForReview", "published", "rejected", "likelySpam"].includes(moderationStatus)) {
      return googleError(c, 400, "The moderationStatus parameter is invalid.", "invalidModerationStatus", {
        domain: "youtube.comment",
        location: "moderationStatus",
        locationType: "parameter",
      });
    }
    ys.comments.update(comment.id, { moderation_status: moderationStatus });
  }
  return c.body(null, 204);
}

async function subscriptionsList(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const access = readAccess(c, ctx);
  if (access instanceof Response) return access;
  const badPart = invalidPart(c, "subscriptions", ["snippet", "contentDetails", "subscriberSnippet", "id"]);
  if (badPart) return badPart;
  const badSelector = invalidSelector(c, ["channelId", "id", "mine"]);
  if (badSelector) return badSelector;
  const ys = getYouTubeStore(ctx.store);
  let items = ys.subscriptions.all().filter((subscription) => !subscription.deleted);
  if (c.req.query("id") !== undefined) {
    const ids = idList(c);
    items = items.filter((subscription) => ids.includes(subscription.subscription_id));
  } else if (c.req.query("channelId") !== undefined) {
    items = items.filter((subscription) => subscription.subscriber_channel_id === c.req.query("channelId"));
  } else {
    if (!access) return googleError(c, 401, "The mine filter requires OAuth authentication.", "authorizationRequired");
    if (c.req.query("mine") !== "true")
      return googleError(c, 400, "The mine parameter must be true.", "invalidBooleanValue");
    items = items.filter((subscription) => subscription.subscriber_channel_id === access.channelId);
  }
  if (c.req.query("forChannelId")) {
    const ids = idList(c, "forChannelId");
    items = items.filter((subscription) => ids.includes(subscription.channel_id));
  }
  const selected = selectList(items, c);
  return c.json(
    listResponse(
      "subscription",
      selected.page.map((subscription) => selectResource(serializeSubscription(subscription), parts(c))),
      items.length,
      selected.next,
      selected.prev,
    ),
  );
}

async function subscriptionsInsert(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "subscriptions", ["snippet"]);
  if (badPart) return badPart;
  const body = await readJson(c);
  const snippet =
    typeof body.snippet === "object" && body.snippet && !Array.isArray(body.snippet)
      ? (body.snippet as Record<string, unknown>)
      : {};
  const resource =
    typeof snippet.resourceId === "object" && snippet.resourceId && !Array.isArray(snippet.resourceId)
      ? (snippet.resourceId as Record<string, unknown>)
      : {};
  const channelId = typeof resource.channelId === "string" ? resource.channelId : "";
  const ys = getYouTubeStore(ctx.store);
  const channel = ys.channels.findOneBy("channel_id", channelId);
  if (!channel)
    return googleError(c, 404, "The channel specified by the request cannot be found.", "subscriptionChannelNotFound", {
      domain: "youtube.subscription",
    });
  if (channel.channel_id === auth.channelId)
    return googleError(c, 400, "A channel cannot subscribe to itself.", "subscriptionForbidden", {
      domain: "youtube.subscription",
    });
  const existing = ys.subscriptions
    .findBy("subscriber_channel_id", auth.channelId!)
    .find((subscription) => !subscription.deleted && subscription.channel_id === channel.channel_id);
  if (existing)
    return googleError(c, 400, "The subscription already exists.", "subscriptionDuplicate", {
      domain: "youtube.subscription",
    });
  const subscription = ys.subscriptions.insert({
    subscription_id: nextYouTubeId(ctx.store, "subscription"),
    subscriber_channel_id: auth.channelId!,
    channel_id: channel.channel_id,
    title: channel.title,
    description: channel.description,
    published_at: now(),
    deleted: false,
  });
  ys.channels.update(channel.id, { subscriber_count: channel.subscriber_count + 1 });
  return c.json(selectResource(serializeSubscription(subscription), parts(c)), 200);
}

async function subscriptionsDelete(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const ys = getYouTubeStore(ctx.store);
  const subscription = ys.subscriptions.findOneBy("subscription_id", c.req.query("id") ?? "");
  if (!subscription || subscription.deleted)
    return googleError(c, 404, "The subscription specified by the request cannot be found.", "subscriptionNotFound", {
      domain: "youtube.subscription",
    });
  if (subscription.subscriber_channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to delete this subscription.", "forbidden", {
      domain: "youtube.subscription",
    });
  ys.subscriptions.update(subscription.id, { deleted: true });
  const channel = ys.channels.findOneBy("channel_id", subscription.channel_id);
  if (channel) ys.channels.update(channel.id, { subscriber_count: Math.max(0, channel.subscriber_count - 1) });
  return c.body(null, 204);
}

const VIDEO_CATEGORIES = [
  { id: "1", title: "Film & Animation" },
  { id: "2", title: "Autos & Vehicles" },
  { id: "10", title: "Music" },
  { id: "15", title: "Pets & Animals" },
  { id: "17", title: "Sports" },
  { id: "20", title: "Gaming" },
  { id: "22", title: "People & Blogs" },
  { id: "23", title: "Comedy" },
  { id: "24", title: "Entertainment" },
  { id: "25", title: "News & Politics" },
  { id: "26", title: "Howto & Style" },
  { id: "27", title: "Education" },
  { id: "28", title: "Science & Technology" },
];

async function videoCategories(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const access = readAccess(c, ctx);
  if (access instanceof Response) return access;
  const badPart = invalidPart(c, "videoCategories", ["snippet"]);
  if (badPart) return badPart;
  const ids = idList(c);
  const region = c.req.query("regionCode");
  const items = VIDEO_CATEGORIES.filter(
    (category) => (!ids.length || ids.includes(category.id)) && (!region || ["US", "GB", "CA"].includes(region)),
  ).map((category) => ({
    kind: "youtube#videoCategory",
    etag: `category-${category.id}`,
    id: category.id,
    snippet: { channelId: "UCBR8-60-B28hp2BmDPdntcQ", title: category.title, assignable: true },
  }));
  return c.json(listResponse("videoCategory", items, items.length));
}

const LANGUAGES = [
  { hl: "en", name: "English" },
  { hl: "es", name: "Spanish" },
  { hl: "fr", name: "French" },
  { hl: "de", name: "German" },
  { hl: "ja", name: "Japanese" },
];
const REGIONS = [
  { gl: "US", name: "United States" },
  { gl: "GB", name: "United Kingdom" },
  { gl: "CA", name: "Canada" },
  { gl: "AU", name: "Australia" },
  { gl: "JP", name: "Japan" },
];

async function i18nList(c: Context, ctx: YouTubeRouteContext, kind: "language" | "region"): Promise<Response> {
  const access = readAccess(c, ctx);
  if (access instanceof Response) return access;
  const badPart = invalidPart(c, kind === "language" ? "i18nLanguages" : "i18nRegions", ["snippet"]);
  if (badPart) return badPart;
  const source = kind === "language" ? LANGUAGES : REGIONS;
  const items = source.map((item) => ({
    kind: kind === "language" ? "youtube#i18nLanguage" : "youtube#i18nRegion",
    etag: `${kind}-${"hl" in item ? item.hl : item.gl}`,
    id: "hl" in item ? item.hl : item.gl,
    snippet: "hl" in item ? { hl: item.hl, name: item.name } : { gl: item.gl, name: item.name },
  }));
  return c.json(listResponse(kind === "language" ? "i18nLanguage" : "i18nRegion", items, items.length));
}

async function abuseReasons(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const access = readAccess(c, ctx);
  if (access instanceof Response) return access;
  const badPart = invalidPart(c, "videoAbuseReportReasons", ["snippet"]);
  if (badPart) return badPart;
  const reasons = [
    ["a", "Sexual content"],
    ["b", "Violent or repulsive content"],
    ["c", "Hateful or abusive content"],
    ["d", "Harassment or bullying"],
    ["e", "Harmful or dangerous acts"],
    ["f", "Child abuse"],
    ["g", "Spam or misleading"],
  ];
  return c.json(
    listResponse(
      "videoAbuseReportReason",
      reasons.map(([id, label]) => ({
        kind: "youtube#videoAbuseReportReason",
        etag: `abuse-${id}`,
        id,
        snippet: { label, secondaryReasons: [] },
      })),
      reasons.length,
    ),
  );
}

async function captionsList(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const access = readAccess(c, ctx);
  if (access instanceof Response) return access;
  const badPart = invalidPart(c, "captions", ["snippet", "id"]);
  if (badPart) return badPart;
  const videoId = c.req.query("videoId");
  if (!videoId)
    return googleError(c, 400, "The videoId parameter is required.", "missingRequiredParameter", {
      location: "videoId",
      locationType: "parameter",
    });
  const ys = getYouTubeStore(ctx.store);
  const ids = idList(c);
  const items = ys.captions
    .all()
    .filter(
      (caption) =>
        !caption.deleted && caption.video_id === videoId && (!ids.length || ids.includes(caption.caption_id)),
    );
  return c.json(
    listResponse(
      "caption",
      items.map((caption) => selectResource(serializeCaption(caption), parts(c))),
      items.length,
    ),
  );
}

async function captionsInsert(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "captions", ["snippet"]);
  if (badPart) return badPart;
  const body = await readJson(c);
  const snippet =
    typeof body.snippet === "object" && body.snippet && !Array.isArray(body.snippet)
      ? (body.snippet as Record<string, unknown>)
      : {};
  const videoId = typeof snippet.videoId === "string" ? snippet.videoId : "";
  const language = typeof snippet.language === "string" ? snippet.language : "";
  if (!videoId || !language)
    return googleError(c, 400, "snippet.videoId and snippet.language are required.", "missingRequiredParameter");
  const ys = getYouTubeStore(ctx.store);
  const video = ys.videos.findOneBy("video_id", videoId);
  if (!video || video.deleted)
    return googleError(c, 404, "The video specified by the request cannot be found.", "videoNotFound", {
      domain: "youtube.caption",
    });
  if (video.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to add captions to this video.", "forbidden", {
      domain: "youtube.caption",
    });
  const caption = ys.captions.insert({
    caption_id: nextYouTubeId(ctx.store, "caption"),
    video_id: video.video_id,
    channel_id: video.channel_id,
    language,
    name: typeof snippet.name === "string" ? snippet.name : language,
    track_kind: "standard",
    status: "serving",
    is_auto_synced: false,
    is_cc: snippet.isCC === true,
    is_draft: snippet.isDraft === true,
    is_easy_reader: false,
    audio_track_type: "unknown",
    last_updated: now(),
    content: typeof body.content === "string" ? body.content : "WEBVTT\n",
    deleted: false,
  });
  return c.json(selectResource(serializeCaption(caption), parts(c)), 200);
}

async function captionsUpdate(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "captions", ["snippet"]);
  if (badPart) return badPart;
  const body = await readJson(c);
  const ys = getYouTubeStore(ctx.store);
  const caption = ys.captions.findOneBy("caption_id", typeof body.id === "string" ? body.id : "");
  if (!caption || caption.deleted)
    return googleError(c, 404, "The caption track specified by the request cannot be found.", "captionNotFound", {
      domain: "youtube.caption",
    });
  if (caption.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to update this caption track.", "forbidden", {
      domain: "youtube.caption",
    });
  const snippet =
    typeof body.snippet === "object" && body.snippet && !Array.isArray(body.snippet)
      ? (body.snippet as Record<string, unknown>)
      : {};
  const updated = ys.captions.update(caption.id, {
    name: typeof snippet.name === "string" ? snippet.name : caption.name,
    is_draft: typeof snippet.isDraft === "boolean" ? snippet.isDraft : caption.is_draft,
    content: typeof body.content === "string" ? body.content : caption.content,
    last_updated: now(),
  });
  return c.json(selectResource(serializeCaption(updated!), parts(c)));
}

async function captionsDelete(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const ys = getYouTubeStore(ctx.store);
  const caption = ys.captions.findOneBy("caption_id", c.req.query("id") ?? "");
  if (!caption || caption.deleted)
    return googleError(c, 404, "The caption track specified by the request cannot be found.", "captionNotFound", {
      domain: "youtube.caption",
    });
  if (caption.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to delete this caption track.", "forbidden", {
      domain: "youtube.caption",
    });
  ys.captions.update(caption.id, { deleted: true });
  return c.body(null, 204);
}

async function captionsDownload(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = oauth(c, ctx, YOUTUBE_SCOPES.forceSsl);
  if (auth instanceof Response) return auth;
  const ys = getYouTubeStore(ctx.store);
  const caption = ys.captions.findOneBy("caption_id", c.req.param("id") ?? "");
  if (!caption || caption.deleted)
    return googleError(c, 404, "The caption track specified by the request cannot be found.", "captionNotFound", {
      domain: "youtube.caption",
    });
  if (caption.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to download this caption track.", "forbidden", {
      domain: "youtube.caption",
    });
  return new Response(caption.content, { status: 200, headers: { "Content-Type": "text/vtt; charset=utf-8" } });
}

async function thumbnailsSet(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccessAny(c, ctx, [YOUTUBE_SCOPES.youtube, YOUTUBE_SCOPES.upload, YOUTUBE_SCOPES.forceSsl]);
  if (auth instanceof Response) return auth;
  const videoId = c.req.query("videoId") ?? "";
  const ys = getYouTubeStore(ctx.store);
  const video = ys.videos.findOneBy("video_id", videoId);
  if (!video || video.deleted)
    return googleError(c, 404, "The video specified by the request cannot be found.", "videoNotFound", {
      domain: "youtube.video",
    });
  if (video.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to update this video thumbnail.", "forbidden", {
      domain: "youtube.video",
    });
  const bytes = Buffer.from(await c.req.arrayBuffer());
  const contentType = (c.req.header("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
  if (!["image/jpeg", "image/png"].includes(contentType))
    return googleError(c, 400, "The thumbnail must be a JPEG or PNG image.", "mediaTypeNotSupported", {
      domain: "youtube.thumbnail",
    });
  if (!bytes.length)
    return googleError(c, 400, "A thumbnail image body is required.", "mediaBodyRequired", {
      domain: "youtube.thumbnail",
    });
  if (bytes.length > 2 * 1024 * 1024)
    return googleError(c, 413, "The thumbnail image exceeds the 2 MB size limit.", "uploadSizeLimitExceeded", {
      domain: "youtube.thumbnail",
    });
  const url = `https://example.com/youtube-thumb-${video.video_id}-${bytes.length}.jpg`;
  ys.videos.update(video.id, { thumbnail_default: url, thumbnail_medium: url, thumbnail_high: url });
  return c.json({
    kind: "youtube#thumbnailSetResponse",
    etag: `thumb-${video.video_id}`,
    items: [
      {
        default: { url, width: 120, height: 90 },
        medium: { url, width: 320, height: 180 },
        high: { url, width: 480, height: 360 },
      },
    ],
  });
}

async function activitiesList(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const access = readAccess(c, ctx);
  if (access instanceof Response) return access;
  const badPart = invalidPart(c, "activities", ["snippet", "contentDetails", "id"]);
  if (badPart) return badPart;
  const badSelector = invalidSelector(c, ["channelId", "mine", "home"]);
  if (badSelector) return badSelector;
  const ys = getYouTubeStore(ctx.store);
  let items = ys.activities.all().filter((activity) => {
    if (!activity.video_id) return true;
    const video = ys.videos.findOneBy("video_id", activity.video_id);
    return Boolean(video && canSeeVideo(video, access));
  });
  if (c.req.query("channelId") !== undefined)
    items = items.filter((activity) => activity.channel_id === c.req.query("channelId"));
  if (c.req.query("mine") !== undefined) {
    if (!access) return googleError(c, 401, "The mine filter requires OAuth authentication.", "authorizationRequired");
    items = items.filter((activity) => activity.channel_id === access.channelId);
  }
  if (c.req.query("home") !== undefined) {
    if (!access) return googleError(c, 401, "The home filter requires OAuth authentication.", "authorizationRequired");
    const subscribed = ys.subscriptions
      .findBy("subscriber_channel_id", access.channelId!)
      .map((subscription) => subscription.channel_id);
    items = items.filter((activity) => subscribed.includes(activity.channel_id));
  }
  if (c.req.query("publishedAfter"))
    items = items.filter((activity) => activity.published_at >= c.req.query("publishedAfter")!);
  if (c.req.query("publishedBefore"))
    items = items.filter((activity) => activity.published_at < c.req.query("publishedBefore")!);
  items.sort((a, b) => b.published_at.localeCompare(a.published_at));
  const selected = selectList(items, c);
  return c.json(
    listResponse(
      "activity",
      selected.page.map((activity) => {
        const title = activity.video_id
          ? (ys.videos.findOneBy("video_id", activity.video_id)?.title ?? activity.type)
          : activity.type;
        return selectResource(serializeActivity(activity, title), parts(c));
      }),
      items.length,
      selected.next,
      selected.prev,
    ),
  );
}

async function channelSectionsList(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const access = readAccess(c, ctx);
  if (access instanceof Response) return access;
  const badPart = invalidPart(c, "channelSections", ["snippet", "contentDetails", "id"]);
  if (badPart) return badPart;
  const badSelector = invalidSelector(c, ["channelId", "id", "mine"]);
  if (badSelector) return badSelector;
  const ys = getYouTubeStore(ctx.store);
  let items = ys.channelSections.all().filter((section) => !section.deleted);
  if (c.req.query("id") !== undefined) {
    const ids = idList(c);
    items = items.filter((section) => ids.includes(section.section_id));
  } else if (c.req.query("channelId") !== undefined) {
    items = items.filter((section) => section.channel_id === c.req.query("channelId"));
  } else {
    if (!access) return googleError(c, 401, "The mine filter requires OAuth authentication.", "authorizationRequired");
    items = items.filter((section) => section.channel_id === access.channelId);
  }
  const selected = selectList(
    items.sort((a, b) => a.position - b.position),
    c,
  );
  return c.json(
    listResponse(
      "channelSection",
      selected.page.map((section) => selectResource(serializeChannelSection(section), parts(c))),
      items.length,
      selected.next,
      selected.prev,
    ),
  );
}

function validSectionType(type: unknown): type is string {
  return (
    typeof type === "string" &&
    [
      "allPlaylists",
      "completedEvents",
      "liveEvents",
      "multipleChannels",
      "multiplePlaylists",
      "popularUploads",
      "recentActivity",
      "recentPosts",
      "recentUploads",
      "singlePlaylist",
      "upcomingEvents",
    ].includes(type)
  );
}

async function channelSectionsInsert(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "channelSections", ["snippet", "contentDetails"]);
  if (badPart) return badPart;
  const body = await readJson(c);
  const snippet =
    typeof body.snippet === "object" && body.snippet && !Array.isArray(body.snippet)
      ? (body.snippet as Record<string, unknown>)
      : {};
  const content =
    typeof body.contentDetails === "object" && body.contentDetails && !Array.isArray(body.contentDetails)
      ? (body.contentDetails as Record<string, unknown>)
      : {};
  if (!validSectionType(snippet.type))
    return googleError(c, 400, "snippet.type is missing or invalid.", "invalidChannelSectionType", {
      domain: "youtube.channelSection",
    });
  const ys = getYouTubeStore(ctx.store);
  const playlists = Array.isArray(content.playlists) ? content.playlists.map(String) : [];
  const channels = Array.isArray(content.channels) ? content.channels.map(String) : [];
  for (const playlistRef of playlists)
    if (!ys.playlists.findOneBy("playlist_id", playlistRef))
      return googleError(c, 400, "A referenced playlist does not exist.", "playlistNotFound", {
        domain: "youtube.channelSection",
      });
  for (const channelRef of channels)
    if (!ys.channels.findOneBy("channel_id", channelRef))
      return googleError(c, 400, "A referenced channel does not exist.", "channelNotFound", {
        domain: "youtube.channelSection",
      });
  const position =
    integerParam(snippet.position) ??
    ys.channelSections.findBy("channel_id", auth.channelId!).filter((section) => !section.deleted).length;
  const section = ys.channelSections.insert({
    section_id: nextYouTubeId(ctx.store, "section"),
    channel_id: auth.channelId!,
    type: snippet.type,
    style: typeof snippet.style === "string" ? snippet.style : null,
    title: typeof snippet.title === "string" ? snippet.title : null,
    position,
    playlists,
    channels,
    deleted: false,
  });
  return c.json(selectResource(serializeChannelSection(section), parts(c)), 200);
}

async function channelSectionsUpdate(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "channelSections", ["snippet", "contentDetails"]);
  if (badPart) return badPart;
  const body = await readJson(c);
  const ys = getYouTubeStore(ctx.store);
  const section = ys.channelSections.findOneBy("section_id", typeof body.id === "string" ? body.id : "");
  if (!section || section.deleted)
    return googleError(
      c,
      404,
      "The channel section specified by the request cannot be found.",
      "channelSectionNotFound",
      { domain: "youtube.channelSection" },
    );
  if (section.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to update this channel section.", "forbidden", {
      domain: "youtube.channelSection",
    });
  const snippet =
    typeof body.snippet === "object" && body.snippet && !Array.isArray(body.snippet)
      ? (body.snippet as Record<string, unknown>)
      : {};
  const content =
    typeof body.contentDetails === "object" && body.contentDetails && !Array.isArray(body.contentDetails)
      ? (body.contentDetails as Record<string, unknown>)
      : {};
  const updated = ys.channelSections.update(section.id, {
    title: typeof snippet.title === "string" ? snippet.title : section.title,
    position: integerParam(snippet.position) ?? section.position,
    playlists: Array.isArray(content.playlists) ? content.playlists.map(String) : section.playlists,
    channels: Array.isArray(content.channels) ? content.channels.map(String) : section.channels,
  });
  return c.json(selectResource(serializeChannelSection(updated!), parts(c)));
}

async function channelSectionsDelete(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = writeAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const ys = getYouTubeStore(ctx.store);
  const section = ys.channelSections.findOneBy("section_id", c.req.query("id") ?? "");
  if (!section || section.deleted)
    return googleError(
      c,
      404,
      "The channel section specified by the request cannot be found.",
      "channelSectionNotFound",
      { domain: "youtube.channelSection" },
    );
  if (section.channel_id !== auth.channelId)
    return googleError(c, 403, "The request does not have permission to delete this channel section.", "forbidden", {
      domain: "youtube.channelSection",
    });
  ys.channelSections.update(section.id, { deleted: true });
  return c.body(null, 204);
}

const LIVE_BROADCAST_PARTS = ["id", "snippet", "contentDetails", "status", "statistics", "monetizationDetails"];
const LIVE_STREAM_PARTS = ["id", "snippet", "cdn", "status", "contentDetails"];
const LIVE_WRITE_SCOPES = [YOUTUBE_SCOPES.youtube, YOUTUBE_SCOPES.forceSsl];

function liveObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function liveBoolean(value: unknown, fallback: boolean): boolean | undefined {
  if (value === undefined) return fallback;
  return typeof value === "boolean" ? value : undefined;
}

function liveIsoDate(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const time = Date.parse(value);
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
}

function liveBroadcastError(c: Context, status: number, message: string, reason: string): Response {
  return googleError(c, status, message, reason, { domain: "youtube.liveBroadcast" });
}

function liveStreamError(c: Context, status: number, message: string, reason: string): Response {
  return googleError(c, status, message, reason, { domain: "youtube.liveStream" });
}

function liveBroadcastById(ctx: YouTubeRouteContext, id: string): YouTubeLiveBroadcast | undefined {
  return getYouTubeStore(ctx.store).liveBroadcasts.findOneBy("broadcast_id", id);
}

function liveStreamById(ctx: YouTubeRouteContext, id: string): YouTubeLiveStream | undefined {
  return getYouTubeStore(ctx.store).liveStreams.findOneBy("stream_id", id);
}

function liveBroadcastAccess(c: Context, ctx: YouTubeRouteContext): YouTubeAuthContext | Response {
  return writeAccessAny(c, ctx, LIVE_WRITE_SCOPES);
}

function ownedLiveBroadcast(
  c: Context,
  ctx: YouTubeRouteContext,
  auth: YouTubeAuthContext,
  id: string | undefined,
): YouTubeLiveBroadcast | Response {
  if (!id) return liveBroadcastError(c, 400, "The required id parameter is missing.", "idRequired");
  const broadcast = liveBroadcastById(ctx, id);
  if (!broadcast || broadcast.deleted) {
    return liveBroadcastError(
      c,
      404,
      "The live broadcast specified by the request cannot be found.",
      "liveBroadcastNotFound",
    );
  }
  if (broadcast.channel_id !== auth.channelId) {
    return liveBroadcastError(c, 403, "The request does not have permission for this live broadcast.", "forbidden");
  }
  return broadcast;
}

function ownedLiveStream(
  c: Context,
  ctx: YouTubeRouteContext,
  auth: YouTubeAuthContext,
  id: string | undefined,
): YouTubeLiveStream | Response {
  if (!id) return liveStreamError(c, 400, "The required id parameter is missing.", "idRequired");
  const stream = liveStreamById(ctx, id);
  if (!stream || stream.deleted) {
    return liveStreamError(c, 404, "The live stream specified by the request cannot be found.", "liveStreamNotFound");
  }
  if (stream.channel_id !== auth.channelId) {
    return liveStreamError(c, 403, "The request does not have permission for this live stream.", "forbidden");
  }
  return stream;
}

function syncLiveBroadcastVideo(ctx: YouTubeRouteContext, broadcast: YouTubeLiveBroadcast): void {
  const ys = getYouTubeStore(ctx.store);
  const video = ys.videos.findOneBy("video_id", broadcast.broadcast_id);
  if (!video) return;
  ys.videos.update(video.id, {
    title: broadcast.title,
    description: broadcast.description,
    privacy_status: broadcast.privacy_status,
    made_for_kids: broadcast.self_declared_made_for_kids,
    published_at: broadcast.actual_start_time ?? video.published_at,
    deleted: broadcast.deleted,
  });
}

async function liveBroadcastsInsert(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = liveBroadcastAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "liveBroadcasts", LIVE_BROADCAST_PARTS);
  if (badPart) return badPart;
  const body = await readJson(c);
  const mismatch = checkWriteParts(c, body);
  if (mismatch) return mismatch;
  const snippet = liveObject(body.snippet);
  const status = liveObject(body.status);
  const contentDetails = liveObject(body.contentDetails);
  const monitorStream = liveObject(contentDetails.monitorStream);
  const title = typeof snippet.title === "string" ? snippet.title.trim() : "";
  if (!title || title.length > 100) {
    return liveBroadcastError(
      c,
      400,
      "A live broadcast title between 1 and 100 characters is required.",
      "titleRequired",
    );
  }
  const description = typeof snippet.description === "string" ? snippet.description : "";
  if (description.length > 5000) {
    return liveBroadcastError(
      c,
      400,
      "The live broadcast description cannot exceed 5000 characters.",
      "invalidDescription",
    );
  }
  const privacyStatus = typeof status.privacyStatus === "string" ? status.privacyStatus : "private";
  if (!["private", "public", "unlisted"].includes(privacyStatus)) {
    return liveBroadcastError(
      c,
      400,
      "status.privacyStatus must be private, public, or unlisted.",
      "invalidPrivacyStatus",
    );
  }
  const scheduledStart = liveIsoDate(snippet.scheduledStartTime);
  const scheduledEnd = liveIsoDate(snippet.scheduledEndTime);
  if (snippet.scheduledStartTime !== undefined && scheduledStart === undefined) {
    return liveBroadcastError(
      c,
      400,
      "snippet.scheduledStartTime must be a valid ISO 8601 timestamp.",
      "invalidStartTime",
    );
  }
  if (snippet.scheduledEndTime !== undefined && scheduledEnd === undefined) {
    return liveBroadcastError(c, 400, "snippet.scheduledEndTime must be a valid ISO 8601 timestamp.", "invalidEndTime");
  }
  if (scheduledStart && scheduledEnd && scheduledEnd <= scheduledStart) {
    return liveBroadcastError(
      c,
      400,
      "snippet.scheduledEndTime must be after snippet.scheduledStartTime.",
      "invalidEndTime",
    );
  }
  const booleans = {
    embeddable: liveBoolean(status.embeddable, true),
    publicStatsViewable: liveBoolean(status.publicStatsViewable, true),
    selfDeclaredMadeForKids: liveBoolean(status.selfDeclaredMadeForKids, false),
    enableAutoStart: liveBoolean(contentDetails.enableAutoStart, false),
    enableAutoStop: liveBoolean(contentDetails.enableAutoStop, false),
    enableClosedCaptions: liveBoolean(contentDetails.enableClosedCaptions, true),
    enableDvr: liveBoolean(contentDetails.enableDvr, true),
    enableEmbed: liveBoolean(contentDetails.enableEmbed, true),
    recordFromStart: liveBoolean(contentDetails.recordFromStart, true),
    monitorStreamEnabled: liveBoolean(monitorStream.enableMonitorStream, true),
  };
  if (Object.values(booleans).some((value) => value === undefined)) {
    return liveBroadcastError(
      c,
      400,
      "Live broadcast boolean settings must use boolean values.",
      "invalidBooleanValue",
    );
  }
  const ys = getYouTubeStore(ctx.store);
  const broadcastId = nextYouTubeId(ctx.store, "video");
  createVideo(
    ctx,
    auth.channelId!,
    {
      snippet: {
        title,
        description,
        categoryId: typeof snippet.categoryId === "string" ? snippet.categoryId : "20",
      },
      status: {
        privacyStatus,
        selfDeclaredMadeForKids: booleans.selfDeclaredMadeForKids,
        embeddable: booleans.embeddable,
        publicStatsViewable: booleans.publicStatsViewable,
      },
    },
    broadcastId,
  );
  const created = now();
  const broadcast = ys.liveBroadcasts.insert({
    broadcast_id: broadcastId,
    channel_id: auth.channelId!,
    title,
    description,
    category_id: typeof snippet.categoryId === "string" ? snippet.categoryId : "20",
    published_at: created,
    scheduled_start_time: scheduledStart ?? null,
    scheduled_end_time: scheduledEnd ?? null,
    actual_start_time: null,
    actual_end_time: null,
    is_default_broadcast: false,
    live_chat_id: randomYouTubeId(11),
    life_cycle_status: "created",
    privacy_status: privacyStatus,
    self_declared_made_for_kids: booleans.selfDeclaredMadeForKids!,
    embeddable: booleans.embeddable!,
    public_stats_viewable: booleans.publicStatsViewable!,
    bound_stream_id: null,
    enable_auto_start: booleans.enableAutoStart!,
    enable_auto_stop: booleans.enableAutoStop!,
    enable_closed_captions: booleans.enableClosedCaptions!,
    enable_dvr: booleans.enableDvr!,
    enable_embed: booleans.enableEmbed!,
    record_from_start: booleans.recordFromStart!,
    monitor_stream_enabled: booleans.monitorStreamEnabled!,
    concurrent_viewers: 0,
    deleted: false,
  });
  return c.json(selectResource(serializeLiveBroadcast(broadcast), parts(c)));
}

async function liveBroadcastsList(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = oauth(c, ctx, YOUTUBE_SCOPES.readonly);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "liveBroadcasts", LIVE_BROADCAST_PARTS);
  if (badPart) return badPart;
  const badSelector = invalidSelector(c, ["broadcastStatus", "id", "mine"]);
  if (badSelector) return badSelector;
  const ys = getYouTubeStore(ctx.store);
  let items = ys.liveBroadcasts
    .all()
    .filter((broadcast) => !broadcast.deleted && broadcast.channel_id === auth.channelId);
  if (c.req.query("id") !== undefined) {
    const ids = idList(c);
    items = items.filter((broadcast) => ids.includes(broadcast.broadcast_id));
  } else if (c.req.query("mine") !== undefined) {
    if (c.req.query("mine") !== "true")
      return liveBroadcastError(c, 400, "The mine parameter must be true.", "invalidBooleanValue");
  } else {
    const status = c.req.query("broadcastStatus") ?? "all";
    if (!["active", "all", "completed", "upcoming"].includes(status)) {
      return liveBroadcastError(
        c,
        400,
        "broadcastStatus must be active, all, completed, or upcoming.",
        "invalidBroadcastStatus",
      );
    }
    if (status === "active")
      items = items.filter((broadcast) => ["live", "testing"].includes(broadcast.life_cycle_status));
    if (status === "completed") items = items.filter((broadcast) => broadcast.life_cycle_status === "complete");
    if (status === "upcoming")
      items = items.filter((broadcast) => ["created", "ready"].includes(broadcast.life_cycle_status));
  }
  const selected = selectList(items, c);
  const resources = selected.page.map((broadcast) => selectResource(serializeLiveBroadcast(broadcast), parts(c)));
  return c.json(listResponse("liveBroadcast", resources, items.length, selected.next, selected.prev));
}

async function liveBroadcastsUpdate(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = liveBroadcastAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "liveBroadcasts", LIVE_BROADCAST_PARTS);
  if (badPart) return badPart;
  const body = await readJson(c);
  const mismatch = checkWriteParts(c, body);
  if (mismatch) return mismatch;
  const existing = ownedLiveBroadcast(c, ctx, auth, typeof body.id === "string" ? body.id : undefined);
  if (existing instanceof Response) return existing;
  const snippet = liveObject(body.snippet);
  const status = liveObject(body.status);
  const contentDetails = liveObject(body.contentDetails);
  const monitorStream = liveObject(contentDetails.monitorStream);
  const title = typeof snippet.title === "string" ? snippet.title.trim() : existing.title;
  if (!title || title.length > 100)
    return liveBroadcastError(c, 400, "The live broadcast title is invalid.", "invalidTitle");
  const description = typeof snippet.description === "string" ? snippet.description : existing.description;
  if (description.length > 5000)
    return liveBroadcastError(
      c,
      400,
      "The live broadcast description cannot exceed 5000 characters.",
      "invalidDescription",
    );
  const privacyStatus = typeof status.privacyStatus === "string" ? status.privacyStatus : existing.privacy_status;
  if (!["private", "public", "unlisted"].includes(privacyStatus)) {
    return liveBroadcastError(
      c,
      400,
      "status.privacyStatus must be private, public, or unlisted.",
      "invalidPrivacyStatus",
    );
  }
  const scheduledStart =
    snippet.scheduledStartTime === undefined ? existing.scheduled_start_time : liveIsoDate(snippet.scheduledStartTime);
  const scheduledEnd =
    snippet.scheduledEndTime === undefined ? existing.scheduled_end_time : liveIsoDate(snippet.scheduledEndTime);
  if (scheduledStart === undefined || scheduledEnd === undefined) {
    return liveBroadcastError(
      c,
      400,
      "Scheduled broadcast times must be valid ISO 8601 timestamps.",
      "invalidScheduledTime",
    );
  }
  if (scheduledStart && scheduledEnd && scheduledEnd <= scheduledStart) {
    return liveBroadcastError(
      c,
      400,
      "snippet.scheduledEndTime must be after snippet.scheduledStartTime.",
      "invalidEndTime",
    );
  }
  const booleans = {
    selfDeclaredMadeForKids: liveBoolean(status.selfDeclaredMadeForKids, existing.self_declared_made_for_kids),
    embeddable: liveBoolean(status.embeddable, existing.embeddable),
    publicStatsViewable: liveBoolean(status.publicStatsViewable, existing.public_stats_viewable),
    enableAutoStart: liveBoolean(contentDetails.enableAutoStart, existing.enable_auto_start),
    enableAutoStop: liveBoolean(contentDetails.enableAutoStop, existing.enable_auto_stop),
    enableClosedCaptions: liveBoolean(contentDetails.enableClosedCaptions, existing.enable_closed_captions),
    enableDvr: liveBoolean(contentDetails.enableDvr, existing.enable_dvr),
    enableEmbed: liveBoolean(contentDetails.enableEmbed, existing.enable_embed),
    recordFromStart: liveBoolean(contentDetails.recordFromStart, existing.record_from_start),
    monitorStreamEnabled: liveBoolean(monitorStream.enableMonitorStream, existing.monitor_stream_enabled),
  };
  if (Object.values(booleans).some((value) => value === undefined)) {
    return liveBroadcastError(
      c,
      400,
      "Live broadcast boolean settings must use boolean values.",
      "invalidBooleanValue",
    );
  }
  const ys = getYouTubeStore(ctx.store);
  const updated = ys.liveBroadcasts.update(existing.id, {
    title,
    description,
    category_id: typeof snippet.categoryId === "string" ? snippet.categoryId : existing.category_id,
    scheduled_start_time: scheduledStart,
    scheduled_end_time: scheduledEnd,
    privacy_status: privacyStatus,
    self_declared_made_for_kids: booleans.selfDeclaredMadeForKids!,
    embeddable: booleans.embeddable!,
    public_stats_viewable: booleans.publicStatsViewable!,
    enable_auto_start: booleans.enableAutoStart!,
    enable_auto_stop: booleans.enableAutoStop!,
    enable_closed_captions: booleans.enableClosedCaptions!,
    enable_dvr: booleans.enableDvr!,
    enable_embed: booleans.enableEmbed!,
    record_from_start: booleans.recordFromStart!,
    monitor_stream_enabled: booleans.monitorStreamEnabled!,
  })!;
  syncLiveBroadcastVideo(ctx, updated);
  return c.json(selectResource(serializeLiveBroadcast(updated), parts(c)));
}

async function liveBroadcastsDelete(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = liveBroadcastAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const broadcast = ownedLiveBroadcast(c, ctx, auth, c.req.query("id"));
  if (broadcast instanceof Response) return broadcast;
  const ys = getYouTubeStore(ctx.store);
  const updated = ys.liveBroadcasts.update(broadcast.id, { deleted: true })!;
  syncLiveBroadcastVideo(ctx, updated);
  return c.body(null, 204);
}

async function liveStreamsInsert(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = liveBroadcastAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "liveStreams", LIVE_STREAM_PARTS);
  if (badPart) return badPart;
  const body = await readJson(c);
  const mismatch = checkWriteParts(c, body);
  if (mismatch) return mismatch;
  const snippet = liveObject(body.snippet);
  const cdn = liveObject(body.cdn);
  const contentDetails = liveObject(body.contentDetails);
  const title = typeof snippet.title === "string" ? snippet.title.trim() : "";
  if (!title || title.length > 100) return liveStreamError(c, 400, "A live stream title is required.", "titleRequired");
  const ingestionType = typeof cdn.ingestionType === "string" ? cdn.ingestionType : "rtmp";
  const resolution = typeof cdn.resolution === "string" ? cdn.resolution : "variable";
  const frameRate = typeof cdn.frameRate === "string" ? cdn.frameRate : "variable";
  if (!["rtmp", "dash", "hls"].includes(ingestionType)) {
    return liveStreamError(c, 400, "cdn.ingestionType must be rtmp, dash, or hls.", "invalidIngestionType");
  }
  if (!["240p", "360p", "480p", "720p", "1080p", "1440p", "2160p", "variable"].includes(resolution)) {
    return liveStreamError(c, 400, "cdn.resolution is invalid.", "invalidResolution");
  }
  if (!["30fps", "60fps", "variable"].includes(frameRate)) {
    return liveStreamError(c, 400, "cdn.frameRate is invalid.", "invalidFrameRate");
  }
  const isReusable = liveBoolean(contentDetails.isReusable, false);
  if (isReusable === undefined) {
    return liveStreamError(c, 400, "contentDetails.isReusable must be a boolean.", "invalidBooleanValue");
  }
  const ys = getYouTubeStore(ctx.store);
  const stream = ys.liveStreams.insert({
    stream_id: nextYouTubeId(ctx.store, "liveStream"),
    channel_id: auth.channelId!,
    title,
    description: typeof snippet.description === "string" ? snippet.description : "",
    published_at: now(),
    is_default_stream: false,
    ingestion_type: ingestionType,
    resolution,
    frame_rate: frameRate,
    stream_name: `${randomYouTubeId(8)}-${randomYouTubeId(4)}-${randomYouTubeId(4)}`,
    stream_status: "active",
    is_reusable: isReusable,
    deleted: false,
  });
  return c.json(selectResource(serializeLiveStream(stream), parts(c)));
}

async function liveStreamsList(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = oauth(c, ctx, YOUTUBE_SCOPES.readonly);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "liveStreams", LIVE_STREAM_PARTS);
  if (badPart) return badPart;
  const badSelector = invalidSelector(c, ["id", "mine", "streamStatus"]);
  if (badSelector) return badSelector;
  const ys = getYouTubeStore(ctx.store);
  let items = ys.liveStreams.all().filter((stream) => !stream.deleted && stream.channel_id === auth.channelId);
  if (c.req.query("id") !== undefined) {
    const ids = idList(c);
    items = items.filter((stream) => ids.includes(stream.stream_id));
  } else if (c.req.query("mine") !== undefined) {
    if (c.req.query("mine") !== "true")
      return liveStreamError(c, 400, "The mine parameter must be true.", "invalidBooleanValue");
  } else {
    const status = c.req.query("streamStatus") ?? "active";
    if (!["active", "inactive"].includes(status)) {
      return liveStreamError(c, 400, "streamStatus must be active or inactive.", "invalidStreamStatus");
    }
    items = items.filter((stream) => stream.stream_status === status);
  }
  const selected = selectList(items, c);
  const resources = selected.page.map((stream) => selectResource(serializeLiveStream(stream), parts(c)));
  return c.json(listResponse("liveStream", resources, items.length, selected.next, selected.prev));
}

async function liveStreamsUpdate(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = liveBroadcastAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "liveStreams", LIVE_STREAM_PARTS);
  if (badPart) return badPart;
  const body = await readJson(c);
  const mismatch = checkWriteParts(c, body);
  if (mismatch) return mismatch;
  const existing = ownedLiveStream(c, ctx, auth, typeof body.id === "string" ? body.id : undefined);
  if (existing instanceof Response) return existing;
  const snippet = liveObject(body.snippet);
  const cdn = liveObject(body.cdn);
  const contentDetails = liveObject(body.contentDetails);
  const title = typeof snippet.title === "string" ? snippet.title.trim() : existing.title;
  if (!title || title.length > 100) return liveStreamError(c, 400, "The live stream title is invalid.", "invalidTitle");
  const ingestionType = typeof cdn.ingestionType === "string" ? cdn.ingestionType : existing.ingestion_type;
  const resolution = typeof cdn.resolution === "string" ? cdn.resolution : existing.resolution;
  const frameRate = typeof cdn.frameRate === "string" ? cdn.frameRate : existing.frame_rate;
  if (!["rtmp", "dash", "hls"].includes(ingestionType))
    return liveStreamError(c, 400, "cdn.ingestionType must be rtmp, dash, or hls.", "invalidIngestionType");
  if (!["240p", "360p", "480p", "720p", "1080p", "1440p", "2160p", "variable"].includes(resolution))
    return liveStreamError(c, 400, "cdn.resolution is invalid.", "invalidResolution");
  if (!["30fps", "60fps", "variable"].includes(frameRate))
    return liveStreamError(c, 400, "cdn.frameRate is invalid.", "invalidFrameRate");
  const isReusable = liveBoolean(contentDetails.isReusable, existing.is_reusable);
  if (isReusable === undefined)
    return liveStreamError(c, 400, "contentDetails.isReusable must be a boolean.", "invalidBooleanValue");
  const updated = getYouTubeStore(ctx.store).liveStreams.update(existing.id, {
    title,
    description: typeof snippet.description === "string" ? snippet.description : existing.description,
    ingestion_type: ingestionType,
    resolution,
    frame_rate: frameRate,
    is_reusable: isReusable,
  })!;
  return c.json(selectResource(serializeLiveStream(updated), parts(c)));
}

async function liveStreamsDelete(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = liveBroadcastAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const stream = ownedLiveStream(c, ctx, auth, c.req.query("id"));
  if (stream instanceof Response) return stream;
  const ys = getYouTubeStore(ctx.store);
  const activeBinding = ys.liveBroadcasts
    .all()
    .find(
      (broadcast) =>
        !broadcast.deleted &&
        broadcast.bound_stream_id === stream.stream_id &&
        !["complete", "revoked"].includes(broadcast.life_cycle_status),
    );
  if (activeBinding) {
    return liveStreamError(
      c,
      400,
      "A stream bound to an active broadcast cannot be deleted.",
      "liveStreamBindingExists",
    );
  }
  ys.liveStreams.update(stream.id, { deleted: true });
  return c.body(null, 204);
}

async function liveBroadcastsBind(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = liveBroadcastAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "liveBroadcasts", LIVE_BROADCAST_PARTS);
  if (badPart) return badPart;
  const broadcast = ownedLiveBroadcast(c, ctx, auth, c.req.query("id"));
  if (broadcast instanceof Response) return broadcast;
  const streamId = c.req.query("streamId");
  if (!streamId) return liveBroadcastError(c, 400, "The required streamId parameter is missing.", "streamIdRequired");
  const stream = ownedLiveStream(c, ctx, auth, streamId);
  if (stream instanceof Response) return stream;
  if (["complete", "revoked"].includes(broadcast.life_cycle_status)) {
    return liveBroadcastError(
      c,
      400,
      "A completed or revoked broadcast cannot be bound.",
      "liveBroadcastBindingNotAllowed",
    );
  }
  const ys = getYouTubeStore(ctx.store);
  const conflicting = ys.liveBroadcasts
    .all()
    .find(
      (candidate) =>
        !candidate.deleted &&
        candidate.broadcast_id !== broadcast.broadcast_id &&
        candidate.bound_stream_id === stream.stream_id &&
        !["complete", "revoked"].includes(candidate.life_cycle_status),
    );
  if (conflicting && !stream.is_reusable) {
    return liveBroadcastError(
      c,
      400,
      "The stream is already bound to another live broadcast.",
      "liveBroadcastBindingNotAllowed",
    );
  }
  const startsLive = broadcast.enable_auto_start && stream.stream_status === "active";
  const startedAt = startsLive ? now() : null;
  const updated = ys.liveBroadcasts.update(broadcast.id, {
    bound_stream_id: stream.stream_id,
    life_cycle_status: startsLive ? "live" : "ready",
    actual_start_time: startsLive ? startedAt : broadcast.actual_start_time,
  })!;
  syncLiveBroadcastVideo(ctx, updated);
  return c.json(selectResource(serializeLiveBroadcast(updated), parts(c)));
}

async function liveBroadcastsTransition(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = liveBroadcastAccess(c, ctx);
  if (auth instanceof Response) return auth;
  const badPart = invalidPart(c, "liveBroadcasts", LIVE_BROADCAST_PARTS);
  if (badPart) return badPart;
  const broadcast = ownedLiveBroadcast(c, ctx, auth, c.req.query("id"));
  if (broadcast instanceof Response) return broadcast;
  const target = c.req.query("broadcastStatus");
  if (!target || !["testing", "live", "complete"].includes(target)) {
    return liveBroadcastError(c, 400, "broadcastStatus must be testing, live, or complete.", "invalidTransition");
  }
  if (!broadcast.bound_stream_id) {
    return liveBroadcastError(
      c,
      400,
      "The broadcast must be bound to a stream before transition.",
      "invalidTransition",
    );
  }
  const stream = liveStreamById(ctx, broadcast.bound_stream_id);
  if (!stream || stream.deleted) {
    return liveBroadcastError(c, 400, "The bound live stream cannot be found.", "liveStreamNotFound");
  }
  if (target !== "complete" && stream.stream_status !== "active") {
    return liveBroadcastError(c, 400, "The bound stream must be active before transition.", "invalidTransition");
  }
  if (target === "testing" && (!broadcast.monitor_stream_enabled || broadcast.life_cycle_status !== "ready")) {
    return liveBroadcastError(
      c,
      400,
      "The broadcast cannot transition to testing from its current state.",
      "invalidTransition",
    );
  }
  if (target === "live" && !["ready", "testing"].includes(broadcast.life_cycle_status)) {
    return liveBroadcastError(
      c,
      400,
      "The broadcast cannot transition to live from its current state.",
      "invalidTransition",
    );
  }
  if (target === "complete" && !["live", "testing"].includes(broadcast.life_cycle_status)) {
    return liveBroadcastError(
      c,
      400,
      "The broadcast cannot transition to complete from its current state.",
      "invalidTransition",
    );
  }
  const timestamp = now();
  const updated = getYouTubeStore(ctx.store).liveBroadcasts.update(broadcast.id, {
    life_cycle_status: target as YouTubeLiveBroadcast["life_cycle_status"],
    actual_start_time: target === "live" && !broadcast.actual_start_time ? timestamp : broadcast.actual_start_time,
    actual_end_time: target === "complete" ? timestamp : broadcast.actual_end_time,
  })!;
  syncLiveBroadcastVideo(ctx, updated);
  return c.json(selectResource(serializeLiveBroadcast(updated), parts(c)));
}

function analyticsDate(value: string | undefined): string | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? value
    : undefined;
}

function analyticsReport(c: Context, ctx: YouTubeRouteContext): Response {
  const auth = oauth(c, ctx, YOUTUBE_SCOPES.ytAnalyticsReadonly);
  if (auth instanceof Response) return auth;
  if (!hasYouTubeScope(auth, YOUTUBE_SCOPES.readonly)) {
    return googleError(c, 403, "The request does not have permission for the requested operation.", "forbidden", {
      domain: "youtube.common",
    });
  }
  const missing = ["ids", "startDate", "endDate", "metrics"].find((name) => !c.req.query(name));
  if (missing) {
    return googleError(c, 400, `The required parameter ${missing} is missing.`, "missingRequiredParameter", {
      domain: "youtubeAnalytics.parameter",
      location: missing,
      locationType: "parameter",
    });
  }
  const startDate = analyticsDate(c.req.query("startDate"));
  const endDate = analyticsDate(c.req.query("endDate"));
  if (!startDate || !endDate || startDate > endDate) {
    return googleError(
      c,
      400,
      "The startDate and endDate parameters must be valid dates in chronological order.",
      "badRequest",
      {
        domain: "youtubeAnalytics.parameter",
      },
    );
  }

  const ids = c.req.query("ids")!;
  const channelMatch = /^channel==(.+)$/.exec(ids);
  if (!channelMatch) {
    return googleError(
      c,
      400,
      "Only channel ids are supported by the local YouTube Analytics emulator.",
      "invalidIds",
      {
        domain: "youtubeAnalytics.parameter",
        location: "ids",
        locationType: "parameter",
      },
    );
  }
  const requestedChannel = channelMatch[1].toLowerCase() === "mine" ? auth.channelId : channelMatch[1];
  if (!requestedChannel || requestedChannel !== auth.channelId) {
    return googleError(c, 403, "The request cannot read analytics for the requested channel.", "forbidden", {
      domain: "youtubeAnalytics.common",
    });
  }

  const validMetrics = new Set([
    "views",
    "likes",
    "dislikes",
    "comments",
    "shares",
    "estimatedMinutesWatched",
    "averageViewDuration",
    "subscribersGained",
    "subscribersLost",
    "videosAddedToPlaylists",
    "videosRemovedFromPlaylists",
  ]);
  const metricNames = splitCommaList(c.req.query("metrics"));
  const invalidMetric = metricNames.find((metric) => !validMetrics.has(metric));
  if (!metricNames.length || invalidMetric) {
    return googleError(
      c,
      400,
      `The metrics parameter must contain supported metrics. Invalid metric: ${invalidMetric ?? "none"}.`,
      "invalidMetrics",
      { domain: "youtubeAnalytics.parameter", location: "metrics", locationType: "parameter" },
    );
  }

  const ys = getYouTubeStore(ctx.store);
  const videoDay = (video: YouTubeVideo) => video.published_at.slice(0, 10);
  let videos = ys.videos
    .all()
    .filter(
      (video) =>
        !video.deleted &&
        video.channel_id === auth.channelId &&
        videoDay(video) >= startDate &&
        videoDay(video) <= endDate,
    );
  const filters = c.req.query("filters");
  if (filters) {
    for (const clause of filters.split(";").filter(Boolean)) {
      const match = /^([a-zA-Z]+)==(.+)$/.exec(clause);
      if (!match) {
        return googleError(c, 400, "The filters parameter is malformed.", "invalidFilters", {
          domain: "youtubeAnalytics.parameter",
          location: "filters",
          locationType: "parameter",
        });
      }
      const [, dimension, rawValues] = match;
      const values = rawValues.split(",").filter(Boolean);
      if (dimension === "video") videos = videos.filter((video) => values.includes(video.video_id));
      else if (dimension === "channel") videos = videos.filter((video) => values.includes(video.channel_id));
      else {
        return googleError(c, 400, `The filter dimension ${dimension} is not supported.`, "invalidFilters", {
          domain: "youtubeAnalytics.parameter",
          location: "filters",
          locationType: "parameter",
        });
      }
    }
  }

  const metricValue = (metric: string, items: YouTubeVideo[]): number => {
    const views = items.reduce((sum, video) => sum + video.view_count, 0);
    const likes = items.reduce((sum, video) => sum + video.like_count, 0);
    const comments = items.reduce((sum, video) => sum + video.comment_count, 0);
    const shares = items.reduce((sum, video) => sum + video.share_count, 0);
    const values: Record<string, number> = {
      views,
      likes,
      dislikes: 0,
      comments,
      shares,
      estimatedMinutesWatched: views * 2,
      averageViewDuration: views ? 120 : 0,
      subscribersGained: 0,
      subscribersLost: 0,
      videosAddedToPlaylists: 0,
      videosRemovedFromPlaylists: 0,
    };
    return values[metric] ?? 0;
  };
  const metricHeaders = metricNames.map((name) => ({
    name,
    columnType: "METRIC",
    dataType: name === "averageViewDuration" ? "FLOAT" : "INTEGER",
  }));

  const dimensions = splitCommaList(c.req.query("dimensions"));
  if (dimensions.length > 1 || dimensions.some((dimension) => !["video", "day"].includes(dimension))) {
    return googleError(c, 400, "Only one video or day dimension is supported.", "invalidDimensions", {
      domain: "youtubeAnalytics.parameter",
      location: "dimensions",
      locationType: "parameter",
    });
  }

  let rows: unknown[][] = [];
  if (!dimensions.length) {
    rows = videos.length ? [metricNames.map((metric) => metricValue(metric, videos))] : [];
  } else if (dimensions.join(",") === "video") {
    rows = videos.map((video) => [video.video_id, ...metricNames.map((metric) => metricValue(metric, [video]))]);
  } else {
    const start = new Date(`${startDate}T00:00:00.000Z`).getTime();
    const end = new Date(`${endDate}T00:00:00.000Z`).getTime();
    const days = Math.floor((end - start) / 86400000) + 1;
    rows = Array.from({ length: Math.min(days, 366) }, (_, index) => {
      const day = new Date(start + index * 86400000).toISOString().slice(0, 10);
      const items = videos.filter((video) => videoDay(video) === day);
      return [day, ...metricNames.map((metric) => metricValue(metric, items))];
    });
  }

  const dimensionHeaders = dimensions.map((name) => ({
    name,
    columnType: "DIMENSION",
    dataType: "STRING",
  }));
  return c.json({
    kind: "youtubeAnalytics#resultTable",
    columnHeaders: [...dimensionHeaders, ...metricHeaders],
    rows,
  });
}

export function apiRoutes(ctx: YouTubeRouteContext): void {
  const { app } = ctx;
  app.get("/v2/reports", (c) => analyticsReport(c, ctx));
  app.get("/youtube/v3/channels", (c) => channelsList(c, ctx));
  app.put("/youtube/v3/channels", (c) => channelsUpdate(c, ctx));
  app.get("/youtube/v3/liveBroadcasts", (c) => liveBroadcastsList(c, ctx));
  app.post("/youtube/v3/liveBroadcasts", (c) => liveBroadcastsInsert(c, ctx));
  app.put("/youtube/v3/liveBroadcasts", (c) => liveBroadcastsUpdate(c, ctx));
  app.delete("/youtube/v3/liveBroadcasts", (c) => liveBroadcastsDelete(c, ctx));
  app.post("/youtube/v3/liveBroadcasts/bind", (c) => liveBroadcastsBind(c, ctx));
  app.post("/youtube/v3/liveBroadcasts/transition", (c) => liveBroadcastsTransition(c, ctx));
  app.get("/youtube/v3/liveStreams", (c) => liveStreamsList(c, ctx));
  app.post("/youtube/v3/liveStreams", (c) => liveStreamsInsert(c, ctx));
  app.put("/youtube/v3/liveStreams", (c) => liveStreamsUpdate(c, ctx));
  app.delete("/youtube/v3/liveStreams", (c) => liveStreamsDelete(c, ctx));
  app.get("/youtube/v3/videos", (c) => videosList(c, ctx));
  app.post("/youtube/v3/videos", (c) => videosInsert(c, ctx));
  app.put("/youtube/v3/videos", (c) => videosUpdate(c, ctx));
  app.delete("/youtube/v3/videos", (c) => videosDelete(c, ctx));
  app.post("/youtube/v3/videos/rate", (c) => videosRate(c, ctx));
  app.get("/youtube/v3/videos/getRating", (c) => videosGetRating(c, ctx));
  app.post("/youtube/v3/videos/reportAbuse", (c) => videosReportAbuse(c, ctx));
  app.post("/upload/youtube/v3/videos", (c) => videosInsert(c, ctx));
  app.put("/upload/youtube/v3/videos", (c) => uploadSessionPut(c, ctx));
  app.put("/upload/youtube/v3/videos/:session_id", (c) => uploadSessionPut(c, ctx));
  app.get("/youtube/v3/playlists", (c) => playlistsList(c, ctx));
  app.post("/youtube/v3/playlists", (c) => playlistsInsert(c, ctx));
  app.put("/youtube/v3/playlists", (c) => playlistsUpdate(c, ctx));
  app.delete("/youtube/v3/playlists", (c) => playlistsDelete(c, ctx));
  app.get("/youtube/v3/playlistItems", (c) => playlistItemsList(c, ctx));
  app.post("/youtube/v3/playlistItems", (c) => playlistItemsInsert(c, ctx));
  app.put("/youtube/v3/playlistItems", (c) => playlistItemsUpdate(c, ctx));
  app.delete("/youtube/v3/playlistItems", (c) => playlistItemsDelete(c, ctx));
  app.get("/youtube/v3/search", (c) => searchList(c, ctx));
  app.get("/youtube/v3/comments", (c) => commentsList(c, ctx));
  app.post("/youtube/v3/comments", (c) => commentsInsert(c, ctx));
  app.put("/youtube/v3/comments", (c) => commentsUpdate(c, ctx));
  app.delete("/youtube/v3/comments", (c) => commentsDelete(c, ctx));
  app.post("/youtube/v3/comments/markAsSpam", (c) => commentsModeration(c, ctx, true));
  app.post("/youtube/v3/comments/setModerationStatus", (c) => commentsModeration(c, ctx, false));
  app.get("/youtube/v3/commentThreads", (c) => commentThreadsList(c, ctx));
  app.post("/youtube/v3/commentThreads", (c) => commentThreadsInsert(c, ctx));
  app.get("/youtube/v3/subscriptions", (c) => subscriptionsList(c, ctx));
  app.post("/youtube/v3/subscriptions", (c) => subscriptionsInsert(c, ctx));
  app.delete("/youtube/v3/subscriptions", (c) => subscriptionsDelete(c, ctx));
  app.get("/youtube/v3/videoCategories", (c) => videoCategories(c, ctx));
  app.get("/youtube/v3/i18nLanguages", (c) => i18nList(c, ctx, "language"));
  app.get("/youtube/v3/i18nRegions", (c) => i18nList(c, ctx, "region"));
  app.get("/youtube/v3/videoAbuseReportReasons", (c) => abuseReasons(c, ctx));
  app.get("/youtube/v3/captions", (c) => captionsList(c, ctx));
  app.post("/youtube/v3/captions", (c) => captionsInsert(c, ctx));
  app.put("/youtube/v3/captions", (c) => captionsUpdate(c, ctx));
  app.delete("/youtube/v3/captions", (c) => captionsDelete(c, ctx));
  app.get("/youtube/v3/captions/:id", (c) => captionsDownload(c, ctx));
  app.post("/youtube/v3/thumbnails/set", (c) => thumbnailsSet(c, ctx));
  app.get("/youtube/v3/activities", (c) => activitiesList(c, ctx));
  app.get("/youtube/v3/channelSections", (c) => channelSectionsList(c, ctx));
  app.post("/youtube/v3/channelSections", (c) => channelSectionsInsert(c, ctx));
  app.put("/youtube/v3/channelSections", (c) => channelSectionsUpdate(c, ctx));
  app.delete("/youtube/v3/channelSections", (c) => channelSectionsDelete(c, ctx));
}
