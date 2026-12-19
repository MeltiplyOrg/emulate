import type { AppEnv, Hono, RouteContext, ServicePlugin, Store, WebhookDispatcher } from "@emulators/core";
import { getBlueskyStore } from "./store.js";
import { inspectorRoutes } from "./routes/inspector.js";
import { xrpcRoutes } from "./routes/xrpc.js";
import { socialRoutes } from "./routes/social.js";
import { afterRecordWrite, makeCid, makeDid, makeTid, xrpcError } from "./helpers.js";

export { getBlueskyStore, type BlueskyStore } from "./store.js";
export * from "./entities.js";

export interface BlueskySeedUser {
  did?: string;
  handle: string;
  display_name?: string;
  displayName?: string;
  description?: string;
  avatar?: string;
  banner?: string;
  email?: string;
  password?: string;
  email_confirmed?: boolean;
  emailConfirmed?: boolean;
  pronouns?: string;
  website?: string;
  followers_count?: number;
  follows_count?: number;
  posts_count?: number;
  active?: boolean;
  status?: "takendown" | "suspended" | "deactivated" | null;
}

export interface BlueskySeedPost {
  author: string;
  text: string;
  rkey?: string;
  created_at?: string;
  createdAt?: string;
  facets?: Array<Record<string, unknown>>;
  embed?: Record<string, unknown>;
  langs?: string[];
  labels?: Record<string, unknown>;
  tags?: string[];
  reply_to?: string;
}

export interface BlueskySeedConfig {
  users?: BlueskySeedUser[];
  tokens?: Array<{
    token: string;
    user?: string;
    expires_at?: number;
  }>;
  posts?: BlueskySeedPost[];
  follows?: Array<{
    follower: string;
    following: string;
    created_at?: string;
  }>;
  preferences?: Array<{
    user: string;
    preferences: Array<Record<string, unknown>>;
  }>;
}

function normalizeHandle(handle: string): string {
  return handle.trim().replace(/^@/, "").toLowerCase();
}

function seedActor(store: Store, input: BlueskySeedUser) {
  const bs = getBlueskyStore(store);
  const handle = normalizeHandle(input.handle);
  const did = input.did ?? makeDid(handle);
  const existing = bs.actors.findOneBy("did", did) ?? bs.actors.findOneBy("handle", handle);
  const row = {
    did,
    handle,
    display_name: input.display_name ?? input.displayName ?? handle.split(".")[0],
    description: input.description ?? "",
    avatar: input.avatar ?? null,
    banner: input.banner ?? null,
    email: input.email?.toLowerCase() ?? null,
    password: input.password ?? "bluesky_test_password",
    email_confirmed: input.email_confirmed ?? input.emailConfirmed ?? true,
    pronouns: input.pronouns ?? null,
    website: input.website ?? null,
    followers_count: input.followers_count ?? 0,
    follows_count: input.follows_count ?? 0,
    posts_count: input.posts_count ?? 0,
    indexed_at: new Date().toISOString(),
    active: input.active ?? true,
    status: input.status ?? null,
  };
  if (existing) return bs.actors.update(existing.id, row) ?? existing;
  return bs.actors.insert(row);
}

function resolveActor(store: Store, ref: string | undefined) {
  if (!ref) return undefined;
  const bs = getBlueskyStore(store);
  const normalized = normalizeHandle(ref);
  return (
    bs.actors.findOneBy("did", ref) ??
    bs.actors.findOneBy("handle", normalized) ??
    bs.actors
      .all()
      .find((actor) => actor.handle.toLowerCase() === normalized || actor.email?.toLowerCase() === normalized)
  );
}

function insertSeedRecord(
  store: Store,
  input: {
    repo: string;
    collection: string;
    rkey?: string;
    value: Record<string, unknown>;
    indexedAt?: string;
  },
) {
  const bs = getBlueskyStore(store);
  const rkey = input.rkey ?? makeTid(input.indexedAt ? Date.parse(input.indexedAt) : Date.now());
  const uri = `at://${input.repo}/${input.collection}/${rkey}`;
  const existing = bs.records.findOneBy("uri", uri);
  if (existing) return existing;
  const value = { ...input.value, $type: input.value.$type ?? input.collection };
  const record = bs.records.insert({
    uri,
    cid: makeCid({ uri, value }),
    repo_did: input.repo,
    collection: input.collection,
    rkey,
    value,
    indexed_at: input.indexedAt ?? new Date().toISOString(),
    validation_status: "valid",
  });
  afterRecordWrite(store, record, "create");
  return record;
}

function seedDefaults(store: Store, _baseUrl: string): void {
  const bs = getBlueskyStore(store);
  const testuser = seedActor(store, {
    handle: "testuser.bsky.social",
    display_name: "Test User",
    description: "Local Bluesky emulator user",
    email: "testuser@example.com",
    password: "bluesky_test_password",
    followers_count: 42,
    follows_count: 12,
  });
  const dev = seedActor(store, {
    handle: "dev.bsky.social",
    display_name: "Developer",
    description: "Second local Bluesky emulator user",
    email: "dev@example.com",
    password: "bluesky_test_password",
    followers_count: 7,
    follows_count: 18,
  });

  if (!bs.accessTokens.findOneBy("token", "bluesky_test_token")) {
    bs.accessTokens.insert({
      token: "bluesky_test_token",
      did: testuser.did,
      scope: "com.atproto.access",
      expires_at: Date.parse("2100-01-01T00:00:00.000Z"),
    });
  }

  if (postCount(store) === 0) {
    insertSeedRecord(store, {
      repo: dev.did,
      collection: "app.bsky.feed.post",
      value: {
        text: "Hello from the local Bluesky emulator.",
        createdAt: new Date().toISOString(),
      },
    });
  }
}

function postCount(store: Store): number {
  return getBlueskyStore(store)
    .records.all()
    .filter((record) => record.collection === "app.bsky.feed.post").length;
}

export function seedFromConfig(store: Store, baseUrl: string, config: BlueskySeedConfig): void {
  const bs = getBlueskyStore(store);
  seedDefaults(store, baseUrl);

  for (const user of config.users ?? []) seedActor(store, user);

  for (const token of config.tokens ?? []) {
    const actor = resolveActor(store, token.user) ?? bs.actors.all()[0];
    if (!actor) continue;
    const existing = bs.accessTokens.findOneBy("token", token.token);
    const row = {
      did: actor.did,
      scope: "com.atproto.access",
      expires_at: token.expires_at ?? Date.parse("2100-01-01T00:00:00.000Z"),
    };
    if (existing) bs.accessTokens.update(existing.id, row);
    else bs.accessTokens.insert({ token: token.token, ...row });
  }

  for (const input of config.posts ?? []) {
    const author = resolveActor(store, input.author);
    if (!author) continue;
    const createdAt = input.created_at ?? input.createdAt ?? new Date().toISOString();
    const record: Record<string, unknown> = {
      text: input.text,
      createdAt,
      ...(input.facets ? { facets: input.facets } : {}),
      ...(input.embed ? { embed: input.embed } : {}),
      ...(input.langs ? { langs: input.langs } : {}),
      ...(input.labels ? { labels: input.labels } : {}),
      ...(input.tags ? { tags: input.tags } : {}),
    };
    if (input.reply_to) {
      const parent = getBlueskyStore(store).records.findOneBy("uri", input.reply_to);
      if (parent)
        record.reply = { root: { uri: parent.uri, cid: parent.cid }, parent: { uri: parent.uri, cid: parent.cid } };
    }
    insertSeedRecord(store, {
      repo: author.did,
      collection: "app.bsky.feed.post",
      rkey: input.rkey,
      value: record,
      indexedAt: createdAt,
    });
  }

  for (const input of config.follows ?? []) {
    const follower = resolveActor(store, input.follower);
    const following = resolveActor(store, input.following);
    if (!follower || !following) continue;
    insertSeedRecord(store, {
      repo: follower.did,
      collection: "app.bsky.graph.follow",
      value: { subject: following.did, createdAt: input.created_at ?? new Date().toISOString() },
      indexedAt: input.created_at,
    });
  }

  for (const input of config.preferences ?? []) {
    const actor = resolveActor(store, input.user);
    if (!actor) continue;
    const existing = bs.preferences.findOneBy("did", actor.did);
    if (existing) bs.preferences.update(existing.id, { preferences: input.preferences });
    else bs.preferences.insert({ did: actor.did, preferences: input.preferences });
  }
}

export const blueskyPlugin: ServicePlugin = {
  name: "bluesky",
  rateLimit: false,
  register(app: Hono<AppEnv>, store: Store, webhooks: WebhookDispatcher, baseUrl: string): void {
    const ctx: RouteContext = { app, store, webhooks, baseUrl };
    inspectorRoutes(ctx);
    xrpcRoutes(ctx);
    socialRoutes(ctx);
  },
  formatError(error: unknown, c, status: number): Response {
    const message = error instanceof Error ? error.message : "The request failed";
    const names: Record<number, string> = {
      400: "InvalidRequest",
      401: "AuthenticationRequired",
      403: "Forbidden",
      404: "XRPCNotSupported",
      406: "NotAcceptable",
      413: "PayloadTooLarge",
      415: "UnsupportedMediaType",
      429: "RateLimitExceeded",
      500: "InternalServerError",
      501: "MethodNotImplemented",
      502: "UpstreamFailure",
      503: "NotEnoughResources",
      504: "UpstreamTimeout",
    };
    return xrpcError(c, status, names[status] ?? "InternalServerError", message);
  },
  seed(store: Store, baseUrl: string): void {
    seedDefaults(store, baseUrl);
  },
};

export default blueskyPlugin;
