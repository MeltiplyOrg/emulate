import { randomBytes } from "node:crypto";
import { constantTimeSecretEqual, forwardedRequestOrigin, type Context } from "@emulators/core";
import { hasTikTokScope, resolveTikTokAuth, type TikTokAuthContext } from "../auth.js";
import type { TikTokPublish, TikTokUser, TikTokVideo } from "../entities.js";
import {
  integerParam,
  invalidUserField,
  isHttpUrl,
  randomPublishId,
  readParams,
  scopeForUserField,
  serializeTikTokComment,
  serializeTikTokUser,
  serializeTikTokVideo,
  splitCommaList,
  tiktokError,
  tiktokOk,
  TIKTOK_COMMENT_FIELDS,
  TIKTOK_VIDEO_FIELDS,
  unixSeconds,
} from "../helpers.js";
import { findTikTokUser, getTikTokSeedConfig } from "../seed.js";
import { getTikTokStore, nextTikTokId } from "../store.js";
import type { TikTokRouteContext } from "./oauth.js";

function authenticate(
  c: Context,
  ctx: TikTokRouteContext,
  scope?: string,
  allowClientToken = false,
): TikTokAuthContext | Response {
  const auth = resolveTikTokAuth(c, ctx.store);
  if (!auth) return tiktokError(c, 401, "access_token_invalid", "Access token is invalid or expired");
  if (auth.isClientToken && !allowClientToken)
    return tiktokError(c, 401, "access_token_invalid", "This endpoint requires a user access token");
  if (!auth.isClientToken && !auth.user)
    return tiktokError(c, 401, "access_token_invalid", "Access token is invalid or expired");
  if (scope && !hasTikTokScope(auth, scope))
    return tiktokError(c, 403, "scope_not_authorized", `Missing required scope ${scope}`);
  return auth;
}

async function readBoundedBody(request: Request, maxBytes: number): Promise<Buffer | null> {
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value?.byteLength ?? 0;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    if (value) chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

function parseFields(c: Context, valid: Set<string>): string[] | Response {
  const raw = c.req.query("fields");
  if (!raw) return tiktokError(c, 400, "invalid_param", "The fields query parameter is required");
  const fields = splitCommaList(raw);
  if (!fields.length) return tiktokError(c, 400, "invalid_param", "The fields query parameter is required");
  const invalid = fields.find((field) => !valid.has(field));
  if (invalid) return tiktokError(c, 400, "invalid_param", `Invalid field ${invalid}`);
  return fields;
}

async function userInfo(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const auth = authenticate(c, ctx, "user.info.basic");
  if (auth instanceof Response) return auth;
  const rawFields = c.req.query("fields");
  if (!rawFields) return tiktokError(c, 400, "invalid_param", "The fields query parameter is required");
  const fields = splitCommaList(rawFields);
  const invalid = invalidUserField(fields);
  if (invalid) return tiktokError(c, 400, "invalid_param", `Invalid user field ${invalid}`);
  const missingScope = fields
    .map((field) => scopeForUserField(field))
    .find((scope) => scope && !auth.scopes.includes(scope));
  if (missingScope) return tiktokError(c, 403, "scope_not_authorized", `Field requires scope ${missingScope}`);
  return tiktokOk(c, { user: serializeTikTokUser(auth.user!, fields, auth.scopes) });
}

async function videoList(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const auth = authenticate(c, ctx, "video.list");
  if (auth instanceof Response) return auth;
  const fields = parseFields(c, TIKTOK_VIDEO_FIELDS);
  if (fields instanceof Response) return fields;
  const params = await readParams(c);
  const cursor = integerParam(params.cursor) ?? 0;
  const maxCountInput = integerParam(params.max_count);
  const maxCount = maxCountInput ?? 10;
  if (maxCount < 1 || maxCount > 20) return tiktokError(c, 400, "invalid_param", "max_count must be between 1 and 20");
  const fs = getTikTokStore(ctx.store);
  const all = fs.videos
    .findBy("user_open_id", auth.user!.open_id)
    .filter((video) => !video.deleted)
    .sort((a, b) => b.create_time - a.create_time)
    .filter((video) => (cursor > 0 ? video.create_time * 1000 < cursor : true));
  const page = all.slice(0, maxCount);
  const last = page[page.length - 1];
  const hasMore = all.length > page.length;
  return tiktokOk(c, {
    videos: page.map((video) => serializeTikTokVideo(video, fields)),
    cursor: hasMore && last ? last.create_time * 1000 : 0,
    has_more: hasMore,
  });
}

async function videoQuery(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const auth = authenticate(c, ctx, "video.list");
  if (auth instanceof Response) return auth;
  const fields = parseFields(c, TIKTOK_VIDEO_FIELDS);
  if (fields instanceof Response) return fields;
  const params = await readParams(c);
  const filters =
    typeof params.filters === "object" && params.filters && !Array.isArray(params.filters)
      ? (params.filters as Record<string, unknown>)
      : params;
  const rawIds = Array.isArray(filters.video_ids) ? filters.video_ids : [];
  if (!rawIds.length || rawIds.length > 20)
    return tiktokError(c, 400, "invalid_param", "filters.video_ids must contain between 1 and 20 video IDs");
  const fs = getTikTokStore(ctx.store);
  const videos = rawIds
    .map((id) => fs.videos.findOneBy("video_id", String(id)))
    .filter((video): video is TikTokVideo => Boolean(video && !video.deleted));
  const foreign = videos.find((video) => video.user_open_id !== auth.user!.open_id);
  if (foreign) return tiktokError(c, 403, "video_not_owned", "Video does not belong to the authorized user");
  return tiktokOk(c, { videos: videos.map((video) => serializeTikTokVideo(video, fields)) });
}

function creatorOptions(ctx: TikTokRouteContext, user: TikTokUser, mediaType: "VIDEO" | "PHOTO") {
  return {
    creator_avatar_url: user.avatar_url,
    creator_username: user.username,
    creator_nickname: user.display_name,
    privacy_level_options:
      mediaType === "VIDEO"
        ? ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"]
        : ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"],
    comment_disabled: false,
    duet_disabled: mediaType !== "VIDEO",
    stitch_disabled: mediaType !== "VIDEO",
    max_video_post_duration_sec: getTikTokSeedConfig(ctx.store).max_video_post_duration_sec ?? 600,
  };
}

async function creatorInfo(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const auth = authenticate(c, ctx);
  if (auth instanceof Response) return auth;
  if (!hasTikTokScope(auth, "video.publish") && !hasTikTokScope(auth, "video.upload")) {
    return tiktokError(c, 403, "scope_not_authorized", "Missing required scope video.publish or video.upload");
  }
  return tiktokOk(c, creatorOptions(ctx, auth.user!, "VIDEO"));
}

function postInfo(input: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  return input;
}

function sourceInfo(input: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  return input;
}

function validatePostInfo(
  c: Context,
  post: Record<string, unknown>,
  mediaType: "VIDEO" | "PHOTO",
  direct: boolean,
): Response | null {
  const privacy = typeof post.privacy_level === "string" ? post.privacy_level : undefined;
  const allowed = ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"];
  if (privacy && !allowed.includes(privacy)) return tiktokError(c, 400, "invalid_param", "Invalid privacy_level");
  if (privacy === "FOLLOWER_OF_CREATOR" && mediaType === "VIDEO")
    return tiktokError(
      c,
      400,
      "privacy_level_option_mismatch",
      "Video posts do not support FOLLOWER_OF_CREATOR privacy",
    );
  for (const key of [
    "disable_comment",
    "disable_duet",
    "disable_stitch",
    "auto_add_music",
    "brand_content_toggle",
    "brand_organic_toggle",
    "is_aigc",
    "content_preview_confirmed",
    "express_consent_given",
    "music_usage_confirmed",
    "user_interaction_confirmed",
  ]) {
    if (key in post && typeof post[key] !== "boolean")
      return tiktokError(c, 400, "invalid_param", `${key} must be a boolean`);
  }
  if (direct && (post.brand_content_toggle === true || post.brand_organic_toggle === true) && !privacy) {
    return tiktokError(c, 400, "invalid_param", "privacy_level is required for branded content");
  }
  return null;
}

function uploadOrigin(c: Context, ctx: TikTokRouteContext): string {
  const origin = forwardedRequestOrigin(c, ctx.baseUrl);
  return origin.replace(/^([^:/]+:\/\/)open\.tiktokapis\.com(?::\d+)?/i, "$1open-upload.tiktokapis.com");
}

function publishStatusData(publish: TikTokPublish): Record<string, unknown> {
  return {
    status: publish.status,
    fail_reason: publish.fail_reason,
    publicaly_available_post_id: publish.publicaly_available_post_id ? [publish.publicaly_available_post_id] : [],
    share_url: publish.video_id ? `https://www.tiktok.com/@video/${publish.video_id}` : null,
    uploaded_bytes: publish.uploaded_bytes,
    downloaded_bytes: publish.downloaded_bytes,
  };
}

function publishEventForStatus(status: TikTokPublish["status"]): string | null {
  if (status === "PUBLISH_COMPLETE") return "post.publish.complete";
  if (status === "FAILED") return "post.publish.failed";
  if (status === "SEND_TO_USER_INBOX") return "post.publish.inbox_delivered";
  return null;
}

function dispatchPublishEvent(ctx: TikTokRouteContext, publish: TikTokPublish): void {
  const event = publishEventForStatus(publish.status);
  if (!event || !ctx.webhooks) return;
  void ctx.webhooks.dispatch(
    event,
    undefined,
    {
      client_key: publish.client_key,
      user_openid: publish.user_open_id,
      publish_id: publish.publish_id,
      create_time: publish.created_unix,
      post_type: publish.media_type.toLowerCase(),
      publish_type: publish.inbox ? "inbox" : "direct_post",
      reason: publish.fail_reason ?? undefined,
      post_id: publish.video_id ?? undefined,
    },
    "tiktok",
  );
}

function createVideoForPublish(ctx: TikTokRouteContext, publish: TikTokPublish): TikTokVideo | undefined {
  const fs = getTikTokStore(ctx.store);
  const user = fs.users.findOneBy("open_id", publish.user_open_id);
  if (!user) return undefined;
  const existing = publish.video_id ? fs.videos.findOneBy("video_id", publish.video_id) : undefined;
  if (existing) return existing;
  const post = publish.post_info;
  const videoId = nextTikTokId(ctx.store, "video");
  const title = typeof post.title === "string" && post.title ? post.title : "Uploaded through the TikTok emulator";
  const sourceUrl =
    typeof publish.source_info.video_url === "string"
      ? publish.source_info.video_url
      : typeof publish.source_info.photo_images === "object" && Array.isArray(publish.source_info.photo_images)
        ? String(publish.source_info.photo_images[0] ?? "")
        : null;
  const shareUrl = `https://www.tiktok.com/@${user.username}/${publish.media_type === "VIDEO" ? "video" : "photo"}/${videoId}`;
  const video = fs.videos.insert({
    video_id: videoId,
    user_open_id: user.open_id,
    username: user.username,
    create_time: unixSeconds(),
    cover_image_url: sourceUrl || `https://example.com/tiktok-cover-${videoId}.jpg`,
    share_url: shareUrl,
    video_description: typeof post.description === "string" ? post.description : title,
    duration: publish.media_type === "PHOTO" ? 0 : 10,
    height: 1920,
    width: 1080,
    title,
    embed_html: `<blockquote class="tiktok-embed" cite="${shareUrl}"><a href="${shareUrl}"></a></blockquote>`,
    embed_link: shareUrl,
    like_count: 0,
    comment_count: 0,
    share_count: 0,
    view_count: 0,
    is_aigc: post.is_aigc === true,
    privacy_level: typeof post.privacy_level === "string" ? post.privacy_level : "PUBLIC_TO_EVERYONE",
    media_type: publish.media_type,
    source_url: sourceUrl,
    deleted: false,
  });
  fs.publishes.update(publish.id, {
    video_id: video.video_id,
    publicaly_available_post_id: video.video_id,
  });
  fs.users.update(user.id, { video_count: user.video_count + 1 });
  return video;
}

function finishPublish(ctx: TikTokRouteContext, publish: TikTokPublish): TikTokPublish | undefined {
  const fs = getTikTokStore(ctx.store);
  const status = publish.inbox ? "SEND_TO_USER_INBOX" : "PUBLISH_COMPLETE";
  const updated = fs.publishes.update(publish.id, { status });
  if (!publish.inbox) createVideoForPublish(ctx, updated ?? publish);
  const final = fs.publishes.get(publish.id);
  if (final) dispatchPublishEvent(ctx, final);
  return final;
}

function processingComplete(ctx: TikTokRouteContext, publish: TikTokPublish): boolean {
  const processingMs = getTikTokSeedConfig(ctx.store).publish_processing_ms ?? 0;
  return publish.created_unix * 1000 + processingMs <= Date.now();
}

function refreshPublishState(ctx: TikTokRouteContext, publish: TikTokPublish): TikTokPublish {
  if (publish.status === "FAILED" || publish.status === "PUBLISH_COMPLETE" || publish.status === "SEND_TO_USER_INBOX")
    return publish;
  if (publish.source_info.source === "FILE_UPLOAD" && publish.uploaded_bytes < publish.video_size) return publish;
  if (!processingComplete(ctx, publish)) return publish;
  return finishPublish(ctx, publish) ?? publish;
}

function pendingInboxCount(ctx: TikTokRouteContext, auth: TikTokAuthContext): number {
  const dayAgo = unixSeconds() - 24 * 60 * 60;
  return getTikTokStore(ctx.store)
    .publishes.findBy("user_open_id", auth.user!.open_id)
    .filter(
      (publish) =>
        publish.inbox && publish.created_unix >= dayAgo && !["PUBLISH_COMPLETE", "FAILED"].includes(publish.status),
    ).length;
}

async function initializePublish(
  c: Context,
  ctx: TikTokRouteContext,
  mediaType: "VIDEO" | "PHOTO",
  inboxEndpoint: boolean,
): Promise<Response> {
  const auth = authenticate(c, ctx, inboxEndpoint ? "video.upload" : "video.publish");
  if (auth instanceof Response) return auth;
  const params = await readParams(c);
  const post = postInfo(params.post_info as Record<string, unknown> | undefined) ?? {};
  const source = sourceInfo(params.source_info as Record<string, unknown> | undefined);
  if (!source || typeof source.source !== "string")
    return tiktokError(c, 400, "invalid_param", "source_info.source is required");
  const postMode = typeof params.post_mode === "string" ? params.post_mode : undefined;
  const inbox = inboxEndpoint || postMode === "MEDIA_UPLOAD";
  if (inbox && !hasTikTokScope(auth, "video.upload"))
    return tiktokError(c, 403, "scope_not_authorized", "Missing required scope video.upload");
  if (!inbox && !hasTikTokScope(auth, "video.publish"))
    return tiktokError(c, 403, "scope_not_authorized", "Missing required scope video.publish");
  if (!inboxEndpoint && postMode && !["DIRECT_POST", "MEDIA_UPLOAD"].includes(postMode))
    return tiktokError(c, 400, "invalid_param", "post_mode must be DIRECT_POST or MEDIA_UPLOAD");
  if (inbox && pendingInboxCount(ctx, auth) >= 5)
    return tiktokError(
      c,
      403,
      "spam_risk_too_many_posts",
      "You have reached the maximum number of unposted videos in the last 24 hours",
    );
  const validation = validatePostInfo(c, post, mediaType, !inbox);
  if (validation) return validation;
  const client = getTikTokStore(ctx.store).oauthClients.findOneBy("client_key", auth.clientKey);
  if (client?.unaudited && post.privacy_level !== "SELF_ONLY") {
    return tiktokError(
      c,
      403,
      "unaudited_client_can_only_post_to_private_accounts",
      "Unaudited clients can only publish private posts",
    );
  }

  let videoSize = 0;
  let chunkSize = 0;
  let totalChunks = 0;
  if (mediaType === "PHOTO") {
    if (source.source !== "PULL_FROM_URL")
      return tiktokError(c, 400, "invalid_param", "Photo posts only support PULL_FROM_URL");
    const images = Array.isArray(source.photo_images) ? source.photo_images : [];
    if (!images.length || images.length > 35 || !images.every(isHttpUrl))
      return tiktokError(c, 400, "invalid_param", "photo_images must contain 1 to 35 valid image URLs");
    const coverIndex = integerParam(source.photo_cover_index) ?? 0;
    if (coverIndex < 0 || coverIndex >= images.length)
      return tiktokError(c, 400, "invalid_param", "photo_cover_index is out of range");
  } else if (source.source === "PULL_FROM_URL") {
    if (!isHttpUrl(source.video_url))
      return tiktokError(c, 400, "invalid_param", "video_url must be a valid HTTP or HTTPS URL");
  } else if (source.source === "FILE_UPLOAD") {
    videoSize = integerParam(source.video_size) ?? 0;
    chunkSize = integerParam(source.chunk_size) ?? videoSize;
    totalChunks = integerParam(source.total_chunk_count) ?? 1;
    if (videoSize < 1) return tiktokError(c, 400, "invalid_param", "video_size must be greater than zero");
    if (chunkSize < 5 * 1024 * 1024 && videoSize >= 5 * 1024 * 1024)
      return tiktokError(c, 400, "invalid_param", "chunk_size must be at least 5 MB for chunked uploads");
    if (chunkSize > 64 * 1024 * 1024) return tiktokError(c, 400, "invalid_param", "chunk_size must not exceed 64 MB");
    if (totalChunks < 1 || Math.ceil(videoSize / chunkSize) !== totalChunks)
      return tiktokError(c, 400, "invalid_param", "total_chunk_count must match video_size and chunk_size");
  } else {
    return tiktokError(c, 400, "invalid_param", "source must be FILE_UPLOAD or PULL_FROM_URL");
  }

  const publishId = randomPublishId();
  const fs = getTikTokStore(ctx.store);
  const uploadPath = source.source === "FILE_UPLOAD" ? `/v2/upload/publish/${publishId}/` : null;
  const uploadToken = source.source === "FILE_UPLOAD" ? randomBytes(18).toString("base64url") : null;
  const publish = fs.publishes.insert({
    publish_id: publishId,
    user_open_id: auth.user!.open_id,
    client_key: auth.clientKey,
    media_type: mediaType,
    post_info: post,
    source_info: source,
    inbox,
    status: source.source === "FILE_UPLOAD" ? "PROCESSING_UPLOAD" : "PROCESSING_DOWNLOAD",
    fail_reason: null,
    publicaly_available_post_id: null,
    uploaded_bytes: 0,
    downloaded_bytes: source.source === "PULL_FROM_URL" ? videoSize || 1 : 0,
    video_size: videoSize,
    chunk_size: chunkSize,
    total_chunk_count: totalChunks,
    upload_path: uploadPath,
    upload_token: uploadToken,
    upload_expires_at: source.source === "FILE_UPLOAD" ? Date.now() + 24 * 60 * 60 * 1000 : null,
    video_id: null,
    created_unix: unixSeconds(),
  });
  return tiktokOk(
    c,
    {
      publish_id: publish.publish_id,
      ...(uploadPath
        ? {
            upload_url: `${uploadOrigin(c, ctx)}${uploadPath}?upload_id=${publish.publish_id}&upload_token=${uploadToken}`,
          }
        : {}),
    },
    200,
  );
}

async function uploadChunk(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const fs = getTikTokStore(ctx.store);
  const publish = fs.publishes.findOneBy("publish_id", c.req.param("publish_id") ?? "");
  if (!publish) return tiktokError(c, 400, "invalid_publish_id", "Invalid publish_id");
  const auth = resolveTikTokAuth(c, ctx.store);
  const uploadToken = c.req.query("upload_token");
  const hasUploadToken =
    !!publish.upload_token && !!uploadToken && constantTimeSecretEqual(publish.upload_token, uploadToken);
  if (!hasUploadToken && (!auth || auth.user?.open_id !== publish.user_open_id))
    return tiktokError(
      c,
      403,
      "token_not_authorized_for_specified_publish_id",
      "Access token is not authorized for this publish_id",
    );
  if (publish.upload_expires_at && publish.upload_expires_at < Date.now())
    return tiktokError(c, 400, "invalid_publish_id", "The upload URL has expired");
  const contentType = c.req.header("Content-Type") ?? "";
  if (!/^video\/(mp4|quicktime|webm)(;|$)/i.test(contentType))
    return tiktokError(c, 400, "invalid_param", "Content-Type must be video/mp4, video/quicktime, or video/webm");
  const range = c.req.header("Content-Range") ?? "";
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
  if (!match) return tiktokError(c, 400, "invalid_param", "Content-Range must use bytes first-last/total");
  const first = Number(match[1]);
  const last = Number(match[2]);
  const total = Number(match[3]);
  if (total !== publish.video_size)
    return tiktokError(c, 400, "invalid_param", "Content-Range total does not match video_size");
  if (first !== publish.uploaded_bytes)
    return tiktokError(c, 409, "invalid_param", "Upload chunks must be sent in order");
  if (first < 0 || last < first || last >= total)
    return tiktokError(c, 400, "invalid_param", "Invalid Content-Range byte bounds");
  const rangeLength = last - first + 1;
  const remaining = total - publish.uploaded_bytes;
  const expected = Math.min(publish.chunk_size || total, remaining);
  if (rangeLength !== expected && first + rangeLength !== total)
    return tiktokError(c, 400, "invalid_param", "Chunk length does not match the initialized chunk size");
  const body = await readBoundedBody(c.req.raw, rangeLength);
  if (!body)
    return tiktokError(c, 400, "invalid_param", "Uploaded body length does not match Content-Length and Content-Range");
  const declaredLength = integerParam(c.req.header("Content-Length")) ?? integerParam(c.req.header("content-length"));
  const contentLength = declaredLength ?? body.byteLength;
  if (body.byteLength !== contentLength || contentLength !== rangeLength)
    return tiktokError(c, 400, "invalid_param", "Uploaded body length does not match Content-Length and Content-Range");
  let updated = fs.publishes.update(publish.id, { uploaded_bytes: publish.uploaded_bytes + contentLength });
  if (updated && updated.uploaded_bytes >= total) updated = finishPublish(ctx, updated);
  if (!updated) return tiktokError(c, 400, "invalid_publish_id", "Invalid publish_id");
  return c.body(null, 201);
}

async function publishStatus(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const auth = authenticate(c, ctx);
  if (auth instanceof Response) return auth;
  if (!hasTikTokScope(auth, "video.publish") && !hasTikTokScope(auth, "video.upload")) {
    return tiktokError(c, 403, "scope_not_authorized", "Missing required scope video.publish or video.upload");
  }
  const params = await readParams(c);
  const publishId = typeof params.publish_id === "string" ? params.publish_id : "";
  const fs = getTikTokStore(ctx.store);
  const publish = fs.publishes.findOneBy("publish_id", publishId);
  if (!publish) return tiktokError(c, 400, "invalid_publish_id", "Invalid publish_id");
  if (publish.user_open_id !== auth.user!.open_id)
    return tiktokError(
      c,
      403,
      "token_not_authorized_for_specified_publish_id",
      "Access token is not authorized for this publish_id",
    );
  const refreshed = refreshPublishState(ctx, publish);
  return tiktokOk(c, publishStatusData(refreshed));
}

async function cancelPublish(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const auth = authenticate(c, ctx);
  if (auth instanceof Response) return auth;
  if (!hasTikTokScope(auth, "video.publish") && !hasTikTokScope(auth, "video.upload")) {
    return tiktokError(c, 403, "scope_not_authorized", "Missing required scope video.publish or video.upload");
  }
  const params = await readParams(c);
  const publishId = typeof params.publish_id === "string" ? params.publish_id : "";
  const fs = getTikTokStore(ctx.store);
  const publish = fs.publishes.findOneBy("publish_id", publishId);
  if (!publish) return tiktokError(c, 400, "invalid_publish_id", "Invalid publish_id");
  if (publish.user_open_id !== auth.user!.open_id)
    return tiktokError(
      c,
      403,
      "token_not_authorized_for_specified_publish_id",
      "Access token is not authorized for this publish_id",
    );
  const refreshed = refreshPublishState(ctx, publish);
  if (refreshed.status !== "PROCESSING_DOWNLOAD" && refreshed.status !== "PROCESSING_UPLOAD") {
    return tiktokError(c, 403, "publish_not_cancellable", "This publish task can no longer be cancelled");
  }
  const cancelled = fs.publishes.update(refreshed.id, { status: "FAILED", fail_reason: "publish_cancelled" });
  if (cancelled) dispatchPublishEvent(ctx, cancelled);
  return tiktokOk(c, {});
}

async function publishComment(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const auth = authenticate(c, ctx);
  if (auth instanceof Response) return auth;
  const params = await readParams(c);
  const videoId =
    typeof params.video_id === "string" || typeof params.video_id === "number" ? String(params.video_id) : "";
  const text = typeof params.text === "string" ? params.text.trim() : "";
  if (!videoId || !text || text.length > 150)
    return tiktokError(c, 400, "invalid_param", "video_id and text are required; text must be 150 characters or fewer");
  const fs = getTikTokStore(ctx.store);
  const video = fs.videos.findOneBy("video_id", videoId);
  if (!video || video.deleted) return tiktokError(c, 404, "invalid_param", "Video not found");
  const parent =
    typeof params.comment_id === "string" || typeof params.comment_id === "number"
      ? fs.comments.findOneBy("comment_id", String(params.comment_id))
      : undefined;
  if ((params.comment_id !== undefined && !parent) || (parent && parent.video_id !== video.video_id))
    return tiktokError(c, 404, "invalid_param", "Parent comment not found");
  const comment = fs.comments.insert({
    comment_id: nextTikTokId(ctx.store, "comment"),
    video_id: video.video_id,
    user_open_id: auth.user!.open_id,
    username: auth.user!.username,
    text,
    like_count: 0,
    reply_count: 0,
    parent_comment_id: parent?.comment_id ?? null,
    create_time: unixSeconds(),
    deleted: false,
  });
  if (parent) fs.comments.update(parent.id, { reply_count: parent.reply_count + 1 });
  fs.videos.update(video.id, { comment_count: video.comment_count + 1 });
  return tiktokOk(c, { comment_id: comment.comment_id });
}

async function deleteComment(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const auth = authenticate(c, ctx);
  if (auth instanceof Response) return auth;
  const params = await readParams(c);
  const commentId =
    typeof params.comment_id === "string" || typeof params.comment_id === "number" ? String(params.comment_id) : "";
  const fs = getTikTokStore(ctx.store);
  const comment = fs.comments.findOneBy("comment_id", commentId);
  if (!comment || comment.deleted) return tiktokError(c, 404, "invalid_param", "Comment not found");
  if (comment.user_open_id !== auth.user!.open_id)
    return tiktokError(c, 403, "comment_not_owned", "Comment does not belong to the authorized user");
  fs.comments.update(comment.id, { deleted: true });
  const video = fs.videos.findOneBy("video_id", comment.video_id);
  if (video) fs.videos.update(video.id, { comment_count: Math.max(0, video.comment_count - 1) });
  return tiktokOk(c, {});
}

async function researchCommentList(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const auth = authenticate(c, ctx, "research.data.basic", true);
  if (auth instanceof Response) return auth;
  const fields = parseFields(c, TIKTOK_COMMENT_FIELDS);
  if (fields instanceof Response) return fields;
  const params = await readParams(c);
  const hasVideo = params.video_id !== undefined;
  const hasComment = params.comment_id !== undefined;
  if (hasVideo === hasComment)
    return tiktokError(c, 400, "invalid_param", "Provide exactly one of video_id or comment_id");
  const maxCount = integerParam(params.max_count) ?? 10;
  if (maxCount < 1 || maxCount > 100)
    return tiktokError(c, 400, "invalid_param", "max_count must be between 1 and 100");
  const cursor = integerParam(params.cursor) ?? 0;
  const fs = getTikTokStore(ctx.store);
  const comments = fs.comments
    .all()
    .filter((comment) => !comment.deleted)
    .filter((comment) =>
      hasVideo ? comment.video_id === String(params.video_id) : comment.parent_comment_id === String(params.comment_id),
    )
    .sort((a, b) => a.create_time - b.create_time)
    .slice(cursor, cursor + maxCount);
  const total = fs.comments
    .all()
    .filter((comment) => !comment.deleted)
    .filter((comment) =>
      hasVideo ? comment.video_id === String(params.video_id) : comment.parent_comment_id === String(params.comment_id),
    ).length;
  return tiktokOk(c, {
    comments: comments.map((comment) => serializeTikTokComment(comment, fields)),
    cursor: cursor + comments.length,
    has_more: cursor + comments.length < total,
  });
}

function matchResearchQuery(video: TikTokVideo, query: Record<string, unknown> | undefined): boolean {
  if (!query) return true;
  const clauses = [
    ...(Array.isArray(query.and) ? query.and : []),
    ...(Array.isArray(query.or) ? query.or : []),
  ] as Record<string, unknown>[];
  return clauses.every((clause) => {
    const field = typeof clause.field_name === "string" ? clause.field_name : "";
    const values = Array.isArray(clause.field_values) ? clause.field_values.map(String) : [];
    if (!values.length) return true;
    if (field === "username") return values.includes(video.username);
    if (field === "video_id") return values.includes(video.video_id);
    if (field === "keyword")
      return values.some((value) => video.video_description.toLowerCase().includes(value.toLowerCase()));
    if (field === "hashtag_name")
      return values.some((value) =>
        video.video_description.toLowerCase().includes(`#${value.toLowerCase().replace(/^#/, "")}`),
      );
    if (field === "create_date") {
      const date = new Date(video.create_time * 1000).toISOString().slice(0, 10).replace(/-/g, "");
      const operation = typeof clause.operation === "string" ? clause.operation : "EQ";
      const value = values[0]!;
      if (operation === "GT") return date > value;
      if (operation === "GTE") return date >= value;
      if (operation === "LT") return date < value;
      if (operation === "LTE") return date <= value;
      return values.includes(date);
    }
    return true;
  });
}

async function researchVideoQuery(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const auth = authenticate(c, ctx, "research.data.video", true);
  if (auth instanceof Response) return auth;
  const fields = parseFields(c, TIKTOK_VIDEO_FIELDS);
  if (fields instanceof Response) return fields;
  const params = await readParams(c);
  const startDate =
    typeof params.start_date === "string" && /^\d{8}$/.test(params.start_date) ? params.start_date : undefined;
  const endDate = typeof params.end_date === "string" && /^\d{8}$/.test(params.end_date) ? params.end_date : undefined;
  if (!startDate || !endDate || startDate > endDate)
    return tiktokError(c, 400, "invalid_param", "start_date and end_date are required in YYYYMMDD format");
  const maxCount = integerParam(params.max_count) ?? 10;
  if (maxCount < 1 || maxCount > 100)
    return tiktokError(c, 400, "invalid_param", "max_count must be between 1 and 100");
  const cursor = integerParam(params.cursor) ?? 0;
  const query =
    typeof params.query === "object" && params.query && !Array.isArray(params.query)
      ? (params.query as Record<string, unknown>)
      : undefined;
  const fs = getTikTokStore(ctx.store);
  const filtered = fs.videos
    .all()
    .filter((video) => !video.deleted && video.privacy_level === "PUBLIC_TO_EVERYONE")
    .filter((video) => {
      const date = new Date(video.create_time * 1000).toISOString().slice(0, 10).replace(/-/g, "");
      return date >= startDate && date <= endDate;
    })
    .filter((video) => matchResearchQuery(video, query))
    .sort((a, b) => b.create_time - a.create_time);
  const page = filtered.slice(cursor, cursor + maxCount);
  return tiktokOk(c, {
    videos: page.map((video) => serializeTikTokVideo(video, fields)),
    cursor: cursor + page.length,
    has_more: cursor + page.length < filtered.length,
    search_id: typeof params.search_id === "string" ? params.search_id : `search_${cursor}`,
  });
}

async function researchUserInfo(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const auth = authenticate(c, ctx, "research.data.basic", true);
  if (auth instanceof Response) return auth;
  const rawFields = c.req.query("fields");
  if (!rawFields) return tiktokError(c, 400, "invalid_param", "The fields query parameter is required");
  const fields = splitCommaList(rawFields);
  const invalid = invalidUserField(fields);
  if (invalid) return tiktokError(c, 400, "invalid_param", `Invalid user field ${invalid}`);
  const params = await readParams(c);
  const user = findTikTokUser(ctx.store, typeof params.username === "string" ? params.username : undefined);
  if (!user) return tiktokError(c, 404, "user_not_found", "User not found");
  return tiktokOk(c, serializeTikTokUser(user, fields, ["user.info.basic", "user.info.profile", "user.info.stats"]));
}

export function apiRoutes(ctx: TikTokRouteContext): void {
  const { app } = ctx;
  app.get("/v2/user/info/", (c) => userInfo(c, ctx));
  app.post("/v2/user/info/", (c) => userInfo(c, ctx));
  app.post("/v2/video/list/", (c) => videoList(c, ctx));
  app.post("/v2/video/query/", (c) => videoQuery(c, ctx));
  app.post("/v2/post/publish/creator_info/query/", (c) => creatorInfo(c, ctx));
  app.post("/v2/post/publish/video/init/", (c) => initializePublish(c, ctx, "VIDEO", false));
  app.post("/v2/post/publish/content/init/", (c) => initializePublish(c, ctx, "PHOTO", false));
  app.post("/v2/post/publish/inbox/video/init/", (c) => initializePublish(c, ctx, "VIDEO", true));
  app.put("/v2/upload/publish/:publish_id/", (c) => uploadChunk(c, ctx));
  app.post("/v2/post/publish/status/fetch/", (c) => publishStatus(c, ctx));
  app.post("/v2/post/publish/cancel/", (c) => cancelPublish(c, ctx));
  app.post("/v2/comment/publish/", (c) => publishComment(c, ctx));
  app.post("/v2/comment/delete/", (c) => deleteComment(c, ctx));
  app.post("/v2/research/video/comment/list/", (c) => researchCommentList(c, ctx));
  app.post("/v2/research/video/query/", (c) => researchVideoQuery(c, ctx));
  app.post("/v2/research/user/info/", (c) => researchUserInfo(c, ctx));
}
