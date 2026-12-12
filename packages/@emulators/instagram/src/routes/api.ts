import type { Context, Hono, AppEnv, Store, TokenMap, WebhookDispatcher } from "@emulators/core";
import type {
  InstagramComment,
  InstagramContainer,
  InstagramHashtag,
  InstagramMedia,
  InstagramMediaType,
  InstagramSeedConfig,
  InstagramUser,
} from "../entities.js";
import { requireInstagramUser } from "../auth.js";
import {
  containerStatus,
  filterSinceUntil,
  hashtagsInText,
  invalidParameterError,
  isHttpUrl,
  mediaProductTypeForContainer,
  metaError,
  normalizeMediaTypeForPublish,
  notFoundError,
  paginateMeta,
  parseBoolean,
  parseFields,
  parseInteger,
  parseJsonValue,
  permissionError,
  randomShortcode,
  readParams,
  serializeInstagramComment,
  serializeInstagramHashtag,
  serializeInstagramMedia,
  serializeInstagramUser,
  splitCommaList,
  instagramTimestamp,
  utf8ByteLength,
} from "../helpers.js";
import { getHashtagSearchEvents, getInstagramStore, nextInstagramId } from "../store.js";

export interface InstagramApiContext {
  app: Hono<AppEnv>;
  store: Store;
  webhooks: WebhookDispatcher;
  baseUrl: string;
  tokenMap?: TokenMap;
  config: InstagramSeedConfig;
}

type Handler = (c: Context<AppEnv>) => Response | Promise<Response>;

const VERSION_PREFIXES = ["", "/v27.0", "/v26.0", "/v25.0", "/v24.0", "/v23.0", "/v22.0", "/v21.0"];

function route(ctx: InstagramApiContext, method: "GET" | "POST" | "DELETE", path: string, handler: Handler): void {
  for (const prefix of VERSION_PREFIXES) ctx.app.on(method, `${prefix}${path}`, handler);
}

function dayCutoff(): number {
  return Date.now() - 24 * 60 * 60 * 1000;
}

function weekCutoff(): number {
  return Date.now() - 7 * 24 * 60 * 60 * 1000;
}

function processingMs(ctx: InstagramApiContext): number {
  return ctx.store.getData<number>("instagram.publishProcessingMs") ?? ctx.config.publish_processing_ms ?? 0;
}

function parseTime(value: string): number {
  return Date.parse(value.replace("+0000", "Z"));
}

function fieldList(c: Context<AppEnv>): string[] | undefined {
  return parseFields(c.req.query("fields"));
}

function invalidBooleanValue(value: unknown): boolean {
  if (value === undefined || typeof value === "boolean") return false;
  if (typeof value !== "string") return true;
  return !["true", "false", "1", "0", "yes", "no"].includes(value.trim().toLowerCase());
}

function stringListParam(value: unknown): string[] {
  const parsed = parseJsonValue(value);
  if (Array.isArray(parsed)) return parsed.map((item) => String(item)).filter(Boolean);
  return splitCommaList(value);
}

function normalizeUsername(value: unknown): string[] {
  return stringListParam(value)
    .map((item) => item.replace(/^@/, "").toLowerCase())
    .filter(Boolean);
}

function authUserOrResponse(
  c: Context<AppEnv>,
  ctx: InstagramApiContext,
  scope?: "basic" | "publish" | "comments" | "insights" | "messages",
) {
  return requireInstagramUser(c, ctx.store, scope);
}

function findUser(ctx: InstagramApiContext, value: string, authenticated?: InstagramUser): InstagramUser | undefined {
  if (value === "me") return authenticated;
  return getInstagramStore(ctx.store).users.findOneBy("instagram_id", value);
}

function findUserByUsername(ctx: InstagramApiContext, username: string): InstagramUser | undefined {
  return getInstagramStore(ctx.store).users.findOneBy("username", username.replace(/^@/, "").toLowerCase());
}

function findMedia(ctx: InstagramApiContext, id: string): InstagramMedia | undefined {
  const ts = getInstagramStore(ctx.store);
  const media =
    ts.media.findOneBy("media_id", id) ?? ts.media.findOneBy("legacy_instagram_media_id" as never, id as never);
  return media && !media.deleted ? media : undefined;
}

function findComment(ctx: InstagramApiContext, id: string): InstagramComment | undefined {
  const ts = getInstagramStore(ctx.store);
  return (
    ts.comments.findOneBy("comment_id", id) ??
    ts.comments.findOneBy("legacy_instagram_comment_id" as never, id as never)
  );
}

function findContainer(ctx: InstagramApiContext, id: string): InstagramContainer | undefined {
  return getInstagramStore(ctx.store).containers.findOneBy("container_id", id);
}

function findHashtag(ctx: InstagramApiContext, id: string): InstagramHashtag | undefined {
  return getInstagramStore(ctx.store).hashtags.findOneBy("hashtag_id", id);
}

type ResolvedObject =
  | { kind: "user"; user: InstagramUser }
  | { kind: "media"; media: InstagramMedia }
  | { kind: "container"; container: InstagramContainer }
  | { kind: "comment"; comment: InstagramComment }
  | { kind: "hashtag"; hashtag: InstagramHashtag };

function resolveObject(ctx: InstagramApiContext, id: string, authenticated: InstagramUser): ResolvedObject | undefined {
  const user = findUser(ctx, id, authenticated);
  if (user) return { kind: "user", user };
  const media = findMedia(ctx, id);
  if (media) return { kind: "media", media };
  const container = findContainer(ctx, id);
  if (container) return { kind: "container", container };
  const comment = findComment(ctx, id);
  if (comment) return { kind: "comment", comment };
  const hashtag = findHashtag(ctx, id);
  if (hashtag) return { kind: "hashtag", hashtag };
  return undefined;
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
  "user_id",
  "name",
  "biography",
  "website",
  "profile_picture_url",
  "followers_count",
  "follows_count",
  "media_count",
  "account_type",
  "has_profile_pic",
  "is_published",
  "legacy_instagram_user_id",
]);

const MEDIA_FIELDS = new Set([
  "caption",
  "comments_count",
  "like_count",
  "media_type",
  "media_product_type",
  "media_url",
  "permalink",
  "shortcode",
  "thumbnail_url",
  "timestamp",
  "owner",
  "username",
  "is_comment_enabled",
  "is_shared_to_feed",
  "alt_text",
  "children",
  "legacy_instagram_media_id",
  "location_id",
  "tagged_usernames",
  "collaborators",
  "user_tags",
  "product_tags",
  "audio_name",
  "is_ai_generated",
  "copyright_check_status",
  "boost_eligible",
]);

const COMMENT_FIELDS = new Set([
  "from",
  "hidden",
  "like_count",
  "legacy_instagram_comment_id",
  "media",
  "parent_id",
  "replies",
  "text",
  "timestamp",
  "user",
  "username",
]);

const CONTAINER_FIELDS = new Set(["copyright_check_status", "status", "status_code"]);
const HASHTAG_FIELDS = new Set(["name"]);

function serializeContainer(
  container: InstagramContainer,
  ctx: InstagramApiContext,
  fields?: string[],
): Record<string, unknown> {
  const status = containerStatus(container, processingMs(ctx));
  const all: Record<string, unknown> = {
    id: container.container_id,
    status_code: status,
    status: status === "ERROR" ? (container.error_message ?? "ERROR") : undefined,
    copyright_check_status: {
      matches_found: false,
      status: status === "FINISHED" || status === "PUBLISHED" ? "completed" : "in_progress",
    },
  };
  const names = fields ?? ["id", "status_code"];
  const out: Record<string, unknown> = {};
  for (const name of names) {
    if (name === "id" || Object.hasOwn(all, name)) {
      const value = all[name];
      if (value !== undefined) out[name] = value;
    }
  }
  out.id = container.container_id;
  return out;
}

function newestFirst<T extends { timestamp?: string; created_ms?: number; id: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const aTime = a.timestamp ? parseTime(a.timestamp) : (a.created_ms ?? 0);
    const bTime = b.timestamp ? parseTime(b.timestamp) : (b.created_ms ?? 0);
    if (aTime !== bTime) return bTime - aTime;
    return b.id - a.id;
  });
}

function syncUserMediaCount(ctx: InstagramApiContext, user: InstagramUser): void {
  const ts = getInstagramStore(ctx.store);
  const count = ts.media
    .findBy("owner_instagram_id", user.instagram_id)
    .filter((media) => !media.deleted && !media.is_carousel_item).length;
  ts.users.update(user.id, { media_count: count });
}

function rateLimitError(c: Context<AppEnv>, message: string): Response {
  return metaError(c, 400, message, { type: "OAuthException", code: 4 });
}

function ensureTargetUser(c: Context<AppEnv>, target: InstagramUser, actor: InstagramUser): Response | null {
  if (target.instagram_id !== actor.instagram_id) {
    return permissionError(c, "a user access token for this Instagram professional account");
  }
  return null;
}

function dispatchCommentWebhook(ctx: InstagramApiContext, comment: InstagramComment): void {
  const ts = getInstagramStore(ctx.store);
  const media = ts.media.findOneBy("media_id", comment.media_id);
  const payload = [
    {
      object: "instagram",
      entry: [
        {
          id: media?.owner_instagram_id ?? "",
          time: Math.floor(Date.now() / 1000),
          field: "comments",
          value: {
            id: comment.comment_id,
            from: {
              id: comment.author_instagram_id ?? comment.username,
              username: comment.username,
            },
            text: comment.text,
            media: media
              ? {
                  id: media.media_id,
                  media_product_type: media.media_product_type,
                }
              : undefined,
          },
        },
      ],
    },
  ];
  void ctx.webhooks.dispatch("comments", undefined, payload, "instagram");
}

function paginatedOrError<T>(
  c: Context<AppEnv>,
  items: T[],
  defaultLimit = 25,
  maxLimit = 100,
): { data: T[]; paging: Record<string, unknown> } | Response {
  try {
    return paginateMeta(items, c, { defaultLimit, maxLimit });
  } catch (error) {
    return invalidParameterError(c, error instanceof Error ? error.message : "Invalid cursor.");
  }
}

async function objectGet(c: Context<AppEnv>, ctx: InstagramApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "basic");
  if (result instanceof Response) return result;
  const objectId = c.req.param("objectId")!;
  const resolved = resolveObject(ctx, objectId, result.user);
  if (!resolved) return notFoundError(c);
  const fields = fieldList(c);

  if (resolved.kind === "user") {
    const invalid = requireObjectFields(c, fields, USER_FIELDS);
    if (invalid) return invalid;
    return c.json(serializeInstagramUser(resolved.user, fields));
  }
  if (resolved.kind === "media") {
    const invalid = requireObjectFields(c, fields, MEDIA_FIELDS);
    if (invalid) return invalid;
    return c.json(serializeInstagramMedia(ctx.store, resolved.media, fields));
  }
  if (resolved.kind === "container") {
    const invalid = requireObjectFields(c, fields, CONTAINER_FIELDS);
    if (invalid) return invalid;
    return c.json(serializeContainer(resolved.container, ctx, fields));
  }
  if (resolved.kind === "comment") {
    const commentAuth = authUserOrResponse(c, ctx, "comments");
    if (commentAuth instanceof Response) return commentAuth;
    const invalid = requireObjectFields(c, fields, COMMENT_FIELDS);
    if (invalid) return invalid;
    return c.json(serializeInstagramComment(ctx.store, resolved.comment, fields));
  }
  const invalid = requireObjectFields(c, fields, HASHTAG_FIELDS);
  if (invalid) return invalid;
  return c.json(serializeInstagramHashtag(resolved.hashtag, fields));
}

function serializeMediaPage(
  ctx: InstagramApiContext,
  c: Context<AppEnv>,
  media: InstagramMedia[],
  defaultLimit = 25,
  maxLimit = 100,
): Response {
  const fields = fieldList(c);
  const invalid = requireObjectFields(c, fields, MEDIA_FIELDS);
  if (invalid) return invalid;
  const page = paginatedOrError(c, media, defaultLimit, maxLimit);
  if (page instanceof Response) return page;
  return c.json({
    data: page.data.map((item) => serializeInstagramMedia(ctx.store, item, fields)),
    paging: page.paging,
  });
}

function serializeCommentPage(ctx: InstagramApiContext, c: Context<AppEnv>, comments: InstagramComment[]): Response {
  const fields = fieldList(c);
  const invalid = requireObjectFields(c, fields, COMMENT_FIELDS);
  if (invalid) return invalid;
  const page = paginatedOrError(c, comments, 50, 50);
  if (page instanceof Response) return page;
  return c.json({
    data: page.data.map((item) => serializeInstagramComment(ctx.store, item, fields)),
    paging: page.paging,
  });
}

function userMedia(ctx: InstagramApiContext, user: InstagramUser, productType?: string): InstagramMedia[] {
  return newestFirst(
    getInstagramStore(ctx.store)
      .media.findBy("owner_instagram_id", user.instagram_id)
      .filter((media) => {
        if (media.deleted || media.is_carousel_item) return false;
        if (productType && media.media_product_type !== productType) return false;
        if (!productType && media.media_product_type === "STORY") return false;
        if (media.media_product_type === "STORY" && Date.now() - parseTime(media.timestamp) > 24 * 60 * 60 * 1000)
          return false;
        return true;
      }),
  );
}

function businessDiscovery(c: Context<AppEnv>, ctx: InstagramApiContext): Response {
  const result = authUserOrResponse(c, ctx, "basic");
  if (result instanceof Response) return result;
  const username = c.req.query("username");
  if (!username) return invalidParameterError(c, "The username parameter is required.");
  const target = findUserByUsername(ctx, username);
  if (!target) return notFoundError(c, "The requested Instagram professional account was not found.");
  if (target.is_private) return invalidParameterError(c, "The requested account is private.");
  const requested = fieldList(c) ?? [
    "username",
    "name",
    "profile_picture_url",
    "followers_count",
    "follows_count",
    "media_count",
    "media",
  ];
  const output: Record<string, unknown> = {};
  for (const field of requested) {
    if (field === "media") {
      output.media = {
        data: userMedia(ctx, target)
          .slice(0, 25)
          .map((media) =>
            serializeInstagramMedia(ctx.store, media, [
              "id",
              "caption",
              "media_type",
              "media_product_type",
              "media_url",
              "permalink",
              "thumbnail_url",
              "timestamp",
              "username",
            ]),
          ),
      };
    } else if (field === "id") {
      output.id = target.instagram_id;
    } else if (Object.hasOwn(target, field)) {
      const value = target[field as keyof InstagramUser];
      if (value !== null && value !== undefined) output[field] = value;
    }
  }
  output.id = target.instagram_id;
  return c.json(output);
}

function publishingLimit(c: Context<AppEnv>, ctx: InstagramApiContext, user: InstagramUser): Response {
  const sinceSeconds = parseInteger(c.req.query("since"), Math.floor(dayCutoff() / 1000));
  const sinceMs = Math.max(sinceSeconds * 1000, dayCutoff());
  const count = getInstagramStore(ctx.store)
    .media.findBy("owner_instagram_id", user.instagram_id)
    .filter(
      (media) =>
        !media.deleted && !media.is_carousel_item && media.api_published && parseTime(media.timestamp) >= sinceMs,
    ).length;
  const all: Record<string, unknown> = {
    quota_usage: count,
    config: { quota_total: 50, quota_duration: 86400 },
  };
  const fields = fieldList(c);
  const selected: Record<string, unknown> = {};
  for (const field of fields ?? ["quota_usage"]) {
    if (Object.hasOwn(all, field)) selected[field] = all[field];
  }
  return c.json({ data: [selected] });
}

function userInsights(c: Context<AppEnv>, ctx: InstagramApiContext, user: InstagramUser): Response {
  const metricNames = splitCommaList(c.req.query("metric"));
  if (!metricNames.length) return invalidParameterError(c, "The metric parameter is required.");
  const periods = splitCommaList(c.req.query("period"));
  const period = periods[0] ?? "lifetime";
  const valid = new Set([
    "accounts_engaged",
    "comments",
    "follows",
    "likes",
    "profile_activity",
    "profile_visits",
    "reach",
    "replies",
    "shares",
    "total_interactions",
    "views",
    "website_clicks",
    "follower_count",
  ]);
  const invalidMetric = metricNames.find((metric) => !valid.has(metric));
  if (invalidMetric) return invalidParameterError(c, `Invalid metric: ${invalidMetric}`);
  const media = getInstagramStore(ctx.store)
    .media.findBy("owner_instagram_id", user.instagram_id)
    .filter((item) => !item.deleted);
  const totals: Record<string, number> = {
    accounts_engaged: media.reduce((sum, item) => sum + item.reach, 0),
    comments: media.reduce((sum, item) => sum + item.comments_count, 0),
    follows: user.followers_count,
    likes: media.reduce((sum, item) => sum + item.like_count, 0),
    profile_activity: Math.floor(user.followers_count / 20),
    profile_visits: Math.floor(user.followers_count / 10),
    reach: media.reduce((sum, item) => sum + item.reach, 0),
    replies: media.reduce((sum, item) => sum + item.comments_count, 0),
    shares: media.reduce((sum, item) => sum + item.shares, 0),
    total_interactions: media.reduce((sum, item) => sum + item.total_interactions, 0),
    views: media.reduce((sum, item) => sum + item.views, 0),
    website_clicks: Math.floor(user.followers_count / 50),
    follower_count: user.followers_count,
  };
  return c.json({
    data: metricNames.map((metric) => ({
      name: metric,
      period,
      values: [{ value: totals[metric] ?? 0 }],
      title: metric.replaceAll("_", " "),
      description: `Local deterministic ${metric} metric`,
      id: `${user.instagram_id}/insights/${metric}/${period}`,
    })),
  });
}

function mediaInsights(c: Context<AppEnv>, ctx: InstagramApiContext, media: InstagramMedia): Response {
  const metricNames = splitCommaList(c.req.query("metric"));
  if (!metricNames.length) return invalidParameterError(c, "The metric parameter is required.");
  const period = splitCommaList(c.req.query("period"))[0] ?? "lifetime";
  const valid = new Set([
    "comments",
    "crossposted_views",
    "facebook_views",
    "follows",
    "ig_reels_avg_watch_time",
    "ig_reels_video_view_total_time",
    "impressions",
    "likes",
    "link_clicks",
    "navigation",
    "profile_activity",
    "profile_visits",
    "reach",
    "reels_skip_rate",
    "replies",
    "reposts",
    "saved",
    "shares",
    "total_interactions",
    "views",
    "total_comments",
    "total_likes",
    "total_views",
  ]);
  const invalidMetric = metricNames.find((metric) => !valid.has(metric));
  if (invalidMetric) return invalidParameterError(c, `Invalid metric: ${invalidMetric}`);
  if (media.media_product_type === "STORY" && media.views < 5) {
    return metaError(c, 400, "(#10) Not enough viewers for the media to show insights", {
      type: "OAuthException",
      code: 10,
    });
  }
  const values: Record<string, number> = {
    comments: media.comments_count,
    crossposted_views: media.media_product_type === "REELS" ? media.views : media.views,
    facebook_views: 0,
    follows: 0,
    ig_reels_avg_watch_time: media.media_product_type === "REELS" ? 12 : 0,
    ig_reels_video_view_total_time: media.media_product_type === "REELS" ? media.plays * 12 : 0,
    impressions: media.impressions,
    likes: media.like_count,
    link_clicks: media.media_product_type === "STORY" ? Math.floor(media.views / 10) : 0,
    navigation: media.media_product_type === "STORY" ? Math.floor(media.views / 5) : 0,
    profile_activity: Math.floor(media.reach / 10),
    profile_visits: Math.floor(media.reach / 12),
    reach: media.reach,
    reels_skip_rate: media.media_product_type === "REELS" ? 0.25 : 0,
    replies: media.media_product_type === "STORY" ? media.comments_count : 0,
    reposts: 0,
    saved: media.saves,
    shares: media.shares,
    total_interactions: media.total_interactions,
    views: media.views,
    total_comments: media.comments_count,
    total_likes: media.like_count,
    total_views: media.views,
  };
  return c.json({
    data: metricNames.map((metric) => ({
      name: metric,
      period,
      values: [{ value: values[metric] ?? 0 }],
      title: metric.replaceAll("_", " "),
      description: `Local deterministic ${metric} metric`,
      id: `${media.media_id}/insights/${metric}/${period}`,
    })),
  });
}

function recordHashtagQuery(ctx: InstagramApiContext, user: InstagramUser, hashtag: string): boolean {
  const normalized = hashtag.replace(/^#/, "").toLowerCase();
  const events = getHashtagSearchEvents(ctx.store);
  const cutoff = weekCutoff();
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index]!.at < cutoff) events.splice(index, 1);
  }
  const already = events.some((event) => event.user_instagram_id === user.instagram_id && event.hashtag === normalized);
  if (!already) {
    const unique = new Set(
      events.filter((event) => event.user_instagram_id === user.instagram_id).map((event) => event.hashtag),
    );
    if (unique.size >= 30) return false;
    events.push({ user_instagram_id: user.instagram_id, hashtag: normalized, at: Date.now() });
  }
  return true;
}

async function hashtagSearch(c: Context<AppEnv>, ctx: InstagramApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "basic");
  if (result instanceof Response) return result;
  const query = c.req.query("q");
  const userId = c.req.query("user_id");
  if (!query) return invalidParameterError(c, "The q parameter is required.");
  if (!userId) return invalidParameterError(c, "The user_id parameter is required.");
  const target = findUser(ctx, userId, result.user);
  if (!target || target.instagram_id !== result.user.instagram_id)
    return invalidParameterError(c, "The user_id must identify the app user.");
  if (!recordHashtagQuery(ctx, result.user, query)) {
    return invalidParameterError(
      c,
      "You have reached the maximum of 30 unique hashtag searches in a rolling 7 day period.",
    );
  }
  const normalized = query.replace(/^#/, "").toLowerCase();
  const ts = getInstagramStore(ctx.store);
  let hashtag = ts.hashtags.findOneBy("name", normalized);
  if (!hashtag) {
    hashtag = ts.hashtags.insert({ hashtag_id: nextInstagramId(ctx.store, "hashtag"), name: normalized });
  }
  return c.json({ data: [{ id: hashtag.hashtag_id }] });
}

function hashtagMedia(
  c: Context<AppEnv>,
  ctx: InstagramApiContext,
  hashtag: InstagramHashtag,
  recent: boolean,
): Response {
  const result = authUserOrResponse(c, ctx, "basic");
  if (result instanceof Response) return result;
  if (!recordHashtagQuery(ctx, result.user, hashtag.name)) {
    return invalidParameterError(
      c,
      "You have reached the maximum of 30 unique hashtag searches in a rolling 7 day period.",
    );
  }
  const ts = getInstagramStore(ctx.store);
  const items = ts.media
    .all()
    .filter(
      (media) => !media.deleted && !media.is_carousel_item && hashtagsInText(media.caption).includes(hashtag.name),
    )
    .sort((a, b) => {
      if (recent) return parseTime(b.timestamp) - parseTime(a.timestamp);
      const engagement = (item: InstagramMedia) =>
        item.like_count + item.comments_count + item.shares + item.saves + item.views;
      return engagement(b) - engagement(a);
    });
  return serializeMediaPage(ctx, c, items, 25, recent ? 100 : 200);
}

function recentlySearchedHashtags(c: Context<AppEnv>, ctx: InstagramApiContext, user: InstagramUser): Response {
  const cutoff = weekCutoff();
  const names = [
    ...new Set(
      getHashtagSearchEvents(ctx.store)
        .filter((event) => event.user_instagram_id === user.instagram_id && event.at >= cutoff)
        .map((event) => event.hashtag),
    ),
  ];
  const ts = getInstagramStore(ctx.store);
  return c.json({
    data: names
      .map((name) => ts.hashtags.findOneBy("name", name))
      .filter((item): item is InstagramHashtag => Boolean(item))
      .map((hashtag) => serializeInstagramHashtag(hashtag, fieldList(c))),
  });
}

async function edgeGet(c: Context<AppEnv>, ctx: InstagramApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "basic");
  if (result instanceof Response) return result;
  const objectId = c.req.param("objectId")!;
  const edge = c.req.param("edge")!;
  const resolved = resolveObject(ctx, objectId, result.user);
  if (!resolved) return notFoundError(c);
  const ts = getInstagramStore(ctx.store);

  if (resolved.kind === "user") {
    const user = resolved.user;
    if (edge === "media") {
      const media = filterSinceUntil(userMedia(ctx, user), (item) => item.timestamp, c);
      return serializeMediaPage(ctx, c, media);
    }
    if (edge === "stories") return serializeMediaPage(ctx, c, userMedia(ctx, user, "STORY"));
    if (edge === "tags") {
      const tagged = ts.media.all().filter((media) => !media.deleted && media.tagged_usernames.includes(user.username));
      return serializeMediaPage(ctx, c, newestFirst(tagged));
    }
    if (edge === "mentioned_media") {
      const mentioned = ts.media
        .all()
        .filter((media) => !media.deleted && media.mentioned_usernames.includes(user.username));
      return serializeMediaPage(ctx, c, newestFirst(mentioned));
    }
    if (edge === "mentioned_comment") {
      const needle = `@${user.username}`;
      const comments = ts.comments.all().filter((comment) => comment.text.toLowerCase().includes(needle));
      return serializeCommentPage(ctx, c, newestFirst(comments));
    }
    if (edge === "collaborative_media") {
      const collaborative = ts.media
        .all()
        .filter((media) => !media.deleted && media.collaborator_usernames.includes(user.username));
      return serializeMediaPage(ctx, c, newestFirst(collaborative));
    }
    if (edge === "collaborative_media_comments") {
      const collaborativeIds = new Set(
        ts.media
          .all()
          .filter((media) => media.collaborator_usernames.includes(user.username))
          .map((media) => media.media_id),
      );
      return serializeCommentPage(
        ctx,
        c,
        newestFirst(ts.comments.all().filter((comment) => collaborativeIds.has(comment.media_id))),
      );
    }
    if (edge === "business_discovery") return businessDiscovery(c, ctx);
    if (edge === "content_publishing_limit") {
      const denied = ensureTargetUser(c, user, result.user);
      if (denied) return denied;
      return publishingLimit(c, ctx, user);
    }
    if (edge === "recently_searched_hashtags") return recentlySearchedHashtags(c, ctx, user);
    if (edge === "insights") {
      const insightAuth = authUserOrResponse(c, ctx, "insights");
      if (insightAuth instanceof Response) return insightAuth;
      const denied = ensureTargetUser(c, user, result.user);
      if (denied) return denied;
      return userInsights(c, ctx, user);
    }
  }

  if (resolved.kind === "media") {
    const media = resolved.media;
    if (edge === "comments") {
      const commentAuth = authUserOrResponse(c, ctx, "comments");
      if (commentAuth instanceof Response) return commentAuth;
      const viewerIsOwner = media.owner_instagram_id === result.user.instagram_id;
      const comments = newestFirst(
        ts.comments
          .findBy("media_id", media.media_id)
          .filter((comment) => !comment.parent_comment_id && (viewerIsOwner || !comment.hidden)),
      );
      return serializeCommentPage(ctx, c, comments);
    }
    if (edge === "children") {
      const children = media.child_media_ids
        .map((id) => ts.media.findOneBy("media_id", id))
        .filter((item): item is InstagramMedia => Boolean(item && !item.deleted));
      return serializeMediaPage(ctx, c, children);
    }
    if (edge === "insights") {
      const insightAuth = authUserOrResponse(c, ctx, "insights");
      if (insightAuth instanceof Response) return insightAuth;
      if (media.owner_instagram_id !== result.user.instagram_id) return permissionError(c, "media owner access");
      if (media.is_carousel_item)
        return invalidParameterError(c, "Insights data is not available for media within an Instagram Media album.");
      return mediaInsights(c, ctx, media);
    }
  }

  if (resolved.kind === "comment" && edge === "replies") {
    const commentAuth = authUserOrResponse(c, ctx, "comments");
    if (commentAuth instanceof Response) return commentAuth;
    const comment = resolved.comment;
    const media = ts.media.findOneBy("media_id", comment.media_id);
    const viewerIsOwner = media?.owner_instagram_id === result.user.instagram_id;
    const replies = newestFirst(
      ts.comments.findBy("parent_comment_id", comment.comment_id).filter((reply) => viewerIsOwner || !reply.hidden),
    );
    return serializeCommentPage(ctx, c, replies);
  }

  if (resolved.kind === "hashtag") {
    if (edge === "top_media") return hashtagMedia(c, ctx, resolved.hashtag, false);
    if (edge === "recent_media") return hashtagMedia(c, ctx, resolved.hashtag, true);
  }

  return notFoundError(c, "The requested edge was not found.");
}

function parseStructuredList(value: unknown): unknown {
  const parsed = parseJsonValue(value);
  return parsed === undefined ? null : parsed;
}

function validUserTags(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  const parsed = parseJsonValue(value);
  if (!Array.isArray(parsed)) return false;
  return parsed.every(
    (item) => item && typeof item === "object" && typeof (item as Record<string, unknown>).username === "string",
  );
}

async function createContainer(c: Context<AppEnv>, ctx: InstagramApiContext, target: InstagramUser): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "publish");
  if (result instanceof Response) return result;
  const denied = ensureTargetUser(c, target, result.user);
  if (denied) return denied;
  const params = await readParams(c);
  const ts = getInstagramStore(ctx.store);
  const createdLastDay = ts.containers
    .findBy("owner_instagram_id", target.instagram_id)
    .filter((container) => container.created_ms >= dayCutoff()).length;
  if (createdLastDay >= 400)
    return rateLimitError(c, "Application request limit reached: container creation limit exceeded.");

  const caption = typeof params.caption === "string" ? params.caption : null;
  if (caption && utf8ByteLength(caption) > 2200) {
    return invalidParameterError(c, "Caption must be 2200 characters or fewer.");
  }
  for (const key of ["is_carousel_item", "share_to_feed", "is_ai_generated"]) {
    if (invalidBooleanValue(params[key])) return invalidParameterError(c, `Invalid boolean value for ${key}.`);
  }
  if (!validUserTags(params.user_tags))
    return invalidParameterError(c, "user_tags must be a JSON array of objects with username values.");

  const imageUrl = typeof params.image_url === "string" ? params.image_url : undefined;
  const videoUrl = typeof params.video_url === "string" ? params.video_url : undefined;
  if (imageUrl && !isHttpUrl(imageUrl)) return invalidParameterError(c, "image_url must be a valid HTTP or HTTPS URL.");
  if (videoUrl && !isHttpUrl(videoUrl)) return invalidParameterError(c, "video_url must be a valid HTTP or HTTPS URL.");
  if (imageUrl && videoUrl) return invalidParameterError(c, "Only one of image_url or video_url may be supplied.");
  if (imageUrl) {
    const pathname = new URL(imageUrl).pathname.toLowerCase();
    if (!/\.(jpg|jpeg)$/.test(pathname)) return invalidParameterError(c, "JPEG is the only image format supported.");
  }

  const uploadType = params.upload_type === undefined ? "hosted" : String(params.upload_type);
  if (!["hosted", "resumable"].includes(uploadType))
    return invalidParameterError(c, "upload_type must be resumable when supplied.");
  const isCarouselItem = parseBoolean(params.is_carousel_item, false);
  let mediaType = typeof params.media_type === "string" ? params.media_type.toUpperCase() : undefined;
  if (!mediaType)
    mediaType = videoUrl ? "VIDEO" : imageUrl ? "IMAGE" : uploadType === "resumable" ? "VIDEO" : undefined;
  const validTypes: InstagramMediaType[] = ["IMAGE", "VIDEO", "CAROUSEL", "REELS", "STORIES"];
  if (!mediaType || !validTypes.includes(mediaType as InstagramMediaType)) {
    return invalidParameterError(c, "media_type must be one of IMAGE, VIDEO, CAROUSEL, REELS, or STORIES.");
  }
  const type = mediaType as InstagramMediaType;

  if (type === "CAROUSEL") {
    if (isCarouselItem) return invalidParameterError(c, "A carousel container cannot itself be a carousel item.");
    if (imageUrl || videoUrl)
      return invalidParameterError(c, "Carousel containers cannot specify image_url or video_url.");
    const childIds = stringListParam(params.children);
    if (childIds.length < 2 || childIds.length > 20) {
      return invalidParameterError(c, "Carousel containers require between 2 and 20 children.");
    }
    const children: InstagramContainer[] = [];
    for (const childId of childIds) {
      const child = findContainer(ctx, childId);
      if (!child || child.owner_instagram_id !== target.instagram_id) {
        return invalidParameterError(c, `Carousel child container ${childId} was not found.`);
      }
      if (child.published_media_id)
        return invalidParameterError(c, `Carousel child container ${childId} has already been published.`);
      if (!parseBoolean(child.creation_params.is_carousel_item, false)) {
        return invalidParameterError(c, `Carousel child container ${childId} was not created as a carousel item.`);
      }
      if (["REELS", "STORIES", "CAROUSEL"].includes(child.media_type)) {
        return invalidParameterError(
          c,
          "Carousel children must be image or video containers. Reels are not supported in carousels.",
        );
      }
      const childStatus = containerStatus(child, processingMs(ctx));
      if (childStatus === "EXPIRED" || childStatus === "ERROR") {
        return invalidParameterError(c, `Carousel child container ${childId} is not ready for publishing.`);
      }
      children.push(child);
    }
    const container = ts.containers.insert({
      container_id: nextInstagramId(ctx.store, "container"),
      owner_instagram_id: target.instagram_id,
      media_type: type,
      media_product_type: "FEED",
      status_override: null,
      error_message: null,
      creation_params: { ...params, media_type: type, caption },
      child_container_ids: children.map((child) => child.container_id),
      published_media_id: null,
      created_ms: Date.now(),
      expires_ms: Date.now() + 24 * 60 * 60 * 1000,
      upload_type: "hosted",
      upload_uri: null,
      uploaded_bytes: 0,
      file_size: null,
      upload_complete: true,
    });
    return c.json({ id: container.container_id });
  }

  if (type === "IMAGE" && videoUrl)
    return invalidParameterError(c, "IMAGE containers require image_url, not video_url.");
  if (["VIDEO", "REELS"].includes(type) && imageUrl) {
    return invalidParameterError(c, `${type} containers require video_url, not image_url.`);
  }
  if (type === "REELS" && isCarouselItem) return invalidParameterError(c, "Reels cannot appear in carousels.");
  if (type === "STORIES" && caption) return invalidParameterError(c, "Captions are not supported for stories.");
  if (uploadType === "hosted" && !imageUrl && !videoUrl) {
    return invalidParameterError(
      c,
      "A media container requires image_url or video_url unless upload_type is resumable.",
    );
  }
  if (uploadType === "resumable" && (imageUrl || videoUrl)) {
    return invalidParameterError(c, "Resumable upload containers cannot also specify image_url or video_url.");
  }
  if (type === "IMAGE" && uploadType === "hosted" && !imageUrl)
    return invalidParameterError(c, "IMAGE containers require image_url.");
  if (["VIDEO", "REELS"].includes(type) && uploadType === "hosted" && !videoUrl) {
    return invalidParameterError(c, `${type} containers require video_url.`);
  }
  if (type === "STORIES" && uploadType === "hosted" && !videoUrl && !imageUrl) {
    return invalidParameterError(c, "STORIES containers require image_url or video_url.");
  }

  const tagged = normalizeUsername(params.tagged_usernames);
  const mentioned = caption
    ? [...new Set([...caption.matchAll(/@([A-Za-z0-9._]+)/g)].map((match) => match[1]!.toLowerCase()))]
    : [];
  const collaborators = normalizeUsername(params.collaborators);
  const containerId = nextInstagramId(ctx.store, "container");
  const uploadUri = uploadType === "resumable" ? `${ctx.baseUrl}/ig-api-upload/v27.0/${containerId}` : null;
  const container = ts.containers.insert({
    container_id: containerId,
    owner_instagram_id: target.instagram_id,
    media_type: type,
    media_product_type: mediaProductTypeForContainer(type),
    status_override: null,
    error_message: null,
    creation_params: {
      ...params,
      media_type: type,
      caption,
      is_carousel_item: isCarouselItem,
      tagged_usernames: tagged,
      mentioned_usernames: mentioned,
      collaborator_usernames: collaborators,
      user_tags: parseStructuredList(params.user_tags),
      product_tags: parseStructuredList(params.product_tags),
      trial_params: parseStructuredList(params.trial_params),
    },
    child_container_ids: [],
    published_media_id: null,
    created_ms: Date.now(),
    expires_ms: Date.now() + 24 * 60 * 60 * 1000,
    upload_type: uploadType as "hosted" | "resumable",
    upload_uri: uploadUri,
    uploaded_bytes: 0,
    file_size: null,
    upload_complete: uploadType === "hosted",
  });
  const response: Record<string, unknown> = { id: container.container_id };
  if (uploadUri) response.uri = uploadUri;
  return c.json(response);
}

function mediaEntityFromContainer(
  ctx: InstagramApiContext,
  container: InstagramContainer,
  owner: InstagramUser,
  options: { carouselItem?: boolean; productType?: "FEED" | "STORY" | "REELS" } = {},
): InstagramMedia {
  const ts = getInstagramStore(ctx.store);
  const params = container.creation_params;
  const productType = options.productType ?? container.media_product_type;
  const shortcode = randomShortcode();
  const surface = productType === "REELS" ? "reel" : "p";
  const caption = typeof params.caption === "string" ? params.caption : null;
  const mediaUrl =
    typeof params.image_url === "string"
      ? params.image_url
      : typeof params.video_url === "string"
        ? params.video_url
        : container.upload_type === "resumable"
          ? `${ctx.baseUrl}/media/${container.container_id}`
          : null;
  const mediaId = nextInstagramId(ctx.store, "media");
  const legacyMediaId = nextInstagramId(ctx.store, "media");
  return ts.media.insert({
    media_id: mediaId,
    owner_instagram_id: owner.instagram_id,
    username: owner.username,
    caption: options.carouselItem ? null : caption,
    comments_count: 0,
    like_count: 0,
    media_type: normalizeMediaTypeForPublish(container.media_type),
    media_product_type: productType,
    media_url: mediaUrl,
    permalink: `https://www.instagram.com/${surface}/${shortcode}/`,
    shortcode,
    thumbnail_url: typeof params.cover_url === "string" ? params.cover_url : null,
    timestamp: instagramTimestamp(),
    is_comment_enabled: true,
    is_shared_to_feed: parseBoolean(params.share_to_feed, true),
    alt_text: typeof params.alt_text === "string" ? params.alt_text : null,
    child_media_ids: [],
    is_carousel_item: options.carouselItem === true,
    legacy_instagram_media_id: legacyMediaId,
    location_id: typeof params.location_id === "string" ? params.location_id : null,
    tagged_usernames: Array.isArray(params.tagged_usernames) ? params.tagged_usernames.map(String) : [],
    mentioned_usernames: Array.isArray(params.mentioned_usernames) ? params.mentioned_usernames.map(String) : [],
    collaborator_usernames: Array.isArray(params.collaborator_usernames)
      ? params.collaborator_usernames.map(String)
      : [],
    user_tags: params.user_tags ?? null,
    product_tags: params.product_tags ?? null,
    trial_params: params.trial_params ?? null,
    audio_name: typeof params.audio_name === "string" ? params.audio_name : null,
    is_ai_generated: parseBoolean(params.is_ai_generated, false),
    copyright_check_status: container.media_type === "IMAGE" ? null : { matches_found: false, status: "completed" },
    media_url_omitted: false,
    boost_eligible: true,
    views: 0,
    reach: 0,
    impressions: 0,
    plays: 0,
    shares: 0,
    saves: 0,
    total_interactions: 0,
    api_published: true,
    deleted: false,
  });
}

async function publishContainer(
  c: Context<AppEnv>,
  ctx: InstagramApiContext,
  target: InstagramUser,
): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "publish");
  if (result instanceof Response) return result;
  const denied = ensureTargetUser(c, target, result.user);
  if (denied) return denied;
  const params = await readParams(c);
  const creationId = String(params.creation_id ?? "");
  if (!creationId) return invalidParameterError(c, "creation_id is required.");
  const ts = getInstagramStore(ctx.store);
  const container = ts.containers.findOneBy("container_id", creationId);
  if (!container || container.owner_instagram_id !== target.instagram_id) {
    return invalidParameterError(c, "The creation_id does not identify a container owned by this Instagram account.");
  }
  if (container.published_media_id) return invalidParameterError(c, "This container has already been published.");
  const status = containerStatus(container, processingMs(ctx));
  if (status === "EXPIRED") return invalidParameterError(c, "The container expired before it was published.");
  if (status === "ERROR")
    return invalidParameterError(
      c,
      container.error_message ?? "The container failed to complete the publishing process.",
    );
  if (status !== "FINISHED")
    return invalidParameterError(c, "The container is still in progress and is not ready to publish.");

  const publishedLastDay = ts.media
    .findBy("owner_instagram_id", target.instagram_id)
    .filter(
      (media) =>
        !media.deleted && !media.is_carousel_item && media.api_published && parseTime(media.timestamp) >= dayCutoff(),
    ).length;
  if (publishedLastDay >= 50) return rateLimitError(c, "Application request limit reached: publishing limit exceeded.");

  const childMediaIds: string[] = [];
  if (container.media_type === "CAROUSEL") {
    for (const childContainerId of container.child_container_ids) {
      const childContainer = ts.containers.findOneBy("container_id", childContainerId)!;
      const childMedia = mediaEntityFromContainer(ctx, childContainer, target, {
        carouselItem: true,
        productType: "FEED",
      });
      childMediaIds.push(childMedia.media_id);
      ts.containers.update(childContainer.id, {
        published_media_id: childMedia.media_id,
        status_override: "PUBLISHED",
      });
    }
  }

  const media = mediaEntityFromContainer(ctx, container, target);
  ts.media.update(media.id, { child_media_ids: childMediaIds });
  ts.containers.update(container.id, { published_media_id: media.media_id, status_override: "PUBLISHED" });
  syncUserMediaCount(ctx, target);
  for (const tag of hashtagsInText(media.caption)) {
    if (!ts.hashtags.findOneBy("name", tag))
      ts.hashtags.insert({ hashtag_id: nextInstagramId(ctx.store, "hashtag"), name: tag });
  }
  return c.json({ id: media.media_id });
}

function createCommentRecord(
  ctx: InstagramApiContext,
  media: InstagramMedia,
  author: InstagramUser,
  text: string,
  parent: InstagramComment | null,
): InstagramComment {
  const ts = getInstagramStore(ctx.store);
  const commentId = nextInstagramId(ctx.store, "comment");
  const legacyCommentId = nextInstagramId(ctx.store, "comment");
  const comment = ts.comments.insert({
    comment_id: commentId,
    media_id: media.media_id,
    parent_comment_id: parent?.comment_id ?? null,
    author_instagram_id: author.instagram_id,
    username: author.username,
    text,
    timestamp: instagramTimestamp(),
    hidden: false,
    like_count: 0,
    legacy_instagram_comment_id: legacyCommentId,
  });
  ts.media.update(media.id, {
    comments_count: media.comments_count + 1,
    total_interactions: media.total_interactions + 1,
  });
  dispatchCommentWebhook(ctx, comment);
  return comment;
}

async function createComment(
  c: Context<AppEnv>,
  ctx: InstagramApiContext,
  media: InstagramMedia,
  parent: InstagramComment | null,
): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "comments");
  if (result instanceof Response) return result;
  const params = await readParams(c);
  const message =
    typeof params.message === "string" ? params.message : typeof params.text === "string" ? params.text : "";
  if (!message.trim()) return invalidParameterError(c, "message is required.");
  if (!media.is_comment_enabled) return invalidParameterError(c, "Comments are disabled for this media.");
  const comment = createCommentRecord(ctx, media, result.user, message, parent);
  return c.json({ id: comment.comment_id });
}

async function postMentionReply(
  c: Context<AppEnv>,
  ctx: InstagramApiContext,
  target: InstagramUser,
): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "comments");
  if (result instanceof Response) return result;
  const denied = ensureTargetUser(c, target, result.user);
  if (denied) return denied;
  const params = await readParams(c);
  const message = typeof params.message === "string" ? params.message : "";
  if (!message.trim()) return invalidParameterError(c, "message is required.");
  const commentId = typeof params.comment_id === "string" ? params.comment_id : undefined;
  const mediaId = typeof params.media_id === "string" ? params.media_id : undefined;
  if (!commentId && !mediaId) return invalidParameterError(c, "comment_id or media_id is required.");
  if (commentId) {
    const mentioned = findComment(ctx, commentId);
    if (!mentioned) return invalidParameterError(c, "The mentioned comment was not found.");
    if (!mentioned.text.toLowerCase().includes(`@${target.username}`)) {
      return invalidParameterError(c, "The comment does not mention this Instagram account.");
    }
    const media = findMedia(ctx, mentioned.media_id);
    if (!media) return invalidParameterError(c, "The media for the mentioned comment was not found.");
    const reply = createCommentRecord(ctx, media, target, message, mentioned);
    return c.json({ id: reply.comment_id });
  }
  const media = findMedia(ctx, mediaId!);
  if (!media) return invalidParameterError(c, "The mentioned media was not found.");
  if (!(media.caption ?? "").toLowerCase().includes(`@${target.username}`)) {
    return invalidParameterError(c, "The media caption does not mention this Instagram account.");
  }
  const comment = createCommentRecord(ctx, media, target, message, null);
  return c.json({ id: comment.comment_id });
}

async function edgePost(c: Context<AppEnv>, ctx: InstagramApiContext): Promise<Response> {
  const objectId = c.req.param("objectId")!;
  const edge = c.req.param("edge")!;
  const initial = authUserOrResponse(c, ctx, "basic");
  if (initial instanceof Response) return initial;
  const resolved = resolveObject(ctx, objectId, initial.user);
  if (!resolved) return notFoundError(c);

  if (resolved.kind === "user") {
    if (edge === "media") return createContainer(c, ctx, resolved.user);
    if (edge === "media_publish") return publishContainer(c, ctx, resolved.user);
    if (edge === "mentions") return postMentionReply(c, ctx, resolved.user);
  }
  if (resolved.kind === "media" && edge === "comments") return createComment(c, ctx, resolved.media, null);
  if (resolved.kind === "comment" && edge === "replies") {
    const media = findMedia(ctx, resolved.comment.media_id);
    if (!media) return notFoundError(c, "The media for this comment was not found.");
    return createComment(c, ctx, media, resolved.comment);
  }
  return notFoundError(c, "The requested edge was not found.");
}

async function objectPost(c: Context<AppEnv>, ctx: InstagramApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "basic");
  if (result instanceof Response) return result;
  const objectId = c.req.param("objectId")!;
  const resolved = resolveObject(ctx, objectId, result.user);
  if (!resolved) return notFoundError(c);
  const params = await readParams(c);
  const ts = getInstagramStore(ctx.store);

  if (resolved.kind === "media") {
    const media = resolved.media;
    if (media.owner_instagram_id !== result.user.instagram_id) return permissionError(c, "media owner access");
    if (params.comment_enabled !== undefined) {
      if (invalidBooleanValue(params.comment_enabled))
        return invalidParameterError(c, "comment_enabled must be a boolean.");
      ts.media.update(media.id, { is_comment_enabled: parseBoolean(params.comment_enabled, true) });
    }
    return c.json({ success: true });
  }

  if (resolved.kind === "comment") {
    const commentsAuth = authUserOrResponse(c, ctx, "comments");
    if (commentsAuth instanceof Response) return commentsAuth;
    const comment = resolved.comment;
    const media = ts.media.findOneBy("media_id", comment.media_id);
    if (!media) return notFoundError(c, "The media for this comment was not found.");
    if (media.owner_instagram_id !== result.user.instagram_id) return permissionError(c, "media owner access");
    if (params.hide === undefined) return invalidParameterError(c, "hide is required.");
    if (invalidBooleanValue(params.hide)) return invalidParameterError(c, "hide must be a boolean.");
    ts.comments.update(comment.id, { hidden: parseBoolean(params.hide, false) });
    return c.json({ success: true });
  }

  return invalidParameterError(c, "This operation is not supported on the requested object.");
}

async function objectDelete(c: Context<AppEnv>, ctx: InstagramApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "comments");
  if (result instanceof Response) return result;
  const objectId = c.req.param("objectId")!;
  const resolved = resolveObject(ctx, objectId, result.user);
  if (!resolved) return notFoundError(c);
  if (resolved.kind !== "comment") return invalidParameterError(c, "Only comments can be deleted through this API.");
  const ts = getInstagramStore(ctx.store);
  const comment = resolved.comment;
  const media = ts.media.findOneBy("media_id", comment.media_id);
  if (!media) return notFoundError(c, "The media for this comment was not found.");
  if (media.owner_instagram_id !== result.user.instagram_id) return permissionError(c, "media owner access");

  const toDelete = [comment];
  for (let index = 0; index < toDelete.length; index += 1) {
    toDelete.push(...ts.comments.findBy("parent_comment_id", toDelete[index]!.comment_id));
  }
  for (const item of toDelete) {
    ts.comments.delete(item.id);
    const fresh = ts.media.findOneBy("media_id", media.media_id);
    if (fresh) {
      ts.media.update(fresh.id, {
        comments_count: Math.max(0, fresh.comments_count - 1),
        total_interactions: Math.max(0, fresh.total_interactions - 1),
      });
    }
  }
  return c.json({ success: true });
}

async function resumableUpload(c: Context<AppEnv>, ctx: InstagramApiContext): Promise<Response> {
  const result = authUserOrResponse(c, ctx, "publish");
  if (result instanceof Response) return result;
  const container = findContainer(ctx, c.req.param("containerId")!);
  if (!container || container.owner_instagram_id !== result.user.instagram_id) {
    return metaError(c, 400, "unauthorized user request", { type: "OAuthException", code: 190 });
  }
  if (container.upload_type !== "resumable")
    return invalidParameterError(c, "This container was not created with upload_type=resumable.");
  if (containerStatus(container, processingMs(ctx)) === "EXPIRED")
    return invalidParameterError(c, "The upload container has expired.");

  const offsetHeader = c.req.header("offset");
  const fileSizeHeader = c.req.header("file_size") ?? c.req.header("file-size");
  const fileUrl = c.req.header("file_url") ?? c.req.header("file-url");
  if (offsetHeader === undefined || !/^\d+$/.test(offsetHeader)) {
    return invalidParameterError(c, "The offset header is required and must be a non-negative integer.");
  }
  const offset = Number(offsetHeader);
  if (offset !== container.uploaded_bytes) {
    return c.json(
      {
        debug_info: {
          retriable: true,
          type: "OffsetMismatchError",
          message: `Expected upload offset ${container.uploaded_bytes}.`,
        },
      },
      400,
    );
  }

  const body = await c.req.raw.arrayBuffer().catch(() => new ArrayBuffer(0));
  const bytes = body.byteLength;
  const declaredSize = fileSizeHeader && /^\d+$/.test(fileSizeHeader) ? Number(fileSizeHeader) : null;
  if (fileUrl && !isHttpUrl(fileUrl)) return invalidParameterError(c, "file_url must be a valid HTTP or HTTPS URL.");
  if (!fileUrl && bytes === 0 && declaredSize !== 0)
    return invalidParameterError(c, "The upload request body is empty.");
  if (declaredSize !== null && offset + bytes > declaredSize) {
    return invalidParameterError(c, "Uploaded bytes exceed the declared file_size.");
  }

  const fileSize = declaredSize ?? (fileUrl ? Math.max(1, offset + bytes) : offset + bytes);
  const uploaded = fileUrl ? fileSize : offset + bytes;
  getInstagramStore(ctx.store).containers.update(container.id, {
    uploaded_bytes: uploaded,
    file_size: fileSize,
    upload_complete: uploaded >= fileSize,
  });
  return c.json({ success: true, message: "Upload successful." });
}

export function apiRoutes(ctx: InstagramApiContext): void {
  route(ctx, "GET", "/ig_hashtag_search", (c) => hashtagSearch(c, ctx));
  route(ctx, "GET", "/:objectId", (c) => objectGet(c, ctx));
  route(ctx, "POST", "/:objectId", (c) => objectPost(c, ctx));
  route(ctx, "DELETE", "/:objectId", (c) => objectDelete(c, ctx));
  route(ctx, "GET", "/:objectId/:edge", (c) => edgeGet(c, ctx));
  route(ctx, "POST", "/:objectId/:edge", (c) => edgePost(c, ctx));
  ctx.app.post("/ig-api-upload/v27.0/:containerId", (c) => resumableUpload(c, ctx));
  for (const version of ["v26.0", "v25.0", "v24.0", "v23.0", "v22.0", "v21.0"]) {
    ctx.app.post(`/ig-api-upload/${version}/:containerId`, (c) => resumableUpload(c, ctx));
  }
}
