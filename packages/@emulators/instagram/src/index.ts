import type { Context, ServicePlugin, Store, WebhookDispatcher } from "@emulators/core";
import type { InstagramSeedConfig } from "./entities.js";
import { buildDefaultInstagramConfig } from "./defaults.js";
import { seedInstagramFromConfig, syncInstagramWebhooks } from "./seed.js";
import { instagramRequestToken } from "./auth.js";
import { apiRoutes } from "./routes/api.js";
import { controlRoutes } from "./routes/control.js";
import { oauthRoutes } from "./routes/oauth.js";
import { metaError } from "./helpers.js";

export * from "./entities.js";
export { getInstagramStore, type InstagramStore } from "./store.js";
export { issueAppToken, issueUserToken } from "./auth.js";
export { buildDefaultInstagramConfig } from "./defaults.js";
export { applyInstagramConfig, getInstagramSeedConfig, syncInstagramWebhooks } from "./seed.js";

export function seedFromConfig(
  store: Store,
  _baseUrl: string,
  config: InstagramSeedConfig,
  webhooks?: WebhookDispatcher,
): void {
  seedInstagramFromConfig(store, config);
  if (webhooks) syncInstagramWebhooks(store, webhooks);
}

export function formatError(error: unknown, c: Context, status: number): Response {
  if (status === 404)
    return metaError(c, 404, "The requested object was not found.", { type: "GraphMethodException", code: 803 });
  if (status === 401) return metaError(c, 401, "Invalid OAuth access token.", { type: "OAuthException", code: 190 });
  if (status === 403) {
    return metaError(c, 403, error instanceof Error ? error.message : "Permission denied.", {
      type: "OAuthException",
      code: 10,
    });
  }
  return metaError(c, status, error instanceof Error ? error.message : "Internal error", {
    type: "GraphMethodException",
    code: 100,
  });
}

export const instagramPlugin: ServicePlugin = {
  name: "instagram",
  rateLimit: false,
  cors: false,
  requestToken: instagramRequestToken,
  formatError,
  register(app, store, webhooks, baseUrl, tokenMap) {
    app.use("*", async (c, next) => {
      if (!c.get("authToken")) {
        const token = await instagramRequestToken(c);
        if (token) c.set("authToken", token);
      }
      await next();
    });
    const config = store.getData<InstagramSeedConfig>("instagram.seedConfig") ?? buildDefaultInstagramConfig();
    const ctx = { app, store, webhooks, baseUrl, tokenMap, config };
    oauthRoutes(ctx);
    controlRoutes({ app, store, webhooks });
    apiRoutes(ctx);
  },
  seed(store) {
    seedInstagramFromConfig(store, buildDefaultInstagramConfig());
  },
};

export default instagramPlugin;
