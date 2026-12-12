import type { Store, WebhookDispatcher } from "@emulators/core";
import type { ThreadsMedia, ThreadsSeedConfig, ThreadsSeedPost, ThreadsSeedUser } from "./entities.js";
import { buildDefaultThreadsConfig } from "./defaults.js";
import { buildPermalinkForSeed, randomSeedShortcode, seedTimestamp } from "./seed-utils.js";
import { getThreadsStore, nextThreadsId } from "./store.js";

export function setThreadsSeedConfig(store: Store, config: ThreadsSeedConfig): void {
  store.setData("threads.seedConfig", config);
  store.setData("threads.strict_scopes", config.strict_scopes === true);
  store.setData("threads.publishProcessingMs", config.publish_processing_ms ?? 0);
}

export function getThreadsSeedConfig(store: Store): ThreadsSeedConfig {
  return store.getData<ThreadsSeedConfig>("threads.seedConfig") ?? buildDefaultThreadsConfig();
}

function insertUser(store: Store, input: ThreadsSeedUser) {
  const ts = getThreadsStore(store);
  const username = input.username.replace(/^@/, "").toLowerCase();
  const existing = ts.users.findOneBy("username", username);
  if (existing) return existing;
  return ts.users.insert({
    threads_id: input.id ?? nextThreadsId(store, "user"),
    username,
    name: input.name ?? input.username,
    threads_biography: input.biography ?? null,
    threads_profile_picture_url: input.profile_picture_url ?? null,
    is_verified: input.is_verified ?? false,
    is_private: input.is_private ?? false,
    followers_count: input.followers_count ?? 0,
    recently_searched_keywords: input.recently_searched_keywords ?? [],
  });
}

function insertPost(store: Store, input: ThreadsSeedPost): ThreadsMedia {
  const ts = getThreadsStore(store);
  const owner =
    (input.username ? ts.users.findOneBy("username", input.username.replace(/^@/, "").toLowerCase()) : undefined) ??
    ts.users.all()[0];
  if (!owner) throw new Error("Threads seed posts require at least one seeded user");
  const existing = input.id ? ts.media.findOneBy("media_id", input.id) : undefined;
  if (existing) return existing;
  const shortcode = input.shortcode ?? randomSeedShortcode(input.text ?? input.id ?? owner.username);
  const mediaType = input.media_type ?? "TEXT_POST";
  return ts.media.insert({
    media_id: input.id ?? nextThreadsId(store, "media"),
    owner_threads_id: owner.threads_id,
    username: owner.username,
    media_product_type: "THREADS",
    media_type: mediaType,
    text: input.text ?? null,
    media_url: input.media_url ?? null,
    thumbnail_url: input.thumbnail_url ?? null,
    permalink: buildPermalinkForSeed(owner.username, shortcode),
    shortcode,
    child_media_ids: input.children ?? [],
    is_quote_post: Boolean(input.quoted_post_id),
    quoted_post_id: input.quoted_post_id ?? null,
    reposted_post_id: input.reposted_post_id ?? null,
    alt_text: input.alt_text ?? null,
    link_attachment_url: input.link_attachment_url ?? null,
    gif_url: input.gif_url ?? null,
    poll_attachment: null,
    topic_tag: input.topic_tag ?? null,
    is_spoiler_media: false,
    text_entities: null,
    text_attachment: null,
    location_id: null,
    timestamp: seedTimestamp(input.timestamp),
    root_post_id: input.root_post_id ?? null,
    replied_to_id: input.replied_to_id ?? null,
    is_reply: Boolean(input.replied_to_id),
    hide_status: input.hide_status ?? "NOT_HUSHED",
    reply_audience: input.reply_audience ?? "everyone",
    reply_approval_status: input.reply_approval_status ?? "approved",
    enable_reply_approvals: false,
    is_ghost_post: input.is_ghost_post ?? false,
    ghost_post_status: input.is_ghost_post ? "ACTIVE" : null,
    ghost_post_expiration_timestamp: null,
    is_made_with_ai: false,
    allowlisted_country_codes: null,
    views: input.views ?? 0,
    likes: input.likes ?? 0,
    reposts: input.reposts ?? 0,
    quotes: input.quotes ?? 0,
    shares: input.shares ?? 0,
    clicks: input.clicks ?? 0,
    deleted: false,
  });
}

export function applyThreadsConfig(store: Store, config: ThreadsSeedConfig): void {
  const ts = getThreadsStore(store);
  for (const collection of [ts.users, ts.oauthClients, ts.media, ts.containers, ts.locations]) collection.clear();
  store.setData("threads.oauth.accessTokens", new Map());
  store.setData("threads.oauth.pendingCodes", new Map());
  store.setData("threads.deleteEvents", []);
  store.setData("threads.locationSearchEvents", []);
  store.setData("threads.keywordSearchEvents", []);
  store.setData("threads.profileLookupEvents", []);
  store.setData("threads.idCounters", {});

  for (const client of config.oauth_clients ?? []) {
    ts.oauthClients.insert({
      client_id: client.client_id,
      client_secret: client.client_secret,
      name: client.name ?? "Threads app",
      redirect_uris: client.redirect_uris,
    });
  }
  for (const user of config.users ?? []) insertUser(store, user);
  for (const post of config.posts ?? []) insertPost(store, post);
  for (const location of config.locations ?? []) {
    ts.locations.insert({
      location_id: location.id ?? nextThreadsId(store, "location"),
      name: location.name,
      address: location.address ?? null,
      city: location.city ?? null,
      country: location.country ?? null,
      latitude: location.latitude ?? null,
      longitude: location.longitude ?? null,
      postal_code: location.postal_code ?? null,
    });
  }

  store.setData("threads.webhookConfig", config.webhooks ?? []);
}

export function syncThreadsWebhooks(store: Store, webhooks: WebhookDispatcher): void {
  for (const existing of webhooks.getSubscriptions("threads")) webhooks.unregister(existing.id);
  const configured = store.getData<ThreadsSeedConfig["webhooks"]>("threads.webhookConfig") ?? [];
  configured.forEach((hook, index) => {
    webhooks.register({
      url: hook.url,
      events: hook.events ?? ["publish", "delete", "replies", "mentions"],
      active: hook.active ?? true,
      secret: hook.secret,
      owner: "threads",
      id: index + 1,
    });
  });
}

export function seedThreadsFromConfig(store: Store, config: ThreadsSeedConfig): void {
  const merged = { ...buildDefaultThreadsConfig(), ...config };
  setThreadsSeedConfig(store, merged);
  applyThreadsConfig(store, merged);
}
