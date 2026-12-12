import type { Context, ServicePlugin, Store, WebhookDispatcher } from "@emulators/core";
import type { TikTokSeedConfig } from "./entities.js";
import { buildDefaultTikTokConfig } from "./defaults.js";
import { seedTikTokFromConfig, syncTikTokWebhooks } from "./seed.js";
import { tiktokRequestToken } from "./auth.js";
import { apiRoutes } from "./routes/api.js";
import { controlRoutes } from "./routes/control.js";
import { oauthRoutes } from "./routes/oauth.js";
import { tiktokError } from "./helpers.js";

export * from "./entities.js";
export { getTikTokStore } from "./store.js";
export { issueUserToken, issueClientToken, resolveTikTokAuth } from "./auth.js";
export { buildDefaultTikTokConfig } from "./defaults.js";
export { applyTikTokConfig, getTikTokSeedConfig, seedTikTokFromConfig, syncTikTokWebhooks } from "./seed.js";

export function seedFromConfig(
  store: Store,
  _baseUrl: string,
  config: TikTokSeedConfig,
  webhooks?: WebhookDispatcher,
): void {
  seedTikTokFromConfig(store, config);
  if (webhooks) syncTikTokWebhooks(store, webhooks);
}

export function formatError(error: unknown, c: Context, status: number): Response {
  if (status === 404) return tiktokError(c, 404, "not_found", "The requested resource was not found");
  if (status === 401) return tiktokError(c, 401, "access_token_invalid", "Access token is invalid or expired");
  if (status === 403)
    return tiktokError(c, 403, "scope_not_authorized", error instanceof Error ? error.message : "Permission denied");
  return tiktokError(c, status, "internal_error", error instanceof Error ? error.message : "Internal error");
}

export const tiktokPlugin: ServicePlugin = {
  name: "tiktok",
  rateLimit: false,
  cors: false,
  requestToken: tiktokRequestToken,
  formatError,
  register(app, store, webhooks, baseUrl, tokenMap) {
    app.use("*", async (c, next) => {
      if (!c.get("authToken")) {
        const token = await tiktokRequestToken(c);
        if (token) c.set("authToken", token);
      }
      await next();
    });
    const ctx = { app, store, webhooks, baseUrl, tokenMap };
    oauthRoutes(ctx);
    controlRoutes({ app, store, webhooks });
    apiRoutes(ctx);
  },
  seed(store) {
    seedTikTokFromConfig(store, buildDefaultTikTokConfig());
  },
};

export default tiktokPlugin;
