import type { RouteContext, Store } from "@emulators/core";
import {
  forbidden,
  includesForPosts,
  invalidRequest,
  nextXId,
  paginatePosts,
  postById,
  postToApi,
  queryList,
  requestedFields,
  requireXAuth,
  resourceNotFound,
  tweetLength,
  userByAnyId,
} from "../helpers.js";
import type { XAuthContext } from "../helpers.js";
import { getXStore } from "../store.js";
import { addRelationship, relationshipTargets, removeRelationship } from "../social-utils.js";
import type { XPost } from "../entities.js";

function postResponse(c: Parameters<Parameters<RouteContext["app"]["get"]>[1]>[0], store: Store, post: XPost) {
  const postFields = requestedFields(c, "tweet.fields", "post.fields");
  const userFields = requestedFields(c, "user.fields");
  const mediaFields = requestedFields(c, "media.fields");
  const expansions = new Set(queryList(c, "expansions"));
  const includes = includesForPosts(store, [post], userFields, mediaFields, expansions, postFields);
  return {
    data: postToApi(post, postFields),
    ...(Object.keys(includes).length > 0 ? { includes } : {}),
  };
}

export function listPostsResponse(
  c: Parameters<Parameters<RouteContext["app"]["get"]>[1]>[0],
  store: Store,
  posts: XPost[],
) {
  const postFields = requestedFields(c, "tweet.fields", "post.fields");
  const userFields = requestedFields(c, "user.fields");
  const mediaFields = requestedFields(c, "media.fields");
  const page = paginatePosts(c, posts);
  const includes = includesForPosts(
    store,
    page.items,
    userFields,
    mediaFields,
    new Set(queryList(c, "expansions")),
    postFields,
  );
  return {
    data: page.items.map((post) => postToApi(post, postFields)),
    ...(Object.keys(includes).length > 0 ? { includes } : {}),
    meta: page.meta,
  };
}

function createRetweet(store: Store, auth: XAuthContext, source: XPost): XPost {
  const xs = getXStore(store);
  addRelationship(store, "retweet", auth.user.x_id, source.x_id);
  const existing = xs.posts
    .all()
    .find(
      (post) =>
        post.author_id === auth.user.x_id &&
        !post.deleted &&
        post.referenced_posts.some((ref) => ref.type === "retweeted" && ref.id === source.x_id),
    );
  if (existing) return existing;
  const id = nextXId(store);
  const sourceAuthor = userByAnyId(store, source.author_id);
  const retweetText = `RT @${sourceAuthor?.username ?? "unknown"}: ${source.text}`;
  return xs.posts.insert({
    x_id: id,
    author_id: auth.user.x_id,
    text: retweetText,
    conversation_id: source.conversation_id,
    in_reply_to_user_id: null,
    referenced_posts: [{ type: "retweeted", id: source.x_id }],
    media_keys: source.media_keys,
    poll: source.poll,
    community_id: null,
    reply_settings: null,
    possibly_sensitive: source.possibly_sensitive,
    nullcast: false,
    hidden: false,
    deleted: false,
    source: "emulate",
    lang: source.lang,
    like_count: 0,
    retweet_count: 0,
    reply_count: 0,
    quote_count: 0,
    bookmark_count: 0,
    impression_count: 0,
    edit_history_post_ids: [id],
    note_text: source.note_text,
    article_id: null,
    draft: false,
  });
}

function removeRetweet(store: Store, auth: XAuthContext, sourceId: string): void {
  const xs = getXStore(store);
  removeRelationship(store, "retweet", auth.user.x_id, sourceId);
  for (const post of xs.posts.all()) {
    if (
      post.author_id === auth.user.x_id &&
      post.referenced_posts.some((ref) => ref.type === "retweeted" && ref.id === sourceId)
    ) {
      xs.posts.update(post.id, { deleted: true });
    }
  }
}

function createPost(
  store: Store,
  auth: XAuthContext,
  input: Record<string, unknown>,
): { post?: XPost; error?: Response } {
  const xs = getXStore(store);
  const text = typeof input.text === "string" ? input.text : "";
  const mediaInput =
    typeof input.media === "object" && input.media !== null ? (input.media as Record<string, unknown>) : {};
  const mediaIds = Array.isArray(mediaInput.media_ids) ? mediaInput.media_ids.map(String) : [];
  const pollInput =
    typeof input.poll === "object" && input.poll !== null ? (input.poll as Record<string, unknown>) : undefined;
  const quoteId =
    typeof input.quote_tweet_id === "string"
      ? input.quote_tweet_id
      : typeof input.quote_post_id === "string"
        ? input.quote_post_id
        : undefined;
  const replyInput =
    typeof input.reply === "object" && input.reply !== null ? (input.reply as Record<string, unknown>) : {};
  const replyToId =
    typeof replyInput.in_reply_to_tweet_id === "string"
      ? replyInput.in_reply_to_tweet_id
      : typeof replyInput.in_reply_to_post_id === "string"
        ? replyInput.in_reply_to_post_id
        : undefined;

  if (!text && mediaIds.length === 0 && !pollInput) {
    throw Object.assign(new Error("Your post text is invalid."), { code: "invalid_text" });
  }
  if (text && tweetLength(text) > 280) {
    throw Object.assign(new Error("Your post text is too long."), { code: "too_long" });
  }
  if (pollInput && mediaIds.length > 0) {
    throw Object.assign(new Error("Attachments cannot contain both media and a poll."), {
      code: "invalid_attachments",
    });
  }
  if (quoteId && replyToId) {
    throw Object.assign(new Error("A post cannot both quote and reply."), { code: "invalid_references" });
  }

  const duplicate = xs.posts
    .all()
    .find((post) => post.author_id === auth.user.x_id && post.text === text && !post.deleted && !post.draft);
  if (duplicate) {
    throw Object.assign(new Error("Status is a duplicate."), { code: 187 });
  }

  const mediaKeys: string[] = [];
  for (const mediaId of mediaIds) {
    const media = xs.media.findOneBy("media_id", mediaId) ?? xs.media.findOneBy("media_key", mediaId);
    if (!media) {
      throw Object.assign(new Error(`Media with ID ${mediaId} was not found.`), {
        code: "media_not_found",
        value: mediaId,
      });
    }
    if (media.type !== "photo" && !media.finalized) {
      throw Object.assign(new Error(`Media with ID ${mediaId} has not been finalized.`), {
        code: "media_not_ready",
        value: mediaId,
      });
    }
    if (media.user_id !== auth.user.x_id && !media.additional_owners.includes(auth.user.x_id)) {
      throw Object.assign(new Error(`Media with ID ${mediaId} is not available to this account.`), {
        code: "media_forbidden",
        value: mediaId,
      });
    }
    if (media.expires_at <= Date.now()) {
      throw Object.assign(new Error(`Media with ID ${mediaId} has expired.`), {
        code: "media_expired",
        value: mediaId,
      });
    }
    mediaKeys.push(media.media_key);
  }

  const referencedPosts: XPost["referenced_posts"] = [];
  let inReplyToUserId: string | null = null;
  let conversationId: string | null = null;
  if (replyToId) {
    const replied = postById(store, replyToId);
    if (!replied || replied.deleted)
      throw Object.assign(new Error(`The post with ID ${replyToId} was not found.`), {
        code: "reference_not_found",
        value: replyToId,
      });
    referencedPosts.push({ type: "replied_to", id: replied.x_id });
    inReplyToUserId = replied.author_id;
    conversationId = replied.conversation_id;
    xs.posts.update(replied.id, { reply_count: replied.reply_count + 1 });
  }
  if (quoteId) {
    const quoted = postById(store, quoteId);
    if (!quoted || quoted.deleted)
      throw Object.assign(new Error(`The post with ID ${quoteId} was not found.`), {
        code: "reference_not_found",
        value: quoteId,
      });
    referencedPosts.push({ type: "quoted", id: quoted.x_id });
    xs.posts.update(quoted.id, { quote_count: quoted.quote_count + 1 });
  }

  let poll: XPost["poll"] = null;
  if (pollInput) {
    const options = Array.isArray(pollInput.options) ? pollInput.options.map(String).filter(Boolean) : [];
    const duration = Number(pollInput.duration_minutes ?? pollInput.duration);
    if (options.length < 2 || options.length > 4 || !Number.isFinite(duration) || duration < 5 || duration > 10080) {
      throw Object.assign(new Error("The poll is invalid."), { code: "invalid_poll" });
    }
    poll = {
      id: nextXId(store),
      options: options.map((label, index) => ({ position: index + 1, label, votes: 0 })),
      duration_minutes: Math.floor(duration),
      end_datetime: new Date(Date.now() + duration * 60 * 1000).toISOString(),
      voting_status: "open",
    };
  }

  const id = nextXId(store);
  const post = xs.posts.insert({
    x_id: id,
    author_id: auth.user.x_id,
    text,
    conversation_id: conversationId ?? id,
    in_reply_to_user_id: inReplyToUserId,
    referenced_posts: referencedPosts,
    media_keys: mediaKeys,
    poll,
    community_id: typeof input.community_id === "string" ? input.community_id : null,
    reply_settings: typeof input.reply_settings === "string" ? input.reply_settings : null,
    possibly_sensitive: Boolean(input.possibly_sensitive),
    nullcast: Boolean(input.nullcast),
    hidden: false,
    deleted: false,
    source: "emulate",
    lang: "en",
    like_count: 0,
    retweet_count: 0,
    reply_count: 0,
    quote_count: 0,
    bookmark_count: 0,
    impression_count: 0,
    edit_history_post_ids: [id],
    note_text: null,
    article_id: typeof input.article_id === "string" ? input.article_id : null,
    draft: false,
  });
  xs.users.update(auth.user.id, { tweet_count: auth.user.tweet_count + 1, most_recent_post_id: id });
  return { post };
}

function creationError(c: Parameters<Parameters<RouteContext["app"]["post"]>[1]>[0], error: unknown): Response {
  const err = error as Error & { code?: string | number; value?: string };
  if (err.code === 187) {
    if (c.req.path.startsWith("/1.1/")) {
      return c.json({ errors: [{ code: 187, message: "Status is a duplicate." }] }, 403);
    }
    return c.json(
      {
        type: "https://api.x.com/2/problems/client-forbidden",
        title: "Forbidden",
        status: 403,
        detail: "You are not allowed to create a Tweet with duplicate content.",
        errors: [{ code: 187, message: "Status is a duplicate." }],
      },
      403,
    );
  }
  if (typeof err.code === "string" && err.code.startsWith("media_")) {
    if (err.code === "media_not_found")
      return invalidRequest(c, err.message, { parameter: "media.media_ids", value: err.value });
    return invalidRequest(c, err.message, { parameter: "media.media_ids", value: err.value });
  }
  if (err.code === "invalid_attachments") return invalidRequest(c, err.message, { parameter: "attachments" });
  if (err.code === "invalid_references") return invalidRequest(c, err.message, { parameter: "referenced_posts" });
  if (err.code === "invalid_poll") return invalidRequest(c, err.message, { parameter: "poll" });
  if (err.code === "reference_not_found")
    return invalidRequest(c, err.message, { parameter: "referenced_tweets.id", value: err.value });
  return invalidRequest(c, err.message || "The request is invalid.", { parameter: "text" });
}

function filterByTime(posts: XPost[], start?: string, end?: string): XPost[] {
  const startMs = start ? new Date(start).getTime() : null;
  const endMs = end ? new Date(end).getTime() : null;
  return posts.filter((post) => {
    const ms = new Date(post.created_at).getTime();
    return (startMs === null || ms >= startMs) && (endMs === null || ms <= endMs);
  });
}

function searchPosts(store: Store, query: string): XPost[] {
  const xs = getXStore(store);
  const lower = query.toLowerCase();
  const terms = lower.split(/\s+/).filter((term) => term && !term.includes(":"));
  const userTerms = [...lower.matchAll(/from:([a-z0-9_]+)/g)].map((match) => match[1]);
  const hashtagTerms = [...lower.matchAll(/#([a-z0-9_]+)/g)].map((match) => match[1]);
  const conversationTerms = [...lower.matchAll(/conversation_id:([a-z0-9_]+)/g)].map((match) => match[1]);
  const requiresReply = /(?:^|\s)is:reply(?:\s|$)/.test(lower);
  const excludesRetweets = /(?:^|\s)-is:retweet(?:\s|$)/.test(lower);
  return xs.posts.all().filter((post) => {
    if (post.deleted || post.draft) return false;
    const text = post.text.toLowerCase();
    const author = userByAnyId(store, post.author_id);
    if (!terms.every((term) => text.includes(term))) return false;
    if (!userTerms.every((term) => author?.username.toLowerCase() === term)) return false;
    if (!hashtagTerms.every((term) => text.includes(`#${term}`))) return false;
    if (!conversationTerms.every((term) => post.conversation_id === term)) return false;
    if (requiresReply && !post.referenced_posts.some((ref) => ref.type === "replied_to")) return false;
    if (excludesRetweets && post.referenced_posts.some((ref) => ref.type === "retweeted")) return false;
    return true;
  });
}

const ARTICLE_BLOCK_TYPES = new Set([
  "unstyled",
  "header-one",
  "header-two",
  "unordered-list-item",
  "ordered-list-item",
  "blockquote",
  "atomic",
]);

function articleContentState(input: unknown): { text: string; mediaIds: string[] } | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const content = input as { blocks?: unknown; entities?: unknown };
  if (!Array.isArray(content.blocks) || content.blocks.length === 0 || !Array.isArray(content.entities)) return null;
  const texts: string[] = [];
  for (const blockInput of content.blocks) {
    if (!blockInput || typeof blockInput !== "object" || Array.isArray(blockInput)) return null;
    const block = blockInput as { text?: unknown; type?: unknown };
    if (typeof block.text !== "string" || typeof block.type !== "string" || !ARTICLE_BLOCK_TYPES.has(block.type)) {
      return null;
    }
    texts.push(block.text);
  }
  const mediaIds = new Set<string>();
  for (const entityInput of content.entities) {
    if (!entityInput || typeof entityInput !== "object") continue;
    const entity = entityInput as { value?: unknown };
    if (!entity.value || typeof entity.value !== "object") continue;
    const value = entity.value as { type?: unknown; data?: unknown };
    if (value.type !== "image" || !value.data || typeof value.data !== "object") continue;
    const mediaItems = (value.data as { media_items?: unknown }).media_items;
    if (!Array.isArray(mediaItems)) continue;
    for (const item of mediaItems) {
      if (item && typeof item === "object" && typeof (item as { media_id?: unknown }).media_id === "string") {
        mediaIds.add((item as { media_id: string }).media_id);
      }
    }
  }
  return { text: texts.join("\n\n"), mediaIds: [...mediaIds] };
}

export function postsRoutes(ctx: RouteContext): void {
  const { app, store, tokenMap } = ctx;
  const xs = getXStore(store);

  app.post("/2/tweets", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body))
      return invalidRequest(c, "The request body must be a JSON object.");
    try {
      const { post } = createPost(store, auth, body as Record<string, unknown>);
      return c.json(
        { data: { id: post!.x_id, text: post!.text, edit_history_post_ids: post!.edit_history_post_ids }, errors: [] },
        201,
      );
    } catch (error) {
      return creationError(c, error);
    }
  });

  app.get("/2/tweets", (c) => {
    const ids = queryList(c, "ids");
    if (ids.length === 0) return invalidRequest(c, "The `ids` query parameter is required.");
    if (ids.length > 100) return invalidRequest(c, "The maximum number of IDs is 100.", { parameter: "ids" });
    const postFields = requestedFields(c, "tweet.fields", "post.fields");
    const userFields = requestedFields(c, "user.fields");
    const mediaFields = requestedFields(c, "media.fields");
    const posts = ids.map((id) => postById(store, id)).filter((post): post is XPost => !!post && !post.deleted);
    const missing = ids.filter((id) => !posts.some((post) => post.x_id === id));
    const includes = includesForPosts(
      store,
      posts,
      userFields,
      mediaFields,
      new Set(queryList(c, "expansions")),
      postFields,
    );
    return c.json({
      ...(posts.length > 0
        ? {
            data: posts.map((post) => postToApi(post, postFields)),
            ...(Object.keys(includes).length > 0 ? { includes } : {}),
          }
        : {}),
      ...(missing.length > 0
        ? {
            errors: missing.map((id) => ({
              detail: `Could not find post with ids: [${id}].`,
              parameter: "ids",
              resource_id: id,
              resource_type: "post",
              title: "Not Found Error",
              type: "https://api.x.com/2/problems/resource-not-found",
              value: id,
            })),
          }
        : {}),
    });
  });

  app.get("/2/tweets/:id", (c) => {
    const post = postById(store, c.req.param("id"));
    if (!post || post.deleted) return resourceNotFound(c, "post", c.req.param("id"));
    return c.json(postResponse(c, store, post));
  });

  app.put("/2/tweets/:id", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const post = postById(store, c.req.param("id"));
    if (!post || post.deleted) return resourceNotFound(c, "post", c.req.param("id"));
    if (post.author_id !== auth.user.x_id) return forbidden(c, "You can only edit your own posts.");
    const body = await c.req.json().catch(() => ({}));
    const text = typeof body.text === "string" ? body.text : post.text;
    if (tweetLength(text) > 280) return invalidRequest(c, "Your post text is too long.", { parameter: "text" });
    const chain = xs.posts
      .all()
      .filter((row) => post.edit_history_post_ids.includes(row.x_id) || row.edit_history_post_ids.includes(post.x_id));
    if (chain.some((row) => row.poll)) return invalidRequest(c, "Posts with polls cannot be edited.");
    const createdAtMs = new Date(chain[0]?.created_at ?? post.created_at).getTime();
    const editCount = Math.max(0, post.edit_history_post_ids.length - 1);
    if (Date.now() - createdAtMs > 30 * 60 * 1000 || editCount >= 5) {
      return forbidden(c, "This post is no longer editable.");
    }
    const id = nextXId(store);
    const history = [...post.edit_history_post_ids, id];
    const { id: _rowId, created_at: _createdAt, updated_at: _updatedAt, ...postInput } = post;
    xs.posts.insert({
      ...postInput,
      x_id: id,
      text,
      edit_history_post_ids: history,
      like_count: 0,
      retweet_count: 0,
      reply_count: 0,
      quote_count: 0,
      bookmark_count: 0,
      impression_count: 0,
    });
    for (const row of chain) xs.posts.update(row.id, { edit_history_post_ids: history });
    return c.json({ data: { id, text, edit_history_post_ids: history } });
  });

  app.delete("/2/tweets/:id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const post = postById(store, c.req.param("id"));
    if (!post || post.deleted) return resourceNotFound(c, "post", c.req.param("id"));
    if (post.author_id !== auth.user.x_id) return forbidden(c, "You can only delete your own posts.");
    const chain = xs.posts
      .all()
      .filter((row) => post.edit_history_post_ids.includes(row.x_id) || row.edit_history_post_ids.includes(post.x_id));
    for (const row of chain) xs.posts.update(row.id, { deleted: true });
    return c.json({ data: { deleted: true } });
  });

  app.put("/2/tweets/:id/hidden", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const post = postById(store, c.req.param("id"));
    if (!post || post.deleted) return resourceNotFound(c, "post", c.req.param("id"));
    const body = await c.req.json().catch(() => ({}));
    xs.posts.update(post.id, { hidden: Boolean(body.hidden) });
    return c.json({ data: { hidden: Boolean(body.hidden) } });
  });

  const searchHandler = (c: Parameters<Parameters<RouteContext["app"]["get"]>[1]>[0]) => {
    const query = c.req.query("query");
    if (!query) return invalidRequest(c, "The `query` query parameter is required.");
    const posts = filterByTime(searchPosts(store, query), c.req.query("start_time"), c.req.query("end_time"));
    return c.json(listPostsResponse(c, store, posts));
  };
  app.get("/2/tweets/search/recent", searchHandler);
  app.get("/2/tweets/search/all", searchHandler);
  app.get("/2/posts/search/recent", searchHandler);
  app.get("/2/posts/search/all", searchHandler);

  for (const path of ["/2/tweets/counts/recent", "/2/tweets/counts/all"]) {
    app.get(path, (c) => {
      const posts = filterByTime(
        searchPosts(store, c.req.query("query") ?? ""),
        c.req.query("start_time"),
        c.req.query("end_time"),
      );
      const granularity = c.req.query("granularity") ?? "hour";
      if (!["minute", "hour", "day"].includes(granularity)) {
        return invalidRequest(c, "The `granularity` query parameter must be minute, hour, or day.", {
          parameter: "granularity",
        });
      }
      const bucketMs = granularity === "minute" ? 60_000 : granularity === "hour" ? 3_600_000 : 86_400_000;
      const buckets = new Map<number, number>();
      for (const post of posts) {
        const startMs = Math.floor(new Date(post.created_at).getTime() / bucketMs) * bucketMs;
        buckets.set(startMs, (buckets.get(startMs) ?? 0) + 1);
      }
      return c.json({
        data: [...buckets.entries()]
          .sort(([a], [b]) => a - b)
          .map(([startMs, count]) => ({
            start: new Date(startMs).toISOString(),
            end: new Date(startMs + bucketMs).toISOString(),
            post_count: count,
            tweet_count: count,
          })),
        meta: { total_post_count: posts.length, total_tweet_count: posts.length },
        errors: [],
      });
    });
  }

  app.get("/2/users/:id/tweets", (c) => {
    const user = userByAnyId(store, c.req.param("id"));
    if (!user) return resourceNotFound(c, "user", c.req.param("id"));
    const exclusions = new Set(queryList(c, "exclude"));
    let posts = xs.posts.all().filter((post) => post.author_id === user.x_id);
    if (exclusions.has("replies"))
      posts = posts.filter((post) => !post.referenced_posts.some((ref) => ref.type === "replied_to"));
    if (exclusions.has("retweets"))
      posts = posts.filter((post) => !post.referenced_posts.some((ref) => ref.type === "retweeted"));
    return c.json(listPostsResponse(c, store, posts));
  });

  app.get("/2/users/:id/mentions", (c) => {
    const user = userByAnyId(store, c.req.param("id"));
    if (!user) return resourceNotFound(c, "user", c.req.param("id"));
    const posts = xs.posts
      .all()
      .filter(
        (post) =>
          post.text.toLowerCase().includes(`@${user.username.toLowerCase()}`) || post.in_reply_to_user_id === user.x_id,
      );
    return c.json(listPostsResponse(c, store, posts));
  });

  app.get("/2/users/:id/timelines/reverse_chronological", (c) => {
    const user = userByAnyId(store, c.req.param("id"));
    if (!user) return resourceNotFound(c, "user", c.req.param("id"));
    const followed = relationshipTargets(store, "following", user.x_id);
    const posts = xs.posts.all().filter((post) => post.author_id === user.x_id || followed.includes(post.author_id));
    return c.json(listPostsResponse(c, store, posts));
  });

  app.post("/2/users/:id/likes", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => ({}));
    const postId = String(body.tweet_id ?? body.post_id ?? "");
    const post = postById(store, postId);
    if (!post || post.deleted) return resourceNotFound(c, "post", postId);
    addRelationship(store, "like", auth.user.x_id, post.x_id);
    return c.json({ data: { liked: true } });
  });

  app.delete("/2/users/:id/likes/:tweet_id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    removeRelationship(store, "like", auth.user.x_id, c.req.param("tweet_id"));
    return c.json({ data: { liked: false } });
  });

  app.get("/2/users/:id/liked_tweets", (c) => {
    const user = userByAnyId(store, c.req.param("id"));
    if (!user) return resourceNotFound(c, "user", c.req.param("id"));
    const posts = relationshipTargets(store, "like", user.x_id)
      .map((id) => postById(store, id))
      .filter((post) => !!post);
    return c.json(listPostsResponse(c, store, posts));
  });

  app.post("/2/users/:id/retweets", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => ({}));
    const postId = String(body.tweet_id ?? body.post_id ?? "");
    const source = postById(store, postId);
    if (!source || source.deleted) return resourceNotFound(c, "post", postId);
    createRetweet(store, auth, source);
    return c.json({ data: { retweeted: true } });
  });

  app.delete("/2/users/:id/retweets/:source_tweet_id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    removeRetweet(store, auth, c.req.param("source_tweet_id"));
    return c.json({ data: { retweeted: false } });
  });

  app.get("/2/tweets/:id/retweets", (c) => {
    const post = postById(store, c.req.param("id"));
    if (!post || post.deleted) return resourceNotFound(c, "post", c.req.param("id"));
    const reposts = xs.posts
      .all()
      .filter((candidate) =>
        candidate.referenced_posts.some((ref) => ref.type === "retweeted" && ref.id === post.x_id),
      );
    return c.json(listPostsResponse(c, store, reposts));
  });

  app.get("/2/tweets/:id/quote_tweets", (c) => {
    const post = postById(store, c.req.param("id"));
    if (!post || post.deleted) return resourceNotFound(c, "post", c.req.param("id"));
    const quotes = xs.posts
      .all()
      .filter((candidate) => candidate.referenced_posts.some((ref) => ref.type === "quoted" && ref.id === post.x_id));
    return c.json(listPostsResponse(c, store, quotes));
  });

  app.get("/2/tweets/:id/liking_users", (c) => {
    const post = postById(store, c.req.param("id"));
    if (!post) return resourceNotFound(c, "post", c.req.param("id"));
    const fields = requestedFields(c, "user.fields");
    const users = xs.relationships
      .all()
      .filter((row) => row.kind === "like" && row.target_id === post.x_id)
      .map((row) => userByAnyId(store, row.user_id))
      .filter((user) => !!user);
    return c.json({
      data: users.map((user) => ({
        id: user.x_id,
        name: user.name,
        username: user.username,
        ...(fields.size ? { entities: {} } : {}),
      })),
      meta: { result_count: users.length },
    });
  });

  app.get("/2/tweets/:id/retweeted_by", (c) => {
    const post = postById(store, c.req.param("id"));
    if (!post) return resourceNotFound(c, "post", c.req.param("id"));
    const users = xs.relationships
      .all()
      .filter((row) => row.kind === "retweet" && row.target_id === post.x_id)
      .map((row) => userByAnyId(store, row.user_id))
      .filter((user) => !!user);
    return c.json({
      data: users.map((user) => ({ id: user.x_id, name: user.name, username: user.username })),
      meta: { result_count: users.length },
    });
  });

  app.get("/2/users/:id/bookmarks", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const posts = relationshipTargets(store, "bookmark", auth.user.x_id)
      .map((id) => postById(store, id))
      .filter((post) => !!post);
    return c.json(listPostsResponse(c, store, posts));
  });

  app.post("/2/users/:id/bookmarks", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => ({}));
    const postId = String(body.tweet_id ?? body.post_id ?? "");
    const post = postById(store, postId);
    if (!post || post.deleted) return resourceNotFound(c, "post", postId);
    addRelationship(store, "bookmark", auth.user.x_id, post.x_id);
    return c.json({ data: { bookmarked: true } });
  });

  app.delete("/2/users/:id/bookmarks/:tweet_id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    removeRelationship(store, "bookmark", auth.user.x_id, c.req.param("tweet_id"));
    return c.json({ data: { bookmarked: false } });
  });

  app.post("/2/posts/drafts", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => ({}));
    const id = nextXId(store);
    const draft = xs.posts.insert({
      x_id: id,
      author_id: auth.user.x_id,
      text: typeof body.text === "string" ? body.text : "",
      conversation_id: id,
      in_reply_to_user_id: null,
      referenced_posts: [],
      media_keys: [],
      poll: null,
      community_id: null,
      reply_settings: null,
      possibly_sensitive: false,
      nullcast: false,
      hidden: false,
      deleted: false,
      source: "emulate",
      lang: "en",
      like_count: 0,
      retweet_count: 0,
      reply_count: 0,
      quote_count: 0,
      bookmark_count: 0,
      impression_count: 0,
      edit_history_post_ids: [id],
      note_text: null,
      article_id: null,
      draft: true,
    });
    return c.json(
      { data: { id: draft.x_id, text: draft.text, created_at: draft.created_at, updated_at: draft.updated_at } },
      201,
    );
  });

  app.delete("/2/posts/drafts/:id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const draft = postById(store, c.req.param("id"));
    if (!draft || !draft.draft || draft.deleted || draft.author_id !== auth.user.x_id) {
      return resourceNotFound(c, "post_draft", c.req.param("id"));
    }
    xs.posts.update(draft.id, { deleted: true });
    return c.json({ data: { deleted: true }, errors: [] });
  });

  app.get("/2/posts/drafts", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const drafts = xs.posts.all().filter((post) => post.draft && post.author_id === auth.user.x_id && !post.deleted);
    return c.json({
      data: drafts.map((draft) => ({
        id: draft.x_id,
        text: draft.text,
        created_at: draft.created_at,
        updated_at: draft.updated_at,
      })),
      meta: { result_count: drafts.length },
    });
  });

  app.post("/2/articles/draft", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => ({}));
    if (typeof body.title !== "string" || body.title.trim() === "") {
      return invalidRequest(c, "The `title` field is required.", { parameter: "title" });
    }
    const contentState = articleContentState(body.content_state);
    const fallbackText = typeof body.text === "string" ? body.text : typeof body.body === "string" ? body.body : "";
    if (!contentState && !fallbackText) {
      return invalidRequest(c, "The `content_state` field is required.", { parameter: "content_state" });
    }
    const text = contentState?.text ?? fallbackText;
    const mediaIds = [
      ...new Set([
        ...(Array.isArray(body.media_ids) ? body.media_ids.map(String) : []),
        ...(contentState?.mediaIds ?? []),
      ]),
    ];
    const coverMediaId =
      typeof body.cover_media?.media_id === "string"
        ? body.cover_media.media_id
        : typeof body.cover_media_id === "string"
          ? body.cover_media_id
          : null;
    for (const mediaId of [...mediaIds, ...(coverMediaId ? [coverMediaId] : [])]) {
      if (!xs.media.findOneBy("media_id", mediaId)) {
        return invalidRequest(c, "The referenced media does not exist.", { parameter: "media_id" });
      }
    }
    const id = nextXId(store);
    const article = xs.articles.insert({
      article_id: id,
      author_id: auth.user.x_id,
      title: body.title,
      text,
      cover_media_id: coverMediaId,
      media_ids: mediaIds,
      published_post_id: null,
      status: "draft",
    });
    return c.json(
      {
        data: {
          id: article.article_id,
          title: article.title,
          text: article.text,
          created_at: article.created_at,
          updated_at: article.updated_at,
        },
      },
      201,
    );
  });

  app.post("/2/articles/:article_id/publish", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const article = xs.articles.findOneBy("article_id", c.req.param("article_id"));
    if (!article) return resourceNotFound(c, "article", c.req.param("article_id"));
    if (article.author_id !== auth.user.x_id) return forbidden(c, "You can only publish your own articles.");
    if (article.status === "published" && article.published_post_id) {
      return c.json({ data: { id: article.article_id, post_id: article.published_post_id, status: "published" } });
    }
    const id = nextXId(store);
    const post = xs.posts.insert({
      x_id: id,
      author_id: auth.user.x_id,
      text: article.title || article.text.slice(0, 280),
      conversation_id: id,
      in_reply_to_user_id: null,
      referenced_posts: [],
      media_keys: [],
      poll: null,
      community_id: null,
      reply_settings: null,
      possibly_sensitive: false,
      nullcast: false,
      hidden: false,
      deleted: false,
      source: "emulate",
      lang: "en",
      like_count: 0,
      retweet_count: 0,
      reply_count: 0,
      quote_count: 0,
      bookmark_count: 0,
      impression_count: 0,
      edit_history_post_ids: [id],
      note_text: article.text,
      article_id: article.article_id,
      draft: false,
    });
    xs.articles.update(article.id, { status: "published", published_post_id: post.x_id });
    return c.json({ data: { id: article.article_id, post_id: post.x_id, tweet_id: post.x_id, status: "published" } });
  });
}

export { createPost, creationError, createRetweet, removeRetweet };
