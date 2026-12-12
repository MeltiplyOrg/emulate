import type { Entity } from "@emulators/core";

export interface TikTokUser extends Entity {
  open_id: string;
  union_id: string;
  username: string;
  display_name: string;
  avatar_url: string;
  avatar_large_url: string | null;
  bio_description: string | null;
  profile_deep_link: string;
  is_verified: boolean;
  follower_count: number;
  following_count: number;
  likes_count: number;
  video_count: number;
}

export interface TikTokVideo extends Entity {
  video_id: string;
  user_open_id: string;
  username: string;
  create_time: number;
  cover_image_url: string;
  share_url: string;
  video_description: string;
  duration: number;
  height: number;
  width: number;
  title: string;
  embed_html: string;
  embed_link: string;
  like_count: number;
  comment_count: number;
  share_count: number;
  view_count: number;
  is_aigc: boolean;
  privacy_level: string;
  media_type: "VIDEO" | "PHOTO";
  source_url: string | null;
  deleted: boolean;
}

export interface TikTokComment extends Entity {
  comment_id: string;
  video_id: string;
  user_open_id: string;
  username: string;
  text: string;
  like_count: number;
  reply_count: number;
  parent_comment_id: string | null;
  create_time: number;
  deleted: boolean;
}

export interface TikTokOAuthClient extends Entity {
  client_key: string;
  client_secret: string;
  name: string;
  redirect_uris: string[];
  unaudited: boolean;
}

export interface TikTokPublish extends Entity {
  publish_id: string;
  user_open_id: string;
  client_key: string;
  media_type: "VIDEO" | "PHOTO";
  post_info: Record<string, unknown>;
  source_info: Record<string, unknown>;
  inbox: boolean;
  status: "PROCESSING_UPLOAD" | "PROCESSING_DOWNLOAD" | "SEND_TO_USER_INBOX" | "PUBLISH_COMPLETE" | "FAILED";
  fail_reason: string | null;
  publicaly_available_post_id: string | null;
  uploaded_bytes: number;
  downloaded_bytes: number;
  video_size: number;
  chunk_size: number;
  total_chunk_count: number;
  upload_path: string | null;
  upload_token: string | null;
  upload_expires_at: number | null;
  video_id: string | null;
  created_unix: number;
}

export interface TikTokTokenRecord {
  type: "user" | "client";
  open_id?: string;
  client_key: string;
  scopes: string[];
  issued_at: number;
  expires_at: number;
  refresh_token?: string;
  refresh_expires_at?: number;
  revoked?: boolean;
}

export interface TikTokPendingCode {
  open_id: string;
  client_key: string;
  redirect_uri: string;
  scopes: string[];
  created_at: number;
  code_challenge?: string;
  code_challenge_method?: string;
}

export interface TikTokSeedUser {
  open_id?: string;
  union_id?: string;
  username: string;
  display_name?: string;
  avatar_url?: string;
  avatar_large_url?: string;
  bio_description?: string;
  profile_deep_link?: string;
  is_verified?: boolean;
  follower_count?: number;
  following_count?: number;
  likes_count?: number;
  video_count?: number;
}

export interface TikTokSeedVideo {
  id?: string;
  username: string;
  create_time?: number;
  cover_image_url?: string;
  share_url?: string;
  video_description?: string;
  duration?: number;
  height?: number;
  width?: number;
  title?: string;
  like_count?: number;
  comment_count?: number;
  share_count?: number;
  view_count?: number;
  is_aigc?: boolean;
  privacy_level?: string;
  media_type?: "VIDEO" | "PHOTO";
  source_url?: string;
}

export interface TikTokSeedComment {
  id?: string;
  video_id: string;
  username: string;
  text: string;
  like_count?: number;
  parent_comment_id?: string;
  create_time?: number;
}

export interface TikTokSeedConfig {
  strict_scopes?: boolean;
  publish_processing_ms?: number;
  max_video_post_duration_sec?: number;
  oauth_clients?: Array<{
    client_key: string;
    client_secret: string;
    name?: string;
    redirect_uris: string[];
    unaudited?: boolean;
  }>;
  users?: TikTokSeedUser[];
  videos?: TikTokSeedVideo[];
  comments?: TikTokSeedComment[];
  webhooks?: Array<{
    url: string;
    events?: string[];
    secret?: string;
    active?: boolean;
  }>;
}
