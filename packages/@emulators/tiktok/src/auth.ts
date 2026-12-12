import type { Context, Store, TokenMap } from "@emulators/core";
import type { TikTokTokenRecord, TikTokUser } from "./entities.js";
import { DEFAULT_TIKTOK_SCOPES, randomToken } from "./helpers.js";
import { getAccessTokens, getRefreshTokens, getTikTokStore } from "./store.js";

export interface TikTokAuthContext {
  token: string;
  user: TikTokUser | null;
  scopes: string[];
  record: TikTokTokenRecord | null;
  clientKey: string;
  isClientToken: boolean;
}

export async function tiktokRequestToken(c: Context): Promise<string | undefined> {
  const authHeader = c.req.header("Authorization");
  if (authHeader) return authHeader.replace(/^(Bearer|OAuth|token)\s+/i, "").trim() || undefined;
  const queryToken = c.req.query("access_token")?.trim();
  if (queryToken) return queryToken;
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method)) return undefined;
  const contentType = c.req.header("Content-Type") ?? "";
  if (!contentType.includes("application/x-www-form-urlencoded")) return undefined;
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
  user: TikTokUser,
  clientKey: string,
  scopes: string[],
): { accessToken: string; refreshToken: string; record: TikTokTokenRecord } {
  const accessToken = randomToken("act");
  const refreshToken = randomToken("rft");
  const now = Date.now();
  const record: TikTokTokenRecord = {
    type: "user",
    open_id: user.open_id,
    client_key: clientKey,
    scopes: scopes.length ? [...new Set(scopes)] : ["user.info.basic"],
    issued_at: now,
    expires_at: now + 2 * 60 * 60 * 1000,
    refresh_token: refreshToken,
    refresh_expires_at: now + 180 * 24 * 60 * 60 * 1000,
  };
  getAccessTokens(store).set(accessToken, record);
  getRefreshTokens(store).set(refreshToken, accessToken);
  tokenMap?.set(accessToken, { login: user.username, id: user.id, scopes: record.scopes });
  return { accessToken, refreshToken, record };
}

export function rotateRefreshToken(
  store: Store,
  tokenMap: TokenMap | undefined,
  refreshToken: string,
  clientKey?: string,
): { accessToken: string; refreshToken: string; record: TikTokTokenRecord } | null {
  const accessTokens = getAccessTokens(store);
  const refreshTokens = getRefreshTokens(store);
  const oldAccessToken = refreshTokens.get(refreshToken);
  const oldRecord = oldAccessToken ? accessTokens.get(oldAccessToken) : undefined;
  if (
    !oldAccessToken ||
    !oldRecord ||
    oldRecord.revoked ||
    (oldRecord.refresh_expires_at ?? 0) <= Date.now() ||
    (clientKey && oldRecord.client_key !== clientKey)
  )
    return null;
  const user = getTikTokStore(store).users.findOneBy("open_id", oldRecord.open_id ?? "");
  if (!user) return null;
  oldRecord.revoked = true;
  refreshTokens.delete(refreshToken);
  return issueUserToken(store, tokenMap, user, oldRecord.client_key, oldRecord.scopes);
}

export function issueClientToken(store: Store, clientKey: string): { accessToken: string; record: TikTokTokenRecord } {
  const accessToken = randomToken("clt");
  const now = Date.now();
  const record: TikTokTokenRecord = {
    type: "client",
    client_key: clientKey,
    scopes: ["research.data.basic", "research.data.video"],
    issued_at: now,
    expires_at: now + 2 * 60 * 60 * 1000,
  };
  getAccessTokens(store).set(accessToken, record);
  return { accessToken, record };
}

export function revokeTikTokToken(store: Store, token: string): boolean {
  const accessTokens = getAccessTokens(store);
  const refreshTokens = getRefreshTokens(store);
  const record = accessTokens.get(token);
  if (record) {
    record.revoked = true;
    if (record.refresh_token) refreshTokens.delete(record.refresh_token);
    return true;
  }
  const accessToken = refreshTokens.get(token);
  const refreshRecord = accessToken ? accessTokens.get(accessToken) : undefined;
  if (accessToken && refreshRecord) {
    refreshRecord.revoked = true;
    refreshTokens.delete(token);
    return true;
  }
  return false;
}

export function resolveTikTokAuth(c: Context, store: Store): TikTokAuthContext | null {
  const authHeader = c.req.header("Authorization");
  const token =
    c.get("authToken") ?? authHeader?.replace(/^(Bearer|OAuth|token)\s+/i, "").trim() ?? c.req.query("access_token");
  if (!token) return null;
  const fs = getTikTokStore(store);
  const record = getAccessTokens(store).get(token);
  if (record && (record.revoked || record.expires_at <= Date.now())) return null;
  if (record) {
    const user = record.open_id ? fs.users.findOneBy("open_id", record.open_id) : undefined;
    if (record.type === "user" && !user) return null;
    return {
      token,
      user: user ?? null,
      scopes: record.scopes,
      record,
      clientKey: record.client_key,
      isClientToken: record.type === "client",
    };
  }
  if (store.getData<boolean>("tiktok.strict_scopes") === true) return null;

  const authLogin = c.get("authUser")?.login;
  const user =
    (authLogin
      ? fs.users.all().find((candidate) => candidate.username === authLogin || candidate.open_id === authLogin)
      : undefined) ?? fs.users.all()[0];
  if (!user) return null;
  return {
    token,
    user,
    scopes: c.get("authScopes")?.length ? c.get("authScopes")! : [...DEFAULT_TIKTOK_SCOPES],
    record: null,
    clientKey: fs.oauthClients.all()[0]?.client_key ?? "tiktok-local-app",
    isClientToken: false,
  };
}

export function hasTikTokScope(auth: TikTokAuthContext, scope: string): boolean {
  if (auth.isClientToken) return auth.scopes.includes(scope) || scope.startsWith("research.");
  return auth.scopes.includes(scope);
}
