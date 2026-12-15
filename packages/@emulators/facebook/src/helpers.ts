import { parseBoolean, parseInteger, parseJsonValue, readParams, type Context, type Store } from "@emulators/core";
import type {
  FacebookAlbum,
  FacebookComment,
  FacebookPage,
  FacebookPhoto,
  FacebookPost,
  FacebookUser,
  FacebookVideo,
} from "./entities.js";
import { getFacebookStore, pageScopedUserId } from "./store.js";

export { parseBoolean, parseInteger, parseJsonValue, readParams };

export function facebookTimestamp(input: Date | number | string = new Date()): string {
  const date = input instanceof Date ? input : new Date(input);
  return date.toISOString().replace(/\.\d{3}Z$/, "+0000");
}

export function parseFacebookDate(value: string | undefined): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) {
    const numeric = Number(value);
    const ms = numeric > 9999999999 ? numeric : numeric * 1000;
    return Number.isFinite(ms) ? ms : undefined;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

export function parseScheduledPublishTime(value: unknown, now = Date.now()): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value !== "string" || !value.trim()) return undefined;
  const input = value.trim().toLowerCase();
  if (/^\d+$/.test(input)) return Number(input);
  const iso = Date.parse(value);
  if (Number.isFinite(iso)) return Math.floor(iso / 1000);
  if (input === "tomorrow") return Math.floor((now + 24 * 60 * 60 * 1000) / 1000);
  const relative = /^\+(\d+)\s+(minute|minutes|hour|hours|day|days|week|weeks)$/.exec(input);
  if (relative) {
    const amount = Number(relative[1]);
    const unit = relative[2];
    const multiplier = unit.startsWith("minute")
      ? 60
      : unit.startsWith("hour")
        ? 60 * 60
        : unit.startsWith("day")
          ? 24 * 60 * 60
          : 7 * 24 * 60 * 60;
    return Math.floor(now / 1000) + amount * multiplier;
  }
  return undefined;
}

export function splitCommaList(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => splitCommaList(item));
  if (typeof value !== "string") return [];
  return value
    .split(/[\s,]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function metaError(
  c: Context,
  status: number,
  message: string,
  options: {
    type?: string;
    code?: number;
    subcode?: number;
    userTitle?: string;
    userMessage?: string;
  } = {},
): Response {
  return c.json(
    {
      error: {
        message,
        type: options.type ?? (status === 401 ? "OAuthException" : "GraphMethodException"),
        code: options.code ?? (status === 401 ? 190 : status === 403 ? 10 : status === 404 ? 803 : 100),
        ...(options.subcode !== undefined ? { error_subcode: options.subcode } : {}),
        ...(options.userTitle ? { error_user_title: options.userTitle } : {}),
        ...(options.userMessage ? { error_user_msg: options.userMessage } : {}),
        fbtrace_id: `emu${Math.random().toString(36).slice(2, 12)}`,
      },
    },
    status,
  );
}

export function missingTokenError(c: Context): Response {
  return metaError(c, 400, "An access token is required to request this resource.", {
    type: "OAuthException",
    code: 104,
  });
}

export function invalidTokenError(c: Context): Response {
  return metaError(c, 401, "Invalid OAuth access token.", {
    type: "OAuthException",
    code: 190,
    subcode: 467,
  });
}

export function permissionError(c: Context, permission: string): Response {
  return metaError(c, 403, `(#200) Requires ${permission} permission.`, {
    type: "OAuthException",
    code: 200,
  });
}

export function invalidParameterError(c: Context, message: string): Response {
  return metaError(c, 400, message.startsWith("(") ? message : `(#100) ${message}`, {
    type: "GraphMethodException",
    code: 100,
  });
}

export function duplicatePostError(c: Context): Response {
  return metaError(c, 400, "(#506) Duplicate status update. Duplicate posts cannot be published consecutively.", {
    type: "GraphMethodException",
    code: 506,
  });
}

export function notFoundError(c: Context, message = "The requested object was not found."): Response {
  return metaError(c, 404, message, {
    type: "GraphMethodException",
    code: 803,
  });
}

function splitFieldsTopLevel(input: string): string[] {
  const result: string[] = [];
  let current = "";
  let paren = 0;
  let brace = 0;
  for (const char of input) {
    if (char === "(") paren += 1;
    if (char === ")") paren = Math.max(0, paren - 1);
    if (char === "{") brace += 1;
    if (char === "}") brace = Math.max(0, brace - 1);
    if (char === "," && paren === 0 && brace === 0) {
      if (current.trim()) result.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim()) result.push(current.trim());
  return result;
}

function baseFieldName(field: string): string {
  const stop = field.search(/[.{(]/);
  return (stop === -1 ? field : field.slice(0, stop)).trim();
}

export function parseFields(input: string | undefined): string[] | undefined {
  if (input === undefined || input.trim() === "") return undefined;
  return splitFieldsTopLevel(input).map(baseFieldName).filter(Boolean);
}

export function selectedFields(
  all: Record<string, unknown>,
  requested: string[] | undefined,
  defaults: string[] = ["id"],
) {
  const names = requested ?? defaults;
  const out: Record<string, unknown> = {};
  for (const name of names) {
    if (name === "id" || Object.hasOwn(all, name)) {
      const value = all[name];
      if (value !== undefined && value !== null) out[name] = value;
    }
  }
  out.id = all.id;
  return out;
}

function pictureData(url: string, width = 50, height = 50) {
  return {
    data: {
      height,
      is_silhouette: false,
      url,
      width,
    },
  };
}

export function facebookCommentTargetPage(store: Store, comment: FacebookComment): FacebookPage | undefined {
  const fs = getFacebookStore(store);
  let objectType: FacebookComment["object_type"] = comment.object_type;
  let objectId = comment.object_id;
  const seen = new Set<string>();
  while (objectType === "comment" && !seen.has(objectId)) {
    seen.add(objectId);
    const parent = fs.comments.findOneBy("comment_id", objectId);
    if (!parent) return undefined;
    objectType = parent.object_type;
    objectId = parent.object_id;
  }
  let ownerType: string | undefined;
  let ownerId: string | undefined;
  if (objectType === "post") {
    const post = fs.posts.findOneBy("post_id", objectId);
    ownerType = post?.owner_type;
    ownerId = post?.owner_id;
  } else if (objectType === "photo") {
    const photo = fs.photos.findOneBy("photo_id", objectId);
    ownerType = photo?.owner_type;
    ownerId = photo?.owner_id;
  } else if (objectType === "video") {
    const video = fs.videos.findOneBy("video_id", objectId);
    ownerType = video?.owner_type;
    ownerId = video?.owner_id;
  } else if (objectType === "album") {
    const album = fs.albums.findOneBy("album_id", objectId);
    ownerType = album?.owner_type;
    ownerId = album?.owner_id;
  }
  if (ownerType !== "page" || !ownerId) return undefined;
  return fs.pages.findOneBy("page_id", ownerId);
}

export function facebookActorReference(
  store: Store,
  actorType: "user" | "page",
  actorId: string,
  actorName: string,
  page?: FacebookPage,
): { id: string; name: string } {
  if (actorType === "page" || !page) return { id: actorId, name: actorName };
  const fs = getFacebookStore(store);
  const user = fs.users.findOneBy("facebook_id", actorId);
  if (!user) return { id: actorId, name: actorName };
  return { id: pageScopedUserId(page.id, user.id), name: actorName };
}

export function serializeFacebookUser(user: FacebookUser, fields?: string[]): Record<string, unknown> {
  return selectedFields(
    {
      id: user.facebook_id,
      first_name: user.first_name,
      last_name: user.last_name,
      middle_name: user.middle_name,
      name: user.name,
      name_format: user.name_format,
      short_name: user.short_name,
      email: user.email,
      locale: user.locale,
      timezone: user.timezone,
      gender: user.gender,
      link: user.link,
      verified: user.verified,
      picture: pictureData(user.picture_url),
    },
    fields,
    ["id", "name"],
  );
}

export function serializeFacebookPage(page: FacebookPage, fields?: string[]): Record<string, unknown> {
  return selectedFields(
    {
      id: page.page_id,
      name: page.name,
      username: page.username,
      category: page.category,
      category_list: page.category_list,
      about: page.about,
      bio: page.bio,
      website: page.website,
      emails: page.emails.length ? page.emails : undefined,
      phone: page.phone,
      location: page.location,
      parking: page.parking,
      hours: page.hours,
      link: page.link,
      picture: pictureData(page.picture_url),
      fan_count: page.fan_count,
      followers_count: page.followers_count,
      is_published: page.is_published,
      verification_status: page.verification_status,
      instagram_business_account: page.instagram_business_account
        ? { id: page.instagram_business_account.instagram_id }
        : undefined,
    },
    fields,
    ["id", "name"],
  );
}

export function serializeFacebookPost(store: Store, post: FacebookPost, fields?: string[]): Record<string, unknown> {
  const fs = getFacebookStore(store);
  const likeCount = Math.max(
    post.reactions_total,
    fs.likes.findBy("object_id", post.post_id).filter((like) => like.object_type === "post").length,
  );
  const commentCount = fs.comments
    .findBy("object_id", post.post_id)
    .filter((comment) => comment.object_type === "post" && !comment.deleted).length;
  const object =
    post.object_type === "photo"
      ? fs.photos.findOneBy("photo_id", post.object_id ?? "")
      : post.object_type === "video"
        ? fs.videos.findOneBy("video_id", post.object_id ?? "")
        : undefined;
  const attachmentItems = [
    ...(post.link ? [{ type: "link", url: post.link }] : []),
    ...(object
      ? [
          {
            type: post.object_type,
            target: { id: post.object_id },
            ...(post.full_picture ? { media: { image: { src: post.full_picture } } } : {}),
          },
        ]
      : []),
    ...post.attached_media_ids.filter((id) => id !== post.object_id).map((id) => ({ type: "photo", target: { id } })),
    ...post.child_attachments.map((item) =>
      item && typeof item === "object" && !Array.isArray(item) ? item : { type: "link", url: String(item) },
    ),
  ];
  const attachment = attachmentItems.length ? { data: attachmentItems } : undefined;
  return selectedFields(
    {
      id: post.post_id,
      actions: [
        { name: "Comment", link: `https://www.facebook.com/${post.post_id}/comments` },
        { name: "Like", link: `https://www.facebook.com/${post.post_id}/likes` },
        { name: "Share", link: `https://www.facebook.com/${post.post_id}` },
      ],
      application: post.application,
      attachments: attachment,
      backdated_time: post.backdated_time,
      created_time: post.created_time,
      updated_time: post.updated_time,
      feed_targeting: post.feed_targeting,
      from: { id: post.author_id, name: post.author_name },
      full_picture: post.full_picture,
      is_hidden: post.is_hidden,
      is_published: post.is_published,
      link: post.link,
      likes: { data: [], summary: { total_count: likeCount } },
      comments: { data: [], summary: { total_count: commentCount } },
      message: post.message,
      object_id: post.object_id,
      parent_id: post.parent_id,
      permalink_url: post.permalink_url,
      privacy: post.privacy,
      scheduled_publish_time: post.scheduled_publish_time,
      shares: post.shares_count > 0 ? { count: post.shares_count } : undefined,
      status_type: post.status_type,
      story: post.story,
      targeting: post.targeting,
    },
    fields,
    ["id", "created_time", "message"],
  );
}

export function serializeFacebookPhoto(photo: FacebookPhoto, fields?: string[]): Record<string, unknown> {
  return selectedFields(
    {
      id: photo.photo_id,
      alt_text: photo.alt_text,
      alt_text_custom: photo.alt_text_custom,
      can_backdate: false,
      can_delete: true,
      can_tag: true,
      created_time: photo.created_time,
      updated_time: photo.updated_time,
      from: { id: photo.author_id, name: photo.author_name },
      height: photo.height,
      images: photo.images,
      link: photo.link,
      name: photo.name,
      page_story_id: photo.post_id,
      picture: photo.images[0]?.source,
      width: photo.width,
    },
    fields,
    ["id", "created_time", "name"],
  );
}

export function serializeFacebookVideo(
  video: FacebookVideo,
  fields?: string[],
  store?: Store,
): Record<string, unknown> {
  const fs = store ? getFacebookStore(store) : undefined;
  const likeCount = fs
    ? fs.likes.findBy("object_id", video.video_id).filter((like) => like.object_type === "video").length
    : 0;
  const commentCount = fs
    ? fs.comments
        .findBy("object_id", video.video_id)
        .filter((comment) => comment.object_type === "video" && !comment.deleted).length
    : 0;
  return selectedFields(
    {
      id: video.video_id,
      created_time: video.created_time,
      updated_time: video.updated_time,
      description: video.description,
      embed_html: video.embed_html,
      format: [
        {
          embed_html: video.embed_html,
          filter: "native",
          height: 720,
          picture: video.picture,
          width: 1280,
        },
      ],
      from: { id: video.author_id, name: video.author_name },
      length: video.length,
      likes: { data: [], summary: { total_count: likeCount } },
      comments: { data: [], summary: { total_count: commentCount } },
      name: video.name,
      picture: video.picture,
      secure_stream_url: video.secure_stream_url,
      stream_url: video.secure_stream_url?.replace(/^rtmps:/, "rtmp:") ?? null,
      stream_secondary_urls: video.secure_stream_url ? [] : undefined,
      secure_stream_secondary_urls: video.secure_stream_url ? [] : undefined,
      dash_ingest_url: video.secure_stream_url ? null : undefined,
      dash_ingest_secondary_urls: video.secure_stream_url ? [] : undefined,
      source: video.source,
      status: video.video_kind === "live" ? video.live_status : video.status,
    },
    fields,
    ["id", "created_time", "description"],
  );
}

export function serializeFacebookAlbum(album: FacebookAlbum, fields?: string[]): Record<string, unknown> {
  return selectedFields(
    {
      id: album.album_id,
      can_upload: false,
      count: album.count,
      cover_photo: album.cover_photo,
      created_time: album.created_time,
      updated_time: album.updated_time,
      description: album.description,
      from: { id: album.owner_id },
      link: album.link,
      location: album.location,
      name: album.name,
      privacy: album.privacy,
      type: album.type,
    },
    fields,
    ["id", "name", "created_time"],
  );
}

export function serializeFacebookComment(
  store: Store,
  comment: FacebookComment,
  fields?: string[],
): Record<string, unknown> {
  const fs = getFacebookStore(store);
  const replies = fs.comments.findBy("parent_comment_id", comment.comment_id).filter((reply) => !reply.deleted);
  return selectedFields(
    {
      id: comment.comment_id,
      attachment_url: comment.attachment_url,
      can_comment: comment.can_comment,
      can_reply_privately: comment.can_reply_privately,
      comment_count: replies.length,
      comments: replies.length ? { data: replies.map((reply) => ({ id: reply.comment_id })) } : undefined,
      created_time: comment.created_time,
      from: facebookActorReference(
        store,
        comment.author_type,
        comment.author_id,
        comment.author_name,
        facebookCommentTargetPage(store, comment),
      ),
      is_hidden: comment.is_hidden,
      is_private: comment.is_private,
      like_count: comment.like_count,
      message: comment.message,
      parent: comment.parent_comment_id ? { id: comment.parent_comment_id } : undefined,
      user_likes: comment.user_likes,
    },
    fields,
    ["id", "created_time", "message"],
  );
}

export interface FacebookPaginationOptions {
  limit?: number;
  before?: string;
  after?: string;
  defaultLimit?: number;
  maxLimit?: number;
}

function encodeCursor(index: number): string {
  return Buffer.from(`facebook-cursor:${index}`, "utf8").toString("base64url");
}

function decodeCursor(cursor: string): number | undefined {
  try {
    const decoded = Buffer.from(cursor, "base64url").toString("utf8");
    const match = /^facebook-cursor:(\d+)$/.exec(decoded);
    return match ? Number(match[1]) : undefined;
  } catch {
    return undefined;
  }
}

export function paginateFacebook<T>(
  items: T[],
  c: Context,
  options: FacebookPaginationOptions = {},
): { data: T[]; paging: Record<string, unknown> } {
  const defaultLimit = options.defaultLimit ?? 25;
  const maxLimit = options.maxLimit ?? 100;
  const url = new URL(c.req.url);
  const rawLimit = options.limit ?? parseInteger(url.searchParams.get("limit"), defaultLimit);
  const limit = Math.max(0, Math.min(maxLimit, rawLimit));
  const before = options.before ?? url.searchParams.get("before") ?? undefined;
  const after = options.after ?? url.searchParams.get("after") ?? undefined;
  if (before && after) throw new Error("Cannot use both before and after cursors.");

  let start = 0;
  let end = items.length;
  if (after) {
    const index = decodeCursor(after);
    if (index === undefined) throw new Error("The After Cursor specified is invalid.");
    start = Math.min(items.length, index + 1);
  }
  if (before) {
    const index = decodeCursor(before);
    if (index === undefined) throw new Error("The Before Cursor specified is invalid.");
    end = Math.max(0, Math.min(end, index));
  }
  if (start > end) start = end;

  const page = items.slice(start, start + limit);
  const paging: Record<string, unknown> = { cursors: {} };
  if (page.length) {
    const firstIndex = start;
    const lastIndex = start + page.length - 1;
    (paging.cursors as Record<string, string>).before = encodeCursor(firstIndex);
    (paging.cursors as Record<string, string>).after = encodeCursor(lastIndex);

    if (lastIndex + 1 < end) {
      const nextUrl = new URL(url);
      nextUrl.searchParams.delete("before");
      nextUrl.searchParams.set("after", encodeCursor(lastIndex));
      paging.next = nextUrl.toString();
    }
    if (firstIndex > 0) {
      const previousUrl = new URL(url);
      previousUrl.searchParams.delete("after");
      previousUrl.searchParams.set("before", encodeCursor(firstIndex));
      paging.previous = previousUrl.toString();
    }
  }
  return { data: page, paging };
}

export function filterSinceUntil<T>(items: T[], timestamp: (item: T) => string, c: Context): T[] {
  const since = parseFacebookDate(c.req.query("since"));
  const until = parseFacebookDate(c.req.query("until"));
  return items.filter((item) => {
    const ms = Date.parse(timestamp(item).replace("+0000", "Z"));
    if (since !== undefined && ms < since) return false;
    if (until !== undefined && ms > until) return false;
    return true;
  });
}

export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function requireKnownFields(
  c: Context,
  fields: string[] | undefined,
  allowed: ReadonlySet<string>,
): Response | null {
  if (!fields) return null;
  const invalid = fields.find((field) => !allowed.has(field));
  if (invalid) {
    return invalidParameterError(c, `The ${invalid} field is not supported or requires additional permissions.`);
  }
  return null;
}

export function readyFacebookVideoStatus(): FacebookVideo["status"] {
  return {
    video_status: "ready",
    uploading_phase: { status: "complete" },
    processing_phase: { status: "complete" },
    publishing_phase: { status: "complete" },
  };
}

export function initialFacebookVideoStatus(): FacebookVideo["status"] {
  return {
    video_status: "processing",
    uploading_phase: { status: "not_started" },
    processing_phase: { status: "not_started" },
    publishing_phase: { status: "not_started" },
  };
}

export function uploadedFacebookVideoStatus(): FacebookVideo["status"] {
  return {
    video_status: "processing",
    uploading_phase: { status: "complete" },
    processing_phase: { status: "in_progress" },
    publishing_phase: { status: "not_started" },
  };
}

export const DEFAULT_FACEBOOK_SCOPES = [
  "public_profile",
  "business_management",
  "email",
  "user_posts",
  "user_photos",
  "user_videos",
  "user_likes",
  "pages_show_list",
  "pages_read_engagement",
  "pages_read_user_content",
  "pages_manage_posts",
  "pages_manage_engagement",
  "pages_manage_metadata",
  "pages_messaging",
  "read_insights",
  "publish_video",
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_comments",
  "instagram_manage_insights",
  "instagram_manage_messages",
];

export const ALL_PAGE_TASKS = [
  "ADVERTISE",
  "ANALYZE",
  "CREATE_CONTENT",
  "MANAGE",
  "MANAGE_LEADS",
  "MESSAGING",
  "MODERATE",
  "VIEW_MONETIZATION_INSIGHTS",
] as const;
