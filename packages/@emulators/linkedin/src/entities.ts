import type { Entity } from "@emulators/core";

export interface LinkedInUser extends Entity {
  person_id: string;
  vanity_name: string;
  first_name: string;
  last_name: string;
  name: string;
  headline: string;
  email: string;
  email_verified: boolean;
  picture: string | null;
  locale: string;
}

export interface LinkedInOrganization extends Entity {
  organization_id: string;
  vanity_name: string;
  localized_name: string;
  localized_description: string;
  localized_website: string | null;
  logo_url: string | null;
  follower_count: number;
  primary_organization_type: string;
}

export interface LinkedInOrganizationAcl extends Entity {
  person_id: string;
  organization_id: string;
  role: string;
  state: string;
}

export interface LinkedInOAuthClient extends Entity {
  client_id: string;
  client_secret: string | null;
  name: string;
  redirect_uris: string[];
}

export interface LinkedInAccessToken extends Entity {
  token: string;
  refresh_token: string | null;
  person_id: string;
  client_id: string;
  scopes: string[];
  expires_at: number;
  refresh_expires_at: number | null;
  revoked: boolean;
}

export type LinkedInMediaKind = "image" | "video" | "document" | "asset";

export interface LinkedInMedia extends Entity {
  media_id: string;
  urn: string;
  kind: LinkedInMediaKind;
  owner: string;
  status: "WAITING_UPLOAD" | "PROCESSING" | "AVAILABLE" | "PROCESSING_FAILED" | "ALLOWED";
  upload_token: string;
  upload_expires_at: number;
  file_size_bytes: number | null;
  data: string;
  parts: Record<string, string>;
  finalized: boolean;
  mime_type: string;
  alt_text: string | null;
  recipes: string[];
  media_library_metadata: Record<string, unknown> | null;
}

export interface LinkedInPost extends Entity {
  post_id: string;
  urn: string;
  author: string;
  commentary: string;
  visibility: string;
  distribution: Record<string, unknown>;
  content: Record<string, unknown> | null;
  lifecycle_state: string;
  is_reshare_disabled_by_author: boolean;
  reshare_context: Record<string, unknown> | null;
  ad_context: Record<string, unknown> | null;
  container: string | null;
  published_at: number;
  last_modified_at_ms: number;
  lifecycle_state_info: Record<string, unknown>;
  legacy_ugc: Record<string, unknown> | null;
  legacy_share: Record<string, unknown> | null;
  comments_state: "OPEN" | "CLOSED" | "PROCESSING" | "DELETED";
}

export interface LinkedInComment extends Entity {
  comment_id: string;
  comment_urn: string;
  actor: string;
  agent: string | null;
  object_urn: string;
  parent_comment: string | null;
  root_urn: string;
  text: string;
  attributes: unknown[];
  content: unknown[];
  created_time: number;
  last_modified_time: number;
  deleted: boolean;
}

export interface LinkedInReaction extends Entity {
  actor: string;
  root: string;
  reaction_type: string;
  created_time: number;
  last_modified_time: number;
}
