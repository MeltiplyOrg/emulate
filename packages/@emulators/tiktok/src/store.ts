import type { Store } from "@emulators/core";
import type {
  TikTokComment,
  TikTokOAuthClient,
  TikTokPendingCode,
  TikTokPublish,
  TikTokTokenRecord,
  TikTokUser,
  TikTokVideo,
} from "./entities.js";

export function getTikTokStore(store: Store) {
  return {
    users: store.collection<TikTokUser>("tiktok.users", ["open_id", "union_id", "username"]),
    videos: store.collection<TikTokVideo>("tiktok.videos", ["video_id", "user_open_id", "username"]),
    comments: store.collection<TikTokComment>("tiktok.comments", ["comment_id", "video_id", "parent_comment_id"]),
    oauthClients: store.collection<TikTokOAuthClient>("tiktok.oauthClients", ["client_key"]),
    publishes: store.collection<TikTokPublish>("tiktok.publishes", ["publish_id", "user_open_id", "video_id"]),
  };
}

export function getAccessTokens(store: Store): Map<string, TikTokTokenRecord> {
  let tokens = store.getData<Map<string, TikTokTokenRecord>>("tiktok.oauth.accessTokens");
  if (!tokens) {
    tokens = new Map();
    store.setData("tiktok.oauth.accessTokens", tokens);
  }
  return tokens;
}

export function getRefreshTokens(store: Store): Map<string, string> {
  let tokens = store.getData<Map<string, string>>("tiktok.oauth.refreshTokens");
  if (!tokens) {
    tokens = new Map();
    store.setData("tiktok.oauth.refreshTokens", tokens);
  }
  return tokens;
}

export function getPendingCodes(store: Store): Map<string, TikTokPendingCode> {
  let codes = store.getData<Map<string, TikTokPendingCode>>("tiktok.oauth.pendingCodes");
  if (!codes) {
    codes = new Map();
    store.setData("tiktok.oauth.pendingCodes", codes);
  }
  return codes;
}

const ID_BASES: Record<string, bigint> = {
  user: 6920000000000000000n,
  video: 7330000000000000000n,
  comment: 7440000000000000000n,
  publish: 7550000000000000000n,
};

function externalIds(store: Store, kind: string): Set<string> {
  const fs = getTikTokStore(store);
  if (kind === "user") return new Set(fs.users.all().map((item) => item.open_id));
  if (kind === "video") return new Set(fs.videos.all().map((item) => item.video_id));
  if (kind === "comment") return new Set(fs.comments.all().map((item) => item.comment_id));
  return new Set(fs.publishes.all().map((item) => item.publish_id));
}

export function nextTikTokId(store: Store, kind: "user" | "video" | "comment" | "publish"): string {
  const counters = store.getData<Record<string, string>>("tiktok.idCounters") ?? {};
  const used = externalIds(store, kind);
  let value = BigInt(counters[kind] ?? ID_BASES[kind].toString());
  while (used.has(value.toString())) value += 1n;
  const id = value.toString();
  counters[kind] = (value + 1n).toString();
  store.setData("tiktok.idCounters", counters);
  return id;
}
