import { randomBytes } from "node:crypto";
import type { Context, Store, TokenMap } from "@emulators/core";
import type { FacebookPage, FacebookTokenRecord, FacebookUser } from "./entities.js";
import { DEFAULT_FACEBOOK_SCOPES, invalidTokenError, missingTokenError, permissionError } from "./helpers.js";
import { getAccessTokens, getFacebookStore } from "./store.js";

export interface FacebookAuthContext {
  token: string;
  user: FacebookUser | null;
  page: FacebookPage | null;
  scopes: string[];
  record: FacebookTokenRecord | null;
  isAppToken: boolean;
  clientId: string;
}

export type FacebookLogicalScope =
  | "public_profile"
  | "user_posts"
  | "user_photos"
  | "user_videos"
  | "user_likes"
  | "pages_show_list"
  | "pages_read_engagement"
  | "pages_read_user_content"
  | "pages_manage_posts"
  | "pages_manage_engagement"
  | "pages_manage_metadata"
  | "pages_messaging"
  | "read_insights"
  | "publish_video";

export async function facebookRequestToken(c: Context): Promise<string | undefined> {
  const authHeader = c.req.header("Authorization");
  if (authHeader) {
    return authHeader.replace(/^(Bearer|OAuth|token)\s+/i, "").trim() || undefined;
  }
  const queryToken = c.req.query("access_token")?.trim();
  if (queryToken) return queryToken;
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method)) return undefined;
  const contentType = c.req.header("Content-Type") ?? "";
  if (!contentType.includes("application/x-www-form-urlencoded") && !contentType.includes("multipart/form-data")) {
    return undefined;
  }
  try {
    const text = await c.req.raw.clone().text();
    return new URLSearchParams(text).get("access_token")?.trim() || undefined;
  } catch {
    return undefined;
  }
}

export function issueUserToken(
  store: Store,
  tokenMap: TokenMap | undefined,
  user: FacebookUser,
  clientId: string,
  scopes: string[],
  options: { longLived?: boolean; expiresInMs?: number; machineId?: string } = {},
): string {
  const token = `EAA${randomBytes(32).toString("base64url")}`;
  const now = Date.now();
  const longLived = options.longLived === true;
  const record: FacebookTokenRecord = {
    type: "user",
    user_facebook_id: user.facebook_id,
    client_id: clientId,
    scopes: scopes.length ? [...new Set(scopes)] : ["public_profile"],
    issued_at: now,
    expires_at: now + (options.expiresInMs ?? (longLived ? 60 * 24 * 60 * 60 * 1000 : 60 * 60 * 1000)),
    long_lived: longLived,
    machine_id: options.machineId,
  };
  getAccessTokens(store).set(token, record);
  tokenMap?.set(token, { login: user.email ?? user.name, id: user.id, scopes: record.scopes });
  return token;
}

export function issuePageToken(
  store: Store,
  tokenMap: TokenMap | undefined,
  user: FacebookUser,
  page: FacebookPage,
  clientId: string,
  scopes: string[],
  options: { longLived?: boolean } = {},
): string {
  const token = `EAA${randomBytes(32).toString("base64url")}`;
  const now = Date.now();
  const longLived = options.longLived === true;
  const record: FacebookTokenRecord = {
    type: "page",
    user_facebook_id: user.facebook_id,
    page_id: page.page_id,
    client_id: clientId,
    scopes: scopes.length ? [...new Set(scopes)] : DEFAULT_FACEBOOK_SCOPES,
    issued_at: now,
    expires_at: longLived ? Number.MAX_SAFE_INTEGER : now + 60 * 60 * 1000,
    long_lived: longLived,
  };
  getAccessTokens(store).set(token, record);
  tokenMap?.set(token, { login: page.name, id: page.id, scopes: record.scopes });
  return token;
}

export function issueAppToken(clientId: string, clientSecret: string): string {
  return `${clientId}|${clientSecret}`;
}

export function resolveAppToken(store: Store, token: string): { client_id: string } | null {
  const parts = token.split("|");
  if (parts.length !== 2) return null;
  const client = getFacebookStore(store).oauthClients.findOneBy("client_id", parts[0]);
  if (!client || client.client_secret !== parts[1]) return null;
  return { client_id: client.client_id };
}

export function hasFacebookScope(scopes: string[], logical: FacebookLogicalScope): boolean {
  return scopes.includes(logical);
}

export function resolveFacebookAuth(c: Context, store: Store): FacebookAuthContext | Response {
  const authHeader = c.req.header("Authorization");
  const headerToken = authHeader?.replace(/^(Bearer|OAuth|token)\s+/i, "").trim();
  const token = c.get("authToken") ?? (headerToken || undefined) ?? c.req.query("access_token");
  if (!token) return missingTokenError(c);

  const appToken = resolveAppToken(store, token);
  if (appToken) {
    return {
      token,
      user: null,
      page: null,
      scopes: [],
      record: {
        type: "app",
        client_id: appToken.client_id,
        scopes: [],
        expires_at: Number.MAX_SAFE_INTEGER,
        issued_at: Date.now(),
        long_lived: true,
      },
      isAppToken: true,
      clientId: appToken.client_id,
    };
  }

  const fs = getFacebookStore(store);
  const record = getAccessTokens(store).get(token);
  if (record) {
    if (record.expires_at <= Date.now()) return invalidTokenError(c);
    const user = record.user_facebook_id ? fs.users.findOneBy("facebook_id", record.user_facebook_id) : undefined;
    const page = record.page_id ? fs.pages.findOneBy("page_id", record.page_id) : undefined;
    if (record.type === "user" && !user) return invalidTokenError(c);
    if (record.type === "page" && (!user || !page)) return invalidTokenError(c);
    return {
      token,
      user: user ?? null,
      page: page ?? null,
      scopes: record.scopes,
      record,
      isAppToken: false,
      clientId: record.client_id,
    };
  }

  if (store.getData<boolean>("facebook.strict_scopes") === true) return invalidTokenError(c);

  const authLogin = c.get("authUser")?.login;
  const user =
    (authLogin
      ? fs.users.all().find((candidate) => candidate.email === authLogin || candidate.name === authLogin)
      : undefined) ?? fs.users.all()[0];
  if (!user) return invalidTokenError(c);
  return {
    token,
    user,
    page: null,
    scopes: c.get("authScopes")?.length ? c.get("authScopes")! : DEFAULT_FACEBOOK_SCOPES,
    record: null,
    isAppToken: false,
    clientId: fs.oauthClients.all()[0]?.client_id ?? "facebook-local-app",
  };
}

export function requireFacebookAuth(
  c: Context,
  store: Store,
  logicalScope?: FacebookLogicalScope,
): { auth: FacebookAuthContext } | Response {
  const resolved = resolveFacebookAuth(c, store);
  if (resolved instanceof Response) return resolved;
  if (resolved.isAppToken) return invalidTokenError(c);
  if (logicalScope && !hasFacebookScope(resolved.scopes, logicalScope)) {
    return permissionError(c, logicalScope);
  }
  return { auth: resolved };
}

export function requireFacebookUser(
  c: Context,
  store: Store,
  logicalScope?: FacebookLogicalScope,
): { auth: FacebookAuthContext; user: FacebookUser } | Response {
  const resolved = requireFacebookAuth(c, store, logicalScope);
  if (resolved instanceof Response) return resolved;
  if (!resolved.auth.user) return invalidTokenError(c);
  return { auth: resolved.auth, user: resolved.auth.user };
}
