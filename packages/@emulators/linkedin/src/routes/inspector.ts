import { escapeHtml, renderCardPage, type RouteContext } from "@emulators/core";
import { getLinkedInStore } from "../store.js";

export function inspectorRoutes(ctx: RouteContext): void {
  const { app, store, baseUrl } = ctx;
  const ls = getLinkedInStore(store);

  app.get("/", (c) => {
    const users = ls.users.all();
    const organizations = ls.organizations.all();
    const body = `
      <div class="s-card">
        <h2 class="section-heading">LinkedIn API base URL</h2>
        <p><code>${escapeHtml(baseUrl)}</code></p>
        <p class="s-subtitle">Use this origin in place of https://api.linkedin.com for API requests and https://www.linkedin.com for OAuth routes. The emulator serves both surfaces from one origin.</p>
      </div>
      <div class="s-card">
        <h2 class="section-heading">OAuth credentials</h2>
        <p class="s-subtitle">Client ID</p><code>linkedin_client_id</code>
        <p class="s-subtitle">Client secret</p><code>linkedin_client_secret</code>
        <p class="s-subtitle">Seeded bearer token</p><code>linkedin_access_token</code>
      </div>
      <div class="s-card">
        <h2 class="section-heading">Members</h2>
        ${users
          .map(
            (user) =>
              `<div class="org-row"><span class="avatar">${escapeHtml((user.first_name[0] ?? user.name[0] ?? "?").toUpperCase())}</span><div><div class="org-name">${escapeHtml(user.name)}</div><div class="org-slug">${escapeHtml(user.email)} · urn:li:person:${escapeHtml(user.person_id)}</div></div></div>`,
          )
          .join("")}
      </div>
      <div class="s-card">
        <h2 class="section-heading">Organizations</h2>
        ${
          organizations
            .map(
              (org) =>
                `<div class="org-row"><span class="avatar">${escapeHtml((org.localized_name[0] ?? "?").toUpperCase())}</span><div><div class="org-name">${escapeHtml(org.localized_name)}</div><div class="org-slug">@${escapeHtml(org.vanity_name)} · urn:li:organization:${escapeHtml(org.organization_id)}</div></div></div>`,
            )
            .join("") || '<p class="empty">No organizations are seeded.</p>'
        }
      </div>
      <div class="s-card">
        <h2 class="section-heading">Counts</h2>
        <p class="s-subtitle">${ls.posts.all().length} posts, ${ls.comments.all().length} comments, ${ls.reactions.all().length} reactions, ${ls.media.all().length} media uploads, ${organizations.length} organizations.</p>
      </div>`;
    return c.html(
      renderCardPage(
        "LinkedIn Emulator",
        "OAuth, posts, media, comments, reactions, and organizations",
        body,
        "LinkedIn",
      ),
    );
  });
}
