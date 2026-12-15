import type { Store, WebhookDispatcher } from "@emulators/core";
import type { YouTubeChannel, YouTubeSeedConfig, YouTubeUser } from "./entities.js";
import { buildDefaultYouTubeConfig } from "./defaults.js";
import { getYouTubeStore, nextYouTubeId } from "./store.js";

export function setYouTubeSeedConfig(store: Store, config: YouTubeSeedConfig): void {
  store.setData("youtube.seedConfig", config);
  store.setData("youtube.strict_scopes", config.strict_scopes === true);
}

export function getYouTubeSeedConfig(store: Store): YouTubeSeedConfig {
  return store.getData<YouTubeSeedConfig>("youtube.seedConfig") ?? buildDefaultYouTubeConfig();
}

export function findYouTubeUser(store: Store, ref: string | undefined): YouTubeUser | undefined {
  const ys = getYouTubeStore(store);
  if (!ref) return undefined;
  return (
    ys.users.findOneBy("email", ref) ?? ys.users.findOneBy("subject", ref) ?? ys.users.findOneBy("channel_id", ref)
  );
}

export function findYouTubeChannel(store: Store, ref: string | undefined): YouTubeChannel | undefined {
  const ys = getYouTubeStore(store);
  if (!ref) return undefined;
  const normalized = ref.replace(/^@/, "").toLowerCase();
  return (
    ys.channels.findOneBy("channel_id", ref) ??
    ys.channels.findOneBy("handle", normalized) ??
    ys.channels
      .all()
      .find((channel) => channel.title === ref || channel.custom_url.replace(/^@/, "").toLowerCase() === normalized)
  );
}

function ensureUser(store: Store, email: string, channelId?: string): YouTubeUser {
  const ys = getYouTubeStore(store);
  const existing = ys.users.findOneBy("email", email);
  if (existing) return existing;
  return ys.users.insert({
    subject: `${100000000000000000000n + BigInt(ys.users.all().length + 1)}`,
    email,
    name: email.split("@")[0] ?? "YouTube user",
    channel_id: channelId ?? "",
  });
}

function addActivity(
  store: Store,
  channelId: string,
  type: string,
  videoId: string | null = null,
  playlistId: string | null = null,
) {
  const ys = getYouTubeStore(store);
  ys.activities.insert({
    activity_id: nextYouTubeId(store, "activity"),
    channel_id: channelId,
    type,
    video_id: videoId,
    playlist_id: playlistId,
    published_at: new Date().toISOString(),
  });
}

export function applyYouTubeConfig(store: Store, config: YouTubeSeedConfig): void {
  const ys = getYouTubeStore(store);
  for (const collection of [
    ys.users,
    ys.channels,
    ys.videos,
    ys.liveBroadcasts,
    ys.liveStreams,
    ys.playlists,
    ys.playlistItems,
    ys.comments,
    ys.subscriptions,
    ys.captions,
    ys.activities,
    ys.channelSections,
    ys.oauthClients,
    ys.apiKeys,
    ys.uploadSessions,
  ])
    collection.clear();
  store.setData("youtube.oauth.accessTokens", new Map());
  store.setData("youtube.oauth.refreshTokens", new Map());
  store.setData("youtube.oauth.pendingCodes", new Map());

  for (const client of config.oauth_clients ?? []) {
    ys.oauthClients.insert({
      client_id: client.client_id,
      client_secret: client.client_secret,
      name: client.name ?? "YouTube app",
      redirect_uris: client.redirect_uris,
    });
  }
  for (const key of config.api_keys ?? []) {
    ys.apiKeys.insert({ key: key.key, name: key.name ?? "API key", active: key.active ?? true });
  }
  for (const user of config.users ?? []) {
    ys.users.insert({
      subject: user.subject ?? `${100000000000000000000n + BigInt(ys.users.all().length + 1)}`,
      email: user.email,
      name: user.name ?? user.email.split("@")[0] ?? "YouTube user",
      channel_id: user.channel_id ?? "",
    });
  }

  for (const input of config.channels ?? []) {
    const owner = input.owner ? ensureUser(store, input.owner, input.id) : ys.users.all()[0];
    const channelId = input.id ?? nextYouTubeId(store, "channel");
    ys.channels.insert({
      channel_id: channelId,
      owner_subject: owner?.subject ?? "",
      title: input.title,
      description: input.description ?? "",
      custom_url: input.custom_url ?? `@${input.handle ?? input.title.toLowerCase().replace(/[^a-z0-9]+/g, "")}`,
      handle: (input.handle ?? input.custom_url ?? input.title).replace(/^@/, "").toLowerCase(),
      country: input.country ?? "US",
      published_at: "2026-01-01T00:00:00.000Z",
      uploads_playlist_id: `UU${channelId.slice(2)}`,
      likes_playlist_id: `LL${channelId.slice(2)}`,
      view_count: input.view_count ?? 0,
      subscriber_count: input.subscriber_count ?? 0,
      hidden_subscriber_count: false,
      video_count: 0,
      privacy_status: "public",
      made_for_kids: false,
      thumbnail_url: input.thumbnail_url ?? `https://example.com/youtube-channel-${channelId}.jpg`,
      banner_url: input.banner_url ?? null,
    });
    const user = ys.users.findOneBy("subject", owner?.subject ?? "");
    if (user && !user.channel_id) ys.users.update(user.id, { channel_id: channelId });
  }

  for (const input of config.videos ?? []) {
    const channel = findYouTubeChannel(store, input.channel) ?? ys.channels.all()[0];
    if (!channel) continue;
    const videoId = input.id ?? nextYouTubeId(store, "video");
    ys.videos.insert({
      video_id: videoId,
      channel_id: channel.channel_id,
      title: input.title,
      description: input.description ?? "",
      published_at: input.published_at ?? new Date().toISOString(),
      tags: input.tags ?? [],
      category_id: input.category_id ?? "22",
      default_language: "en",
      duration: "PT1M0S",
      dimension: "2d",
      definition: "hd",
      caption: true,
      licensed_content: false,
      projection: "rectangular",
      upload_status: "processed",
      privacy_status: input.privacy_status ?? "public",
      license: "youtube",
      embeddable: true,
      public_stats_viewable: true,
      made_for_kids: false,
      contains_synthetic_media: null,
      has_paid_product_placement: null,
      view_count: input.view_count ?? 0,
      like_count: input.like_count ?? 0,
      comment_count: input.comment_count ?? 0,
      share_count: input.share_count ?? 0,
      thumbnail_default: `https://i.ytimg.com/vi/${videoId}/default.jpg`,
      thumbnail_medium: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
      thumbnail_high: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      source_url: null,
      deleted: false,
    });
    addActivity(store, channel.channel_id, "upload", videoId);
  }

  for (const input of config.playlists ?? []) {
    const channel = findYouTubeChannel(store, input.channel) ?? ys.channels.all()[0];
    if (!channel) continue;
    const playlistId = input.id ?? nextYouTubeId(store, "playlist");
    ys.playlists.insert({
      playlist_id: playlistId,
      channel_id: channel.channel_id,
      title: input.title,
      description: input.description ?? "",
      published_at: new Date().toISOString(),
      privacy_status: input.privacy_status ?? "public",
      item_count: 0,
      thumbnail_url: `https://example.com/youtube-playlist-${playlistId}.jpg`,
      deleted: false,
    });
    addActivity(store, channel.channel_id, "playlist", null, playlistId);
  }

  for (const input of config.playlist_items ?? []) {
    const playlist = findYouTubePlaylist(store, input.playlist);
    const video = ys.videos.findOneBy("video_id", input.video);
    if (!playlist || !video) continue;
    ys.playlistItems.insert({
      playlist_item_id: input.id ?? nextYouTubeId(store, "playlistItem"),
      playlist_id: playlist.playlist_id,
      video_id: video.video_id,
      channel_id: playlist.channel_id,
      position: input.position ?? 0,
      published_at: new Date().toISOString(),
      deleted: false,
    });
    ys.playlists.update(playlist.id, { item_count: playlist.item_count + 1 });
  }

  for (const input of config.comments ?? []) {
    const video = ys.videos.findOneBy("video_id", input.video);
    const author = input.author ? findYouTubeChannel(store, input.author) : ys.channels.all()[0];
    if (!video || !author) continue;
    ys.comments.insert({
      comment_id: input.id ?? nextYouTubeId(store, "comment"),
      video_id: video.video_id,
      channel_id: video.channel_id,
      author_channel_id: author.channel_id,
      author_name: author.title,
      text: input.text,
      parent_id: input.parent_id ?? null,
      like_count: 0,
      moderation_status: "published",
      published_at: input.published_at ?? new Date().toISOString(),
      updated_at_google: input.published_at ?? new Date().toISOString(),
      deleted: false,
    });
  }

  for (const input of config.subscriptions ?? []) {
    const subscriber = findYouTubeChannel(store, input.subscriber);
    const channel = findYouTubeChannel(store, input.channel);
    if (!subscriber || !channel) continue;
    ys.subscriptions.insert({
      subscription_id: input.id ?? nextYouTubeId(store, "subscription"),
      subscriber_channel_id: subscriber.channel_id,
      channel_id: channel.channel_id,
      title: channel.title,
      description: channel.description,
      published_at: new Date().toISOString(),
      deleted: false,
    });
  }

  for (const input of config.captions ?? []) {
    const video = ys.videos.findOneBy("video_id", input.video);
    if (!video) continue;
    ys.captions.insert({
      caption_id: input.id ?? nextYouTubeId(store, "caption"),
      video_id: video.video_id,
      channel_id: video.channel_id,
      language: input.language,
      name: input.name ?? input.language,
      track_kind: "standard",
      status: "serving",
      is_auto_synced: false,
      is_cc: false,
      is_draft: false,
      is_easy_reader: false,
      audio_track_type: "unknown",
      last_updated: new Date().toISOString(),
      content: input.content ?? "WEBVTT\n",
      deleted: false,
    });
  }

  for (const input of config.channel_sections ?? []) {
    const channel = findYouTubeChannel(store, input.channel);
    if (!channel) continue;
    ys.channelSections.insert({
      section_id: input.id ?? nextYouTubeId(store, "section"),
      channel_id: channel.channel_id,
      type: input.type,
      style: null,
      title: input.title ?? null,
      position: input.position ?? 0,
      playlists: input.playlists ?? [],
      channels: input.channels ?? [],
      deleted: false,
    });
  }

  for (const channel of ys.channels.all()) {
    ys.channels.update(channel.id, {
      video_count: ys.videos.findBy("channel_id", channel.channel_id).filter((video) => !video.deleted).length,
    });
  }
  for (const video of ys.videos.all()) {
    const count = ys.comments
      .findBy("video_id", video.video_id)
      .filter((comment) => !comment.deleted && !comment.parent_id).length;
    ys.videos.update(video.id, { comment_count: Math.max(video.comment_count, count) });
  }
  store.setData("youtube.webhookConfig", config.webhooks ?? []);
}

export function findYouTubePlaylist(store: Store, ref: string | undefined) {
  const ys = getYouTubeStore(store);
  if (!ref) return undefined;
  return ys.playlists.findOneBy("playlist_id", ref) ?? ys.playlists.all().find((playlist) => playlist.title === ref);
}

export function syncYouTubeWebhooks(store: Store, webhooks: WebhookDispatcher): void {
  for (const existing of webhooks.getSubscriptions("youtube")) webhooks.unregister(existing.id);
  const configured = store.getData<YouTubeSeedConfig["webhooks"]>("youtube.webhookConfig") ?? [];
  configured.forEach((hook, index) => {
    webhooks.register({
      url: hook.url,
      events: hook.events ?? ["video.upload", "playlist.create", "comment.create"],
      active: hook.active ?? true,
      secret: hook.secret,
      owner: "youtube",
      id: index + 1,
    });
  });
}

export function seedYouTubeFromConfig(store: Store, config: YouTubeSeedConfig): void {
  const merged = { ...buildDefaultYouTubeConfig(), ...config };
  setYouTubeSeedConfig(store, merged);
  applyYouTubeConfig(store, merged);
}
