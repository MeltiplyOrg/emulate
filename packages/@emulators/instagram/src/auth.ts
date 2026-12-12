import { randomBytes } from "node:crypto";
import type { Context, Store, TokenMap } from "@emulators/core";
import type { InstagramTokenRecord, InstagramUser } from "./entities.js";
import { DEFAULT_INSTAGRAM_SCOPES, invalidTokenError, missingTokenError, permissionError } from "./helpers.js";
import { getAccessTokens, getInstagramStore } from "./store.js";

export interface InstagramAuthContext {
  token: string;
  user: InstagramUser | null;
  scopes: string[];
  record: InstagramTokenRecord | null;
  isAppToken: boolean;
}

export async function instagramRequestToken(c: Context): Promise<string | undefined> {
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
  user: InstagramUser,
  clientId: string,
  scopes: string[],
  options: { longLived?: boolean; expiresInMs?: number } = {},
): string {
  const token = `IGQVJ${randomBytes(24).toString("base64url")}`;
  const now = Date.now();
  const longLived = options.longLived === true;
  const record: InstagramTokenRecord = {
    user_instagram_id: user.instagram_id,
    client_id: clientId,
    scopes: scopes.length ? [...new Set(scopes)] : ["instagram_business_basic"],
    issued_at: now,
    expires_at: now + (options.expiresInMs ?? (longLived ? 60 * 24 * 60 * 60 * 1000 : 60 * 60 * 1000)),
    long_lived: longLived,
    type: "user",
  };
  getAccessTokens(store).set(token, record);
  tokenMap?.set(token, { login: user.username, id: user.id, scopes: record.scopes });
  return token;
}

export function issueAppToken(clientId: string, clientSecret: string): string {
  return `IG|${clientId}|${clientSecret}`;
}

export function resolveAppToken(store: Store, token: string): { client_id: string } | null {
  const ts = getInstagramStore(store);
  const parts = token.split("|");
  if (parts.length !== 3 || parts[0] !== "IG") return null;
  const client = ts.oauthClients.findOneBy("client_id", parts[1]);
  if (!client || client.client_secret !== parts[2]) return null;
  return { client_id: client.client_id };
}

export function hasInstagramScope(
  scopes: string[],
  logical: "basic" | "publish" | "comments" | "insights" | "messages",
): boolean {
  const accepted: Record<typeof logical, string[]> = {
    basic: ["instagram_business_basic", "instagram_basic"],
    publish: ["instagram_business_content_publish", "instagram_content_publish"],
    comments: ["instagram_business_manage_comments", "instagram_manage_comments"],
    insights: ["instagram_manage_insights", "instagram_business_manage_insights"],
    messages: ["instagram_business_manage_messages", "instagram_manage_messages"],
  };
  return accepted[logical].some((scope) => scopes.includes(scope));
}

export function resolveInstagramAuth(c: Context, store: Store): InstagramAuthContext | Response {
  const authHeader = c.req.header("Authorization");
  const headerToken = authHeader?.replace(/^(Bearer|OAuth|token)\s+/i, "").trim();
  const token = c.get("authToken") ?? (headerToken || undefined) ?? c.req.query("access_token");
  if (!token) return missingTokenError(c);

  const appToken = resolveAppToken(store, token);
  if (appToken) {
    return {
      token,
      user: null,
      scopes: [],
      record: {
        user_instagram_id: "",
        client_id: appToken.client_id,
        scopes: [],
        expires_at: Number.MAX_SAFE_INTEGER,
        issued_at: Date.now(),
        long_lived: true,
        type: "app",
      },
      isAppToken: true,
    };
  }

  const tokens = getAccessTokens(store);
  const record = tokens.get(token);
  if (record) {
    if (record.expires_at <= Date.now()) return invalidTokenError(c);
    const user = getInstagramStore(store).users.findOneBy("instagram_id", record.user_instagram_id);
    if (!user) return invalidTokenError(c);
    return { token, user, scopes: record.scopes, record, isAppToken: false };
  }

  if (store.getData<boolean>("instagram.strict_scopes") === true) return invalidTokenError(c);

  const ts = getInstagramStore(store);
  const authLogin = c.get("authUser")?.login;
  const user = (authLogin ? ts.users.findOneBy("username", authLogin) : undefined) ?? ts.users.all()[0];
  if (!user) return invalidTokenError(c);
  return {
    token,
    user,
    scopes: c.get("authScopes")?.length ? c.get("authScopes")! : DEFAULT_INSTAGRAM_SCOPES,
    record: null,
    isAppToken: false,
  };
}

export function requireInstagramUser(
  c: Context,
  store: Store,
  logicalScope?: "basic" | "publish" | "comments" | "insights" | "messages",
): { auth: InstagramAuthContext; user: InstagramUser } | Response {
  const resolved = resolveInstagramAuth(c, store);
  if (resolved instanceof Response) return resolved;
  if (!resolved.user || resolved.isAppToken) return invalidTokenError(c);
  if (logicalScope && !hasInstagramScope(resolved.scopes, logicalScope)) {
    const permission =
      logicalScope === "publish"
        ? "instagram_business_content_publish or instagram_content_publish"
        : logicalScope === "comments"
          ? "instagram_business_manage_comments or instagram_manage_comments"
          : logicalScope === "messages"
            ? "instagram_business_manage_messages or instagram_manage_messages"
            : logicalScope === "insights"
              ? "instagram_manage_insights"
              : "instagram_business_basic or instagram_basic";
    return permissionError(c, permission);
  }
  return { auth: resolved, user: resolved.user };
}
