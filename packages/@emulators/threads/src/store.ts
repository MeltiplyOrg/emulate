import type { Collection, Store } from "@emulators/core";
import type {
  ThreadsContainer,
  ThreadsLocation,
  ThreadsMedia,
  ThreadsOAuthClient,
  ThreadsPendingCode,
  ThreadsTokenRecord,
  ThreadsUser,
} from "./entities.js";

export interface ThreadsStore {
  users: Collection<ThreadsUser>;
  oauthClients: Collection<ThreadsOAuthClient>;
  media: Collection<ThreadsMedia>;
  containers: Collection<ThreadsContainer>;
  locations: Collection<ThreadsLocation>;
}

export function getThreadsStore(store: Store): ThreadsStore {
  return {
    users: store.collection<ThreadsUser>("threads.users", ["threads_id", "username"]),
    oauthClients: store.collection<ThreadsOAuthClient>("threads.oauth_clients", ["client_id"]),
    media: store.collection<ThreadsMedia>("threads.media", [
      "media_id",
      "owner_threads_id",
      "username",
      "shortcode",
      "replied_to_id",
      "root_post_id",
      "topic_tag",
    ]),
    containers: store.collection<ThreadsContainer>("threads.containers", ["container_id", "owner_threads_id"]),
    locations: store.collection<ThreadsLocation>("threads.locations", ["location_id", "name"]),
  };
}

export function getAccessTokens(store: Store): Map<string, ThreadsTokenRecord> {
  let tokens = store.getData<Map<string, ThreadsTokenRecord>>("threads.oauth.accessTokens");
  if (!tokens) {
    tokens = new Map();
    store.setData("threads.oauth.accessTokens", tokens);
  }
  return tokens;
}

export function getPendingCodes(store: Store): Map<string, ThreadsPendingCode> {
  let codes = store.getData<Map<string, ThreadsPendingCode>>("threads.oauth.pendingCodes");
  if (!codes) {
    codes = new Map();
    store.setData("threads.oauth.pendingCodes", codes);
  }
  return codes;
}

export function getDeleteEvents(store: Store): Array<{ owner_threads_id: string; at: number }> {
  let events = store.getData<Array<{ owner_threads_id: string; at: number }>>("threads.deleteEvents");
  if (!events) {
    events = [];
    store.setData("threads.deleteEvents", events);
  }
  return events;
}

export function getLocationSearchEvents(store: Store): Array<{ user_threads_id: string; at: number }> {
  let events = store.getData<Array<{ user_threads_id: string; at: number }>>("threads.locationSearchEvents");
  if (!events) {
    events = [];
    store.setData("threads.locationSearchEvents", events);
  }
  return events;
}

export function getKeywordSearchEvents(store: Store): Array<{ user_threads_id: string; at: number }> {
  let events = store.getData<Array<{ user_threads_id: string; at: number }>>("threads.keywordSearchEvents");
  if (!events) {
    events = [];
    store.setData("threads.keywordSearchEvents", events);
  }
  return events;
}

export function getProfileLookupEvents(store: Store): Array<{ user_threads_id: string; at: number }> {
  let events = store.getData<Array<{ user_threads_id: string; at: number }>>("threads.profileLookupEvents");
  if (!events) {
    events = [];
    store.setData("threads.profileLookupEvents", events);
  }
  return events;
}

export function nextThreadsId(store: Store, kind: "user" | "media" | "container" | "location"): string {
  const counters = (() => {
    let value = store.getData<Record<string, number>>("threads.idCounters");
    if (!value) {
      value = {};
      store.setData("threads.idCounters", value);
    }
    return value;
  })();

  const bases: Record<typeof kind, bigint> = {
    user: 17841400000000000n,
    media: 18014300000000000n,
    container: 17889600000000000n,
    location: 106000000000000n,
  };
  let next = Math.max(counters[kind] ?? 0, 0);
  const lookup: Record<typeof kind, { collection: string; field: string }> = {
    user: { collection: "threads.users", field: "threads_id" },
    media: { collection: "threads.media", field: "media_id" },
    container: { collection: "threads.containers", field: "container_id" },
    location: { collection: "threads.locations", field: "location_id" },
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
