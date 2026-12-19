import { createHash, randomBytes } from "crypto";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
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
  type Context,
} from "@emulators/core";
import { getLinkedInStore } from "../store.js";
import { randomToken } from "../helpers.js";
import type { LinkedInUser } from "../entities.js";

const SERVICE_LABEL = "LinkedIn";
const PENDING_TTL_MS = 10 * 60 * 1000;
const ACCESS_TOKEN_SECONDS = 5184000;
const REFRESH_TOKEN_SECONDS = 31536000;
const keyPairPromise = generateKeyPair("RS256");
const KID = "emulate-linkedin-1";

type PendingCode = {
  personId: string;
  scope: string;
  redirectUri: string;
  clientId: string;
  nonce: string | null;
  codeChallenge: string | null;
  codeChallengeMethod: string | null;
  createdAt: number;
};

function pendingCodes(store: Store): Map<string, PendingCode> {
  let value = store.getData<Map<string, PendingCode>>("linkedin.oauth.pending_codes");
  if (!value) {
    value = new Map();
    store.setData("linkedin.oauth.pending_codes", value);
  }
  return value;
}

function parseBasic(header: string | undefined): { clientId: string; clientSecret: string } | null {
  if (!header || !/^Basic\s+/i.test(header)) return null;
  const decoded = Buffer.from(header.replace(/^Basic\s+/i, ""), "base64").toString();
  const index = decoded.indexOf(":");
  if (index < 0) return null;
  return { clientId: decoded.slice(0, index), clientSecret: decoded.slice(index + 1) };
}

function validateClient(store: Store, clientId: string, clientSecret: string | undefined): boolean {
  const client = getLinkedInStore(store).oauthClients.findOneBy("client_id", clientId);
  if (!client) return false;
  if (!client.client_secret) return true;
  return constantTimeSecretEqual(clientSecret ?? "", client.client_secret);
}

function scopesOf(scope: string): string[] {
  return scope
    .split(/[\s,]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function issueTokens(
  { store, tokenMap }: Pick<RouteContext, "store" | "tokenMap">,
  personId: string,
  clientId: string,
  scopes: string[],
) {
  const ls = getLinkedInStore(store);
  const accessToken = randomToken("AQV");
  const refreshToken = randomToken("AQW");
  const record = ls.accessTokens.insert({
    token: accessToken,
    refresh_token: refreshToken,
    person_id: personId,
    client_id: clientId,
    scopes,
    expires_at: Date.now() + ACCESS_TOKEN_SECONDS * 1000,
    refresh_expires_at: Date.now() + REFRESH_TOKEN_SECONDS * 1000,
    revoked: false,
  });
  tokenMap?.set(accessToken, { login: personId, id: record.id, scopes });
  return { accessToken, refreshToken, scopes };
}

async function createIdToken(
  user: LinkedInUser,
  clientId: string,
  nonce: string | null,
  baseUrl: string,
): Promise<string> {
  const { privateKey } = await keyPairPromise;
  return new SignJWT({
    sub: user.person_id,
    name: user.name,
    given_name: user.first_name,
    family_name: user.last_name,
    picture: user.picture ?? undefined,
    email: user.email,
    email_verified: user.email_verified,
    locale: user.locale,
    ...(nonce ? { nonce } : {}),
  })
    .setProtectedHeader({ alg: "RS256", kid: KID, typ: "JWT" })
    .setIssuer(baseUrl)
    .setAudience(clientId)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(privateKey);
}

function oauthError(error: string, description: string, status = 400): Response {
  return Response.json({ error, error_description: description }, { status });
}

export function oauthRoutes(ctx: RouteContext): void {
  const { app, store, baseUrl } = ctx;
  const ls = getLinkedInStore(store);

  app.get("/.well-known/openid-configuration", (c) => {
    return c.json({
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/oauth/v2/authorization`,
      token_endpoint: `${baseUrl}/oauth/v2/accessToken`,
      userinfo_endpoint: `${baseUrl}/v2/userinfo`,
      revocation_endpoint: `${baseUrl}/oauth/v2/revoke`,
      jwks_uri: `${baseUrl}/oauth/openid/jwks`,
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      scopes_supported: [
        "openid",
        "profile",
        "email",
        "w_member_social",
        "r_member_social",
        "rw_organization_admin",
        "w_organization_social",
        "r_organization_social",
      ],
      token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
      claims_supported: [
        "iss",
        "aud",
        "iat",
        "exp",
        "sub",
        "name",
        "given_name",
        "family_name",
        "picture",
        "email",
        "email_verified",
        "locale",
      ],
      code_challenge_methods_supported: ["plain", "S256"],
    });
  });

  app.get("/oauth/openid/jwks", async (c) => {
    const { publicKey } = await keyPairPromise;
    const jwk = await exportJWK(publicKey);
    return c.json({ keys: [{ ...jwk, kid: KID, use: "sig", alg: "RS256" }] });
  });

  app.get("/oauth/v2/authorization", (c) => {
    const clientId = c.req.query("client_id") ?? "";
    const redirectUri = c.req.query("redirect_uri") ?? "";
    const responseType = c.req.query("response_type") ?? "";
    const scope = c.req.query("scope") ?? "openid profile email";
    const state = c.req.query("state") ?? "";
    const nonce = c.req.query("nonce") ?? "";
    const codeChallenge = c.req.query("code_challenge") ?? "";
    const codeChallengeMethod = c.req.query("code_challenge_method") ?? "";

    if (responseType !== "code") {
      return c.html(
        renderErrorPage("Invalid response_type", "LinkedIn OAuth requires response_type=code.", SERVICE_LABEL),
        400,
      );
    }
    const configured = ls.oauthClients.all();
    let clientName = "LinkedIn application";
    if (configured.length > 0) {
      const client = ls.oauthClients.findOneBy("client_id", clientId);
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
      clientName = client.name;
    }

    const buttons = ls.users
      .all()
      .map((user) =>
        renderUserButton({
          letter: (user.first_name[0] ?? user.name[0] ?? "?").toUpperCase(),
          login: user.email,
          name: user.name,
          formAction: "/oauth/v2/authorization/callback",
          hiddenFields: {
            person_id: user.person_id,
            redirect_uri: redirectUri,
            scope,
            state,
            client_id: clientId,
            nonce,
            code_challenge: codeChallenge,
            code_challenge_method: codeChallengeMethod,
          },
        }),
      )
      .join("\n");
    const body = buttons || '<p class="empty">No LinkedIn members are seeded.</p>';
    return c.html(
      renderCardPage(
        "Authorize on LinkedIn",
        `Sign in to <strong>${escapeHtml(clientName)}</strong> with your LinkedIn account.`,
        body,
        SERVICE_LABEL,
      ),
    );
  });

  app.post("/oauth/v2/authorization/callback", async (c) => {
    const form = await c.req.parseBody();
    const personId = bodyStr(form.person_id);
    const redirectUri = bodyStr(form.redirect_uri);
    const clientId = bodyStr(form.client_id);
    const rejection = callbackRegistrationError(clientId, redirectUri, ls.oauthClients.all());
    if (rejection) return c.html(renderErrorPage(rejection.title, rejection.message, SERVICE_LABEL), 400);
    if (!ls.users.findOneBy("person_id", personId)) {
      return c.html(
        renderErrorPage("Member not found", "The selected LinkedIn member does not exist.", SERVICE_LABEL),
        400,
      );
    }
    const code = randomBytes(24).toString("base64url");
    pendingCodes(store).set(code, {
      personId,
      scope: bodyStr(form.scope),
      redirectUri,
      clientId,
      nonce: bodyStr(form.nonce) || null,
      codeChallenge: bodyStr(form.code_challenge) || null,
      codeChallengeMethod: bodyStr(form.code_challenge_method) || null,
      createdAt: Date.now(),
    });
    const target = new URL(redirectUri);
    target.searchParams.set("code", code);
    if (bodyStr(form.state)) target.searchParams.set("state", bodyStr(form.state));
    return c.redirect(target.toString(), 302);
  });

  const tokenHandler = async (c: Context) => {
    const rawBody = await c.req.text();
    let form: Record<string, string>;
    if ((c.req.header("Content-Type") ?? "").includes("application/json")) {
      try {
        const parsed = JSON.parse(rawBody || "{}") as Record<string, unknown>;
        form = Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, String(value ?? "")]));
      } catch {
        return oauthError("invalid_request", "The request body must be valid JSON.");
      }
    } else {
      form = Object.fromEntries(new URLSearchParams(rawBody));
    }
    const basic = parseBasic(c.req.header("Authorization"));
    const clientId = basic?.clientId ?? form.client_id ?? "";
    const clientSecret = basic?.clientSecret ?? form.client_secret;
    if (!clientId || !validateClient(store, clientId, clientSecret)) {
      return oauthError("invalid_client", "Client authentication failed.", 401);
    }

    if (form.grant_type === "authorization_code") {
      const pending = pendingCodes(store).get(form.code ?? "");
      if (!pending || Date.now() - pending.createdAt > PENDING_TTL_MS) {
        return oauthError("invalid_request", "The authorization code is invalid or expired.");
      }
      if (pending.clientId !== clientId || pending.redirectUri !== (form.redirect_uri ?? "")) {
        return oauthError("invalid_redirect_uri", "The redirect_uri does not match the authorization request.");
      }
      if (pending.codeChallenge) {
        const verifier = form.code_verifier ?? "";
        const method = pending.codeChallengeMethod || "plain";
        const challenge = method === "S256" ? createHash("sha256").update(verifier).digest("base64url") : verifier;
        if (challenge !== pending.codeChallenge) {
          return oauthError("invalid_request", "The PKCE code verifier does not match.");
        }
      }
      pendingCodes(store).delete(form.code ?? "");
      const scopes = scopesOf(pending.scope);
      const issued = issueTokens(ctx, pending.personId, clientId, scopes);
      const user = ls.users.findOneBy("person_id", pending.personId)!;
      return c.json({
        access_token: issued.accessToken,
        expires_in: ACCESS_TOKEN_SECONDS,
        refresh_token: issued.refreshToken,
        refresh_token_expires_in: REFRESH_TOKEN_SECONDS,
        scope: scopes.join(" "),
        ...(scopes.includes("openid") ? { id_token: await createIdToken(user, clientId, pending.nonce, baseUrl) } : {}),
      });
    }

    if (form.grant_type === "refresh_token") {
      const existing = ls.accessTokens.findOneBy("refresh_token", form.refresh_token ?? "");
      if (!existing || existing.revoked || existing.client_id !== clientId) {
        return oauthError("invalid_request", "The refresh token is invalid.");
      }
      if ((existing.refresh_expires_at ?? 0) <= Date.now()) {
        return oauthError("invalid_request", "The refresh token is expired.");
      }
      ls.accessTokens.update(existing.id, { revoked: true });
      ctx.tokenMap?.delete(existing.token);
      const issued = issueTokens(ctx, existing.person_id, clientId, existing.scopes);
      return c.json({
        access_token: issued.accessToken,
        expires_in: ACCESS_TOKEN_SECONDS,
        refresh_token: issued.refreshToken,
        refresh_token_expires_in: REFRESH_TOKEN_SECONDS,
        scope: existing.scopes.join(" "),
      });
    }

    return oauthError("unsupported_grant_type", "LinkedIn supports authorization_code and refresh_token grants.");
  };

  app.post("/oauth/v2/accessToken", tokenHandler);
  app.post("/oauth/v2/access_token", tokenHandler);

  app.post("/oauth/v2/revoke", async (c) => {
    const form = Object.fromEntries(new URLSearchParams(await c.req.text()));
    const basic = parseBasic(c.req.header("Authorization"));
    const clientId = basic?.clientId ?? form.client_id ?? "";
    const clientSecret = basic?.clientSecret ?? form.client_secret;
    if (!clientId || !validateClient(store, clientId, clientSecret)) {
      return oauthError("invalid_client", "Client authentication failed.", 401);
    }
    const token = form.token ?? "";
    const record = ls.accessTokens
      .all()
      .find((candidate) => candidate.token === token || candidate.refresh_token === token);
    if (record) {
      ls.accessTokens.update(record.id, { revoked: true });
      ctx.tokenMap?.delete(record.token);
    }
    return c.body(null, 200);
  });
}
