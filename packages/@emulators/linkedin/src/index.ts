import type { AppEnv, Hono, RouteContext, ServicePlugin, Store, TokenMap, WebhookDispatcher } from "@emulators/core";
import { getLinkedInStore } from "./store.js";
import { oauthRoutes } from "./routes/oauth.js";
import { identityRoutes } from "./routes/identity.js";
import { mediaRoutes } from "./routes/media.js";
import { postRoutes } from "./routes/posts.js";
import { socialRoutes } from "./routes/social.js";
import { inspectorRoutes } from "./routes/inspector.js";
import { authenticateLinkedIn, liError, nextLinkedInId, personUrn, unauthorized } from "./helpers.js";

export { getLinkedInStore, type LinkedInStore } from "./store.js";
export * from "./entities.js";

export interface LinkedInSeedUser {
  person_id?: string;
  vanity_name?: string;
  first_name?: string;
  last_name?: string;
  name?: string;
  headline?: string;
  email?: string;
  email_verified?: boolean;
  picture?: string | null;
  locale?: string;
}

export interface LinkedInSeedOrganization {
  organization_id?: string;
  vanity_name: string;
  localized_name?: string;
  localized_description?: string;
  localized_website?: string | null;
  logo_url?: string | null;
  follower_count?: number;
  primary_organization_type?: string;
  admins?: string[];
}

export interface LinkedInSeedConfig {
  users?: LinkedInSeedUser[];
  organizations?: LinkedInSeedOrganization[];
  oauth_clients?: Array<{
    client_id: string;
    client_secret?: string;
    name?: string;
    redirect_uris: string[];
  }>;
  tokens?: Array<{
    token: string;
    user?: string;
    scopes?: string[] | string;
    refresh_token?: string;
  }>;
  posts?: Array<{
    id?: string;
    urn?: string;
    author?: string;
    commentary: string;
    visibility?: string;
    content?: Record<string, unknown> | null;
    created_at?: string;
  }>;
}

const DEFAULT_SCOPES = [
  "openid",
  "profile",
  "email",
  "w_member_social",
  "r_member_social",
  "r_member_postAnalytics",
  "rw_organization_admin",
  "w_organization_social",
  "r_organization_social",
  "r_organization_followers",
];

function normalizeScopes(value: string[] | string | undefined): string[] {
  if (Array.isArray(value)) return value.map((scope) => scope.trim()).filter(Boolean);
  if (typeof value === "string")
    return value
      .split(/[\s,]+/)
      .map((scope) => scope.trim())
      .filter(Boolean);
  return DEFAULT_SCOPES;
}

function seedUser(store: Store, input: LinkedInSeedUser) {
  const ls = getLinkedInStore(store);
  const personId = input.person_id ?? `member${nextLinkedInId(store).slice(-6)}`;
  const existing = ls.users.findOneBy("person_id", personId);
  if (existing) return existing;
  const firstName = input.first_name ?? input.name?.split(/\s+/)[0] ?? "Test";
  const lastName = input.last_name ?? input.name?.split(/\s+/).slice(1).join(" ") ?? "Member";
  return ls.users.insert({
    person_id: personId,
    vanity_name: input.vanity_name ?? `${firstName}-${lastName}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-"),
    first_name: firstName,
    last_name: lastName,
    name: input.name ?? `${firstName} ${lastName}`.trim(),
    headline: input.headline ?? "Emulated LinkedIn member",
    email: input.email ?? `${personId}@example.com`,
    email_verified: input.email_verified ?? true,
    picture: input.picture ?? null,
    locale: input.locale ?? "en-US",
  });
}

function resolveUser(store: Store, ref: string | undefined) {
  if (!ref) return undefined;
  const ls = getLinkedInStore(store);
  const normalized = ref.replace(/^urn:li:person:/, "").replace(/^@/, "");
  return (
    ls.users.findOneBy("person_id", normalized) ??
    ls.users.findOneBy("email", ref) ??
    ls.users.findOneBy("vanity_name", normalized)
  );
}

function seedOrganization(store: Store, input: LinkedInSeedOrganization) {
  const ls = getLinkedInStore(store);
  const organizationId = input.organization_id ?? `24${nextLinkedInId(store).slice(-7)}`;
  const existing = ls.organizations.findOneBy("organization_id", organizationId);
  if (existing) return existing;
  return ls.organizations.insert({
    organization_id: organizationId,
    vanity_name: input.vanity_name,
    localized_name: input.localized_name ?? input.vanity_name,
    localized_description:
      input.localized_description ?? `${input.localized_name ?? input.vanity_name} on the local LinkedIn emulator`,
    localized_website: input.localized_website ?? null,
    logo_url: input.logo_url ?? null,
    follower_count: input.follower_count ?? 0,
    primary_organization_type: input.primary_organization_type ?? "PRIVATE_COMPANY",
  });
}

function seedAcl(store: Store, userRef: string | undefined, organizationId: string, role = "ADMINISTRATOR") {
  const ls = getLinkedInStore(store);
  const user = resolveUser(store, userRef) ?? ls.users.all()[0];
  if (!user) return;
  const existing = ls.organizationAcls
    .all()
    .find((acl) => acl.person_id === user.person_id && acl.organization_id === organizationId && acl.role === role);
  if (existing) return;
  ls.organizationAcls.insert({ person_id: user.person_id, organization_id: organizationId, role, state: "APPROVED" });
}

function seedDefaults(store: Store, _baseUrl: string): void {
  const ls = getLinkedInStore(store);
  const testuser = seedUser(store, {
    person_id: "abc123",
    vanity_name: "test-member",
    first_name: "Test",
    last_name: "Member",
    name: "Test Member",
    headline: "Local LinkedIn emulator member",
    email: "test.member@example.com",
  });
  seedUser(store, {
    person_id: "dev456",
    vanity_name: "dev-member",
    first_name: "Dev",
    last_name: "Member",
    name: "Dev Member",
    headline: "Second local LinkedIn emulator member",
    email: "dev.member@example.com",
  });

  const organization = seedOrganization(store, {
    organization_id: "2414183",
    vanity_name: "emulate-dev",
    localized_name: "Emulate Dev",
    localized_description: "Example organization for the local LinkedIn emulator",
    follower_count: 128,
  });
  seedAcl(store, testuser.person_id, organization.organization_id);

  if (!ls.oauthClients.findOneBy("client_id", "linkedin_client_id")) {
    ls.oauthClients.insert({
      client_id: "linkedin_client_id",
      client_secret: "linkedin_client_secret",
      name: "Example LinkedIn App",
      redirect_uris: [
        "http://localhost:3000/api/auth/callback/linkedin",
        "http://localhost:3000/api/linkedin/callback",
        "http://localhost:8000/callback",
      ],
    });
  }

  if (!ls.accessTokens.findOneBy("token", "linkedin_access_token")) {
    ls.accessTokens.insert({
      token: "linkedin_access_token",
      refresh_token: "linkedin_refresh_token",
      person_id: testuser.person_id,
      client_id: "linkedin_client_id",
      scopes: DEFAULT_SCOPES,
      expires_at: Date.now() + 5184000 * 1000,
      refresh_expires_at: Date.now() + 31536000 * 1000,
      revoked: false,
    });
  }

  if (ls.posts.all().length === 0) {
    const id = nextLinkedInId(store);
    ls.posts.insert({
      post_id: id,
      urn: `urn:li:share:${id}`,
      author: personUrn(testuser),
      commentary: "Hello from the local LinkedIn emulator.",
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      content: null,
      lifecycle_state: "PUBLISHED",
      is_reshare_disabled_by_author: false,
      reshare_context: null,
      ad_context: null,
      container: null,
      published_at: Date.now(),
      last_modified_at_ms: Date.now(),
      lifecycle_state_info: {},
      legacy_ugc: null,
      legacy_share: null,
      comments_state: "OPEN",
    });
  }
}

export function seedFromConfig(store: Store, baseUrl: string, config: LinkedInSeedConfig): void {
  const ls = getLinkedInStore(store);
  seedDefaults(store, baseUrl);

  for (const user of config.users ?? []) seedUser(store, user);

  for (const input of config.organizations ?? []) {
    const organization = seedOrganization(store, input);
    for (const admin of input.admins ?? []) seedAcl(store, admin, organization.organization_id);
  }

  for (const client of config.oauth_clients ?? []) {
    const existing = ls.oauthClients.findOneBy("client_id", client.client_id);
    const row = {
      client_secret: client.client_secret ?? null,
      name: client.name ?? "LinkedIn OAuth client",
      redirect_uris: client.redirect_uris,
    };
    if (existing) ls.oauthClients.update(existing.id, row);
    else ls.oauthClients.insert({ client_id: client.client_id, ...row });
  }

  for (const token of config.tokens ?? []) {
    const user = resolveUser(store, token.user) ?? ls.users.all()[0];
    if (!user) continue;
    const existing = ls.accessTokens.findOneBy("token", token.token);
    const row = {
      refresh_token: token.refresh_token ?? null,
      person_id: user.person_id,
      client_id: "linkedin_client_id",
      scopes: normalizeScopes(token.scopes),
      expires_at: Date.now() + 5184000 * 1000,
      refresh_expires_at: Date.now() + 31536000 * 1000,
      revoked: false,
    };
    if (existing) ls.accessTokens.update(existing.id, row);
    else ls.accessTokens.insert({ token: token.token, ...row });
  }

  for (const input of config.posts ?? []) {
    const user = resolveUser(store, input.author) ?? ls.users.all()[0];
    const organization = input.author?.replace(/^urn:li:organization:/, "");
    const author = input.author?.startsWith("urn:li:organization:")
      ? `urn:li:organization:${organization}`
      : input.author?.startsWith("urn:li:person:")
        ? input.author
        : personUrn(user);
    if (!author) continue;
    const id = input.id ?? nextLinkedInId(store);
    const urn = input.urn ?? `urn:li:share:${id}`;
    if (ls.posts.findOneBy("urn", urn)) continue;
    const post = ls.posts.insert({
      post_id: id,
      urn,
      author,
      commentary: input.commentary,
      visibility: input.visibility ?? "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      content: input.content ?? null,
      lifecycle_state: "PUBLISHED",
      is_reshare_disabled_by_author: false,
      reshare_context: null,
      ad_context: null,
      container: null,
      published_at: input.created_at ? new Date(input.created_at).getTime() : Date.now(),
      last_modified_at_ms: input.created_at ? new Date(input.created_at).getTime() : Date.now(),
      lifecycle_state_info: {},
      legacy_ugc: null,
      legacy_share: null,
      comments_state: "OPEN",
    });
    if (input.created_at) ls.posts.update(post.id, { created_at: input.created_at });
  }
}

export const linkedinPlugin: ServicePlugin = {
  name: "linkedin",
  register(app: Hono<AppEnv>, store: Store, webhooks: WebhookDispatcher, baseUrl: string, tokenMap?: TokenMap): void {
    const ctx: RouteContext = { app, store, webhooks, baseUrl, tokenMap };
    app.use("*", async (c, next) => {
      const path = new URL(c.req.url).pathname;
      if (path.startsWith("/rest/")) {
        if ((c.req.header("X-Restli-Protocol-Version") ?? "") !== "2.0.0") {
          return liError(c, 400, "X-Restli-Protocol-Version: 2.0.0 is required.");
        }
        if (!/^\d{6}$/.test(c.req.header("Linkedin-Version") ?? c.req.header("LinkedIn-Version") ?? "")) {
          return liError(c, 400, "Linkedin-Version in YYYYMM format is required.");
        }
      }
      const protectedApi = path.startsWith("/rest/") || path.startsWith("/v2/");
      if (protectedApi && !authenticateLinkedIn(c, store, tokenMap)) return unauthorized(c);
      await next();
    });
    inspectorRoutes(ctx);
    oauthRoutes(ctx);
    identityRoutes(ctx);
    mediaRoutes(ctx);
    postRoutes(ctx);
    socialRoutes(ctx);
  },
  formatError(error: unknown, c, status: number): Response {
    const detail = error instanceof Error ? error.message : "The request failed.";
    return liError(c, status, detail);
  },
  seed(store: Store, baseUrl: string): void {
    seedDefaults(store, baseUrl);
  },
};

export default linkedinPlugin;
