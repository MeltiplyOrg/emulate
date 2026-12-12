import type { Hono, AppEnv, Store, WebhookDispatcher } from "@emulators/core";
import { escapeHtml, renderInspectorPage, renderJsonDetails } from "@emulators/core";
import { applyTikTokConfig, getTikTokSeedConfig, syncTikTokWebhooks } from "../seed.js";
import { getAccessTokens, getPendingCodes, getTikTokStore } from "../store.js";

export interface TikTokControlContext {
  app: Hono<AppEnv>;
  store: Store;
  webhooks: WebhookDispatcher;
}

function tiktokState(store: Store) {
  const fs = getTikTokStore(store);
  return {
    users: fs.users.all(),
    videos: fs.videos.all(),
    comments: fs.comments.all(),
    publishes: fs.publishes.all().map((publish) => ({
      ...publish,
      upload_token: publish.upload_token ? "[redacted]" : null,
    })),
    oauth_clients: fs.oauthClients.all().map((client) => ({ ...client, client_secret: "[redacted]" })),
    oauth: {
      access_tokens: [...getAccessTokens(store).entries()].map(([token, record]) => ({
        token_prefix: `${token.slice(0, 12)}...`,
        ...record,
      })),
      pending_codes: getPendingCodes(store).size,
    },
  };
}

function table(rows: Array<Record<string, unknown>>, columns: string[]): string {
  if (!rows.length) return `<div class="empty">No records</div>`;
  const head = columns.map((column) => `<th>${escapeHtml(column)}</th>`).join("");
  const body = rows
    .map((row) => `<tr>${columns.map((column) => `<td>${escapeHtml(String(row[column] ?? ""))}</td>`).join("")}</tr>`)
    .join("");
  return `<div class="inspector-scroll"><table class="inspector-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function inspectorBody(store: Store, webhooks: WebhookDispatcher, tab: string): string {
  const fs = getTikTokStore(store);
  if (tab === "content") {
    return `<main class="inspector-section"><h2>Videos</h2>${table(
      fs.videos.all().map((item) => ({
        video_id: item.video_id,
        username: item.username,
        title: item.title,
        create_time: item.create_time,
        like_count: item.like_count,
        comment_count: item.comment_count,
      })),
      ["video_id", "username", "title", "create_time", "like_count", "comment_count"],
    )}<h2>Comments</h2>${table(
      fs.comments.all().map((item) => ({
        comment_id: item.comment_id,
        video_id: item.video_id,
        username: item.username,
        text: item.text,
        parent_comment_id: item.parent_comment_id,
      })),
      ["comment_id", "video_id", "username", "text", "parent_comment_id"],
    )}<h2>Publishes</h2>${table(
      fs.publishes.all().map((item) => ({
        publish_id: item.publish_id,
        username: fs.users.findOneBy("open_id", item.user_open_id)?.username,
        media_type: item.media_type,
        status: item.status,
        uploaded_bytes: item.uploaded_bytes,
        video_id: item.video_id,
      })),
      ["publish_id", "username", "media_type", "status", "uploaded_bytes", "video_id"],
    )}</main>`;
  }
  if (tab === "oauth") {
    const tokens = [...getAccessTokens(store).entries()].map(([token, record]) => ({
      token: `${token.slice(0, 12)}...`,
      type: record.type,
      user: record.open_id,
      client: record.client_key,
      scopes: record.scopes.join(", "),
      expires_at: new Date(record.expires_at).toISOString(),
    }));
    return `<main class="inspector-section"><h2>OAuth clients</h2>${table(
      fs.oauthClients.all().map((client) => ({
        client_key: client.client_key,
        name: client.name,
        redirect_uris: client.redirect_uris.join(", "),
        unaudited: client.unaudited,
      })),
      ["client_key", "name", "redirect_uris", "unaudited"],
    )}<h2>Access tokens</h2>${table(tokens, ["token", "type", "user", "client", "scopes", "expires_at"])}</main>`;
  }
  if (tab === "webhooks") {
    return `<main class="inspector-section"><h2>Subscriptions</h2>${table(
      webhooks.getSubscriptions("tiktok").map((item) => ({
        id: item.id,
        url: item.url,
        events: item.events.join(", "),
        active: item.active,
      })),
      ["id", "url", "events", "active"],
    )}<h2>Deliveries</h2>${renderJsonDetails("Webhook deliveries", webhooks.getDeliveries(), true)}</main>`;
  }
  return `<main class="inspector-section"><h2>State</h2>${renderJsonDetails("TikTok state", tiktokState(store), true)}
<form method="post" action="/_tiktok/reset"><button class="inspector-action" type="submit">Reset seeded state</button></form></main>`;
}

export function controlRoutes(ctx: TikTokControlContext): void {
  const { app, store, webhooks } = ctx;
  const tabs = [
    { id: "state", label: "State", href: "/_tiktok" },
    { id: "content", label: "Content", href: "/_tiktok/content" },
    { id: "oauth", label: "OAuth", href: "/_tiktok/oauth" },
    { id: "webhooks", label: "Webhooks", href: "/_tiktok/webhooks" },
  ];
  const renderTab = (tab: string) =>
    renderInspectorPage("TikTok", tabs, tab, inspectorBody(store, webhooks, tab), "tiktok");
  app.get("/_tiktok", (c) => c.html(renderTab("state")));
  app.get("/_tiktok/content", (c) => c.html(renderTab("content")));
  app.get("/_tiktok/oauth", (c) => c.html(renderTab("oauth")));
  app.get("/_tiktok/webhooks", (c) => c.html(renderTab("webhooks")));
  app.get("/_tiktok/state", (c) => c.json({ data: tiktokState(store) }));
  app.get("/_tiktok/webhook-deliveries", (c) => c.json({ data: webhooks.getDeliveries() }));
  app.post("/_tiktok/reset", (c) => {
    applyTikTokConfig(store, getTikTokSeedConfig(store));
    syncTikTokWebhooks(store, webhooks);
    if ((c.req.header("Accept") ?? "").includes("text/html")) return c.redirect("/_tiktok");
    return c.json({ data: { reset: true } });
  });
}
