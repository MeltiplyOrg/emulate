import type { Hono, AppEnv, Store, WebhookDispatcher } from "@emulators/core";
import { escapeHtml, renderInspectorPage, renderJsonDetails } from "@emulators/core";
import { applyYouTubeConfig, getYouTubeSeedConfig, syncYouTubeWebhooks } from "../seed.js";
import { getAccessTokens, getPendingCodes, getYouTubeStore } from "../store.js";

export interface YouTubeControlContext {
  app: Hono<AppEnv>;
  store: Store;
  webhooks: WebhookDispatcher;
}

function youtubeState(store: Store) {
  const ys = getYouTubeStore(store);
  return {
    users: ys.users.all(),
    channels: ys.channels.all(),
    videos: ys.videos.all(),
    playlists: ys.playlists.all(),
    playlist_items: ys.playlistItems.all(),
    comments: ys.comments.all(),
    subscriptions: ys.subscriptions.all(),
    captions: ys.captions.all(),
    activities: ys.activities.all(),
    channel_sections: ys.channelSections.all(),
    oauth_clients: ys.oauthClients.all().map((client) => ({ ...client, client_secret: "[redacted]" })),
    api_keys: ys.apiKeys.all().map((key) => ({ ...key, key: `${key.key.slice(0, 8)}...` })),
    upload_sessions: ys.uploadSessions.all().map((session) => ({
      ...session,
      session_id: `${session.session_id.slice(0, 12)}...`,
    })),
    oauth: {
      access_tokens: [...getAccessTokens(store).entries()].map(([token, record]) => ({
        token_prefix: `${token.slice(0, 16)}...`,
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
  const ys = getYouTubeStore(store);
  if (tab === "content") {
    return `<main class="inspector-section"><h2>Channels</h2>${table(
      ys.channels.all().map((item) => ({
        channel_id: item.channel_id,
        title: item.title,
        handle: item.handle,
        subscriber_count: item.subscriber_count,
        video_count: item.video_count,
      })),
      ["channel_id", "title", "handle", "subscriber_count", "video_count"],
    )}<h2>Videos</h2>${table(
      ys.videos.all().map((item) => ({
        video_id: item.video_id,
        title: item.title,
        channel_id: item.channel_id,
        privacy_status: item.privacy_status,
        view_count: item.view_count,
        comment_count: item.comment_count,
      })),
      ["video_id", "title", "channel_id", "privacy_status", "view_count", "comment_count"],
    )}<h2>Comments</h2>${table(
      ys.comments.all().map((item) => ({
        comment_id: item.comment_id,
        video_id: item.video_id,
        author: item.author_name,
        text: item.text,
        parent_id: item.parent_id,
      })),
      ["comment_id", "video_id", "author", "text", "parent_id"],
    )}</main>`;
  }
  if (tab === "oauth") {
    const tokens = [...getAccessTokens(store).entries()].map(([token, record]) => ({
      token: `${token.slice(0, 16)}...`,
      user: record.subject,
      channel: record.channel_id,
      scopes: record.scopes.join(", "),
      expires_at: new Date(record.expires_at).toISOString(),
      revoked: record.revoked ?? false,
    }));
    return `<main class="inspector-section"><h2>OAuth clients</h2>${table(
      ys.oauthClients.all().map((client) => ({
        client_id: client.client_id,
        name: client.name,
        redirect_uris: client.redirect_uris.join(", "),
      })),
      ["client_id", "name", "redirect_uris"],
    )}<h2>Access tokens</h2>${table(tokens, ["token", "user", "channel", "scopes", "expires_at", "revoked"])}</main>`;
  }
  if (tab === "webhooks") {
    return `<main class="inspector-section"><h2>Subscriptions</h2>${table(
      webhooks
        .getSubscriptions("youtube")
        .map((item) => ({ id: item.id, url: item.url, events: item.events.join(", "), active: item.active })),
      ["id", "url", "events", "active"],
    )}<h2>Deliveries</h2>${renderJsonDetails("Webhook deliveries", webhooks.getDeliveries(), true)}</main>`;
  }
  return `<main class="inspector-section"><h2>State</h2>${renderJsonDetails("YouTube state", youtubeState(store), true)}
<form method="post" action="/_youtube/reset"><button class="inspector-action" type="submit">Reset seeded state</button></form></main>`;
}

export function controlRoutes(ctx: YouTubeControlContext): void {
  const { app, store, webhooks } = ctx;
  const tabs = [
    { id: "state", label: "State", href: "/_youtube" },
    { id: "content", label: "Content", href: "/_youtube/content" },
    { id: "oauth", label: "OAuth", href: "/_youtube/oauth" },
    { id: "webhooks", label: "Webhooks", href: "/_youtube/webhooks" },
  ];
  const renderTab = (tab: string) =>
    renderInspectorPage("YouTube", tabs, tab, inspectorBody(store, webhooks, tab), "youtube");
  app.get("/_youtube", (c) => c.html(renderTab("state")));
  app.get("/_youtube/content", (c) => c.html(renderTab("content")));
  app.get("/_youtube/oauth", (c) => c.html(renderTab("oauth")));
  app.get("/_youtube/webhooks", (c) => c.html(renderTab("webhooks")));
  app.get("/_youtube/state", (c) => c.json({ data: youtubeState(store) }));
  app.get("/_youtube/webhook-deliveries", (c) => c.json({ data: webhooks.getDeliveries() }));
  app.post("/_youtube/reset", (c) => {
    applyYouTubeConfig(store, getYouTubeSeedConfig(store));
    syncYouTubeWebhooks(store, webhooks);
    if ((c.req.header("Accept") ?? "").includes("text/html")) return c.redirect("/_youtube");
    return c.json({ data: { reset: true } });
  });
}
