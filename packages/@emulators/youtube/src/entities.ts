import type { Entity } from "@emulators/core";

export interface YouTubeUser extends Entity {
  subject: string;
  email: string;
  name: string;
  channel_id: string;
}

export interface YouTubeChannel extends Entity {
  channel_id: string;
  owner_subject: string;
  title: string;
  description: string;
  custom_url: string;
  handle: string;
  country: string;
  published_at: string;
  uploads_playlist_id: string;
  likes_playlist_id: string;
  view_count: number;
  subscriber_count: number;
  hidden_subscriber_count: boolean;
  video_count: number;
  privacy_status: string;
  made_for_kids: boolean;
  thumbnail_url: string;
  banner_url: string | null;
}

export interface YouTubeVideo extends Entity {
  video_id: string;
  channel_id: string;
  title: string;
  description: string;
  published_at: string;
  tags: string[];
  category_id: string;
  default_language: string | null;
  duration: string;
  dimension: string;
  definition: string;
  caption: boolean;
  licensed_content: boolean;
  projection: string;
  upload_status: string;
  privacy_status: string;
  license: string;
  embeddable: boolean;
  public_stats_viewable: boolean;
  made_for_kids: boolean;
  contains_synthetic_media: boolean | null;
  has_paid_product_placement: boolean | null;
  view_count: number;
  like_count: number;
  comment_count: number;
  share_count: number;
  thumbnail_default: string;
  thumbnail_medium: string;
  thumbnail_high: string;
  source_url: string | null;
  deleted: boolean;
}

export type YouTubeLiveBroadcastLifecycle =
  | "complete"
  | "created"
  | "live"
  | "liveStarting"
  | "ready"
  | "revoked"
  | "testStarting"
  | "testing";

export interface YouTubeLiveBroadcast extends Entity {
  broadcast_id: string;
  channel_id: string;
  title: string;
  description: string;
  category_id: string;
  published_at: string;
  scheduled_start_time: string | null;
  scheduled_end_time: string | null;
  actual_start_time: string | null;
  actual_end_time: string | null;
  is_default_broadcast: boolean;
  live_chat_id: string | null;
  life_cycle_status: YouTubeLiveBroadcastLifecycle;
  privacy_status: string;
  self_declared_made_for_kids: boolean;
  embeddable: boolean;
  public_stats_viewable: boolean;
  bound_stream_id: string | null;
  enable_auto_start: boolean;
  enable_auto_stop: boolean;
  enable_closed_captions: boolean;
  enable_dvr: boolean;
  enable_embed: boolean;
  record_from_start: boolean;
  monitor_stream_enabled: boolean;
  concurrent_viewers: number;
  deleted: boolean;
}

export interface YouTubeLiveStream extends Entity {
  stream_id: string;
  channel_id: string;
  title: string;
  description: string;
  published_at: string;
  is_default_stream: boolean;
  ingestion_type: string;
  resolution: string;
  frame_rate: string;
  stream_name: string;
  stream_status: string;
  is_reusable: boolean;
  deleted: boolean;
}

export interface YouTubePlaylist extends Entity {
  playlist_id: string;
  channel_id: string;
  title: string;
  description: string;
  published_at: string;
  privacy_status: string;
  item_count: number;
  thumbnail_url: string;
  deleted: boolean;
}

export interface YouTubePlaylistItem extends Entity {
  playlist_item_id: string;
  playlist_id: string;
  video_id: string;
  channel_id: string;
  position: number;
  published_at: string;
  deleted: boolean;
}

export interface YouTubeComment extends Entity {
  comment_id: string;
  video_id: string;
  channel_id: string;
  author_channel_id: string;
  author_name: string;
  text: string;
  parent_id: string | null;
  like_count: number;
  moderation_status: string;
  published_at: string;
  updated_at_google: string;
  deleted: boolean;
}

export interface YouTubeSubscription extends Entity {
  subscription_id: string;
  subscriber_channel_id: string;
  channel_id: string;
  title: string;
  description: string;
  published_at: string;
  deleted: boolean;
}

export interface YouTubeCaption extends Entity {
  caption_id: string;
  video_id: string;
  channel_id: string;
  language: string;
  name: string;
  track_kind: string;
  status: string;
  is_auto_synced: boolean;
  is_cc: boolean;
  is_draft: boolean;
  is_easy_reader: boolean;
  audio_track_type: string;
  last_updated: string;
  content: string;
  deleted: boolean;
}

export interface YouTubeActivity extends Entity {
  activity_id: string;
  channel_id: string;
  type: string;
  video_id: string | null;
  playlist_id: string | null;
  published_at: string;
}

export interface YouTubeChannelSection extends Entity {
  section_id: string;
  channel_id: string;
  type: string;
  style: string | null;
  title: string | null;
  position: number;
  playlists: string[];
  channels: string[];
  deleted: boolean;
}

export interface YouTubeOAuthClient extends Entity {
  client_id: string;
  client_secret: string;
  name: string;
  redirect_uris: string[];
}

export interface YouTubeApiKey extends Entity {
  key: string;
  name: string;
  active: boolean;
}

export interface YouTubeUploadSession extends Entity {
  session_id: string;
  channel_id: string;
  metadata: Record<string, unknown>;
  parts: string[];
  upload_bytes: number;
  video_id: string | null;
  expires_at: number;
  completed: boolean;
}

export interface YouTubeTokenRecord {
  subject: string;
  channel_id: string;
  client_id: string;
  scopes: string[];
  issued_at: number;
  expires_at: number;
  refresh_token?: string;
  revoked?: boolean;
}

export interface YouTubePendingCode {
  subject: string;
  channel_id: string;
  client_id: string;
  redirect_uri: string;
  scopes: string[];
  created_at: number;
  code_challenge?: string;
  code_challenge_method?: string;
  access_type?: string;
  nonce?: string;
}

export interface YouTubeSeedConfig {
  strict_scopes?: boolean;
  oauth_clients?: Array<{
    client_id: string;
    client_secret: string;
    name?: string;
    redirect_uris: string[];
  }>;
  api_keys?: Array<{ key: string; name?: string; active?: boolean }>;
  users?: Array<{
    subject?: string;
    email: string;
    name?: string;
    channel_id?: string;
  }>;
  channels?: Array<{
    id?: string;
    owner?: string;
    title: string;
    description?: string;
    custom_url?: string;
    handle?: string;
    country?: string;
    subscriber_count?: number;
    view_count?: number;
    thumbnail_url?: string;
    banner_url?: string;
  }>;
  videos?: Array<{
    id?: string;
    channel: string;
    title: string;
    description?: string;
    tags?: string[];
    category_id?: string;
    published_at?: string;
    privacy_status?: string;
    view_count?: number;
    like_count?: number;
    comment_count?: number;
    share_count?: number;
  }>;
  playlists?: Array<{
    id?: string;
    channel: string;
    title: string;
    description?: string;
    privacy_status?: string;
  }>;
  playlist_items?: Array<{
    id?: string;
    playlist: string;
    video: string;
    position?: number;
  }>;
  comments?: Array<{
    id?: string;
    video: string;
    author?: string;
    text: string;
    parent_id?: string;
    published_at?: string;
  }>;
  subscriptions?: Array<{
    id?: string;
    subscriber: string;
    channel: string;
  }>;
  captions?: Array<{
    id?: string;
    video: string;
    language: string;
    name?: string;
    content?: string;
  }>;
  channel_sections?: Array<{
    id?: string;
    channel: string;
    type: string;
    title?: string;
    position?: number;
    playlists?: string[];
    channels?: string[];
  }>;
  webhooks?: Array<{ url: string; events?: string[]; secret?: string; active?: boolean }>;
}
