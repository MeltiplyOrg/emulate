import { createHash, randomBytes } from "crypto";
import {
  bodyStr,
  callbackRegistrationError,
  constantTimeSecretEqual,
  escapeHtml,
  matchesRedirectUri,
  renderCardPage,
  renderErrorPage,
  renderUserButton,
  type RouteContext,
  type Store,
} from "@emulators/core";
import { getXStore } from "../store.js";
import { normalizeScopes, randomToken, unauthorized } from "../helpers.js";

const SERVICE_LABEL = "X";
const PENDING_TTL_MS = 10 * 60 * 1000;

type PendingCode = {
  userId: string;
  scope: string;
  redirectUri: string;
  clientId: string;
  codeChallenge: string | null;
  codeChallengeMethod: string | null;
  createdAt: number;
};

type PendingOAuth1Request = {
  requestSecret: string;
  callback: string;
  consumerKey: string;
  createdAt: number;
};

function pendingCodes(store: Store): Map<string, PendingCode> {
  let value = store.getData<Map<string, PendingCode>>("x.oauth.pending_codes");
  if (!value) {
    value = new Map();
    store.setData("x.oauth.pending_codes", value);
  }
  return value;
}

function pendingOAuth1(store: Store): Map<string, PendingOAuth1Request> {
  let value = store.getData<Map<string, PendingOAuth1Request>>("x.oauth1.pending");
  if (!value) {
    value = new Map();
    store.setData("x.oauth1.pending", value);
  }
  return value;
}

function expired(createdAt: number): boolean {
  return Date.now() - createdAt > PENDING_TTL_MS;
}

function parseOAuthAuthorizationParams(header: string | undefined): Record<string, string> {
  if (!header || !/^OAuth\s+/i.test(header)) return {};
  const out: Record<string, string> = {};
  for (const match of header.matchAll(/(oauth_[A-Za-z0-9_]+)="([^"]*)"/g)) {
    try {
      out[match[1]] = decodeURIComponent(match[2]);
    } catch {
      out[match[1]] = match[2];
    }
  }
  return out;
}

function parseBasic(header: string | undefined): { clientId: string; clientSecret: string } | null {
  if (!header || !/^Basic\s+/i.test(header)) return null;
  const decoded = Buffer.from(header.replace(/^Basic\s+/i, ""), "base64").toString();
  const index = decoded.indexOf(":");
  if (index < 0) return null;
  return { clientId: decoded.slice(0, index), clientSecret: decoded.slice(index + 1) };
}

function validateClient(
  store: Store,
  clientId: string,
  clientSecret: string | undefined,
  secretRequired: boolean,
): boolean {
  const xs = getXStore(store);
  const configured = xs.oauthClients.all();
  if (configured.length === 0) return true;
  const client = xs.oauthClients.findOneBy("client_id", clientId);
  if (!client) return false;
  if (!client.client_secret) return true;
  if (!secretRequired && !clientSecret) return true;
  return constantTimeSecretEqual(clientSecret ?? "", client.client_secret);
}

function issueOAuth2Tokens(
  { store, tokenMap }: Pick<RouteContext, "store" | "tokenMap">,
  userId: string,
  clientId: string,
  scopes: string[],
) {
  const xs = getXStore(store);
  const accessToken = randomToken("xat");
  const hasOffline = scopes.includes("offline.access");
  const refreshToken = hasOffline ? randomToken("xrt") : null;
  const record = xs.accessTokens.insert({
    token: accessToken,
    refresh_token: refreshToken,
    user_id: userId,
    client_id: clientId,
    scopes,
    expires_at: Date.now() + 7200 * 1000,
    revoked: false,
  });
  tokenMap?.set(accessToken, { login: userId, id: record.id, scopes });
  return { accessToken, refreshToken, expiresIn: 7200, scope: scopes.join(" ") };
}

function tokenResponse(body: ReturnType<typeof issueOAuth2Tokens>): Record<string, unknown> {
  return {
    access_token: body.accessToken,
    token_type: "bearer",
    expires_in: body.expiresIn,
    scope: body.scope,
    ...(body.refreshToken ? { refresh_token: body.refreshToken } : {}),
  };
}

export function oauthRoutes(ctx: RouteContext): void {
  const { app, store } = ctx;
  const xs = getXStore(store);

  const authorize = (path: string) => {
    app.get(path, (c) => {
      const clientId = c.req.query("client_id") ?? "";
      const redirectUri = c.req.query("redirect_uri") ?? "";
      const responseType = c.req.query("response_type") ?? "";
      const scope = c.req.query("scope") ?? "";
      const state = c.req.query("state") ?? "";
      const codeChallenge = c.req.query("code_challenge") ?? "";
      const codeChallengeMethod = c.req.query("code_challenge_method") ?? "";

      if (responseType !== "code") {
        return c.html(
          renderErrorPage("Invalid response_type", "X OAuth 2.0 requires response_type=code.", SERVICE_LABEL),
          400,
        );
      }
      const configured = xs.oauthClients.all();
      if (configured.length > 0) {
        const client = xs.oauthClients.findOneBy("client_id", clientId);
        if (!client) {
          return c.html(
            renderErrorPage("Application not found", `The client_id '${clientId}' is not registered.`, SERVICE_LABEL),
            400,
          );
        }
        if (redirectUri && !matchesRedirectUri(redirectUri, client.redirect_uris)) {
          return c.html(
            renderErrorPage(
              "Redirect URI mismatch",
              "The redirect_uri is not registered for this application.",
              SERVICE_LABEL,
            ),
            400,
          );
        }
      }

      const buttons = xs.users
        .all()
        .map((user) =>
          renderUserButton({
            letter: (user.username[0] ?? "?").toUpperCase(),
            login: `@${user.username}`,
            name: user.name,
            formAction: `${path}/callback`,
            hiddenFields: {
              user_id: user.x_id,
              redirect_uri: redirectUri,
              scope,
              state,
              client_id: clientId,
              code_challenge: codeChallenge,
              code_challenge_method: codeChallengeMethod,
            },
          }),
        )
        .join("\n");
      const body = buttons || '<p class="empty">No users in the emulator store.</p>';
      return c.html(renderCardPage("Authorize on X", `Sign in with your X account.`, body, SERVICE_LABEL));
    });

    app.post(`${path}/callback`, async (c) => {
      const form = await c.req.parseBody();
      const userId = bodyStr(form.user_id);
      const redirectUri = bodyStr(form.redirect_uri);
      const scope = bodyStr(form.scope);
      const state = bodyStr(form.state);
      const clientId = bodyStr(form.client_id);
      const rejection = callbackRegistrationError(clientId, redirectUri, xs.oauthClients.all());
      if (rejection) return c.html(renderErrorPage(rejection.title, rejection.message, SERVICE_LABEL), 400);
      if (!userById(store, userId))
        return c.html(renderErrorPage("User not found", "The selected X user does not exist.", SERVICE_LABEL), 400);

      const code = randomBytes(24).toString("base64url");
      pendingCodes(store).set(code, {
        userId,
        scope,
        redirectUri,
        clientId,
        codeChallenge: bodyStr(form.code_challenge) || null,
        codeChallengeMethod: bodyStr(form.code_challenge_method) || null,
        createdAt: Date.now(),
      });
      const target = new URL(redirectUri);
      target.searchParams.set("code", code);
      if (state) target.searchParams.set("state", state);
      return c.redirect(target.toString(), 302);
    });
  };

  authorize("/i/oauth2/authorize");
  authorize("/oauth2/authorize");

  app.post("/2/oauth2/token", async (c) => {
    const rawBody = await c.req.text();
    let form: Record<string, string>;
    if ((c.req.header("Content-Type") ?? "").includes("application/json")) {
      try {
        const parsed = JSON.parse(rawBody || "{}") as Record<string, unknown>;
        form = Object.fromEntries(Object.entries(parsed ?? {}).map(([key, value]) => [key, String(value)]));
      } catch {
        return c.json({ error: "invalid_request", error_description: "The request body must be valid JSON." }, 400);
      }
    } else {
      form = Object.fromEntries(new URLSearchParams(rawBody));
    }
    const basic = parseBasic(c.req.header("Authorization"));
    const clientId = basic?.clientId ?? form.client_id ?? "";
    const clientSecret = basic?.clientSecret ?? form.client_secret;
    if (!validateClient(store, clientId, clientSecret, !!basic)) {
      return c.json({ error: "invalid_client", error_description: "The client credentials are invalid." }, 401);
    }

    if (form.grant_type === "refresh_token") {
      const presented = form.refresh_token ?? "";
      const current = xs.accessTokens.findOneBy("refresh_token", presented);
      if (!current || current.revoked)
        return c.json({ error: "invalid_grant", error_description: "The refresh token is invalid." }, 400);
      if (current.client_id !== clientId && xs.oauthClients.all().length > 0) {
        return c.json({ error: "invalid_grant", error_description: "The refresh token is invalid." }, 400);
      }
      current.revoked = true;
      xs.accessTokens.update(current.id, { revoked: true });
      const issued = issueOAuth2Tokens(ctx, current.user_id, current.client_id, current.scopes);
      return c.json(tokenResponse(issued));
    }

    if (form.grant_type === "urn:ietf:params:oauth:grant-type:token-exchange") {
      const oauth1 = xs.oauth1Credentials.findOneBy("access_token", form.subject_token ?? "");
      if (!oauth1 || !constantTimeSecretEqual(form.oauth_token_secret ?? "", oauth1.access_token_secret)) {
        return c.json(
          { error: "invalid_grant", error_description: "The OAuth 1.0a token and secret were not accepted." },
          400,
        );
      }
      const scopes = normalizeScopes(form.scope, ["tweet.read", "tweet.write", "users.read", "offline.access"]);
      const issued = issueOAuth2Tokens(ctx, oauth1.user_id, clientId, scopes);
      return c.json(tokenResponse(issued));
    }

    if (form.grant_type !== "authorization_code") {
      return c.json(
        {
          error: "unsupported_grant_type",
          error_description: "Only authorization_code, refresh_token, and token exchange are supported.",
        },
        400,
      );
    }

    const pending = pendingCodes(store).get(form.code ?? "");
    if (!pending || expired(pending.createdAt)) {
      return c.json(
        { error: "invalid_grant", error_description: "The authorization code is invalid or expired." },
        400,
      );
    }
    if (pending.redirectUri !== (form.redirect_uri ?? "")) {
      return c.json(
        { error: "invalid_grant", error_description: "The redirect_uri does not match the authorization request." },
        400,
      );
    }
    if (pending.codeChallenge) {
      const verifier = form.code_verifier ?? "";
      const method = (pending.codeChallengeMethod ?? "plain").toLowerCase();
      const valid =
        method === "s256"
          ? createHash("sha256").update(verifier).digest("base64url") === pending.codeChallenge
          : verifier === pending.codeChallenge;
      if (!valid) return c.json({ error: "invalid_grant", error_description: "PKCE verification failed." }, 400);
    }
    pendingCodes(store).delete(form.code ?? "");
    const scopes = normalizeScopes(pending.scope, ["tweet.read", "users.read"]);
    const issued = issueOAuth2Tokens(ctx, pending.userId, pending.clientId, scopes);
    return c.json(tokenResponse(issued));
  });

  app.post("/2/oauth2/revoke", async (c) => {
    const form = Object.fromEntries(new URLSearchParams(await c.req.text()));
    const token = form.token ?? "";
    const record = xs.accessTokens.findOneBy("token", token) ?? xs.accessTokens.findOneBy("refresh_token", token);
    if (record) {
      xs.accessTokens.update(record.id, { revoked: true });
      if (record.refresh_token === token) {
        for (const access of xs.accessTokens.findBy("refresh_token", token))
          xs.accessTokens.update(access.id, { revoked: true });
      }
    }
    return c.json({});
  });

  app.post("/oauth/request_token", async (c) => {
    const form = await c.req.parseBody();
    const header = c.req.header("Authorization") ?? "";
    const oauthParams = parseOAuthAuthorizationParams(header);
    const callback =
      bodyStr(form.oauth_callback) || oauthParams.oauth_callback || c.req.query("oauth_callback") || "oob";
    const consumerKey = oauthParams.oauth_consumer_key ?? bodyStr(form.oauth_consumer_key) ?? "emulate-client";
    const token = randomBytes(24).toString("base64url");
    const secret = randomBytes(32).toString("base64url");
    pendingOAuth1(store).set(token, { requestSecret: secret, callback, consumerKey, createdAt: Date.now() });
    return c.text(
      new URLSearchParams({
        oauth_token: token,
        oauth_token_secret: secret,
        oauth_callback_confirmed: "true",
      }).toString(),
      200,
      { "Content-Type": "application/x-www-form-urlencoded" },
    );
  });

  const oauth1Authorize = (path: string) => {
    app.get(path, (c) => {
      const token = c.req.query("oauth_token") ?? "";
      const pending = pendingOAuth1(store).get(token);
      if (!pending || expired(pending.createdAt))
        return c.html(
          renderErrorPage("Request token expired", "The OAuth request token is invalid or expired.", SERVICE_LABEL),
          400,
        );
      const buttons = xs.users
        .all()
        .map((user) =>
          renderUserButton({
            letter: (user.username[0] ?? "?").toUpperCase(),
            login: `@${escapeHtml(user.username)}`,
            name: user.name,
            formAction: `${path}/callback`,
            hiddenFields: { oauth_token: token, user_id: user.x_id },
          }),
        )
        .join("\n");
      return c.html(
        renderCardPage(
          "Authorize on X",
          "Choose an X account to authorize this application.",
          buttons || '<p class="empty">No users in the emulator store.</p>',
          SERVICE_LABEL,
        ),
      );
    });

    app.post(`${path}/callback`, async (c) => {
      const form = await c.req.parseBody();
      const token = bodyStr(form.oauth_token);
      const userId = bodyStr(form.user_id);
      const pending = pendingOAuth1(store).get(token);
      const user = userById(store, userId);
      if (!pending || !user)
        return c.html(
          renderErrorPage("Authorization failed", "The OAuth request token or user is invalid.", SERVICE_LABEL),
          400,
        );
      const verifier = String(Math.floor(1000000 + Math.random() * 9000000));
      store.setData(`x.oauth1.verifier.${token}`, { verifier, userId, consumerKey: pending.consumerKey });
      if (pending.callback === "oob") {
        return c.html(
          renderCardPage(
            "X authorization code",
            "Enter this verifier in the application.",
            `<div class="s-card"><code>${verifier}</code></div>`,
            SERVICE_LABEL,
          ),
        );
      }
      const target = new URL(pending.callback);
      target.searchParams.set("oauth_token", token);
      target.searchParams.set("oauth_verifier", verifier);
      return c.redirect(target.toString(), 302);
    });
  };

  oauth1Authorize("/oauth/authorize");
  oauth1Authorize("/oauth/authenticate");

  app.post("/oauth/access_token", async (c) => {
    const form = await c.req.parseBody();
    const oauthParams = parseOAuthAuthorizationParams(c.req.header("Authorization"));
    const token = bodyStr(form.oauth_token) || oauthParams.oauth_token || c.req.query("oauth_token") || "";
    const verifier = bodyStr(form.oauth_verifier) || oauthParams.oauth_verifier || c.req.query("oauth_verifier") || "";
    const grant = store.getData<{ verifier: string; userId: string; consumerKey: string }>(
      `x.oauth1.verifier.${token}`,
    );
    if (!grant || grant.verifier !== verifier) return unauthorized(c, "Invalid OAuth verifier");
    pendingOAuth1(store).delete(token);
    const accessToken = randomBytes(28).toString("base64url");
    const accessSecret = randomBytes(32).toString("base64url");
    xs.oauth1Credentials.insert({
      consumer_key: grant.consumerKey,
      consumer_secret: "",
      access_token: accessToken,
      access_token_secret: accessSecret,
      user_id: grant.userId,
    });
    const user = userById(store, grant.userId)!;
    return c.text(
      new URLSearchParams({
        oauth_token: accessToken,
        oauth_token_secret: accessSecret,
        user_id: user.x_id,
        screen_name: user.username,
      }).toString(),
      200,
      { "Content-Type": "application/x-www-form-urlencoded" },
    );
  });
}

function userById(store: Store, id: string) {
  return getXStore(store).users.findOneBy("x_id", id);
}
