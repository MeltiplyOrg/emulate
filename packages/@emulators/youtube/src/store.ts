import { randomBytes } from "node:crypto";
import type { Store } from "@emulators/core";
import type {
  YouTubeActivity,
  YouTubeApiKey,
  YouTubeCaption,
  YouTubeChannel,
  YouTubeChannelSection,
  YouTubeComment,
  YouTubeLiveBroadcast,
  YouTubeLiveStream,
  YouTubeOAuthClient,
  YouTubePendingCode,
  YouTubePlaylist,
  YouTubePlaylistItem,
  YouTubeSubscription,
  YouTubeTokenRecord,
  YouTubeUploadSession,
  YouTubeUser,
  YouTubeVideo,
} from "./entities.js";

export function getYouTubeStore(store: Store) {
  return {
    users: store.collection<YouTubeUser>("youtube.users", ["subject", "email", "channel_id"]),
    channels: store.collection<YouTubeChannel>("youtube.channels", [
      "channel_id",
      "owner_subject",
      "handle",
      "custom_url",
    ]),
    videos: store.collection<YouTubeVideo>("youtube.videos", ["video_id", "channel_id"]),
    liveBroadcasts: store.collection<YouTubeLiveBroadcast>("youtube.liveBroadcasts", [
      "broadcast_id",
      "channel_id",
      "bound_stream_id",
    ]),
    liveStreams: store.collection<YouTubeLiveStream>("youtube.liveStreams", ["stream_id", "channel_id"]),
    playlists: store.collection<YouTubePlaylist>("youtube.playlists", ["playlist_id", "channel_id"]),
    playlistItems: store.collection<YouTubePlaylistItem>("youtube.playlistItems", [
      "playlist_item_id",
      "playlist_id",
      "video_id",
    ]),
    comments: store.collection<YouTubeComment>("youtube.comments", [
      "comment_id",
      "video_id",
      "parent_id",
      "channel_id",
    ]),
    subscriptions: store.collection<YouTubeSubscription>("youtube.subscriptions", [
      "subscription_id",
      "subscriber_channel_id",
      "channel_id",
    ]),
    captions: store.collection<YouTubeCaption>("youtube.captions", ["caption_id", "video_id", "channel_id"]),
    activities: store.collection<YouTubeActivity>("youtube.activities", ["activity_id", "channel_id", "video_id"]),
    channelSections: store.collection<YouTubeChannelSection>("youtube.channelSections", ["section_id", "channel_id"]),
    oauthClients: store.collection<YouTubeOAuthClient>("youtube.oauthClients", ["client_id"]),
    apiKeys: store.collection<YouTubeApiKey>("youtube.apiKeys", ["key"]),
    uploadSessions: store.collection<YouTubeUploadSession>("youtube.uploadSessions", ["session_id", "channel_id"]),
  };
}

export function getAccessTokens(store: Store): Map<string, YouTubeTokenRecord> {
  let tokens = store.getData<Map<string, YouTubeTokenRecord>>("youtube.oauth.accessTokens");
  if (!tokens) {
    tokens = new Map();
    store.setData("youtube.oauth.accessTokens", tokens);
  }
  return tokens;
}

export function getRefreshTokens(store: Store): Map<string, YouTubeTokenRecord> {
  let tokens = store.getData<Map<string, YouTubeTokenRecord>>("youtube.oauth.refreshTokens");
  if (!tokens) {
    tokens = new Map();
    store.setData("youtube.oauth.refreshTokens", tokens);
  }
  return tokens;
}

export function getPendingCodes(store: Store): Map<string, YouTubePendingCode> {
  let codes = store.getData<Map<string, YouTubePendingCode>>("youtube.oauth.pendingCodes");
  if (!codes) {
    codes = new Map();
    store.setData("youtube.oauth.pendingCodes", codes);
  }
  return codes;
}

const YOUTUBE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function randomYouTubeId(length = 11): string {
  const bytes = randomBytes(length);
  return [...bytes].map((byte) => YOUTUBE_ALPHABET[byte % YOUTUBE_ALPHABET.length]).join("");
}

function existingValues(store: Store, kind: string): Set<string> {
  const ys = getYouTubeStore(store);
  if (kind === "channel") return new Set(ys.channels.all().map((item) => item.channel_id));
  if (kind === "video")
    return new Set([
      ...ys.videos.all().map((item) => item.video_id),
      ...ys.liveBroadcasts.all().map((item) => item.broadcast_id),
    ]);
  if (kind === "liveBroadcast") return new Set(ys.liveBroadcasts.all().map((item) => item.broadcast_id));
  if (kind === "liveStream") return new Set(ys.liveStreams.all().map((item) => item.stream_id));
  if (kind === "playlist") return new Set(ys.playlists.all().map((item) => item.playlist_id));
  if (kind === "playlistItem") return new Set(ys.playlistItems.all().map((item) => item.playlist_item_id));
  if (kind === "comment") return new Set(ys.comments.all().map((item) => item.comment_id));
  if (kind === "subscription") return new Set(ys.subscriptions.all().map((item) => item.subscription_id));
  if (kind === "caption") return new Set(ys.captions.all().map((item) => item.caption_id));
  if (kind === "activity") return new Set(ys.activities.all().map((item) => item.activity_id));
  return new Set(ys.channelSections.all().map((item) => item.section_id));
}

export function nextYouTubeId(
  store: Store,
  kind:
    | "channel"
    | "video"
    | "liveBroadcast"
    | "liveStream"
    | "playlist"
    | "playlistItem"
    | "comment"
    | "subscription"
    | "caption"
    | "activity"
    | "section",
): string {
  const used = existingValues(store, kind);
  const prefix =
    kind === "channel"
      ? "UC"
      : kind === "playlist"
        ? "PL"
        : kind === "playlistItem"
          ? "UEx"
          : kind === "subscription"
            ? "SU"
            : kind === "caption"
              ? "CA"
              : kind === "activity"
                ? "AC"
                : kind === "section"
                  ? "SC"
                  : "";
  let id = "";
  do {
    id = `${prefix}${randomYouTubeId(prefix ? 9 : 11)}`;
  } while (used.has(id));
  return id;
}
