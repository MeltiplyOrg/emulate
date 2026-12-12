import type { Context, ServicePlugin, Store, WebhookDispatcher } from "@emulators/core";
import type { YouTubeSeedConfig } from "./entities.js";
import { buildDefaultYouTubeConfig } from "./defaults.js";
import { seedYouTubeFromConfig, syncYouTubeWebhooks } from "./seed.js";
import { youtubeRequestToken } from "./auth.js";
import { apiRoutes } from "./routes/api.js";
import { controlRoutes } from "./routes/control.js";
import { oauthRoutes } from "./routes/oauth.js";
import { googleError } from "./helpers.js";

export * from "./entities.js";
export { getYouTubeStore } from "./store.js";
export { issueYouTubeToken, resolveYouTubeAuth } from "./auth.js";
export { buildDefaultYouTubeConfig } from "./defaults.js";
export { applyYouTubeConfig, getYouTubeSeedConfig, seedYouTubeFromConfig, syncYouTubeWebhooks } from "./seed.js";

export function seedFromConfig(
  store: Store,
  _baseUrl: string,
  config: YouTubeSeedConfig,
  webhooks?: WebhookDispatcher,
): void {
  seedYouTubeFromConfig(store, config);
  if (webhooks) syncYouTubeWebhooks(store, webhooks);
}

export function formatError(error: unknown, c: Context, status: number): Response {
  if (status === 404)
    return googleError(c, 404, "The requested resource was not found.", "notFound", { domain: "global" });
  if (status === 401)
    return googleError(c, 401, "The request does not have valid authentication credentials.", "authError", {
      domain: "global",
    });
  if (status === 403)
    return googleError(
      c,
      403,
      error instanceof Error ? error.message : "The request does not have permission.",
      "forbidden",
      { domain: "global" },
    );
  return googleError(c, status, error instanceof Error ? error.message : "Internal error", "internalError", {
    domain: "global",
  });
}

export const youtubePlugin: ServicePlugin = {
  name: "youtube",
  rateLimit: false,
  cors: false,
  requestToken: youtubeRequestToken,
  formatError,
  register(app, store, webhooks, baseUrl, tokenMap) {
    app.use("*", async (c, next) => {
      if (!c.get("authToken")) {
        const token = await youtubeRequestToken(c);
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
    seedYouTubeFromConfig(store, buildDefaultYouTubeConfig());
  },
};

export default youtubePlugin;
