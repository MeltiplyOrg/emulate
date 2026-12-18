import type { RouteContext } from "@emulators/core";
import { forbidden, invalidRequest, postById, requireXAuth, resourceNotFound, userByAnyId } from "../helpers.js";
import { getXStore } from "../store.js";
import { addRelationship, removeRelationship } from "../social-utils.js";
import { createPost, creationError, createRetweet, removeRetweet } from "./posts.js";
import { createMedia } from "./media.js";
import type { XPost, XUser } from "../entities.js";

function legacyDate(iso: string): string {
  const parts = new Date(iso).toUTCString().split(" ");
  return `${parts[0].replace(",", "")} ${parts[2]} ${parts[1]} ${parts[4]} +0000 ${parts[3]}`;
}

function legacyUser(user: XUser, baseUrl: string): Record<string, unknown> {
  return {
    id: Number(user.x_id),
    id_str: user.x_id,
    name: user.name,
    screen_name: user.username,
    location: user.location ?? "",
    description: user.description,
    url: user.url,
    entities: { url: { urls: [] }, description: { urls: [] } },
    protected: user.protected,
    followers_count: user.followers_count,
    friends_count: user.following_count,
    listed_count: user.listed_count,
    created_at: legacyDate(user.created_at),
    favourites_count: user.like_count,
    utc_offset: null,
    time_zone: null,
    geo_enabled: false,
    verified: user.verified,
    statuses_count: user.tweet_count,
    lang: null,
    contributors_enabled: false,
    is_translator: false,
    is_translation_enabled: false,
    profile_background_color: "C0DEED",
    profile_background_image_url: null,
    profile_background_image_url_https: null,
    profile_background_tile: false,
    profile_image_url: user.profile_image_url ?? `${baseUrl}/x-avatar/${user.username}`,
    profile_image_url_https: user.profile_image_url ?? `${baseUrl}/x-avatar/${user.username}`,
    profile_link_color: "1DA1F2",
    profile_sidebar_border_color: "C0DEED",
    profile_sidebar_fill_color: "DDEEF6",
    profile_text_color: "333333",
    profile_use_background_image: true,
    has_extended_profile: false,
    default_profile: true,
    default_profile_image: false,
    following: false,
    follow_request_sent: false,
    notifications: false,
    translator_type: "none",
    withheld_in_countries: [],
  };
}

function legacyMediaEntities(post: XPost, store: Parameters<typeof getXStore>[0], baseUrl: string) {
  const xs = getXStore(store);
  return post.media_keys
    .map((key) => xs.media.findOneBy("media_key", key) ?? xs.media.findOneBy("media_id", key))
    .filter((media) => !!media)
    .map((media) => {
      const url = `${baseUrl}/x-media/${media.media_id}`;
      const type = media.type === "animated_gif" ? "animated_gif" : media.type;
      return {
        id: Number(media.media_id),
        id_str: media.media_id,
        indices: [post.text.length, post.text.length],
        media_url: url,
        media_url_https: url,
        url,
        display_url: url.replace(/^https?:\/\//, ""),
        expanded_url: url,
        type,
        sizes: {
          thumb: { w: 150, h: 150, resize: "crop" },
          small: { w: Math.min(680, media.width ?? 680), h: Math.min(383, media.height ?? 383), resize: "fit" },
          medium: { w: media.width ?? 1200, h: media.height ?? 675, resize: "fit" },
          large: { w: media.width ?? 1200, h: media.height ?? 675, resize: "fit" },
        },
      };
    });
}

function legacyPost(
  post: XPost,
  user: XUser,
  baseUrl: string,
  store: Parameters<typeof getXStore>[0],
): Record<string, unknown> {
  const hashtags = [...post.text.matchAll(/#([A-Za-z0-9_]+)/g)].map((match) => ({
    text: match[1],
    indices: [match.index, (match.index ?? 0) + match[0].length],
  }));
  const mentions = [...post.text.matchAll(/@([A-Za-z0-9_]+)/g)].map((match) => ({
    screen_name: match[1],
    name: match[1],
    id: null,
    id_str: null,
    indices: [match.index, (match.index ?? 0) + match[0].length],
  }));
  const urls = [...post.text.matchAll(/https?:\/\/[^\s]+/g)].map((match) => ({
    url: match[0],
    expanded_url: match[0],
    display_url: match[0].replace(/^https?:\/\//, ""),
    indices: [match.index, (match.index ?? 0) + match[0].length],
  }));
  const mediaEntities = legacyMediaEntities(post, store, baseUrl);
  return {
    created_at: legacyDate(post.created_at),
    id: Number(post.x_id),
    id_str: post.x_id,
    text: post.text,
    full_text: post.text,
    truncated: false,
    entities: {
      hashtags,
      symbols: [],
      user_mentions: mentions,
      urls,
      ...(mediaEntities.length > 0 ? { media: mediaEntities } : {}),
    },
    ...(mediaEntities.length > 0 ? { extended_entities: { media: mediaEntities } } : {}),
    source: `<a href="${baseUrl}" rel="nofollow">emulate</a>`,
    in_reply_to_status_id: null,
    in_reply_to_status_id_str: null,
    in_reply_to_user_id: post.in_reply_to_user_id ? Number(post.in_reply_to_user_id) : null,
    in_reply_to_user_id_str: post.in_reply_to_user_id,
    in_reply_to_screen_name: null,
    user: legacyUser(user, baseUrl),
    geo: null,
    coordinates: null,
    place: null,
    contributors: null,
    is_quote_status: post.referenced_posts.some((ref) => ref.type === "quoted"),
    retweet_count: post.retweet_count,
    favorite_count: post.like_count,
    favorited: false,
    retweeted: false,
    possibly_sensitive: post.possibly_sensitive,
    possibly_sensitive_appealable: false,
    lang: post.lang,
    ...(() => {
      const reference = post.referenced_posts.find((ref) => ref.type === "retweeted");
      const source = reference ? postById(store, reference.id) : undefined;
      const author = source ? userByAnyId(store, source.author_id) : undefined;
      return source && author ? { retweeted_status: legacyPost(source, author, baseUrl, store) } : {};
    })(),
  };
}

async function formBody(c: Parameters<Parameters<RouteContext["app"]["post"]>[1]>[0]): Promise<Record<string, string>> {
  const query = Object.fromEntries(new URL(c.req.url).searchParams.entries());
  const type = c.req.header("Content-Type") ?? "";
  if (type.includes("application/json")) return { ...query, ...(await c.req.json().catch(() => ({}))) };
  return { ...query, ...Object.fromEntries(new URLSearchParams(await c.req.text())) };
}

export function legacyRoutes(ctx: RouteContext): void {
  const { app, store, tokenMap, baseUrl } = ctx;
  const xs = getXStore(store);

  app.post("/1.1/statuses/update.json", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const form = await formBody(c);
    const mediaIds = String(form.media_ids ?? "")
      .split(",")
      .filter(Boolean);
    try {
      const { post } = createPost(store, auth, {
        text: String(form.status ?? ""),
        ...(mediaIds.length ? { media: { media_ids: mediaIds } } : {}),
        ...(form.in_reply_to_status_id ? { reply: { in_reply_to_tweet_id: String(form.in_reply_to_status_id) } } : {}),
      });
      const user = userByAnyId(store, post!.author_id)!;
      return c.json(legacyPost(post!, user, baseUrl, store), 201);
    } catch (error) {
      return creationError(c, error);
    }
  });

  app.post("/1.1/statuses/destroy/:id.json", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const post = postById(store, c.req.param("id"));
    if (!post || post.deleted) return resourceNotFound(c, "post", c.req.param("id"));
    if (post.author_id !== auth.user.x_id) return forbidden(c, "You can only delete your own posts.");
    xs.posts.update(post.id, { deleted: true });
    return c.json(legacyPost(post, userByAnyId(store, post.author_id)!, baseUrl, store));
  });

  for (const path of [
    "/1.1/statuses/user_timeline.json",
    "/1.1/statuses/home_timeline.json",
    "/1.1/statuses/mentions_timeline.json",
  ]) {
    app.get(path, (c) => {
      const auth = requireXAuth(c, store, tokenMap);
      if (auth instanceof Response) return auth;
      const user =
        userByAnyId(store, c.req.query("user_id") ?? c.req.query("screen_name") ?? auth.user.x_id) ?? auth.user;
      let posts = xs.posts.all().filter((post) => !post.deleted && !post.draft);
      if (path.includes("user_timeline")) posts = posts.filter((post) => post.author_id === user.x_id);
      if (path.includes("mentions_timeline"))
        posts = posts.filter((post) => post.text.toLowerCase().includes(`@${auth.user.username.toLowerCase()}`));
      if (c.req.query("exclude_replies") === "true")
        posts = posts.filter((post) => !post.referenced_posts.some((ref) => ref.type === "replied_to"));
      if (c.req.query("include_rts") === "false")
        posts = posts.filter((post) => !post.referenced_posts.some((ref) => ref.type === "retweeted"));
      posts = posts
        .sort((a, b) => Number(BigInt(b.x_id) - BigInt(a.x_id)))
        .slice(0, Math.min(200, Number(c.req.query("count")) || 20));
      return c.json(posts.map((post) => legacyPost(post, userByAnyId(store, post.author_id)!, baseUrl, store)));
    });
  }

  app.get("/1.1/account/verify_credentials.json", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    return c.json(legacyUser(auth.user, baseUrl));
  });

  app.get("/1.1/users/show.json", (c) => {
    const user = userByAnyId(store, c.req.query("user_id") ?? c.req.query("screen_name"));
    if (!user) return resourceNotFound(c, "user", c.req.query("user_id") ?? c.req.query("screen_name") ?? "");
    return c.json(legacyUser(user, baseUrl));
  });

  app.post("/1.1/favorites/create.json", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const form = await formBody(c);
    const post = postById(store, String(form.id ?? ""));
    if (!post) return resourceNotFound(c, "post", String(form.id ?? ""));
    addRelationship(store, "like", auth.user.x_id, post.x_id);
    return c.json(legacyPost(post, userByAnyId(store, post.author_id)!, baseUrl, store));
  });

  app.post("/1.1/favorites/destroy.json", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const form = await formBody(c);
    const post = postById(store, String(form.id ?? ""));
    if (!post) return resourceNotFound(c, "post", String(form.id ?? ""));
    removeRelationship(store, "like", auth.user.x_id, post.x_id);
    return c.json(legacyPost(post, userByAnyId(store, post.author_id)!, baseUrl, store));
  });

  app.post("/1.1/statuses/retweet/:id.json", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const post = postById(store, c.req.param("id"));
    if (!post) return resourceNotFound(c, "post", c.req.param("id"));
    const retweet = createRetweet(store, auth, post);
    return c.json(legacyPost(retweet, auth.user, baseUrl, store), 201);
  });

  app.post("/1.1/statuses/unretweet/:id.json", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const post = postById(store, c.req.param("id"));
    if (!post) return resourceNotFound(c, "post", c.req.param("id"));
    removeRetweet(store, auth, post.x_id);
    return c.json(legacyPost(post, userByAnyId(store, post.author_id)!, baseUrl, store));
  });

  app.post("/1.1/friendships/create.json", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const form = await formBody(c);
    const user = userByAnyId(store, String(form.user_id ?? form.screen_name ?? ""));
    if (!user) return resourceNotFound(c, "user", String(form.user_id ?? form.screen_name ?? ""));
    addRelationship(store, "following", auth.user.x_id, user.x_id);
    return c.json(legacyUser(user, baseUrl));
  });

  app.post("/1.1/friendships/destroy.json", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const form = await formBody(c);
    const user = userByAnyId(store, String(form.user_id ?? form.screen_name ?? ""));
    if (!user) return resourceNotFound(c, "user", String(form.user_id ?? form.screen_name ?? ""));
    removeRelationship(store, "following", auth.user.x_id, user.x_id);
    return c.json(legacyUser(user, baseUrl));
  });

  app.post("/1.1/statuses/update_with_media.json", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const form = await c.req.parseBody();
    const values = ([form.media, form["media[]"]] as unknown[]).flat().filter(Boolean);
    if (values.length === 0) return invalidRequest(c, "The media field is required.", { parameter: "media" });
    if (values.length > 4) return invalidRequest(c, "You cannot upload more than 4 images.", { parameter: "media" });
    const mediaIds: string[] = [];
    for (const value of values) {
      let bytes: Buffer;
      let mimeType = "application/octet-stream";
      if (value instanceof File || value instanceof Blob) {
        bytes = Buffer.from(await value.arrayBuffer());
        mimeType = value.type || mimeType;
      } else if (typeof value === "string") {
        bytes = Buffer.from(value, "base64");
      } else {
        continue;
      }
      if (bytes.length === 0) return invalidRequest(c, "The media field is empty.", { parameter: "media" });
      const media = createMedia(ctx, auth.user.x_id, {
        mimeType,
        category: mimeType.startsWith("video/")
          ? "tweet_video"
          : mimeType === "image/gif"
            ? "tweet_gif"
            : "tweet_image",
        size: bytes.length,
        data: bytes.toString("base64"),
        finalized: true,
      });
      mediaIds.push(media.media_id);
    }
    try {
      const { post } = createPost(store, auth, {
        text: String(form.status ?? ""),
        media: { media_ids: mediaIds },
        ...(form.in_reply_to_status_id ? { reply: { in_reply_to_tweet_id: String(form.in_reply_to_status_id) } } : {}),
      });
      return c.json(legacyPost(post!, userByAnyId(store, post!.author_id)!, baseUrl, store), 201);
    } catch (error) {
      return creationError(c, error);
    }
  });
}
