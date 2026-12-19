import type { Context, RouteContext } from "@emulators/core";
import { getLinkedInStore } from "../store.js";
import {
  authenticateLinkedIn,
  canUseAuthor,
  commentToApi,
  findPostByUrn,
  forbidden,
  invalidRequest,
  nextLinkedInId,
  normalizeUrnParam,
  notFound,
  parseBoundedInt,
  parseRestliList,
  personUrn,
  reactionToApi,
  restliPaging,
  unauthorized,
  unprocessable,
} from "../helpers.js";
import type { LinkedInComment, LinkedInPost } from "../entities.js";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function targetUrn(raw: string): string {
  return normalizeUrnParam(raw);
}

export function socialRoutes(ctx: RouteContext): void {
  const { app, store } = ctx;
  const ls = getLinkedInStore(store);

  const findComment = (urnOrId: string): LinkedInComment | undefined => {
    const normalized = normalizeUrnParam(urnOrId);
    const commentId = /,(\d+)\)+$/.exec(normalized)?.[1] ?? normalized;
    return ls.comments.findOneBy("comment_urn", normalized) ?? ls.comments.findOneBy("comment_id", commentId);
  };

  const resolveRoot = (urn: string): LinkedInPost | LinkedInComment | undefined => {
    return findPostByUrn(store, urn) ?? findComment(urn);
  };

  const rootForTarget = (target: LinkedInPost | LinkedInComment): string => {
    return "urn" in target ? target.urn : target.root_urn;
  };

  const createComment = async (c: Context) => {
    const object = targetUrn(c.req.param("urn"));
    const target = resolveRoot(object);
    if (!target) return notFound(c, "The target object does not exist.");
    const body = asRecord(await c.req.json().catch(() => ({})));
    const actor = typeof body.actor === "string" ? body.actor : "";
    if (!actor) return invalidRequest(c, "actor is required.");
    const authenticated = authenticateLinkedIn(c, store, ctx.tokenMap);
    if (!authenticated) return unauthorized(c);
    if (actor !== personUrn(authenticated.user) && !canUseAuthor(store, authenticated, actor)) {
      return forbidden(c, "The token cannot comment as this actor.");
    }
    const message = asRecord(body.message);
    const text = typeof message.text === "string" ? message.text : "";
    if (!text.trim()) return invalidRequest(c, "message.text is required.");
    if (Buffer.byteLength(text, "utf8") > 12500) return unprocessable(c, "message.text must be 12500 bytes or fewer.");
    const content = asArray(body.content);
    if (content.length > 1) return unprocessable(c, "Only one comment content entity is supported.");
    const root = rootForTarget(target);
    const rootPost = findPostByUrn(store, root);
    if (rootPost?.comments_state === "CLOSED") return forbidden(c, "Comments are closed on this thread.");
    const id = nextLinkedInId(store);
    const commentUrn = `urn:li:comment:(${object},${id})`;
    const comment = ls.comments.insert({
      comment_id: id,
      comment_urn: commentUrn,
      actor,
      agent: typeof body.agent === "string" ? body.agent : null,
      object_urn: object,
      parent_comment: "comment_urn" in target ? target.comment_urn : null,
      root_urn: root,
      text,
      attributes: asArray(message.attributes),
      content,
      created_time: Date.now(),
      last_modified_time: Date.now(),
      deleted: false,
    });
    const reactions = ls.reactions.all().filter((reaction) => reaction.root === comment.comment_urn);
    return new Response(JSON.stringify(commentToApi(comment, reactions)), {
      status: 201,
      headers: {
        "Content-Type": "application/json",
        "x-restli-id": comment.comment_urn,
        "x-linkedin-id": comment.comment_id,
      },
    });
  };

  const listComments = (c: Context) => {
    const object = targetUrn(c.req.param("urn"));
    const target = resolveRoot(object);
    if (!target) return notFound(c, "The target object does not exist.");
    const ids = parseRestliList(c.req.query("ids"));
    if (ids.length > 0) {
      const rows = ids
        .map((id) => ls.comments.findOneBy("comment_id", id) ?? findComment(id))
        .filter((comment): comment is LinkedInComment => Boolean(comment && !comment.deleted));
      return c.json({
        statuses: {},
        results: Object.fromEntries(rows.map((comment) => [comment.comment_id, commentToApi(comment)])),
        errors: {},
      });
    }
    let rows = ls.comments.all().filter((comment) => comment.object_urn === object && !comment.deleted);
    if ("comment_urn" in target) rows = rows.filter((comment) => comment.parent_comment === target.comment_urn);
    const start = parseBoundedInt(c.req.query("start"), 0, 0, 100000);
    const count = parseBoundedInt(c.req.query("count"), 10, 1, 100);
    const page = rows.slice(start, start + count);
    return c.json({
      elements: page.map((comment) =>
        commentToApi(
          comment,
          ls.reactions.all().filter((reaction) => reaction.root === comment.comment_urn),
        ),
      ),
      ...restliPaging(rows.length, start, count),
    });
  };

  const readComment = (c: Context) => {
    const object = targetUrn(c.req.param("urn"));
    const comment = ls.comments.findOneBy("comment_id", c.req.param("commentId"));
    if (!comment || comment.deleted || comment.object_urn !== object) return notFound(c, "Comment not found.");
    return c.json(
      commentToApi(
        comment,
        ls.reactions.all().filter((reaction) => reaction.root === comment.comment_urn),
      ),
    );
  };

  const socialActionsSummary = (c: Context) => {
    const entity = targetUrn(c.req.param("urn"));
    if (!resolveRoot(entity)) return notFound(c, "The target object does not exist.");
    const comments = ls.comments.all().filter((comment) => comment.root_urn === entity && !comment.deleted);
    const reactions = ls.reactions.all().filter((reaction) => reaction.root === entity);
    const likeUrns = reactions.map((reaction) => `urn:li:like:(${reaction.actor},${reaction.root})`);
    return c.json({
      likesSummary: {
        aggregatedTotalLikes: reactions.length,
        selectedLikes: likeUrns,
        likedByCurrentUser: false,
        totalLikes: reactions.length,
      },
      commentsSummary: {
        aggregatedTotalComments: comments.length,
        totalFirstLevelComments: comments.filter((comment) => !comment.parent_comment).length,
      },
    });
  };

  for (const prefix of ["/rest", "/v2"]) {
    app.post(`${prefix}/socialActions/:urn/comments`, createComment);
    app.get(`${prefix}/socialActions/:urn/comments`, listComments);
    app.get(`${prefix}/socialActions/:urn/comments/:commentId`, readComment);
    app.get(`${prefix}/socialActions/:urn`, socialActionsSummary);
  }

  const updateComment = async (c: Context) => {
    const comment = findComment(c.req.param("urn"));
    if (!comment || comment.deleted) return notFound(c, "Comment not found.");
    const authenticated = authenticateLinkedIn(c, store, ctx.tokenMap);
    if (!authenticated) return unauthorized(c);
    if (comment.actor !== personUrn(authenticated.user) && !canUseAuthor(store, authenticated, comment.actor)) {
      return forbidden(c, "The token cannot update this comment.");
    }
    if ((c.req.header("X-Restli-Method") ?? "").toUpperCase() !== "PARTIAL_UPDATE" && c.req.method !== "PATCH") {
      return invalidRequest(c, "X-Restli-Method must be PARTIAL_UPDATE.");
    }
    const body = asRecord(await c.req.json().catch(() => ({})));
    const patch = asRecord(body.patch);
    const set = asRecord(patch.$set);
    const message = asRecord(set.message);
    const updates: Partial<LinkedInComment> = { last_modified_time: Date.now() };
    if (typeof message.text === "string") {
      if (!message.text.trim()) return invalidRequest(c, "message.text is required.");
      if (Buffer.byteLength(message.text, "utf8") > 12500)
        return unprocessable(c, "message.text must be 12500 bytes or fewer.");
      updates.text = message.text;
    }
    if (Array.isArray(set.content)) updates.content = set.content;
    ls.comments.update(comment.id, updates);
    return c.body(null, 200);
  };
  app.patch("/rest/comments/:urn", updateComment);
  app.post("/rest/comments/:urn", updateComment);

  app.delete("/rest/comments/:urn", (c) => {
    const comment = findComment(c.req.param("urn"));
    if (!comment || comment.deleted) return notFound(c, "Comment not found.");
    const authenticated = authenticateLinkedIn(c, store, ctx.tokenMap);
    if (!authenticated) return unauthorized(c);
    if (comment.actor !== personUrn(authenticated.user) && !canUseAuthor(store, authenticated, comment.actor)) {
      return forbidden(c, "The token cannot delete this comment.");
    }
    ls.comments.update(comment.id, { deleted: true });
    return c.body(null, 204);
  });

  const metadataFor = (entity: string): Record<string, unknown> => {
    const normalized = normalizeUrnParam(entity);
    const comments = ls.comments.all().filter((comment) => comment.root_urn === normalized && !comment.deleted);
    const nested = ls.comments.all().filter((comment) => comment.comment_urn === normalized);
    const relevant =
      nested.length > 0
        ? ls.comments.all().filter((comment) => comment.parent_comment === normalized && !comment.deleted)
        : comments;
    const reactions = ls.reactions.all().filter((reaction) => reaction.root === normalized);
    const reactionSummaries = Object.fromEntries(
      [...new Set(reactions.map((reaction) => reaction.reaction_type))].map((type) => [
        type,
        { reactionType: type, count: reactions.filter((reaction) => reaction.reaction_type === type).length },
      ]),
    );
    const post = findPostByUrn(store, normalized);
    return {
      commentsState: post?.comments_state ?? "OPEN",
      entity: normalized,
      reactionSummaries,
      commentSummary: {
        count: relevant.length,
        topLevelCount: relevant.filter((comment) => !comment.parent_comment).length,
      },
    };
  };

  const readMetadata = (c: Context) => c.json(metadataFor(c.req.param("urn")));
  app.get("/rest/socialMetadata/:urn", readMetadata);
  app.get("/v2/socialMetadata/:urn", readMetadata);

  const batchMetadata = (c: Context) => {
    const ids = parseRestliList(c.req.query("ids"));
    return c.json({
      statuses: {},
      results: Object.fromEntries(ids.map((id) => [normalizeUrnParam(id), metadataFor(id)])),
      errors: {},
    });
  };
  app.get("/rest/socialMetadata", batchMetadata);
  app.get("/v2/socialMetadata", batchMetadata);

  app.post("/rest/socialMetadata/:urn", async (c) => {
    const entity = normalizeUrnParam(c.req.param("urn"));
    const post = findPostByUrn(store, entity);
    if (!post) return notFound(c, "Thread not found.");
    const authenticated = authenticateLinkedIn(c, store, ctx.tokenMap);
    if (!authenticated) return unauthorized(c);
    if (!canUseAuthor(store, authenticated, post.author)) return forbidden(c, "The token cannot update this thread.");
    const body = asRecord(await c.req.json().catch(() => ({})));
    const set = asRecord(asRecord(body.patch).$set);
    const state = set.commentsState;
    if (state !== "OPEN" && state !== "CLOSED") return invalidRequest(c, "commentsState must be OPEN or CLOSED.");
    ls.posts.update(post.id, { comments_state: state });
    if (state === "CLOSED") {
      for (const comment of ls.comments.all().filter((row) => row.root_urn === entity)) {
        ls.comments.update(comment.id, { deleted: true });
      }
    }
    return c.body(null, 202);
  });

  const allowedReactions = new Set(["LIKE", "PRAISE", "EMPATHY", "INTEREST", "APPRECIATION", "ENTERTAINMENT"]);

  const createReaction = async (c: Context) => {
    const authenticated = authenticateLinkedIn(c, store, ctx.tokenMap);
    if (!authenticated) return unauthorized(c);
    const actorQuery = c.req.query("actor");
    const actor = actorQuery ? normalizeUrnParam(actorQuery) : personUrn(authenticated.user);
    if (actor !== personUrn(authenticated.user) && !canUseAuthor(store, authenticated, actor)) {
      return forbidden(c, "The token cannot react as this actor.");
    }
    const body = asRecord(await c.req.json().catch(() => ({})));
    const root = typeof body.root === "string" ? normalizeUrnParam(body.root) : "";
    const reactionType = typeof body.reactionType === "string" ? body.reactionType : "";
    if (!root) return invalidRequest(c, "root is required.");
    if (!allowedReactions.has(reactionType)) return invalidRequest(c, "reactionType is invalid.");
    if (!resolveRoot(root)) return notFound(c, "The reaction target does not exist.");
    const existing = ls.reactions.all().find((reaction) => reaction.actor === actor && reaction.root === root);
    const reaction = existing
      ? ls.reactions.update(existing.id, { reaction_type: reactionType, last_modified_time: Date.now() })!
      : ls.reactions.insert({
          actor,
          root,
          reaction_type: reactionType,
          created_time: Date.now(),
          last_modified_time: Date.now(),
        });
    return c.json(reactionToApi(reaction), 201);
  };
  app.post("/rest/reactions", createReaction);
  app.post("/v2/reactions", createReaction);

  const listReactions = (c: Context) => {
    const roots = parseRestliList(c.req.query("roots") ?? c.req.query("root")).map(normalizeUrnParam);
    let rows = ls.reactions.all();
    if (roots.length > 0) rows = rows.filter((reaction) => roots.includes(reaction.root));
    const actor = c.req.query("actor") ? normalizeUrnParam(c.req.query("actor")!) : null;
    if (actor) rows = rows.filter((reaction) => reaction.actor === actor);
    return c.json({ elements: rows.map(reactionToApi), ...restliPaging(rows.length, 0, rows.length || 10) });
  };
  app.get("/rest/reactions", listReactions);
  app.get("/v2/reactions", listReactions);

  const deleteReaction = (c: Context) => {
    const authenticated = authenticateLinkedIn(c, store, ctx.tokenMap);
    if (!authenticated) return unauthorized(c);
    const key = normalizeUrnParam(c.req.param("key"));
    const actor =
      key.match(/actor=([^,)]+)/)?.[1] ?? key.match(/^\((urn:li:[^,]+),/)?.[1] ?? personUrn(authenticated.user);
    const root = key.match(/root=([^,)]+)/)?.[1] ?? key.match(/,(urn:li:[^)]+)\)$/)?.[1] ?? c.req.query("root") ?? "";
    const reaction = ls.reactions
      .all()
      .find((row) => row.actor === actor && (!root || row.root === normalizeUrnParam(root)));
    if (!reaction) return notFound(c, "Reaction not found.");
    ls.reactions.delete(reaction.id);
    return c.body(null, 204);
  };
  app.delete("/rest/reactions/:key", deleteReaction);
  app.delete("/v2/reactions/:key", deleteReaction);

  const createLegacyLike = async (c: Context) => {
    const authenticated = authenticateLinkedIn(c, store, ctx.tokenMap);
    if (!authenticated) return unauthorized(c);
    const body = asRecord(await c.req.json().catch(() => ({})));
    const actor = typeof body.actor === "string" ? body.actor : personUrn(authenticated.user);
    const root = typeof body.object === "string" ? normalizeUrnParam(body.object) : "";
    if (!root) return invalidRequest(c, "object is required.");
    if (!resolveRoot(root)) return notFound(c, "The like target does not exist.");
    const existing = ls.reactions.all().find((reaction) => reaction.actor === actor && reaction.root === root);
    if (!existing) {
      ls.reactions.insert({
        actor,
        root,
        reaction_type: "LIKE",
        created_time: Date.now(),
        last_modified_time: Date.now(),
      });
    }
    return c.body(null, 201);
  };
  app.post("/v2/likes", createLegacyLike);
  app.post("/rest/likes", createLegacyLike);

  const deleteLegacyLike = (c: Context) => deleteReaction(c);
  app.delete("/v2/likes/:key", deleteLegacyLike);
  app.delete("/rest/likes/:key", deleteLegacyLike);
}
