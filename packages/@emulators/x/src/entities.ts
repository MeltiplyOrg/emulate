import type { Entity } from "@emulators/core";

export interface XUser extends Entity {
  x_id: string;
  username: string;
  name: string;
  description: string;
  location: string | null;
  url: string | null;
  profile_image_url: string | null;
  profile_banner_url: string | null;
  verified: boolean;
  verified_type: string;
  subscription_type: string;
  protected: boolean;
  followers_count: number;
  following_count: number;
  tweet_count: number;
  listed_count: number;
  like_count: number;
  pinned_post_id: string | null;
  most_recent_post_id: string | null;
}

export interface XOAuthClient extends Entity {
  client_id: string;
  client_secret: string | null;
  name: string;
  redirect_uris: string[];
  public_client: boolean;
}

export interface XOAuth1Credential extends Entity {
  consumer_key: string;
  consumer_secret: string;
  access_token: string;
  access_token_secret: string;
  user_id: string;
}

export interface XAccessToken extends Entity {
  token: string;
  refresh_token: string | null;
  user_id: string;
  client_id: string;
  scopes: string[];
  expires_at: number;
  revoked: boolean;
}

export interface XMedia extends Entity {
  media_id: string;
  media_key: string;
  user_id: string;
  type: "photo" | "video" | "animated_gif" | "subtitle" | "model";
  mime_type: string;
  media_category: string;
  data: string;
  size: number;
  total_bytes: number;
  uploaded_bytes: number;
  segment_indexes: number[];
  finalized: boolean;
  processing_state: "pending" | "in_progress" | "succeeded" | "failed" | null;
  processing_started_at: number | null;
  alt_text: string | null;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  expires_at: number;
  additional_owners: string[];
}

export interface XPost extends Entity {
  x_id: string;
  author_id: string;
  text: string;
  conversation_id: string;
  in_reply_to_user_id: string | null;
  referenced_posts: Array<{ type: "replied_to" | "quoted" | "retweeted"; id: string }>;
  media_keys: string[];
  poll: {
    id: string;
    options: Array<{ position: number; label: string; votes: number }>;
    duration_minutes: number;
    end_datetime: string;
    voting_status: string;
  } | null;
  community_id: string | null;
  reply_settings: string | null;
  possibly_sensitive: boolean;
  nullcast: boolean;
  hidden: boolean;
  deleted: boolean;
  source: string;
  lang: string;
  like_count: number;
  retweet_count: number;
  reply_count: number;
  quote_count: number;
  bookmark_count: number;
  impression_count: number;
  edit_history_post_ids: string[];
  note_text: string | null;
  article_id: string | null;
  draft: boolean;
}

export interface XList extends Entity {
  x_id: string;
  owner_id: string;
  name: string;
  description: string;
  private: boolean;
  member_ids: string[];
  follower_ids: string[];
  pinned_by: string[];
}

export interface XDmConversation extends Entity {
  dm_conversation_id: string;
  participant_ids: string[];
  name: string | null;
}

export interface XDmEvent extends Entity {
  dm_event_id: string;
  dm_conversation_id: string;
  sender_id: string;
  participant_ids: string[];
  text: string;
  event_type: string;
  media_ids: string[];
}

export interface XArticle extends Entity {
  article_id: string;
  author_id: string;
  title: string;
  text: string;
  cover_media_id: string | null;
  media_ids: string[];
  published_post_id: string | null;
  status: "draft" | "published";
}

export interface XRelationship extends Entity {
  kind: "like" | "retweet" | "bookmark" | "following" | "block" | "mute";
  user_id: string;
  target_id: string;
}
