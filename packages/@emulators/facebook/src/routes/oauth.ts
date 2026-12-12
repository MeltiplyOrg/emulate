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
import { DEFAULT_FACEBOOK_SCOPES, metaError, readParams, splitCommaList } from "../helpers.js";
import { getAccessTokens, getPendingCodes, getFacebookStore } from "../store.js";

export interface FacebookRouteContext {
  app: Hono<AppEnv>;
  store: Store;
  baseUrl: string;
  tokenMap?: TokenMap;
}

const VERSIONS = ["", "/v27.0", "/v26.0", "/v25.0", "/v24.0", "/v23.0", "/v22.0", "/v21.0"];

function oauthError(c: Context, message: string, status = 400): Response {
  return metaError(c, status, message, { type: "OAuthException", code: status === 401 ? 190 : 100 });
}

function findClient(store: Store, clientId: string | undefined) {
  if (!clientId) return undefined;
  return getFacebookStore(store).oauthClients.findOneBy("client_id", clientId);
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
  return c.html(renderErrorPage("Facebook authorization error", message, "facebook"), 400);
}

function authorizationResponseUrl(
  redirectUri: string,
  values: Record<string, string>,
  mode: "query" | "fragment",
): string {
  const url = new URL(redirectUri);
  if (mode === "query") {
    for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
    return url.toString();
  }
  const fragment = new URLSearchParams(values).toString();
  return `${url.toString()}#${fragment}`;
}

interface ResponseTypeOptions {
  code: boolean;
  token: boolean;
  grantedScopes: boolean;
}

function parseResponseType(value: string | null): ResponseTypeOptions | null {
  if (!value) return { code: true, token: false, grantedScopes: false };
  const parts = splitCommaList(value.replace(/\+/g, " "));
  const valid = new Set(["code", "token", "granted_scopes"]);
  if (!parts.length || parts.some((part) => !valid.has(part))) return null;
  return {
    code: parts.includes("code"),
    token: parts.includes("token"),
    grantedScopes: parts.includes("granted_scopes"),
  };
}

function renderAuthorizePage(
  c: Context,
  clientName: string,
  users: Array<{ facebook_id: string; name: string; email: string | null }>,
  fields: Record<string, string>,
  scopes: string[],
): Response {
  const action = `${new URL(c.req.url).origin}/dialog/oauth/callback`;
  const buttons = users
    .map((user) =>
      renderUserButton({
        formAction: action,
        hiddenFields: { ...fields, user_id: user.facebook_id },
        letter: user.name.charAt(0).toUpperCase(),
        login: user.name,
        name: user.email ?? user.facebook_id,
      }),
    )
    .join("");

  const cancel = `<form class="user-form" method="post" action="${escapeHtml(action)}">
${Object.entries({ ...fields, cancel: "1" })
  .map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}"/>`)
  .join("")}
<button type="submit" class="user-btn"><span class="avatar">×</span><span class="user-text"><span class="user-login">Cancel</span><span class="user-meta">Deny this authorization request</span></span></button>
</form>`;

  const body = `<div class="org-row"><span class="org-icon">${escapeHtml(clientName.charAt(0).toUpperCase())}</span><div><div class="org-name">${escapeHtml(clientName)}</div><div class="email">is requesting access to a Facebook profile</div></div></div>
${buttons}${cancel}
<div class="info-text">Requested permissions: ${escapeHtml(scopes.join(", ") || "public_profile")}. Choose a local seeded profile. No real Facebook account is contacted.</div>`;
  return c.html(
    renderCardPage(
      "Log in with Facebook",
      "Authorize this application to use a local Facebook profile",
      body,
      "facebook",
    ),
  );
}

async function authorize(c: Context, ctx: FacebookRouteContext): Promise<Response> {
  const url = new URL(c.req.url);
  const clientId = url.searchParams.get("client_id") ?? undefined;
  const redirectUri = url.searchParams.get("redirect_uri") ?? undefined;
  const responseTypeRaw = url.searchParams.get("response_type");
  const responseType = parseResponseType(responseTypeRaw);
  const state = url.searchParams.get("state") ?? undefined;
  const scope = url.searchParams.get("scope") ?? "public_profile";

  if (!responseType || (!responseType.code && !responseType.token)) {
    return authErrorPage(
      c,
      "Unsupported response_type. Use code, token, code token, or a combination with granted_scopes.",
    );
  }
  const validationError = clientValidationError(ctx.store, clientId, redirectUri);
  if (validationError) return authErrorPage(c, validationError);
  const scopes = splitCommaList(scope);
  const unknownScopes = scopes.filter((item) => !DEFAULT_FACEBOOK_SCOPES.includes(item));
  if (unknownScopes.length) return authErrorPage(c, `Unsupported scope: ${unknownScopes[0]}`);
  if (!scopes.includes("public_profile")) scopes.unshift("public_profile");

  const client = findClient(ctx.store, clientId)!;
  const users = getFacebookStore(ctx.store).users.all();
  if (!users.length) return authErrorPage(c, "No Facebook users are seeded.");
  return renderAuthorizePage(
    c,
    client.name,
    users.map((user) => ({ facebook_id: user.facebook_id, name: user.name, email: user.email })),
    {
      client_id: clientId!,
      redirect_uri: redirectUri!,
      response_type: responseTypeRaw ?? "code",
      scope: scopes.join(","),
      ...(state ? { state } : {}),
    },
    scopes,
  );
}

async function authorizeCallback(c: Context, ctx: FacebookRouteContext): Promise<Response> {
  const params = await readParams(c);
  const redirectUri = String(params.redirect_uri ?? "");
  const state = typeof params.state === "string" ? params.state : undefined;

  const cancelValues: Record<string, string> = {
    error_reason: "user_denied",
    error: "access_denied",
    error_description: "Permissions error.",
  };
  if (state) cancelValues.state = state;
  if (params.cancel === "1" || params.cancel === "true") {
    return c.redirect(authorizationResponseUrl(redirectUri, cancelValues, "query"), 302);
  }

  const validationError = clientValidationError(ctx.store, String(params.client_id ?? ""), redirectUri);
  if (validationError) return authErrorPage(c, validationError);
  const responseType = parseResponseType(typeof params.response_type === "string" ? params.response_type : "code");
  if (!responseType) return authErrorPage(c, "Unsupported response_type.");
  const user = getFacebookStore(ctx.store).users.findOneBy("facebook_id", String(params.user_id ?? ""));
  if (!user) return authErrorPage(c, "Choose a valid Facebook user.");
  const scopes = splitCommaList(String(params.scope ?? "public_profile"));
  const clientId = String(params.client_id);

  const values: Record<string, string> = {};
  if (responseType.code) {
    const code = `FBCODE${randomBytes(24).toString("base64url")}`;
    getPendingCodes(ctx.store).set(code, {
      user_facebook_id: user.facebook_id,
      client_id: clientId,
      redirect_uri: redirectUri,
      scopes,
      created_at: Date.now(),
      long_lived: false,
    });
    values.code = code;
  }
  if (responseType.token) {
    values.access_token = issueUserToken(ctx.store, ctx.tokenMap, user, clientId, scopes);
    values.expires_in = "3600";
  }
  if (responseType.grantedScopes) values.granted_scopes = scopes.join(",");
  if (state) values.state = state;

  return c.redirect(authorizationResponseUrl(redirectUri, values, responseType.token ? "fragment" : "query"), 302);
}

async function tokenExchange(c: Context, ctx: FacebookRouteContext): Promise<Response> {
  const params = await readParams(c);
  const clientId = typeof params.client_id === "string" ? params.client_id : undefined;
  const clientSecret = typeof params.client_secret === "string" ? params.client_secret : undefined;
  const grantType =
    typeof params.grant_type === "string" ? params.grant_type : params.code ? "authorization_code" : undefined;

  if (grantType === "client_credentials") {
    if (!validClientSecret(ctx.store, clientId, clientSecret))
      return oauthError(c, "Invalid client_id or client_secret", 401);
    return c.json({
      access_token: issueAppToken(clientId!, clientSecret!),
      token_type: "bearer",
    });
  }

  if (grantType === "fb_exchange_token") {
    const inputToken = typeof params.fb_exchange_token === "string" ? params.fb_exchange_token : "";
    const record = getAccessTokens(ctx.store).get(inputToken);
    if (!record || record.type !== "user" || record.expires_at <= Date.now())
      return oauthError(c, "Invalid OAuth access token.", 401);
    if (!validClientSecret(ctx.store, clientId ?? record.client_id, clientSecret))
      return oauthError(c, "Invalid client_id or client_secret", 401);
    if ((clientId ?? record.client_id) !== record.client_id)
      return oauthError(c, "Invalid client_id or client_secret", 401);
    const user = getFacebookStore(ctx.store).users.findOneBy("facebook_id", record.user_facebook_id ?? "");
    if (!user) return oauthError(c, "Invalid OAuth access token.", 401);
    const token = issueUserToken(ctx.store, ctx.tokenMap, user, record.client_id, record.scopes, { longLived: true });
    return c.json({ access_token: token, token_type: "bearer", expires_in: 5184000 });
  }

  if (!params.code) return oauthError(c, "code is required");
  const code = String(params.code);
  const pending = getPendingCodes(ctx.store).get(code);
  if (!pending) return oauthError(c, "Invalid verification code format.", 400);
  getPendingCodes(ctx.store).delete(code);
  if (pending.client_id !== clientId) return oauthError(c, "Invalid verification code format.", 400);
  if (!pending.long_lived && !validClientSecret(ctx.store, clientId, clientSecret)) {
    return oauthError(c, "Invalid client_id or client_secret", 401);
  }
  if (pending.redirect_uri !== String(params.redirect_uri ?? "")) {
    return oauthError(c, "redirect_uri is not identical to the one used when requesting the authorization code", 400);
  }
  if (Date.now() - pending.created_at > 60 * 60 * 1000) return oauthError(c, "Invalid verification code format.", 400);

  const user = getFacebookStore(ctx.store).users.findOneBy("facebook_id", pending.user_facebook_id);
  if (!user) return oauthError(c, "Invalid verification code format.", 400);
  const machineId = typeof params.machine_id === "string" && params.machine_id ? params.machine_id : pending.machine_id;
  const token = issueUserToken(ctx.store, ctx.tokenMap, user, pending.client_id, pending.scopes, {
    longLived: pending.long_lived,
    machineId,
  });
  const response: Record<string, unknown> = {
    access_token: token,
    token_type: "bearer",
    expires_in: pending.long_lived ? 5184000 : 3600,
  };
  if (machineId) response.machine_id = machineId;
  return c.json(response);
}

async function clientCode(c: Context, ctx: FacebookRouteContext): Promise<Response> {
  const params = await readParams(c);
  const clientId = typeof params.client_id === "string" ? params.client_id : undefined;
  const clientSecret = typeof params.client_secret === "string" ? params.client_secret : undefined;
  const redirectUri = typeof params.redirect_uri === "string" ? params.redirect_uri : undefined;
  const token = typeof params.access_token === "string" ? params.access_token : "";
  const validationError = clientValidationError(ctx.store, clientId, redirectUri);
  if (validationError) return oauthError(c, validationError);
  if (!validClientSecret(ctx.store, clientId, clientSecret))
    return oauthError(c, "Invalid client_id or client_secret", 401);
  const record = getAccessTokens(ctx.store).get(token);
  if (
    !record ||
    record.type !== "user" ||
    record.client_id !== clientId ||
    !record.long_lived ||
    record.expires_at <= Date.now()
  ) {
    return oauthError(c, "A valid long-lived user access token is required.", 401);
  }
  const code = `FBCODE${randomBytes(24).toString("base64url")}`;
  const machineId = `emu-${randomBytes(8).toString("hex")}`;
  getPendingCodes(ctx.store).set(code, {
    user_facebook_id: record.user_facebook_id!,
    client_id: record.client_id,
    redirect_uri: redirectUri!,
    scopes: record.scopes,
    created_at: Date.now(),
    long_lived: true,
    machine_id: machineId,
  });
  return c.json({ code, machine_id: machineId });
}

async function debugToken(c: Context, ctx: FacebookRouteContext): Promise<Response> {
  const params = await readParams(c);
  const inputToken = typeof params.input_token === "string" ? params.input_token : "";
  if (!inputToken) return oauthError(c, "input_token is required");

  const appToken = inputToken.split("|");
  const appClient = appToken.length === 2 ? findClient(ctx.store, appToken[0]) : undefined;
  if (appClient && constantTimeSecretEqual(appClient.client_secret, appToken[1])) {
    return c.json({
      data: {
        app_id: appClient.client_id,
        type: "APP",
        application: appClient.name,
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
        app_id: "",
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
  const dataAccessExpires =
    record.type === "user" ? Math.floor((record.issued_at + 90 * 24 * 60 * 60 * 1000) / 1000) : 0;
  return c.json({
    data: {
      app_id: record.client_id,
      type: record.type.toUpperCase(),
      application: client?.name ?? "Facebook app",
      data_access_expires_at: dataAccessExpires,
      expires_at: record.expires_at === Number.MAX_SAFE_INTEGER ? 0 : Math.floor(record.expires_at / 1000),
      is_valid: record.expires_at > Date.now(),
      issued_at: Math.floor(record.issued_at / 1000),
      scopes: record.scopes,
      ...(record.user_facebook_id ? { user_id: record.user_facebook_id } : {}),
      ...(record.page_id ? { page_id: record.page_id } : {}),
      granular_scopes: record.scopes.map((scope) => ({
        scope,
        target_ids: record.page_id ? [record.page_id] : undefined,
      })),
    },
  });
}

export function oauthRoutes(ctx: FacebookRouteContext): void {
  const { app } = ctx;
  for (const version of VERSIONS) {
    app.get(`${version}/dialog/oauth`, (c) => authorize(c, ctx));
    app.get(`${version}/oauth/access_token`, (c) => tokenExchange(c, ctx));
    app.post(`${version}/oauth/access_token`, (c) => tokenExchange(c, ctx));
    app.get(`${version}/oauth/client_code`, (c) => clientCode(c, ctx));
    app.post(`${version}/oauth/client_code`, (c) => clientCode(c, ctx));
    app.get(`${version}/debug_token`, (c) => debugToken(c, ctx));
    app.post(`${version}/debug_token`, (c) => debugToken(c, ctx));
  }
  app.get("/oauth/authorize", (c) => authorize(c, ctx));
  app.post("/dialog/oauth/callback", (c) => authorizeCallback(c, ctx));
  app.post("/oauth/authorize/callback", (c) => authorizeCallback(c, ctx));
}
