import type { Store, WebhookDispatcher } from "@emulators/core";
import type { InstagramMedia, InstagramSeedConfig, InstagramSeedMedia, InstagramSeedUser } from "./entities.js";
import { buildDefaultInstagramConfig } from "./defaults.js";
import { hashtagsInText } from "./helpers.js";
import { buildPermalinkForSeed, randomSeedShortcode, seedTimestamp } from "./seed-utils.js";
import { getInstagramStore, nextInstagramId } from "./store.js";

export function setInstagramSeedConfig(store: Store, config: InstagramSeedConfig): void {
  store.setData("instagram.seedConfig", config);
  store.setData("instagram.strict_scopes", config.strict_scopes === true);
  store.setData("instagram.publishProcessingMs", config.publish_processing_ms ?? 0);
}

export function getInstagramSeedConfig(store: Store): InstagramSeedConfig {
  return store.getData<InstagramSeedConfig>("instagram.seedConfig") ?? buildDefaultInstagramConfig();
}

function normalizeUsername(username: string): string {
  return username.replace(/^@/, "").toLowerCase();
}

function insertUser(store: Store, input: InstagramSeedUser) {
  const ts = getInstagramStore(store);
  const username = normalizeUsername(input.username);
  const existing = ts.users.findOneBy("username", username);
  if (existing) return existing;
  const instagramId = input.id ?? nextInstagramId(store, "user");
  return ts.users.insert({
    instagram_id: instagramId,
    app_scoped_id: input.app_scoped_id ?? nextInstagramId(store, "user"),
    username,
    name: input.name ?? input.username,
    biography: input.biography ?? null,
    website: input.website ?? null,
    profile_picture_url: input.profile_picture_url ?? null,
    followers_count: input.followers_count ?? 0,
    follows_count: input.follows_count ?? 0,
    media_count: input.media_count ?? 0,
    account_type: input.account_type ?? "BUSINESS",
    has_profile_pic: input.has_profile_pic ?? Boolean(input.profile_picture_url),
    is_published: input.is_published ?? true,
    is_private: input.is_private ?? false,
    legacy_instagram_user_id: input.legacy_instagram_user_id ?? instagramId,
  });
}

function insertHashtag(store: Store, name: string, id?: string) {
  const ts = getInstagramStore(store);
  const normalized = name.replace(/^#/, "").toLowerCase();
  const existing = ts.hashtags.findOneBy("name", normalized);
  if (existing) return existing;
  return ts.hashtags.insert({
    hashtag_id: id ?? nextInstagramId(store, "hashtag"),
    name: normalized,
  });
}

function insertMedia(store: Store, input: InstagramSeedMedia): InstagramMedia {
  const ts = getInstagramStore(store);
  const owner =
    (input.username ? ts.users.findOneBy("username", normalizeUsername(input.username)) : undefined) ??
    ts.users.all()[0];
  if (!owner) throw new Error("Instagram seed media requires at least one seeded user");
  const existing = input.id ? ts.media.findOneBy("media_id", input.id) : undefined;
  if (existing) return existing;
  const shortcode = input.shortcode ?? randomSeedShortcode(input.caption ?? input.id ?? owner.username);
  const productType = input.media_product_type ?? "FEED";
  const mediaId = input.id ?? nextInstagramId(store, "media");
  const media = ts.media.insert({
    media_id: mediaId,
    owner_instagram_id: owner.instagram_id,
    username: owner.username,
    caption: input.caption ?? null,
    comments_count: input.comments_count ?? 0,
    like_count: input.like_count ?? 0,
    media_type: input.media_type ?? (productType === "FEED" ? "IMAGE" : "VIDEO"),
    media_product_type: productType,
    media_url: input.media_url ?? null,
    permalink: input.permalink ?? buildPermalinkForSeed(shortcode, productType),
    shortcode,
    thumbnail_url: input.thumbnail_url ?? null,
    timestamp: seedTimestamp(input.timestamp),
    is_comment_enabled: input.is_comment_enabled ?? true,
    is_shared_to_feed: input.is_shared_to_feed ?? true,
    alt_text: input.alt_text ?? null,
    child_media_ids: input.children ?? [],
    is_carousel_item: input.is_carousel_item ?? false,
    legacy_instagram_media_id: mediaId,
    location_id: input.location_id ?? null,
    tagged_usernames: (input.tagged_usernames ?? []).map(normalizeUsername),
    mentioned_usernames: (input.mentioned_usernames ?? []).map(normalizeUsername),
    collaborator_usernames: (input.collaborator_usernames ?? []).map(normalizeUsername),
    user_tags: null,
    product_tags: null,
    trial_params: null,
    audio_name: input.audio_name ?? null,
    is_ai_generated: false,
    copyright_check_status:
      input.media_type === "VIDEO" || productType !== "FEED" ? { matches_found: false, status: "completed" } : null,
    media_url_omitted: input.media_url_omitted ?? false,
    boost_eligible: true,
    views: input.views ?? 0,
    reach: input.reach ?? 0,
    impressions: input.impressions ?? 0,
    plays: input.plays ?? 0,
    shares: input.shares ?? 0,
    saves: input.saves ?? 0,
    total_interactions:
      input.total_interactions ??
      (input.like_count ?? 0) + (input.comments_count ?? 0) + (input.shares ?? 0) + (input.saves ?? 0),
    api_published: false,
    deleted: false,
  });
  for (const tag of hashtagsInText(media.caption)) insertHashtag(store, tag);
  return media;
}

function insertComment(store: Store, input: NonNullable<InstagramSeedConfig["comments"]>[number]) {
  const ts = getInstagramStore(store);
  const media = input.media_id
    ? ts.media.findOneBy("media_id", input.media_id)
    : input.media_shortcode
      ? ts.media.findOneBy("shortcode", input.media_shortcode)
      : undefined;
  if (!media) return undefined;
  const existing = input.id ? ts.comments.findOneBy("comment_id", input.id) : undefined;
  if (existing) return existing;
  const author = input.author_instagram_id
    ? ts.users.findOneBy("instagram_id", input.author_instagram_id)
    : input.username
      ? ts.users.findOneBy("username", normalizeUsername(input.username))
      : undefined;
  const commentId = input.id ?? nextInstagramId(store, "comment");
  return ts.comments.insert({
    comment_id: commentId,
    media_id: media.media_id,
    parent_comment_id: input.parent_id ?? null,
    author_instagram_id: author?.instagram_id ?? input.author_instagram_id ?? null,
    username: author?.username ?? normalizeUsername(input.username ?? "instagram_user"),
    text: input.text,
    timestamp: seedTimestamp(input.timestamp),
    hidden: input.hidden ?? false,
    like_count: input.like_count ?? 0,
    legacy_instagram_comment_id: commentId,
  });
}

export function applyInstagramConfig(store: Store, config: InstagramSeedConfig): void {
  const ts = getInstagramStore(store);
  for (const collection of [ts.users, ts.oauthClients, ts.media, ts.containers, ts.comments, ts.hashtags])
    collection.clear();
  store.setData("instagram.oauth.accessTokens", new Map());
  store.setData("instagram.oauth.pendingCodes", new Map());
  store.setData("instagram.hashtagSearchEvents", []);
  store.setData("instagram.idCounters", {});

  for (const client of config.oauth_clients ?? []) {
    ts.oauthClients.insert({
      client_id: client.client_id,
      client_secret: client.client_secret,
      name: client.name ?? "Instagram app",
      redirect_uris: client.redirect_uris,
    });
  }
  for (const user of config.users ?? []) insertUser(store, user);
  for (const hashtag of config.hashtags ?? []) insertHashtag(store, hashtag.name, hashtag.id);
  for (const media of config.media ?? []) insertMedia(store, media);
  for (const comment of config.comments ?? []) insertComment(store, comment);

  for (const media of ts.media.all()) {
    const commentCount = ts.comments.findBy("media_id", media.media_id).length;
    ts.media.update(media.id, { comments_count: commentCount });
  }

  for (const user of ts.users.all()) {
    const count = ts.media
      .findBy("owner_instagram_id", user.instagram_id)
      .filter((media) => !media.deleted && !media.is_carousel_item).length;
    ts.users.update(user.id, { media_count: count });
  }

  store.setData("instagram.webhookConfig", config.webhooks ?? []);
}

export function syncInstagramWebhooks(store: Store, webhooks: WebhookDispatcher): void {
  for (const existing of webhooks.getSubscriptions("instagram")) webhooks.unregister(existing.id);
  const configured = store.getData<InstagramSeedConfig["webhooks"]>("instagram.webhookConfig") ?? [];
  configured.forEach((hook, index) => {
    webhooks.register({
      url: hook.url,
      events: hook.events ?? ["comments", "mentions", "story_insights"],
      active: hook.active ?? true,
      secret: hook.secret,
      owner: "instagram",
      id: index + 1,
    });
  });
}

export function seedInstagramFromConfig(store: Store, config: InstagramSeedConfig): void {
  const merged = { ...buildDefaultInstagramConfig(), ...config };
  setInstagramSeedConfig(store, merged);
  applyInstagramConfig(store, merged);
}
