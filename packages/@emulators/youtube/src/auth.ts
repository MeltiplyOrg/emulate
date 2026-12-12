import type { Context, Store, TokenMap } from "@emulators/core";
import type { YouTubeTokenRecord, YouTubeUser } from "./entities.js";
import { randomToken } from "./helpers.js";
import { getAccessTokens, getRefreshTokens, getYouTubeStore } from "./store.js";

export const YOUTUBE_SCOPES = {
  readonly: "https://www.googleapis.com/auth/youtube.readonly",
  youtube: "https://www.googleapis.com/auth/youtube",
  upload: "https://www.googleapis.com/auth/youtube.upload",
  forceSsl: "https://www.googleapis.com/auth/youtube.force-ssl",
  partner: "https://www.googleapis.com/auth/youtubepartner",
  channelAudit: "https://www.googleapis.com/auth/youtubepartner-channel-audit",
  ytAnalyticsReadonly: "https://www.googleapis.com/auth/yt-analytics.readonly",
} as const;

export const DEFAULT_YOUTUBE_SCOPES = Object.values(YOUTUBE_SCOPES);

export interface YouTubeAuthContext {
  token: string;
  user: YouTubeUser | null;
  channelId: string | null;
  scopes: string[];
  record: YouTubeTokenRecord | null;
  apiKey: boolean;
}

export async function youtubeRequestToken(c: Context): Promise<string | undefined> {
  const authHeader = c.req.header("Authorization");
  if (authHeader) return authHeader.replace(/^Bearer\s+/i, "").trim() || undefined;
  return c.req.query("access_token")?.trim() || undefined;
}

function fullScope(scope: string): string {
  if (scope.startsWith("https://")) return scope;
  if (scope === "youtube.readonly") return YOUTUBE_SCOPES.readonly;
  if (scope === "youtube.upload") return YOUTUBE_SCOPES.upload;
  if (scope === "youtube.force-ssl") return YOUTUBE_SCOPES.forceSsl;
  if (scope === "youtubepartner") return YOUTUBE_SCOPES.partner;
  if (scope === "youtube") return YOUTUBE_SCOPES.youtube;
  return scope;
}

export function normalizeScopes(scopes: string[]): string[] {
  return [...new Set(scopes.map(fullScope))];
}

export function hasYouTubeScope(auth: YouTubeAuthContext, scope: string): boolean {
  const normalized = fullScope(scope);
  return auth.scopes.includes(normalized) || auth.scopes.includes(YOUTUBE_SCOPES.youtube);
}

export function issueYouTubeToken(
  store: Store,
  tokenMap: TokenMap | undefined,
  user: YouTubeUser,
  clientId: string,
  scopes: string[],
  options: { includeRefreshToken?: boolean; refreshToken?: string } = {},
): { accessToken: string; refreshToken: string | null; record: YouTubeTokenRecord } {
  const accessToken = randomToken("youtube_access");
  const refreshToken =
    options.refreshToken ?? (options.includeRefreshToken === false ? null : randomToken("youtube_refresh"));
  const normalized = normalizeScopes(scopes.length ? scopes : [YOUTUBE_SCOPES.readonly]);
  const record: YouTubeTokenRecord = {
    subject: user.subject,
    channel_id: user.channel_id,
    client_id: clientId,
    scopes: normalized,
    issued_at: Date.now(),
    expires_at: Date.now() + 60 * 60 * 1000,
    ...(refreshToken ? { refresh_token: refreshToken } : {}),
  };
  getAccessTokens(store).set(accessToken, record);
  if (refreshToken && !options.refreshToken) {
    getRefreshTokens(store).set(refreshToken, {
      subject: user.subject,
      channel_id: user.channel_id,
      client_id: clientId,
      scopes: normalized,
      issued_at: Date.now(),
      expires_at: Date.now() + 180 * 24 * 60 * 60 * 1000,
    });
  }
  tokenMap?.set(accessToken, { login: user.email, id: user.id, scopes: normalized });
  return { accessToken, refreshToken, record };
}

export function useYouTubeRefreshToken(
  store: Store,
  tokenMap: TokenMap | undefined,
  refreshToken: string,
  clientId?: string,
) {
  const accessTokens = getAccessTokens(store);
  const refreshTokens = getRefreshTokens(store);
  const grant = refreshTokens.get(refreshToken);
  if (!grant || grant.expires_at <= Date.now() || (clientId && grant.client_id !== clientId)) return null;
  const user = getYouTubeStore(store).users.findOneBy("subject", grant.subject);
  if (!user) return null;
  return issueYouTubeToken(store, tokenMap, user, grant.client_id, grant.scopes, {
    includeRefreshToken: false,
    refreshToken,
  });
}

export function revokeYouTubeToken(store: Store, token: string): boolean {
  const accessTokens = getAccessTokens(store);
  const refreshTokens = getRefreshTokens(store);
  const record = accessTokens.get(token);
  if (record) {
    record.revoked = true;
    return true;
  }
  if (refreshTokens.has(token)) {
    for (const record of accessTokens.values()) {
      if (record.refresh_token === token) record.revoked = true;
    }
    refreshTokens.delete(token);
    return true;
  }
  return false;
}

export function resolveYouTubeAuth(c: Context, store: Store, overrideToken?: string): YouTubeAuthContext | null {
  const token =
    overrideToken ??
    c.get("authToken") ??
    c.req
      .header("Authorization")
      ?.replace(/^Bearer\s+/i, "")
      .trim() ??
    c.req.query("access_token");
  if (!token) return null;
  const ys = getYouTubeStore(store);
  const record = getAccessTokens(store).get(token);
  if (record && (record.revoked || record.expires_at <= Date.now())) return null;
  if (record) {
    const user = ys.users.findOneBy("subject", record.subject);
    if (!user) return null;
    return {
      token,
      user,
      channelId: user.channel_id || record.channel_id,
      scopes: record.scopes,
      record,
      apiKey: false,
    };
  }
  if (store.getData<boolean>("youtube.strict_scopes") === true) return null;
  const authLogin = c.get("authUser")?.login;
  const user = (authLogin ? ys.users.findOneBy("email", authLogin) : undefined) ?? ys.users.all()[0];
  if (!user) return null;
  return {
    token,
    user,
    channelId: user.channel_id,
    scopes: c.get("authScopes")?.length ? normalizeScopes(c.get("authScopes")!) : [...DEFAULT_YOUTUBE_SCOPES],
    record: null,
    apiKey: false,
  };
}

export function validApiKey(store: Store, key: string | undefined): boolean {
  if (!key) return false;
  const record = getYouTubeStore(store).apiKeys.findOneBy("key", key);
  return Boolean(record?.active);
}
