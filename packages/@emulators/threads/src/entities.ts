import type { Entity } from "@emulators/core";

export type ThreadsMediaType = "TEXT" | "IMAGE" | "VIDEO" | "CAROUSEL";
export type ThreadsPublishedMediaType = "TEXT_POST" | "IMAGE" | "VIDEO" | "CAROUSEL_ALBUM" | "AUDIO" | "REPOST_FACADE";
export type ThreadsContainerStatus = "EXPIRED" | "ERROR" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED";
export type ThreadsHideStatus = "NOT_HUSHED" | "UNHUSHED" | "HIDDEN" | "COVERED" | "BLOCKED" | "RESTRICTED";
export type ThreadsReplyApprovalStatus = "pending" | "ignored" | "approved";
export type ThreadsReplyControl =
  | "everyone"
  | "accounts_you_follow"
  | "mentioned_only"
  | "parent_post_author_only"
  | "followers_only";

export interface ThreadsUser extends Entity {
  threads_id: string;
  username: string;
  name: string;
  threads_biography: string | null;
  threads_profile_picture_url: string | null;
  is_verified: boolean;
  is_private: boolean;
  followers_count: number;
  recently_searched_keywords: string[];
}

export interface ThreadsOAuthClient extends Entity {
  client_id: string;
  client_secret: string;
  name: string;
  redirect_uris: string[];
}

export interface ThreadsPollAttachment {
  options: Array<{ text: string; votes?: number }>;
  end_timestamp?: string;
}

export interface ThreadsTextEntity {
  entity_type: string;
  start: number;
  end: number;
}

export interface ThreadsTextAttachment {
  text: string;
  title?: string;
  url?: string;
}

export interface ThreadsMedia extends Entity {
  media_id: string;
  owner_threads_id: string;
  username: string;
  media_product_type: "THREADS";
  media_type: ThreadsPublishedMediaType;
  text: string | null;
  media_url: string | null;
  thumbnail_url: string | null;
  permalink: string;
  shortcode: string;
  child_media_ids: string[];
  is_quote_post: boolean;
  quoted_post_id: string | null;
  reposted_post_id: string | null;
  alt_text: string | null;
  link_attachment_url: string | null;
  gif_url: string | null;
  poll_attachment: ThreadsPollAttachment | null;
  topic_tag: string | null;
  is_spoiler_media: boolean;
  text_entities: ThreadsTextEntity[] | null;
  text_attachment: ThreadsTextAttachment | null;
  location_id: string | null;
  timestamp: string;
  root_post_id: string | null;
  replied_to_id: string | null;
  is_reply: boolean;
  hide_status: ThreadsHideStatus;
  reply_audience: ThreadsReplyControl;
  reply_approval_status: ThreadsReplyApprovalStatus | null;
  enable_reply_approvals: boolean;
  is_ghost_post: boolean;
  ghost_post_status: "ACTIVE" | "ARCHIVED" | null;
  ghost_post_expiration_timestamp: string | null;
  is_made_with_ai: boolean;
  allowlisted_country_codes: string[] | null;
  views: number;
  likes: number;
  reposts: number;
  quotes: number;
  shares: number;
  clicks: number;
  deleted: boolean;
}

export interface ThreadsContainer extends Entity {
  container_id: string;
  owner_threads_id: string;
  media_type: ThreadsMediaType;
  status_override: ThreadsContainerStatus | null;
  error_message: string | null;
  creation_params: Record<string, unknown>;
  child_container_ids: string[];
  published_media_id: string | null;
  created_ms: number;
  expires_ms: number;
}

export interface ThreadsLocation extends Entity {
  location_id: string;
  name: string;
  address: string | null;
  city: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  postal_code: string | null;
}

export interface ThreadsTokenRecord {
  user_threads_id: string;
  client_id: string;
  scopes: string[];
  expires_at: number;
  issued_at: number;
  long_lived: boolean;
  type: "user" | "app";
}

export interface ThreadsPendingCode {
  user_threads_id: string;
  client_id: string;
  redirect_uri: string;
  scopes: string[];
  created_at: number;
}

export interface ThreadsSeedUser {
  id?: string;
  username: string;
  name?: string;
  biography?: string;
  profile_picture_url?: string;
  is_verified?: boolean;
  is_private?: boolean;
  followers_count?: number;
  recently_searched_keywords?: string[];
}

export interface ThreadsSeedPost {
  id?: string;
  username?: string;
  media_type?: ThreadsPublishedMediaType;
  text?: string;
  media_url?: string;
  thumbnail_url?: string;
  timestamp?: string;
  shortcode?: string;
  topic_tag?: string;
  link_attachment_url?: string;
  gif_url?: string;
  alt_text?: string;
  children?: string[];
  quoted_post_id?: string;
  reposted_post_id?: string;
  replied_to_id?: string;
  root_post_id?: string;
  reply_audience?: ThreadsReplyControl;
  hide_status?: ThreadsHideStatus;
  reply_approval_status?: ThreadsReplyApprovalStatus;
  is_ghost_post?: boolean;
  views?: number;
  likes?: number;
  reposts?: number;
  quotes?: number;
  shares?: number;
  clicks?: number;
}

export interface ThreadsSeedLocation {
  id?: string;
  name: string;
  address?: string;
  city?: string;
  country?: string;
  latitude?: number;
  longitude?: number;
  postal_code?: string;
}

export interface ThreadsSeedConfig {
  port?: number;
  strict_scopes?: boolean;
  publish_processing_ms?: number;
  users?: ThreadsSeedUser[];
  oauth_clients?: Array<{
    client_id: string;
    client_secret: string;
    name?: string;
    redirect_uris: string[];
  }>;
  posts?: ThreadsSeedPost[];
  locations?: ThreadsSeedLocation[];
  webhooks?: Array<{
    url: string;
    events?: string[];
    secret?: string;
    active?: boolean;
  }>;
}
