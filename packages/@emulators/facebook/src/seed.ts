import type { Store, WebhookDispatcher } from "@emulators/core";
import type {
  FacebookActorType,
  FacebookPage,
  FacebookPhoto,
  FacebookPost,
  FacebookSeedAlbum,
  FacebookSeedComment,
  FacebookSeedConfig,
  FacebookSeedPage,
  FacebookSeedPhoto,
  FacebookSeedPost,
  FacebookSeedUser,
  FacebookSeedVideo,
  FacebookUser,
  FacebookVideo,
} from "./entities.js";
import { buildDefaultFacebookConfig } from "./defaults.js";
import { ALL_PAGE_TASKS, readyFacebookVideoStatus } from "./helpers.js";
import { facebookUserKey, pageSlug, seedTimestamp } from "./seed-utils.js";
import { getFacebookStore, nextFacebookId } from "./store.js";

export function setFacebookSeedConfig(store: Store, config: FacebookSeedConfig): void {
  store.setData("facebook.seedConfig", config);
  store.setData("facebook.strict_scopes", config.strict_scopes === true);
}

export function getFacebookSeedConfig(store: Store): FacebookSeedConfig {
  return store.getData<FacebookSeedConfig>("facebook.seedConfig") ?? buildDefaultFacebookConfig();
}

function normalizeRef(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function userKey(user: FacebookUser): string {
  return facebookUserKey(user);
}

export function findFacebookUser(store: Store, ref: string | undefined): FacebookUser | undefined {
  const fs = getFacebookStore(store);
  if (!ref) return undefined;
  const exact = fs.users.findOneBy("facebook_id", ref) ?? fs.users.findOneBy("email", ref);
  if (exact) return exact;
  const normalized = normalizeRef(ref);
  return fs.users.all().find((user) => userKey(user) === normalized || normalizeRef(user.name) === normalized);
}

export function findFacebookPage(store: Store, ref: string | undefined): FacebookPage | undefined {
  const fs = getFacebookStore(store);
  if (!ref) return undefined;
  const exact = fs.pages.findOneBy("page_id", ref);
  if (exact) return exact;
  const normalized = normalizeRef(ref);
  return fs.pages.all().find((page) => normalizeRef(page.name) === normalized);
}

function insertUser(store: Store, input: FacebookSeedUser): FacebookUser {
  const fs = getFacebookStore(store);
  const facebookId = input.id ?? nextFacebookId(store, "user");
  const existing =
    fs.users.findOneBy("facebook_id", facebookId) ??
    (input.email ? fs.users.findOneBy("email", input.email) : undefined);
  if (existing) return existing;
  const name =
    input.name ?? ([input.first_name, input.middle_name, input.last_name].filter(Boolean).join(" ") || "Facebook User");
  const firstName = input.first_name ?? name.split(/\s+/)[0] ?? "Facebook";
  const lastName = input.last_name ?? name.split(/\s+/).at(-1) ?? "User";
  return fs.users.insert({
    facebook_id: facebookId,
    first_name: firstName,
    last_name: lastName,
    middle_name: input.middle_name ?? null,
    name,
    name_format: "{first} {last}",
    short_name: firstName,
    email: input.email ?? null,
    locale: input.locale ?? "en_US",
    timezone: input.timezone ?? 0,
    gender: input.gender ?? null,
    link: `https://www.facebook.com/profile.php?id=${facebookId}`,
    picture_url: input.picture_url ?? `https://graph.facebook.com/cdn/picture/${facebookId}.png`,
    verified: input.verified ?? false,
  });
}

const DEFAULT_PAGE_SETTINGS: Record<string, boolean> = {
  USERS_CAN_POST: true,
  USERS_CAN_MESSAGE: true,
  USERS_CAN_POST_PHOTOS: true,
  USERS_CAN_TAG: true,
  OTHERS_TAGGING_THIS_PAGE: true,
  SHOW_RECENT_POSTS_BY_OTHERS: true,
};

function insertPage(store: Store, input: FacebookSeedPage): FacebookPage {
  const fs = getFacebookStore(store);
  const pageId = input.id ?? nextFacebookId(store, "page");
  const existing = fs.pages.findOneBy("page_id", pageId) ?? fs.pages.all().find((page) => page.name === input.name);
  if (existing) return existing;
  return fs.pages.insert({
    page_id: pageId,
    name: input.name,
    username: input.username ?? null,
    category: input.category ?? "Community",
    category_list: input.category_list ?? [{ id: "2600", name: input.category ?? "Community" }],
    about: input.about ?? null,
    bio: input.bio ?? null,
    website: input.website ?? null,
    emails: input.emails ?? [],
    phone: input.phone ?? null,
    location: input.location ?? null,
    parking: input.parking ?? null,
    hours: input.hours ?? null,
    link: `https://www.facebook.com/${pageSlug(input.name)}-${pageId}`,
    picture_url: input.picture_url ?? `https://graph.facebook.com/cdn/picture/${pageId}.png`,
    fan_count: input.fan_count ?? 0,
    followers_count: input.followers_count ?? input.fan_count ?? 0,
    is_published: input.is_published ?? true,
    verification_status: input.verification_status ?? null,
    instagram_business_account: input.instagram_business_account ?? null,
    settings: { ...DEFAULT_PAGE_SETTINGS, ...(input.settings ?? {}) },
    roles: (input.roles ?? [{ tasks: [...ALL_PAGE_TASKS] }]).flatMap((role) => {
      const user = findFacebookUser(store, role.user_id ?? role.username) ?? fs.users.all()[0];
      return user ? [{ user_facebook_id: user.facebook_id, tasks: [...new Set(role.tasks)] }] : [];
    }),
  });
}

interface ActorResolution {
  ownerType: FacebookActorType;
  ownerId: string;
  ownerName: string;
  authorType: FacebookActorType;
  authorId: string;
  authorName: string;
  page?: FacebookPage;
  user?: FacebookUser;
}

function resolveOwnerAndAuthor(
  store: Store,
  refs: { page?: string; username?: string; author_page?: string; author_username?: string },
): ActorResolution | undefined {
  const fs = getFacebookStore(store);
  const ownerPage = findFacebookPage(store, refs.page);
  const ownerUser = ownerPage ? undefined : findFacebookUser(store, refs.username);
  const owner = ownerPage ?? ownerUser ?? fs.pages.all()[0] ?? undefined;
  if (!owner) return undefined;
  const ownerType: FacebookActorType = "page_id" in owner ? "page" : "user";
  const ownerId = ownerType === "page" ? (owner as FacebookPage).page_id : (owner as FacebookUser).facebook_id;
  const ownerName = owner.name;

  const authorPage =
    findFacebookPage(store, refs.author_page) ?? (ownerType === "page" ? (owner as FacebookPage) : undefined);
  const authorUser = authorPage
    ? undefined
    : (findFacebookUser(store, refs.author_username ?? refs.username) ?? fs.users.all()[0]);
  const authorType: FacebookActorType = authorPage ? "page" : "user";
  const authorId = authorPage?.page_id ?? authorUser?.facebook_id ?? ownerId;
  const authorName = authorPage?.name ?? authorUser?.name ?? ownerName;
  return {
    ownerType,
    ownerId,
    ownerName,
    authorType,
    authorId,
    authorName,
    page: ownerType === "page" ? (owner as FacebookPage) : undefined,
    user: ownerType === "user" ? (owner as FacebookUser) : undefined,
  };
}

function insertPost(store: Store, input: FacebookSeedPost): FacebookPost | undefined {
  const fs = getFacebookStore(store);
  const actor = resolveOwnerAndAuthor(store, input);
  if (!actor) return undefined;
  const existing = input.id ? fs.posts.findOneBy("post_id", input.id) : undefined;
  if (existing) return existing;
  const numeric = nextFacebookId(store, "post");
  const postId = input.id ?? `${actor.ownerId}_${numeric}`;
  const created = seedTimestamp(input.created_time);
  const client = fs.oauthClients.all()[0];
  return fs.posts.insert({
    post_id: postId,
    owner_type: actor.ownerType,
    owner_id: actor.ownerId,
    author_type: actor.authorType,
    author_id: actor.authorId,
    author_name: actor.authorName,
    message: input.message ?? null,
    story: input.story ?? null,
    link: input.link ?? null,
    created_time: created,
    updated_time: created,
    permalink_url: `https://www.facebook.com/${postId}`,
    privacy: {
      value: input.privacy?.value ?? (actor.ownerType === "page" ? "EVERYONE" : "SELF"),
      description: input.privacy?.description ?? (actor.ownerType === "page" ? "Public" : "Only me"),
    },
    is_published: input.is_published ?? true,
    scheduled_publish_time: input.scheduled_publish_time ?? null,
    targeting: null,
    feed_targeting: null,
    shares_count: input.shares_count ?? 0,
    full_picture: input.full_picture ?? null,
    object_id: null,
    object_type: null,
    status_type: input.status_type ?? (input.link ? "shared_story" : "mobile_status_update"),
    application: client ? { id: client.client_id, name: client.name } : null,
    created_by_client_id: client?.client_id ?? null,
    is_hidden: input.is_hidden ?? false,
    parent_id: null,
    tagged_page_ids: [],
    backdated_time: null,
    impressions: input.impressions ?? 0,
    clicks: input.clicks ?? 0,
    reactions_total: input.reactions_total ?? 0,
    attached_media_ids: [],
    child_attachments: [],
    deleted: false,
  });
}

function insertAlbum(store: Store, input: FacebookSeedAlbum) {
  const fs = getFacebookStore(store);
  const actor = resolveOwnerAndAuthor(store, input);
  if (!actor) return undefined;
  const albumId = input.id ?? nextFacebookId(store, "album");
  const existing = fs.albums.findOneBy("album_id", albumId);
  if (existing) return existing;
  const created = seedTimestamp(input.created_time);
  return fs.albums.insert({
    album_id: albumId,
    owner_type: actor.ownerType,
    owner_id: actor.ownerId,
    name: input.name,
    description: input.description ?? null,
    count: 0,
    cover_photo: input.cover_photo ?? null,
    link: `https://www.facebook.com/album.php?fbid=${albumId}`,
    location: input.location ?? null,
    privacy: input.privacy ?? "EVERYONE",
    type: input.type ?? "normal",
    created_time: created,
    updated_time: created,
  });
}

function attachmentPostFor(
  store: Store,
  refs: { page?: string; username?: string },
  input: {
    objectId: string;
    objectType: "photo" | "video";
    message?: string | null;
    createdTime: string;
    postId?: string;
  },
): FacebookPost | undefined {
  const fs = getFacebookStore(store);
  const existingPost = input.postId ? fs.posts.findOneBy("post_id", input.postId) : undefined;
  if (existingPost) {
    fs.posts.update(existingPost.id, { object_id: input.objectId, object_type: input.objectType });
    return fs.posts.findOneBy("post_id", input.postId!);
  }
  const created = insertPost(store, {
    page: refs.page,
    username: refs.username,
    message: input.message ?? undefined,
    created_time: input.createdTime,
    status_type: input.objectType === "photo" ? "added_photos" : "added_video",
  });
  if (created) {
    fs.posts.update(created.id, { object_id: input.objectId, object_type: input.objectType });
    return fs.posts.findOneBy("post_id", created.post_id);
  }
  return undefined;
}

function insertPhoto(store: Store, input: FacebookSeedPhoto): FacebookPhoto | undefined {
  const fs = getFacebookStore(store);
  const actor = resolveOwnerAndAuthor(store, input);
  if (!actor) return undefined;
  const photoId = input.id ?? nextFacebookId(store, "photo");
  const existing = fs.photos.findOneBy("photo_id", photoId);
  if (existing) return existing;
  const created = seedTimestamp(input.created_time);
  const width = input.width ?? 1080;
  const height = input.height ?? 1080;
  const source = input.source ?? `https://example.com/facebook-photo-${photoId}.jpg`;
  const photo = fs.photos.insert({
    photo_id: photoId,
    owner_type: actor.ownerType,
    owner_id: actor.ownerId,
    author_type: actor.authorType,
    author_id: actor.authorId,
    author_name: actor.authorName,
    post_id: input.post_id ?? null,
    album_id: input.album_id ?? null,
    name: input.name ?? null,
    alt_text: input.alt_text ?? null,
    alt_text_custom: input.alt_text ?? null,
    images: [
      { height, source, width },
      { height: Math.min(720, height), source, width: Math.min(720, width) },
    ],
    link: `https://www.facebook.com/photo.php?fbid=${photoId}`,
    width,
    height,
    created_time: created,
    updated_time: created,
    deleted: false,
  });
  const post = attachmentPostFor(store, input, {
    objectId: photoId,
    objectType: "photo",
    message: input.name ?? null,
    createdTime: created,
    postId: input.post_id,
  });
  if (post) fs.photos.update(photo.id, { post_id: post.post_id });
  return fs.photos.findOneBy("photo_id", photoId);
}

function insertVideo(store: Store, input: FacebookSeedVideo): FacebookVideo | undefined {
  const fs = getFacebookStore(store);
  const actor = resolveOwnerAndAuthor(store, input);
  if (!actor) return undefined;
  const videoId = input.id ?? nextFacebookId(store, "video");
  const existing = fs.videos.findOneBy("video_id", videoId);
  if (existing) return existing;
  const created = seedTimestamp(input.created_time);
  const source = input.source ?? `https://example.com/facebook-video-${videoId}.mp4`;
  const video = fs.videos.insert({
    video_id: videoId,
    owner_type: actor.ownerType,
    owner_id: actor.ownerId,
    author_type: actor.authorType,
    author_id: actor.authorId,
    author_name: actor.authorName,
    post_id: input.post_id ?? null,
    name: input.name ?? null,
    description: input.description ?? null,
    source,
    picture: input.picture ?? null,
    embed_html: `<iframe src="https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(source)}" width="1280" height="720"></iframe>`,
    length: input.length ?? null,
    video_kind: input.video_kind ?? "video",
    status: readyFacebookVideoStatus(),
    live_status: null,
    secure_stream_url: null,
    view_count: input.view_count ?? 0,
    share_count: input.share_count ?? 0,
    created_time: created,
    updated_time: created,
    deleted: false,
  });
  const post = attachmentPostFor(store, input, {
    objectId: videoId,
    objectType: "video",
    message: input.description ?? input.name ?? null,
    createdTime: created,
    postId: input.post_id,
  });
  if (post) fs.videos.update(video.id, { post_id: post.post_id });
  return fs.videos.findOneBy("video_id", videoId);
}

function objectTypeFor(store: Store, objectId: string): FacebookCommentObjectType | undefined {
  const fs = getFacebookStore(store);
  if (fs.posts.findOneBy("post_id", objectId)) return "post";
  if (fs.photos.findOneBy("photo_id", objectId)) return "photo";
  if (fs.videos.findOneBy("video_id", objectId)) return "video";
  if (fs.comments.findOneBy("comment_id", objectId)) return "comment";
  if (fs.albums.findOneBy("album_id", objectId)) return "album";
  return undefined;
}

type FacebookCommentObjectType = "post" | "photo" | "video" | "comment" | "album";

function insertComment(store: Store, input: FacebookSeedComment) {
  const fs = getFacebookStore(store);
  const parent = input.parent_id ? fs.comments.findOneBy("comment_id", input.parent_id) : undefined;
  const targetId = parent?.comment_id ?? input.object_id;
  const objectType = parent ? "comment" : objectTypeFor(store, targetId);
  if (!objectType) return undefined;
  const authorPage = findFacebookPage(store, input.page);
  const authorUser = authorPage ? undefined : (findFacebookUser(store, input.username) ?? fs.users.all()[0]);
  if (!authorPage && !authorUser) return undefined;
  const numeric = nextFacebookId(store, "comment");
  const commentId = input.id ?? `${targetId}_${numeric}`;
  const created = seedTimestamp(input.created_time);
  return fs.comments.insert({
    comment_id: commentId,
    object_type: objectType,
    object_id: targetId,
    parent_comment_id: parent?.comment_id ?? null,
    author_type: authorPage ? "page" : "user",
    author_id: authorPage?.page_id ?? authorUser!.facebook_id,
    author_name: authorPage?.name ?? authorUser!.name,
    message: input.message,
    created_time: created,
    updated_time: created,
    can_comment: true,
    can_reply_privately: objectType === "post" || objectType === "comment",
    comment_count: 0,
    like_count: input.like_count ?? 0,
    is_hidden: input.is_hidden ?? false,
    is_private: false,
    user_likes: false,
    attachment_url: null,
    deleted: false,
  });
}

function insertReview(store: Store, input: NonNullable<FacebookSeedConfig["reviews"]>[number]) {
  const fs = getFacebookStore(store);
  const page = findFacebookPage(store, input.page) ?? fs.pages.all()[0];
  const user = findFacebookUser(store, input.username) ?? fs.users.all()[0];
  if (!page || !user) return undefined;
  return fs.reviews.insert({
    page_id: page.page_id,
    reviewer_user_id: user.facebook_id,
    reviewer_name: user.name,
    recommendation_type: input.recommendation_type,
    review_text: input.review_text,
    created_time: seedTimestamp(input.created_time),
  });
}

export function applyFacebookConfig(store: Store, config: FacebookSeedConfig): void {
  const fs = getFacebookStore(store);
  for (const collection of [
    fs.users,
    fs.pages,
    fs.posts,
    fs.photos,
    fs.videos,
    fs.albums,
    fs.stories,
    fs.abTests,
    fs.comments,
    fs.instagramContainers,
    fs.instagramMedia,
    fs.likes,
    fs.reviews,
    fs.oauthClients,
    fs.pageSubscriptions,
  ]) {
    collection.clear();
  }
  store.setData("facebook.oauth.accessTokens", new Map());
  store.setData("facebook.oauth.pendingCodes", new Map());
  store.setData("facebook.idCounters", {});
  store.setData("facebook.blockedUsers", {});

  for (const client of config.oauth_clients ?? []) {
    fs.oauthClients.insert({
      client_id: client.client_id,
      client_secret: client.client_secret,
      name: client.name ?? "Facebook app",
      redirect_uris: client.redirect_uris,
      category: client.category ?? "Business",
      link: client.link ?? `https://developers.facebook.com/apps/${client.client_id}`,
    });
  }
  for (const user of config.users ?? []) insertUser(store, user);
  for (const page of config.pages ?? []) insertPage(store, page);
  for (const album of config.albums ?? []) insertAlbum(store, album);
  for (const post of config.posts ?? []) insertPost(store, post);
  for (const photo of config.photos ?? []) insertPhoto(store, photo);
  for (const video of config.videos ?? []) insertVideo(store, video);
  for (const comment of config.comments ?? []) insertComment(store, comment);
  for (const review of config.reviews ?? []) insertReview(store, review);

  for (const album of fs.albums.all()) {
    const count = fs.photos.findBy("album_id", album.album_id).filter((photo) => !photo.deleted).length;
    fs.albums.update(album.id, { count });
  }
  for (const comment of fs.comments.all()) {
    const count = fs.comments.findBy("parent_comment_id", comment.comment_id).filter((reply) => !reply.deleted).length;
    fs.comments.update(comment.id, { comment_count: count });
  }

  store.setData("facebook.webhookConfig", config.webhooks ?? []);
}

export function syncFacebookWebhooks(store: Store, webhooks: WebhookDispatcher): void {
  for (const existing of webhooks.getSubscriptions("facebook")) webhooks.unregister(existing.id);
  const configured = store.getData<FacebookSeedConfig["webhooks"]>("facebook.webhookConfig") ?? [];
  configured.forEach((hook, index) => {
    webhooks.register({
      url: hook.url,
      events: hook.events ?? ["feed"],
      active: hook.active ?? true,
      secret: hook.secret,
      owner: "facebook",
      id: index + 1,
    });
  });
}

export function seedFacebookFromConfig(store: Store, config: FacebookSeedConfig): void {
  const merged = { ...buildDefaultFacebookConfig(), ...config };
  setFacebookSeedConfig(store, merged);
  applyFacebookConfig(store, merged);
}
