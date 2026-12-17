import { escapeHtml, renderCardPage, type RouteContext } from "@emulators/core";
import { getXStore } from "../store.js";

export function inspectorRoutes(ctx: RouteContext): void {
  const { app, store, baseUrl } = ctx;
  const xs = getXStore(store);

  app.get("/", (c) => {
    const users = xs.users.all();
    const first = users[0];
    const oauth1 = first ? xs.oauth1Credentials.findOneBy("user_id", first.x_id) : undefined;
    const body = `
      <div class="s-card">
        <h2 class="section-heading">X API base URL</h2>
        <p><code>${escapeHtml(baseUrl)}</code></p>
        <p class="s-subtitle">Use this origin in place of https://api.x.com, https://api.twitter.com, and https://upload.twitter.com. OAuth browser routes are served from the same origin.</p>
      </div>
      <div class="s-card">
        <h2 class="section-heading">Seeded users</h2>
        ${users.map((user) => `<div class="org-row"><span class="avatar">${escapeHtml((user.username[0] ?? "?").toUpperCase())}</span><div><div class="org-name">${escapeHtml(user.name)}</div><div class="org-slug">@${escapeHtml(user.username)} · ${escapeHtml(user.x_id)}</div></div></div>`).join("")}
      </div>
      <div class="s-card">
        <h2 class="section-heading">OAuth 1.0a credentials</h2>
        <p class="s-subtitle">Consumer key</p><code>${escapeHtml(oauth1?.consumer_key ?? "x_consumer_key")}</code>
        <p class="s-subtitle">Consumer secret</p><code>${escapeHtml(oauth1?.consumer_secret ?? "x_consumer_secret")}</code>
        <p class="s-subtitle">Access token</p><code>${escapeHtml(oauth1?.access_token ?? "x_access_token")}</code>
        <p class="s-subtitle">Access token secret</p><code>${escapeHtml(oauth1?.access_token_secret ?? "x_access_token_secret")}</code>
      </div>
      <div class="s-card">
        <h2 class="section-heading">Counts</h2>
        <p class="s-subtitle">${xs.posts.all().length} posts, ${xs.users.all().length} users, ${xs.media.all().length} media uploads, ${xs.lists.all().length} lists, ${xs.dmEvents.all().length} direct messages.</p>
      </div>`;
    return c.html(renderCardPage("X Emulator", "OAuth, posts, users, media, lists, and direct messages", body, "X"));
  });
}
