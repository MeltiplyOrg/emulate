import { SignJWT, exportJWK, generateKeyPair } from "jose";
import type { Context, Hono, AppEnv, Store, TokenMap, WebhookDispatcher } from "@emulators/core";
import {
  constantTimeSecretEqual,
  escapeHtml,
  matchesRedirectUri,
  renderCardPage,
  renderErrorPage,
  renderUserButton,
} from "@emulators/core";
import {
  DEFAULT_YOUTUBE_SCOPES,
  issueYouTubeToken,
  normalizeScopes,
  resolveYouTubeAuth,
  revokeYouTubeToken,
  useYouTubeRefreshToken,
  YOUTUBE_SCOPES,
} from "../auth.js";
import { oauthError, randomToken, readParams, sha256Base64Url } from "../helpers.js";
import { getPendingCodes, getYouTubeStore } from "../store.js";

export interface YouTubeRouteContext {
  app: Hono<AppEnv>;
  store: Store;
  baseUrl: string;
  webhooks: WebhookDispatcher;
  tokenMap?: TokenMap;
}

function findClient(store: Store, clientId: string | undefined) {
  return clientId ? getYouTubeStore(store).oauthClients.findOneBy("client_id", clientId) : undefined;
}

function validClientSecret(store: Store, clientId: string | undefined, clientSecret: string | undefined): boolean {
  const client = findClient(store, clientId);
  return Boolean(client && clientSecret && constantTimeSecretEqual(client.client_secret, clientSecret));
}

function splitScopes(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/\s+/)
        .map((scope) => scope.trim())
        .filter(Boolean),
    ),
  ];
}

const OPENID_SCOPE = "openid";
const PROFILE_SCOPES = ["profile", "https://www.googleapis.com/auth/userinfo.profile"];
const EMAIL_SCOPES = ["email", "https://www.googleapis.com/auth/userinfo.email"];
const GOOGLE_IDENTITY_SCOPES = [OPENID_SCOPE, ...PROFILE_SCOPES, ...EMAIL_SCOPES];
const keyPairPromise = generateKeyPair("RS256");
const KID = randomToken("emulate-youtube-google-key");

function hasAnyScope(scopes: string[], accepted: string[]): boolean {
  return accepted.some((scope) => scopes.includes(scope));
}

async function createIdToken(
  user: { subject: string; email: string; name: string },
  clientId: string,
  scopes: string[],
  nonce: string | undefined,
  issuer: string,
): Promise<string> {
  const { privateKey } = await keyPairPromise;
  return new SignJWT({
    sub: user.subject,
    ...(hasAnyScope(scopes, EMAIL_SCOPES) ? { email: user.email, email_verified: true } : {}),
    ...(hasAnyScope(scopes, PROFILE_SCOPES) ? { name: user.name } : {}),
    ...(nonce ? { nonce } : {}),
  })
    .setProtectedHeader({ alg: "RS256", kid: KID, typ: "JWT" })
    .setIssuer(issuer)
    .setAudience(clientId)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(privateKey);
}

function authErrorPage(c: Context, message: string): Response {
  return c.html(renderErrorPage("YouTube authorization error", message, "google"), 400);
}

function redirectWith(redirectUri: string, values: Record<string, string>): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
  return url.toString();
}

function validateClient(store: Store, clientId: string | undefined, redirectUri: string | undefined): string | null {
  const client = findClient(store, clientId);
  if (!client) return "Invalid client_id";
  if (!redirectUri) return "Missing redirect_uri";
  if (!matchesRedirectUri(redirectUri, client.redirect_uris))
    return "Redirect URI does not match the registered callback";
  return null;
}

async function authorize(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const url = new URL(c.req.url);
  const clientId = url.searchParams.get("client_id") ?? undefined;
  const redirectUri = url.searchParams.get("redirect_uri") ?? undefined;
  const responseType = url.searchParams.get("response_type") ?? "code";
  const state = url.searchParams.get("state") ?? undefined;
  const scope = url.searchParams.get("scope") ?? YOUTUBE_SCOPES.readonly;
  if (responseType !== "code") return authErrorPage(c, "YouTube OAuth requires response_type=code.");
  const requestedScopes = normalizeScopes(splitScopes(scope));
  const unsupportedScope = requestedScopes.find(
    (requested) =>
      !DEFAULT_YOUTUBE_SCOPES.includes(requested as (typeof DEFAULT_YOUTUBE_SCOPES)[number]) &&
      !GOOGLE_IDENTITY_SCOPES.includes(requested),
  );
  if (unsupportedScope) return authErrorPage(c, `Unsupported scope: ${unsupportedScope}`);
  if (!["online", "offline"].includes(url.searchParams.get("access_type") ?? "online"))
    return authErrorPage(c, "access_type must be online or offline.");
  const invalid = validateClient(ctx.store, clientId, redirectUri);
  if (invalid) return authErrorPage(c, invalid);
  const client = findClient(ctx.store, clientId)!;
  const users = getYouTubeStore(ctx.store).users.all();
  if (!users.length) return authErrorPage(c, "No YouTube users are seeded.");
  const fields: Record<string, string> = {
    client_id: clientId!,
    redirect_uri: redirectUri!,
    response_type: "code",
    scope: requestedScopes.join(" "),
    ...(state ? { state } : {}),
  };
  for (const key of [
    "code_challenge",
    "code_challenge_method",
    "access_type",
    "prompt",
    "include_granted_scopes",
    "login_hint",
    "nonce",
  ]) {
    const value = url.searchParams.get(key);
    if (value) fields[key] = value;
  }
  const buttons = users
    .map((user) =>
      renderUserButton({
        formAction: `/o/oauth2/v2/auth/callback`,
        hiddenFields: { ...fields, email: user.email },
        letter: user.name.charAt(0).toUpperCase(),
        login: user.name,
        name: user.email,
      }),
    )
    .join("");
  const cancel = `<form class="user-form" method="post" action="${escapeHtml(`/o/oauth2/v2/auth/callback`)}">
${Object.entries({ ...fields, cancel: "1" })
  .map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}"/>`)
  .join("")}
<button type="submit" class="user-btn"><span class="avatar">×</span><span class="user-text"><span class="user-login">Cancel</span><span class="user-meta">Deny this authorization request</span></span></button>
</form>`;
  return c.html(
    renderCardPage(
      "Sign in with Google",
      "Authorize this application to use a local YouTube channel",
      `<div class="org-row"><span class="org-icon">${escapeHtml(client.name.charAt(0).toUpperCase())}</span><div><div class="org-name">${escapeHtml(client.name)}</div><div class="email">is requesting YouTube access</div></div></div>${buttons}${cancel}<div class="info-text">Requested scopes: ${escapeHtml(fields.scope)}. Choose a local seeded user. No real Google account is contacted.</div>`,
      "google",
    ),
  );
}

async function authorizeCallback(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const params = await readParams(c);
  const redirectUri = String(params.redirect_uri ?? "");
  const state = typeof params.state === "string" ? params.state : undefined;
  const invalid = validateClient(ctx.store, String(params.client_id ?? ""), redirectUri);
  if (invalid) return authErrorPage(c, invalid);
  if (params.cancel === "1" || params.cancel === "true") {
    return c.redirect(
      redirectWith(redirectUri, {
        error: "access_denied",
        error_description: "The user denied the authorization request.",
        ...(state ? { state } : {}),
      }),
      302,
    );
  }
  const user = getYouTubeStore(ctx.store).users.findOneBy("email", String(params.email ?? ""));
  if (!user) return authErrorPage(c, "Choose a valid YouTube user.");
  const scopes = splitScopes(String(params.scope ?? YOUTUBE_SCOPES.readonly));
  const code = randomToken("youtube_code");
  getPendingCodes(ctx.store).set(code, {
    subject: user.subject,
    channel_id: user.channel_id,
    client_id: String(params.client_id),
    redirect_uri: redirectUri,
    scopes,
    created_at: Date.now(),
    code_challenge: typeof params.code_challenge === "string" ? params.code_challenge : undefined,
    code_challenge_method: typeof params.code_challenge_method === "string" ? params.code_challenge_method : undefined,
    access_type: typeof params.access_type === "string" ? params.access_type : undefined,
    nonce: typeof params.nonce === "string" ? params.nonce : undefined,
  });
  return c.redirect(
    redirectWith(redirectUri, {
      code,
      scope: scopes.join(" "),
      ...(state ? { state } : {}),
    }),
    302,
  );
}

async function tokenExchange(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const params = await readParams(c);
  const clientId = typeof params.client_id === "string" ? params.client_id : undefined;
  const clientSecret = typeof params.client_secret === "string" ? params.client_secret : undefined;
  const grantType = typeof params.grant_type === "string" ? params.grant_type : undefined;
  if (!validClientSecret(ctx.store, clientId, clientSecret))
    return oauthError(c, "invalid_client", "Invalid client credentials", 401);

  if (grantType === "authorization_code") {
    const code = typeof params.code === "string" ? params.code : "";
    const pending = getPendingCodes(ctx.store).get(code);
    if (!pending) return oauthError(c, "invalid_grant", "Invalid authorization code");
    getPendingCodes(ctx.store).delete(code);
    if (
      pending.client_id !== clientId ||
      pending.redirect_uri !== params.redirect_uri ||
      Date.now() - pending.created_at > 60 * 60 * 1000
    ) {
      return oauthError(c, "invalid_grant", "Authorization code is expired or does not match the original request");
    }
    if (pending.code_challenge) {
      const verifier = typeof params.code_verifier === "string" ? params.code_verifier : "";
      const challenge = (pending.code_challenge_method ?? "plain") === "S256" ? sha256Base64Url(verifier) : verifier;
      if (!verifier || challenge !== pending.code_challenge)
        return oauthError(c, "invalid_grant", "PKCE code_verifier does not match");
    }
    const user = getYouTubeStore(ctx.store).users.findOneBy("subject", pending.subject);
    if (!user) return oauthError(c, "invalid_grant", "Authorization code user no longer exists");
    const issued = issueYouTubeToken(ctx.store, ctx.tokenMap, user, clientId!, pending.scopes, {
      includeRefreshToken: pending.access_type === "offline",
    });
    return c.json({
      access_token: issued.accessToken,
      expires_in: 3600,
      ...(issued.refreshToken ? { refresh_token: issued.refreshToken } : {}),
      ...(issued.record.scopes.includes(OPENID_SCOPE)
        ? { id_token: await createIdToken(user, clientId!, issued.record.scopes, pending.nonce, ctx.baseUrl) }
        : {}),
      scope: issued.record.scopes.join(" "),
      token_type: "Bearer",
    });
  }

  if (grantType === "refresh_token") {
    const refreshed = useYouTubeRefreshToken(
      ctx.store,
      ctx.tokenMap,
      typeof params.refresh_token === "string" ? params.refresh_token : "",
      clientId,
    );
    if (!refreshed) return oauthError(c, "invalid_grant", "Refresh token is invalid or expired", 401);
    return c.json({
      access_token: refreshed.accessToken,
      expires_in: 3600,
      scope: refreshed.record.scopes.join(" "),
      token_type: "Bearer",
    });
  }

  return oauthError(c, "unsupported_grant_type", "Use authorization_code or refresh_token");
}

function oauthBaseUrl(ctx: YouTubeRouteContext): string {
  return ctx.baseUrl.replace(/\/+$/, "");
}

async function userInfo(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = resolveYouTubeAuth(c, ctx.store);
  if (!auth?.user) return oauthError(c, "invalid_token", "The access token is invalid or expired", 401);
  return c.json({
    sub: auth.user.subject,
    ...(hasAnyScope(auth.scopes, EMAIL_SCOPES) ? { email: auth.user.email, email_verified: true } : {}),
    ...(hasAnyScope(auth.scopes, PROFILE_SCOPES) ? { name: auth.user.name } : {}),
  });
}

async function userInfoV2(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const auth = resolveYouTubeAuth(c, ctx.store);
  if (!auth?.user) return oauthError(c, "invalid_token", "The access token is invalid or expired", 401);
  return c.json({
    id: auth.user.subject,
    ...(hasAnyScope(auth.scopes, EMAIL_SCOPES) ? { email: auth.user.email, verified_email: true } : {}),
    ...(hasAnyScope(auth.scopes, PROFILE_SCOPES) ? { name: auth.user.name, picture: "" } : {}),
  });
}

async function tokenInfo(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const params = ["POST", "PUT", "PATCH"].includes(c.req.method) ? await readParams(c) : {};
  const bodyToken = typeof params.access_token === "string" ? params.access_token : undefined;
  const auth = resolveYouTubeAuth(c, ctx.store, bodyToken);
  if (!auth?.user || !auth.record) return oauthError(c, "invalid_token", "The access token is invalid or expired", 400);
  const expiresIn = Math.max(0, Math.floor((auth.record.expires_at - Date.now()) / 1000));
  return c.json({
    iss: ctx.baseUrl,
    sub: auth.user.subject,
    azp: auth.record.client_id,
    aud: auth.record.client_id,
    scope: auth.record.scopes.join(" "),
    exp: String(Math.floor(auth.record.expires_at / 1000)),
    expires_in: expiresIn,
    access_type: auth.record.refresh_token ? "offline" : "online",
    ...(hasAnyScope(auth.record.scopes, EMAIL_SCOPES) ? { email: auth.user.email, email_verified: "true" } : {}),
  });
}

async function revoke(c: Context, ctx: YouTubeRouteContext): Promise<Response> {
  const params = await readParams(c);
  const token = typeof params.token === "string" ? params.token : (c.req.query("token") ?? "");
  if (!token) return oauthError(c, "invalid_request", "token is required");
  revokeYouTubeToken(ctx.store, token);
  return c.body(null, 200);
}

export function oauthRoutes(ctx: YouTubeRouteContext): void {
  const { app } = ctx;
  app.get("/.well-known/openid-configuration", (c) =>
    c.json({
      issuer: ctx.baseUrl,
      authorization_endpoint: `${oauthBaseUrl(ctx)}/o/oauth2/v2/auth`,
      token_endpoint: `${oauthBaseUrl(ctx)}/oauth2/token`,
      userinfo_endpoint: `${oauthBaseUrl(ctx)}/oauth2/v3/userinfo`,
      revocation_endpoint: `${oauthBaseUrl(ctx)}/oauth2/revoke`,
      jwks_uri: `${oauthBaseUrl(ctx)}/oauth2/v3/certs`,
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      scopes_supported: GOOGLE_IDENTITY_SCOPES,
      token_endpoint_auth_methods_supported: ["client_secret_post"],
      claims_supported: ["sub", "email", "email_verified", "name"],
      code_challenge_methods_supported: ["plain", "S256"],
    }),
  );
  app.get("/oauth2/v3/certs", async (c) => {
    const { publicKey } = await keyPairPromise;
    const jwk = await exportJWK(publicKey);
    return c.json({ keys: [{ ...jwk, kid: KID, use: "sig", alg: "RS256" }] });
  });
  app.get("/o/oauth2/auth", (c) => authorize(c, ctx));
  app.get("/o/oauth2/v2/auth", (c) => authorize(c, ctx));
  app.post("/o/oauth2/v2/auth/callback", (c) => authorizeCallback(c, ctx));
  app.post("/oauth2/v4/token", (c) => tokenExchange(c, ctx));
  app.get("/oauth2/v3/userinfo", (c) => userInfo(c, ctx));
  app.post("/oauth2/v3/userinfo", (c) => userInfo(c, ctx));
  app.get("/oauth2/v2/userinfo", (c) => userInfoV2(c, ctx));
  app.post("/oauth2/v2/userinfo", (c) => userInfoV2(c, ctx));
  app.get("/userinfo/v2/me", (c) => userInfoV2(c, ctx));
  app.post("/tokeninfo", (c) => tokenInfo(c, ctx));
  app.get("/tokeninfo", (c) => tokenInfo(c, ctx));
  app.post("/oauth2/v3/tokeninfo", (c) => tokenInfo(c, ctx));
  app.get("/oauth2/v3/tokeninfo", (c) => tokenInfo(c, ctx));
  app.post("/oauth2/token", (c) => tokenExchange(c, ctx));
  app.post("/token", (c) => tokenExchange(c, ctx));
  app.post("/oauth2/revoke", (c) => revoke(c, ctx));
  app.get("/oauth2/revoke", (c) => revoke(c, ctx));
}
