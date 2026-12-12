import type { Store, WebhookDispatcher } from "@emulators/core";
import type { TikTokSeedComment, TikTokSeedConfig, TikTokSeedUser, TikTokSeedVideo, TikTokUser } from "./entities.js";
import { buildDefaultTikTokConfig } from "./defaults.js";
import { getTikTokStore, nextTikTokId } from "./store.js";

export function setTikTokSeedConfig(store: Store, config: TikTokSeedConfig): void {
  store.setData("tiktok.seedConfig", config);
  store.setData("tiktok.strict_scopes", config.strict_scopes === true);
}

export function getTikTokSeedConfig(store: Store): TikTokSeedConfig {
  return store.getData<TikTokSeedConfig>("tiktok.seedConfig") ?? buildDefaultTikTokConfig();
}

export function findTikTokUser(store: Store, ref: string | undefined): TikTokUser | undefined {
  const fs = getTikTokStore(store);
  if (!ref) return undefined;
  const normalized = ref.trim().toLowerCase().replace(/^@/, "");
  return (
    fs.users.findOneBy("open_id", ref) ??
    fs.users.findOneBy("union_id", ref) ??
    fs.users.findOneBy("username", normalized) ??
    fs.users.all().find((user) => user.username.toLowerCase() === normalized)
  );
}

function insertUser(store: Store, input: TikTokSeedUser): TikTokUser {
  const fs = getTikTokStore(store);
  const openId = input.open_id ?? nextTikTokId(store, "user");
  const existing = fs.users.findOneBy("open_id", openId) ?? fs.users.findOneBy("username", input.username);
  if (existing) return existing;
  return fs.users.insert({
    open_id: openId,
    union_id: input.union_id ?? `${openIdUnionPrefix()}${openId.slice(-12)}`,
    username: input.username,
    display_name: input.display_name ?? input.username,
    avatar_url: input.avatar_url ?? `https://example.com/tiktok-avatar-${openId}.jpg`,
    avatar_large_url: input.avatar_large_url ?? null,
    bio_description: input.bio_description ?? null,
    profile_deep_link: input.profile_deep_link ?? `https://www.tiktok.com/@${input.username}`,
    is_verified: input.is_verified ?? false,
    follower_count: input.follower_count ?? 0,
    following_count: input.following_count ?? 0,
    likes_count: input.likes_count ?? 0,
    video_count: input.video_count ?? 0,
  });
}

function openIdUnionPrefix(): string {
  return "692000000000";
}

function insertVideo(store: Store, input: TikTokSeedVideo) {
  const fs = getTikTokStore(store);
  const user = findTikTokUser(store, input.username) ?? fs.users.all()[0];
  if (!user) return undefined;
  const videoId = input.id ?? nextTikTokId(store, "video");
  const existing = fs.videos.findOneBy("video_id", videoId);
  if (existing) return existing;
  const description = input.video_description ?? input.title ?? "";
  const shareUrl = input.share_url ?? `https://www.tiktok.com/@${user.username}/video/${videoId}`;
  return fs.videos.insert({
    video_id: videoId,
    user_open_id: user.open_id,
    username: user.username,
    create_time: input.create_time ?? Math.floor(Date.now() / 1000),
    cover_image_url: input.cover_image_url ?? `https://example.com/tiktok-cover-${videoId}.jpg`,
    share_url: shareUrl,
    video_description: description,
    duration: input.duration ?? 10,
    height: input.height ?? 1920,
    width: input.width ?? 1080,
    title: input.title ?? description,
    embed_html: `<blockquote class="tiktok-embed" cite="${shareUrl}"><a href="${shareUrl}"></a></blockquote>`,
    embed_link: shareUrl,
    like_count: input.like_count ?? 0,
    comment_count: input.comment_count ?? 0,
    share_count: input.share_count ?? 0,
    view_count: input.view_count ?? 0,
    is_aigc: input.is_aigc ?? false,
    privacy_level: input.privacy_level ?? "PUBLIC_TO_EVERYONE",
    media_type: input.media_type ?? "VIDEO",
    source_url: input.source_url ?? `https://example.com/tiktok-video-${videoId}.mp4`,
    deleted: false,
  });
}

function insertComment(store: Store, input: TikTokSeedComment) {
  const fs = getTikTokStore(store);
  const video = fs.videos.findOneBy("video_id", input.video_id);
  const user = findTikTokUser(store, input.username) ?? fs.users.all()[0];
  if (!video || !user) return undefined;
  const commentId = input.id ?? nextTikTokId(store, "comment");
  const existing = fs.comments.findOneBy("comment_id", commentId);
  if (existing) return existing;
  return fs.comments.insert({
    comment_id: commentId,
    video_id: video.video_id,
    user_open_id: user.open_id,
    username: user.username,
    text: input.text,
    like_count: input.like_count ?? 0,
    reply_count: 0,
    parent_comment_id: input.parent_comment_id ?? null,
    create_time: input.create_time ?? Math.floor(Date.now() / 1000),
    deleted: false,
  });
}

export function applyTikTokConfig(store: Store, config: TikTokSeedConfig): void {
  const fs = getTikTokStore(store);
  for (const collection of [fs.users, fs.videos, fs.comments, fs.oauthClients, fs.publishes]) collection.clear();
  store.setData("tiktok.oauth.accessTokens", new Map());
  store.setData("tiktok.oauth.refreshTokens", new Map());
  store.setData("tiktok.oauth.pendingCodes", new Map());
  store.setData("tiktok.idCounters", {});

  for (const client of config.oauth_clients ?? []) {
    fs.oauthClients.insert({
      client_key: client.client_key,
      client_secret: client.client_secret,
      name: client.name ?? "TikTok app",
      redirect_uris: client.redirect_uris,
      unaudited: client.unaudited ?? false,
    });
  }
  for (const user of config.users ?? []) insertUser(store, user);
  for (const video of config.videos ?? []) insertVideo(store, video);
  for (const comment of config.comments ?? []) insertComment(store, comment);

  for (const video of fs.videos.all()) {
    const count = fs.comments.findBy("video_id", video.video_id).filter((comment) => !comment.deleted).length;
    fs.videos.update(video.id, { comment_count: Math.max(video.comment_count, count) });
  }
  for (const user of fs.users.all()) {
    const count = fs.videos.findBy("user_open_id", user.open_id).filter((video) => !video.deleted).length;
    fs.users.update(user.id, { video_count: Math.max(user.video_count, count) });
  }
  for (const comment of fs.comments.all()) {
    const count = fs.comments.findBy("parent_comment_id", comment.comment_id).filter((reply) => !reply.deleted).length;
    fs.comments.update(comment.id, { reply_count: count });
  }

  store.setData("tiktok.webhookConfig", config.webhooks ?? []);
}

export function syncTikTokWebhooks(store: Store, webhooks: WebhookDispatcher): void {
  for (const existing of webhooks.getSubscriptions("tiktok")) webhooks.unregister(existing.id);
  const configured = store.getData<TikTokSeedConfig["webhooks"]>("tiktok.webhookConfig") ?? [];
  configured.forEach((hook, index) => {
    webhooks.register({
      url: hook.url,
      events: hook.events ?? ["post.publish.complete", "post.publish.failed", "post.publish.inbox_delivered"],
      active: hook.active ?? true,
      secret: hook.secret,
      owner: "tiktok",
      id: index + 1,
    });
  });
}

export function seedTikTokFromConfig(store: Store, config: TikTokSeedConfig): void {
  const merged = { ...buildDefaultTikTokConfig(), ...config };
  setTikTokSeedConfig(store, merged);
  applyTikTokConfig(store, merged);
}
