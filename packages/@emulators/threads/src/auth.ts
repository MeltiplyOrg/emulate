import { randomBytes } from "node:crypto";
import type { Context, Store, TokenMap } from "@emulators/core";
import type { ThreadsTokenRecord, ThreadsUser } from "./entities.js";
import { DEFAULT_THREADS_SCOPES, invalidTokenError, missingTokenError, permissionError } from "./helpers.js";
import { getAccessTokens, getThreadsStore } from "./store.js";

export interface ThreadsAuthContext {
  token: string;
  user: ThreadsUser | null;
  scopes: string[];
  record: ThreadsTokenRecord | null;
  isAppToken: boolean;
}

export async function threadsRequestToken(c: Context): Promise<string | undefined> {
  const authHeader = c.req.header("Authorization");
  if (authHeader) return authHeader.replace(/^Bearer\s+/i, "").trim() || undefined;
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
  user: ThreadsUser,
  clientId: string,
  scopes: string[],
  options: { longLived?: boolean; expiresInMs?: number } = {},
): string {
  const token = `THQVJ${randomBytes(24).toString("base64url")}`;
  const now = Date.now();
  const longLived = options.longLived === true;
  const record: ThreadsTokenRecord = {
    user_threads_id: user.threads_id,
    client_id: clientId,
    scopes: scopes.length ? [...new Set(scopes)] : ["threads_basic"],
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
  return `TH|${clientId}|${clientSecret}`;
}

export function resolveAppToken(store: Store, token: string): { client_id: string } | null {
  const ts = getThreadsStore(store);
  const parts = token.split("|");
  if (parts.length !== 3 || parts[0] !== "TH") return null;
  const client = ts.oauthClients.findOneBy("client_id", parts[1]);
  if (!client || client.client_secret !== parts[2]) return null;
  return { client_id: client.client_id };
}

export function resolveThreadsAuth(c: Context, store: Store): ThreadsAuthContext | Response {
  const authHeader = c.req.header("Authorization");
  const headerToken = authHeader?.replace(/^(Bearer|token)\s+/i, "").trim();
  const token = c.get("authToken") ?? (headerToken || undefined) ?? c.req.query("access_token");
  if (!token) return missingTokenError(c);

  const appToken = resolveAppToken(store, token);
  if (appToken) {
    return {
      token,
      user: null,
      scopes: [],
      record: {
        user_threads_id: "",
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
    const user = getThreadsStore(store).users.findOneBy("threads_id", record.user_threads_id);
    if (!user) return invalidTokenError(c);
    return { token, user, scopes: record.scopes, record, isAppToken: false };
  }

  if (store.getData<boolean>("threads.strict_scopes") === true) return invalidTokenError(c);

  const ts = getThreadsStore(store);
  const authLogin = c.get("authUser")?.login;
  const user = (authLogin ? ts.users.findOneBy("username", authLogin) : undefined) ?? ts.users.all()[0];
  if (!user) return invalidTokenError(c);
  return {
    token,
    user,
    scopes: c.get("authScopes")?.length ? c.get("authScopes")! : DEFAULT_THREADS_SCOPES,
    record: null,
    isAppToken: false,
  };
}

export function requireThreadsUser(
  c: Context,
  store: Store,
  scope?: string,
): { auth: ThreadsAuthContext; user: ThreadsUser } | Response {
  const resolved = resolveThreadsAuth(c, store);
  if (resolved instanceof Response) return resolved;
  if (!resolved.user || resolved.isAppToken) return invalidTokenError(c);
  if (scope && !resolved.scopes.includes(scope)) return permissionError(c, scope);
  return { auth: resolved, user: resolved.user };
}

export function requireThreadsScope(c: Context, store: Store, scope: string): ThreadsAuthContext | Response {
  const resolved = resolveThreadsAuth(c, store);
  if (resolved instanceof Response) return resolved;
  if (!resolved.scopes.includes(scope)) return permissionError(c, scope);
  return resolved;
}
