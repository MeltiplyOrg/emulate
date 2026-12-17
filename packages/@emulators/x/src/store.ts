import { Store, type Collection } from "@emulators/core";
import type {
  XAccessToken,
  XArticle,
  XDmConversation,
  XDmEvent,
  XList,
  XMedia,
  XOAuth1Credential,
  XOAuthClient,
  XPost,
  XRelationship,
  XUser,
} from "./entities.js";

export interface XStore {
  users: Collection<XUser>;
  oauthClients: Collection<XOAuthClient>;
  oauth1Credentials: Collection<XOAuth1Credential>;
  accessTokens: Collection<XAccessToken>;
  media: Collection<XMedia>;
  posts: Collection<XPost>;
  lists: Collection<XList>;
  dmConversations: Collection<XDmConversation>;
  dmEvents: Collection<XDmEvent>;
  articles: Collection<XArticle>;
  relationships: Collection<XRelationship>;
}

export function getXStore(store: Store): XStore {
  return {
    users: store.collection<XUser>("x.users", ["x_id", "username"]),
    oauthClients: store.collection<XOAuthClient>("x.oauth_clients", ["client_id"]),
    oauth1Credentials: store.collection<XOAuth1Credential>("x.oauth1_credentials", ["access_token", "user_id"]),
    accessTokens: store.collection<XAccessToken>("x.access_tokens", ["token", "refresh_token", "user_id"]),
    media: store.collection<XMedia>("x.media", ["media_id", "media_key", "user_id"]),
    posts: store.collection<XPost>("x.posts", ["x_id", "author_id", "conversation_id"]),
    lists: store.collection<XList>("x.lists", ["x_id", "owner_id"]),
    dmConversations: store.collection<XDmConversation>("x.dm_conversations", ["dm_conversation_id"]),
    dmEvents: store.collection<XDmEvent>("x.dm_events", ["dm_event_id", "dm_conversation_id", "sender_id"]),
    articles: store.collection<XArticle>("x.articles", ["article_id", "author_id"]),
    relationships: store.collection<XRelationship>("x.relationships", ["kind", "user_id", "target_id"]),
  };
}
