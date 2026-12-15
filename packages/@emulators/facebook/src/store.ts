import type { Store } from "@emulators/core";
import type {
  FacebookAbTest,
  FacebookAlbum,
  FacebookComment,
  FacebookInstagramMedia,
  FacebookInstagramMediaContainer,
  FacebookLike,
  FacebookOAuthClient,
  FacebookPage,
  FacebookPageSubscription,
  FacebookPendingCode,
  FacebookPhoto,
  FacebookPost,
  FacebookReview,
  FacebookStory,
  FacebookTokenRecord,
  FacebookUser,
  FacebookVideo,
} from "./entities.js";

export function getFacebookStore(store: Store) {
  return {
    users: store.collection<FacebookUser>("facebook.users", ["facebook_id", "email"]),
    pages: store.collection<FacebookPage>("facebook.pages", ["page_id", "name"]),
    posts: store.collection<FacebookPost>("facebook.posts", ["post_id", "owner_id", "author_id"]),
    photos: store.collection<FacebookPhoto>("facebook.photos", ["photo_id", "owner_id", "post_id", "album_id"]),
    videos: store.collection<FacebookVideo>("facebook.videos", ["video_id", "owner_id", "post_id"]),
    stories: store.collection<FacebookStory>("facebook.stories", ["story_id", "page_id", "media_id", "post_id"]),
    abTests: store.collection<FacebookAbTest>("facebook.ab_tests", ["ab_test_id", "page_id"]),
    albums: store.collection<FacebookAlbum>("facebook.albums", ["album_id", "owner_id"]),
    comments: store.collection<FacebookComment>("facebook.comments", ["comment_id", "object_id", "parent_comment_id"]),
    instagramContainers: store.collection<FacebookInstagramMediaContainer>("facebook.instagram_containers", [
      "container_id",
      "ig_user_id",
    ]),
    instagramMedia: store.collection<FacebookInstagramMedia>("facebook.instagram_media", ["media_id", "ig_user_id"]),
    likes: store.collection<FacebookLike>("facebook.likes", ["object_id", "actor_id"]),
    reviews: store.collection<FacebookReview>("facebook.reviews", ["page_id", "reviewer_user_id"]),
    oauthClients: store.collection<FacebookOAuthClient>("facebook.oauth_clients", ["client_id"]),
    pageSubscriptions: store.collection<FacebookPageSubscription>("facebook.page_subscriptions", [
      "page_id",
      "client_id",
    ]),
  };
}

export type FacebookStore = ReturnType<typeof getFacebookStore>;

export function getAccessTokens(store: Store): Map<string, FacebookTokenRecord> {
  let tokens = store.getData<Map<string, FacebookTokenRecord>>("facebook.oauth.accessTokens");
  if (!(tokens instanceof Map)) {
    tokens = new Map();
    store.setData("facebook.oauth.accessTokens", tokens);
  }
  return tokens;
}

export function getPendingCodes(store: Store): Map<string, FacebookPendingCode> {
  let codes = store.getData<Map<string, FacebookPendingCode>>("facebook.oauth.pendingCodes");
  if (!(codes instanceof Map)) {
    codes = new Map();
    store.setData("facebook.oauth.pendingCodes", codes);
  }
  return codes;
}

export function nextFacebookId(
  store: Store,
  kind:
    | "user"
    | "page"
    | "post"
    | "photo"
    | "video"
    | "comment"
    | "album"
    | "like"
    | "subscription"
    | "story"
    | "ab_test"
    | "instagram_container"
    | "instagram_media",
): string {
  const counters = (() => {
    let value = store.getData<Record<string, number>>("facebook.idCounters");
    if (!value || typeof value !== "object" || value instanceof Map) {
      value = {};
      store.setData("facebook.idCounters", value);
    }
    return value;
  })();
  const bases: Record<typeof kind, bigint> = {
    user: 102245000000000n,
    page: 1353260000000000n,
    post: 2191960000000000n,
    photo: 1353270000000000n,
    video: 2384750000000000n,
    comment: 2925090000000000n,
    album: 1015130000000000n,
    like: 1n,
    subscription: 1n,
    story: 3400000000000000n,
    ab_test: 3500000000000000n,
    instagram_container: 1790000000000000n,
    instagram_media: 1791000000000000n,
  };
  let next = Math.max(counters[kind] ?? 0, 0);
  const lookup: Partial<Record<typeof kind, { collection: string; field: string; composite?: boolean }>> = {
    user: { collection: "facebook.users", field: "facebook_id" },
    page: { collection: "facebook.pages", field: "page_id" },
    post: { collection: "facebook.posts", field: "post_id", composite: true },
    photo: { collection: "facebook.photos", field: "photo_id" },
    video: { collection: "facebook.videos", field: "video_id" },
    comment: { collection: "facebook.comments", field: "comment_id", composite: true },
    album: { collection: "facebook.albums", field: "album_id" },
    story: { collection: "facebook.stories", field: "story_id" },
    ab_test: { collection: "facebook.ab_tests", field: "ab_test_id" },
    instagram_container: { collection: "facebook.instagram_containers", field: "container_id" },
    instagram_media: { collection: "facebook.instagram_media", field: "media_id" },
  };
  let candidate = (bases[kind] + BigInt(next)).toString();
  const target = lookup[kind];
  if (target) {
    const collection = store.collection<any>(target.collection);
    const exists = () =>
      target.composite
        ? collection
            .all()
            .some(
              (item: Record<string, unknown>) =>
                String(item[target.field]).endsWith(`_${candidate}`) || item[target.field] === candidate,
            )
        : Boolean(collection.findOneBy(target.field, candidate));
    while (exists()) {
      next += 1;
      candidate = (bases[kind] + BigInt(next)).toString();
    }
  }
  counters[kind] = next + 1;
  return candidate;
}

export function postNumericPart(postId: string): string {
  const index = postId.lastIndexOf("_");
  return index === -1 ? postId : postId.slice(index + 1);
}

export function makePostId(ownerId: string, numericPart: string): string {
  return `${ownerId}_${numericPart}`;
}

export function pageScopedUserId(pageInternalId: number, userInternalId: number): string {
  return (
    700000000000000n +
    BigInt(userInternalId) * 100000n +
    BigInt(Math.max(0, pageInternalId % 100000))
  ).toString();
}
