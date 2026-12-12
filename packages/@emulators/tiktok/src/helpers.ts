import { randomBytes, createHash } from "node:crypto";
import type { Context } from "@emulators/core";
import type { TikTokComment, TikTokUser, TikTokVideo } from "./entities.js";

export const TIKTOK_USER_SCOPES = [
  "user.info.basic",
  "user.info.profile",
  "user.info.stats",
  "video.list",
  "video.publish",
  "video.upload",
] as const;

export const TIKTOK_RESEARCH_SCOPES = ["research.data.basic", "research.data.video"] as const;

export const DEFAULT_TIKTOK_SCOPES = [...TIKTOK_USER_SCOPES, ...TIKTOK_RESEARCH_SCOPES];

const USER_FIELD_SCOPES: Record<string, string> = {
  open_id: "user.info.basic",
  union_id: "user.info.basic",
  avatar_url: "user.info.basic",
  avatar_large_url: "user.info.basic",
  display_name: "user.info.basic",
  bio_description: "user.info.profile",
  profile_deep_link: "user.info.profile",
  is_verified: "user.info.profile",
  username: "user.info.profile",
  follower_count: "user.info.stats",
  following_count: "user.info.stats",
  likes_count: "user.info.stats",
  video_count: "user.info.stats",
};

export const TIKTOK_VIDEO_FIELDS = new Set([
  "id",
  "create_time",
  "cover_image_url",
  "share_url",
  "video_description",
  "duration",
  "height",
  "width",
  "title",
  "embed_html",
  "embed_link",
  "like_count",
  "comment_count",
  "share_count",
  "view_count",
  "is_aigc",
  "username",
]);

export const TIKTOK_COMMENT_FIELDS = new Set([
  "id",
  "video_id",
  "text",
  "like_count",
  "reply_count",
  "parent_comment_id",
  "create_time",
  "username",
]);

export function logId(): string {
  return randomBytes(12).toString("hex");
}

export function tiktokError(c: Context, status: number, code: string, message: string, data: unknown = {}): Response {
  return c.json({ data, error: { code, message, log_id: logId() } }, status);
}

export function tiktokOk(c: Context, data: unknown, status = 200): Response {
  return c.json({ data, error: { code: "ok", message: "", log_id: logId() } }, status);
}

export function oauthError(c: Context, error: string, description: string, status = 400): Response {
  return c.json({ error, error_description: description, log_id: logId() }, status);
}

export function randomToken(prefix: string): string {
  return `${prefix}.${randomBytes(32).toString("base64url")}`;
}

export function randomPublishId(): string {
  return `v_pub_url__${randomBytes(12).toString("base64url")}`;
}

export function splitCommaList(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return [
    ...new Set(
      value
        .split(/[\s,]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export async function readParams(c: Context): Promise<Record<string, unknown>> {
  if (["GET", "HEAD", "DELETE"].includes(c.req.method))
    return Object.fromEntries(new URL(c.req.url).searchParams.entries());
  const contentType = c.req.header("Content-Type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      const body = await c.req.json();
      return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  const text = await c.req.text().catch(() => "");
  return Object.fromEntries(new URLSearchParams(text).entries());
}

export function parseBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return fallback;
  if (["true", "1", "yes"].includes(value.toLowerCase())) return true;
  if (["false", "0", "no"].includes(value.toLowerCase())) return false;
  return fallback;
}

export function validBoolean(value: unknown): boolean {
  return (
    typeof value === "boolean" ||
    (typeof value === "string" && ["true", "false", "1", "0", "yes", "no"].includes(value.toLowerCase()))
  );
}

export function integerParam(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return undefined;
}

export function selectedFields<T extends Record<string, unknown>>(
  object: T,
  fields: string[] | undefined,
  defaults: string[],
): Record<string, unknown> {
  const requested = fields?.length ? fields : defaults;
  const output: Record<string, unknown> = {};
  for (const field of requested) if (field in object) output[field] = object[field];
  return output;
}

export function serializeTikTokUser(
  user: TikTokUser,
  fields: string[] | undefined,
  scopes: string[],
): Record<string, unknown> {
  const values: Record<string, unknown> = {
    open_id: user.open_id,
    union_id: user.union_id,
    avatar_url: user.avatar_url,
    avatar_large_url: user.avatar_large_url,
    display_name: user.display_name,
    bio_description: user.bio_description,
    profile_deep_link: user.profile_deep_link,
    is_verified: user.is_verified,
    username: user.username,
    follower_count: user.follower_count,
    following_count: user.following_count,
    likes_count: user.likes_count,
    video_count: user.video_count,
  };
  const visible = Object.fromEntries(
    Object.entries(values).filter(([field]) => scopes.includes(USER_FIELD_SCOPES[field] ?? field)),
  );
  return selectedFields(visible, fields, ["open_id", "union_id", "avatar_url", "display_name"]);
}

export function invalidUserField(fields: string[]): string | undefined {
  return fields.find((field) => !(field in USER_FIELD_SCOPES));
}

export function scopeForUserField(field: string): string | undefined {
  return USER_FIELD_SCOPES[field];
}

export function serializeTikTokVideo(video: TikTokVideo, fields: string[] | undefined): Record<string, unknown> {
  return selectedFields(
    {
      id: video.video_id,
      create_time: video.create_time,
      cover_image_url: video.cover_image_url,
      share_url: video.share_url,
      video_description: video.video_description,
      duration: video.duration,
      height: video.height,
      width: video.width,
      title: video.title,
      embed_html: video.embed_html,
      embed_link: video.embed_link,
      like_count: video.like_count,
      comment_count: video.comment_count,
      share_count: video.share_count,
      view_count: video.view_count,
      is_aigc: video.is_aigc,
      username: video.username,
    },
    fields,
    ["id", "create_time", "cover_image_url", "share_url", "video_description", "duration"],
  );
}

export function serializeTikTokComment(comment: TikTokComment, fields: string[] | undefined): Record<string, unknown> {
  return selectedFields(
    {
      id: comment.comment_id,
      video_id: comment.video_id,
      text: comment.text,
      like_count: comment.like_count,
      reply_count: comment.reply_count,
      parent_comment_id: comment.parent_comment_id,
      create_time: comment.create_time,
      username: comment.username,
    },
    fields,
    ["id", "video_id", "text", "like_count", "reply_count", "create_time"],
  );
}

export function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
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

export function unixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
