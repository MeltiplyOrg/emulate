import type { Entity } from "@emulators/core";

export type FacebookActorType = "user" | "page";
export type FacebookObjectType = "user" | "page" | "post" | "photo" | "video" | "comment" | "album";
export type FacebookPageTask =
  | "ADVERTISE"
  | "ANALYZE"
  | "CREATE_CONTENT"
  | "MANAGE"
  | "MANAGE_LEADS"
  | "MESSAGING"
  | "MODERATE"
  | "VIEW_MONETIZATION_INSIGHTS";

export interface FacebookUser extends Entity {
  facebook_id: string;
  first_name: string;
  last_name: string;
  middle_name: string | null;
  name: string;
  name_format: string;
  short_name: string;
  email: string | null;
  locale: string | null;
  timezone: number | null;
  gender: string | null;
  link: string;
  picture_url: string;
  verified: boolean;
}

export interface FacebookPageRole {
  user_facebook_id: string;
  tasks: FacebookPageTask[];
}

export interface FacebookInstagramBusinessAccount {
  instagram_id: string;
  username: string;
  name: string;
  profile_picture_url: string | null;
}

export interface FacebookInstagramMediaContainer extends Entity {
  container_id: string;
  ig_user_id: string;
  page_id: string;
  media_type: "IMAGE" | "VIDEO" | "CAROUSEL" | "REELS" | "STORIES";
  media_url: string | null;
  caption: string | null;
  children: string[];
  status: "EXPIRED" | "ERROR" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED";
  created_time: string;
}

export interface FacebookInstagramMedia extends Entity {
  media_id: string;
  ig_user_id: string;
  page_id: string;
  caption: string | null;
  media_type: "IMAGE" | "VIDEO" | "CAROUSEL" | "REELS" | "STORIES";
  media_url: string | null;
  children: string[];
  permalink: string;
  timestamp: string;
  like_count: number;
  comments_count: number;
}

export interface FacebookPage extends Entity {
  page_id: string;
  name: string;
  username: string | null;
  category: string;
  category_list: Array<{ id: string; name: string }>;
  about: string | null;
  bio: string | null;
  website: string | null;
  emails: string[];
  phone: string | null;
  location: Record<string, unknown> | null;
  parking: Record<string, unknown> | null;
  hours: Record<string, unknown> | null;
  link: string;
  picture_url: string;
  fan_count: number;
  followers_count: number;
  is_published: boolean;
  verification_status: string | null;
  instagram_business_account: FacebookInstagramBusinessAccount | null;
  settings: Record<string, boolean>;
  roles: FacebookPageRole[];
}

export interface FacebookPost extends Entity {
  post_id: string;
  owner_type: FacebookActorType;
  owner_id: string;
  author_type: FacebookActorType;
  author_id: string;
  author_name: string;
  message: string | null;
  story: string | null;
  link: string | null;
  created_time: string;
  updated_time: string;
  permalink_url: string;
  privacy: { value: string; description: string };
  is_published: boolean;
  scheduled_publish_time: number | null;
  targeting: unknown;
  feed_targeting: unknown;
  shares_count: number;
  full_picture: string | null;
  object_id: string | null;
  object_type: "photo" | "video" | null;
  status_type: string;
  application: { id: string; name: string } | null;
  created_by_client_id: string | null;
  is_hidden: boolean;
  parent_id: string | null;
  tagged_page_ids: string[];
  backdated_time: string | null;
  impressions: number;
  clicks: number;
  reactions_total: number;
  attached_media_ids: string[];
  child_attachments: unknown[];
  deleted: boolean;
}

export interface FacebookPhoto extends Entity {
  photo_id: string;
  owner_type: FacebookActorType;
  owner_id: string;
  author_type: FacebookActorType;
  author_id: string;
  author_name: string;
  post_id: string | null;
  album_id: string | null;
  name: string | null;
  alt_text: string | null;
  alt_text_custom: string | null;
  images: Array<{ height: number; source: string; width: number }>;
  link: string;
  width: number;
  height: number;
  created_time: string;
  updated_time: string;
  deleted: boolean;
}

export interface FacebookVideo extends Entity {
  video_id: string;
  owner_type: FacebookActorType;
  owner_id: string;
  author_type: FacebookActorType;
  author_id: string;
  author_name: string;
  post_id: string | null;
  name: string | null;
  description: string | null;
  source: string;
  picture: string | null;
  embed_html: string;
  length: number | null;
  video_kind: "video" | "reel" | "story" | "live";
  status: {
    video_status: string;
    uploading_phase: { status: string };
    processing_phase: { status: string };
    publishing_phase: { status: string };
  };
  live_status: string | null;
  secure_stream_url: string | null;
  view_count: number;
  share_count: number;
  created_time: string;
  updated_time: string;
  deleted: boolean;
}

export interface FacebookStory extends Entity {
  story_id: string;
  page_id: string;
  media_id: string;
  media_type: "photo" | "video";
  post_id: string;
  status: "PUBLISHED" | "ARCHIVED" | "EXPIRED";
  url: string;
  created_time: string;
}

export interface FacebookAbTest extends Entity {
  ab_test_id: string;
  page_id: string;
  name: string;
  description: string | null;
  control_video_id: string;
  experiment_video_ids: string[];
  optimization_goal: string | null;
  duration: number | null;
  publish_status: "CREATED" | "IN_PROGRESS" | "COMPLETED";
  scheduled_experiment_timestamp: number | null;
  created_time: string;
  updated_time: string;
}

export interface FacebookAlbum extends Entity {
  album_id: string;
  owner_type: FacebookActorType;
  owner_id: string;
  name: string;
  description: string | null;
  count: number;
  cover_photo: string | null;
  link: string;
  location: string | null;
  privacy: string;
  type: "app" | "cover" | "profile" | "mobile" | "wall" | "normal" | "album";
  created_time: string;
  updated_time: string;
}

export interface FacebookComment extends Entity {
  comment_id: string;
  object_type: "post" | "photo" | "video" | "comment" | "album";
  object_id: string;
  parent_comment_id: string | null;
  author_type: FacebookActorType;
  author_id: string;
  author_name: string;
  message: string;
  created_time: string;
  updated_time: string;
  can_comment: boolean;
  can_reply_privately: boolean;
  comment_count: number;
  like_count: number;
  is_hidden: boolean;
  is_private: boolean;
  user_likes: boolean;
  attachment_url: string | null;
  deleted: boolean;
}

export interface FacebookLike extends Entity {
  object_type: "post" | "photo" | "video" | "comment" | "album";
  object_id: string;
  actor_type: FacebookActorType;
  actor_id: string;
  actor_name: string;
  reaction_type: "LIKE";
  created_time: string;
}

export interface FacebookReview extends Entity {
  page_id: string;
  reviewer_user_id: string;
  reviewer_name: string;
  recommendation_type: "positive" | "negative";
  review_text: string;
  created_time: string;
}

export interface FacebookOAuthClient extends Entity {
  client_id: string;
  client_secret: string;
  name: string;
  redirect_uris: string[];
  category: string;
  link: string;
}

export interface FacebookPageSubscription extends Entity {
  page_id: string;
  client_id: string;
  subscribed_fields: string[];
  active: boolean;
}

export interface FacebookTokenRecord {
  type: "user" | "page" | "app";
  client_id: string;
  scopes: string[];
  user_facebook_id?: string;
  page_id?: string;
  expires_at: number;
  issued_at: number;
  long_lived: boolean;
  machine_id?: string;
}

export interface FacebookPendingCode {
  user_facebook_id: string;
  client_id: string;
  redirect_uri: string;
  scopes: string[];
  created_at: number;
  long_lived: boolean;
  machine_id?: string;
}

export interface FacebookSeedUser {
  id?: string;
  key?: string;
  first_name?: string;
  last_name?: string;
  middle_name?: string;
  name?: string;
  email?: string;
  locale?: string;
  timezone?: number;
  gender?: string;
  picture_url?: string;
  verified?: boolean;
}

export interface FacebookSeedPage {
  id?: string;
  name: string;
  username?: string;
  category?: string;
  category_list?: Array<{ id: string; name: string }>;
  about?: string;
  bio?: string;
  website?: string;
  emails?: string[];
  phone?: string;
  location?: Record<string, unknown>;
  parking?: Record<string, unknown>;
  hours?: Record<string, unknown>;
  picture_url?: string;
  fan_count?: number;
  followers_count?: number;
  is_published?: boolean;
  verification_status?: string;
  instagram_business_account?: FacebookInstagramBusinessAccount;
  settings?: Record<string, boolean>;
  roles?: Array<{ username?: string; user_id?: string; tasks: FacebookPageTask[] }>;
}

export interface FacebookSeedPost {
  id?: string;
  page?: string;
  username?: string;
  author_page?: string;
  author_username?: string;
  message?: string;
  story?: string;
  link?: string;
  created_time?: string;
  is_published?: boolean;
  scheduled_publish_time?: number;
  privacy?: { value: string; description?: string };
  shares_count?: number;
  full_picture?: string;
  status_type?: string;
  is_hidden?: boolean;
  impressions?: number;
  clicks?: number;
  reactions_total?: number;
}

export interface FacebookSeedPhoto {
  id?: string;
  page?: string;
  username?: string;
  post_id?: string;
  album_id?: string;
  name?: string;
  source?: string;
  width?: number;
  height?: number;
  created_time?: string;
  alt_text?: string;
}

export interface FacebookSeedVideo {
  id?: string;
  page?: string;
  username?: string;
  post_id?: string;
  name?: string;
  description?: string;
  source?: string;
  picture?: string;
  length?: number;
  video_kind?: FacebookVideo["video_kind"];
  view_count?: number;
  share_count?: number;
  created_time?: string;
}

export interface FacebookSeedAlbum {
  id?: string;
  page?: string;
  username?: string;
  name: string;
  description?: string;
  cover_photo?: string;
  location?: string;
  privacy?: string;
  type?: FacebookAlbum["type"];
  created_time?: string;
}

export interface FacebookSeedComment {
  id?: string;
  object_id: string;
  parent_id?: string;
  page?: string;
  username?: string;
  message: string;
  created_time?: string;
  is_hidden?: boolean;
  like_count?: number;
}

export interface FacebookSeedReview {
  page?: string;
  username?: string;
  recommendation_type: "positive" | "negative";
  review_text: string;
  created_time?: string;
}

export interface FacebookSeedConfig {
  port?: number;
  strict_scopes?: boolean;
  users?: FacebookSeedUser[];
  pages?: FacebookSeedPage[];
  posts?: FacebookSeedPost[];
  photos?: FacebookSeedPhoto[];
  videos?: FacebookSeedVideo[];
  albums?: FacebookSeedAlbum[];
  comments?: FacebookSeedComment[];
  reviews?: FacebookSeedReview[];
  oauth_clients?: Array<{
    client_id: string;
    client_secret: string;
    name?: string;
    category?: string;
    link?: string;
    redirect_uris: string[];
  }>;
  webhooks?: Array<{
    url: string;
    events?: string[];
    secret?: string;
    active?: boolean;
  }>;
}
