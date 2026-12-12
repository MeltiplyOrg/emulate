import type { Context, Hono, AppEnv, Store, TokenMap, WebhookDispatcher } from "@emulators/core";
import type {
  ThreadsContainer,
  ThreadsMedia,
  ThreadsMediaType,
  ThreadsReplyControl,
  ThreadsSeedConfig,
  ThreadsUser,
} from "../entities.js";
import { requireThreadsUser, resolveThreadsAuth } from "../auth.js";
import {
  containerStatus,
  filterSinceUntil,
  firstUrl,
  invalidParameterError,
  isHidden,
  metaError,
  normalizeMediaTypeForPublish,
  notFoundError,
  paginateMeta,
  parseBoolean,
  permissionError,
  parseFields,
  parseInteger,
  parseJsonValue,
  parseThreadsDate,
  randomShortcode,
  readParams,
  serializeThreadsLocation,
  serializeThreadsMedia,
  serializeThreadsUser,
  splitCommaList,
  threadsTimestamp,
  utf8ByteLength,
} from "../helpers.js";
import {
  getDeleteEvents,
  getKeywordSearchEvents,
  getLocationSearchEvents,
  getProfileLookupEvents,
  getThreadsStore,
  nextThreadsId,
} from "../store.js";

export interface ThreadsApiContext {
  app: Hono<AppEnv>;
  store: Store;
  webhooks: WebhookDispatcher;
  baseUrl: string;
  tokenMap?: TokenMap;
  config: ThreadsSeedConfig;
}

type Handler = (c: Context<AppEnv>) => Response | Promise<Response>;

const REPLY_CONTROLS: ThreadsReplyControl[] = [
  "everyone",
  "accounts_you_follow",
  "mentioned_only",
  "parent_post_author_only",
  "followers_only",
];

function route(ctx: ThreadsApiContext, method: "GET" | "POST" | "DELETE", path: string, handler: Handler): void {
  ctx.app.on(method, path, handler);
  if (path !== "/") ctx.app.on(method, `/v1.0${path}`, handler);
}

function dayCutoff(): number {
  return Date.now() - 24 * 60 * 60 * 1000;
}

function processingMs(ctx: ThreadsApiContext): number {
  return ctx.store.getData<number>("threads.publishProcessingMs") ?? ctx.config.publish_processing_ms ?? 0;
}

function invalidBooleanValue(value: unknown): boolean {
  if (value === undefined || typeof value === "boolean") return false;
  if (typeof value !== "string") return true;
  return !["true", "false", "1", "0", "yes", "no"].includes(value.trim().toLowerCase());
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function stringListParam(value: unknown): string[] {
  const parsed = parseJsonValue(value);
  if (Array.isArray(parsed)) return parsed.map((item) => String(item)).filter(Boolean);
  return splitCommaList(value);
}

function parseTime(value: string): number {
  return Date.parse(value.replace("+0000", "Z"));
}

function authUserOrResponse(c: Context<AppEnv>, ctx: ThreadsApiContext, scope = "threads_basic") {
  return requireThreadsUser(c, ctx.store, scope);
}

function resolveUser(ctx: ThreadsApiContext, value: string, authenticated: ThreadsUser): ThreadsUser | undefined {
  if (value === "me") return authenticated;
  return getThreadsStore(ctx.store).users.findOneBy("threads_id", value);
}

function findMedia(ctx: ThreadsApiContext, id: string): ThreadsMedia | undefined {
  const media = getThreadsStore(ctx.store).media.findOneBy("media_id", id);
  return media && !media.deleted ? media : undefined;
}

function fieldList(c: Context<AppEnv>): string[] | undefined {
  return parseFields(c.req.query("fields"));
}

function requireObjectFields(
  c: Context<AppEnv>,
  requested: string[] | undefined,
  allowed: Set<string>,
): Response | null {
  if (!requested) return null;
  const invalid = requested.find((field) => !allowed.has(field) && field !== "id");
  return invalid ? invalidParameterError(c, `Invalid field: ${invalid}`) : null;
}

const USER_FIELDS = new Set([
  "username",
  "name",
  "threads_profile_picture_url",
  "threads_biography",
  "is_verified",
  "recently_searched_keywords",
]);

const MEDIA_FIELDS = new Set([
  "media_product_type",
  "media_type",
  "media_url",
  "permalink",
  "owner",
  "username",
  "text",
  "timestamp",
  "shortcode",
  "thumbnail_url",
  "children",
  "is_quote_post",
  "alt_text",
  "link_attachment_url",
  "has_replies",
  "is_reply",
  "is_reply_owned_by_me",
  "root_post",
  "replied_to",
  "hide_status",
  "reply_audience",
  "quoted_post",
  "reposted_post",
  "gif_url",
  "poll_attachment",
  "topic_tag",
  "is_spoiler_media",
  "text_entities",
  "text_attachment",
  "location_id",
  "ghost_post_status",
  "ghost_post_expiration_timestamp",
  "is_verified",
  "profile_picture_url",
  "reply_approval_status",
]);

function carouselChildIds(ctx: ThreadsApiContext): Set<string> {
  const ids = new Set<string>();
  for (const item of getThreadsStore(ctx.store).media.all()) {
    for (const child of item.child_media_ids) ids.add(child);
  }
  return ids;
}

function visibleMedia(ctx: ThreadsApiContext, media: ThreadsMedia): boolean {
  if (media.deleted) return false;
  if (media.is_ghost_post && media.ghost_post_status === "ARCHIVED") return false;
  return true;
}

function compareChronological(a: ThreadsMedia, b: ThreadsMedia, reverse: boolean): number {
  const timeDiff = reverse
    ? parseTime(b.timestamp) - parseTime(a.timestamp)
    : parseTime(a.timestamp) - parseTime(b.timestamp);
  return timeDiff || (reverse ? b.id - a.id : a.id - b.id);
}

function sortNewest(items: ThreadsMedia[]): ThreadsMedia[] {
  return [...items].sort((a, b) => compareChronological(a, b, true));
}

function serializePage(
  c: Context<AppEnv>,
  ctx: ThreadsApiContext,
  items: ThreadsMedia[],
  viewer: ThreadsUser,
  omitFields: Set<string> = new Set(),
): Response {
  const fields = fieldList(c);
  const invalid = requireObjectFields(c, fields, MEDIA_FIELDS);
  if (invalid) return invalid;
  try {
    const page = paginateMeta(items, c);
    return c.json({
      data: page.data.map((item) => {
        const serialized = serializeThreadsMedia(ctx.store, item, fields, viewer.threads_id);
        for (const field of omitFields) delete serialized[field];
        return serialized;
      }),
      paging: page.paging,
    });
  } catch (error) {
    return invalidParameterError(c, error instanceof Error ? error.message : "Invalid cursor");
  }
}

function updateMentionedKeywords(user: ThreadsUser, query: string): void {
  const normalized = query.trim().slice(0, 100);
  if (!normalized) return;
  user.recently_searched_keywords = [
    normalized,
    ...user.recently_searched_keywords.filter((item) => item !== normalized),
  ].slice(0, 20);
}

async function getObject(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx);
  if (result instanceof Response) return result;
  const objectId = c.req.param("objectId")!;
  const ts = getThreadsStore(ctx.store);
  const fields = fieldList(c);

  if (objectId === "me") {
    const invalid = requireObjectFields(c, fields, USER_FIELDS);
    if (invalid) return invalid;
    return c.json(serializeThreadsUser(result.user, fields));
  }

  const user = ts.users.findOneBy("threads_id", objectId);
  if (user) {
    const invalid = requireObjectFields(c, fields, USER_FIELDS);
    if (invalid) return invalid;
    return c.json(serializeThreadsUser(user, fields));
  }

  const media = findMedia(ctx, objectId);
  if (media) {
    const invalid = requireObjectFields(c, fields, MEDIA_FIELDS);
    if (invalid) return invalid;
    return c.json(serializeThreadsMedia(ctx.store, media, fields, result.user.threads_id));
  }

  const container = ts.containers.findOneBy("container_id", objectId);
  if (container) {
    const status = containerStatus(container, processingMs(ctx));
    const all: Record<string, unknown> = {
      id: container.container_id,
      status,
      error_message: container.error_message,
    };
    const invalid = requireObjectFields(c, fields, new Set(["status", "error_message"]));
    if (invalid) return invalid;
    const selected: Record<string, unknown> = { id: container.container_id };
    for (const field of fields ?? ["id", "status"]) {
      if (all[field] !== undefined && all[field] !== null) selected[field] = all[field];
    }
    selected.id = container.container_id;
    return c.json(selected);
  }

  const location = ts.locations.findOneBy("location_id", objectId);
  if (location) return c.json(serializeThreadsLocation(location, fields));

  return notFoundError(c);
}

async function listUserThreads(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx);
  if (result instanceof Response) return result;
  const target = resolveUser(ctx, c.req.param("userId")!, result.user);
  if (!target) return notFoundError(c);
  if (target.threads_id !== result.user.threads_id) {
    return metaError(c, 403, "You can only retrieve the authenticated user's posts with this endpoint.", {
      type: "OAuthException",
      code: 10,
    });
  }
  const childIds = carouselChildIds(ctx);
  let items = getThreadsStore(ctx.store)
    .media.findBy("owner_threads_id", target.threads_id)
    .filter((item) => visibleMedia(ctx, item) && !item.is_reply && !childIds.has(item.media_id));
  items = filterSinceUntil(sortNewest(items), (item) => item.timestamp, c);
  return serializePage(c, ctx, items, result.user);
}

function validateContainerParams(
  c: Context<AppEnv>,
  ctx: ThreadsApiContext,
  user: ThreadsUser,
  params: Record<string, unknown>,
): { mediaType: ThreadsMediaType; error?: never } | { error: Response; mediaType?: never } {
  const mediaType = String(params.media_type ?? "").toUpperCase() as ThreadsMediaType;
  if (!["TEXT", "IMAGE", "VIDEO", "CAROUSEL"].includes(mediaType)) {
    return { error: invalidParameterError(c, "media_type must be one of TEXT, IMAGE, VIDEO, or CAROUSEL.") };
  }

  const isCarouselItem = parseBoolean(params.is_carousel_item);
  if (isCarouselItem && !["IMAGE", "VIDEO"].includes(mediaType)) {
    return { error: invalidParameterError(c, "Carousel items must be IMAGE or VIDEO.") };
  }
  for (const key of [
    "is_carousel_item",
    "auto_publish_text",
    "is_made_with_ai",
    "is_ghost_post",
    "enable_reply_approvals",
    "is_spoiler_media",
    "crossreshare_to_ig",
    "crossreshare_to_ig_dark_mode",
  ]) {
    if (invalidBooleanValue(params[key])) return { error: invalidParameterError(c, `${key} must be a boolean.`) };
  }
  if (mediaType === "CAROUSEL" && isCarouselItem) {
    return { error: invalidParameterError(c, "A carousel container cannot itself be a carousel item.") };
  }
  if (isCarouselItem && parseBoolean(params.is_made_with_ai)) {
    return {
      error: invalidParameterError(c, "Set is_made_with_ai on the parent carousel container, not on carousel items."),
    };
  }

  const text = typeof params.text === "string" ? params.text : undefined;
  if (mediaType === "TEXT" && (!text || !text.trim())) {
    return { error: invalidParameterError(c, "text is required when media_type is TEXT.") };
  }
  if (text && utf8ByteLength(text) > 500) {
    return { error: invalidParameterError(c, "Text posts are limited to 500 characters.") };
  }
  if (mediaType === "IMAGE" && !isHttpUrl(params.image_url)) {
    return { error: invalidParameterError(c, "image_url must be a public http(s) URL when media_type is IMAGE.") };
  }
  if (mediaType === "VIDEO" && !isHttpUrl(params.video_url)) {
    return { error: invalidParameterError(c, "video_url must be a public http(s) URL when media_type is VIDEO.") };
  }
  if (params.link_attachment !== undefined && !isHttpUrl(params.link_attachment)) {
    return { error: invalidParameterError(c, "link_attachment must be an http(s) URL.") };
  }
  if (typeof params.alt_text === "string" && [...params.alt_text].length > 1000) {
    return { error: invalidParameterError(c, "alt_text is limited to 1,000 characters.") };
  }
  if (mediaType === "CAROUSEL" && (params.image_url || params.video_url)) {
    return { error: invalidParameterError(c, "Carousel containers cannot include image_url or video_url.") };
  }
  if (mediaType !== "TEXT" && parseBoolean(params.auto_publish_text)) {
    return { error: invalidParameterError(c, "auto_publish_text=true applies only to text posts.") };
  }

  if (typeof params.topic_tag === "string") {
    const topic = params.topic_tag;
    if (!topic.trim() || [...topic].length > 50 || topic.includes(".") || topic.includes("&")) {
      return {
        error: invalidParameterError(
          c,
          "topic_tag must be 1 to 50 characters and cannot include periods or ampersands.",
        ),
      };
    }
  }

  if (
    params.reply_control !== undefined &&
    !REPLY_CONTROLS.includes(String(params.reply_control) as ThreadsReplyControl)
  ) {
    return {
      error: invalidParameterError(
        c,
        "reply_control must be everyone, accounts_you_follow, mentioned_only, parent_post_author_only, or followers_only.",
      ),
    };
  }

  const replyTo = typeof params.reply_to_id === "string" ? params.reply_to_id : undefined;
  if (replyTo && !findMedia(ctx, replyTo))
    return { error: invalidParameterError(c, "reply_to_id must identify an existing Threads media object.") };
  const quotePost = typeof params.quote_post_id === "string" ? params.quote_post_id : undefined;
  if (quotePost && !findMedia(ctx, quotePost))
    return { error: invalidParameterError(c, "quote_post_id must identify an existing Threads media object.") };
  if (replyTo && quotePost)
    return { error: invalidParameterError(c, "A post cannot be both a reply and a quote post.") };

  if (params.location_id !== undefined) {
    const location = getThreadsStore(ctx.store).locations.findOneBy("location_id", String(params.location_id));
    if (!location)
      return { error: invalidParameterError(c, "location_id must identify an existing Threads location.") };
  }

  const countryCodes = stringListParam(params.allowlisted_country_codes);
  if (countryCodes.some((code) => !/^[A-Z]{2}$/.test(code))) {
    return {
      error: invalidParameterError(c, "allowlisted_country_codes must use uppercase ISO 3166-1 alpha-2 country codes."),
    };
  }

  if (parseBoolean(params.is_ghost_post) && parseBoolean(params.enable_reply_approvals)) {
    return { error: invalidParameterError(c, "Reply approvals cannot be enabled for ghost posts.") };
  }
  if (parseBoolean(params.is_ghost_post) && mediaType === "CAROUSEL") {
    return { error: invalidParameterError(c, "Ghost posts cannot be carousel posts.") };
  }

  const gifAttachment = parseJsonValue(params.gif_attachment);
  if (
    gifAttachment !== undefined &&
    (typeof gifAttachment !== "object" || gifAttachment === null || Array.isArray(gifAttachment))
  ) {
    return { error: invalidParameterError(c, "gif_attachment must be an object with gif_id and provider fields.") };
  }
  const pollAttachment = parseJsonValue(params.poll_attachment);
  if (
    pollAttachment !== undefined &&
    (typeof pollAttachment !== "object" || pollAttachment === null || Array.isArray(pollAttachment))
  ) {
    return { error: invalidParameterError(c, "poll_attachment must be an object.") };
  }

  if (mediaType === "CAROUSEL") {
    const childIds = splitCommaList(params.children);
    if (childIds.length < 2 || childIds.length > 20) {
      return { error: invalidParameterError(c, "Carousels require between 2 and 20 children.") };
    }
    if (new Set(childIds).size !== childIds.length) {
      return { error: invalidParameterError(c, "Carousel children cannot contain duplicate containers.") };
    }
    const ts = getThreadsStore(ctx.store);
    for (const childId of childIds) {
      const child = ts.containers.findOneBy("container_id", childId);
      if (!child || child.owner_threads_id !== user.threads_id) {
        return { error: invalidParameterError(c, `Carousel child container ${childId} was not found.`) };
      }
      if (!parseBoolean(child.creation_params.is_carousel_item)) {
        return {
          error: invalidParameterError(
            c,
            `Carousel child container ${childId} was not created with is_carousel_item=true.`,
          ),
        };
      }
      if (!["IMAGE", "VIDEO"].includes(child.media_type)) {
        return { error: invalidParameterError(c, "Carousel children must be images or videos.") };
      }
      const status = containerStatus(child, processingMs(ctx));
      if (["PUBLISHED", "ERROR", "EXPIRED"].includes(status)) {
        return {
          error: invalidParameterError(c, `Carousel child container ${childId} cannot be reused or is unavailable.`),
        };
      }
    }
  }

  return { mediaType };
}

function countPublishedSince(ctx: ThreadsApiContext, user: ThreadsUser, reply: boolean): number {
  const cutoff = dayCutoff();
  return getThreadsStore(ctx.store)
    .media.findBy("owner_threads_id", user.threads_id)
    .filter((item) => item.is_reply === reply && !item.deleted && parseTime(item.timestamp) >= cutoff).length;
}

function buildPermalink(username: string, shortcode: string): string {
  return `https://www.threads.com/@${username}/post/${shortcode}`;
}

function publishContainer(ctx: ThreadsApiContext, user: ThreadsUser, container: ThreadsContainer): ThreadsMedia {
  const ts = getThreadsStore(ctx.store);
  const params = container.creation_params;
  const shortcode = randomShortcode();
  const mediaId = nextThreadsId(ctx.store, "media");
  const now = threadsTimestamp();
  const repliedTo = typeof params.reply_to_id === "string" ? findMedia(ctx, params.reply_to_id) : undefined;
  const rootPost = repliedTo ? (repliedTo.root_post_id ?? repliedTo.media_id) : null;
  const quotedPost = typeof params.quote_post_id === "string" ? findMedia(ctx, params.quote_post_id) : undefined;
  const isGhost = parseBoolean(params.is_ghost_post);
  const ghostExpiration = isGhost ? threadsTimestamp(Date.now() + 24 * 60 * 60 * 1000) : null;

  const media = ts.media.insert({
    media_id: mediaId,
    owner_threads_id: user.threads_id,
    username: user.username,
    media_product_type: "THREADS",
    media_type: normalizeMediaTypeForPublish(container.media_type),
    text: typeof params.text === "string" ? params.text : null,
    media_url:
      container.media_type === "IMAGE"
        ? String(params.image_url)
        : container.media_type === "VIDEO"
          ? String(params.video_url)
          : null,
    thumbnail_url:
      container.media_type === "VIDEO"
        ? typeof params.thumbnail_url === "string"
          ? params.thumbnail_url
          : String(params.video_url ?? "")
        : null,
    permalink: buildPermalink(user.username, shortcode),
    shortcode,
    child_media_ids: [],
    is_quote_post: Boolean(quotedPost),
    quoted_post_id: quotedPost?.media_id ?? null,
    reposted_post_id: null,
    alt_text: typeof params.alt_text === "string" ? params.alt_text : null,
    link_attachment_url:
      typeof params.link_attachment === "string"
        ? params.link_attachment
        : typeof params.link_attachment_url === "string"
          ? params.link_attachment_url
          : firstUrl(typeof params.text === "string" ? params.text : null),
    gif_url:
      typeof params.gif_attachment === "string"
        ? params.gif_attachment
        : typeof params.gif_url === "string"
          ? params.gif_url
          : null,
    poll_attachment: (parseJsonValue(params.poll_attachment) as ThreadsMedia["poll_attachment"]) ?? null,
    topic_tag: typeof params.topic_tag === "string" ? params.topic_tag : null,
    is_spoiler_media: parseBoolean(params.is_spoiler_media),
    text_entities: (parseJsonValue(params.text_entities) as ThreadsMedia["text_entities"]) ?? null,
    text_attachment: (parseJsonValue(params.text_attachment) as ThreadsMedia["text_attachment"]) ?? null,
    location_id: typeof params.location_id === "string" ? params.location_id : null,
    timestamp: now,
    root_post_id: rootPost,
    replied_to_id: repliedTo?.media_id ?? null,
    is_reply: Boolean(repliedTo),
    hide_status: "NOT_HUSHED",
    reply_audience: (typeof params.reply_control === "string"
      ? params.reply_control
      : "everyone") as ThreadsReplyControl,
    reply_approval_status:
      repliedTo?.enable_reply_approvals && repliedTo.owner_threads_id !== user.threads_id ? "pending" : "approved",
    enable_reply_approvals: parseBoolean(params.enable_reply_approvals),
    is_ghost_post: isGhost,
    ghost_post_status: isGhost ? "ACTIVE" : null,
    ghost_post_expiration_timestamp: ghostExpiration,
    is_made_with_ai: parseBoolean(params.is_made_with_ai),
    allowlisted_country_codes: splitCommaList(
      typeof params.allowlisted_country_codes === "string" ? params.allowlisted_country_codes : undefined,
    ),
    views: 0,
    likes: 0,
    reposts: 0,
    quotes: 0,
    shares: 0,
    clicks: 0,
    deleted: false,
  });

  if (quotedPost) ts.media.update(quotedPost.id, { quotes: quotedPost.quotes + 1 });

  if (container.media_type === "CAROUSEL") {
    const childIds: string[] = [];
    for (const childContainerId of splitCommaList(params.children)) {
      const childContainer = ts.containers.findOneBy("container_id", childContainerId);
      if (!childContainer) continue;
      const childParams = childContainer.creation_params;
      const childShortcode = randomShortcode();
      const child = ts.media.insert({
        media_id: nextThreadsId(ctx.store, "media"),
        owner_threads_id: user.threads_id,
        username: user.username,
        media_product_type: "THREADS",
        media_type: normalizeMediaTypeForPublish(childContainer.media_type) as ThreadsMedia["media_type"],
        text: typeof childParams.text === "string" ? childParams.text : null,
        media_url:
          childContainer.media_type === "IMAGE" ? String(childParams.image_url) : String(childParams.video_url),
        thumbnail_url: childContainer.media_type === "VIDEO" ? String(childParams.video_url) : null,
        permalink: buildPermalink(user.username, childShortcode),
        shortcode: childShortcode,
        child_media_ids: [],
        is_quote_post: false,
        quoted_post_id: null,
        reposted_post_id: null,
        alt_text: typeof childParams.alt_text === "string" ? childParams.alt_text : null,
        link_attachment_url: null,
        gif_url: null,
        poll_attachment: null,
        topic_tag: null,
        is_spoiler_media: false,
        text_entities: null,
        text_attachment: null,
        location_id: null,
        timestamp: now,
        root_post_id: null,
        replied_to_id: null,
        is_reply: false,
        hide_status: "NOT_HUSHED",
        reply_audience: "everyone",
        reply_approval_status: "approved",
        enable_reply_approvals: false,
        is_ghost_post: false,
        ghost_post_status: null,
        ghost_post_expiration_timestamp: null,
        is_made_with_ai: false,
        allowlisted_country_codes: null,
        views: 0,
        likes: 0,
        reposts: 0,
        quotes: 0,
        shares: 0,
        clicks: 0,
        deleted: false,
      });
      childContainer.published_media_id = child.media_id;
      childContainer.status_override = "PUBLISHED";
      ts.containers.update(childContainer.id, {
        published_media_id: child.media_id,
        status_override: "PUBLISHED",
      });
      childIds.push(child.media_id);
    }
    ts.media.update(media.id, { child_media_ids: childIds });
  }

  container.published_media_id = media.media_id;
  container.status_override = "PUBLISHED";
  ts.containers.update(container.id, { published_media_id: media.media_id, status_override: "PUBLISHED" });

  const payload = {
    app_id: container.creation_params.client_id ?? "threads-app",
    topic: "interaction",
    target_id: user.threads_id,
    time: Math.floor(Date.now() / 1000),
    subscription_id: "local-subscription",
    has_uid_field: false,
    values: {
      field: media.is_reply ? "replies" : "publish",
      value: serializeThreadsMedia(ctx.store, media, undefined, user.threads_id),
    },
  };
  void ctx.webhooks.dispatch(media.is_reply ? "replies" : "publish", undefined, payload, "threads");
  return ts.media.get(media.id)!;
}

async function createContainer(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_content_publish");
  if (result instanceof Response) return result;
  const user = result.user;
  const target = resolveUser(ctx, c.req.param("userId")!, user);
  if (!target) return notFoundError(c);
  if (target.threads_id !== user.threads_id) {
    return metaError(c, 403, "You can only publish for the authenticated Threads user.", {
      type: "OAuthException",
      code: 10,
    });
  }

  const params = await readParams(c);
  if (result.auth.record) params.client_id = result.auth.record.client_id;
  if (typeof params.reply_to_id === "string" && !result.auth.scopes.includes("threads_manage_replies")) {
    return permissionError(c, "threads_manage_replies");
  }
  const validation = validateContainerParams(c, ctx, user, params);
  if (validation.error) return validation.error;

  const now = Date.now();
  const container = getThreadsStore(ctx.store).containers.insert({
    container_id: nextThreadsId(ctx.store, "container"),
    owner_threads_id: user.threads_id,
    media_type: validation.mediaType,
    status_override: null,
    error_message: null,
    creation_params: params,
    child_container_ids: validation.mediaType === "CAROUSEL" ? splitCommaList(params.children) : [],
    published_media_id: null,
    created_ms: now,
    expires_ms: now + 24 * 60 * 60 * 1000,
  });

  if (parseBoolean(params.auto_publish_text)) {
    publishContainer(ctx, user, container);
  }
  return c.json({ id: container.container_id });
}

function rateLimitError(c: Context<AppEnv>, message: string): Response {
  return metaError(c, 429, message, {
    type: "OAuthException",
    code: 4,
  });
}

async function publish(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_content_publish");
  if (result instanceof Response) return result;
  const user = result.user;
  const target = resolveUser(ctx, c.req.param("userId")!, user);
  if (!target) return notFoundError(c);
  if (target.threads_id !== user.threads_id) {
    return metaError(c, 403, "You can only publish for the authenticated Threads user.", {
      type: "OAuthException",
      code: 10,
    });
  }
  const params = await readParams(c);
  const creationId = typeof params.creation_id === "string" ? params.creation_id : "";
  if (!creationId) return invalidParameterError(c, "creation_id is required.");
  const container = getThreadsStore(ctx.store).containers.findOneBy("container_id", creationId);
  if (!container || container.owner_threads_id !== user.threads_id) {
    return invalidParameterError(c, "creation_id must identify a media container owned by the authenticated user.");
  }
  if (container.published_media_id) return c.json({ id: container.published_media_id });
  if (
    typeof container.creation_params.reply_to_id === "string" &&
    !result.auth.scopes.includes("threads_manage_replies")
  ) {
    return permissionError(c, "threads_manage_replies");
  }

  const status = containerStatus(container, processingMs(ctx));
  if (status === "IN_PROGRESS") return invalidParameterError(c, "The media container is still being processed.");
  if (status === "ERROR")
    return invalidParameterError(c, container.error_message ?? "The media container failed to process.");
  if (status === "EXPIRED") return invalidParameterError(c, "The media container has expired.");

  const isReply = typeof container.creation_params.reply_to_id === "string";
  const usage = countPublishedSince(ctx, user, isReply);
  const quota = isReply ? 1000 : 250;
  if (usage >= quota) {
    return rateLimitError(c, isReply ? "Threads reply publishing limit reached." : "Threads publishing limit reached.");
  }

  const media = publishContainer(ctx, user, container);
  return c.json({ id: media.media_id });
}

async function publishingLimit(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_content_publish");
  if (result instanceof Response) return result;
  if (!result.auth.scopes.includes("threads_manage_replies")) return permissionError(c, "threads_manage_replies");
  const target = resolveUser(ctx, c.req.param("userId")!, result.user);
  if (!target) return notFoundError(c);
  if (target.threads_id !== result.user.threads_id) {
    return metaError(c, 403, "You can only inspect your own publishing limit.", { type: "OAuthException", code: 10 });
  }
  const cutoff = dayCutoff();
  const deletes = getDeleteEvents(ctx.store).filter(
    (event) => event.owner_threads_id === target.threads_id && event.at >= cutoff,
  ).length;
  const locationSearches = getLocationSearchEvents(ctx.store).filter(
    (event) => event.user_threads_id === target.threads_id && event.at >= cutoff,
  ).length;
  const all: Record<string, unknown> = {
    quota_usage: countPublishedSince(ctx, target, false),
    config: { quota_total: 250, quota_duration: 86400 },
    reply_quota_usage: countPublishedSince(ctx, target, true),
    reply_config: { quota_total: 1000, quota_duration: 86400 },
    delete_quota_usage: deletes,
    delete_config: { quota_total: 100, quota_duration: 86400 },
    location_search_quota_usage: locationSearches,
    location_search_config: { quota_total: 500, quota_duration: 86400 },
  };
  const allowed = new Set(Object.keys(all));
  const fields = fieldList(c);
  const invalid = requireObjectFields(c, fields, allowed);
  if (invalid) return invalid;
  const selected: Record<string, unknown> = {};
  for (const field of fields ?? ["quota_usage"]) selected[field] = all[field];
  return c.json({ data: [selected] });
}

async function listRepliesForUser(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_read_replies");
  if (result instanceof Response) return result;
  const target = resolveUser(ctx, c.req.param("objectId")!, result.user);
  if (!target) return notFoundError(c);
  if (target.threads_id !== result.user.threads_id) {
    return metaError(c, 403, "You can only retrieve the authenticated user's replies with this endpoint.", {
      type: "OAuthException",
      code: 10,
    });
  }
  let items = getThreadsStore(ctx.store)
    .media.findBy("owner_threads_id", target.threads_id)
    .filter((item) => item.is_reply && !item.deleted && item.reply_approval_status === "approved");
  items = filterSinceUntil(sortNewest(items), (item) => item.timestamp, c);
  return serializePage(c, ctx, items, result.user);
}

async function listMentions(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_manage_mentions");
  if (result instanceof Response) return result;
  const target = resolveUser(ctx, c.req.param("userId")!, result.user);
  if (!target) return notFoundError(c);
  const needle = `@${target.username.toLowerCase()}`;
  let items = getThreadsStore(ctx.store)
    .media.all()
    .filter(
      (item) =>
        visibleMedia(ctx, item) &&
        item.owner_threads_id !== target.threads_id &&
        (item.text ?? "").toLowerCase().includes(needle),
    );
  items = filterSinceUntil(sortNewest(items), (item) => item.timestamp, c);
  return serializePage(c, ctx, items, result.user);
}

async function listGhostPosts(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx);
  if (result instanceof Response) return result;
  const target = resolveUser(ctx, c.req.param("userId")!, result.user);
  if (!target) return notFoundError(c);
  if (target.threads_id !== result.user.threads_id) {
    return metaError(c, 403, "You can only retrieve your own ghost posts.", { type: "OAuthException", code: 10 });
  }
  const items = sortNewest(
    getThreadsStore(ctx.store)
      .media.findBy("owner_threads_id", target.threads_id)
      .filter((item) => item.is_ghost_post && !item.deleted),
  );
  return serializePage(c, ctx, items, result.user);
}

function mediaOr404(c: Context<AppEnv>, ctx: ThreadsApiContext): ThreadsMedia | Response {
  const media = findMedia(ctx, c.req.param("mediaId")!);
  return media ?? notFoundError(c);
}

async function listMediaReplies(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_read_replies");
  if (result instanceof Response) return result;
  const media = findMedia(ctx, c.req.param("objectId")!);
  if (!media) return notFoundError(c);
  const reverse = parseBoolean(c.req.query("reverse"), true);
  const items = getThreadsStore(ctx.store)
    .media.findBy("replied_to_id", media.media_id)
    .filter((item) => !item.deleted && item.reply_approval_status === "approved" && !isHidden(item));
  items.sort((a, b) => compareChronological(a, b, reverse));
  return serializePage(c, ctx, items, result.user);
}

function collectConversation(ctx: ThreadsApiContext, root: ThreadsMedia): ThreadsMedia[] {
  const ts = getThreadsStore(ctx.store);
  const all: ThreadsMedia[] = [];
  const visit = (parent: ThreadsMedia): void => {
    for (const reply of ts.media.findBy("replied_to_id", parent.media_id)) {
      if (reply.deleted) continue;
      all.push(reply);
      visit(reply);
    }
  };
  visit(root);
  return all;
}

async function conversation(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_read_replies");
  if (result instanceof Response) return result;
  const media = mediaOr404(c, ctx);
  if (media instanceof Response) return media;
  const reverse = parseBoolean(c.req.query("reverse"), true);
  const items = collectConversation(ctx, media)
    .filter((item) => item.reply_approval_status === "approved" && !isHidden(item))
    .sort((a, b) => compareChronological(a, b, reverse));
  return serializePage(c, ctx, items, result.user);
}

async function pendingReplies(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_read_replies");
  if (result instanceof Response) return result;
  const media = mediaOr404(c, ctx);
  if (media instanceof Response) return media;
  if (media.owner_threads_id !== result.user.threads_id) {
    return metaError(c, 403, "Only the post owner can retrieve pending replies.", { type: "OAuthException", code: 10 });
  }
  const status = c.req.query("approval_status");
  if (status && !["pending", "ignored"].includes(status)) {
    return invalidParameterError(c, "approval_status must be pending or ignored.");
  }
  const reverse = parseBoolean(c.req.query("reverse"), true);
  const items = collectConversation(ctx, media)
    .filter((item) => item.reply_approval_status === "pending" || item.reply_approval_status === "ignored")
    .filter((item) => !status || item.reply_approval_status === status)
    .sort((a, b) => compareChronological(a, b, reverse));
  return serializePage(c, ctx, items, result.user);
}

async function manageReply(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_manage_replies");
  if (result instanceof Response) return result;
  const reply = mediaOr404(c, ctx);
  if (reply instanceof Response) return reply;
  if (!reply.is_reply || !reply.replied_to_id)
    return invalidParameterError(c, "manage_reply requires a Threads reply ID.");
  const parent = findMedia(ctx, reply.replied_to_id);
  if (!parent) return notFoundError(c);
  if (parent.owner_threads_id !== result.user.threads_id) {
    return metaError(c, 403, "Only the parent post owner can hide or unhide this reply.", {
      type: "OAuthException",
      code: 10,
    });
  }
  const params = await readParams(c);
  if (params.hide === undefined) return invalidParameterError(c, "hide is required.");
  const hide = parseBoolean(params.hide);
  const ts = getThreadsStore(ctx.store);
  const updateTree = (item: ThreadsMedia): void => {
    ts.media.update(item.id, { hide_status: hide ? "HIDDEN" : "UNHUSHED" });
    for (const child of ts.media.findBy("replied_to_id", item.media_id)) updateTree(child);
  };
  updateTree(reply);
  return c.json({ success: true });
}

async function managePendingReply(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_manage_replies");
  if (result instanceof Response) return result;
  const reply = mediaOr404(c, ctx);
  if (reply instanceof Response) return reply;
  if (!reply.is_reply || !reply.replied_to_id)
    return invalidParameterError(c, "manage_pending_reply requires a Threads reply ID.");
  const parent = findMedia(ctx, reply.replied_to_id);
  if (!parent) return notFoundError(c);
  if (parent.owner_threads_id !== result.user.threads_id) {
    return metaError(c, 403, "Only the parent post owner can manage pending replies.", {
      type: "OAuthException",
      code: 10,
    });
  }
  const params = await readParams(c);
  if (params.approve === undefined) return invalidParameterError(c, "approve is required.");
  getThreadsStore(ctx.store).media.update(reply.id, {
    reply_approval_status: parseBoolean(params.approve) ? "approved" : "ignored",
  });
  return c.json({ success: true });
}

async function repost(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_content_publish");
  if (result instanceof Response) return result;
  const source = mediaOr404(c, ctx);
  if (source instanceof Response) return source;
  if (countPublishedSince(ctx, result.user, false) >= 250)
    return rateLimitError(c, "Threads publishing limit reached.");

  const ts = getThreadsStore(ctx.store);
  const shortcode = randomShortcode();
  const media = ts.media.insert({
    media_id: nextThreadsId(ctx.store, "media"),
    owner_threads_id: result.user.threads_id,
    username: result.user.username,
    media_product_type: "THREADS",
    media_type: "REPOST_FACADE",
    text: null,
    media_url: null,
    thumbnail_url: null,
    permalink: buildPermalink(result.user.username, shortcode),
    shortcode,
    child_media_ids: [],
    is_quote_post: false,
    quoted_post_id: null,
    reposted_post_id: source.media_id,
    alt_text: null,
    link_attachment_url: null,
    gif_url: null,
    poll_attachment: null,
    topic_tag: null,
    is_spoiler_media: false,
    text_entities: null,
    text_attachment: null,
    location_id: null,
    timestamp: threadsTimestamp(),
    root_post_id: null,
    replied_to_id: null,
    is_reply: false,
    hide_status: "NOT_HUSHED",
    reply_audience: "everyone",
    reply_approval_status: "approved",
    enable_reply_approvals: false,
    is_ghost_post: false,
    ghost_post_status: null,
    ghost_post_expiration_timestamp: null,
    is_made_with_ai: false,
    allowlisted_country_codes: null,
    views: 0,
    likes: 0,
    reposts: 0,
    quotes: 0,
    shares: 0,
    clicks: 0,
    deleted: false,
  });
  ts.media.update(source.id, { reposts: source.reposts + 1 });
  return c.json({ id: media.media_id });
}

async function deleteMedia(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_delete");
  if (result instanceof Response) return result;
  const media = mediaOr404(c, ctx);
  if (media instanceof Response) return media;
  if (media.owner_threads_id !== result.user.threads_id) {
    return metaError(c, 403, "You can only delete Threads posts created by the authenticated user.", {
      type: "OAuthException",
      code: 10,
    });
  }
  const cutoff = dayCutoff();
  const events = getDeleteEvents(ctx.store).filter(
    (event) => event.owner_threads_id === result.user.threads_id && event.at >= cutoff,
  );
  if (events.length >= 100) return rateLimitError(c, "Threads delete limit reached.");
  events.push({ owner_threads_id: result.user.threads_id, at: Date.now() });
  ctx.store.setData("threads.deleteEvents", events);
  getThreadsStore(ctx.store).media.update(media.id, { deleted: true });

  const payload = {
    app_id: result.auth.record?.client_id ?? "threads-app",
    topic: "moderate",
    target_id: media.media_id,
    time: Math.floor(Date.now() / 1000),
    subscription_id: "local-subscription",
    has_uid_field: false,
    values: {
      field: "delete",
      value: {
        id: media.media_id,
        deleted_at: new Date().toISOString(),
      },
    },
  };
  void ctx.webhooks.dispatch("delete", undefined, payload, "threads");
  return c.json({ success: true, deleted_id: media.media_id });
}

function recordProfileLookup(c: Context<AppEnv>, ctx: ThreadsApiContext, user: ThreadsUser): Response | null {
  const cutoff = dayCutoff();
  const events = getProfileLookupEvents(ctx.store).filter(
    (event) => event.user_threads_id === user.threads_id && event.at >= cutoff,
  );
  if (events.length >= 1000) return rateLimitError(c, "Threads profile discovery limit reached.");
  events.push({ user_threads_id: user.threads_id, at: Date.now() });
  ctx.store.setData("threads.profileLookupEvents", events);
  return null;
}

function profileDiscoveryCounts(ctx: ThreadsApiContext, user: ThreadsUser): Record<string, number> {
  const ts = getThreadsStore(ctx.store);
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const posts = ts.media
    .findBy("owner_threads_id", user.threads_id)
    .filter((item) => !item.deleted && !item.is_reply && parseTime(item.timestamp) >= weekAgo);
  return {
    follower_count: user.followers_count,
    likes_count: posts.reduce((sum, item) => sum + item.likes, 0),
    quotes_count: posts.reduce((sum, item) => sum + item.quotes, 0),
    replies_count: posts.reduce(
      (sum, item) => sum + ts.media.findBy("replied_to_id", item.media_id).filter((reply) => !reply.deleted).length,
      0,
    ),
    reposts_count: posts.reduce((sum, item) => sum + item.reposts, 0),
    views_count: posts.reduce((sum, item) => sum + item.views, 0),
  };
}

async function profileLookup(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_profile_discovery");
  if (result instanceof Response) return result;
  const limited = recordProfileLookup(c, ctx, result.user);
  if (limited) return limited;
  const username = c.req.query("username")?.replace(/^@/, "");
  if (!username) return invalidParameterError(c, "username is required.");
  const user = getThreadsStore(ctx.store).users.findOneBy("username", username);
  if (!user || user.is_private || user.followers_count < 100)
    return notFoundError(c, "The Threads profile was not found.");
  return c.json({
    username: user.username,
    name: user.name,
    profile_picture_url: user.threads_profile_picture_url,
    biography: user.threads_biography,
    is_verified: user.is_verified,
    ...profileDiscoveryCounts(ctx, user),
  });
}

async function profilePosts(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_profile_discovery");
  if (result instanceof Response) return result;
  const limited = recordProfileLookup(c, ctx, result.user);
  if (limited) return limited;
  const username = c.req.query("username")?.replace(/^@/, "");
  if (!username) return invalidParameterError(c, "username is required.");
  const user = getThreadsStore(ctx.store).users.findOneBy("username", username);
  if (!user || user.is_private || user.followers_count < 100)
    return notFoundError(c, "The Threads profile was not found.");
  const childIds = carouselChildIds(ctx);
  let items = getThreadsStore(ctx.store)
    .media.findBy("owner_threads_id", user.threads_id)
    .filter((item) => visibleMedia(ctx, item) && !item.is_reply && !childIds.has(item.media_id));
  items = filterSinceUntil(sortNewest(items), (item) => item.timestamp, c);
  return serializePage(c, ctx, items, result.user);
}

function validateSearchDates(c: Context<AppEnv>): Response | null {
  const since = parseThreadsDate(c.req.query("since"));
  const until = parseThreadsDate(c.req.query("until"));
  if (c.req.query("since") !== undefined && since === undefined)
    return invalidParameterError(c, "since is not a valid datetime.");
  if (c.req.query("until") !== undefined && until === undefined)
    return invalidParameterError(c, "until is not a valid datetime.");
  if (since !== undefined && since < 1688540400000)
    return invalidParameterError(c, "since must be on or after the Threads launch timestamp.");
  if (since !== undefined && until !== undefined && since >= until)
    return invalidParameterError(c, "since must be before until.");
  if (until !== undefined && until > Date.now())
    return invalidParameterError(c, "until must be no later than the current time.");
  return null;
}

async function keywordSearch(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_keyword_search");
  if (result instanceof Response) return result;
  const query = c.req.query("q") ?? "";
  if (!query.trim()) return invalidParameterError(c, "q is required.");
  const searchType = c.req.query("search_type") ?? "TOP";
  const searchMode = c.req.query("search_mode") ?? "KEYWORD";
  const mediaType = c.req.query("media_type");
  if (!["TOP", "RECENT"].includes(searchType)) return invalidParameterError(c, "search_type must be TOP or RECENT.");
  if (!["KEYWORD", "TAG"].includes(searchMode)) return invalidParameterError(c, "search_mode must be KEYWORD or TAG.");
  if (mediaType && !["TEXT", "IMAGE", "VIDEO"].includes(mediaType)) {
    return invalidParameterError(c, "media_type must be TEXT, IMAGE, or VIDEO.");
  }
  const dateError = validateSearchDates(c);
  if (dateError) return dateError;

  const cutoff = dayCutoff();
  const events = getKeywordSearchEvents(ctx.store).filter(
    (event) => event.user_threads_id === result.user.threads_id && event.at >= cutoff,
  );
  if (events.length >= 2200) return rateLimitError(c, "Threads keyword search limit reached.");
  events.push({ user_threads_id: result.user.threads_id, at: Date.now() });
  ctx.store.setData("threads.keywordSearchEvents", events);
  updateMentionedKeywords(result.user, query);

  const normalized = query.trim().toLowerCase().replace(/^#/, "");
  let items = getThreadsStore(ctx.store)
    .media.all()
    .filter((item) => visibleMedia(ctx, item) && item.reply_approval_status === "approved" && !isHidden(item));
  const author = c.req.query("author_username");
  if (author) items = items.filter((item) => item.username === author.replace(/^@/, ""));
  if (mediaType) {
    const expected = mediaType === "TEXT" ? "TEXT_POST" : mediaType;
    items = items.filter((item) => item.media_type === expected);
  }
  if (searchMode === "TAG") {
    items = items.filter(
      (item) =>
        item.topic_tag?.toLowerCase() === normalized || (item.text ?? "").toLowerCase().includes(`#${normalized}`),
    );
  } else {
    items = items.filter(
      (item) =>
        (item.text ?? "").toLowerCase().includes(normalized) || item.topic_tag?.toLowerCase().includes(normalized),
    );
  }
  items = filterSinceUntil(items, (item) => item.timestamp, c);
  items.sort((a, b) => {
    if (searchType === "RECENT") return parseTime(b.timestamp) - parseTime(a.timestamp);
    return (
      b.likes + b.reposts + b.views - (a.likes + a.reposts + a.views) || parseTime(b.timestamp) - parseTime(a.timestamp)
    );
  });
  const response = serializePage(c, ctx, items, result.user, new Set(["owner"]));
  if (!items.length) {
    events.pop();
    ctx.store.setData("threads.keywordSearchEvents", events);
  }
  return response;
}

async function locationSearch(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx);
  if (result instanceof Response) return result;
  const query = c.req.query("q")?.toLowerCase();
  const latitude = c.req.query("latitude");
  const longitude = c.req.query("longitude");
  if (!query && (latitude === undefined || longitude === undefined)) {
    return invalidParameterError(c, "Provide q, or both latitude and longitude.");
  }
  if ((latitude === undefined) !== (longitude === undefined)) {
    return invalidParameterError(c, "latitude and longitude must be used together.");
  }
  const cutoff = dayCutoff();
  const events = getLocationSearchEvents(ctx.store).filter(
    (event) => event.user_threads_id === result.user.threads_id && event.at >= cutoff,
  );
  if (events.length >= 500) return rateLimitError(c, "Threads location search limit reached.");
  events.push({ user_threads_id: result.user.threads_id, at: Date.now() });
  ctx.store.setData("threads.locationSearchEvents", events);

  let locations = getThreadsStore(ctx.store).locations.all();
  if (query) {
    locations = locations.filter((location) =>
      [location.name, location.address, location.city, location.country]
        .filter(Boolean)
        .some((part) => part!.toLowerCase().includes(query)),
    );
  }
  if (latitude !== undefined && longitude !== undefined) {
    const lat = Number(latitude);
    const lon = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon))
      return invalidParameterError(c, "latitude and longitude must be numeric.");
    locations = [...locations].sort((a, b) => {
      const da =
        a.latitude === null || a.longitude === null
          ? Number.MAX_VALUE
          : Math.hypot(a.latitude - lat, a.longitude - lon);
      const db =
        b.latitude === null || b.longitude === null
          ? Number.MAX_VALUE
          : Math.hypot(b.latitude - lat, b.longitude - lon);
      return da - db;
    });
  }
  const fields = fieldList(c);
  const invalid = requireObjectFields(
    c,
    fields,
    new Set(["name", "address", "city", "country", "latitude", "longitude", "postal_code"]),
  );
  if (invalid) return invalid;
  const limit = Math.max(0, Math.min(100, parseInteger(c.req.query("limit"), 25)));
  return c.json({ data: locations.slice(0, limit).map((location) => serializeThreadsLocation(location, fields)) });
}

const MEDIA_INSIGHTS: Record<string, { title: string; description: string; key: keyof ThreadsMedia }> = {
  views: { title: "Views", description: "The number of times your post was played or displayed.", key: "views" },
  likes: { title: "Likes", description: "The number of likes on your post.", key: "likes" },
  replies: { title: "Replies", description: "The number of replies on your post.", key: "id" },
  reposts: { title: "Reposts", description: "The number of times the post was reposted.", key: "reposts" },
  quotes: { title: "Quotes", description: "The number of times the post was quoted.", key: "quotes" },
  shares: { title: "Shares", description: "The number of shares of your Threads posts.", key: "shares" },
};

async function mediaInsights(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_manage_insights");
  if (result instanceof Response) return result;
  const media = mediaOr404(c, ctx);
  if (media instanceof Response) return media;
  if (media.owner_threads_id !== result.user.threads_id) {
    return metaError(c, 403, "You can only retrieve insights for your own media.", {
      type: "OAuthException",
      code: 10,
    });
  }
  const metricParam = c.req.query("metric") ?? "";
  const metrics = splitCommaList(metricParam);
  if (!metrics.length) return invalidParameterError(c, "metric is required.");
  const invalid = metrics.find((metric) => !MEDIA_INSIGHTS[metric]);
  if (invalid) return invalidParameterError(c, `Invalid metric: ${invalid}`);
  if (media.media_type === "REPOST_FACADE") return c.json({ data: [] });

  return c.json({
    data: metrics.map((metric) => {
      const descriptor = MEDIA_INSIGHTS[metric];
      const value =
        metric === "replies"
          ? getThreadsStore(ctx.store)
              .media.findBy("replied_to_id", media.media_id)
              .filter((item) => !item.deleted).length
          : Number(media[descriptor.key] ?? 0);
      return {
        name: metric,
        period: "lifetime",
        values: [{ value }],
        title: descriptor.title,
        description: descriptor.description,
        id: `${media.media_id}/insights/${metric}/lifetime`,
      };
    }),
  });
}

async function userInsights(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "threads_manage_insights");
  if (result instanceof Response) return result;
  const target = resolveUser(ctx, c.req.param("userId")!, result.user);
  if (!target) return notFoundError(c);
  if (target.threads_id !== result.user.threads_id) {
    return metaError(c, 403, "You can only retrieve insights for your own profile.", {
      type: "OAuthException",
      code: 10,
    });
  }
  const metrics = splitCommaList(c.req.query("metric"));
  if (!metrics.length) return invalidParameterError(c, "metric is required.");
  const valid = new Set([
    "views",
    "likes",
    "replies",
    "reposts",
    "quotes",
    "clicks",
    "followers_count",
    "follower_demographics",
  ]);
  const invalidMetric = metrics.find((metric) => !valid.has(metric));
  if (invalidMetric) return invalidParameterError(c, `Invalid metric: ${invalidMetric}`);
  const since = parseThreadsDate(c.req.query("since"));
  if (since !== undefined && since < 1712991600000)
    return invalidParameterError(c, "since cannot be before April 13, 2024.");

  const owned = getThreadsStore(ctx.store)
    .media.findBy("owner_threads_id", target.threads_id)
    .filter((item) => !item.deleted);
  const totals: Record<string, number> = {
    views: owned.reduce((sum, item) => sum + item.views, 0),
    likes: owned.reduce((sum, item) => sum + item.likes, 0),
    replies: owned.reduce(
      (sum, item) => sum + getThreadsStore(ctx.store).media.findBy("replied_to_id", item.media_id).length,
      0,
    ),
    reposts: owned.reduce((sum, item) => sum + item.reposts, 0),
    quotes: owned.reduce((sum, item) => sum + item.quotes, 0),
    clicks: owned.reduce((sum, item) => sum + item.clicks, 0),
    followers_count: target.followers_count,
  };

  const breakdown = c.req.query("breakdown");
  if (breakdown && !["country", "city", "age", "gender"].includes(breakdown)) {
    return invalidParameterError(c, "breakdown must be country, city, age, or gender.");
  }
  const data = metrics.map((metric) => {
    if (metric === "follower_demographics") {
      if (target.followers_count < 100) {
        return {
          name: metric,
          period: "lifetime",
          total_value: { value: {} },
          title: metric,
          description: "The demographic characteristics of followers.",
          id: `${target.threads_id}/insights/${metric}/lifetime`,
        };
      }
      const dimension = breakdown ?? "country";
      const value =
        dimension === "gender"
          ? { F: 52, M: 46, U: 2 }
          : dimension === "age"
            ? { "18-24": 31, "25-34": 42, "35-44": 17, "45+": 10 }
            : dimension === "city"
              ? { "Ho Chi Minh City, VN": 35, "Hanoi, VN": 21 }
              : { VN: 61, US: 19, JP: 8 };
      return {
        name: metric,
        period: "lifetime",
        total_value: { value },
        title: metric,
        description: "The demographic characteristics of followers.",
        id: `${target.threads_id}/insights/${metric}/lifetime`,
      };
    }
    if (metric === "clicks") {
      return {
        name: metric,
        period: "day",
        link_total_values: totals.clicks ? [{ value: totals.clicks, link_url: "https://example.com/" }] : [],
        title: "clicks",
        description: "The number of times users clicked on a link.",
        id: `${target.threads_id}/insights/clicks/day`,
      };
    }
    if (metric === "views") {
      return {
        name: metric,
        period: "day",
        values: [{ value: totals.views, end_time: threadsTimestamp() }],
        title: "views",
        description: "The number of times your profile was viewed.",
        id: `${target.threads_id}/insights/views/day`,
      };
    }
    return {
      name: metric,
      period: "lifetime",
      total_value: { value: totals[metric] ?? 0 },
      title: metric,
      description: `The number of ${metric} on your posts.`,
      id: `${target.threads_id}/insights/${metric}/lifetime`,
    };
  });

  return c.json({ data });
}

async function oembed(c: Context<AppEnv>, ctx: ThreadsApiContext): Promise<Response> {
  const auth = resolveThreadsAuth(c, ctx.store);
  if (auth instanceof Response) return auth;
  const rawUrl = c.req.query("url");
  if (!rawUrl) return invalidParameterError(c, "url is required.");
  const maxWidth = parseInteger(c.req.query("maxwidth"), 658);
  if (maxWidth < 320 || maxWidth > 658) return invalidParameterError(c, "maxwidth must be between 320 and 658.");
  const theme = c.req.query("theme") ?? "light";
  if (!["light", "dark", "auto"].includes(theme))
    return invalidParameterError(c, "theme must be light, dark, or auto.");

  let subject: string;
  let title: string;
  const postMatch = /@([^/]+)\/post\/([^/?#]+)/.exec(rawUrl) ?? /\/t\/([^/?#]+)/.exec(rawUrl);
  if (postMatch) {
    const shortcode = postMatch[postMatch.length - 1]!;
    const media = getThreadsStore(ctx.store).media.findOneBy("shortcode", shortcode);
    if (!media || media.deleted) return notFoundError(c, "The Threads post was not found.");
    subject = media.permalink;
    title = media.text ?? `Threads post by @${media.username}`;
  } else {
    const profileMatch = /@([^/?#]+)/.exec(rawUrl);
    if (!profileMatch) return invalidParameterError(c, "url is not a supported Threads post or profile URL.");
    const user = getThreadsStore(ctx.store).users.findOneBy("username", profileMatch[1]!);
    if (!user) return notFoundError(c, "The Threads profile was not found.");
    subject = `https://www.threads.com/@${user.username}`;
    title = `@${user.username} on Threads`;
  }

  const html = `<blockquote class="threads-embed" data-theme="${theme}"><a href="${subject}">${title.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</a></blockquote><script async src="https://www.threads.com/embed.js"></script>`;
  return c.json({
    html,
    provider_name: "Threads",
    provider_url: "https://www.threads.com/",
    type: "rich",
    version: "1.0",
    width: maxWidth,
  });
}

export function apiRoutes(ctx: ThreadsApiContext): void {
  route(ctx, "GET", "/profile_lookup", (c) => profileLookup(c, ctx));
  route(ctx, "GET", "/profile_posts", (c) => profilePosts(c, ctx));
  route(ctx, "GET", "/keyword_search", (c) => keywordSearch(c, ctx));
  route(ctx, "GET", "/location_search", (c) => locationSearch(c, ctx));
  route(ctx, "GET", "/oembed", (c) => oembed(c, ctx));

  route(ctx, "GET", "/:objectId", (c) => getObject(c, ctx));
  route(ctx, "GET", "/:userId/threads", (c) => listUserThreads(c, ctx));
  route(ctx, "POST", "/:userId/threads", (c) => createContainer(c, ctx));
  route(ctx, "POST", "/:userId/threads_publish", (c) => publish(c, ctx));
  route(ctx, "GET", "/:userId/threads_publishing_limit", (c) => publishingLimit(c, ctx));
  route(ctx, "GET", "/:objectId/replies", async (c) => {
    const objectId = c.req.param("objectId")!;
    if (objectId === "me" || getThreadsStore(ctx.store).users.findOneBy("threads_id", objectId)) {
      return listRepliesForUser(c, ctx);
    }
    return listMediaReplies(c, ctx);
  });
  route(ctx, "GET", "/:userId/mentions", (c) => listMentions(c, ctx));
  route(ctx, "GET", "/:userId/ghost_posts", (c) => listGhostPosts(c, ctx));
  route(ctx, "GET", "/:userId/threads_insights", (c) => userInsights(c, ctx));

  route(ctx, "GET", "/:mediaId/conversation", (c) => conversation(c, ctx));
  route(ctx, "GET", "/:mediaId/pending_replies", (c) => pendingReplies(c, ctx));
  route(ctx, "POST", "/:mediaId/manage_reply", (c) => manageReply(c, ctx));
  route(ctx, "POST", "/:mediaId/manage_pending_reply", (c) => managePendingReply(c, ctx));
  route(ctx, "POST", "/:mediaId/repost", (c) => repost(c, ctx));
  route(ctx, "DELETE", "/:mediaId", (c) => deleteMedia(c, ctx));
  route(ctx, "GET", "/:mediaId/insights", (c) => mediaInsights(c, ctx));
}
