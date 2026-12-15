import {
  renderInspectorPage,
  renderInspectorTable as table,
  renderJsonDetails,
  type AppEnv,
  type Hono,
  type Store,
  type WebhookDispatcher,
} from "@emulators/core";
import { applyFacebookConfig, getFacebookSeedConfig, syncFacebookWebhooks } from "../seed.js";
import { getAccessTokens, getFacebookStore, getPendingCodes } from "../store.js";

export interface FacebookControlContext {
  app: Hono<AppEnv>;
  store: Store;
  webhooks: WebhookDispatcher;
}

function facebookState(store: Store) {
  const fs = getFacebookStore(store);
  return {
    users: fs.users.all(),
    pages: fs.pages.all(),
    posts: fs.posts.all(),
    photos: fs.photos.all(),
    videos: fs.videos.all(),
    stories: fs.stories.all(),
    ab_tests: fs.abTests.all(),
    albums: fs.albums.all(),
    comments: fs.comments.all(),
    likes: fs.likes.all(),
    reviews: fs.reviews.all(),
    oauth_clients: fs.oauthClients.all().map((client) => ({ ...client, client_secret: "[redacted]" })),
    page_subscriptions: fs.pageSubscriptions.all(),
    oauth: {
      access_tokens: [...getAccessTokens(store).entries()].map(([token, record]) => ({
        token_prefix: `${token.slice(0, 12)}...`,
        ...record,
      })),
      pending_codes: getPendingCodes(store).size,
    },
  };
}

function inspectorBody(store: Store, webhooks: WebhookDispatcher, tab: string): string {
  const fs = getFacebookStore(store);
  if (tab === "graph") {
    return `<main class="inspector-section"><h2>Pages</h2>${table(
      fs.pages.all().map((item) => ({
        page_id: item.page_id,
        name: item.name,
        category: item.category,
        fan_count: item.fan_count,
        is_published: item.is_published,
      })),
      ["page_id", "name", "category", "fan_count", "is_published"],
    )}<h2>Posts</h2>${table(
      fs.posts.all().map((item) => ({
        post_id: item.post_id,
        owner: item.owner_id,
        author: item.author_name,
        message: item.message,
        is_published: item.is_published,
        created_time: item.created_time,
      })),
      ["post_id", "owner", "author", "message", "is_published", "created_time"],
    )}<h2>Photos and videos</h2>${table(
      [
        ...fs.photos.all().map((item) => ({
          id: item.photo_id,
          kind: "photo",
          owner: item.owner_id,
          post_id: item.post_id,
          caption: item.name,
        })),
        ...fs.videos.all().map((item) => ({
          id: item.video_id,
          kind: item.video_kind,
          owner: item.owner_id,
          post_id: item.post_id,
          caption: item.description,
        })),
      ],
      ["id", "kind", "owner", "post_id", "caption"],
    )}<h2>Stories</h2>${table(
      fs.stories.all().map((item) => ({
        media_id: item.media_id,
        media_type: item.media_type,
        post_id: item.post_id,
        status: item.status,
      })),
      ["media_id", "media_type", "post_id", "status"],
    )}<h2>Video A/B tests</h2>${table(
      fs.abTests.all().map((item) => ({
        ab_test_id: item.ab_test_id,
        page_id: item.page_id,
        name: item.name,
        control_video_id: item.control_video_id,
      })),
      ["ab_test_id", "page_id", "name", "control_video_id"],
    )}<h2>Comments</h2>${table(
      fs.comments.all().map((item) => ({
        comment_id: item.comment_id,
        object_id: item.object_id,
        author: item.author_name,
        message: item.message,
        is_hidden: item.is_hidden,
      })),
      ["comment_id", "object_id", "author", "message", "is_hidden"],
    )}</main>`;
  }
  if (tab === "oauth") {
    const tokens = [...getAccessTokens(store).entries()].map(([token, record]) => ({
      token: `${token.slice(0, 12)}...`,
      type: record.type,
      user: record.user_facebook_id,
      page: record.page_id,
      client: record.client_id,
      scopes: record.scopes.join(", "),
      expires_at: record.expires_at === Number.MAX_SAFE_INTEGER ? "never" : new Date(record.expires_at).toISOString(),
    }));
    return `<main class="inspector-section"><h2>OAuth clients</h2>${table(
      fs.oauthClients.all().map((client) => ({
        client_id: client.client_id,
        name: client.name,
        redirect_uris: client.redirect_uris.join(", "),
      })),
      ["client_id", "name", "redirect_uris"],
    )}<h2>Access tokens</h2>${table(tokens, ["token", "type", "user", "page", "client", "scopes", "expires_at"])}</main>`;
  }
  if (tab === "webhooks") {
    return `<main class="inspector-section"><h2>Subscriptions</h2>${table(
      webhooks.getSubscriptions("facebook").map((item) => ({
        id: item.id,
        url: item.url,
        events: item.events.join(", "),
        active: item.active,
      })),
      ["id", "url", "events", "active"],
    )}<h2>Deliveries</h2>${renderJsonDetails("Webhook deliveries", webhooks.getDeliveries(), true)}</main>`;
  }
  return `<main class="inspector-section"><h2>State</h2>${renderJsonDetails("Facebook state", facebookState(store), true)}
<form method="post" action="/_facebook/reset"><button class="inspector-action" type="submit">Reset seeded state</button></form></main>`;
}

export function controlRoutes(ctx: FacebookControlContext): void {
  const { app, store, webhooks } = ctx;
  const tabs = [
    { id: "state", label: "State", href: "/_facebook" },
    { id: "graph", label: "Graph", href: "/_facebook/graph" },
    { id: "oauth", label: "OAuth", href: "/_facebook/oauth" },
    { id: "webhooks", label: "Webhooks", href: "/_facebook/webhooks" },
  ];

  const renderTab = (tab: string) =>
    renderInspectorPage("Facebook", tabs, tab, inspectorBody(store, webhooks, tab), "facebook");

  app.get("/_facebook", (c) => c.html(renderTab("state")));
  app.get("/_facebook/graph", (c) => c.html(renderTab("graph")));
  app.get("/_facebook/oauth", (c) => c.html(renderTab("oauth")));
  app.get("/_facebook/webhooks", (c) => c.html(renderTab("webhooks")));
  app.get("/_facebook/state", (c) => c.json({ data: facebookState(store) }));
  app.get("/_facebook/webhook-deliveries", (c) => c.json({ data: webhooks.getDeliveries() }));
  app.post("/_facebook/reset", (c) => {
    applyFacebookConfig(store, getFacebookSeedConfig(store));
    syncFacebookWebhooks(store, webhooks);
    if ((c.req.header("Accept") ?? "").includes("text/html")) return c.redirect("/_facebook");
    return c.json({ data: { reset: true } });
  });
}
