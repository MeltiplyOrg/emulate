import { Store, type Collection } from "@emulators/core";
import type {
  BlueskyActor,
  BlueskyBlob,
  BlueskyNotification,
  BlueskyPreference,
  BlueskyRecord,
  BlueskyRefreshToken,
  BlueskySeededAccessToken,
  BlueskyVideoJob,
} from "./entities.js";

export interface BlueskyStore {
  actors: Collection<BlueskyActor>;
  refreshTokens: Collection<BlueskyRefreshToken>;
  accessTokens: Collection<BlueskySeededAccessToken>;
  records: Collection<BlueskyRecord>;
  blobs: Collection<BlueskyBlob>;
  preferences: Collection<BlueskyPreference>;
  notifications: Collection<BlueskyNotification>;
  videoJobs: Collection<BlueskyVideoJob>;
}

export function getBlueskyStore(store: Store): BlueskyStore {
  return {
    actors: store.collection<BlueskyActor>("bluesky.actors", ["did", "handle", "email"]),
    refreshTokens: store.collection<BlueskyRefreshToken>("bluesky.refresh_tokens", ["token", "did", "jti"]),
    accessTokens: store.collection<BlueskySeededAccessToken>("bluesky.access_tokens", ["token", "did"]),
    records: store.collection<BlueskyRecord>("bluesky.records", ["uri", "cid", "repo_did", "collection", "rkey"]),
    blobs: store.collection<BlueskyBlob>("bluesky.blobs", ["cid", "did"]),
    preferences: store.collection<BlueskyPreference>("bluesky.preferences", ["did"]),
    notifications: store.collection<BlueskyNotification>("bluesky.notifications", [
      "uri",
      "author_did",
      "recipient_did",
    ]),
    videoJobs: store.collection<BlueskyVideoJob>("bluesky.video_jobs", ["job_id", "did"]),
  };
}
