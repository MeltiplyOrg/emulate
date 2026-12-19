import type { Context, RouteContext, Store } from "@emulators/core";
import type { BlueskyActor, BlueskyRecord } from "../entities.js";
import {
  actorByRef,
  asObject,
  invalidRequest,
  notFound,
  paginate,
  postRecords,
  postView,
  profileView,
  profileViewBasic,
  profileViewDetailed,
  queryValues,
  recordByUri,
  recordsByCollection,
  requireBlueskyAuth,
  subjectDid,
  subjectUri,
} from "../helpers.js";
import { getBlueskyStore } from "../store.js";

function optionalViewer(c: Context, store: Store): string | undefined {
  const header = c.req.header("Authorization");
  if (!header) return undefined;
  const auth = requireBlueskyAuth(c, store);
  return auth instanceof Response ? undefined : auth.actor.did;
}

function requireActor(
  c: Context,
  store: Store,
  input: string | undefined,
): { actor?: BlueskyActor; response?: Response } {
  if (!input) return { response: invalidRequest(c, "actor is required") };
  const actor = actorByRef(store, input);
  if (!actor) return { response: invalidRequest(c, "Actor not found", "ActorNotFound") };
  return { actor };
}

function feedPost(
  store: Store,
  baseUrl: string,
  record: BlueskyRecord,
  viewerDid?: string,
  reason?: Record<string, unknown>,
) {
  return {
    post: postView(store, baseUrl, record, viewerDid),
    ...(reason ? { reason } : {}),
  };
}

function postSortValue(record: BlueskyRecord): string {
  const createdAt = typeof record.value.createdAt === "string" ? record.value.createdAt : record.indexed_at;
  return `${createdAt}:${record.uri}`;
}

function threadNode(
  store: Store,
  baseUrl: string,
  record: BlueskyRecord,
  viewerDid: string | undefined,
  depth: number,
  parents: number,
): Record<string, unknown> {
  const node: Record<string, unknown> = {
    $type: "app.bsky.feed.defs#threadViewPost",
    post: postView(store, baseUrl, record, viewerDid),
    replies: [],
  };
  const parentUri = asObject(asObject(record.value.reply).parent).uri;
  if (parents > 0 && typeof parentUri === "string") {
    const parent = recordByUri(store, parentUri);
    if (parent) node.parent = threadNode(store, baseUrl, parent, viewerDid, 0, parents - 1);
  }
  if (depth > 0) {
    const replies = postRecords(store)
      .filter((candidate) => asObject(asObject(candidate.value.reply).parent).uri === record.uri)
      .reverse()
      .map((reply) => threadNode(store, baseUrl, reply, viewerDid, depth - 1, 0));
    node.replies = replies;
  }
  return node;
}

function relationshipActors(store: Store, collection: "app.bsky.feed.like" | "app.bsky.feed.repost", uri: string) {
  return recordsByCollection(store, collection)
    .filter((record) => subjectUri(record) === uri)
    .map((record) => ({ record, actor: actorByRef(store, record.repo_did) }))
    .filter((row): row is { record: BlueskyRecord; actor: BlueskyActor } => Boolean(row.actor));
}

export function socialRoutes(ctx: RouteContext): void {
  const { app, store, baseUrl } = ctx;
  const bs = getBlueskyStore(store);

  app.get("/xrpc/app.bsky.actor.getProfile", (c) => {
    const result = requireActor(c, store, c.req.query("actor"));
    if (result.response) return result.response;
    return c.json(profileViewDetailed(store, result.actor!, optionalViewer(c, store)));
  });

  app.get("/xrpc/app.bsky.actor.getProfiles", (c) => {
    const refs = queryValues(c, "actors");
    if (refs.length === 0) return invalidRequest(c, "actors is required");
    if (refs.length > 25) return invalidRequest(c, "actors must contain at most 25 values");
    const viewer = optionalViewer(c, store);
    const profiles = refs
      .map((ref) => actorByRef(store, ref))
      .filter((actor): actor is BlueskyActor => Boolean(actor))
      .map((actor) => profileViewDetailed(store, actor, viewer));
    return c.json({ profiles });
  });

  app.get("/xrpc/app.bsky.actor.searchActors", (c) => {
    const term = (c.req.query("term") ?? c.req.query("q") ?? "").toLowerCase();
    const viewer = optionalViewer(c, store);
    const matches = bs.actors
      .all()
      .filter(
        (actor) =>
          !term ||
          actor.handle.toLowerCase().includes(term) ||
          actor.display_name.toLowerCase().includes(term) ||
          actor.description.toLowerCase().includes(term),
      )
      .sort((a, b) => a.handle.localeCompare(b.handle));
    const page = paginate(c, matches, 50, 100);
    return c.json({
      actors: page.items.map((actor) => profileView(store, actor, viewer)),
      ...(page.cursor ? { cursor: page.cursor } : {}),
    });
  });

  app.get("/xrpc/app.bsky.actor.searchActorsTypeahead", (c) => {
    const term = (c.req.query("term") ?? c.req.query("q") ?? "").toLowerCase();
    const viewer = optionalViewer(c, store);
    const matches = bs.actors
      .all()
      .filter(
        (actor) =>
          !term || actor.handle.toLowerCase().includes(term) || actor.display_name.toLowerCase().includes(term),
      )
      .sort((a, b) => a.handle.localeCompare(b.handle))
      .slice(0, 10);
    return c.json({ actors: matches.map((actor) => profileViewBasic(store, actor, viewer)) });
  });

  app.get("/xrpc/app.bsky.actor.getSuggestions", (c) => {
    const viewer = optionalViewer(c, store);
    const actors = bs.actors.all().filter((actor) => actor.did !== viewer);
    const page = paginate(c, actors, 50, 100);
    return c.json({
      actors: page.items.map((actor) => profileView(store, actor, viewer)),
      ...(page.cursor ? { cursor: page.cursor } : {}),
    });
  });

  app.get("/xrpc/app.bsky.actor.getPreferences", (c) => {
    const auth = requireBlueskyAuth(c, store);
    if (auth instanceof Response) return auth;
    const row = bs.preferences.findOneBy("did", auth.actor.did);
    return c.json({ preferences: row?.preferences ?? [] });
  });

  app.post("/xrpc/app.bsky.actor.putPreferences", async (c) => {
    const auth = requireBlueskyAuth(c, store);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object" || !Array.isArray((body as { preferences?: unknown }).preferences)) {
      return invalidRequest(c, "preferences must be an array");
    }
    const preferences = (body as { preferences: Array<Record<string, unknown>> }).preferences;
    const existing = bs.preferences.findOneBy("did", auth.actor.did);
    if (existing) bs.preferences.update(existing.id, { preferences });
    else bs.preferences.insert({ did: auth.actor.did, preferences });
    return c.body(null, 200);
  });

  app.get("/xrpc/app.bsky.graph.getFollows", (c) => {
    const result = requireActor(c, store, c.req.query("actor"));
    if (result.response) return result.response;
    const viewer = optionalViewer(c, store);
    const rows = recordsByCollection(store, "app.bsky.graph.follow")
      .filter((record) => record.repo_did === result.actor!.did)
      .map((record) => actorByRef(store, String(subjectDid(record) ?? "")))
      .filter((actor): actor is BlueskyActor => Boolean(actor));
    const page = paginate(c, rows, 50, 100);
    return c.json({
      subject: profileView(store, result.actor!, viewer),
      follows: page.items.map((actor) => profileView(store, actor, viewer)),
      ...(page.cursor ? { cursor: page.cursor } : {}),
    });
  });

  app.get("/xrpc/app.bsky.graph.getFollowers", (c) => {
    const result = requireActor(c, store, c.req.query("actor"));
    if (result.response) return result.response;
    const viewer = optionalViewer(c, store);
    const rows = recordsByCollection(store, "app.bsky.graph.follow")
      .filter((record) => subjectDid(record) === result.actor!.did)
      .map((record) => actorByRef(store, record.repo_did))
      .filter((actor): actor is BlueskyActor => Boolean(actor));
    const page = paginate(c, rows, 50, 100);
    return c.json({
      subject: profileView(store, result.actor!, viewer),
      followers: page.items.map((actor) => profileView(store, actor, viewer)),
      ...(page.cursor ? { cursor: page.cursor } : {}),
    });
  });

  app.get("/xrpc/app.bsky.feed.getPosts", (c) => {
    const uris = queryValues(c, "uris");
    if (uris.length === 0) return invalidRequest(c, "uris is required");
    if (uris.length > 25) return invalidRequest(c, "uris must contain at most 25 values");
    const viewer = optionalViewer(c, store);
    const posts = uris
      .map((uri) => recordByUri(store, uri))
      .filter((record): record is BlueskyRecord => Boolean(record && record.collection === "app.bsky.feed.post"))
      .map((record) => postView(store, baseUrl, record, viewer));
    return c.json({ posts });
  });

  app.get("/xrpc/app.bsky.feed.getPostThread", (c) => {
    const uri = c.req.query("uri");
    if (!uri) return invalidRequest(c, "uri is required");
    const record = recordByUri(store, uri);
    if (!record || record.collection !== "app.bsky.feed.post") return notFound(c, "Post not found", "NotFound");
    const depth = Math.max(0, Math.min(1000, Number(c.req.query("depth") ?? 6) || 0));
    const parentHeight = Math.max(0, Math.min(1000, Number(c.req.query("parentHeight") ?? 80) || 0));
    return c.json({ thread: threadNode(store, baseUrl, record, optionalViewer(c, store), depth, parentHeight) });
  });

  app.get("/xrpc/app.bsky.feed.getAuthorFeed", (c) => {
    const result = requireActor(c, store, c.req.query("actor"));
    if (result.response) return result.response;
    const viewer = optionalViewer(c, store);
    const filter = c.req.query("filter") ?? "posts_with_replies";
    const rows: Array<{ record: BlueskyRecord; sort: string; reason?: Record<string, unknown> }> = [];
    for (const record of postRecords(store).filter((row) => row.repo_did === result.actor!.did)) {
      const isReply = Boolean(record.value.reply);
      const hasMedia = Boolean(asObject(record.value.embed).$type);
      const hasVideo = asObject(record.value.embed).$type === "app.bsky.embed.video";
      if (filter === "posts_no_replies" && isReply) continue;
      if (filter === "posts_with_media" && !hasMedia) continue;
      if (filter === "posts_with_video" && !hasVideo) continue;
      rows.push({ record, sort: postSortValue(record) });
    }
    if (filter !== "posts_and_replies_only") {
      for (const repost of recordsByCollection(store, "app.bsky.feed.repost").filter(
        (row) => row.repo_did === result.actor!.did,
      )) {
        const target = recordByUri(store, subjectUri(repost));
        if (!target || target.collection !== "app.bsky.feed.post") continue;
        rows.push({
          record: target,
          sort: postSortValue(repost),
          reason: {
            $type: "app.bsky.feed.defs#reasonRepost",
            by: profileViewBasic(store, result.actor!, viewer),
            uri: repost.uri,
            cid: repost.cid,
            indexedAt: repost.indexed_at,
          },
        });
      }
    }
    rows.sort((a, b) => b.sort.localeCompare(a.sort));
    const page = paginate(c, rows, 50, 100);
    return c.json({
      feed: page.items.map((row) => feedPost(store, baseUrl, row.record, viewer, row.reason)),
      ...(page.cursor ? { cursor: page.cursor } : {}),
    });
  });

  app.get("/xrpc/app.bsky.feed.getTimeline", (c) => {
    const auth = requireBlueskyAuth(c, store);
    if (auth instanceof Response) return auth;
    const followed = new Set(
      recordsByCollection(store, "app.bsky.graph.follow")
        .filter((record) => record.repo_did === auth.actor.did)
        .map((record) => String(subjectDid(record) ?? "")),
    );
    followed.add(auth.actor.did);
    const rows = postRecords(store).filter((record) => followed.has(record.repo_did));
    const page = paginate(c, rows, 50, 100);
    return c.json({
      feed: page.items.map((record) => feedPost(store, baseUrl, record, auth.actor.did)),
      ...(page.cursor ? { cursor: page.cursor } : {}),
    });
  });

  app.get("/xrpc/app.bsky.feed.searchPosts", (c) => {
    const q = (c.req.query("q") ?? "").toLowerCase();
    const viewer = optionalViewer(c, store);
    let rows = postRecords(store);
    if (q)
      rows = rows.filter((record) =>
        String(record.value.text ?? "")
          .toLowerCase()
          .includes(q),
      );
    const author = c.req.query("author");
    if (author) {
      const actor = actorByRef(store, author);
      rows = actor ? rows.filter((record) => record.repo_did === actor.did) : [];
    }
    const tag = c.req.query("tag");
    if (tag)
      rows = rows.filter((record) =>
        String(record.value.text ?? "")
          .toLowerCase()
          .includes(`#${tag.toLowerCase()}`),
      );
    const lang = c.req.query("lang");
    if (lang) rows = rows.filter((record) => Array.isArray(record.value.langs) && record.value.langs.includes(lang));
    const since = c.req.query("since");
    if (since) rows = rows.filter((record) => String(record.value.createdAt ?? record.indexed_at) >= since);
    const until = c.req.query("until");
    if (until) rows = rows.filter((record) => String(record.value.createdAt ?? record.indexed_at) <= until);
    if ((c.req.query("sort") ?? "latest") === "top") {
      rows = [...rows].sort((a, b) => {
        const av = postView(store, baseUrl, a, viewer);
        const bv = postView(store, baseUrl, b, viewer);
        return Number(bv.likeCount) - Number(av.likeCount) || b.indexed_at.localeCompare(a.indexed_at);
      });
    }
    const page = paginate(c, rows, 25, 100);
    return c.json({
      hitsTotal: rows.length,
      posts: page.items.map((record) => postView(store, baseUrl, record, viewer)),
      ...(page.cursor ? { cursor: page.cursor } : {}),
    });
  });

  app.get("/xrpc/app.bsky.feed.getLikes", (c) => {
    const uri = c.req.query("uri");
    if (!uri) return invalidRequest(c, "uri is required");
    const target = recordByUri(store, uri);
    if (!target) return notFound(c, "Post not found", "NotFound");
    const viewer = optionalViewer(c, store);
    const rows = relationshipActors(store, "app.bsky.feed.like", uri);
    const page = paginate(c, rows, 50, 100);
    return c.json({
      uri,
      cid: target.cid,
      likes: page.items.map((row) => ({
        indexedAt: row.record.indexed_at,
        createdAt: typeof row.record.value.createdAt === "string" ? row.record.value.createdAt : row.record.created_at,
        actor: profileView(store, row.actor, viewer),
      })),
      ...(page.cursor ? { cursor: page.cursor } : {}),
    });
  });

  app.get("/xrpc/app.bsky.feed.getRepostedBy", (c) => {
    const uri = c.req.query("uri");
    if (!uri) return invalidRequest(c, "uri is required");
    const target = recordByUri(store, uri);
    if (!target) return notFound(c, "Post not found", "NotFound");
    const viewer = optionalViewer(c, store);
    const rows = relationshipActors(store, "app.bsky.feed.repost", uri);
    const page = paginate(c, rows, 50, 100);
    return c.json({
      uri,
      cid: target.cid,
      repostedBy: page.items.map((row) => profileView(store, row.actor, viewer)),
      ...(page.cursor ? { cursor: page.cursor } : {}),
    });
  });

  app.get("/xrpc/app.bsky.feed.getQuotes", (c) => {
    const uri = c.req.query("uri");
    if (!uri) return invalidRequest(c, "uri is required");
    const target = recordByUri(store, uri);
    if (!target) return notFound(c, "Post not found", "NotFound");
    const viewer = optionalViewer(c, store);
    const rows = postRecords(store).filter((record) => {
      const embed = asObject(record.value.embed);
      return asObject(embed.record).uri === uri || asObject(asObject(embed.media).record).uri === uri;
    });
    const page = paginate(c, rows, 50, 100);
    return c.json({
      uri,
      cid: target.cid,
      posts: page.items.map((record) => postView(store, baseUrl, record, viewer)),
      ...(page.cursor ? { cursor: page.cursor } : {}),
    });
  });

  app.get("/xrpc/app.bsky.notification.getUnreadCount", (c) => {
    const auth = requireBlueskyAuth(c, store);
    if (auth instanceof Response) return auth;
    const count = bs.notifications.all().filter((row) => row.recipient_did === auth.actor.did && !row.is_read).length;
    return c.json({ count });
  });

  app.get("/xrpc/app.bsky.notification.listNotifications", (c) => {
    const auth = requireBlueskyAuth(c, store);
    if (auth instanceof Response) return auth;
    const reasons = new Set(queryValues(c, "reasons"));
    const rows = bs.notifications
      .all()
      .filter((row) => row.recipient_did === auth.actor.did && (reasons.size === 0 || reasons.has(row.reason)))
      .sort((a, b) => b.indexed_at.localeCompare(a.indexed_at));
    const page = paginate(c, rows, 50, 100);
    const notifications = page.items.map((row) => {
      const author = actorByRef(store, row.author_did);
      return {
        uri: row.uri,
        cid: row.cid,
        author: author ? profileView(store, author, auth.actor.did) : { did: row.author_did, handle: "handle.invalid" },
        reason: row.reason,
        ...(row.reason_subject ? { reasonSubject: row.reason_subject } : {}),
        record: row.record,
        isRead: row.is_read,
        indexedAt: row.indexed_at,
        labels: [],
      };
    });
    const seenAt = store.getData<string>(`bluesky.seen.${auth.actor.did}`);
    return c.json({
      notifications,
      ...(page.cursor ? { cursor: page.cursor } : {}),
      priority: false,
      ...(seenAt ? { seenAt } : {}),
    });
  });

  app.post("/xrpc/app.bsky.notification.updateSeen", async (c) => {
    const auth = requireBlueskyAuth(c, store);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => null);
    const seenAt = body && typeof body.seenAt === "string" ? body.seenAt : new Date().toISOString();
    store.setData(`bluesky.seen.${auth.actor.did}`, seenAt);
    for (const row of bs.notifications.all()) {
      if (row.recipient_did === auth.actor.did && row.indexed_at <= seenAt)
        bs.notifications.update(row.id, { is_read: true });
    }
    return c.body(null, 200);
  });
}
