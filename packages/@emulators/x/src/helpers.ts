import { randomBytes } from "crypto";
import type { Context, Store, TokenMap } from "@emulators/core";
import { getXStore } from "./store.js";
import type { XMedia, XPost, XUser } from "./entities.js";

export function randomToken(prefix: string): string {
  return `${prefix}_${randomBytes(32).toString("base64url")}`;
}

export function nextXId(store: Store): string {
  const counter = (store.getData<number>("x.id_counter") ?? 0) + 1;
  store.setData("x.id_counter", counter);
  return String(Date.now() * 1000 + (counter % 1000));
}

export function xProblem(
  c: Context,
  status: number,
  title: string,
  detail: string,
  type = "about:blank",
  extra: Record<string, unknown> = {},
): Response {
  return c.json({ type, title, status, detail, ...extra }, status);
}

export function invalidRequest(c: Context, detail: string, extra: Record<string, unknown> = {}): Response {
  return xProblem(c, 400, "Invalid Request", detail, "https://api.x.com/2/problems/invalid-request", extra);
}

export function unauthorized(c: Context, detail = "Unauthorized"): Response {
  return xProblem(c, 401, "Unauthorized", detail);
}

export function forbidden(c: Context, detail = "Forbidden"): Response {
  return xProblem(c, 403, "Forbidden", detail);
}

export function resourceNotFound(
  c: Context,
  resourceType: string,
  resourceId: string,
  detail = `The ${resourceType} with ID ${resourceId} was not found.`,
): Response {
  return xProblem(c, 404, "Not Found Error", detail, "https://api.x.com/2/problems/resource-not-found", {
    resource_type: resourceType,
    resource_id: resourceId,
  });
}

export function conflict(c: Context, detail: string): Response {
  return xProblem(c, 409, "Conflict", detail);
}

export function queryList(c: Context, name: string): string[] {
  const values = new URL(c.req.url).searchParams.getAll(name);
  return values
    .flatMap((value) => value.split(","))
    .map((value) => value.trim())
    .filter(Boolean);
}

export function requestedFields(c: Context, singular: string, plural?: string): Set<string> {
  return new Set([...queryList(c, singular), ...queryList(c, plural ?? "")]);
}

export function parseBoundedInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

export function userByAnyId(store: Store, idOrUsername: string | undefined | null): XUser | undefined {
  if (!idOrUsername) return undefined;
  const xs = getXStore(store);
  return (
    xs.users.findOneBy("x_id", idOrUsername) ??
    xs.users.findOneBy("username", idOrUsername.replace(/^@/, "")) ??
    xs.users.all().find((user) => user.username.toLowerCase() === idOrUsername.replace(/^@/, "").toLowerCase())
  );
}

export function postById(store: Store, id: string | undefined | null): XPost | undefined {
  if (!id) return undefined;
  return getXStore(store).posts.findOneBy("x_id", id);
}

function parseOAuth1Header(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  const value = header.replace(/^OAuth\s+/i, "");
  for (const part of value.split(/,(?=\s*oauth_)/)) {
    const match = part.trim().match(/^([^=]+)="([^"]*)"$/);
    if (match) out[decodeURIComponent(match[1])] = decodeURIComponent(match[2]);
  }
  return out;
}

export interface XAuthContext {
  user: XUser;
  token: string;
  scopes: string[];
  authType: "oauth2-user" | "oauth1-user" | "bearer";
}

export function authenticateX(c: Context, store: Store, _tokenMap?: TokenMap): XAuthContext | null {
  const xs = getXStore(store);
  const header = c.req.header("Authorization") ?? "";

  if (/^OAuth\s+/i.test(header)) {
    const params = parseOAuth1Header(header);
    const token = params.oauth_token ?? "";
    const credential = xs.oauth1Credentials.findOneBy("access_token", token);
    const user = credential ? userByAnyId(store, credential.user_id) : undefined;
    if (credential && user) {
      return { user, token, scopes: ["tweet.read", "tweet.write", "users.read"], authType: "oauth1-user" };
    }
    return null;
  }

  const token = /^Bearer\s+/i.test(header) ? header.replace(/^Bearer\s+/i, "").trim() : "";
  if (!token) return null;

  const issued = xs.accessTokens.findOneBy("token", token);
  if (issued) {
    if (issued.revoked || issued.expires_at <= Date.now()) return null;
    const user = userByAnyId(store, issued.user_id);
    return user ? { user, token, scopes: issued.scopes, authType: "oauth2-user" } : null;
  }

  return null;
}

export function requireXAuth(c: Context, store: Store, tokenMap?: TokenMap): XAuthContext | Response {
  const auth = authenticateX(c, store, tokenMap);
  if (!auth) return unauthorized(c);
  return auth;
}

export function userToApi(user: XUser, fields: Set<string> = new Set()): Record<string, unknown> {
  const out: Record<string, unknown> = { id: user.x_id, name: user.name, username: user.username };
  const include = (field: string, value: unknown) => {
    if (fields.has(field)) out[field] = value;
  };
  include("created_at", user.created_at);
  include("description", user.description);
  include("location", user.location);
  include("url", user.url);
  include("profile_image_url", user.profile_image_url);
  include("profile_banner_url", user.profile_banner_url);
  include("verified", user.verified);
  include("verified_type", user.verified_type);
  include("subscription_type", user.subscription_type);
  include("protected", user.protected);
  include("pinned_post_id", user.pinned_post_id);
  include("most_recent_post_id", user.most_recent_post_id);
  include("public_metrics", {
    followers_count: user.followers_count,
    following_count: user.following_count,
    tweet_count: user.tweet_count,
    listed_count: user.listed_count,
    like_count: user.like_count,
  });
  include("entities", {
    url: user.url
      ? {
          urls: [
            {
              start: 0,
              end: user.url.length,
              url: user.url,
              expanded_url: user.url,
              display_url: user.url.replace(/^https?:\/\//, ""),
            },
          ],
        }
      : undefined,
    description: { urls: [], hashtags: [], mentions: [], cashtags: [] },
  });
  return out;
}

export function extractEntities(text: string): Record<string, unknown> {
  const hashtags: Array<Record<string, unknown>> = [];
  const cashtags: Array<Record<string, unknown>> = [];
  const mentions: Array<Record<string, unknown>> = [];
  const urls: Array<Record<string, unknown>> = [];
  for (const match of text.matchAll(/(^|\s)([#$@])([A-Za-z0-9_]+)/g)) {
    const start = (match.index ?? 0) + match[1].length;
    const end = start + match[2].length + match[3].length;
    const row = { start, end, tag: match[3] };
    if (match[2] === "#") hashtags.push(row);
    else if (match[2] === "$") cashtags.push(row);
    else mentions.push({ start, end, username: match[3] });
  }
  for (const match of text.matchAll(/https?:\/\/[^\s]+/g)) {
    urls.push({
      start: match.index,
      end: (match.index ?? 0) + match[0].length,
      url: match[0],
      expanded_url: match[0],
      display_url: match[0].replace(/^https?:\/\//, ""),
    });
  }
  return { hashtags, cashtags, mentions, urls, annotations: [] };
}

export function postToApi(post: XPost, fields: Set<string> = new Set()): Record<string, unknown> {
  const out: Record<string, unknown> = { id: post.x_id, text: post.text };
  const include = (field: string, value: unknown) => {
    if (fields.has(field)) out[field] = value;
  };
  include("author_id", post.author_id);
  include("conversation_id", post.conversation_id);
  include("created_at", post.created_at);
  include("in_reply_to_user_id", post.in_reply_to_user_id);
  include("referenced_tweets", post.referenced_posts);
  include("referenced_posts", post.referenced_posts);
  include("attachments", {
    ...(post.media_keys.length > 0 ? { media_keys: post.media_keys } : {}),
    ...(post.poll ? { poll_ids: [post.poll.id] } : {}),
  });
  include("entities", extractEntities(post.text));
  include("reply_settings", post.reply_settings);
  include("possibly_sensitive", post.possibly_sensitive);
  include("community_id", post.community_id);
  include("source", post.source);
  include("lang", post.lang);
  include("edit_history_post_ids", post.edit_history_post_ids);
  include("edit_history_tweet_ids", post.edit_history_post_ids);
  include("public_metrics", {
    retweet_count: post.retweet_count,
    reply_count: post.reply_count,
    like_count: post.like_count,
    quote_count: post.quote_count,
    bookmark_count: post.bookmark_count,
    impression_count: post.impression_count,
  });
  include("non_public_metrics", { impression_count: post.impression_count });
  include("organic_metrics", {
    impression_count: post.impression_count,
    like_count: post.like_count,
    reply_count: post.reply_count,
    retweet_count: post.retweet_count,
  });
  if ((fields.has("note_tweet") || fields.has("note_post")) && post.note_text) {
    out[fields.has("note_post") ? "note_post" : "note_tweet"] = { text: post.note_text };
  }
  if (fields.has("edit_controls")) {
    const originalId = post.edit_history_post_ids[0] ?? post.x_id;
    const originalIdMs = Number(originalId) / 1000;
    const fallbackMs = new Date(post.created_at).getTime();
    const originalMs =
      Number.isFinite(originalIdMs) && originalIdMs > 946684800000 && originalIdMs <= Date.now() + 60_000
        ? originalIdMs
        : fallbackMs;
    const editableUntilMs = originalMs + 30 * 60 * 1000;
    const editsRemaining = Math.max(0, 5 - Math.max(0, post.edit_history_post_ids.length - 1));
    out.edit_controls = {
      editable_until: new Date(editableUntilMs).toISOString(),
      is_edit_eligible: editsRemaining > 0 && Date.now() <= editableUntilMs && !post.poll,
      edits_remaining: editsRemaining,
    };
  }
  return out;
}

export function mediaToApi(media: XMedia, fields: Set<string> = new Set()): Record<string, unknown> {
  const out: Record<string, unknown> = {
    media_key: media.media_key,
    type: media.type === "photo" ? "photo" : media.type,
  };
  const include = (field: string, value: unknown) => {
    if (fields.has(field)) out[field] = value;
  };
  include("url", media.type === "photo" ? `/x-media/${media.media_id}` : undefined);
  include("preview_image_url", media.type !== "photo" ? `/x-media/${media.media_id}/preview` : undefined);
  include("width", media.width);
  include("height", media.height);
  include("duration_ms", media.duration_ms);
  include("alt_text", media.alt_text);
  include("public_metrics", { view_count: 0 });
  return out;
}

export function mediaUploadData(media: XMedia, includeProcessing = true): Record<string, unknown> {
  const data: Record<string, unknown> = {
    id: media.media_id,
    media_key: media.media_key,
    size: media.size,
    expires_after_secs: Math.max(0, Math.floor((media.expires_at - Date.now()) / 1000)),
  };
  if (media.type === "photo") {
    data.image = { media_type: media.mime_type, w: media.width ?? 0, h: media.height ?? 0 };
  }
  if (media.type === "video" || media.type === "animated_gif") {
    data.video = { media_type: media.mime_type };
  }
  if (includeProcessing && media.processing_state) {
    data.processing_info = {
      state: media.processing_state,
      ...(media.processing_state === "succeeded"
        ? { progress_percent: 100 }
        : { check_after_secs: 1, progress_percent: media.processing_state === "in_progress" ? 50 : 0 }),
    };
  }
  return data;
}

export function advanceMediaProcessing(media: XMedia): void {
  if (!media.processing_state || media.processing_state === "succeeded" || media.processing_state === "failed") return;
  const elapsed = Date.now() - (media.processing_started_at ?? Date.now());
  media.processing_state = elapsed >= 1000 ? "succeeded" : "pending";
}

export function includesForPosts(
  store: Store,
  posts: XPost[],
  userFields: Set<string>,
  mediaFields: Set<string>,
  expansions: Set<string> = new Set(),
  postFields: Set<string> = new Set(),
): Record<string, unknown> {
  const xs = getXStore(store);
  const includeUsers = expansions.has("author_id") || expansions.has("referenced_tweets.id.author_id");
  const includeMedia = expansions.has("attachments.media_keys");
  const includePolls = expansions.has("attachments.poll_ids");
  const includeReferencedPosts = expansions.has("referenced_tweets.id") || expansions.has("referenced_posts");
  const includeEditHistory = expansions.has("edit_history_tweet_ids") || expansions.has("edit_history_post_ids");
  const users = new Map<string, XUser>();
  const mediaKeys = new Set<string>();
  const includedPosts = new Map<string, XPost>();
  const polls: XPost["poll"][] = [];
  for (const post of posts) {
    if (includeUsers) {
      const author = userByAnyId(store, post.author_id);
      if (author) users.set(author.x_id, author);
    }
    if (includeMedia) for (const key of post.media_keys) mediaKeys.add(key);
    if (includePolls && post.poll) polls.push(post.poll);
    for (const reference of post.referenced_posts) {
      const referenced = postById(store, reference.id);
      if (!referenced || referenced.deleted) continue;
      if (includeReferencedPosts) includedPosts.set(referenced.x_id, referenced);
      if (includeUsers) {
        const referencedAuthor = userByAnyId(store, referenced.author_id);
        if (referencedAuthor) users.set(referencedAuthor.x_id, referencedAuthor);
      }
    }
    if (includeEditHistory) {
      for (const historyId of post.edit_history_post_ids) {
        if (historyId === post.x_id) continue;
        const version = postById(store, historyId);
        if (version && !version.deleted) includedPosts.set(version.x_id, version);
      }
    }
  }
  const out: Record<string, unknown> = {};
  if (includeUsers) {
    const usersPayload = [...users.values()].map((user) => userToApi(user, userFields));
    if (usersPayload.length > 0) out.users = usersPayload;
  }
  if (includeMedia) {
    const media = [...mediaKeys]
      .map((key) => xs.media.findOneBy("media_key", key) ?? xs.media.findOneBy("media_id", key))
      .filter((item): item is XMedia => !!item)
      .map((item) => mediaToApi(item, mediaFields));
    if (media.length > 0) out.media = media;
  }
  if (includePolls && polls.length > 0) {
    out.polls = polls.map((poll) => ({
      id: poll!.id,
      options: poll!.options,
      duration_minutes: poll!.duration_minutes,
      end_datetime: poll!.end_datetime,
      voting_status: poll!.voting_status,
    }));
  }
  if ((includeReferencedPosts || includeEditHistory) && includedPosts.size > 0) {
    const payload = [...includedPosts.values()].map((post) => postToApi(post, postFields));
    out.tweets = payload;
    out.posts = payload;
  }
  return out;
}

export function paginatePosts(c: Context, posts: XPost[]): { items: XPost[]; meta: Record<string, unknown> } {
  const maxResults = parseBoundedInt(c.req.query("max_results"), 10, 1, 100);
  let sorted = [...posts]
    .filter((post) => !post.deleted && !post.draft)
    .sort((a, b) => Number(BigInt(b.x_id) - BigInt(a.x_id)));
  const sinceId = c.req.query("since_id");
  const untilId = c.req.query("until_id");
  if (sinceId && /^\d+$/.test(sinceId)) sorted = sorted.filter((post) => BigInt(post.x_id) > BigInt(sinceId));
  if (untilId && /^\d+$/.test(untilId)) sorted = sorted.filter((post) => BigInt(post.x_id) < BigInt(untilId));
  const token = c.req.query("pagination_token") ?? c.req.query("next_token");
  const start = token ? Math.max(0, Number(Buffer.from(token, "base64url").toString()) || 0) : 0;
  const items = sorted.slice(start, start + maxResults);
  const meta: Record<string, unknown> = {
    result_count: items.length,
    ...(items[0] ? { newest_id: items[0].x_id, oldest_id: items[items.length - 1].x_id } : {}),
  };
  if (start + maxResults < sorted.length)
    meta.next_token = Buffer.from(String(start + maxResults)).toString("base64url");
  if (start > 0) meta.previous_token = Buffer.from(String(Math.max(0, start - maxResults))).toString("base64url");
  return { items, meta };
}

export function tweetLength(text: string): number {
  let weighted = 0;
  let remaining = text;
  const urlPattern = /https?:\/\/[^\s]+/g;
  const urls = [...text.matchAll(urlPattern)];
  for (const url of urls) remaining = remaining.replace(url[0], " ".repeat(23));
  for (const char of Array.from(remaining)) weighted += char.codePointAt(0)! > 0xffff ? 2 : 1;
  return weighted;
}

export function isMutuallyExclusive(values: unknown[]): boolean {
  return values.filter((value) => value !== undefined && value !== null).length > 1;
}

export function normalizeScopes(value: string[] | string | undefined, fallback: string[] = []): string[] {
  if (Array.isArray(value)) return value.map((scope) => scope.trim()).filter(Boolean);
  if (typeof value === "string")
    return value
      .split(/[\s,]+/)
      .map((scope) => scope.trim())
      .filter(Boolean);
  return [...fallback];
}
