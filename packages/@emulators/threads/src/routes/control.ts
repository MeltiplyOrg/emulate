import type { Hono, AppEnv, Store, WebhookDispatcher } from "@emulators/core";
import { escapeHtml, renderInspectorPage, renderJsonDetails } from "@emulators/core";
import { applyThreadsConfig, getThreadsSeedConfig, syncThreadsWebhooks } from "../seed.js";
import { getAccessTokens, getDeleteEvents, getKeywordSearchEvents, getLocationSearchEvents, getPendingCodes, getThreadsStore } from "../store.js";

export interface ThreadsControlContext {
  app: Hono<AppEnv>;
  store: Store;
  webhooks: WebhookDispatcher;
}

function threadsState(store: Store) {
  const ts = getThreadsStore(store);
  return {
    users: ts.users.all(),
    oauth_clients: ts.oauthClients.all().map((client) => ({ ...client, client_secret: "[redacted]" })),
    media: ts.media.all(),
    containers: ts.containers.all(),
    locations: ts.locations.all(),
    oauth: {
      access_tokens: [...getAccessTokens(store).entries()].map(([token, record]) => ({
        token_prefix: `${token.slice(0, 12)}...`,
        ...record,
      })),
      pending_codes: getPendingCodes(store).size,
    },
    quota_events: {
      deletes: getDeleteEvents(store),
      location_searches: getLocationSearchEvents(store),
      keyword_searches: getKeywordSearchEvents(store),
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
  const ts = getThreadsStore(store);
  if (tab === "media") {
    return `<main class="inspector-section"><h2>Media</h2>${table(
      ts.media.all().map((item) => ({
        media_id: item.media_id,
        username: item.username,
        media_type: item.media_type,
        text: item.text,
        timestamp: item.timestamp,
        deleted: item.deleted,
      })),
      ["media_id", "username", "media_type", "text", "timestamp", "deleted"],
    )}<h2>Containers</h2>${table(
      ts.containers.all().map((item) => ({
        container_id: item.container_id,
        owner: item.owner_threads_id,
        media_type: item.media_type,
        published_media_id: item.published_media_id,
        error: item.error_message,
      })),
      ["container_id", "owner", "media_type", "published_media_id", "error"],
    )}</main>`;
  }
  if (tab === "oauth") {
    const tokens = [...getAccessTokens(store).entries()].map(([token, record]) => ({
      token: `${token.slice(0, 12)}...`,
      user: record.user_threads_id,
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
      webhooks.getSubscriptions("threads").map((item) => ({
        id: item.id,
        url: item.url,
        events: item.events.join(", "),
        active: item.active,
      })),
      ["id", "url", "events", "active"],
    )}<h2>Deliveries</h2>${renderJsonDetails("Webhook deliveries", webhooks.getDeliveries(), true)}</main>`;
  }
  return `<main class="inspector-section"><h2>State</h2>${renderJsonDetails("Threads state", threadsState(store), true)}
<form method="post" action="/_threads/reset"><button class="inspector-action" type="submit">Reset seeded state</button></form></main>`;
}

export function controlRoutes(ctx: ThreadsControlContext): void {
  const { app, store, webhooks } = ctx;
  const tabs = [
    { id: "state", label: "State", href: "/_threads" },
    { id: "media", label: "Media", href: "/_threads/media" },
    { id: "oauth", label: "OAuth", href: "/_threads/oauth" },
    { id: "webhooks", label: "Webhooks", href: "/_threads/webhooks" },
  ];

  const renderTab = (tab: string) =>
    renderInspectorPage("Threads", tabs, tab, inspectorBody(store, webhooks, tab), "threads");

  app.get("/_threads", (c) => c.html(renderTab("state")));
  app.get("/_threads/media", (c) => c.html(renderTab("media")));
  app.get("/_threads/oauth", (c) => c.html(renderTab("oauth")));
  app.get("/_threads/webhooks", (c) => c.html(renderTab("webhooks")));
  app.get("/_threads/state", (c) => c.json({ data: threadsState(store) }));
  app.get("/_threads/webhook-deliveries", (c) => c.json({ data: webhooks.getDeliveries() }));
  app.post("/_threads/reset", (c) => {
    applyThreadsConfig(store, getThreadsSeedConfig(store));
    syncThreadsWebhooks(store, webhooks);
    if ((c.req.header("Accept") ?? "").includes("text/html")) return c.redirect("/_threads");
    return c.json({ data: { reset: true } });
  });
}
