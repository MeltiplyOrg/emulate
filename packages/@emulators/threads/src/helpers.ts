import type { Context, Store } from "@emulators/core";
import type {
  ThreadsContainer,
  ThreadsContainerStatus,
  ThreadsLocation,
  ThreadsMedia,
  ThreadsMediaType,
  ThreadsPublishedMediaType,
  ThreadsUser,
} from "./entities.js";
import { getThreadsStore } from "./store.js";

const META_EPOCH = "2023-07-05T00:00:00+0000";

export function threadsTimestamp(input: Date | number | string = new Date()): string {
  const date = input instanceof Date ? input : new Date(input);
  return date.toISOString().replace(/\.\d{3}Z$/, "+0000");
}

export function parseThreadsDate(value: string | undefined): number | undefined {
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

function ownerObject(id: string) {
  return { id };
}

export function serializeThreadsUser(user: ThreadsUser, fields?: string[]): Record<string, unknown> {
  return selectedFields(
    {
      id: user.threads_id,
      username: user.username,
      name: user.name,
      threads_profile_picture_url: user.threads_profile_picture_url,
      threads_biography: user.threads_biography,
      is_verified: user.is_verified,
      recently_searched_keywords: user.recently_searched_keywords,
    },
    fields,
  );
}

export function serializeThreadsLocation(location: ThreadsLocation, fields?: string[]): Record<string, unknown> {
  return selectedFields(
    {
      id: location.location_id,
      name: location.name,
      address: location.address,
      city: location.city,
      country: location.country,
      latitude: location.latitude,
      longitude: location.longitude,
      postal_code: location.postal_code,
    },
    fields,
    ["id", "name"],
  );
}

export function replyCount(store: Store, media: ThreadsMedia, includeHidden = false): number {
  const ts = getThreadsStore(store);
  return ts.media
    .findBy("replied_to_id", media.media_id)
    .filter((reply) => !reply.deleted && (includeHidden || !isHidden(reply))).length;
}

export function isHidden(media: ThreadsMedia): boolean {
  return (
    ["HIDDEN", "COVERED", "BLOCKED", "RESTRICTED"].includes(media.hide_status) ||
    media.reply_approval_status === "pending" ||
    media.reply_approval_status === "ignored"
  );
}

export function serializeThreadsMedia(
  store: Store,
  media: ThreadsMedia,
  fields: string[] | undefined,
  viewerThreadsId?: string,
): Record<string, unknown> {
  const ts = getThreadsStore(store);
  const replies = replyCount(store, media, true);
  const children = media.child_media_ids
    .map((id) => ts.media.findOneBy("media_id", id))
    .filter((item): item is ThreadsMedia => Boolean(item && !item.deleted));

  return selectedFields(
    {
      id: media.media_id,
      media_product_type: media.media_product_type,
      media_type: media.media_type,
      media_url: media.media_url,
      permalink: media.permalink,
      owner: ownerObject(media.owner_threads_id),
      username: media.username,
      text: media.text,
      timestamp: media.timestamp,
      shortcode: media.shortcode,
      thumbnail_url: media.thumbnail_url,
      children: children.length ? { data: children.map((child) => ({ id: child.media_id })) } : undefined,
      is_quote_post: media.is_quote_post,
      alt_text: media.alt_text,
      link_attachment_url: media.link_attachment_url,
      has_replies: replies > 0,
      is_reply: media.is_reply,
      is_reply_owned_by_me: media.is_reply ? media.owner_threads_id === viewerThreadsId : undefined,
      root_post: media.root_post_id ? { id: media.root_post_id } : undefined,
      replied_to: media.replied_to_id ? { id: media.replied_to_id } : undefined,
      hide_status: media.is_reply ? media.hide_status : undefined,
      reply_audience: media.reply_audience,
      quoted_post: media.quoted_post_id ? { id: media.quoted_post_id } : undefined,
      reposted_post: media.reposted_post_id ? { id: media.reposted_post_id } : undefined,
      gif_url: media.gif_url,
      poll_attachment: media.poll_attachment,
      topic_tag: media.topic_tag,
      is_spoiler_media: media.is_spoiler_media,
      text_entities: media.text_entities,
      text_attachment: media.text_attachment,
      location_id: media.location_id,
      ghost_post_status: media.ghost_post_status,
      ghost_post_expiration_timestamp: media.ghost_post_expiration_timestamp,
      is_verified: ts.users.findOneBy("threads_id", media.owner_threads_id)?.is_verified,
      profile_picture_url: ts.users.findOneBy("threads_id", media.owner_threads_id)?.threads_profile_picture_url,
      reply_approval_status: media.reply_approval_status === "approved" ? undefined : media.reply_approval_status,
    },
    fields,
  );
}

export interface MetaPaginationOptions {
  limit?: number;
  before?: string;
  after?: string;
  defaultLimit?: number;
  maxLimit?: number;
}

function encodeCursor(index: number): string {
  return Buffer.from(`threads-cursor:${index}`, "utf8").toString("base64url");
}

function decodeCursor(cursor: string): number | undefined {
  try {
    const decoded = Buffer.from(cursor, "base64url").toString("utf8");
    const match = /^threads-cursor:(\d+)$/.exec(decoded);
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
  const paging: Record<string, unknown> = {
    cursors: {},
  };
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
  const since = parseThreadsDate(c.req.query("since"));
  const until = parseThreadsDate(c.req.query("until"));
  return items.filter((item) => {
    const ms = Date.parse(timestamp(item).replace("+0000", "Z"));
    if (since !== undefined && ms < since) return false;
    if (until !== undefined && ms > until) return false;
    return true;
  });
}

export function firstUrl(text: string | null): string | null {
  if (!text) return null;
  return /https?:\/\/\S+/.exec(text)?.[0] ?? null;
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

export function containerStatus(container: ThreadsContainer, processingMs: number): ThreadsContainerStatus {
  if (container.status_override) return container.status_override;
  const now = Date.now();
  if (now >= container.expires_ms) return "EXPIRED";
  if (processingMs > 0 && now - container.created_ms < processingMs) return "IN_PROGRESS";
  return "FINISHED";
}

export function normalizeMediaTypeForPublish(type: ThreadsMediaType): ThreadsPublishedMediaType {
  if (type === "TEXT") return "TEXT_POST";
  if (type === "CAROUSEL") return "CAROUSEL_ALBUM";
  return type;
}

export function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)];
}

export const DEFAULT_THREADS_SCOPES = [
  "threads_basic",
  "threads_content_publish",
  "threads_read_replies",
  "threads_manage_replies",
  "threads_manage_insights",
  "threads_delete",
  "threads_keyword_search",
  "threads_manage_mentions",
  "threads_profile_discovery",
];

export const THREADS_DOC_EPOCH = META_EPOCH;
