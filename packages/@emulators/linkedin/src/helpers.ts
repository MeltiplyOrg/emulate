import { randomBytes } from "crypto";
import type { Context, Store, TokenMap } from "@emulators/core";
import { getLinkedInStore } from "./store.js";
import type { LinkedInComment, LinkedInPost, LinkedInReaction, LinkedInUser } from "./entities.js";

export function randomToken(prefix: string): string {
  return `${prefix}_${randomBytes(32).toString("base64url")}`;
}

export function nextLinkedInId(store: Store): string {
  const counter = (store.getData<number>("linkedin.id_counter") ?? 0) + 1;
  store.setData("linkedin.id_counter", counter);
  return `69${Date.now()}${String(counter % 10000).padStart(4, "0")}`;
}

export function mediaId(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = randomBytes(15);
  return `C${[...bytes].map((byte) => alphabet[byte % alphabet.length]).join("")}`;
}

export function personUrn(user: LinkedInUser): string {
  return `urn:li:person:${user.person_id}`;
}

export function organizationUrn(id: string): string {
  return `urn:li:organization:${id}`;
}

export function urnId(urn: string): string {
  const value = decodeURIComponent(urn);
  const simple = value.match(/^urn:li:[^:]+:([^(),]+)$/);
  if (simple) return simple[1];
  const composite = value.match(/,([^(),]+)\)$/);
  return composite?.[1] ?? value.split(":").pop() ?? value;
}

export function liError(c: Context, status: number, message: string, extra: Record<string, unknown> = {}): Response {
  return c.json({ message, status, ...extra }, status);
}

export function invalidRequest(c: Context, message: string, extra: Record<string, unknown> = {}): Response {
  return liError(c, 400, message, extra);
}

export function unauthorized(c: Context, message = "Unauthorized"): Response {
  return liError(c, 401, message);
}

export function forbidden(c: Context, message = "Accessing this resource is forbidden"): Response {
  return liError(c, 403, message);
}

export function notFound(c: Context, message = "Resource not found"): Response {
  return liError(c, 404, message);
}

export function unprocessable(c: Context, message: string, extra: Record<string, unknown> = {}): Response {
  return liError(c, 422, message, extra);
}

export interface LinkedInAuthContext {
  user: LinkedInUser;
  token: string;
  scopes: string[];
}

export function authenticateLinkedIn(c: Context, store: Store, _tokenMap?: TokenMap): LinkedInAuthContext | null {
  const header = c.req.header("Authorization") ?? "";
  if (!/^Bearer\s+/i.test(header)) return null;
  const token = header.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const ls = getLinkedInStore(store);
  const issued = ls.accessTokens.findOneBy("token", token);
  if (!issued || issued.revoked || issued.expires_at <= Date.now()) return null;
  const user = ls.users.findOneBy("person_id", issued.person_id);
  return user ? { user, token, scopes: issued.scopes } : null;
}

export function requireLinkedInAuth(c: Context, store: Store, tokenMap?: TokenMap): LinkedInAuthContext | Response {
  const auth = authenticateLinkedIn(c, store, tokenMap);
  return auth ?? unauthorized(c);
}

export function hasScope(auth: LinkedInAuthContext, ...accepted: string[]): boolean {
  return accepted.some((scope) => auth.scopes.includes(scope));
}

export function canUseAuthor(store: Store, auth: LinkedInAuthContext, author: string): boolean {
  const ls = getLinkedInStore(store);
  if (author === personUrn(auth.user)) return hasScope(auth, "w_member_social", "w_member_social_feed");
  const org = author.match(/^urn:li:organization:(.+)$/);
  if (!org) return false;
  if (!hasScope(auth, "w_organization_social", "w_organization_social_feed")) return false;
  return ls.organizationAcls
    .all()
    .some(
      (acl) =>
        acl.person_id === auth.user.person_id &&
        acl.organization_id === org[1] &&
        acl.state === "APPROVED" &&
        [
          "ADMINISTRATOR",
          "CONTENT_ADMINISTRATOR",
          "CONTENT_ADMIN",
          "DIRECT_SPONSORED_CONTENT_POSTER",
          "RECRUITING_POSTER",
        ].includes(acl.role),
    );
}

export function parseBoundedInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

export function parseRestliList(raw: string | undefined): string[] {
  if (!raw) return [];
  let value = raw.trim();
  const match = value.match(/^List\((.*)\)$/i);
  if (match) value = match[1];
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
}

export function normalizeUrnParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function postToApi(post: LinkedInPost): Record<string, unknown> {
  return {
    id: post.urn,
    author: post.author,
    commentary: post.commentary,
    visibility: post.visibility,
    distribution: post.distribution,
    ...(post.content ? { content: post.content } : {}),
    lifecycleState: post.lifecycle_state,
    lifecycleStateInfo: post.lifecycle_state_info,
    isReshareDisabledByAuthor: post.is_reshare_disabled_by_author,
    ...(post.reshare_context ? { reshareContext: post.reshare_context } : {}),
    ...(post.ad_context ? { adContext: post.ad_context } : {}),
    ...(post.container ? { container: post.container } : {}),
    createdAt: new Date(post.created_at).getTime(),
    publishedAt: post.published_at,
    lastModifiedAt: post.last_modified_at_ms,
  };
}

export function commentToApi(comment: LinkedInComment, reactions: LinkedInReaction[] = []): Record<string, unknown> {
  const likes = reactions.filter((reaction) => reaction.root === comment.comment_urn);
  return {
    actor: comment.actor,
    ...(comment.agent ? { agent: comment.agent } : {}),
    commentUrn: comment.comment_urn,
    created: { actor: comment.actor, time: comment.created_time },
    id: comment.comment_id,
    lastModified: { actor: comment.actor, time: comment.last_modified_time },
    likesSummary: {
      aggregatedTotalLikes: likes.length,
      selectedLikes: likes.map((reaction) => reactionUrn(reaction)),
      likedByCurrentUser: false,
      totalLikes: likes.length,
    },
    ...(comment.parent_comment ? { parentComment: comment.parent_comment } : {}),
    message: { attributes: comment.attributes, text: comment.text },
    ...(comment.content.length > 0 ? { content: comment.content } : {}),
    object: comment.object_urn,
  };
}

export function reactionUrn(reaction: LinkedInReaction): string {
  return `urn:li:reaction:(${reaction.actor},${reaction.root})`;
}

export function reactionToApi(reaction: LinkedInReaction): Record<string, unknown> {
  return {
    id: reactionUrn(reaction),
    reactionType: reaction.reaction_type,
    created: { actor: reaction.actor, time: reaction.created_time },
    root: reaction.root,
    lastModified: { actor: reaction.actor, time: reaction.last_modified_time },
  };
}

export function findPostByUrn(store: Store, urn: string): LinkedInPost | undefined {
  const normalized = normalizeUrnParam(urn);
  const ls = getLinkedInStore(store);
  return ls.posts.findOneBy("urn", normalized) ?? ls.posts.findOneBy("post_id", urnId(normalized));
}

export function restliPaging(total: number, start: number, count: number): Record<string, unknown> {
  return {
    paging: {
      count,
      start,
      total,
      links: [],
    },
  };
}

export function jsonHeaders(version = "202611"): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "X-Restli-Protocol-Version": "2.0.0",
    "LinkedIn-Version": version,
  };
}
