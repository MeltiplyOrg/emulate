import type { Context, RouteContext } from "@emulators/core";
import { getLinkedInStore } from "../store.js";
import {
  authenticateLinkedIn,
  canUseAuthor,
  findPostByUrn,
  forbidden,
  invalidRequest,
  nextLinkedInId,
  normalizeUrnParam,
  notFound,
  parseBoundedInt,
  parseRestliList,
  postToApi,
  restliPaging,
  unauthorized,
  unprocessable,
} from "../helpers.js";
import type { LinkedInPost } from "../entities.js";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function visibilityOf(value: unknown): string {
  if (typeof value === "string") return value;
  const record = asRecord(value);
  return String(record["com.linkedin.ugc.MemberNetworkVisibility"] ?? record.code ?? "PUBLIC").toUpperCase();
}

function legacyCommentary(body: Record<string, unknown>, legacyType: "ugc" | "share"): string {
  if (legacyType === "share")
    return String(asRecord(body.text).text ?? asRecord(asRecord(body.content).comment).text ?? "");
  const specific = asRecord(body.specificContent);
  const share = asRecord(specific["com.linkedin.ugc.ShareContent"]);
  return String(asRecord(share.shareCommentary).text ?? "");
}

function legacyContent(body: Record<string, unknown>): Record<string, unknown> | null {
  const specific = asRecord(body.specificContent);
  const share = asRecord(specific["com.linkedin.ugc.ShareContent"]);
  const category = String(share.shareMediaCategory ?? "NONE");
  const media = asArray(share.media).map(asRecord);
  if (category === "IMAGE") {
    const images = media
      .map((item) => ({ id: item.media, ...(item.description ? { altText: asRecord(item.description).text } : {}) }))
      .filter((item) => typeof item.id === "string");
    if (images.length === 1) return { media: images[0] };
    if (images.length > 1) return { multiImage: { images } };
  }
  if (category === "ARTICLE" || category === "RICH") {
    const first = media[0] ?? {};
    return {
      article: {
        source: first.originalUrl,
        ...(first.title ? { title: asRecord(first.title).text } : {}),
        ...(first.description ? { description: asRecord(first.description).text } : {}),
      },
    };
  }
  if (category === "VIDEO") {
    const first = media[0] ?? {};
    return first.media ? { media: { id: first.media } } : null;
  }
  if (category === "CAROUSEL") {
    return {
      multiImage: {
        images: media.filter((item) => typeof item.media === "string").map((item) => ({ id: item.media })),
      },
    };
  }
  return null;
}

function collectMediaUrns(value: unknown, output = new Set<string>()): Set<string> {
  if (!value) return output;
  if (typeof value === "string") {
    if (/^urn:li:(image|video|document|digitalmediaAsset):/.test(value)) output.add(value);
    return output;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectMediaUrns(item, output);
    return output;
  }
  if (typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) collectMediaUrns(item, output);
  }
  return output;
}

function createdResponse(urn: string): Response {
  return new Response(null, {
    status: 201,
    headers: {
      "x-restli-id": urn,
      "x-linkedin-id": urn,
      Location: `/rest/posts/${encodeURIComponent(urn)}`,
    },
  });
}

export function postRoutes(ctx: RouteContext): void {
  const { app, store } = ctx;
  const ls = getLinkedInStore(store);

  const requirePostAuth = (c: Context, author: string) => {
    const authenticated = authenticateLinkedIn(c, store, ctx.tokenMap);
    if (!authenticated) return { error: unauthorized(c) };
    if (!canUseAuthor(store, authenticated, author))
      return { error: forbidden(c, "The token cannot post as this author.") };
    return { auth: authenticated };
  };

  const createModernPost = async (c: Context) => {
    const body = asRecord(await c.req.json().catch(() => ({})));
    const author = typeof body.author === "string" ? body.author : "";
    if (!author) return invalidRequest(c, "author is required.");
    const checked = requirePostAuth(c, author);
    if (checked.error) return checked.error;

    const commentary = typeof body.commentary === "string" ? body.commentary : "";
    if (Buffer.byteLength(commentary, "utf8") > 3000)
      return unprocessable(c, "commentary must be 3000 bytes or fewer.");
    const visibility = visibilityOf(body.visibility ?? "PUBLIC");
    if (!["PUBLIC", "CONNECTIONS", "LOGGED_IN", "CONTAINER"].includes(visibility)) {
      return unprocessable(c, "visibility must be PUBLIC, CONNECTIONS, LOGGED_IN, or CONTAINER.");
    }
    const lifecycleState = typeof body.lifecycleState === "string" ? body.lifecycleState : "PUBLISHED";
    if (!["PUBLISHED", "DRAFT", "PUBLISH_REQUESTED"].includes(lifecycleState)) {
      return unprocessable(c, "lifecycleState is not supported.");
    }
    const content = body.content ? asRecord(body.content) : null;
    for (const urn of collectMediaUrns(content)) {
      const media = ls.media.findOneBy("urn", urn);
      if (!media) return unprocessable(c, `Media ${urn} does not exist.`);
      if (media.owner !== author) return forbidden(c, `Media ${urn} is not owned by the post author.`);
      if (media.status !== "AVAILABLE" && media.status !== "ALLOWED") {
        return unprocessable(c, `Media ${urn} is still processing.`);
      }
    }

    const id = nextLinkedInId(store);
    const type =
      body.container || content?.video || (content?.media && asRecord(content.media).id?.toString().includes("video"))
        ? "ugcPost"
        : "share";
    const urn = `urn:li:${type}:${id}`;
    ls.posts.insert({
      post_id: id,
      urn,
      author,
      commentary,
      visibility,
      distribution:
        body.distribution && typeof body.distribution === "object"
          ? asRecord(body.distribution)
          : { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      content,
      lifecycle_state: lifecycleState,
      is_reshare_disabled_by_author: body.isReshareDisabledByAuthor === true,
      reshare_context: body.reshareContext ? asRecord(body.reshareContext) : null,
      ad_context: body.adContext ? asRecord(body.adContext) : null,
      container: typeof body.container === "string" ? body.container : null,
      published_at: Date.now(),
      last_modified_at_ms: Date.now(),
      lifecycle_state_info: {},
      legacy_ugc: null,
      legacy_share: null,
      comments_state: "OPEN",
    });
    return createdResponse(urn);
  };

  app.post("/rest/posts", (c) => {
    if (c.req.query("action") === "edit") return invalidRequest(c, "The post URN is required for edit.");
    return createModernPost(c);
  });

  app.get("/rest/posts/:urn", (c) => {
    const post = findPostByUrn(store, c.req.param("urn"));
    if (!post) return notFound(c, "Post not found.");
    return c.json(postToApi(post));
  });

  app.get("/rest/posts", (c) => {
    const ids = parseRestliList(c.req.query("ids"));
    if (ids.length > 0) {
      const rows = ids.map((urn) => findPostByUrn(store, urn)).filter((post): post is LinkedInPost => Boolean(post));
      return c.json({
        statuses: {},
        results: Object.fromEntries(rows.map((post) => [post.urn, postToApi(post)])),
        errors: {},
      });
    }
    const author = normalizeUrnParam(c.req.query("author") ?? "");
    const q = c.req.query("q");
    if (q && q !== "author" && q !== "authors") return invalidRequest(c, "Only author queries are supported.");
    let rows = ls.posts.all().filter((post) => !post.legacy_ugc && !post.legacy_share);
    if (author) rows = rows.filter((post) => post.author === author);
    const start = parseBoundedInt(c.req.query("start"), 0, 0, 100000);
    const count = parseBoundedInt(c.req.query("count"), 10, 1, 100);
    const page = rows.slice(start, start + count);
    return c.json({ elements: page.map(postToApi), ...restliPaging(rows.length, start, count) });
  });

  const patchPost = async (c: Context) => {
    if ((c.req.header("X-Restli-Method") ?? "").toUpperCase() !== "PARTIAL_UPDATE" && c.req.method !== "PATCH") {
      return invalidRequest(c, "X-Restli-Method must be PARTIAL_UPDATE.");
    }
    const post = findPostByUrn(store, c.req.param("urn"));
    if (!post) return notFound(c, "Post not found.");
    const authenticated = authenticateLinkedIn(c, store, ctx.tokenMap);
    if (!authenticated) return unauthorized(c);
    if (!canUseAuthor(store, authenticated, post.author)) return forbidden(c, "The token cannot update this post.");
    const body = asRecord(await c.req.json().catch(() => ({})));
    const patch = asRecord(body.patch);
    const set = asRecord(patch.$set);
    const updates: Partial<LinkedInPost> = { last_modified_at_ms: Date.now() };
    if (typeof set.commentary === "string") {
      if (Buffer.byteLength(set.commentary, "utf8") > 3000)
        return unprocessable(c, "commentary must be 3000 bytes or fewer.");
      updates.commentary = set.commentary;
    }
    if (typeof set.lifecycleState === "string") updates.lifecycle_state = set.lifecycleState;
    if (typeof set.isReshareDisabledByAuthor === "boolean")
      updates.is_reshare_disabled_by_author = set.isReshareDisabledByAuthor;
    if (set.content && typeof set.content === "object") updates.content = asRecord(set.content);
    ls.posts.update(post.id, updates);
    return c.body(null, 200);
  };
  app.patch("/rest/posts/:urn", patchPost);
  app.post("/rest/posts/:urn", patchPost);

  app.delete("/rest/posts/:urn", (c) => {
    const post = findPostByUrn(store, c.req.param("urn"));
    if (!post) return notFound(c, "Post not found.");
    const authenticated = authenticateLinkedIn(c, store, ctx.tokenMap);
    if (!authenticated) return unauthorized(c);
    if (!canUseAuthor(store, authenticated, post.author)) return forbidden(c, "The token cannot delete this post.");
    ls.posts.update(post.id, { lifecycle_state: "DELETED", comments_state: "DELETED" });
    return c.body(null, 204);
  });

  const createLegacyPost = async (c: Context, legacyType: "ugc" | "share") => {
    const body = asRecord(await c.req.json().catch(() => ({})));
    const author = typeof body.author === "string" ? body.author : "";
    if (!author) return invalidRequest(c, "author is required.");
    const checked = requirePostAuth(c, author);
    if (checked.error) return checked.error;
    const commentary = legacyCommentary(body, legacyType);
    if (Buffer.byteLength(commentary, "utf8") > 3000)
      return unprocessable(c, "Commentary must be 3000 bytes or fewer.");
    const content = legacyType === "ugc" ? legacyContent(body) : null;
    for (const urn of collectMediaUrns(content)) {
      const media = ls.media.findOneBy("urn", urn);
      if (!media) return unprocessable(c, `Media ${urn} does not exist.`);
      if (media.owner !== author) return forbidden(c, `Media ${urn} is not owned by the post author.`);
      if (media.status !== "AVAILABLE" && media.status !== "ALLOWED") {
        return unprocessable(c, `Media ${urn} is still processing.`);
      }
    }
    const id = nextLinkedInId(store);
    const urn = `urn:li:${legacyType === "ugc" ? "ugcPost" : "share"}:${id}`;
    ls.posts.insert({
      post_id: id,
      urn,
      author,
      commentary,
      visibility: visibilityOf(body.visibility),
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      content,
      lifecycle_state: String(body.lifecycleState ?? "PUBLISHED"),
      is_reshare_disabled_by_author: false,
      reshare_context: null,
      ad_context: null,
      container: null,
      published_at: Date.now(),
      last_modified_at_ms: Date.now(),
      lifecycle_state_info: {},
      legacy_ugc: legacyType === "ugc" ? body : null,
      legacy_share: legacyType === "share" ? body : null,
      comments_state: "OPEN",
    });
    return new Response(JSON.stringify({ id: urn }), {
      status: 201,
      headers: {
        "Content-Type": "application/json",
        "x-restli-id": urn,
        "x-linkedin-id": urn,
      },
    });
  };
  app.post("/v2/ugcPosts", (c) => createLegacyPost(c, "ugc"));
  app.post("/rest/ugcPosts", (c) => createLegacyPost(c, "ugc"));
  app.post("/v2/shares", (c) => createLegacyPost(c, "share"));
  app.post("/rest/shares", (c) => createLegacyPost(c, "share"));

  const legacyApi = (post: LinkedInPost): Record<string, unknown> => {
    if (post.legacy_ugc)
      return {
        ...post.legacy_ugc,
        id: post.urn,
        created: { time: post.published_at },
        lastModified: { time: post.last_modified_at_ms },
      };
    if (post.legacy_share)
      return {
        ...post.legacy_share,
        id: post.urn,
        created: { time: post.published_at },
        activity: `urn:li:activity:${post.post_id}`,
      };
    return { ...postToApi(post), id: post.urn };
  };

  const readLegacy = (c: Context) => {
    const urn = normalizeUrnParam(c.req.param("urn"));
    const post = findPostByUrn(store, urn);
    if (!post) return notFound(c, "Post not found.");
    return c.json(legacyApi(post));
  };
  app.get("/v2/ugcPosts/:urn", (c) => readLegacy(c));
  app.get("/rest/ugcPosts/:urn", (c) => readLegacy(c));
  app.get("/v2/shares/:urn", (c) => readLegacy(c));
  app.get("/rest/shares/:urn", (c) => readLegacy(c));

  app.get("/v2/ugcPosts", (c) => {
    const authors = parseRestliList(c.req.query("authors")).map((author) =>
      author.replace(/^urn:li:(person|organization):/, ""),
    );
    let rows = ls.posts.all().filter((post) => post.legacy_ugc);
    if (authors.length > 0) rows = rows.filter((post) => authors.some((author) => post.author.endsWith(`:${author}`)));
    return c.json({ elements: rows.map(legacyApi), ...restliPaging(rows.length, 0, rows.length || 10) });
  });

  app.delete("/v2/ugcPosts/:urn", (c) => {
    const post = findPostByUrn(store, c.req.param("urn"));
    if (!post) return notFound(c, "Post not found.");
    ls.posts.update(post.id, { lifecycle_state: "DELETED" });
    return c.body(null, 204);
  });
}
