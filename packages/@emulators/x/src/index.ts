import type { AppEnv, Hono, RouteContext, ServicePlugin, Store, TokenMap, WebhookDispatcher } from "@emulators/core";
import { getXStore } from "./store.js";
import { oauthRoutes } from "./routes/oauth.js";
import { usersRoutes } from "./routes/users.js";
import { postsRoutes } from "./routes/posts.js";
import { mediaRoutes } from "./routes/media.js";
import { legacyRoutes } from "./routes/legacy.js";
import { listsRoutes } from "./routes/lists.js";
import { dmsRoutes } from "./routes/dms.js";
import { miscRoutes } from "./routes/misc.js";
import { inspectorRoutes } from "./routes/inspector.js";
import { authenticateX, nextXId, unauthorized, xProblem } from "./helpers.js";

export { getXStore, type XStore } from "./store.js";
export * from "./entities.js";

export interface XSeedUser {
  id?: string;
  username: string;
  name?: string;
  description?: string;
  location?: string;
  url?: string;
  profile_image_url?: string;
  verified?: boolean;
  verified_type?: string;
  protected?: boolean;
  followers_count?: number;
  following_count?: number;
}

export interface XSeedPost {
  id?: string;
  author: string;
  text: string;
  created_at?: string;
  reply_to?: string;
  quote_tweet_id?: string;
}

export interface XSeedConfig {
  users?: XSeedUser[];
  oauth_clients?: Array<{
    client_id: string;
    client_secret?: string;
    name?: string;
    redirect_uris: string[];
    public_client?: boolean;
  }>;
  oauth1_credentials?: Array<{
    consumer_key: string;
    consumer_secret: string;
    access_token: string;
    access_token_secret: string;
    user?: string;
  }>;
  tokens?: Array<{
    token: string;
    user?: string;
    scopes?: string[] | string;
    refresh_token?: string;
  }>;
  posts?: XSeedPost[];
  lists?: Array<{
    id?: string;
    owner?: string;
    name: string;
    description?: string;
    private?: boolean;
    members?: string[];
  }>;
}

function normalizeScopes(value: string[] | string | undefined, fallback: string[]): string[] {
  if (Array.isArray(value)) return value.map((scope) => scope.trim()).filter(Boolean);
  if (typeof value === "string")
    return value
      .split(/[\s,]+/)
      .map((scope) => scope.trim())
      .filter(Boolean);
  return fallback;
}

function seedUser(store: Store, input: XSeedUser) {
  const xs = getXStore(store);
  const existing = xs.users.findOneBy("username", input.username);
  if (existing) return existing;
  return xs.users.insert({
    x_id: input.id ?? nextXId(store),
    username: input.username,
    name: input.name ?? input.username,
    description: input.description ?? "",
    location: input.location ?? null,
    url: input.url ?? null,
    profile_image_url: input.profile_image_url ?? null,
    profile_banner_url: null,
    verified: input.verified ?? false,
    verified_type: input.verified_type ?? "none",
    subscription_type: input.verified ? "premium" : "none",
    protected: input.protected ?? false,
    followers_count: input.followers_count ?? 0,
    following_count: input.following_count ?? 0,
    tweet_count: 0,
    listed_count: 0,
    like_count: 0,
    pinned_post_id: null,
    most_recent_post_id: null,
  });
}

function resolveUser(store: Store, ref: string | undefined) {
  if (!ref) return undefined;
  const xs = getXStore(store);
  return xs.users.findOneBy("x_id", ref) ?? xs.users.findOneBy("username", ref.replace(/^@/, ""));
}

function seedDefaults(store: Store, _baseUrl: string): void {
  const xs = getXStore(store);
  const testuser = seedUser(store, {
    id: "2244994945",
    username: "testuser",
    name: "Test User",
    description: "Local X emulator user",
    verified: true,
    followers_count: 42,
    following_count: 12,
  });
  const dev = seedUser(store, {
    id: "2244994946",
    username: "dev",
    name: "Developer",
    description: "Second local X emulator user",
    followers_count: 7,
    following_count: 18,
  });

  if (!xs.oauthClients.findOneBy("client_id", "x_example_client_id")) {
    xs.oauthClients.insert({
      client_id: "x_example_client_id",
      client_secret: "x_example_client_secret",
      name: "Example X App",
      redirect_uris: ["http://localhost:3000/api/auth/callback/x", "http://localhost:3000/api/auth/callback/twitter"],
      public_client: false,
    });
  }
  if (!xs.oauthClients.findOneBy("client_id", "x_public_client_id")) {
    xs.oauthClients.insert({
      client_id: "x_public_client_id",
      client_secret: null,
      name: "Example X Public App",
      redirect_uris: ["http://localhost:3000/api/auth/callback/x", "http://localhost:3000/api/auth/callback/twitter"],
      public_client: true,
    });
  }

  if (!xs.oauth1Credentials.findOneBy("access_token", "x_access_token")) {
    xs.oauth1Credentials.insert({
      consumer_key: "x_consumer_key",
      consumer_secret: "x_consumer_secret",
      access_token: "x_access_token",
      access_token_secret: "x_access_token_secret",
      user_id: testuser.x_id,
    });
  }

  if (!xs.accessTokens.findOneBy("token", "x_test_token")) {
    xs.accessTokens.insert({
      token: "x_test_token",
      refresh_token: "x_test_refresh_token",
      user_id: testuser.x_id,
      client_id: "x_example_client_id",
      scopes: [
        "tweet.read",
        "tweet.write",
        "users.read",
        "media.write",
        "like.read",
        "like.write",
        "offline.access",
        "list.read",
        "list.write",
        "dm.read",
        "dm.write",
        "bookmark.read",
        "bookmark.write",
      ],
      expires_at: Date.now() + 7200 * 1000,
      revoked: false,
    });
  }

  if (xs.posts.all().length === 0) {
    const id = nextXId(store);
    xs.posts.insert({
      x_id: id,
      author_id: dev.x_id,
      text: "Hello from the local X emulator.",
      conversation_id: id,
      in_reply_to_user_id: null,
      referenced_posts: [],
      media_keys: [],
      poll: null,
      community_id: null,
      reply_settings: null,
      possibly_sensitive: false,
      nullcast: false,
      hidden: false,
      deleted: false,
      source: "emulate",
      lang: "en",
      like_count: 0,
      retweet_count: 0,
      reply_count: 0,
      quote_count: 0,
      bookmark_count: 0,
      impression_count: 0,
      edit_history_post_ids: [id],
      note_text: null,
      article_id: null,
      draft: false,
    });
  }
}

export function seedFromConfig(store: Store, baseUrl: string, config: XSeedConfig): void {
  const xs = getXStore(store);
  seedDefaults(store, baseUrl);

  for (const user of config.users ?? []) seedUser(store, user);

  for (const client of config.oauth_clients ?? []) {
    const existing = xs.oauthClients.findOneBy("client_id", client.client_id);
    const row = {
      client_secret: client.client_secret ?? null,
      name: client.name ?? "X OAuth client",
      redirect_uris: client.redirect_uris,
      public_client: client.public_client ?? !client.client_secret,
    };
    if (existing) xs.oauthClients.update(existing.id, row);
    else xs.oauthClients.insert({ client_id: client.client_id, ...row });
  }

  for (const credential of config.oauth1_credentials ?? []) {
    const user = resolveUser(store, credential.user) ?? xs.users.all()[0];
    if (!user) continue;
    const existing = xs.oauth1Credentials.findOneBy("access_token", credential.access_token);
    const row = {
      consumer_key: credential.consumer_key,
      consumer_secret: credential.consumer_secret,
      access_token_secret: credential.access_token_secret,
      user_id: user.x_id,
    };
    if (existing) xs.oauth1Credentials.update(existing.id, row);
    else xs.oauth1Credentials.insert({ access_token: credential.access_token, ...row });
  }

  for (const token of config.tokens ?? []) {
    const user = resolveUser(store, token.user) ?? xs.users.all()[0];
    if (!user) continue;
    const existing = xs.accessTokens.findOneBy("token", token.token);
    const row = {
      refresh_token: token.refresh_token ?? null,
      user_id: user.x_id,
      client_id: "x_example_client_id",
      scopes: normalizeScopes(token.scopes, ["tweet.read", "tweet.write", "users.read", "media.write"]),
      expires_at: Date.now() + 7200 * 1000,
      revoked: false,
    };
    if (existing) xs.accessTokens.update(existing.id, row);
    else xs.accessTokens.insert({ token: token.token, ...row });
  }

  for (const input of config.posts ?? []) {
    const author = resolveUser(store, input.author);
    if (!author) continue;
    if (input.id && xs.posts.findOneBy("x_id", input.id)) continue;
    const id = input.id ?? nextXId(store);
    const referenced: Array<{ type: "replied_to" | "quoted"; id: string }> = [];
    if (input.reply_to) referenced.push({ type: "replied_to", id: input.reply_to });
    if (input.quote_tweet_id) referenced.push({ type: "quoted", id: input.quote_tweet_id });
    const post = xs.posts.insert({
      x_id: id,
      author_id: author.x_id,
      text: input.text,
      conversation_id: input.reply_to ? (xs.posts.findOneBy("x_id", input.reply_to)?.conversation_id ?? id) : id,
      in_reply_to_user_id: input.reply_to ? (xs.posts.findOneBy("x_id", input.reply_to)?.author_id ?? null) : null,
      referenced_posts: referenced,
      media_keys: [],
      poll: null,
      community_id: null,
      reply_settings: null,
      possibly_sensitive: false,
      nullcast: false,
      hidden: false,
      deleted: false,
      source: "emulate",
      lang: "en",
      like_count: 0,
      retweet_count: 0,
      reply_count: 0,
      quote_count: 0,
      bookmark_count: 0,
      impression_count: 0,
      edit_history_post_ids: [id],
      note_text: null,
      article_id: null,
      draft: false,
    });
    if (input.created_at) xs.posts.update(post.id, { created_at: input.created_at });
    xs.users.update(author.id, { tweet_count: author.tweet_count + 1, most_recent_post_id: id });
  }

  for (const input of config.lists ?? []) {
    const owner = resolveUser(store, input.owner) ?? xs.users.all()[0];
    if (!owner) continue;
    if (input.id && xs.lists.findOneBy("x_id", input.id)) continue;
    const members = (input.members ?? [])
      .map((member) => resolveUser(store, member)?.x_id)
      .filter((id): id is string => Boolean(id));
    xs.lists.insert({
      x_id: input.id ?? nextXId(store),
      owner_id: owner.x_id,
      name: input.name,
      description: input.description ?? "",
      private: input.private ?? false,
      member_ids: members,
      follower_ids: [],
      pinned_by: [],
    });
  }
}

export const xPlugin: ServicePlugin = {
  name: "x",
  register(app: Hono<AppEnv>, store: Store, webhooks: WebhookDispatcher, baseUrl: string, tokenMap?: TokenMap): void {
    const ctx: RouteContext = { app, store, webhooks, baseUrl, tokenMap };
    app.use("*", async (c, next) => {
      const path = new URL(c.req.url).pathname;
      const protectedApi = (path.startsWith("/2/") && !path.startsWith("/2/oauth2/")) || path.startsWith("/1.1/");
      if (protectedApi && !authenticateX(c, store, tokenMap)) return unauthorized(c);
      await next();
    });
    inspectorRoutes(ctx);
    oauthRoutes(ctx);
    mediaRoutes(ctx);
    miscRoutes(ctx);
    usersRoutes(ctx);
    postsRoutes(ctx);
    listsRoutes(ctx);
    dmsRoutes(ctx);
    legacyRoutes(ctx);
  },
  formatError(error: unknown, c, status: number): Response {
    const detail = error instanceof Error ? error.message : "The request failed.";
    const titles: Record<number, string> = {
      400: "Invalid Request",
      401: "Unauthorized",
      403: "Forbidden",
      404: "Not Found Error",
      409: "Conflict",
      422: "Unprocessable Entity",
      429: "Too Many Requests",
    };
    return xProblem(c, status, titles[status] ?? "Internal Server Error", detail);
  },
  seed(store: Store, baseUrl: string): void {
    seedDefaults(store, baseUrl);
  },
};

export default xPlugin;
