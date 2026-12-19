import { escapeHtml, renderCardPage, type RouteContext } from "@emulators/core";
import { getBlueskyStore } from "../store.js";

export function inspectorRoutes(ctx: RouteContext): void {
  const { app, store, baseUrl } = ctx;
  const bs = getBlueskyStore(store);

  app.get("/", (c) => {
    const actors = bs.actors.all();
    const first = actors[0];
    const body = `
      <div class="s-card">
        <h2 class="section-heading">Bluesky XRPC base URL</h2>
        <p><code>${escapeHtml(baseUrl)}</code></p>
        <p class="s-subtitle">Use this origin as the PDS service URL in place of https://bsky.social. XRPC endpoints are under <code>/xrpc</code>.</p>
      </div>
      <div class="s-card">
        <h2 class="section-heading">Seeded actors</h2>
        ${actors.map((actor) => `<div class="org-row"><span class="avatar">${escapeHtml((actor.handle[0] ?? "?").toUpperCase())}</span><div><div class="org-name">${escapeHtml(actor.display_name)}</div><div class="org-slug">@${escapeHtml(actor.handle)} · ${escapeHtml(actor.did)}</div></div></div>`).join("")}
      </div>
      <div class="s-card">
        <h2 class="section-heading">Default app password</h2>
        <p class="s-subtitle">Identifier</p><code>${escapeHtml(first?.handle ?? "testuser.bsky.social")}</code>
        <p class="s-subtitle">Password</p><code>${escapeHtml(first?.password ?? "bluesky_test_password")}</code>
      </div>
      <div class="s-card">
        <h2 class="section-heading">Counts</h2>
        <p class="s-subtitle">${bs.records.all().length} repository records, ${bs.actors.all().length} actors, ${bs.blobs.all().length} blobs, ${bs.notifications.all().length} notifications, ${bs.videoJobs.all().length} video jobs.</p>
      </div>`;
    return c.html(
      renderCardPage(
        "Bluesky Emulator",
        "AT Protocol sessions, repository records, feeds, graph, notifications, and media",
        body,
        "Bluesky",
      ),
    );
  });
}
