import { Store, type Collection } from "@emulators/core";
import type {
  LinkedInAccessToken,
  LinkedInComment,
  LinkedInMedia,
  LinkedInOAuthClient,
  LinkedInOrganization,
  LinkedInOrganizationAcl,
  LinkedInPost,
  LinkedInReaction,
  LinkedInUser,
} from "./entities.js";

export interface LinkedInStore {
  users: Collection<LinkedInUser>;
  organizations: Collection<LinkedInOrganization>;
  organizationAcls: Collection<LinkedInOrganizationAcl>;
  oauthClients: Collection<LinkedInOAuthClient>;
  accessTokens: Collection<LinkedInAccessToken>;
  media: Collection<LinkedInMedia>;
  posts: Collection<LinkedInPost>;
  comments: Collection<LinkedInComment>;
  reactions: Collection<LinkedInReaction>;
}

export function getLinkedInStore(store: Store): LinkedInStore {
  return {
    users: store.collection<LinkedInUser>("linkedin.users", ["person_id", "vanity_name", "email"]),
    organizations: store.collection<LinkedInOrganization>("linkedin.organizations", ["organization_id", "vanity_name"]),
    organizationAcls: store.collection<LinkedInOrganizationAcl>("linkedin.organization_acls", [
      "person_id",
      "organization_id",
      "role",
      "state",
    ]),
    oauthClients: store.collection<LinkedInOAuthClient>("linkedin.oauth_clients", ["client_id"]),
    accessTokens: store.collection<LinkedInAccessToken>("linkedin.access_tokens", [
      "token",
      "refresh_token",
      "person_id",
    ]),
    media: store.collection<LinkedInMedia>("linkedin.media", ["urn", "media_id", "owner"]),
    posts: store.collection<LinkedInPost>("linkedin.posts", ["urn", "post_id", "author"]),
    comments: store.collection<LinkedInComment>("linkedin.comments", [
      "comment_id",
      "comment_urn",
      "object_urn",
      "actor",
    ]),
    reactions: store.collection<LinkedInReaction>("linkedin.reactions", ["actor", "root"]),
  };
}
