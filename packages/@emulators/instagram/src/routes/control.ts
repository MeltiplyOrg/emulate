import type { Hono, AppEnv, Store, WebhookDispatcher } from "@emulators/core";
import { escapeHtml, renderInspectorPage, renderJsonDetails } from "@emulators/core";
import { applyInstagramConfig, getInstagramSeedConfig, syncInstagramWebhooks } from "../seed.js";
import { getAccessTokens, getHashtagSearchEvents, getInstagramStore, getPendingCodes } from "../store.js";

export interface InstagramControlContext {
  app: Hono<AppEnv>;
  store: Store;
  webhooks: WebhookDispatcher;
}

function instagramState(store: Store) {
  const ts = getInstagramStore(store);
  return {
    users: ts.users.all(),
    oauth_clients: ts.oauthClients.all().map((client) => ({ ...client, client_secret: "[redacted]" })),
    media: ts.media.all(),
    containers: ts.containers.all(),
    comments: ts.comments.all(),
    hashtags: ts.hashtags.all(),
    oauth: {
      access_tokens: [...getAccessTokens(store).entries()].map(([token, record]) => ({
        token_prefix: `${token.slice(0, 12)}...`,
        ...record,
      })),
      pending_codes: getPendingCodes(store).size,
    },
    quota_events: {
      hashtag_searches: getHashtagSearchEvents(store),
    },
  };
}

function table(rows: Array<Record<string, unknown>>, columns: string[]): string {
  if (!rows.length) return `<div class="empty">No records</div>`;
  const head = columns.map((column) => `<th>${escapeHtml(column)}</th>`).join("");
  const body = rows
    .map(
      (row) =>
        `<tr>${columns
          .map((column) => `<td>${escapeHtml(String(row[column] ?? ""))}</td>`)
          .join("")}</tr>`,
    )
    .join("");
  return `<div class="inspector-scroll"><table class="inspector-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function inspectorBody(store: Store, webhooks: WebhookDispatcher, tab: string): string {
  const ts = getInstagramStore(store);
  if (tab === "media") {
    return `<main class="inspector-section"><h2>Media</h2>${table(
      ts.media.all().map((item) => ({
        media_id: item.media_id,
        username: item.username,
        media_type: item.media_type,
        media_product_type: item.media_product_type,
        caption: item.caption,
        timestamp: item.timestamp,
      })),
      ["media_id", "username", "media_type", "media_product_type", "caption", "timestamp"],
    )}<h2>Containers</h2>${table(
      ts.containers.all().map((item) => ({
        container_id: item.container_id,
        owner: item.owner_instagram_id,
        media_type: item.media_type,
        published_media_id: item.published_media_id,
        upload_type: item.upload_type,
        uploaded_bytes: item.uploaded_bytes,
        error: item.error_message,
      })),
      ["container_id", "owner", "media_type", "published_media_id", "upload_type", "uploaded_bytes", "error"],
    )}<h2>Comments</h2>${table(
      ts.comments.all().map((item) => ({
        comment_id: item.comment_id,
        media_id: item.media_id,
        username: item.username,
        text: item.text,
        hidden: item.hidden,
      })),
      ["comment_id", "media_id", "username", "text", "hidden"],
    )}</main>`;
  }
  if (tab === "oauth") {
    const tokens = [...getAccessTokens(store).entries()].map(([token, record]) => ({
      token: `${token.slice(0, 12)}...`,
      user: record.user_instagram_id,
      client: record.client_id,
      scopes: record.scopes.join(", "),
      expires_at: new Date(record.expires_at).toISOString(),
      long_lived: record.long_lived,
    }));
    return `<main class="inspector-section"><h2>OAuth clients</h2>${table(
      ts.oauthClients.all().map((client) => ({
        client_id: client.client_id,
        name: client.name,
        redirect_uris: client.redirect_uris.join(", "),
      })),
      ["client_id", "name", "redirect_uris"],
    )}<h2>Access tokens</h2>${table(tokens, ["token", "user", "client", "scopes", "expires_at", "long_lived"])}</main>`;
  }
  if (tab === "webhooks") {
    return `<main class="inspector-section"><h2>Subscriptions</h2>${table(
      webhooks.getSubscriptions("instagram").map((item) => ({
        id: item.id,
        url: item.url,
        events: item.events.join(", "),
        active: item.active,
      })),
      ["id", "url", "events", "active"],
    )}<h2>Deliveries</h2>${renderJsonDetails("Webhook deliveries", webhooks.getDeliveries(), true)}</main>`;
  }
  return `<main class="inspector-section"><h2>State</h2>${renderJsonDetails("Instagram state", instagramState(store), true)}
<form method="post" action="/_instagram/reset"><button class="inspector-action" type="submit">Reset seeded state</button></form></main>`;
}

export function controlRoutes(ctx: InstagramControlContext): void {
  const { app, store, webhooks } = ctx;
  const tabs = [
    { id: "state", label: "State", href: "/_instagram" },
    { id: "media", label: "Media", href: "/_instagram/media" },
    { id: "oauth", label: "OAuth", href: "/_instagram/oauth" },
    { id: "webhooks", label: "Webhooks", href: "/_instagram/webhooks" },
  ];

  const renderTab = (tab: string) =>
    renderInspectorPage("Instagram", tabs, tab, inspectorBody(store, webhooks, tab), "instagram");

  app.get("/_instagram", (c) => c.html(renderTab("state")));
  app.get("/_instagram/media", (c) => c.html(renderTab("media")));
  app.get("/_instagram/oauth", (c) => c.html(renderTab("oauth")));
  app.get("/_instagram/webhooks", (c) => c.html(renderTab("webhooks")));
  app.get("/_instagram/state", (c) => c.json({ data: instagramState(store) }));
  app.get("/_instagram/webhook-deliveries", (c) => c.json({ data: webhooks.getDeliveries() }));
  app.post("/_instagram/reset", (c) => {
    applyInstagramConfig(store, getInstagramSeedConfig(store));
    syncInstagramWebhooks(store, webhooks);
    if ((c.req.header("Accept") ?? "").includes("text/html")) return c.redirect("/_instagram");
    return c.json({ data: { reset: true } });
  });
}
