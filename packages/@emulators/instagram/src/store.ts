import type { Store } from "@emulators/core";
import type {
  InstagramComment,
  InstagramContainer,
  InstagramHashtag,
  InstagramMedia,
  InstagramOAuthClient,
  InstagramPendingCode,
  InstagramTokenRecord,
  InstagramUser,
} from "./entities.js";

export function getInstagramStore(store: Store) {
  return {
    users: store.collection<InstagramUser>("instagram.users", ["instagram_id", "username"]),
    oauthClients: store.collection<InstagramOAuthClient>("instagram.oauth_clients", ["client_id"]),
    media: store.collection<InstagramMedia>("instagram.media", [
      "media_id",
      "owner_instagram_id",
      "username",
      "shortcode",
      "media_product_type",
    ]),
    containers: store.collection<InstagramContainer>("instagram.containers", ["container_id", "owner_instagram_id"]),
    comments: store.collection<InstagramComment>("instagram.comments", ["comment_id", "media_id", "parent_comment_id"]),
    hashtags: store.collection<InstagramHashtag>("instagram.hashtags", ["hashtag_id", "name"]),
  };
}

export type InstagramStore = ReturnType<typeof getInstagramStore>;

export function getAccessTokens(store: Store): Map<string, InstagramTokenRecord> {
  let tokens = store.getData<Map<string, InstagramTokenRecord>>("instagram.oauth.accessTokens");
  if (!(tokens instanceof Map)) {
    tokens = new Map();
    store.setData("instagram.oauth.accessTokens", tokens);
  }
  return tokens;
}

export function getPendingCodes(store: Store): Map<string, InstagramPendingCode> {
  let codes = store.getData<Map<string, InstagramPendingCode>>("instagram.oauth.pendingCodes");
  if (!(codes instanceof Map)) {
    codes = new Map();
    store.setData("instagram.oauth.pendingCodes", codes);
  }
  return codes;
}

export function getHashtagSearchEvents(
  store: Store,
): Array<{ user_instagram_id: string; hashtag: string; at: number }> {
  let events = store.getData<Array<{ user_instagram_id: string; hashtag: string; at: number }>>(
    "instagram.hashtagSearchEvents",
  );
  if (!events) {
    events = [];
    store.setData("instagram.hashtagSearchEvents", events);
  }
  return events;
}

export function nextInstagramId(store: Store, kind: "user" | "media" | "container" | "comment" | "hashtag"): string {
  const counters = (() => {
    let value = store.getData<Record<string, number>>("instagram.idCounters");
    if (!value || typeof value !== "object" || value instanceof Map) {
      value = {};
      store.setData("instagram.idCounters", value);
    }
    return value;
  })();
  const bases: Record<typeof kind, bigint> = {
    user: 17841400000000000n,
    media: 17920200000000000n,
    container: 17889400000000000n,
    comment: 17873400000000000n,
    hashtag: 17843800000000000n,
  };
  let next = Math.max(counters[kind] ?? 0, 0);
  const lookup: Record<typeof kind, { collection: string; field: string }> = {
    user: { collection: "instagram.users", field: "instagram_id" },
    media: { collection: "instagram.media", field: "media_id" },
    container: { collection: "instagram.containers", field: "container_id" },
    comment: { collection: "instagram.comments", field: "comment_id" },
    hashtag: { collection: "instagram.hashtags", field: "hashtag_id" },
  };
  let candidate = (bases[kind] + BigInt(next)).toString();
  const collection = store.collection<any>(lookup[kind].collection);
  while (collection.findOneBy(lookup[kind].field, candidate)) {
    next += 1;
    candidate = (bases[kind] + BigInt(next)).toString();
  }
  counters[kind] = next + 1;
  return candidate;
}
