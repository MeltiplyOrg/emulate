import { randomBytes } from "node:crypto";
import type { Context, Hono, AppEnv, Store, TokenMap } from "@emulators/core";
import {
  constantTimeSecretEqual,
  escapeHtml,
  matchesRedirectUri,
  renderCardPage,
  renderErrorPage,
  renderUserButton,
} from "@emulators/core";
import { issueAppToken, issueUserToken } from "../auth.js";
import { DEFAULT_INSTAGRAM_SCOPES, readParams } from "../helpers.js";
import { getAccessTokens, getPendingCodes, getInstagramStore } from "../store.js";

export interface InstagramRouteContext {
  app: Hono<AppEnv>;
  store: Store;
  baseUrl: string;
  tokenMap?: TokenMap;
}

function oauthError(c: Context, message: string, status = 400): Response {
  return c.json(
    {
      error_type: "OAuthException",
      code: status,
      error_message: message,
    },
    status,
  );
}

function redirectWithParams(redirectUri: string, params: Record<string, string>, fragmentSuffix = ""): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString() + fragmentSuffix;
}

function findClient(store: Store, clientId: string | undefined) {
  if (!clientId) return undefined;
  return getInstagramStore(store).oauthClients.findOneBy("client_id", clientId);
}

function validClientSecret(store: Store, clientId: string | undefined, clientSecret: string | undefined): boolean {
  if (!clientId || !clientSecret) return false;
  const client = findClient(store, clientId);
  return Boolean(client && constantTimeSecretEqual(client.client_secret, clientSecret));
}

function clientValidationError(
  store: Store,
  clientId: string | undefined,
  redirectUri: string | undefined,
): string | null {
  const client = findClient(store, clientId);
  if (!client) return "Invalid client_id";
  if (!redirectUri) return "Missing redirect_uri";
  if (!matchesRedirectUri(redirectUri, client.redirect_uris))
    return "Redirect URI does not match the registered callback";
  return null;
}

function authErrorPage(c: Context, message: string): Response {
  return c.html(renderErrorPage("Instagram authorization error", message, "instagram"), 400);
}

function renderAuthorizePage(
  c: Context,
  clientName: string,
  users: Array<{ instagram_id: string; username: string; name: string }>,
  fields: Record<string, string>,
): Response {
  const action = `${new URL(c.req.url).origin}/oauth/authorize/callback`;
  const buttons = users
    .map((user) =>
      renderUserButton({
        formAction: action,
        hiddenFields: { ...fields, user_id: user.instagram_id },
        letter: user.username.charAt(0).toUpperCase(),
        login: `@${user.username}`,
        name: user.name,
      }),
    )
    .join("");

  const cancel = `<form class="user-form" method="post" action="${escapeHtml(action)}">
${Object.entries({ ...fields, cancel: "1" })
  .map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}"/>`)
  .join("")}
<button type="submit" class="user-btn"><span class="avatar">×</span><span class="user-text"><span class="user-login">Cancel</span><span class="user-meta">Deny this authorization request</span></span></button>
</form>`;

  const body = `<div class="org-row"><span class="org-icon">${escapeHtml(clientName.charAt(0).toUpperCase())}</span><div><div class="org-name">${escapeHtml(clientName)}</div><div class="email">is requesting access to an Instagram profile</div></div></div>
${buttons}${cancel}
<div class="info-text">Choose a local seeded profile. No real Instagram account is contacted.</div>`;
  return c.html(
    renderCardPage(
      "Sign in with Instagram",
      "Authorize this application to use a local Instagram profile",
      body,
      "instagram",
    ),
  );
}

async function authorize(c: Context, ctx: InstagramRouteContext): Promise<Response> {
  const url = new URL(c.req.url);
  const clientId = url.searchParams.get("client_id") ?? undefined;
  const redirectUri = url.searchParams.get("redirect_uri") ?? undefined;
  const responseType = url.searchParams.get("response_type") ?? "code";
  const state = url.searchParams.get("state") ?? undefined;
  const scope = url.searchParams.get("scope") ?? "";

  if (responseType !== "code")
    return authErrorPage(c, "Unsupported response_type. Instagram supports response_type=code.");
  const validationError = clientValidationError(ctx.store, clientId, redirectUri);
  if (validationError) return authErrorPage(c, validationError);
  const scopes = scope
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (!scopes.includes("instagram_business_basic") && !scopes.includes("instagram_basic")) {
    return authErrorPage(c, "The instagram_business_basic or instagram_basic scope is required.");
  }
  const unknownScopes = scopes.filter((item) => !DEFAULT_INSTAGRAM_SCOPES.includes(item));
  if (unknownScopes.length) return authErrorPage(c, `Unsupported scope: ${unknownScopes[0]}`);

  const client = findClient(ctx.store, clientId)!;
  const users = getInstagramStore(ctx.store).users.all();
  if (!users.length) return authErrorPage(c, "No Instagram users are seeded.");
  return renderAuthorizePage(
    c,
    client.name,
    users.map((user) => ({ instagram_id: user.instagram_id, username: user.username, name: user.name })),
    {
      client_id: clientId!,
      redirect_uri: redirectUri!,
      scope: scopes.join(","),
      ...(state ? { state } : {}),
    },
  );
}

async function authorizeCallback(c: Context, ctx: InstagramRouteContext): Promise<Response> {
  const params = await readParams(c);
  const redirectUri = String(params.redirect_uri ?? "");
  const state = typeof params.state === "string" ? params.state : undefined;

  const cancelParams: Record<string, string> = {
    error: "access_denied",
    error_reason: "user_denied",
    error_description: "The user denied your request",
  };
  if (state) cancelParams.state = state;

  const validationError = clientValidationError(ctx.store, String(params.client_id ?? ""), redirectUri);
  if (validationError) return authErrorPage(c, validationError);
  if (params.cancel === "1" || params.cancel === "true") {
    return c.redirect(redirectWithParams(redirectUri, cancelParams), 302);
  }

  const user = getInstagramStore(ctx.store).users.findOneBy("instagram_id", String(params.user_id ?? ""));
  if (!user) return authErrorPage(c, "Choose a valid Instagram user.");

  const code = `IGCODE${randomBytes(24).toString("base64url")}`;
  getPendingCodes(ctx.store).set(code, {
    user_instagram_id: user.instagram_id,
    client_id: String(params.client_id),
    redirect_uri: redirectUri,
    scopes: String(params.scope ?? "instagram_business_basic")
      .split(/[\s,]+/)
      .map((item) => item.trim())
      .filter(Boolean),
    created_at: Date.now(),
  });

  const redirectParams: Record<string, string> = { code };
  if (state) redirectParams.state = state;
  return c.redirect(redirectWithParams(redirectUri, redirectParams, "#_"), 302);
}

async function tokenExchange(c: Context, ctx: InstagramRouteContext): Promise<Response> {
  const params = await readParams(c);
  const grantType = String(params.grant_type ?? "authorization_code");
  const clientId = typeof params.client_id === "string" ? params.client_id : undefined;
  const clientSecret = typeof params.client_secret === "string" ? params.client_secret : undefined;

  if (grantType === "client_credentials") {
    if (!validClientSecret(ctx.store, clientId, clientSecret)) {
      return oauthError(c, "Invalid client_id or client_secret");
    }
    return c.json({
      access_token: issueAppToken(clientId!, clientSecret!),
      token_type: "bearer",
    });
  }

  if (grantType !== "authorization_code") return oauthError(c, "Unsupported grant_type");
  if (!validClientSecret(ctx.store, clientId, clientSecret)) return oauthError(c, "Invalid client_id or client_secret");

  const code = typeof params.code === "string" ? params.code : "";
  const pending = getPendingCodes(ctx.store).get(code);
  if (!pending) return oauthError(c, "Matching code was not found or was already used");
  getPendingCodes(ctx.store).delete(code);
  if (pending.client_id !== clientId) return oauthError(c, "Matching code was not found or was already used");
  if (pending.redirect_uri !== String(params.redirect_uri ?? "")) {
    return oauthError(c, "Redirect_uri is not matched with the uri when requesting code.");
  }
  if (Date.now() - pending.created_at > 60 * 60 * 1000) {
    return oauthError(c, "Matching code was not found or was already used");
  }

  const user = getInstagramStore(ctx.store).users.findOneBy("instagram_id", pending.user_instagram_id);
  if (!user) return oauthError(c, "Matching code was not found or was already used");
  const token = issueUserToken(ctx.store, ctx.tokenMap, user, clientId!, pending.scopes);
  return c.json({
    data: [
      {
        access_token: token,
        user_id: user.instagram_id,
        permissions: pending.scopes.join(","),
      },
    ],
  });
}

async function exchangeLongLived(c: Context, ctx: InstagramRouteContext): Promise<Response> {
  const params = await readParams(c);
  if (params.grant_type !== "ig_exchange_token") return oauthError(c, "Unsupported grant_type");
  const token = typeof params.access_token === "string" ? params.access_token : "";
  const record = getAccessTokens(ctx.store).get(token);
  if (!record || record.type !== "user" || record.expires_at <= Date.now()) {
    return oauthError(c, "Invalid OAuth access token.");
  }
  if (
    !validClientSecret(
      ctx.store,
      record.client_id,
      typeof params.client_secret === "string" ? params.client_secret : undefined,
    )
  ) {
    return oauthError(c, "Invalid client_secret");
  }
  const user = getInstagramStore(ctx.store).users.findOneBy("instagram_id", record.user_instagram_id);
  if (!user) return oauthError(c, "Invalid OAuth access token.");
  const longToken = issueUserToken(ctx.store, ctx.tokenMap, user, record.client_id, record.scopes, { longLived: true });
  return c.json({
    access_token: longToken,
    token_type: "bearer",
    expires_in: 5184000,
  });
}

async function refreshLongLived(c: Context, ctx: InstagramRouteContext): Promise<Response> {
  const params = await readParams(c);
  if (params.grant_type !== "ig_refresh_token") return oauthError(c, "Unsupported grant_type");
  const token = typeof params.access_token === "string" ? params.access_token : "";
  const tokens = getAccessTokens(ctx.store);
  const record = tokens.get(token);
  if (!record || record.type !== "user" || !record.long_lived || record.expires_at <= Date.now()) {
    return oauthError(c, "Invalid OAuth access token.");
  }
  if (Date.now() - record.issued_at < 24 * 60 * 60 * 1000) {
    return oauthError(c, "Access token is not eligible for refresh yet.");
  }
  const user = getInstagramStore(ctx.store).users.findOneBy("instagram_id", record.user_instagram_id);
  if (!user) return oauthError(c, "Invalid OAuth access token.");
  const refreshed = issueUserToken(ctx.store, ctx.tokenMap, user, record.client_id, record.scopes, { longLived: true });
  tokens.delete(token);
  ctx.tokenMap?.delete(token);
  return c.json({
    access_token: refreshed,
    token_type: "bearer",
    expires_in: 5184000,
  });
}

async function debugToken(c: Context, ctx: InstagramRouteContext): Promise<Response> {
  const params = await readParams(c);
  const inputToken = typeof params.input_token === "string" ? params.input_token : "";
  if (!inputToken) return oauthError(c, "input_token is required");

  const appTokenParts = inputToken.split("|");
  const appClient =
    appTokenParts.length === 3
      ? getInstagramStore(ctx.store).oauthClients.findOneBy("client_id", appTokenParts[1])
      : undefined;

  if (appClient && constantTimeSecretEqual(appClient.client_secret, appTokenParts[2])) {
    return c.json({
      data: {
        type: "APP",
        application: appClient.name,
        application_id: appClient.client_id,
        data_access_expires_at: 0,
        expires_at: 0,
        is_valid: true,
        issued_at: 0,
        scopes: [],
      },
    });
  }

  const record = getAccessTokens(ctx.store).get(inputToken);
  if (!record) {
    return c.json({
      data: {
        type: "USER",
        application: "",
        data_access_expires_at: 0,
        expires_at: 0,
        is_valid: false,
        issued_at: 0,
        scopes: [],
        user_id: "0",
      },
    });
  }
  const client = findClient(ctx.store, record.client_id);
  return c.json({
    data: {
      type: "USER",
      application: client?.name ?? "Instagram app",
      application_id: record.client_id,
      data_access_expires_at: Math.floor(record.expires_at / 1000),
      expires_at: Math.floor(record.expires_at / 1000),
      is_valid: record.expires_at > Date.now(),
      issued_at: Math.floor(record.issued_at / 1000),
      scopes: record.scopes,
      user_id: record.user_instagram_id,
    },
  });
}

export function oauthRoutes(ctx: InstagramRouteContext): void {
  const { app } = ctx;
  app.get("/oauth/authorize", (c) => authorize(c, ctx));
  app.post("/oauth/authorize/callback", (c) => authorizeCallback(c, ctx));
  app.post("/oauth/access_token", (c) => tokenExchange(c, ctx));
  app.get("/oauth/access_token", (c) => tokenExchange(c, ctx));
  app.post("/v1.0/oauth/access_token", (c) => tokenExchange(c, ctx));
  app.get("/v1.0/oauth/access_token", (c) => tokenExchange(c, ctx));
  app.post("/v27.0/oauth/access_token", (c) => tokenExchange(c, ctx));
  app.get("/v27.0/oauth/access_token", (c) => tokenExchange(c, ctx));
  app.get("/access_token", (c) => exchangeLongLived(c, ctx));
  app.get("/v1.0/access_token", (c) => exchangeLongLived(c, ctx));
  app.get("/v27.0/access_token", (c) => exchangeLongLived(c, ctx));
  app.get("/refresh_access_token", (c) => refreshLongLived(c, ctx));
  app.get("/v1.0/refresh_access_token", (c) => refreshLongLived(c, ctx));
  app.get("/v27.0/refresh_access_token", (c) => refreshLongLived(c, ctx));
  app.get("/debug_token", (c) => debugToken(c, ctx));
  app.get("/v1.0/debug_token", (c) => debugToken(c, ctx));
  app.get("/v27.0/debug_token", (c) => debugToken(c, ctx));
}
