import { createHash } from "node:crypto";
import type { Context, Hono, AppEnv, Store, TokenMap, WebhookDispatcher } from "@emulators/core";
import {
  constantTimeSecretEqual,
  escapeHtml,
  matchesRedirectUri,
  renderCardPage,
  renderErrorPage,
  renderUserButton,
} from "@emulators/core";
import { issueClientToken, issueUserToken, revokeTikTokToken, rotateRefreshToken } from "../auth.js";
import { logId, oauthError, randomToken, readParams, sha256Base64Url, splitCommaList } from "../helpers.js";
import { getAccessTokens, getPendingCodes, getTikTokStore } from "../store.js";

export interface TikTokRouteContext {
  app: Hono<AppEnv>;
  store: Store;
  baseUrl: string;
  webhooks: WebhookDispatcher;
  tokenMap?: TokenMap;
}

function findClient(store: Store, clientKey: string | undefined) {
  if (!clientKey) return undefined;
  return getTikTokStore(store).oauthClients.findOneBy("client_key", clientKey);
}

function validClientSecret(store: Store, clientKey: string | undefined, clientSecret: string | undefined): boolean {
  const client = findClient(store, clientKey);
  return Boolean(client && clientSecret && constantTimeSecretEqual(client.client_secret, clientSecret));
}

function clientValidationError(
  store: Store,
  clientKey: string | undefined,
  redirectUri: string | undefined,
): string | null {
  const client = findClient(store, clientKey);
  if (!client) return "Invalid client_key";
  if (!redirectUri) return "Missing redirect_uri";
  if (!matchesRedirectUri(redirectUri, client.redirect_uris))
    return "Redirect URI does not match the registered callback";
  return null;
}

function authErrorPage(c: Context, message: string): Response {
  return c.html(renderErrorPage("TikTok authorization error", message, "tiktok"), 400);
}

function authorizationRedirect(redirectUri: string, values: Record<string, string>): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
  return url.toString();
}

async function authorize(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const url = new URL(c.req.url);
  const clientKey = url.searchParams.get("client_key") ?? undefined;
  const redirectUri = url.searchParams.get("redirect_uri") ?? undefined;
  const responseType = url.searchParams.get("response_type") ?? "code";
  const state = url.searchParams.get("state") ?? undefined;
  const scope = url.searchParams.get("scope") ?? "user.info.basic";
  if (responseType !== "code") return authErrorPage(c, "TikTok Login Kit requires response_type=code.");
  const validationError = clientValidationError(ctx.store, clientKey, redirectUri);
  if (validationError) return authErrorPage(c, validationError);
  const client = findClient(ctx.store, clientKey)!;
  const users = getTikTokStore(ctx.store).users.all();
  if (!users.length) return authErrorPage(c, "No TikTok users are seeded.");
  const fields: Record<string, string> = {
    client_key: clientKey!,
    redirect_uri: redirectUri!,
    response_type: "code",
    scope: splitCommaList(scope).join(","),
    ...(state ? { state } : {}),
  };
  for (const key of ["code_challenge", "code_challenge_method"]) {
    const value = url.searchParams.get(key);
    if (value) fields[key] = value;
  }
  const buttons = users
    .map((user) =>
      renderUserButton({
        formAction: `/v2/auth/authorize/callback/`,
        hiddenFields: { ...fields, open_id: user.open_id },
        letter: user.display_name.charAt(0).toUpperCase(),
        login: user.display_name,
        name: `@${user.username}`,
      }),
    )
    .join("");
  const cancel = `<form class="user-form" method="post" action="${escapeHtml(`/v2/auth/authorize/callback/`)}">
${Object.entries({ ...fields, cancel: "1" })
  .map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}"/>`)
  .join("")}
<button type="submit" class="user-btn"><span class="avatar">×</span><span class="user-text"><span class="user-login">Cancel</span><span class="user-meta">Deny this authorization request</span></span></button>
</form>`;
  return c.html(
    renderCardPage(
      "Log in with TikTok",
      "Authorize this application to use a local TikTok profile",
      `<div class="org-row"><span class="org-icon">${escapeHtml(client.name.charAt(0).toUpperCase())}</span><div><div class="org-name">${escapeHtml(client.name)}</div><div class="email">is requesting access to a TikTok profile</div></div></div>${buttons}${cancel}<div class="info-text">Requested scopes: ${escapeHtml(fields.scope)}. Choose a local seeded profile. No real TikTok account is contacted.</div>`,
      "tiktok",
    ),
  );
}

async function authorizeCallback(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const params = await readParams(c);
  const redirectUri = String(params.redirect_uri ?? "");
  const state = typeof params.state === "string" ? params.state : undefined;
  const validationError = clientValidationError(ctx.store, String(params.client_key ?? ""), redirectUri);
  if (validationError) return authErrorPage(c, validationError);
  if (params.cancel === "1" || params.cancel === "true") {
    return c.redirect(
      authorizationRedirect(redirectUri, {
        error: "access_denied",
        error_description: "The user denied the authorization request.",
        ...(state ? { state } : {}),
      }),
      302,
    );
  }
  const user = getTikTokStore(ctx.store).users.findOneBy("open_id", String(params.open_id ?? ""));
  if (!user) return authErrorPage(c, "Choose a valid TikTok user.");
  const scopes = splitCommaList(String(params.scope ?? "user.info.basic"));
  const code = randomToken("code");
  getPendingCodes(ctx.store).set(code, {
    open_id: user.open_id,
    client_key: String(params.client_key),
    redirect_uri: redirectUri,
    scopes,
    created_at: Date.now(),
    code_challenge: typeof params.code_challenge === "string" ? params.code_challenge : undefined,
    code_challenge_method: typeof params.code_challenge_method === "string" ? params.code_challenge_method : undefined,
  });
  return c.redirect(
    authorizationRedirect(redirectUri, {
      code,
      scopes: scopes.join(","),
      ...(state ? { state } : {}),
    }),
    302,
  );
}

function tokenResponse(
  record: { expires_at: number; refresh_expires_at?: number },
  accessToken: string,
  refreshToken: string | undefined,
  openId: string | undefined,
  scopes: string[],
) {
  return {
    access_token: accessToken,
    expires_in: Math.max(0, Math.floor((record.expires_at - Date.now()) / 1000)),
    ...(refreshToken ? { refresh_token: refreshToken } : {}),
    ...(record.refresh_expires_at
      ? { refresh_expires_in: Math.max(0, Math.floor((record.refresh_expires_at - Date.now()) / 1000)) }
      : {}),
    ...(openId ? { open_id: openId } : {}),
    scope: scopes.join(","),
    token_type: "Bearer",
  };
}

async function tokenExchange(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const params = await readParams(c);
  const clientKey = typeof params.client_key === "string" ? params.client_key : undefined;
  const clientSecret = typeof params.client_secret === "string" ? params.client_secret : undefined;
  const grantType = typeof params.grant_type === "string" ? params.grant_type : undefined;
  if (!validClientSecret(ctx.store, clientKey, clientSecret))
    return oauthError(c, "invalid_client", "Invalid client_key or client_secret", 401);

  if (grantType === "authorization_code") {
    const code = typeof params.code === "string" ? params.code : "";
    const pending = getPendingCodes(ctx.store).get(code);
    if (!pending) return oauthError(c, "invalid_grant", "Invalid authorization code");
    getPendingCodes(ctx.store).delete(code);
    if (
      pending.client_key !== clientKey ||
      pending.redirect_uri !== params.redirect_uri ||
      Date.now() - pending.created_at > 60 * 60 * 1000
    ) {
      return oauthError(c, "invalid_grant", "Authorization code is expired or does not match the original request");
    }
    if (pending.code_challenge) {
      const verifier = typeof params.code_verifier === "string" ? params.code_verifier : "";
      const method = pending.code_challenge_method ?? "plain";
      const challenges =
        method === "S256"
          ? new Set([sha256Base64Url(verifier), createHash("sha256").update(verifier).digest("hex")])
          : new Set([verifier]);
      if (!verifier || !challenges.has(pending.code_challenge))
        return oauthError(c, "invalid_grant", "PKCE code_verifier does not match");
    }
    const user = getTikTokStore(ctx.store).users.findOneBy("open_id", pending.open_id);
    if (!user) return oauthError(c, "invalid_grant", "Authorization code user no longer exists");
    const issued = issueUserToken(ctx.store, ctx.tokenMap, user, clientKey!, pending.scopes);
    return c.json(tokenResponse(issued.record, issued.accessToken, issued.refreshToken, user.open_id, pending.scopes));
  }

  if (grantType === "refresh_token") {
    const refreshToken = typeof params.refresh_token === "string" ? params.refresh_token : "";
    const rotated = rotateRefreshToken(ctx.store, ctx.tokenMap, refreshToken, clientKey);
    if (!rotated) return oauthError(c, "invalid_grant", "Refresh token is invalid or expired", 401);
    return c.json(
      tokenResponse(
        rotated.record,
        rotated.accessToken,
        rotated.refreshToken,
        rotated.record.open_id,
        rotated.record.scopes,
      ),
    );
  }

  if (grantType === "client_credentials") {
    const issued = issueClientToken(ctx.store, clientKey!);
    return c.json({
      access_token: issued.accessToken,
      token_type: "Bearer",
      expires_in: Math.floor((issued.record.expires_at - Date.now()) / 1000),
    });
  }

  return oauthError(c, "unsupported_grant_type", "Use authorization_code, refresh_token, or client_credentials");
}

async function revoke(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const params = await readParams(c);
  const clientKey = typeof params.client_key === "string" ? params.client_key : undefined;
  const token =
    typeof params.token === "string"
      ? params.token
      : typeof params.access_token === "string"
        ? params.access_token
        : "";
  if (!findClient(ctx.store, clientKey)) return oauthError(c, "invalid_client", "Invalid client_key", 401);
  if (!token) return oauthError(c, "invalid_request", "token is required");
  revokeTikTokToken(ctx.store, token);
  return c.json({ data: {}, error: { code: "ok", message: "", log_id: logId() } });
}

async function tokenInfo(c: Context, ctx: TikTokRouteContext): Promise<Response> {
  const params = await readParams(c);
  const token =
    typeof params.access_token === "string"
      ? params.access_token
      : (c.req.header("Authorization")?.replace(/^Bearer\s+/i, "") ?? "");
  const record = getAccessTokens(ctx.store).get(token);
  if (!record || record.revoked) return oauthError(c, "invalid_token", "Access token is invalid", 401);
  return c.json({
    data: {
      active: record.expires_at > Date.now(),
      client_key: record.client_key,
      open_id: record.open_id,
      scope: record.scopes.join(","),
      token_type: record.type === "client" ? "client" : "user",
      expires_in: Math.max(0, Math.floor((record.expires_at - Date.now()) / 1000)),
    },
    error: { code: "ok", message: "", log_id: logId() },
  });
}

export function oauthRoutes(ctx: TikTokRouteContext): void {
  const { app } = ctx;
  app.get("/v2/auth/authorize/", (c) => authorize(c, ctx));
  app.post("/v2/auth/authorize/callback/", (c) => authorizeCallback(c, ctx));
  app.post("/v2/oauth/token/", (c) => tokenExchange(c, ctx));
  app.post("/v2/oauth/revoke/", (c) => revoke(c, ctx));
  app.post("/v2/oauth/client_credentials/", (c) => tokenExchange(c, ctx));
  app.get("/v2/oauth/token/info/", (c) => tokenInfo(c, ctx));
  app.post("/v2/oauth/token/info/", (c) => tokenInfo(c, ctx));
}
