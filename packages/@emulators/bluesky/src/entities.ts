import type { Entity } from "@emulators/core";

export interface BlueskyActor extends Entity {
  did: string;
  handle: string;
  display_name: string;
  description: string;
  avatar: string | null;
  banner: string | null;
  email: string | null;
  password: string;
  email_confirmed: boolean;
  pronouns: string | null;
  website: string | null;
  followers_count: number;
  follows_count: number;
  posts_count: number;
  indexed_at: string;
  active: boolean;
  status: "takendown" | "suspended" | "deactivated" | null;
}

export interface BlueskyRefreshToken extends Entity {
  token: string;
  next_token: string | null;
  did: string;
  jti: string;
  expires_at: number;
  grace_expires_at: number | null;
  revoked: boolean;
  scope: string;
}

export interface BlueskySeededAccessToken extends Entity {
  token: string;
  did: string;
  scope: string;
  expires_at: number;
}

export interface BlueskyRecord extends Entity {
  uri: string;
  cid: string;
  repo_did: string;
  collection: string;
  rkey: string;
  value: Record<string, unknown>;
  indexed_at: string;
  validation_status: "valid" | "unknown";
}

export interface BlueskyBlob extends Entity {
  cid: string;
  did: string;
  mime_type: string;
  size: number;
  data: string;
  permanent: boolean;
}

export interface BlueskyPreference extends Entity {
  did: string;
  preferences: Array<Record<string, unknown>>;
}

export interface BlueskyNotification extends Entity {
  uri: string;
  cid: string;
  author_did: string;
  recipient_did: string;
  reason: "like" | "repost" | "follow" | "mention" | "reply" | "quote";
  reason_subject: string | null;
  record: Record<string, unknown>;
  is_read: boolean;
  indexed_at: string;
}

export interface BlueskyVideoJob extends Entity {
  job_id: string;
  did: string;
  state: "JOB_STATE_CREATED" | "JOB_STATE_PROGRESS" | "JOB_STATE_COMPLETED" | "JOB_STATE_FAILED";
  progress: number;
  blob: Record<string, unknown> | null;
  mime_type: string;
  size: number;
  data: string;
  error: string | null;
  message: string | null;
}
