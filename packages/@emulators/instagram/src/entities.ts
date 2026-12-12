import type { Entity } from "@emulators/core";

export type InstagramMediaType = "IMAGE" | "VIDEO" | "CAROUSEL" | "REELS" | "STORIES";
export type InstagramPublishedMediaType = "IMAGE" | "VIDEO" | "CAROUSEL_ALBUM";
export type InstagramMediaProductType = "FEED" | "STORY" | "REELS";
export type InstagramContainerStatus = "EXPIRED" | "ERROR" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED";

export interface InstagramUser extends Entity {
  instagram_id: string;
  app_scoped_id: string;
  username: string;
  name: string;
  biography: string | null;
  website: string | null;
  profile_picture_url: string | null;
  followers_count: number;
  follows_count: number;
  media_count: number;
  account_type: "BUSINESS" | "CREATOR";
  has_profile_pic: boolean;
  is_published: boolean;
  is_private: boolean;
  legacy_instagram_user_id: string;
}

export interface InstagramOAuthClient extends Entity {
  client_id: string;
  client_secret: string;
  name: string;
  redirect_uris: string[];
}

export interface InstagramMedia extends Entity {
  media_id: string;
  owner_instagram_id: string;
  username: string;
  caption: string | null;
  comments_count: number;
  like_count: number;
  media_type: InstagramPublishedMediaType;
  media_product_type: InstagramMediaProductType;
  media_url: string | null;
  permalink: string;
  shortcode: string;
  thumbnail_url: string | null;
  timestamp: string;
  is_comment_enabled: boolean;
  is_shared_to_feed: boolean;
  alt_text: string | null;
  child_media_ids: string[];
  is_carousel_item: boolean;
  legacy_instagram_media_id: string;
  location_id: string | null;
  tagged_usernames: string[];
  mentioned_usernames: string[];
  collaborator_usernames: string[];
  user_tags: unknown;
  product_tags: unknown;
  trial_params: unknown;
  audio_name: string | null;
  is_ai_generated: boolean;
  copyright_check_status: {
    matches_found: boolean;
    status: "completed" | "error" | "in_progress" | "not_started";
  } | null;
  media_url_omitted: boolean;
  boost_eligible: boolean;
  views: number;
  reach: number;
  impressions: number;
  plays: number;
  shares: number;
  saves: number;
  total_interactions: number;
  api_published: boolean;
  deleted: boolean;
}

export interface InstagramContainer extends Entity {
  container_id: string;
  owner_instagram_id: string;
  media_type: InstagramMediaType;
  media_product_type: InstagramMediaProductType;
  status_override: InstagramContainerStatus | null;
  error_message: string | null;
  creation_params: Record<string, unknown>;
  child_container_ids: string[];
  published_media_id: string | null;
  created_ms: number;
  expires_ms: number;
  upload_type: "hosted" | "resumable";
  upload_uri: string | null;
  uploaded_bytes: number;
  file_size: number | null;
  upload_complete: boolean;
}

export interface InstagramComment extends Entity {
  comment_id: string;
  media_id: string;
  parent_comment_id: string | null;
  author_instagram_id: string | null;
  username: string;
  text: string;
  timestamp: string;
  hidden: boolean;
  like_count: number;
  legacy_instagram_comment_id: string;
}

export interface InstagramHashtag extends Entity {
  hashtag_id: string;
  name: string;
}

export interface InstagramTokenRecord {
  user_instagram_id: string;
  client_id: string;
  scopes: string[];
  expires_at: number;
  issued_at: number;
  long_lived: boolean;
  type: "user" | "app";
}

export interface InstagramPendingCode {
  user_instagram_id: string;
  client_id: string;
  redirect_uri: string;
  scopes: string[];
  created_at: number;
}

export interface InstagramSeedUser {
  id?: string;
  app_scoped_id?: string;
  username: string;
  name?: string;
  biography?: string;
  website?: string;
  profile_picture_url?: string;
  followers_count?: number;
  follows_count?: number;
  media_count?: number;
  account_type?: "BUSINESS" | "CREATOR";
  has_profile_pic?: boolean;
  is_published?: boolean;
  is_private?: boolean;
  legacy_instagram_user_id?: string;
}

export interface InstagramSeedMedia {
  id?: string;
  username?: string;
  caption?: string;
  media_type?: InstagramPublishedMediaType;
  media_product_type?: InstagramMediaProductType;
  media_url?: string;
  thumbnail_url?: string;
  timestamp?: string;
  shortcode?: string;
  permalink?: string;
  like_count?: number;
  comments_count?: number;
  is_comment_enabled?: boolean;
  is_shared_to_feed?: boolean;
  alt_text?: string;
  children?: string[];
  is_carousel_item?: boolean;
  location_id?: string;
  tagged_usernames?: string[];
  mentioned_usernames?: string[];
  collaborator_usernames?: string[];
  audio_name?: string;
  media_url_omitted?: boolean;
  views?: number;
  reach?: number;
  impressions?: number;
  plays?: number;
  shares?: number;
  saves?: number;
  total_interactions?: number;
}

export interface InstagramSeedComment {
  id?: string;
  media_id?: string;
  media_shortcode?: string;
  parent_id?: string;
  username?: string;
  author_instagram_id?: string;
  text: string;
  timestamp?: string;
  hidden?: boolean;
  like_count?: number;
}

export interface InstagramSeedConfig {
  port?: number;
  strict_scopes?: boolean;
  publish_processing_ms?: number;
  users?: InstagramSeedUser[];
  oauth_clients?: Array<{
    client_id: string;
    client_secret: string;
    name?: string;
    redirect_uris: string[];
  }>;
  media?: InstagramSeedMedia[];
  comments?: InstagramSeedComment[];
  hashtags?: Array<{ id?: string; name: string }>;
  webhooks?: Array<{
    url: string;
    events?: string[];
    secret?: string;
    active?: boolean;
  }>;
}
