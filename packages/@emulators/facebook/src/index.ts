import type { Context, ServicePlugin, Store, WebhookDispatcher } from "@emulators/core";
import type { FacebookSeedConfig } from "./entities.js";
import { buildDefaultFacebookConfig } from "./defaults.js";
import { seedFacebookFromConfig, syncFacebookWebhooks } from "./seed.js";
import { facebookRequestToken } from "./auth.js";
import { apiRoutes } from "./routes/api.js";
import { controlRoutes } from "./routes/control.js";
import { oauthRoutes } from "./routes/oauth.js";
import { metaError } from "./helpers.js";

export * from "./entities.js";
export { getFacebookStore, type FacebookStore } from "./store.js";
export { issueAppToken, issuePageToken, issueUserToken } from "./auth.js";
export { buildDefaultFacebookConfig } from "./defaults.js";
export { applyFacebookConfig, getFacebookSeedConfig, syncFacebookWebhooks } from "./seed.js";

export function seedFromConfig(
  store: Store,
  _baseUrl: string,
  config: FacebookSeedConfig,
  webhooks?: WebhookDispatcher,
): void {
  seedFacebookFromConfig(store, config);
  if (webhooks) syncFacebookWebhooks(store, webhooks);
}

export function formatError(error: unknown, c: Context, status: number): Response {
  if (status === 404)
    return metaError(c, 404, "The requested object was not found.", { type: "GraphMethodException", code: 803 });
  if (status === 401) return metaError(c, 401, "Invalid OAuth access token.", { type: "OAuthException", code: 190 });
  if (status === 403) {
    return metaError(c, 403, error instanceof Error ? error.message : "Permission denied.", {
      type: "OAuthException",
      code: 200,
    });
  }
  return metaError(c, status, error instanceof Error ? error.message : "Internal error", {
    type: "GraphMethodException",
    code: 100,
  });
}

export const facebookPlugin: ServicePlugin = {
  name: "facebook",
  rateLimit: false,
  cors: false,
  requestToken: facebookRequestToken,
  formatError,
  register(app, store, webhooks, baseUrl, tokenMap) {
    app.use("*", async (c, next) => {
      if (!c.get("authToken")) {
        const token = await facebookRequestToken(c);
        if (token) c.set("authToken", token);
      }
      await next();
    });
    const config = store.getData<FacebookSeedConfig>("facebook.seedConfig") ?? buildDefaultFacebookConfig();
    const ctx = { app, store, webhooks, baseUrl, tokenMap, config };
    oauthRoutes(ctx);
    controlRoutes({ app, store, webhooks });
    apiRoutes(ctx);
  },
  seed(store) {
    seedFacebookFromConfig(store, buildDefaultFacebookConfig());
  },
};

export default facebookPlugin;
