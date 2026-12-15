import type { Context, Hono, AppEnv, Store, TokenMap, WebhookDispatcher } from "@emulators/core";
import {
  requireFacebookAuth,
  resolveFacebookAuth,
  issuePageToken,
  type FacebookAuthContext,
  type FacebookLogicalScope,
} from "../auth.js";
import type {
  FacebookAbTest,
  FacebookActorType,
  FacebookAlbum,
  FacebookComment,
  FacebookInstagramMedia,
  FacebookInstagramMediaContainer,
  FacebookPage,
  FacebookPageTask,
  FacebookPhoto,
  FacebookPost,
  FacebookStory,
  FacebookUser,
  FacebookVideo,
} from "../entities.js";
import {
  duplicatePostError,
  filterSinceUntil,
  invalidParameterError,
  invalidTokenError,
  isHttpUrl,
  notFoundError,
  paginateFacebook,
  parseBoolean,
  parseFields,
  parseInteger,
  parseJsonValue,
  parseScheduledPublishTime,
  permissionError,
  readParams,
  requireKnownFields,
  serializeFacebookAlbum,
  serializeFacebookComment,
  serializeFacebookPage,
  serializeFacebookPhoto,
  serializeFacebookPost,
  serializeFacebookUser,
  serializeFacebookVideo,
  splitCommaList,
  facebookTimestamp,
  initialFacebookVideoStatus,
  readyFacebookVideoStatus,
  uploadedFacebookVideoStatus,
  facebookActorReference,
  facebookCommentTargetPage,
  metaError,
} from "../helpers.js";
import { getAccessTokens, getFacebookStore, makePostId, nextFacebookId, pageScopedUserId } from "../store.js";

export interface FacebookApiContext {
  app: Hono<AppEnv>;
  store: Store;
  webhooks: WebhookDispatcher;
  baseUrl: string;
  tokenMap?: TokenMap;
}

const VERSION_PREFIXES = ["", "/v27.0", "/v26.0", "/v25.0", "/v24.0", "/v23.0", "/v22.0", "/v21.0", "/v20.0"];

function route(
  ctx: FacebookApiContext,
  method: "GET" | "POST" | "DELETE",
  path: string,
  handler: (c: Context<AppEnv>) => Promise<Response> | Response,
): void {
  for (const prefix of VERSION_PREFIXES) ctx.app.on(method, `${prefix}${path}`, handler);
}

const USER_FIELDS = new Set([
  "id",
  "first_name",
  "last_name",
  "middle_name",
  "name",
  "name_format",
  "short_name",
  "email",
  "locale",
  "timezone",
  "gender",
  "link",
  "verified",
  "picture",
]);

const PAGE_FIELDS = new Set([
  "id",
  "access_token",
  "name",
  "username",
  "category",
  "category_list",
  "about",
  "bio",
  "website",
  "emails",
  "phone",
  "location",
  "parking",
  "hours",
  "link",
  "picture",
  "fan_count",
  "followers_count",
  "is_published",
  "verification_status",
  "instagram_business_account",
]);

const POST_FIELDS = new Set([
  "id",
  "actions",
  "application",
  "attachments",
  "backdated_time",
  "created_time",
  "updated_time",
  "feed_targeting",
  "from",
  "full_picture",
  "is_hidden",
  "is_published",
  "link",
  "likes",
  "comments",
  "message",
  "object_id",
  "parent_id",
  "permalink_url",
  "privacy",
  "scheduled_publish_time",
  "shares",
  "status_type",
  "story",
  "targeting",
]);

const PHOTO_FIELDS = new Set([
  "id",
  "alt_text",
  "alt_text_custom",
  "can_backdate",
  "can_delete",
  "can_tag",
  "created_time",
  "updated_time",
  "from",
  "height",
  "images",
  "link",
  "name",
  "page_story_id",
  "picture",
  "width",
]);

const VIDEO_FIELDS = new Set([
  "id",
  "created_time",
  "updated_time",
  "description",
  "embed_html",
  "format",
  "from",
  "length",
  "likes",
  "comments",
  "name",
  "picture",
  "secure_stream_url",
  "stream_url",
  "stream_secondary_urls",
  "secure_stream_secondary_urls",
  "dash_ingest_url",
  "dash_ingest_secondary_urls",
  "source",
  "status",
]);

const AB_TEST_FIELDS = new Set([
  "id",
  "name",
  "description",
  "control_video_id",
  "experiment_video_ids",
  "optimization_goal",
  "duration",
  "publish_status",
  "scheduled_experiment_timestamp",
  "created_time",
  "creation_time",
  "updated_time",
]);

const ALBUM_FIELDS = new Set([
  "id",
  "can_upload",
  "count",
  "cover_photo",
  "created_time",
  "updated_time",
  "description",
  "from",
  "link",
  "location",
  "name",
  "privacy",
  "type",
]);

const COMMENT_FIELDS = new Set([
  "id",
  "attachment_url",
  "can_comment",
  "can_reply_privately",
  "comment_count",
  "comments",
  "created_time",
  "from",
  "is_hidden",
  "is_private",
  "like_count",
  "message",
  "parent",
  "user_likes",
]);

function fieldList(c: Context<AppEnv>): string[] | undefined {
  return parseFields(c.req.query("fields"));
}

function timeMs(value: string): number {
  return Date.parse(value.replace("+0000", "Z"));
}

function invalidBooleanValue(value: unknown): boolean {
  if (value === undefined || typeof value === "boolean") return false;
  if (typeof value !== "string") return true;
  return !["true", "false", "1", "0", "yes", "no"].includes(value.trim().toLowerCase());
}

type ResolvedObject =
  | { kind: "user"; user: FacebookUser }
  | { kind: "page"; page: FacebookPage }
  | { kind: "post"; post: FacebookPost }
  | { kind: "photo"; photo: FacebookPhoto }
  | { kind: "video"; video: FacebookVideo }
  | { kind: "ab_test"; abTest: FacebookAbTest }
  | { kind: "album"; album: FacebookAlbum }
  | { kind: "instagram_business"; account: NonNullable<FacebookPage["instagram_business_account"]> }
  | { kind: "instagram_container"; container: FacebookInstagramMediaContainer }
  | { kind: "instagram_media"; media: FacebookInstagramMedia }
  | { kind: "comment"; comment: FacebookComment };

function resolveObject(
  ctx: FacebookApiContext,
  objectId: string,
  auth?: FacebookAuthContext,
): ResolvedObject | undefined {
  const fs = getFacebookStore(ctx.store);
  if (objectId === "me") {
    if (auth?.page) return { kind: "page", page: auth.page };
    if (auth?.user) return { kind: "user", user: auth.user };
    return undefined;
  }
  const post = fs.posts.findOneBy("post_id", objectId);
  if (post && !post.deleted) return { kind: "post", post };
  const photo = fs.photos.findOneBy("photo_id", objectId);
  if (photo && !photo.deleted) return { kind: "photo", photo };
  const video = fs.videos.findOneBy("video_id", objectId);
  if (video && !video.deleted) return { kind: "video", video };
  const comment = fs.comments.findOneBy("comment_id", objectId);
  if (comment && !comment.deleted) return { kind: "comment", comment };
  const abTest = fs.abTests.findOneBy("ab_test_id", objectId);
  if (abTest) return { kind: "ab_test", abTest };
  const album = fs.albums.findOneBy("album_id", objectId);
  if (album) return { kind: "album", album };
  const page = fs.pages.findOneBy("page_id", objectId);
  if (page) return { kind: "page", page };
  const instagramAccount = fs.pages
    .all()
    .map((candidate) => candidate.instagram_business_account)
    .find((account) => account?.instagram_id === objectId);
  if (instagramAccount) return { kind: "instagram_business", account: instagramAccount };
  const instagramContainer = fs.instagramContainers.findOneBy("container_id", objectId);
  if (instagramContainer) return { kind: "instagram_container", container: instagramContainer };
  const instagramMedia = fs.instagramMedia.findOneBy("media_id", objectId);
  if (instagramMedia) return { kind: "instagram_media", media: instagramMedia };
  const user = fs.users.findOneBy("facebook_id", objectId);
  if (user) return { kind: "user", user };
  const normalized = objectId.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const vanityPage = fs.pages
    .all()
    .find((candidate) => candidate.name.toLowerCase().replace(/[^a-z0-9]+/g, "") === normalized);
  if (vanityPage) return { kind: "page", page: vanityPage };
  return undefined;
}

function authenticate(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  scope?: FacebookLogicalScope,
): FacebookAuthContext | Response {
  const result = requireFacebookAuth(c, ctx.store, scope);
  if (result instanceof Response) return result;
  return result.auth;
}

function authenticateAny(c: Context<AppEnv>, ctx: FacebookApiContext): FacebookAuthContext | Response {
  return resolveFacebookAuth(c, ctx.store);
}

function userTasks(page: FacebookPage, user: FacebookUser | null): FacebookPageTask[] {
  if (!user) return [];
  return page.roles.find((role) => role.user_facebook_id === user.facebook_id)?.tasks ?? [];
}

function canPerformTask(page: FacebookPage, user: FacebookUser | null, tasks: FacebookPageTask[]): boolean {
  const owned = userTasks(page, user);
  return tasks.some((task) => owned.includes(task));
}

function requirePageTask(
  c: Context<AppEnv>,
  page: FacebookPage,
  user: FacebookUser | null,
  tasks: FacebookPageTask[],
): Response | null {
  if (!canPerformTask(page, user, tasks)) {
    return permissionError(c, `a person who can perform the ${tasks.join(" or ")} task on the Page`);
  }
  return null;
}

function actorFor(auth: FacebookAuthContext): { type: FacebookActorType; id: string; name: string } | null {
  if (auth.page) return { type: "page", id: auth.page.page_id, name: auth.page.name };
  if (auth.user) return { type: "user", id: auth.user.facebook_id, name: auth.user.name };
  return null;
}

function pageCommentActor(
  auth: FacebookAuthContext,
  page: FacebookPage,
): { type: FacebookActorType; id: string; name: string } | null {
  if (auth.page) return { type: "page", id: auth.page.page_id, name: auth.page.name };
  if (auth.user && canPerformTask(page, auth.user, ["MODERATE", "CREATE_CONTENT"])) {
    return { type: "page", id: page.page_id, name: page.name };
  }
  return null;
}

function wallPostingError(c: Context<AppEnv>): Response {
  return metaError(c, 400, "(#1705) There was an error posting to this wall", {
    type: "GraphMethodException",
    code: 1705,
  });
}

function owningPageForResolved(ctx: FacebookApiContext, resolved: ResolvedObject): FacebookPage | undefined {
  const fs = getFacebookStore(ctx.store);
  if (resolved.kind === "post" && resolved.post.owner_type === "page")
    return fs.pages.findOneBy("page_id", resolved.post.owner_id);
  if (resolved.kind === "photo" && resolved.photo.owner_type === "page")
    return fs.pages.findOneBy("page_id", resolved.photo.owner_id);
  if (resolved.kind === "video" && resolved.video.owner_type === "page")
    return fs.pages.findOneBy("page_id", resolved.video.owner_id);
  if (resolved.kind === "album" && resolved.album.owner_type === "page")
    return fs.pages.findOneBy("page_id", resolved.album.owner_id);
  if (resolved.kind === "comment") return facebookCommentTargetPage(ctx.store, resolved.comment);
  return undefined;
}

function mentionIds(message: string): string[] {
  const ids: string[] = [];
  for (const match of message.matchAll(/@\[([^\]]+)\]/g)) {
    ids.push(...splitCommaList(match[1]));
  }
  return [...new Set(ids)];
}

function validMentionId(ctx: FacebookApiContext, page: FacebookPage, id: string): boolean {
  const fs = getFacebookStore(ctx.store);
  if (fs.pages.findOneBy("page_id", id)) return true;
  return fs.users.all().some((user) => pageScopedUserId(page.id, user.id) === id);
}

function userForPageScopedId(ctx: FacebookApiContext, page: FacebookPage, id: string): FacebookUser | undefined {
  return getFacebookStore(ctx.store)
    .users.all()
    .find((user) => pageScopedUserId(page.id, user.id) === id);
}

function getBlockedUsers(store: Store): Record<string, string[]> {
  let blocked = store.getData<Record<string, string[]>>("facebook.blockedUsers");
  if (!blocked || typeof blocked !== "object" || Array.isArray(blocked)) {
    blocked = {};
    store.setData("facebook.blockedUsers", blocked);
  }
  return blocked;
}

function pageTokenFor(
  ctx: FacebookApiContext,
  user: FacebookUser,
  page: FacebookPage,
  auth: FacebookAuthContext,
): string {
  const existing = [...getAccessTokens(ctx.store).entries()].find(
    ([, record]) =>
      record.type === "page" &&
      record.user_facebook_id === user.facebook_id &&
      record.page_id === page.page_id &&
      record.client_id === auth.clientId &&
      record.expires_at > Date.now(),
  );
  if (existing) {
    const [token, record] = existing;
    const sameScopes =
      record.scopes.length === auth.scopes.length && auth.scopes.every((scope) => record.scopes.includes(scope));
    if (sameScopes) return token;
  }
  const longLived = auth.record?.long_lived === true;
  return issuePageToken(ctx.store, ctx.tokenMap, user, page, auth.clientId, auth.scopes, { longLived });
}

function paginatedOrError<T>(
  c: Context<AppEnv>,
  items: T[],
  defaultLimit = 25,
  maxLimit = 100,
): { data: T[]; paging: Record<string, unknown> } | Response {
  try {
    return paginateFacebook(items, c, { defaultLimit, maxLimit });
  } catch (error) {
    return invalidParameterError(c, error instanceof Error ? error.message : "Invalid cursor.");
  }
}

function applyTimeFilters<T extends { created_time: string }>(items: T[], c: Context<AppEnv>): T[] {
  return filterSinceUntil(items, (item) => item.created_time, c);
}

function postSort(posts: FacebookPost[]): FacebookPost[] {
  return [...posts].sort((a, b) => timeMs(b.created_time) - timeMs(a.created_time));
}

function serializePosts(ctx: FacebookApiContext, posts: FacebookPost[], c: Context<AppEnv>) {
  const fields = fieldList(c);
  const invalid = requireKnownFields(c, fields, POST_FIELDS);
  if (invalid) return invalid;
  const page = paginatedOrError(c, postSort(applyTimeFilters(posts, c)), 25, 100);
  if (page instanceof Response) return page;
  return c.json({ data: page.data.map((post) => serializeFacebookPost(ctx.store, post, fields)), paging: page.paging });
}

function emitFeedWebhook(ctx: FacebookApiContext, page: FacebookPage, value: Record<string, unknown>): void {
  const subscribed = getFacebookStore(ctx.store)
    .pageSubscriptions.findBy("page_id", page.page_id)
    .some((subscription) => subscription.active && subscription.subscribed_fields.includes("feed"));
  if (!subscribed) return;
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    object: "page",
    entry: [
      {
        id: page.page_id,
        time: now,
        changes: [
          {
            field: "feed",
            value: {
              created_time: now,
              is_hidden: false,
              ...value,
            },
          },
        ],
      },
    ],
  };
  void ctx.webhooks.dispatch("feed", undefined, payload, "facebook");
}

function postWebhookValue(
  ctx: FacebookApiContext,
  page: FacebookPage,
  post: FacebookPost,
  verb: "add" | "edit" | "remove",
  item = "post",
): Record<string, unknown> {
  return {
    from: facebookActorReference(ctx.store, post.author_type, post.author_id, post.author_name, page),
    item,
    post_id: post.post_id,
    verb,
    is_hidden: post.is_hidden,
    message: post.message ?? undefined,
  };
}

function createPostRecord(
  ctx: FacebookApiContext,
  input: {
    ownerType: FacebookActorType;
    ownerId: string;
    authorType: FacebookActorType;
    authorId: string;
    authorName: string;
    message?: string | null;
    story?: string | null;
    link?: string | null;
    published?: boolean;
    scheduledPublishTime?: number | null;
    targeting?: unknown;
    feedTargeting?: unknown;
    objectId?: string | null;
    objectType?: "photo" | "video" | null;
    attachedMediaIds?: string[];
    childAttachments?: unknown[];
    statusType?: string;
    fullPicture?: string | null;
    clientId?: string | null;
    clientName?: string | null;
    createdTime?: string;
  },
): FacebookPost {
  const fs = getFacebookStore(ctx.store);
  const numeric = nextFacebookId(ctx.store, "post");
  const postId = makePostId(input.ownerId, numeric);
  const created = input.createdTime ?? facebookTimestamp();
  const client = input.clientId ? fs.oauthClients.findOneBy("client_id", input.clientId) : undefined;
  const post = fs.posts.insert({
    post_id: postId,
    owner_type: input.ownerType,
    owner_id: input.ownerId,
    author_type: input.authorType,
    author_id: input.authorId,
    author_name: input.authorName,
    message: input.message ?? null,
    story: input.story ?? null,
    link: input.link ?? null,
    created_time: created,
    updated_time: created,
    permalink_url: `https://www.facebook.com/${postId}`,
    privacy: {
      value: input.ownerType === "page" ? "EVERYONE" : "SELF",
      description: input.ownerType === "page" ? "Public" : "Only me",
    },
    is_published: input.published ?? true,
    scheduled_publish_time: input.scheduledPublishTime ?? null,
    targeting: input.targeting ?? null,
    feed_targeting: input.feedTargeting ?? null,
    shares_count: 0,
    full_picture: input.fullPicture ?? null,
    object_id: input.objectId ?? null,
    object_type: input.objectType ?? null,
    status_type: input.statusType ?? (input.link ? "shared_story" : "mobile_status_update"),
    application: client
      ? { id: client.client_id, name: client.name }
      : input.clientId
        ? { id: input.clientId, name: input.clientName ?? "Facebook app" }
        : null,
    created_by_client_id: input.clientId ?? null,
    is_hidden: false,
    parent_id: null,
    tagged_page_ids: [],
    backdated_time: null,
    impressions: 0,
    clicks: 0,
    reactions_total: 0,
    attached_media_ids: input.attachedMediaIds ?? [],
    child_attachments: input.childAttachments ?? [],
    deleted: false,
  });
  return post;
}

function invalidPublishPostFields(c: Context<AppEnv>): Response | null {
  const fields = fieldList(c);
  return fields ? requireKnownFields(c, fields, POST_FIELDS) : null;
}

function publishPostResponse(c: Context<AppEnv>, ctx: FacebookApiContext, post: FacebookPost): Response {
  const fields = fieldList(c);
  if (fields) {
    const invalid = requireKnownFields(c, fields, POST_FIELDS);
    if (invalid) return invalid;
    return c.json(serializeFacebookPost(ctx.store, post, fields));
  }
  return c.json({ id: post.post_id });
}

function arrayParam(value: unknown): unknown[] | undefined {
  const parsed = parseJsonValue(value);
  return Array.isArray(parsed) ? parsed : undefined;
}

function createPagePost(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  page: FacebookPage,
  params: Record<string, unknown>,
): Response {
  const authResult = requireFacebookAuth(c, ctx.store, "pages_manage_posts");
  if (authResult instanceof Response) return authResult;
  const auth = authResult.auth;
  const taskError = requirePageTask(c, page, auth.user, ["CREATE_CONTENT", "MANAGE"]);
  if (taskError) return taskError;
  const invalidResponseFields = invalidPublishPostFields(c);
  if (invalidResponseFields) return invalidResponseFields;

  const fs = getFacebookStore(ctx.store);
  const message = typeof params.message === "string" ? params.message : undefined;
  const link = typeof params.link === "string" ? params.link : undefined;
  const attachedInput = params.attached_media === undefined ? [] : arrayParam(params.attached_media);
  if (!attachedInput) return invalidParameterError(c, "attached_media must be a JSON array.");
  const attachedMediaIds: string[] = [];
  for (const item of attachedInput) {
    const id =
      item && typeof item === "object" && !Array.isArray(item)
        ? (item as Record<string, unknown>).media_fbid
        : undefined;
    if (typeof id !== "string" || !id) return invalidParameterError(c, "Each attached_media item requires media_fbid.");
    const photo = fs.photos.findOneBy("photo_id", id);
    if (!photo || photo.deleted || photo.post_id || photo.owner_type !== "page" || photo.owner_id !== page.page_id) {
      return invalidParameterError(c, "attached_media must reference existing unpublished photos owned by the Page.");
    }
    attachedMediaIds.push(id);
  }
  const childAttachments = params.child_attachments === undefined ? [] : arrayParam(params.child_attachments);
  if (!childAttachments) return invalidParameterError(c, "child_attachments must be a JSON array.");
  if (!message && !link && !attachedMediaIds.length && !childAttachments.length) {
    return invalidParameterError(c, "Either message, link, or attached media is required.");
  }
  if (link && !isHttpUrl(link)) return invalidParameterError(c, "link must be a valid HTTP or HTTPS URL.");
  for (const key of ["published", "multi_share_optimized"]) {
    if (invalidBooleanValue(params[key])) return invalidParameterError(c, `${key} must be a boolean.`);
  }
  if (attachedMediaIds.length > 10)
    return invalidParameterError(c, "attached_media cannot contain more than ten photos.");
  if (childAttachments.length) {
    if (!link) return invalidParameterError(c, "link is required when child_attachments is provided.");
    if (
      childAttachments.some((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return true;
        const card = item as Record<string, unknown>;
        return typeof card.link !== "string" || !isHttpUrl(card.link);
      })
    ) {
      return invalidParameterError(c, "Each child_attachments item requires a valid HTTP or HTTPS link.");
    }
  }

  const now = Date.now();
  const scheduled = parseScheduledPublishTime(params.scheduled_publish_time, now);
  if (params.scheduled_publish_time !== undefined && scheduled === undefined) {
    return invalidParameterError(
      c,
      "scheduled_publish_time must be a UNIX timestamp, ISO timestamp, or strtotime-compatible relative time.",
    );
  }
  const published = params.published === undefined ? scheduled === undefined : parseBoolean(params.published, true);
  if (!published && scheduled) {
    const delay = scheduled * 1000 - now;
    if (delay < 10 * 60 * 1000 || delay > 30 * 24 * 60 * 60 * 1000) {
      return invalidParameterError(
        c,
        "The publish date must be between 10 minutes and 30 days from the time of the API request.",
      );
    }
  }

  const latest = postSort(fs.posts.findBy("owner_id", page.page_id).filter((post) => !post.deleted))[0];
  if (
    latest &&
    latest.author_id === page.page_id &&
    latest.message === (message ?? null) &&
    latest.link === (link ?? null) &&
    latest.attached_media_ids.join(",") === attachedMediaIds.join(",")
  ) {
    return duplicatePostError(c);
  }

  const post = createPostRecord(ctx, {
    ownerType: "page",
    ownerId: page.page_id,
    authorType: "page",
    authorId: page.page_id,
    authorName: page.name,
    message,
    link,
    published,
    scheduledPublishTime: published ? null : scheduled,
    targeting: parseJsonValue(params.targeting),
    feedTargeting: parseJsonValue(params.feed_targeting),
    objectId: attachedMediaIds[0] ?? null,
    objectType: attachedMediaIds.length ? "photo" : null,
    attachedMediaIds,
    childAttachments,
    fullPicture: attachedMediaIds[0]
      ? (fs.photos.findOneBy("photo_id", attachedMediaIds[0])?.images[0]?.source ?? null)
      : null,
    clientId: auth.clientId,
  });
  for (const id of attachedMediaIds) {
    const photo = fs.photos.findOneBy("photo_id", id);
    if (photo) fs.photos.update(photo.id, { post_id: post.post_id });
  }
  emitFeedWebhook(ctx, page, postWebhookValue(ctx, page, post, "add"));
  return publishPostResponse(c, ctx, post);
}

function createUserPost(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  user: FacebookUser,
  params: Record<string, unknown>,
): Response {
  const authResult = requireFacebookAuth(c, ctx.store, "user_posts");
  if (authResult instanceof Response) return authResult;
  const auth = authResult.auth;
  if (!auth.user || auth.user.facebook_id !== user.facebook_id) return permissionError(c, "user_posts");
  const invalidResponseFields = invalidPublishPostFields(c);
  if (invalidResponseFields) return invalidResponseFields;
  const message = typeof params.message === "string" ? params.message : undefined;
  const link = typeof params.link === "string" ? params.link : undefined;
  if (!message && !link) return invalidParameterError(c, "Either message or link is required.");
  if (link && !isHttpUrl(link)) return invalidParameterError(c, "link must be a valid HTTP or HTTPS URL.");
  const post = createPostRecord(ctx, {
    ownerType: "user",
    ownerId: user.facebook_id,
    authorType: "user",
    authorId: user.facebook_id,
    authorName: user.name,
    message,
    link,
    clientId: auth.clientId,
  });
  return publishPostResponse(c, ctx, post);
}

function commentTarget(
  ctx: FacebookApiContext,
  resolved: ResolvedObject,
): { objectType: FacebookComment["object_type"]; objectId: string; page?: FacebookPage } | undefined {
  const fs = getFacebookStore(ctx.store);
  if (resolved.kind === "post") {
    const page =
      resolved.post.owner_type === "page" ? fs.pages.findOneBy("page_id", resolved.post.owner_id) : undefined;
    return { objectType: "post", objectId: resolved.post.post_id, page };
  }
  if (resolved.kind === "photo") {
    const page =
      resolved.photo.owner_type === "page" ? fs.pages.findOneBy("page_id", resolved.photo.owner_id) : undefined;
    return { objectType: "photo", objectId: resolved.photo.photo_id, page };
  }
  if (resolved.kind === "video") {
    const page =
      resolved.video.owner_type === "page" ? fs.pages.findOneBy("page_id", resolved.video.owner_id) : undefined;
    return { objectType: "video", objectId: resolved.video.video_id, page };
  }
  if (resolved.kind === "album") {
    const page =
      resolved.album.owner_type === "page" ? fs.pages.findOneBy("page_id", resolved.album.owner_id) : undefined;
    return { objectType: "album", objectId: resolved.album.album_id, page };
  }
  if (resolved.kind === "comment") {
    const parentTarget = resolveObject(ctx, resolved.comment.object_id);
    const parentPage = parentTarget ? commentTarget(ctx, parentTarget)?.page : undefined;
    return { objectType: "comment", objectId: resolved.comment.comment_id, page: parentPage };
  }
  return undefined;
}

function createCommentRecord(
  ctx: FacebookApiContext,
  input: {
    targetType: FacebookComment["object_type"];
    targetId: string;
    parent?: FacebookComment;
    actor: { type: FacebookActorType; id: string; name: string };
    message: string;
    attachmentUrl?: string | null;
  },
): FacebookComment {
  const fs = getFacebookStore(ctx.store);
  const numeric = nextFacebookId(ctx.store, "comment");
  const commentId = `${input.targetId}_${numeric}`;
  const created = facebookTimestamp();
  const parentTargetType = input.parent ? "comment" : input.targetType;
  const comment = fs.comments.insert({
    comment_id: commentId,
    object_type: parentTargetType,
    object_id: input.targetId,
    parent_comment_id: input.parent?.comment_id ?? null,
    author_type: input.actor.type,
    author_id: input.actor.id,
    author_name: input.actor.name,
    message: input.message,
    created_time: created,
    updated_time: created,
    can_comment: true,
    can_reply_privately: input.targetType === "post" || input.targetType === "comment",
    comment_count: 0,
    like_count: 0,
    is_hidden: false,
    is_private: false,
    user_likes: false,
    attachment_url: input.attachmentUrl ?? null,
    deleted: false,
  });
  if (input.parent) {
    fs.comments.update(input.parent.id, { comment_count: input.parent.comment_count + 1 });
  }
  return comment;
}

function createComment(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  resolved: ResolvedObject,
  params: Record<string, unknown>,
): Response {
  const target = commentTarget(ctx, resolved);
  if (!target) return notFoundError(c);
  const scope = target.page ? "pages_manage_engagement" : "user_posts";
  const authResult = requireFacebookAuth(c, ctx.store, scope);
  if (authResult instanceof Response) return authResult;
  const auth = authResult.auth;
  if (target.page) {
    if (!target.page.is_published) return wallPostingError(c);
    const taskError = requirePageTask(c, target.page, auth.user, ["MODERATE", "CREATE_CONTENT"]);
    if (taskError) return taskError;
  }
  const actor = target.page ? pageCommentActor(auth, target.page) : actorFor(auth);
  if (!actor) return wallPostingError(c);
  const message =
    typeof params.message === "string" ? params.message : typeof params.text === "string" ? params.text : undefined;
  if (!message?.trim()) return invalidParameterError(c, "message is required.");
  const attachmentUrl = typeof params.attachment_url === "string" ? params.attachment_url : undefined;
  if (attachmentUrl && !isHttpUrl(attachmentUrl))
    return invalidParameterError(c, "attachment_url must be a valid HTTP or HTTPS URL.");
  if (target.page) {
    const mentions = mentionIds(message);
    if (mentions.length && target.page.settings.OTHERS_TAGGING_THIS_PAGE === false) {
      return invalidParameterError(c, "Others tagging this Page is disabled in the Page settings.");
    }
    const invalidMention = mentions.find((mention) => !validMentionId(ctx, target.page!, mention));
    if (invalidMention) return invalidParameterError(c, `Invalid mention target: ${invalidMention}`);
  }
  const parent = resolved.kind === "comment" ? resolved.comment : undefined;
  const comment = createCommentRecord(ctx, {
    targetType: target.objectType,
    targetId: target.objectId,
    parent,
    actor,
    message,
    attachmentUrl,
  });
  if (target.page) {
    emitFeedWebhook(ctx, target.page, {
      from: facebookActorReference(ctx.store, actor.type, actor.id, actor.name, target.page),
      item: "comment",
      comment_id: comment.comment_id,
      post_id: target.objectType === "post" ? target.objectId : undefined,
      parent_id: parent?.comment_id,
      verb: "add",
      message,
    });
  }
  const fields = fieldList(c);
  if (fields) {
    const invalid = requireKnownFields(c, fields, COMMENT_FIELDS);
    if (invalid) return invalid;
    return c.json(serializeFacebookComment(ctx.store, comment, fields));
  }
  return c.json({ id: comment.comment_id });
}

function listComments(c: Context<AppEnv>, ctx: FacebookApiContext, resolved: ResolvedObject): Response {
  const target = commentTarget(ctx, resolved);
  if (!target) return notFoundError(c);
  const readScope = target.page ? "pages_read_engagement" : "user_posts";
  const authResult = requireFacebookAuth(c, ctx.store, readScope);
  if (authResult instanceof Response) return authResult;
  const fs = getFacebookStore(ctx.store);
  const filter = c.req.query("filter") ?? "toplevel";
  if (!["toplevel", "stream"].includes(filter)) return invalidParameterError(c, "filter must be toplevel or stream.");
  let comments =
    resolved.kind === "comment"
      ? fs.comments.findBy("parent_comment_id", resolved.comment.comment_id)
      : fs.comments
          .findBy("object_id", target.objectId)
          .filter((comment) => filter === "stream" || !comment.parent_comment_id);
  if (filter === "stream" && resolved.kind !== "comment") {
    const top = fs.comments.findBy("object_id", target.objectId);
    const ids = new Set(top.map((comment) => comment.comment_id));
    const queue = [...top];
    while (queue.length) {
      const current = queue.shift()!;
      for (const reply of fs.comments.findBy("parent_comment_id", current.comment_id)) {
        ids.add(reply.comment_id);
        queue.push(reply);
      }
    }
    comments = fs.comments.all().filter((comment) => ids.has(comment.comment_id));
  }
  comments = comments.filter((comment) => !comment.deleted);
  const order = c.req.query("order") === "reverse_chronological" ? "reverse_chronological" : "chronological";
  comments.sort((a, b) =>
    order === "chronological"
      ? timeMs(a.created_time) - timeMs(b.created_time)
      : timeMs(b.created_time) - timeMs(a.created_time),
  );
  const page = paginatedOrError(c, comments, 25, 100);
  if (page instanceof Response) return page;
  const fields = fieldList(c);
  const invalid = requireKnownFields(c, fields, COMMENT_FIELDS);
  if (invalid) return invalid;
  const response: Record<string, unknown> = {
    data: page.data.map((comment) => serializeFacebookComment(ctx.store, comment, fields)),
    paging: page.paging,
  };
  if (parseBoolean(c.req.query("summary"), false)) {
    response.summary = {
      order,
      total_count: comments.length,
    };
  }
  return c.json(response);
}

function likeTarget(
  ctx: FacebookApiContext,
  resolved: ResolvedObject,
): { objectType: "post" | "photo" | "video" | "comment" | "album"; objectId: string } | undefined {
  if (resolved.kind === "post") return { objectType: "post", objectId: resolved.post.post_id };
  if (resolved.kind === "photo") return { objectType: "photo", objectId: resolved.photo.photo_id };
  if (resolved.kind === "video") return { objectType: "video", objectId: resolved.video.video_id };
  if (resolved.kind === "comment") return { objectType: "comment", objectId: resolved.comment.comment_id };
  if (resolved.kind === "album") return { objectType: "album", objectId: resolved.album.album_id };
  return undefined;
}

function listLikes(c: Context<AppEnv>, ctx: FacebookApiContext, resolved: ResolvedObject): Response {
  const target = likeTarget(ctx, resolved);
  if (!target) return notFoundError(c);
  const owningPage = owningPageForResolved(ctx, resolved);
  const authResult = requireFacebookAuth(c, ctx.store, owningPage ? "pages_read_engagement" : "user_posts");
  if (authResult instanceof Response) return authResult;
  const likes = getFacebookStore(ctx.store)
    .likes.findBy("object_id", target.objectId)
    .filter((like) => like.object_type === target.objectType);
  const page = paginatedOrError(c, likes, 25, 100);
  if (page instanceof Response) return page;
  const response: Record<string, unknown> = {
    data: page.data.map((like) => ({ id: like.actor_id, name: like.actor_name })),
    paging: page.paging,
  };
  if (parseBoolean(c.req.query("summary"), false)) response.summary = { total_count: likes.length };
  return c.json(response);
}

function updateLikeCounts(ctx: FacebookApiContext, target: { objectType: string; objectId: string }): void {
  const fs = getFacebookStore(ctx.store);
  const count = fs.likes
    .findBy("object_id", target.objectId)
    .filter((like) => like.object_type === target.objectType).length;
  if (target.objectType === "comment") {
    const comment = fs.comments.findOneBy("comment_id", target.objectId);
    if (comment) fs.comments.update(comment.id, { like_count: count });
  } else if (target.objectType === "post") {
    const post = fs.posts.findOneBy("post_id", target.objectId);
    if (post) fs.posts.update(post.id, { reactions_total: count });
  }
}

function createLike(c: Context<AppEnv>, ctx: FacebookApiContext, resolved: ResolvedObject): Response {
  const target = likeTarget(ctx, resolved);
  if (!target) return notFoundError(c);
  const authResult = requireFacebookAuth(c, ctx.store, "pages_manage_engagement");
  if (authResult instanceof Response) return authResult;
  const auth = authResult.auth;
  const actor = actorFor(auth);
  if (!actor) return invalidTokenError(c);
  const fs = getFacebookStore(ctx.store);
  const existing = fs.likes
    .findBy("object_id", target.objectId)
    .find(
      (like) => like.object_type === target.objectType && like.actor_type === actor.type && like.actor_id === actor.id,
    );
  if (!existing) {
    fs.likes.insert({
      object_type: target.objectType,
      object_id: target.objectId,
      actor_type: actor.type,
      actor_id: actor.id,
      actor_name: actor.name,
      reaction_type: "LIKE",
      created_time: facebookTimestamp(),
    });
    updateLikeCounts(ctx, target);
  }
  return c.json({ success: true });
}

function deleteLike(c: Context<AppEnv>, ctx: FacebookApiContext, resolved: ResolvedObject): Response {
  const target = likeTarget(ctx, resolved);
  if (!target) return notFoundError(c);
  const authResult = requireFacebookAuth(c, ctx.store, "pages_manage_engagement");
  if (authResult instanceof Response) return authResult;
  const actor = actorFor(authResult.auth);
  if (!actor) return invalidTokenError(c);
  const fs = getFacebookStore(ctx.store);
  const existing = fs.likes
    .findBy("object_id", target.objectId)
    .find(
      (like) => like.object_type === target.objectType && like.actor_type === actor.type && like.actor_id === actor.id,
    );
  if (!existing) return invalidParameterError(c, "The object has not been liked by this profile.");
  fs.likes.delete(existing.id);
  updateLikeCounts(ctx, target);
  return c.json({ success: true });
}

function createPhoto(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  owner: ResolvedObject & { kind: "user" | "page" },
  params: Record<string, unknown>,
): Response {
  const isPage = owner.kind === "page";
  const scope = isPage ? "pages_manage_posts" : "user_photos";
  const authResult = requireFacebookAuth(c, ctx.store, scope);
  if (authResult instanceof Response) return authResult;
  const auth = authResult.auth;
  if (isPage) {
    const taskError = requirePageTask(c, owner.page, auth.user, ["CREATE_CONTENT", "MANAGE"]);
    if (taskError) return taskError;
  } else if (!auth.user || auth.user.facebook_id !== owner.user.facebook_id) {
    return permissionError(c, "user_photos");
  }
  const url =
    typeof params.url === "string" ? params.url : typeof params.source === "string" ? params.source : undefined;
  if (!url || !isHttpUrl(url)) return invalidParameterError(c, "url must be a valid HTTP or HTTPS photo URL.");
  const caption =
    typeof params.caption === "string"
      ? params.caption
      : typeof params.message === "string"
        ? params.message
        : typeof params.name === "string"
          ? params.name
          : undefined;
  for (const key of ["no_story", "published"]) {
    if (invalidBooleanValue(params[key])) return invalidParameterError(c, `${key} must be a boolean.`);
  }
  const published = parseBoolean(params.published, true);
  const noStory = parseBoolean(params.no_story, false) || !published;
  const albumId = typeof params.album_id === "string" ? params.album_id : undefined;
  const fs = getFacebookStore(ctx.store);
  const targetOwnerType = isPage ? "page" : "user";
  const targetOwnerId = isPage ? owner.page.page_id : owner.user.facebook_id;
  const album = albumId ? fs.albums.findOneBy("album_id", albumId) : undefined;
  if (albumId && (!album || album.owner_type !== targetOwnerType || album.owner_id !== targetOwnerId)) {
    return invalidParameterError(c, "album_id does not reference an existing album owned by the target.");
  }
  const actor = isPage
    ? { type: "page" as const, id: owner.page.page_id, name: owner.page.name }
    : { type: "user" as const, id: owner.user.facebook_id, name: owner.user.name };
  const photoId = nextFacebookId(ctx.store, "photo");
  const created = facebookTimestamp();
  const width = parseInteger(params.width, 1080);
  const height = parseInteger(params.height, 1080);
  const photo = fs.photos.insert({
    photo_id: photoId,
    owner_type: isPage ? "page" : "user",
    owner_id: isPage ? owner.page.page_id : owner.user.facebook_id,
    author_type: actor.type,
    author_id: actor.id,
    author_name: actor.name,
    post_id: null,
    album_id: albumId ?? null,
    name: caption ?? null,
    alt_text: null,
    alt_text_custom: typeof params.alt_text_custom === "string" ? params.alt_text_custom : null,
    images: [
      { height, source: url, width },
      { height: Math.min(720, height), source: url, width: Math.min(720, width) },
    ],
    link: `https://www.facebook.com/photo.php?fbid=${photoId}`,
    width,
    height,
    created_time: created,
    updated_time: created,
    deleted: false,
  });
  let post: FacebookPost | undefined;
  if (!noStory) {
    post = createPostRecord(ctx, {
      ownerType: isPage ? "page" : "user",
      ownerId: isPage ? owner.page.page_id : owner.user.facebook_id,
      authorType: actor.type,
      authorId: actor.id,
      authorName: actor.name,
      message: caption,
      objectId: photo.photo_id,
      objectType: "photo",
      statusType: "added_photos",
      fullPicture: url,
      clientId: auth.clientId,
    });
    fs.photos.update(photo.id, { post_id: post.post_id });
    if (isPage)
      emitFeedWebhook(ctx, owner.page, {
        ...postWebhookValue(ctx, owner.page, post, "add", "photo"),
        photo_id: photo.photo_id,
      });
  }
  if (albumId) {
    const album = fs.albums.findOneBy("album_id", albumId);
    if (album)
      fs.albums.update(album.id, {
        count: album.count + 1,
        updated_time: created,
        cover_photo: album.cover_photo ?? photo.photo_id,
      });
  }
  const response: Record<string, unknown> = { id: photo.photo_id };
  if (post) response.post_id = post.post_id;
  return c.json(response);
}

function insertVideoRecord(
  ctx: FacebookApiContext,
  input: {
    ownerType: FacebookActorType;
    ownerId: string;
    authorType: FacebookActorType;
    authorId: string;
    authorName: string;
    source: string;
    title?: string | null;
    description?: string | null;
    picture?: string | null;
    length?: number | null;
    kind?: FacebookVideo["video_kind"];
    status?: FacebookVideo["status"];
    liveStatus?: string | null;
    secureStreamUrl?: string | null;
    videoId?: string;
  },
): FacebookVideo {
  const videoId = input.videoId ?? nextFacebookId(ctx.store, "video");
  const created = facebookTimestamp();
  return getFacebookStore(ctx.store).videos.insert({
    video_id: videoId,
    owner_type: input.ownerType,
    owner_id: input.ownerId,
    author_type: input.authorType,
    author_id: input.authorId,
    author_name: input.authorName,
    post_id: null,
    name: input.title ?? null,
    description: input.description ?? null,
    source: input.source,
    picture: input.picture ?? null,
    embed_html: `<iframe src="https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(input.source)}" width="1280" height="720"></iframe>`,
    length: input.length ?? null,
    video_kind: input.kind ?? "video",
    status: input.status ?? readyFacebookVideoStatus(),
    live_status: input.liveStatus ?? null,
    secure_stream_url: input.secureStreamUrl ?? null,
    view_count: 0,
    share_count: 0,
    created_time: created,
    updated_time: created,
    deleted: false,
  });
}

function attachVideoPost(
  ctx: FacebookApiContext,
  video: FacebookVideo,
  input: {
    message?: string | null;
    published?: boolean;
    clientId?: string | null;
    statusType?: string;
    scheduledPublishTime?: number | null;
  },
): FacebookPost {
  const post = createPostRecord(ctx, {
    ownerType: video.owner_type,
    ownerId: video.owner_id,
    authorType: video.author_type,
    authorId: video.author_id,
    authorName: video.author_name,
    message: input.message ?? video.description ?? video.name,
    objectId: video.video_id,
    objectType: "video",
    statusType: input.statusType ?? "added_video",
    published: input.published,
    scheduledPublishTime: input.scheduledPublishTime,
    clientId: input.clientId,
  });
  getFacebookStore(ctx.store).videos.update(video.id, { post_id: post.post_id });
  return post;
}

function createVideo(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  owner: ResolvedObject & { kind: "user" | "page" },
  params: Record<string, unknown>,
): Response {
  const isPage = owner.kind === "page";
  const authResult = requireFacebookAuth(c, ctx.store, isPage ? "pages_manage_posts" : "user_videos");
  if (authResult instanceof Response) return authResult;
  const auth = authResult.auth;
  if (isPage) {
    const taskError = requirePageTask(c, owner.page, auth.user, ["CREATE_CONTENT", "MANAGE"]);
    if (taskError) return taskError;
  } else if (!auth.user || auth.user.facebook_id !== owner.user.facebook_id) {
    return permissionError(c, "user_videos");
  }
  if (invalidBooleanValue(params.published)) return invalidParameterError(c, "published must be a boolean.");
  const fs = getFacebookStore(ctx.store);
  let source =
    typeof params.file_url === "string"
      ? params.file_url
      : typeof params.source === "string"
        ? params.source
        : undefined;
  let inheritedPicture: string | null = null;
  let inheritedLength: number | null = null;
  const crosspostedId = typeof params.crossposted_video_id === "string" ? params.crossposted_video_id : undefined;
  if (crosspostedId) {
    const sourceVideo = fs.videos.findOneBy("video_id", crosspostedId);
    if (!sourceVideo || sourceVideo.deleted) {
      return invalidParameterError(c, "crossposted_video_id does not reference an existing video.");
    }
    const sourcePost = sourceVideo.post_id ? fs.posts.findOneBy("post_id", sourceVideo.post_id) : undefined;
    if (sourceVideo.owner_type === "page" && sourcePost && !sourcePost.is_published) {
      const sourcePage = fs.pages.findOneBy("page_id", sourceVideo.owner_id);
      if (sourcePage) {
        const taskError = requirePageTask(c, sourcePage, auth.user, ["CREATE_CONTENT", "MANAGE"]);
        if (taskError) return taskError;
      }
    }
    source = sourceVideo.source;
    inheritedPicture = sourceVideo.picture;
    inheritedLength = sourceVideo.length;
  }
  const slideshow = parseJsonValue(params.slideshow_spec);
  if (slideshow !== undefined) {
    if (!slideshow || typeof slideshow !== "object" || Array.isArray(slideshow)) {
      return invalidParameterError(c, "slideshow_spec must be a JSON object.");
    }
    const images = arrayParam((slideshow as Record<string, unknown>).images_urls);
    if (
      !images ||
      images.length < 3 ||
      images.length > 7 ||
      images.some((url) => typeof url !== "string" || !isHttpUrl(url))
    ) {
      return invalidParameterError(
        c,
        "slideshow_spec.images_urls must contain three to seven valid HTTP or HTTPS image URLs.",
      );
    }
    source = images[0] as string;
  }
  if (!source || !isHttpUrl(source))
    return invalidParameterError(
      c,
      "file_url, source, crossposted_video_id, or slideshow_spec must provide a valid HTTP or HTTPS video source.",
    );
  const description = typeof params.description === "string" ? params.description : undefined;
  const title =
    typeof params.title === "string" ? params.title : typeof params.name === "string" ? params.name : undefined;
  const actor = isPage
    ? { type: "page" as const, id: owner.page.page_id, name: owner.page.name }
    : { type: "user" as const, id: owner.user.facebook_id, name: owner.user.name };
  const published = parseBoolean(params.published, true);
  const video = insertVideoRecord(ctx, {
    ownerType: isPage ? "page" : "user",
    ownerId: isPage ? owner.page.page_id : owner.user.facebook_id,
    authorType: actor.type,
    authorId: actor.id,
    authorName: actor.name,
    source,
    title,
    description,
    picture: typeof params.picture === "string" ? params.picture : inheritedPicture,
    length: typeof params.length === "number" ? params.length : inheritedLength,
  });
  const post = attachVideoPost(ctx, video, {
    message: description ?? title,
    published,
    clientId: auth.clientId,
  });
  if (isPage)
    emitFeedWebhook(ctx, owner.page, {
      ...postWebhookValue(ctx, owner.page, post, "add", "video"),
      video_id: video.video_id,
    });
  return c.json({ id: video.video_id });
}

function requirePageContentAuth(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  page: FacebookPage,
): FacebookAuthContext | Response {
  const authResult = requireFacebookAuth(c, ctx.store, "pages_manage_posts");
  if (authResult instanceof Response) return authResult;
  const taskError = requirePageTask(c, page, authResult.auth.user, ["CREATE_CONTENT", "MANAGE"]);
  if (taskError) return taskError;
  for (const scope of ["pages_show_list", "pages_read_engagement"]) {
    if (!authResult.auth.scopes.includes(scope)) return permissionError(c, scope);
  }
  return authResult.auth;
}

function createStoryRecord(
  ctx: FacebookApiContext,
  input: {
    page: FacebookPage;
    mediaId: string;
    mediaType: FacebookStory["media_type"];
    postId: string;
  },
): FacebookStory {
  const created = facebookTimestamp();
  return getFacebookStore(ctx.store).stories.insert({
    story_id: nextFacebookId(ctx.store, "story"),
    page_id: input.page.page_id,
    media_id: input.mediaId,
    media_type: input.mediaType,
    post_id: input.postId,
    status: "PUBLISHED",
    url: `https://www.facebook.com/stories/${input.postId}`,
    created_time: created,
  });
}

function createLiveVideo(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  page: FacebookPage,
  params: Record<string, unknown>,
): Response {
  const auth = requirePageContentAuth(c, ctx, page);
  if (auth instanceof Response) return auth;
  if (!auth.scopes.includes("publish_video")) return permissionError(c, "publish_video");
  const status = typeof params.status === "string" ? params.status : "LIVE_NOW";
  if (!["UNPUBLISHED", "LIVE_NOW", "SCHEDULED_UNPUBLISHED", "SCHEDULED_LIVE", "SCHEDULED_CANCELED"].includes(status)) {
    return invalidParameterError(
      c,
      "status must be UNPUBLISHED, LIVE_NOW, SCHEDULED_UNPUBLISHED, SCHEDULED_LIVE, or SCHEDULED_CANCELED.",
    );
  }
  const title = typeof params.title === "string" ? params.title : "";
  const description = typeof params.description === "string" ? params.description : "";
  const videoId = nextFacebookId(ctx.store, "video");
  const secureStreamUrl = `rtmps://live-api-s.facebook.com:443/rtmp/${videoId}`;
  const video = insertVideoRecord(ctx, {
    videoId,
    ownerType: "page",
    ownerId: page.page_id,
    authorType: "page",
    authorId: page.page_id,
    authorName: page.name,
    source: secureStreamUrl,
    title,
    description,
    kind: "live",
    liveStatus: status,
    secureStreamUrl,
  });
  const updated = getFacebookStore(ctx.store).videos.findOneBy("video_id", video.video_id)!;
  const post = attachVideoPost(ctx, updated, {
    message: description || title,
    published: true,
    clientId: auth.clientId,
    statusType: "added_live_video",
  });
  emitFeedWebhook(ctx, page, {
    ...postWebhookValue(ctx, page, post, "add", "video"),
    video_id: updated.video_id,
  });
  return c.json({
    id: updated.video_id,
    stream_url: updated.secure_stream_url,
    secure_stream_url: updated.secure_stream_url,
    stream_secondary_urls: [],
    secure_stream_secondary_urls: [],
    dash_ingest_url: null,
    dash_ingest_secondary_urls: [],
    embed_html: updated.embed_html,
  });
}

const FACEBOOK_AB_TEST_GOALS = new Set([
  "AVG_TIME_WATCHED",
  "COMMENTS",
  "IMPRESSIONS",
  "IMPRESSIONS_UNIQUE",
  "LINK_CLICKS",
  "REACTIONS",
  "REELS_PLAYS",
  "SHARES",
  "VIDEO_VIEWS_60S",
]);

function createAbTest(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  page: FacebookPage,
  params: Record<string, unknown>,
): Response {
  const auth = requirePageContentAuth(c, ctx, page);
  if (auth instanceof Response) return auth;
  for (const scope of [
    "pages_read_engagement",
    "pages_read_user_content",
    "pages_manage_engagement",
    "pages_show_list",
  ]) {
    if (!auth.scopes.includes(scope)) return permissionError(c, scope);
  }
  const name = typeof params.name === "string" ? params.name.trim() : "";
  const description = typeof params.description === "string" ? params.description.trim() : "";
  const optimizationGoal = typeof params.optimization_goal === "string" ? params.optimization_goal : "";
  const controlVideoId = typeof params.control_video_id === "string" ? params.control_video_id : "";
  const experimentInput = arrayParam(params.experiment_video_ids);
  if (!name) return invalidParameterError(c, "name is required.");
  if (!description) return invalidParameterError(c, "description is required.");
  if (!FACEBOOK_AB_TEST_GOALS.has(optimizationGoal)) {
    return invalidParameterError(c, `optimization_goal must be one of: ${[...FACEBOOK_AB_TEST_GOALS].join(", ")}`);
  }
  if (!controlVideoId) return invalidParameterError(c, "control_video_id is required.");
  if (
    !experimentInput ||
    experimentInput.length < 2 ||
    experimentInput.length > 4 ||
    experimentInput.some((id) => typeof id !== "string" || !id)
  ) {
    return invalidParameterError(c, "experiment_video_ids must contain two to four video IDs.");
  }
  const experimentVideoIds = [...new Set(experimentInput as string[])];
  if (experimentVideoIds.length !== experimentInput.length) {
    return invalidParameterError(c, "experiment_video_ids cannot contain duplicate video IDs.");
  }
  if (!experimentVideoIds.includes(controlVideoId)) {
    return invalidParameterError(c, "control_video_id must be included in experiment_video_ids.");
  }
  let duration: number | null = null;
  if (params.duration !== undefined) {
    const parsedDuration = parseInteger(params.duration, Number.NaN);
    if (!Number.isInteger(parsedDuration) || parsedDuration < 1800 || parsedDuration > 604800) {
      return invalidParameterError(c, "duration must be between 1800 and 604800 seconds.");
    }
    duration = parsedDuration;
  }
  let scheduledTimestamp: number | null = null;
  if (params.scheduled_experiment_timestamp !== undefined) {
    const parsedTimestamp = parseInteger(params.scheduled_experiment_timestamp, Number.NaN);
    if (!Number.isInteger(parsedTimestamp)) {
      return invalidParameterError(c, "scheduled_experiment_timestamp must be a UNIX timestamp.");
    }
    scheduledTimestamp = parsedTimestamp;
  }
  const fs = getFacebookStore(ctx.store);
  const videos = experimentVideoIds.map((id) => fs.videos.findOneBy("video_id", id));
  if (
    videos.some(
      (video) =>
        !video ||
        video.deleted ||
        video.owner_type !== "page" ||
        video.owner_id !== page.page_id ||
        video.status.video_status !== "ready" ||
        (video.post_id ? fs.posts.findOneBy("post_id", video.post_id)?.is_published : false),
    )
  ) {
    return invalidParameterError(c, "Experiment videos must be unpublished videos owned by the Page.");
  }
  if (fs.abTests.all().some((test) => test.experiment_video_ids.some((id) => experimentVideoIds.includes(id)))) {
    return invalidParameterError(c, "A video cannot be used in multiple A/B tests.");
  }
  const created = facebookTimestamp();
  const abTest = fs.abTests.insert({
    ab_test_id: nextFacebookId(ctx.store, "ab_test"),
    page_id: page.page_id,
    name,
    description,
    control_video_id: controlVideoId,
    experiment_video_ids: experimentVideoIds,
    optimization_goal: optimizationGoal,
    duration,
    publish_status: "CREATED",
    scheduled_experiment_timestamp: scheduledTimestamp,
    created_time: created,
    updated_time: created,
  });
  return c.json({ id: abTest.ab_test_id });
}

function createPhotoStory(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  page: FacebookPage,
  params: Record<string, unknown>,
): Response {
  const auth = requirePageContentAuth(c, ctx, page);
  if (auth instanceof Response) return auth;
  const photoId = typeof params.photo_id === "string" ? params.photo_id : "";
  const fs = getFacebookStore(ctx.store);
  const photo = fs.photos.findOneBy("photo_id", photoId);
  if (!photo || photo.deleted || photo.post_id || photo.owner_type !== "page" || photo.owner_id !== page.page_id) {
    return invalidParameterError(c, "photo_id must reference an unpublished photo owned by the Page.");
  }
  let post = photo.post_id ? fs.posts.findOneBy("post_id", photo.post_id) : undefined;
  if (!post) {
    post = createPostRecord(ctx, {
      ownerType: "page",
      ownerId: page.page_id,
      authorType: "page",
      authorId: page.page_id,
      authorName: page.name,
      objectId: photo.photo_id,
      objectType: "photo",
      statusType: "added_story",
      fullPicture: photo.images[0]?.source ?? null,
      clientId: auth.clientId,
    });
    fs.photos.update(photo.id, { post_id: post.post_id });
  }
  if (!fs.stories.findOneBy("media_id", photo.photo_id)) {
    createStoryRecord(ctx, { page, mediaId: photo.photo_id, mediaType: "photo", postId: post.post_id });
  }
  return c.json({ success: true, post_id: post.post_id });
}

function graphVersionForUpload(c: Context<AppEnv>): string {
  return c.req.path.match(/\/(v\d+\.\d+)\//)?.[1] ?? "v25.0";
}

function createVideoUpload(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  page: FacebookPage,
  params: Record<string, unknown>,
  kind: "reel" | "story",
): Response {
  const auth = requirePageContentAuth(c, ctx, page);
  if (auth instanceof Response) return auth;
  const phase = typeof params.upload_phase === "string" ? params.upload_phase.toLowerCase() : "";
  const fs = getFacebookStore(ctx.store);
  if (phase === "start") {
    const version = graphVersionForUpload(c);
    const video = insertVideoRecord(ctx, {
      ownerType: "page",
      ownerId: page.page_id,
      authorType: "page",
      authorId: page.page_id,
      authorName: page.name,
      source: `https://rupload.facebook.com/video-upload/${version}/pending`,
      kind,
      status: initialFacebookVideoStatus(),
    });
    return c.json({
      video_id: video.video_id,
      upload_url: `https://rupload.facebook.com/video-upload/${version}/${video.video_id}`,
    });
  }
  if (phase !== "finish") return invalidParameterError(c, "upload_phase must be start or finish.");
  const videoId = typeof params.video_id === "string" ? params.video_id : "";
  const video = fs.videos.findOneBy("video_id", videoId);
  if (
    !video ||
    video.deleted ||
    video.owner_type !== "page" ||
    video.owner_id !== page.page_id ||
    video.video_kind !== kind
  ) {
    return invalidParameterError(c, "video_id does not reference an upload owned by the Page.");
  }
  const videoState = String(params.video_state ?? "PUBLISHED").toUpperCase();
  if (kind === "reel" && !["PUBLISHED", "DRAFT", "SCHEDULED"].includes(videoState)) {
    return invalidParameterError(c, "video_state must be PUBLISHED, DRAFT, or SCHEDULED.");
  }
  let scheduledPublishTime: number | null = null;
  if (kind === "reel" && videoState === "SCHEDULED") {
    const now = Date.now();
    const scheduled = parseScheduledPublishTime(params.scheduled_publish_time, now);
    if (params.scheduled_publish_time === undefined || scheduled === undefined) {
      return invalidParameterError(c, "scheduled_publish_time is required when video_state is SCHEDULED.");
    }
    const delay = scheduled * 1000 - now;
    if (delay < 10 * 60 * 1000 || delay > 30 * 24 * 60 * 60 * 1000) {
      return invalidParameterError(
        c,
        "The publish date must be between 10 minutes and 30 days from the time of the API request.",
      );
    }
    scheduledPublishTime = scheduled;
  }
  if (video.status.uploading_phase.status !== "complete") {
    return invalidParameterError(c, "The video upload must complete before the finish phase.");
  }
  const published = kind === "story" || videoState === "PUBLISHED";
  const description = typeof params.description === "string" ? params.description : video.description;
  fs.videos.update(video.id, {
    description,
    status: readyFacebookVideoStatus(),
    updated_time: facebookTimestamp(),
  });
  const updated = fs.videos.findOneBy("video_id", videoId)!;
  let post = updated.post_id ? fs.posts.findOneBy("post_id", updated.post_id) : undefined;
  if (!post) {
    post = attachVideoPost(ctx, updated, {
      message: description,
      published,
      scheduledPublishTime,
      clientId: auth.clientId,
      statusType: kind === "story" ? "added_story" : "added_video",
    });
  } else {
    fs.posts.update(post.id, {
      is_published: published,
      scheduled_publish_time: scheduledPublishTime,
      updated_time: facebookTimestamp(),
    });
    post = fs.posts.findOneBy("post_id", post.post_id)!;
  }
  if (kind === "story") {
    if (!fs.stories.findOneBy("media_id", updated.video_id)) {
      createStoryRecord(ctx, { page, mediaId: updated.video_id, mediaType: "video", postId: post.post_id });
    }
    return c.json({ success: true, post_id: post.post_id });
  }
  emitFeedWebhook(ctx, page, {
    ...postWebhookValue(ctx, page, post, "add", "video"),
    video_id: updated.video_id,
  });
  return c.json({ success: true, post_id: post.post_id });
}

async function uploadVideoFile(c: Context<AppEnv>, ctx: FacebookApiContext): Promise<Response> {
  const authResult = requireFacebookAuth(c, ctx.store, "pages_manage_posts");
  if (authResult instanceof Response) return authResult;
  const videoId = c.req.param("videoId")!;
  const fs = getFacebookStore(ctx.store);
  const video = fs.videos.findOneBy("video_id", videoId);
  if (!video || video.deleted || !["reel", "story"].includes(video.video_kind)) return notFoundError(c);
  if (video.owner_type === "page") {
    const page = fs.pages.findOneBy("page_id", video.owner_id);
    if (page) {
      const taskError = requirePageTask(c, page, authResult.auth.user, ["CREATE_CONTENT", "MANAGE"]);
      if (taskError) return taskError;
    }
  }
  const fileUrl = c.req.header("file_url") ?? c.req.header("File-Url");
  let source: string;
  if (fileUrl) {
    if (!isHttpUrl(fileUrl)) return invalidParameterError(c, "file_url must be a valid HTTP or HTTPS video URL.");
    source = fileUrl;
  } else {
    const fileSize = parseInteger(c.req.header("file_size"), Number.NaN);
    const offset = parseInteger(c.req.header("offset"), Number.NaN);
    const body = Buffer.from(await c.req.arrayBuffer());
    if (
      !Number.isInteger(fileSize) ||
      fileSize <= 0 ||
      !Number.isInteger(offset) ||
      offset !== 0 ||
      !body.length ||
      body.length !== fileSize
    ) {
      return invalidParameterError(
        c,
        "Uploads require either a valid file_url header or binary video bytes with offset 0 and file_size.",
      );
    }
    source = `https://rupload.facebook.com/video-upload/blob/${video.video_id}`;
  }
  fs.videos.update(video.id, {
    source,
    embed_html: `<iframe src="https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(source)}" width="1280" height="720"></iframe>`,
    status: uploadedFacebookVideoStatus(),
    updated_time: facebookTimestamp(),
  });
  return c.json({ success: true });
}

function serializeAbTest(abTest: FacebookAbTest): Record<string, unknown> {
  return {
    id: abTest.ab_test_id,
    name: abTest.name,
    description: abTest.description,
    control_video_id: abTest.control_video_id,
    experiment_video_ids: abTest.experiment_video_ids,
    optimization_goal: abTest.optimization_goal,
    duration: abTest.duration,
    publish_status: abTest.publish_status,
    scheduled_experiment_timestamp: abTest.scheduled_experiment_timestamp,
    created_time: abTest.created_time,
    creation_time: abTest.created_time,
    updated_time: abTest.updated_time,
  };
}

function pageInsights(c: Context<AppEnv>, page: FacebookPage, metricInput: string | undefined): Response {
  const validMetrics = new Set([
    "page_impressions",
    "page_impressions_unique",
    "page_impressions_paid",
    "page_posts_impressions_unique",
    "page_engaged_users",
    "page_post_engagements",
    "page_fans",
    "page_follows",
    "page_daily_follows",
    "page_video_views",
    "page_views_total",
  ]);
  const metrics = splitCommaList(metricInput ?? "page_impressions_unique");
  const invalid = metrics.find((metric) => !validMetrics.has(metric));
  if (invalid) return invalidParameterError(c, `metric must be one of: ${[...validMetrics].join(", ")}`);
  const end = facebookTimestamp();
  const data = metrics.flatMap((metric) =>
    ["day", "week", "days_28"].map((period) => {
      const base =
        metric === "page_fans" || metric === "page_follows"
          ? page.followers_count
          : Math.max(1, page.fan_count + page.followers_count);
      return {
        name: metric,
        period,
        values: [
          { value: base, end_time: end },
          { value: Math.max(0, Math.floor(base * 0.9)), end_time: end },
        ],
        title: `${period === "day" ? "Daily" : period === "week" ? "Weekly" : "28 Days"} ${metric.replace(/^page_|_/g, " ").trim()}`,
        description: `${period}: Deterministic local ${metric} metric.`,
        id: `${page.page_id}/insights/${metric}/${period}`,
      };
    }),
  );
  return c.json({ data });
}

function postInsights(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  post: FacebookPost,
  metricInput: string | undefined,
): Response {
  const validMetrics = new Set([
    "post_impressions",
    "post_impressions_unique",
    "post_impressions_paid",
    "post_impressions_organic",
    "post_impressions_viral",
    "post_engaged_users",
    "post_negative_feedback",
    "post_clicks",
    "post_clicks_by_type",
    "post_media_view",
    "post_total_media_view_unique",
    "post_video_views",
    "post_comments",
    "post_comments_and_shares",
    "post_reactions_by_type_total",
    "post_reactions_like_total",
    "post_reactions_love_total",
    "post_reactions_wow_total",
    "post_reactions_haha_total",
    "post_reactions_sorry_total",
    "post_reactions_anger_total",
    "post_reactions_total",
  ]);
  const metrics = splitCommaList(metricInput ?? "post_impressions");
  const invalid = metrics.find((metric) => !validMetrics.has(metric));
  if (invalid) return invalidParameterError(c, `metric must be one of: ${[...validMetrics].join(", ")}`);
  const fs = getFacebookStore(ctx.store);
  const likes = Math.max(
    post.reactions_total,
    fs.likes.findBy("object_id", post.post_id).filter((like) => like.object_type === "post").length,
  );
  const comments = fs.comments
    .findBy("object_id", post.post_id)
    .filter((comment) => comment.object_type === "post" && !comment.deleted).length;
  const socialActions = comments + post.shares_count;
  const video = post.object_type === "video" ? fs.videos.findOneBy("video_id", post.object_id ?? "") : undefined;
  const uniqueViews = Math.max(0, Math.floor(post.impressions * 0.8));
  const values: Record<string, unknown> = {
    post_media_view: post.impressions,
    post_total_media_view_unique: uniqueViews,
    post_video_views: video?.view_count ?? 0,
    post_impressions: post.impressions,
    post_impressions_unique: uniqueViews,
    post_impressions_paid: 0,
    post_impressions_organic: post.impressions,
    post_impressions_viral: 0,
    post_engaged_users: likes + comments + post.shares_count + post.clicks,
    post_negative_feedback: 0,
    post_clicks: post.clicks,
    post_clicks_by_type: {
      link_clicks: post.link ? post.clicks : 0,
      other_clicks: post.link ? 0 : post.clicks,
      photo_view: 0,
      video_play: 0,
    },
    post_comments: comments,
    post_comments_and_shares: socialActions,
    post_reactions_by_type_total: {
      like: likes,
      love: 0,
      wow: 0,
      haha: 0,
      sorry: 0,
      anger: 0,
    },
    post_reactions_like_total: likes,
    post_reactions_love_total: 0,
    post_reactions_wow_total: 0,
    post_reactions_haha_total: 0,
    post_reactions_sorry_total: 0,
    post_reactions_anger_total: 0,
    post_reactions_total: post.reactions_total,
  };
  return c.json({
    data: metrics.map((metric) => ({
      name: metric,
      period: "lifetime",
      values: [{ value: values[metric] }],
      title: `Lifetime ${metric.replace(/^post_|_/g, " ").trim()}`,
      description: `Lifetime: Deterministic local ${metric} metric.`,
      id: `${post.post_id}/insights/${metric}/lifetime`,
    })),
  });
}

function videoInsights(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  video: FacebookVideo,
  metricInput: string | undefined,
): Response {
  const validMetrics = new Set([
    "blue_reels_play_count",
    "post_video_social_actions",
    "total_video_views",
    "total_video_views_unique",
    "total_video_complete_views",
    "total_video_10s_views",
    "total_video_avg_time_watched",
    "total_video_view_total_time",
  ]);
  const metrics = splitCommaList(metricInput ?? "total_video_views");
  const invalid = metrics.find((metric) => !validMetrics.has(metric));
  if (invalid) return invalidParameterError(c, `metric must be one of: ${[...validMetrics].join(", ")}`);
  const period = c.req.query("period") ?? "lifetime";
  if (period !== "lifetime") return invalidParameterError(c, "Only lifetime video insights are supported.");
  const fs = getFacebookStore(ctx.store);
  const comments = fs.comments
    .findBy("object_id", video.video_id)
    .filter((comment) => comment.object_type === "video" && !comment.deleted).length;
  const views = video.view_count;
  const socialActions = comments + video.share_count;
  const values: Record<string, number> = {
    blue_reels_play_count: views,
    post_video_social_actions: socialActions,
    total_video_views: views,
    total_video_views_unique: Math.max(0, Math.floor(views * 0.85)),
    total_video_complete_views: Math.max(0, Math.floor(views * 0.4)),
    total_video_10s_views: Math.max(0, Math.floor(views * 0.6)),
    total_video_avg_time_watched: views ? Math.max(1, Math.floor((video.length ?? 30) * 0.5)) : 0,
    total_video_view_total_time: views * Math.max(1, Math.floor((video.length ?? 30) * 0.5)),
  };
  return c.json({
    data: metrics.map((metric) => ({
      name: metric,
      period: "lifetime",
      values: [{ value: values[metric] }],
      title: `Lifetime ${metric.replace(/_/g, " ")}`,
      description: `Lifetime: Deterministic local ${metric} metric.`,
      id: `${video.video_id}/video_insights/${metric}/lifetime`,
    })),
  });
}

function picturePngResponse(): Response {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  return new Response(png, { headers: { "Content-Type": "image/png", "Content-Length": String(png.byteLength) } });
}

function handlePictureEdge(c: Context<AppEnv>, resolved: ResolvedObject): Response {
  let url: string | undefined;
  if (resolved.kind === "user") url = resolved.user.picture_url;
  if (resolved.kind === "page") url = resolved.page.picture_url;
  if (resolved.kind === "photo") url = resolved.photo.images[0]?.source;
  if (!url) return notFoundError(c);
  const type = c.req.query("type") ?? "normal";
  const dimensions: Record<string, number> = { small: 50, normal: 100, large: 200, square: 50 };
  const size = dimensions[type] ?? 100;
  if (c.req.query("redirect") === "false" || c.req.query("redirect") === "0") {
    return c.json({ data: { height: size, is_silhouette: false, url, width: size } });
  }
  return c.redirect(url, 302);
}

function serializeAccounts(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  user: FacebookUser,
  auth: FacebookAuthContext,
): Response {
  const fs = getFacebookStore(ctx.store);
  const rows = fs.pages.all().flatMap((page) => {
    const tasks = userTasks(page, user);
    if (!tasks.length) return [];
    return [
      {
        access_token: pageTokenFor(ctx, user, page, auth),
        category: page.category,
        category_list: page.category_list,
        name: page.name,
        username: page.username,
        link: page.link,
        picture: { data: { height: 50, is_silhouette: false, url: page.picture_url, width: 50 } },
        fan_count: page.fan_count,
        followers_count: page.followers_count,
        id: page.page_id,
        ...(page.instagram_business_account
          ? { instagram_business_account: { id: page.instagram_business_account.instagram_id } }
          : {}),
        tasks,
      },
    ];
  });
  const fields = fieldList(c);
  const allowed = new Set([
    "id",
    "access_token",
    "category",
    "category_list",
    "name",
    "username",
    "link",
    "picture",
    "instagram_business_account",
    "tasks",
    "fan_count",
    "followers_count",
  ]);
  const invalid = requireKnownFields(c, fields, allowed);
  if (invalid) return invalid;
  const page = paginatedOrError(c, rows, 25, 100);
  if (page instanceof Response) return page;
  return c.json({
    data: page.data.map((row) => {
      if (!fields) return row;
      const selected: Record<string, unknown> = {};
      for (const field of fields) if (field in row) selected[field] = row[field as keyof typeof row];
      selected.id = row.id;
      return selected;
    }),
    paging: page.paging,
  });
}

function selectObjectFields(full: Record<string, unknown>, fields: string[] | undefined): Record<string, unknown> {
  if (!fields) return full;
  const selected: Record<string, unknown> = { id: full.id };
  for (const field of fields) if (field in full) selected[field] = full[field];
  return selected;
}

async function objectGet(c: Context<AppEnv>, ctx: FacebookApiContext): Promise<Response> {
  const authResult = authenticateAny(c, ctx);
  if (authResult instanceof Response) return authResult;
  const auth = authResult;
  const objectId = c.req.param("objectId")!;
  const resolved = resolveObject(ctx, objectId, auth);
  if (!resolved) return notFoundError(c);
  const fields = fieldList(c);

  if (resolved.kind === "user") {
    const invalid = requireKnownFields(c, fields, USER_FIELDS);
    if (invalid) return invalid;
    if (auth.isAppToken) return permissionError(c, "public_profile");
    return c.json(serializeFacebookUser(resolved.user, fields));
  }
  if (resolved.kind === "page") {
    const invalid = requireKnownFields(c, fields, PAGE_FIELDS);
    if (invalid) return invalid;
    const body = serializeFacebookPage(resolved.page, fields);
    if (fields?.includes("access_token") && auth.user && userTasks(resolved.page, auth.user).length) {
      body.access_token = pageTokenFor(ctx, auth.user, resolved.page, auth);
    }
    return c.json(body);
  }
  if (resolved.kind === "post") {
    const invalid = requireKnownFields(c, fields, POST_FIELDS);
    if (invalid) return invalid;
    if (!resolved.post.is_published && resolved.post.owner_type === "page") {
      const page = getFacebookStore(ctx.store).pages.findOneBy("page_id", resolved.post.owner_id);
      if (page) {
        const taskError = requirePageTask(c, page, auth.user, ["CREATE_CONTENT", "MANAGE"]);
        if (taskError) return taskError;
      }
    }
    return c.json(serializeFacebookPost(ctx.store, resolved.post, fields));
  }
  if (resolved.kind === "photo") {
    const invalid = requireKnownFields(c, fields, PHOTO_FIELDS);
    if (invalid) return invalid;
    return c.json(serializeFacebookPhoto(resolved.photo, fields));
  }
  if (resolved.kind === "video") {
    const invalid = requireKnownFields(c, fields, VIDEO_FIELDS);
    if (invalid) return invalid;
    if (resolved.video.video_kind === "live" && !auth.scopes.includes("publish_video")) {
      return permissionError(c, "publish_video");
    }
    return c.json(serializeFacebookVideo(resolved.video, fields, ctx.store));
  }
  if (resolved.kind === "ab_test") {
    const invalid = requireKnownFields(c, fields, AB_TEST_FIELDS);
    if (invalid) return invalid;
    const full = serializeAbTest(resolved.abTest);
    return c.json(selectObjectFields(full, fields));
  }
  if (resolved.kind === "album") {
    const invalid = requireKnownFields(c, fields, ALBUM_FIELDS);
    if (invalid) return invalid;
    return c.json(serializeFacebookAlbum(resolved.album, fields));
  }
  if (resolved.kind === "instagram_business") {
    const allowed = new Set(["id", "username", "name", "profile_picture_url"]);
    const invalid = requireKnownFields(c, fields, allowed);
    if (invalid) return invalid;
    const full: Record<string, unknown> = {
      id: resolved.account.instagram_id,
      username: resolved.account.username,
      name: resolved.account.name,
      profile_picture_url: resolved.account.profile_picture_url,
    };
    return c.json(selectObjectFields(full, fields));
  }
  if (resolved.kind === "instagram_container") {
    const allowed = new Set(["id", "status", "status_code", "copyright_check_status"]);
    const invalid = requireKnownFields(c, fields, allowed);
    if (invalid) return invalid;
    const status = resolved.container.status === "PUBLISHED" ? "FINISHED" : resolved.container.status;
    const full: Record<string, unknown> = {
      id: resolved.container.container_id,
      status_code: status,
      status: status === "ERROR" ? "ERROR" : undefined,
      copyright_check_status: {
        matches_found: false,
        status: status === "FINISHED" ? "completed" : "in_progress",
      },
    };
    if (!fields) return c.json(selectObjectFields(full, ["id", "status_code"]));
    const selected = selectObjectFields(full, fields);
    for (const [key, value] of Object.entries(selected)) if (value === undefined) delete selected[key];
    return c.json(selected);
  }
  if (resolved.kind === "instagram_media") {
    const allowed = new Set([
      "id",
      "caption",
      "media_type",
      "media_url",
      "permalink",
      "timestamp",
      "like_count",
      "comments_count",
      "username",
      "children",
    ]);
    const invalid = requireKnownFields(c, fields, allowed);
    if (invalid) return invalid;
    const account = getFacebookStore(ctx.store)
      .pages.all()
      .map((page) => page.instagram_business_account)
      .find((candidate) => candidate?.instagram_id === resolved.media.ig_user_id);
    const full: Record<string, unknown> = {
      id: resolved.media.media_id,
      caption: resolved.media.caption,
      media_type: resolved.media.media_type,
      media_url: resolved.media.media_url,
      permalink: resolved.media.permalink,
      timestamp: resolved.media.timestamp,
      like_count: resolved.media.like_count,
      comments_count: resolved.media.comments_count,
      username: account?.username,
      children: { data: resolved.media.children.map((id) => ({ id })) },
    };
    return c.json(selectObjectFields(full, fields));
  }
  const invalid = requireKnownFields(c, fields, COMMENT_FIELDS);
  if (invalid) return invalid;
  return c.json(serializeFacebookComment(ctx.store, resolved.comment, fields));
}

async function objectPost(c: Context<AppEnv>, ctx: FacebookApiContext): Promise<Response> {
  const objectId = c.req.param("objectId")!;
  const preAuth = resolveFacebookAuth(c, ctx.store);
  if (preAuth instanceof Response) return preAuth;
  const resolved = resolveObject(ctx, objectId, preAuth);
  if (!resolved) return notFoundError(c);
  const params = await readParams(c);

  if (resolved.kind === "page") {
    const authResult = requireFacebookAuth(c, ctx.store, "pages_manage_metadata");
    if (authResult instanceof Response) return authResult;
    const auth = authResult.auth;
    const taskError = requirePageTask(c, resolved.page, auth.user, ["MANAGE"]);
    if (taskError) return taskError;
    const updates: Partial<FacebookPage> = {};
    for (const key of ["name", "about", "bio", "website", "phone"] as const) {
      if (typeof params[key] === "string") updates[key] = params[key] as never;
    }
    for (const key of ["location", "parking", "hours"] as const) {
      if (params[key] !== undefined) {
        const value = parseJsonValue(params[key]);
        if (!value || typeof value !== "object" || Array.isArray(value))
          return invalidParameterError(c, `${key} must be a JSON object.`);
        updates[key] = value as never;
      }
    }
    if (params.emails !== undefined) {
      const parsed = parseJsonValue(params.emails);
      updates.emails = Array.isArray(parsed) ? parsed.map(String) : splitCommaList(params.emails);
    }
    if (!Object.keys(updates).length) return invalidParameterError(c, "No supported Page fields were supplied.");
    getFacebookStore(ctx.store).pages.update(resolved.page.id, updates);
    return c.json({ success: true });
  }

  if (resolved.kind === "post") {
    if (typeof params.message === "string" && mentionIds(params.message).length)
      return createComment(c, ctx, resolved, params);
    const postScope = resolved.post.owner_type === "page" ? "pages_manage_posts" : "user_posts";
    const authResult = requireFacebookAuth(c, ctx.store, postScope);
    if (authResult instanceof Response) return authResult;
    const auth = authResult.auth;
    if (resolved.post.created_by_client_id && resolved.post.created_by_client_id !== auth.clientId) {
      return permissionError(c, "update a post created by the same app");
    }
    if (resolved.post.owner_type === "page") {
      const page = getFacebookStore(ctx.store).pages.findOneBy("page_id", resolved.post.owner_id);
      if (page) {
        const taskError = requirePageTask(c, page, auth.user, ["CREATE_CONTENT", "MANAGE"]);
        if (taskError) return taskError;
      }
    } else if (!auth.user || auth.user.facebook_id !== resolved.post.owner_id) {
      return permissionError(c, "user_posts");
    }
    const updates: Partial<FacebookPost> = { updated_time: facebookTimestamp() };
    if (typeof params.message === "string") updates.message = params.message;
    if (params.is_hidden !== undefined) {
      if (invalidBooleanValue(params.is_hidden)) return invalidParameterError(c, "is_hidden must be a boolean.");
      updates.is_hidden = parseBoolean(params.is_hidden);
    }
    if (params.targeting !== undefined) updates.targeting = parseJsonValue(params.targeting);
    if (params.feed_targeting !== undefined) updates.feed_targeting = parseJsonValue(params.feed_targeting);
    if (
      params.message === undefined &&
      params.is_hidden === undefined &&
      params.targeting === undefined &&
      params.feed_targeting === undefined
    ) {
      return invalidParameterError(c, "No supported Post fields were supplied.");
    }
    getFacebookStore(ctx.store).posts.update(resolved.post.id, updates);
    const updated = getFacebookStore(ctx.store).posts.findOneBy("post_id", resolved.post.post_id)!;
    if (updated.owner_type === "page") {
      const page = getFacebookStore(ctx.store).pages.findOneBy("page_id", updated.owner_id);
      if (page) emitFeedWebhook(ctx, page, postWebhookValue(ctx, page, updated, "edit"));
    }
    return c.json({ success: true });
  }

  if (resolved.kind === "comment") {
    if (typeof params.message === "string" && mentionIds(params.message).length)
      return createComment(c, ctx, resolved, params);
    const owningPage = owningPageForResolved(ctx, resolved);
    const authResult = requireFacebookAuth(c, ctx.store, owningPage ? "pages_manage_engagement" : "user_posts");
    if (authResult instanceof Response) return authResult;
    if (owningPage) {
      const taskError = requirePageTask(c, owningPage, authResult.auth.user, ["MODERATE"]);
      if (taskError) return taskError;
    } else if (!authResult.auth.user || authResult.auth.user.facebook_id !== resolved.comment.author_id) {
      return permissionError(c, "user_posts");
    }
    const updates: Partial<FacebookComment> = { updated_time: facebookTimestamp() };
    if (typeof params.message === "string") updates.message = params.message;
    if (params.is_hidden !== undefined) {
      if (invalidBooleanValue(params.is_hidden)) return invalidParameterError(c, "is_hidden must be a boolean.");
      updates.is_hidden = parseBoolean(params.is_hidden);
    }
    if (params.message === undefined && params.is_hidden === undefined)
      return invalidParameterError(c, "No supported Comment fields were supplied.");
    getFacebookStore(ctx.store).comments.update(resolved.comment.id, updates);
    return c.json({ success: true });
  }

  if (resolved.kind === "photo") {
    const photoScope = resolved.photo.owner_type === "page" ? "pages_manage_posts" : "user_photos";
    const authResult = requireFacebookAuth(c, ctx.store, photoScope);
    if (authResult instanceof Response) return authResult;
    if (resolved.photo.owner_type === "page") {
      const page = getFacebookStore(ctx.store).pages.findOneBy("page_id", resolved.photo.owner_id);
      if (page) {
        const taskError = requirePageTask(c, page, authResult.auth.user, ["CREATE_CONTENT", "MANAGE"]);
        if (taskError) return taskError;
      }
    } else if (!authResult.auth.user || authResult.auth.user.facebook_id !== resolved.photo.owner_id) {
      return permissionError(c, "user_photos");
    }
    const updates: Partial<FacebookPhoto> = { updated_time: facebookTimestamp() };
    if (typeof params.name === "string") updates.name = params.name;
    if (typeof params.alt_text_custom === "string") updates.alt_text_custom = params.alt_text_custom;
    if (params.name === undefined && params.alt_text_custom === undefined)
      return invalidParameterError(c, "No supported Photo fields were supplied.");
    getFacebookStore(ctx.store).photos.update(resolved.photo.id, updates);
    return c.json({ success: true });
  }

  if (resolved.kind === "video") {
    const videoScope = resolved.video.owner_type === "page" ? "pages_manage_posts" : "user_videos";
    const authResult = requireFacebookAuth(c, ctx.store, videoScope);
    if (authResult instanceof Response) return authResult;
    if (resolved.video.owner_type === "page") {
      const page = getFacebookStore(ctx.store).pages.findOneBy("page_id", resolved.video.owner_id);
      if (page) {
        const taskError = requirePageTask(c, page, authResult.auth.user, ["CREATE_CONTENT", "MANAGE"]);
        if (taskError) return taskError;
      }
    } else if (!authResult.auth.user || authResult.auth.user.facebook_id !== resolved.video.owner_id) {
      return permissionError(c, "user_videos");
    }
    if (params.end_live_video !== undefined) {
      if (invalidBooleanValue(params.end_live_video))
        return invalidParameterError(c, "end_live_video must be a boolean.");
      if (!parseBoolean(params.end_live_video)) return invalidParameterError(c, "end_live_video must be true.");
      if (resolved.video.video_kind !== "live")
        return invalidParameterError(c, "end_live_video requires a live video.");
      if (!authResult.auth.scopes.includes("publish_video")) return permissionError(c, "publish_video");
      getFacebookStore(ctx.store).videos.update(resolved.video.id, {
        live_status: "VOD",
        updated_time: facebookTimestamp(),
      });
      return c.json({ id: resolved.video.video_id });
    }
    const updates: Partial<FacebookVideo> = { updated_time: facebookTimestamp() };
    if (typeof params.description === "string") updates.description = params.description;
    if (typeof params.name === "string") updates.name = params.name;
    if (params.description === undefined && params.name === undefined)
      return invalidParameterError(c, "No supported Video fields were supplied.");
    getFacebookStore(ctx.store).videos.update(resolved.video.id, updates);
    return c.json({ success: true });
  }

  return invalidParameterError(c, "This object does not support POST updates.");
}

async function objectDelete(c: Context<AppEnv>, ctx: FacebookApiContext): Promise<Response> {
  const objectId = c.req.param("objectId")!;
  const preAuth = resolveFacebookAuth(c, ctx.store);
  if (preAuth instanceof Response) return preAuth;
  const resolved = resolveObject(ctx, objectId, preAuth);
  if (!resolved) return notFoundError(c);
  const fs = getFacebookStore(ctx.store);

  if (resolved.kind === "post") {
    const postScope = resolved.post.owner_type === "page" ? "pages_manage_posts" : "user_posts";
    const authResult = requireFacebookAuth(c, ctx.store, postScope);
    if (authResult instanceof Response) return authResult;
    const auth = authResult.auth;
    if (resolved.post.created_by_client_id && resolved.post.created_by_client_id !== auth.clientId) {
      return permissionError(c, "delete a post created by the same app");
    }
    if (resolved.post.owner_type === "page") {
      const page = fs.pages.findOneBy("page_id", resolved.post.owner_id);
      if (page) {
        const taskError = requirePageTask(c, page, auth.user, ["CREATE_CONTENT", "MANAGE"]);
        if (taskError) return taskError;
      }
    } else if (!auth.user || auth.user.facebook_id !== resolved.post.owner_id) {
      return permissionError(c, "user_posts");
    }
    fs.posts.update(resolved.post.id, { deleted: true, updated_time: facebookTimestamp() });
    if (resolved.post.owner_type === "page") {
      const page = fs.pages.findOneBy("page_id", resolved.post.owner_id);
      if (page) emitFeedWebhook(ctx, page, postWebhookValue(ctx, page, resolved.post, "remove"));
    }
    return c.json({ success: true });
  }
  if (resolved.kind === "comment") {
    const owningPage = owningPageForResolved(ctx, resolved);
    const authResult = requireFacebookAuth(c, ctx.store, owningPage ? "pages_manage_engagement" : "user_posts");
    if (authResult instanceof Response) return authResult;
    if (owningPage) {
      const taskError = requirePageTask(c, owningPage, authResult.auth.user, ["MODERATE"]);
      if (taskError) return taskError;
    } else if (!authResult.auth.user || authResult.auth.user.facebook_id !== resolved.comment.author_id) {
      return permissionError(c, "user_posts");
    }
    fs.comments.update(resolved.comment.id, { deleted: true, updated_time: facebookTimestamp() });
    if (resolved.comment.parent_comment_id) {
      const parent = fs.comments.findOneBy("comment_id", resolved.comment.parent_comment_id);
      if (parent) {
        const remaining = fs.comments
          .findBy("parent_comment_id", parent.comment_id)
          .filter((reply) => !reply.deleted).length;
        fs.comments.update(parent.id, { comment_count: remaining });
      }
    }
    return c.json({ success: true });
  }
  if (resolved.kind === "photo") {
    const photoScope = resolved.photo.owner_type === "page" ? "pages_manage_posts" : "user_photos";
    const authResult = requireFacebookAuth(c, ctx.store, photoScope);
    if (authResult instanceof Response) return authResult;
    if (resolved.photo.owner_type === "page") {
      const page = fs.pages.findOneBy("page_id", resolved.photo.owner_id);
      if (page) {
        const taskError = requirePageTask(c, page, authResult.auth.user, ["CREATE_CONTENT", "MANAGE"]);
        if (taskError) return taskError;
      }
    } else if (!authResult.auth.user || authResult.auth.user.facebook_id !== resolved.photo.owner_id) {
      return permissionError(c, "user_photos");
    }
    fs.photos.update(resolved.photo.id, { deleted: true, updated_time: facebookTimestamp() });
    return c.json({ success: true });
  }
  if (resolved.kind === "video") {
    const videoScope = resolved.video.owner_type === "page" ? "pages_manage_posts" : "user_videos";
    const authResult = requireFacebookAuth(c, ctx.store, videoScope);
    if (authResult instanceof Response) return authResult;
    if (resolved.video.owner_type === "page") {
      const page = fs.pages.findOneBy("page_id", resolved.video.owner_id);
      if (page) {
        const taskError = requirePageTask(c, page, authResult.auth.user, ["CREATE_CONTENT", "MANAGE"]);
        if (taskError) return taskError;
      }
    } else if (!authResult.auth.user || authResult.auth.user.facebook_id !== resolved.video.owner_id) {
      return permissionError(c, "user_videos");
    }
    fs.videos.update(resolved.video.id, { deleted: true, updated_time: facebookTimestamp() });
    return c.json({ success: true });
  }
  return invalidParameterError(c, "This object does not support DELETE.");
}

async function edgeGet(c: Context<AppEnv>, ctx: FacebookApiContext): Promise<Response> {
  const authResult = authenticateAny(c, ctx);
  if (authResult instanceof Response) return authResult;
  const auth = authResult;
  const objectId = c.req.param("objectId")!;
  const edge = c.req.param("edge")!;
  const resolved = resolveObject(ctx, objectId, auth);
  if (!resolved) return notFoundError(c);
  const fs = getFacebookStore(ctx.store);
  const fields = fieldList(c);

  if (edge === "picture") return handlePictureEdge(c, resolved);
  if (edge === "comments") return listComments(c, ctx, resolved);
  if (edge === "likes") return listLikes(c, ctx, resolved);

  if (resolved.kind === "user") {
    const user = resolved.user;
    if (edge === "businesses") {
      const scoped = authenticate(c, ctx, "business_management");
      if (scoped instanceof Response) return scoped;
      return c.json({ data: [] });
    }
    if (edge === "business_users") {
      const scoped = authenticate(c, ctx, "business_management");
      if (scoped instanceof Response) return scoped;
      if (!scoped.user || scoped.user.facebook_id !== user.facebook_id) {
        return permissionError(c, "the Business Users of the authenticated user");
      }
      return c.json({ data: [] });
    }
    if (edge === "accounts") {
      const scoped = authenticate(c, ctx, "pages_show_list");
      if (scoped instanceof Response) return scoped;
      if (!scoped.user || scoped.user.facebook_id !== user.facebook_id) {
        return permissionError(c, "the Page accounts of the authenticated user");
      }
      return serializeAccounts(c, ctx, user, scoped);
    }
    if (edge === "permissions") {
      const scoped = authenticate(c, ctx);
      if (scoped instanceof Response) return scoped;
      return c.json({ data: scoped.scopes.map((permission) => ({ permission, status: "granted" })) });
    }
    if (edge === "feed" || edge === "posts") {
      const scoped = authenticate(c, ctx, "user_posts");
      if (scoped instanceof Response) return scoped;
      return serializePosts(
        ctx,
        fs.posts.findBy("owner_id", user.facebook_id).filter((post) => !post.deleted),
        c,
      );
    }
    if (edge === "photos") {
      const scoped = authenticate(c, ctx, "user_photos");
      if (scoped instanceof Response) return scoped;
      const photos = fs.photos.findBy("owner_id", user.facebook_id).filter((photo) => !photo.deleted);
      const page = paginatedOrError(c, photos, 25, 100);
      if (page instanceof Response) return page;
      const invalid = requireKnownFields(c, fields, PHOTO_FIELDS);
      if (invalid) return invalid;
      return c.json({ data: page.data.map((photo) => serializeFacebookPhoto(photo, fields)), paging: page.paging });
    }
    if (edge === "videos") {
      const scoped = authenticate(c, ctx, "user_videos");
      if (scoped instanceof Response) return scoped;
      const videos = fs.videos.findBy("owner_id", user.facebook_id).filter((video) => !video.deleted);
      const page = paginatedOrError(c, videos, 25, 100);
      if (page instanceof Response) return page;
      const invalid = requireKnownFields(c, fields, VIDEO_FIELDS);
      if (invalid) return invalid;
      return c.json({
        data: page.data.map((video) => serializeFacebookVideo(video, fields, ctx.store)),
        paging: page.paging,
      });
    }
    if (edge === "albums") {
      const scoped = authenticate(c, ctx, "user_photos");
      if (scoped instanceof Response) return scoped;
      const albums = fs.albums.findBy("owner_id", user.facebook_id);
      const page = paginatedOrError(c, albums, 25, 100);
      if (page instanceof Response) return page;
      const invalid = requireKnownFields(c, fields, ALBUM_FIELDS);
      if (invalid) return invalid;
      return c.json({ data: page.data.map((album) => serializeFacebookAlbum(album, fields)), paging: page.paging });
    }
    if (edge === "likes") {
      const scoped = authenticate(c, ctx, "user_likes");
      if (scoped instanceof Response) return scoped;
      void scoped;
      return c.json({ data: [] });
    }
  }

  if (resolved.kind === "page") {
    const pageObject = resolved.page;
    if (edge === "feed" || edge === "posts" || edge === "published_posts" || edge === "visitor_posts") {
      const scoped = authenticate(c, ctx, "pages_read_engagement");
      if (scoped instanceof Response) return scoped;
      let posts = fs.posts.findBy("owner_id", pageObject.page_id).filter((post) => !post.deleted);
      if (edge === "posts")
        posts = posts.filter((post) => post.author_type === "page" && post.author_id === pageObject.page_id);
      if (edge === "published_posts")
        posts = posts.filter(
          (post) => post.author_type === "page" && post.author_id === pageObject.page_id && post.is_published,
        );
      if (edge === "visitor_posts")
        posts = posts.filter((post) => post.author_type !== "page" || post.author_id !== pageObject.page_id);
      if (!canPerformTask(pageObject, scoped.user, ["CREATE_CONTENT", "MANAGE"])) {
        posts = posts.filter((post) => post.is_published);
      }
      return serializePosts(ctx, posts, c);
    }
    if (edge === "photos") {
      const scoped = authenticate(c, ctx, "pages_read_engagement");
      if (scoped instanceof Response) return scoped;
      const photos = fs.photos.findBy("owner_id", pageObject.page_id).filter((photo) => !photo.deleted);
      const page = paginatedOrError(c, photos, 25, 100);
      if (page instanceof Response) return page;
      const invalid = requireKnownFields(c, fields, PHOTO_FIELDS);
      if (invalid) return invalid;
      return c.json({ data: page.data.map((photo) => serializeFacebookPhoto(photo, fields)), paging: page.paging });
    }
    if (edge === "videos") {
      const scoped = authenticate(c, ctx, "pages_read_engagement");
      if (scoped instanceof Response) return scoped;
      const videos = fs.videos.findBy("owner_id", pageObject.page_id).filter((video) => !video.deleted);
      const page = paginatedOrError(c, videos, 25, 100);
      if (page instanceof Response) return page;
      const invalid = requireKnownFields(c, fields, VIDEO_FIELDS);
      if (invalid) return invalid;
      return c.json({
        data: page.data.map((video) => serializeFacebookVideo(video, fields, ctx.store)),
        paging: page.paging,
      });
    }
    if (edge === "video_reels") {
      const scoped = authenticate(c, ctx, "pages_read_engagement");
      if (scoped instanceof Response) return scoped;
      const videos = fs.videos
        .findBy("owner_id", pageObject.page_id)
        .filter((video) => !video.deleted && video.video_kind === "reel");
      const page = paginatedOrError(c, videos, 25, 100);
      if (page instanceof Response) return page;
      const invalid = requireKnownFields(c, fields, VIDEO_FIELDS);
      if (invalid) return invalid;
      return c.json({
        data: page.data.map((video) => serializeFacebookVideo(video, fields, ctx.store)),
        paging: page.paging,
      });
    }
    if (edge === "stories") {
      const scoped = authenticate(c, ctx, "pages_read_engagement");
      if (scoped instanceof Response) return scoped;
      const rows = fs.stories
        .findBy("page_id", pageObject.page_id)
        .sort((a, b) => timeMs(b.created_time) - timeMs(a.created_time))
        .map((story) => ({
          media_id: story.media_id,
          post_id: story.post_id,
          status: story.status,
          url: story.url,
        }));
      const page = paginatedOrError(c, rows, 25, 100);
      if (page instanceof Response) return page;
      return c.json({ data: page.data, paging: page.paging });
    }
    if (edge === "ab_tests") {
      const scoped = authenticate(c, ctx, "pages_read_engagement");
      if (scoped instanceof Response) return scoped;
      const rows = fs.abTests
        .findBy("page_id", pageObject.page_id)
        .sort((a, b) => timeMs(b.created_time) - timeMs(a.created_time))
        .map((test) => serializeAbTest(test));
      const page = paginatedOrError(c, rows, 25, 100);
      if (page instanceof Response) return page;
      return c.json({ data: page.data, paging: page.paging });
    }
    if (edge === "albums") {
      const scoped = authenticate(c, ctx, "pages_read_engagement");
      if (scoped instanceof Response) return scoped;
      const albums = fs.albums.findBy("owner_id", pageObject.page_id);
      const page = paginatedOrError(c, albums, 25, 100);
      if (page instanceof Response) return page;
      const invalid = requireKnownFields(c, fields, ALBUM_FIELDS);
      if (invalid) return invalid;
      return c.json({ data: page.data.map((album) => serializeFacebookAlbum(album, fields)), paging: page.paging });
    }
    if (edge === "tagged") {
      const scoped = authenticate(c, ctx, "pages_read_engagement");
      if (scoped instanceof Response) return scoped;
      return serializePosts(
        ctx,
        fs.posts.all().filter((post) => !post.deleted && post.tagged_page_ids.includes(pageObject.page_id)),
        c,
      );
    }
    if (edge === "settings") {
      const scoped = authenticate(c, ctx, "pages_manage_metadata");
      if (scoped instanceof Response) return scoped;
      const taskError = requirePageTask(c, pageObject, scoped.user, ["MANAGE"]);
      if (taskError) return taskError;
      return c.json({ data: Object.entries(pageObject.settings).map(([setting, value]) => ({ setting, value })) });
    }
    if (edge === "roles") {
      const scoped = authenticate(c, ctx, "pages_read_engagement");
      if (scoped instanceof Response) return scoped;
      const taskError = requirePageTask(c, pageObject, scoped.user, ["MANAGE"]);
      if (taskError) return taskError;
      return c.json({
        data: pageObject.roles.flatMap((role) => {
          const user = fs.users.findOneBy("facebook_id", role.user_facebook_id);
          return user ? [{ name: user.name, id: pageScopedUserId(pageObject.id, user.id), tasks: role.tasks }] : [];
        }),
      });
    }
    if (edge === "subscribed_apps") {
      const scoped = authenticate(c, ctx, "pages_manage_metadata");
      if (scoped instanceof Response) return scoped;
      const rows = fs.pageSubscriptions
        .findBy("page_id", pageObject.page_id)
        .filter((subscription) => subscription.active)
        .flatMap((subscription) => {
          const client = fs.oauthClients.findOneBy("client_id", subscription.client_id);
          return client
            ? [{ category: client.category, link: client.link, name: client.name, id: client.client_id }]
            : [];
        });
      return c.json({ data: rows });
    }
    if (edge === "insights") {
      const scoped = authenticate(c, ctx, "read_insights");
      if (scoped instanceof Response) return scoped;
      const taskError = requirePageTask(c, pageObject, scoped.user, ["ANALYZE"]);
      if (taskError) return taskError;
      return pageInsights(c, pageObject, c.req.query("metric"));
    }
    if (edge === "blocked") {
      const scoped = authenticate(c, ctx, "pages_manage_engagement");
      if (scoped instanceof Response) return scoped;
      const taskError = requirePageTask(c, pageObject, scoped.user, ["MODERATE", "MANAGE"]);
      if (taskError) return taskError;
      const blocked = getBlockedUsers(ctx.store)[pageObject.page_id] ?? [];
      const rows = blocked.map((id) => {
        const user = userForPageScopedId(ctx, pageObject, id);
        return { id, name: user?.name };
      });
      return c.json({ data: rows });
    }
    if (edge === "ratings") {
      const scoped = authenticate(c, ctx, "pages_read_engagement");
      if (scoped instanceof Response) return scoped;
      const rows = fs.reviews.findBy("page_id", pageObject.page_id).map((review) => ({
        created_time: String(Math.floor(timeMs(review.created_time) / 1000)),
        recommendation_type: review.recommendation_type,
        review_text: review.review_text,
        reviewer: {
          name: review.reviewer_name,
          id: pageScopedUserId(pageObject.id, fs.users.findOneBy("facebook_id", review.reviewer_user_id)?.id ?? 0),
        },
      }));
      const page = paginatedOrError(c, rows, 25, 100);
      if (page instanceof Response) return page;
      return c.json({ data: page.data, paging: page.paging });
    }
  }

  if (resolved.kind === "album" && edge === "photos") {
    const photos = fs.photos.findBy("album_id", resolved.album.album_id).filter((photo) => !photo.deleted);
    const page = paginatedOrError(c, photos, 25, 100);
    if (page instanceof Response) return page;
    const invalid = requireKnownFields(c, fields, PHOTO_FIELDS);
    if (invalid) return invalid;
    return c.json({ data: page.data.map((photo) => serializeFacebookPhoto(photo, fields)), paging: page.paging });
  }

  if (resolved.kind === "video" && edge === "video_insights") {
    const scoped = authenticate(c, ctx, "read_insights");
    if (scoped instanceof Response) return scoped;
    if (!scoped.scopes.includes("pages_manage_engagement")) return permissionError(c, "pages_manage_engagement");
    if (resolved.video.owner_type === "page") {
      const page = fs.pages.findOneBy("page_id", resolved.video.owner_id);
      if (page) {
        const taskError = requirePageTask(c, page, scoped.user, ["ANALYZE"]);
        if (taskError) return taskError;
      }
    }
    return videoInsights(c, ctx, resolved.video, c.req.query("metric"));
  }

  if ((resolved.kind === "post" || resolved.kind === "photo" || resolved.kind === "video") && edge === "insights") {
    const scoped = authenticate(c, ctx, "read_insights");
    if (scoped instanceof Response) return scoped;
    const post =
      resolved.kind === "post"
        ? resolved.post
        : resolved.kind === "photo"
          ? fs.posts.findOneBy("post_id", resolved.photo.post_id ?? "")
          : fs.posts.findOneBy("post_id", resolved.video.post_id ?? "");
    if (!post) return notFoundError(c, "No post is attached to this object.");
    if (post.owner_type === "page") {
      const page = fs.pages.findOneBy("page_id", post.owner_id);
      if (page) {
        const taskError = requirePageTask(c, page, scoped.user, ["ANALYZE"]);
        if (taskError) return taskError;
      }
    }
    return postInsights(c, ctx, post, c.req.query("metric"));
  }

  if (resolved.kind === "instagram_business" && edge === "insights") {
    const access = requireInstagramInsightAccess(c, ctx, resolved.account);
    if (access instanceof Response) return access;
    return instagramAccountInsights(c, ctx, resolved.account);
  }
  if (resolved.kind === "instagram_media" && edge === "insights") {
    const account = fs.pages
      .all()
      .map((page) => page.instagram_business_account)
      .find((candidate) => candidate?.instagram_id === resolved.media.ig_user_id);
    if (!account) return notFoundError(c);
    const access = requireInstagramInsightAccess(c, ctx, account);
    if (access instanceof Response) return access;
    return instagramMediaInsights(c, resolved.media);
  }

  if (edge === "sharedposts") {
    return c.json({ data: [] });
  }

  return invalidParameterError(c, `Unknown edge: ${edge}`);
}

function instagramPageFor(
  ctx: FacebookApiContext,
  account: NonNullable<FacebookPage["instagram_business_account"]>,
): FacebookPage | undefined {
  return getFacebookStore(ctx.store)
    .pages.all()
    .find((page) => page.instagram_business_account?.instagram_id === account.instagram_id);
}

function instagramInsightValue(metric: string, media: FacebookInstagramMedia[]): number {
  const likes = media.reduce((sum, item) => sum + item.like_count, 0);
  const comments = media.reduce((sum, item) => sum + item.comments_count, 0);
  const interactions = likes + comments;
  const values: Record<string, number> = {
    follower_count: 0,
    reach: interactions,
    likes,
    views: interactions,
    comments,
    shares: 0,
    saves: 0,
    replies: comments,
    saved: 0,
  };
  return values[metric] ?? 0;
}

function instagramAccountInsights(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  account: NonNullable<FacebookPage["instagram_business_account"]>,
): Response {
  const metrics = splitCommaList(c.req.query("metric"));
  if (!metrics.length) return invalidParameterError(c, "The metric parameter is required.");
  const valid = new Set(["follower_count", "reach", "likes", "views", "comments", "shares", "saves", "replies"]);
  const invalid = metrics.find((metric) => !valid.has(metric));
  if (invalid) return invalidParameterError(c, `Invalid metric: ${invalid}`);
  const media = getFacebookStore(ctx.store).instagramMedia.findBy("ig_user_id", account.instagram_id);
  const period = splitCommaList(c.req.query("period"))[0] ?? "day";
  const end = facebookTimestamp();
  const totalValue = c.req.query("metric_type") === "total_value";
  return c.json({
    data: metrics.map((metric) => {
      const value =
        metric === "follower_count"
          ? (instagramPageFor(ctx, account)?.followers_count ?? 0)
          : instagramInsightValue(metric, media);
      return {
        name: metric,
        period,
        ...(totalValue ? { total_value: { value } } : { values: [{ value, end_time: end }] }),
        title: metric.replaceAll("_", " "),
        description: `Local deterministic ${metric} metric`,
        id: `${account.instagram_id}/insights/${metric}/${period}`,
      };
    }),
  });
}

function instagramMediaInsights(c: Context<AppEnv>, media: FacebookInstagramMedia): Response {
  const metrics = splitCommaList(c.req.query("metric"));
  if (!metrics.length) return invalidParameterError(c, "The metric parameter is required.");
  const valid = new Set(["views", "reach", "saved", "likes", "comments", "shares", "saves"]);
  const invalid = metrics.find((metric) => !valid.has(metric));
  if (invalid) return invalidParameterError(c, `Invalid metric: ${invalid}`);
  const interactions = media.like_count + media.comments_count;
  const values: Record<string, number> = {
    views: interactions,
    reach: interactions,
    saved: 0,
    saves: 0,
    likes: media.like_count,
    comments: media.comments_count,
    shares: 0,
  };
  return c.json({
    data: metrics.map((metric) => ({
      name: metric,
      period: "lifetime",
      values: [{ value: values[metric] ?? 0 }],
      title: metric.replaceAll("_", " "),
      description: `Local deterministic ${metric} metric`,
      id: `${media.media_id}/insights/${metric}/lifetime`,
    })),
  });
}

function requireInstagramInsightAccess(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  account: NonNullable<FacebookPage["instagram_business_account"]>,
): Response | null {
  const auth = requireFacebookAuth(c, ctx.store, "instagram_manage_insights");
  if (auth instanceof Response) return auth;
  const page = instagramPageFor(ctx, account);
  if (!page) return notFoundError(c);
  const taskError = requirePageTask(c, page, auth.auth.user, ["ANALYZE", "MANAGE"]);
  if (taskError) return taskError;
  return null;
}

function createInstagramMediaContainer(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  account: NonNullable<FacebookPage["instagram_business_account"]>,
  params: Record<string, unknown>,
): Response {
  const authResult = requireFacebookAuth(c, ctx.store, "instagram_content_publish");
  if (authResult instanceof Response) return authResult;
  const page = instagramPageFor(ctx, account);
  if (!page) return notFoundError(c);
  const taskError = requirePageTask(c, page, authResult.auth.user, ["CREATE_CONTENT", "MANAGE"]);
  if (taskError) return taskError;

  const requestedType = typeof params.media_type === "string" ? params.media_type.toUpperCase() : undefined;
  const imageUrl = typeof params.image_url === "string" ? params.image_url : undefined;
  const videoUrl = typeof params.video_url === "string" ? params.video_url : undefined;
  const children = splitCommaList(String(params.children ?? ""));
  let mediaType: "IMAGE" | "VIDEO" | "CAROUSEL" | "REELS" | "STORIES";
  if (requestedType === "CAROUSEL" || children.length) mediaType = "CAROUSEL";
  else if (requestedType === "REELS" || requestedType === "STORIES") mediaType = requestedType;
  else if (videoUrl || requestedType === "VIDEO") mediaType = "VIDEO";
  else mediaType = "IMAGE";
  const mediaUrl = mediaType === "IMAGE" ? imageUrl : mediaType === "STORIES" ? (videoUrl ?? imageUrl) : videoUrl;
  if (mediaType === "CAROUSEL") {
    if (!children.length) return invalidParameterError(c, "children is required for carousel media.");
  } else if (!mediaUrl) {
    return invalidParameterError(
      c,
      mediaType === "IMAGE"
        ? "image_url is required."
        : mediaType === "STORIES"
          ? "image_url or video_url is required."
          : "video_url is required.",
    );
  }
  if (mediaUrl && !isHttpUrl(mediaUrl)) return invalidParameterError(c, "Media URL must be a valid HTTP or HTTPS URL.");
  const caption = typeof params.caption === "string" ? params.caption : null;
  const now = facebookTimestamp();
  const container = getFacebookStore(ctx.store).instagramContainers.insert({
    container_id: nextFacebookId(ctx.store, "instagram_container"),
    ig_user_id: account.instagram_id,
    page_id: page.page_id,
    media_type: mediaType,
    media_url: mediaUrl ?? null,
    caption,
    children,
    status: "FINISHED",
    created_time: now,
  });
  return c.json({ id: container.container_id });
}

function publishInstagramMedia(
  c: Context<AppEnv>,
  ctx: FacebookApiContext,
  account: NonNullable<FacebookPage["instagram_business_account"]>,
  params: Record<string, unknown>,
): Response {
  const authResult = requireFacebookAuth(c, ctx.store, "instagram_content_publish");
  if (authResult instanceof Response) return authResult;
  const page = instagramPageFor(ctx, account);
  if (!page) return notFoundError(c);
  const taskError = requirePageTask(c, page, authResult.auth.user, ["CREATE_CONTENT", "MANAGE"]);
  if (taskError) return taskError;
  const creationId = typeof params.creation_id === "string" ? params.creation_id : "";
  const fs = getFacebookStore(ctx.store);
  const container = fs.instagramContainers.findOneBy("container_id", creationId);
  if (!container || container.ig_user_id !== account.instagram_id)
    return invalidParameterError(
      c,
      "creation_id does not reference a finished media container for this Instagram account.",
    );
  if (container.status !== "FINISHED") return invalidParameterError(c, "The media container is not ready to publish.");
  const mediaId = nextFacebookId(ctx.store, "instagram_media");
  const now = facebookTimestamp();
  const media = fs.instagramMedia.insert({
    media_id: mediaId,
    ig_user_id: account.instagram_id,
    page_id: page.page_id,
    caption: container.caption,
    media_type: container.media_type,
    media_url: container.media_url,
    children: [...container.children],
    permalink: `https://www.instagram.com/p/${mediaId}/`,
    timestamp: now,
    like_count: 0,
    comments_count: 0,
  });
  fs.instagramContainers.update(container.id, { status: "PUBLISHED" });
  return c.json({ id: media.media_id });
}

async function edgePost(c: Context<AppEnv>, ctx: FacebookApiContext): Promise<Response> {
  const objectId = c.req.param("objectId")!;
  const edge = c.req.param("edge")!;
  const preAuth = resolveFacebookAuth(c, ctx.store);
  if (preAuth instanceof Response) return preAuth;
  const resolved = resolveObject(ctx, objectId, preAuth);
  if (!resolved) return notFoundError(c);
  const params = await readParams(c);

  if (edge === "comments") return createComment(c, ctx, resolved, params);
  if (edge === "likes") return createLike(c, ctx, resolved);
  if (resolved.kind === "instagram_business" && edge === "media")
    return createInstagramMediaContainer(c, ctx, resolved.account, params);
  if (resolved.kind === "instagram_business" && edge === "media_publish")
    return publishInstagramMedia(c, ctx, resolved.account, params);

  if ((resolved.kind === "page" || resolved.kind === "user") && edge === "feed") {
    return resolved.kind === "page"
      ? createPagePost(c, ctx, resolved.page, params)
      : createUserPost(c, ctx, resolved.user, params);
  }
  if ((resolved.kind === "page" || resolved.kind === "user") && edge === "photos") {
    return createPhoto(c, ctx, resolved as ResolvedObject & { kind: "user" | "page" }, params);
  }
  if ((resolved.kind === "page" || resolved.kind === "user") && edge === "videos") {
    return createVideo(c, ctx, resolved as ResolvedObject & { kind: "user" | "page" }, params);
  }
  if (resolved.kind === "page" && edge === "live_videos") return createLiveVideo(c, ctx, resolved.page, params);
  if (resolved.kind === "page" && edge === "ab_tests") return createAbTest(c, ctx, resolved.page, params);
  if (resolved.kind === "page" && edge === "photo_stories") return createPhotoStory(c, ctx, resolved.page, params);
  if (resolved.kind === "page" && edge === "video_stories")
    return createVideoUpload(c, ctx, resolved.page, params, "story");
  if (resolved.kind === "page" && edge === "video_reels")
    return createVideoUpload(c, ctx, resolved.page, params, "reel");

  if (resolved.kind === "page" && edge === "settings") {
    const auth = authenticate(c, ctx, "pages_manage_metadata");
    if (auth instanceof Response) return auth;
    const taskError = requirePageTask(c, resolved.page, auth.user, ["MANAGE"]);
    if (taskError) return taskError;
    const option = parseJsonValue(params.option);
    if (!option || typeof option !== "object" || Array.isArray(option))
      return invalidParameterError(c, "option must be a JSON object.");
    const updates = { ...resolved.page.settings };
    for (const [key, value] of Object.entries(option as Record<string, unknown>)) {
      if (!(key in updates)) return invalidParameterError(c, `Unknown Page setting: ${key}`);
      if (invalidBooleanValue(value)) return invalidParameterError(c, `Setting ${key} must be a boolean.`);
      updates[key] = parseBoolean(value);
    }
    getFacebookStore(ctx.store).pages.update(resolved.page.id, { settings: updates });
    return c.json({ success: true });
  }

  if (resolved.kind === "page" && edge === "blocked") {
    const auth = authenticate(c, ctx, "pages_manage_engagement");
    if (auth instanceof Response) return auth;
    const taskError = requirePageTask(c, resolved.page, auth.user, ["MODERATE", "MANAGE"]);
    if (taskError) return taskError;
    const psid = typeof params.user === "string" ? params.user : undefined;
    if (!psid || !userForPageScopedId(ctx, resolved.page, psid))
      return invalidParameterError(c, "user must be a valid Page-scoped user ID.");
    const blocked = getBlockedUsers(ctx.store);
    const existing = blocked[resolved.page.page_id] ?? [];
    if (!existing.includes(psid)) blocked[resolved.page.page_id] = [...existing, psid];
    return c.json({ [psid]: true });
  }

  if (resolved.kind === "page" && edge === "subscribed_apps") {
    const auth = authenticate(c, ctx, "pages_manage_metadata");
    if (auth instanceof Response) return auth;
    const taskError = requirePageTask(c, resolved.page, auth.user, ["CREATE_CONTENT", "MANAGE", "MODERATE"]);
    if (taskError) return taskError;
    const fields = splitCommaList(String(params.subscribed_fields ?? "feed"));
    const invalid = fields.find((field) => !["feed", "messages"].includes(field));
    if (invalid) return invalidParameterError(c, `Unsupported subscribed field: ${invalid}`);
    const fs = getFacebookStore(ctx.store);
    const existing = fs.pageSubscriptions
      .findBy("page_id", resolved.page.page_id)
      .find((subscription) => subscription.client_id === auth.clientId);
    if (existing) fs.pageSubscriptions.update(existing.id, { subscribed_fields: [...new Set(fields)], active: true });
    else {
      fs.pageSubscriptions.insert({
        page_id: resolved.page.page_id,
        client_id: auth.clientId,
        subscribed_fields: [...new Set(fields)],
        active: true,
      });
    }
    return c.json({ success: "true" });
  }

  return invalidParameterError(c, `Unknown edge: ${edge}`);
}

async function edgeDelete(c: Context<AppEnv>, ctx: FacebookApiContext): Promise<Response> {
  const objectId = c.req.param("objectId")!;
  const edge = c.req.param("edge")!;
  const preAuth = resolveFacebookAuth(c, ctx.store);
  if (preAuth instanceof Response) return preAuth;
  const resolved = resolveObject(ctx, objectId, preAuth);
  if (!resolved) return notFoundError(c);
  if (edge === "likes") return deleteLike(c, ctx, resolved);
  if (resolved.kind === "page" && edge === "blocked") {
    const auth = authenticate(c, ctx, "pages_manage_engagement");
    if (auth instanceof Response) return auth;
    const taskError = requirePageTask(c, resolved.page, auth.user, ["MODERATE", "MANAGE"]);
    if (taskError) return taskError;
    const psid = c.req.query("user");
    if (!psid) return invalidParameterError(c, "user is required.");
    const blocked = getBlockedUsers(ctx.store);
    blocked[resolved.page.page_id] = (blocked[resolved.page.page_id] ?? []).filter((id) => id !== psid);
    return c.json({ success: true });
  }
  if (resolved.kind === "page" && edge === "subscribed_apps") {
    const auth = authenticate(c, ctx, "pages_manage_metadata");
    if (auth instanceof Response) return auth;
    const fs = getFacebookStore(ctx.store);
    for (const subscription of fs.pageSubscriptions
      .findBy("page_id", resolved.page.page_id)
      .filter((item) => item.client_id === auth.clientId)) {
      fs.pageSubscriptions.update(subscription.id, { active: false });
    }
    return c.json({ success: true });
  }
  return invalidParameterError(c, `Unknown edge: ${edge}`);
}

async function metricGet(c: Context<AppEnv>, ctx: FacebookApiContext): Promise<Response> {
  const objectId = c.req.param("objectId")!;
  const metric = c.req.param("metric")!;
  const preAuth = resolveFacebookAuth(c, ctx.store);
  if (preAuth instanceof Response) return preAuth;
  const resolved = resolveObject(ctx, objectId, preAuth);
  if (!resolved) return notFoundError(c);
  const scoped = authenticate(c, ctx, "read_insights");
  if (scoped instanceof Response) return scoped;
  const fs = getFacebookStore(ctx.store);
  const insightPage =
    resolved.kind === "page"
      ? resolved.page
      : resolved.kind === "post" && resolved.post.owner_type === "page"
        ? fs.pages.findOneBy("page_id", resolved.post.owner_id)
        : resolved.kind === "video" && resolved.video.owner_type === "page"
          ? fs.pages.findOneBy("page_id", resolved.video.owner_id)
          : undefined;
  if (insightPage) {
    const taskError = requirePageTask(c, insightPage, scoped.user, ["ANALYZE"]);
    if (taskError) return taskError;
  }
  if (resolved.kind === "video" && !scoped.scopes.includes("pages_manage_engagement")) {
    return permissionError(c, "pages_manage_engagement");
  }
  if (resolved.kind === "page") return pageInsights(c, resolved.page, metric);
  if (resolved.kind === "post") return postInsights(c, ctx, resolved.post, metric);
  if (resolved.kind === "video") return videoInsights(c, ctx, resolved.video, metric);
  return invalidParameterError(c, "Insights are not supported for this object.");
}

async function search(c: Context<AppEnv>, ctx: FacebookApiContext): Promise<Response> {
  const auth = authenticateAny(c, ctx);
  if (auth instanceof Response) return auth;
  const type = c.req.query("type");
  if (type !== "page")
    return invalidParameterError(c, "Only type=page is supported by the local Facebook search emulator.");
  const q = (c.req.query("q") ?? "").trim().toLowerCase();
  const fs = getFacebookStore(ctx.store);
  const rows = fs.pages
    .all()
    .filter(
      (page) =>
        page.is_published && (!q || page.name.toLowerCase().includes(q) || page.category.toLowerCase().includes(q)),
    )
    .map((page) => ({
      id: page.page_id,
      name: page.name,
      category: page.category,
      category_list: page.category_list,
      location: page.location,
    }));
  const page = paginatedOrError(c, rows, 25, 100);
  if (page instanceof Response) return page;
  return c.json({ data: page.data, paging: page.paging });
}

export function apiRoutes(ctx: FacebookApiContext): void {
  route(ctx, "GET", "/cdn/picture/:id", () => picturePngResponse());
  route(ctx, "GET", "/search", (c) => search(c, ctx));
  ctx.app.post("/video-upload/:version/:videoId", (c) => uploadVideoFile(c, ctx));
  route(ctx, "GET", "/:objectId/insights/:metric", (c) => metricGet(c, ctx));
  route(ctx, "GET", "/:objectId", (c) => objectGet(c, ctx));
  route(ctx, "POST", "/:objectId", (c) => objectPost(c, ctx));
  route(ctx, "DELETE", "/:objectId", (c) => objectDelete(c, ctx));
  route(ctx, "GET", "/:objectId/:edge", (c) => edgeGet(c, ctx));
  route(ctx, "POST", "/:objectId/:edge", (c) => edgePost(c, ctx));
  route(ctx, "DELETE", "/:objectId/:edge", (c) => edgeDelete(c, ctx));
}
