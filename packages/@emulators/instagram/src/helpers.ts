import type { Context, Store } from "@emulators/core";
import type {
  InstagramComment,
  InstagramContainer,
  InstagramContainerStatus,
  InstagramHashtag,
  InstagramMedia,
  InstagramMediaType,
  InstagramPublishedMediaType,
  InstagramUser,
} from "./entities.js";
import { getInstagramStore } from "./store.js";

export function instagramTimestamp(input: Date | number | string = new Date()): string {
  const date = input instanceof Date ? input : new Date(input);
  return date.toISOString().replace(/\.\d{3}Z$/, "+0000");
}

export function parseInstagramDate(value: string | undefined): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) {
    const ms = Number(value) * 1000;
    return Number.isFinite(ms) ? ms : undefined;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

export function parseBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return fallback;
  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes"].includes(normalized)) return true;
  if (["false", "0", "no"].includes(normalized)) return false;
  return fallback;
}

export function parseInteger(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) return Number(value);
  return fallback;
}

export function splitCommaList(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => splitCommaList(item));
  if (typeof value !== "string") return [];
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

export function parseJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  if (!["{", "[", '"'].includes(trimmed[0]) && !["true", "false", "null"].includes(trimmed) && !/^-?\d/.test(trimmed)) {
    return value;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

export async function readParams(c: Context): Promise<Record<string, unknown>> {
  const params: Record<string, unknown> = {};
  const url = new URL(c.req.url);
  for (const [key, value] of url.searchParams) params[key] = value;

  if (!["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method)) return params;

  const contentType = c.req.header("Content-Type") ?? "";
  if (contentType.includes("application/json")) {
    const body = (await c.req.json().catch(() => ({}))) as unknown;
    if (body && typeof body === "object" && !Array.isArray(body)) {
      Object.assign(params, body as Record<string, unknown>);
    }
    return params;
  }

  const body = await c.req.parseBody().catch(() => ({}));
  for (const [key, value] of Object.entries(body)) {
    if (Array.isArray(value)) params[key] = value.map((item) => String(item));
    else if (value !== undefined) params[key] = String(value);
  }
  return params;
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
  return metaError(c, 403, `Permission either not granted or removed. Requires ${permission}.`, {
    type: "OAuthException",
    code: 10,
  });
}

export function invalidParameterError(c: Context, message: string): Response {
  return metaError(c, 400, message, {
    type: "GraphMethodException",
    code: 100,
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

export function serializeInstagramUser(user: InstagramUser, fields?: string[]): Record<string, unknown> {
  return selectedFields(
    {
      id: user.app_scoped_id,
      user_id: user.instagram_id,
      username: user.username,
      name: user.name,
      biography: user.biography,
      website: user.website,
      profile_picture_url: user.profile_picture_url,
      followers_count: user.followers_count,
      follows_count: user.follows_count,
      media_count: user.media_count,
      account_type: user.account_type,
      has_profile_pic: user.has_profile_pic,
      is_published: user.is_published,
      legacy_instagram_user_id: user.legacy_instagram_user_id,
    },
    fields,
    ["id", "username"],
  );
}

export function serializeInstagramMedia(
  store: Store,
  media: InstagramMedia,
  fields?: string[],
): Record<string, unknown> {
  const ts = getInstagramStore(store);
  const children = media.child_media_ids
    .map((id) => ts.media.findOneBy("media_id", id))
    .filter((item): item is InstagramMedia => Boolean(item && !item.deleted));
  return selectedFields(
    {
      id: media.media_id,
      caption: media.caption,
      comments_count: media.comments_count,
      like_count: media.like_count,
      media_type: media.media_type,
      media_product_type: media.media_product_type,
      media_url: media.media_url_omitted ? undefined : media.media_url,
      permalink: media.permalink,
      shortcode: media.shortcode,
      thumbnail_url: media.thumbnail_url,
      timestamp: media.timestamp,
      owner: { id: media.owner_instagram_id },
      username: media.username,
      is_comment_enabled: media.is_comment_enabled,
      is_shared_to_feed: media.is_shared_to_feed,
      alt_text: media.alt_text,
      children: children.length ? { data: children.map((child) => ({ id: child.media_id })) } : undefined,
      legacy_instagram_media_id: media.legacy_instagram_media_id,
      location_id: media.location_id,
      tagged_usernames: media.tagged_usernames.length ? media.tagged_usernames : undefined,
      collaborators: media.collaborator_usernames.length ? media.collaborator_usernames : undefined,
      user_tags: media.user_tags,
      product_tags: media.product_tags,
      audio_name: media.audio_name,
      is_ai_generated: media.is_ai_generated,
      copyright_check_status: media.copyright_check_status,
      boost_eligible: media.boost_eligible,
    },
    fields,
    ["id", "media_type", "media_product_type", "timestamp"],
  );
}

export function serializeInstagramComment(
  store: Store,
  comment: InstagramComment,
  fields?: string[],
): Record<string, unknown> {
  const ts = getInstagramStore(store);
  const media = ts.media.findOneBy("media_id", comment.media_id);
  const replies = ts.comments.findBy("parent_comment_id", comment.comment_id);
  const authorIsProfessional = Boolean(
    comment.author_instagram_id && ts.users.findOneBy("instagram_id", comment.author_instagram_id),
  );
  return selectedFields(
    {
      id: comment.comment_id,
      from: { id: comment.author_instagram_id ?? comment.username, username: comment.username },
      hidden: comment.hidden,
      like_count: comment.like_count,
      legacy_instagram_comment_id: comment.legacy_instagram_comment_id,
      media: media ? { id: media.media_id, media_product_type: media.media_product_type } : undefined,
      parent_id: comment.parent_comment_id,
      replies: replies.length ? { data: replies.map((reply) => ({ id: reply.comment_id })) } : undefined,
      text: comment.text,
      timestamp: comment.timestamp,
      user: authorIsProfessional ? { id: comment.author_instagram_id } : undefined,
      username: comment.username,
    },
    fields,
    ["id", "text", "timestamp"],
  );
}

export function serializeInstagramHashtag(hashtag: InstagramHashtag, fields?: string[]): Record<string, unknown> {
  return selectedFields({ id: hashtag.hashtag_id, name: hashtag.name }, fields, ["id", "name"]);
}

export interface MetaPaginationOptions {
  limit?: number;
  before?: string;
  after?: string;
  defaultLimit?: number;
  maxLimit?: number;
}

function encodeCursor(index: number): string {
  return Buffer.from(`instagram-cursor:${index}`, "utf8").toString("base64url");
}

function decodeCursor(cursor: string): number | undefined {
  try {
    const decoded = Buffer.from(cursor, "base64url").toString("utf8");
    const match = /^instagram-cursor:(\d+)$/.exec(decoded);
    return match ? Number(match[1]) : undefined;
  } catch {
    return undefined;
  }
}

export function paginateMeta<T>(
  items: T[],
  c: Context,
  options: MetaPaginationOptions = {},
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
    if (index === undefined) throw new Error("Invalid after cursor.");
    start = Math.min(items.length, index + 1);
  }
  if (before) {
    const index = decodeCursor(before);
    if (index === undefined) throw new Error("Invalid before cursor.");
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
  const since = parseInstagramDate(c.req.query("since"));
  const until = parseInstagramDate(c.req.query("until"));
  return items.filter((item) => {
    const ms = Date.parse(timestamp(item).replace("+0000", "Z"));
    if (since !== undefined && ms < since) return false;
    if (until !== undefined && ms > until) return false;
    return true;
  });
}

export function randomShortcode(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-";
  let out = "";
  for (let index = 0; index < 11; index += 1) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}

export function utf8ByteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

export function containerStatus(container: InstagramContainer, processingMs: number): InstagramContainerStatus {
  if (container.status_override) return container.status_override;
  const now = Date.now();
  if (now >= container.expires_ms) return "EXPIRED";
  if (container.upload_type === "resumable" && !container.upload_complete) return "IN_PROGRESS";
  if (processingMs > 0 && now - container.created_ms < processingMs) return "IN_PROGRESS";
  return "FINISHED";
}

export function normalizeMediaTypeForPublish(type: InstagramMediaType): InstagramPublishedMediaType {
  if (type === "CAROUSEL") return "CAROUSEL_ALBUM";
  if (type === "REELS" || type === "STORIES") return "VIDEO";
  return type;
}

export function mediaProductTypeForContainer(type: InstagramMediaType): "FEED" | "STORY" | "REELS" {
  if (type === "REELS") return "REELS";
  if (type === "STORIES") return "STORY";
  return "FEED";
}

export function hashtagsInText(text: string | null | undefined): string[] {
  if (!text) return [];
  return [...new Set([...text.matchAll(/(^|\s)#([\p{L}\p{N}_]+)/gu)].map((match) => match[2]!.toLowerCase()))];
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

export const DEFAULT_INSTAGRAM_SCOPES = [
  "instagram_business_basic",
  "instagram_business_content_publish",
  "instagram_business_manage_comments",
  "instagram_business_manage_messages",
  "instagram_business_manage_insights",
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_comments",
  "instagram_manage_insights",
  "instagram_manage_messages",
  "pages_show_list",
  "pages_read_engagement",
];
