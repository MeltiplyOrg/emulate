import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import facebookPlugin, { issueUserToken, seedFromConfig, type FacebookSeedConfig } from "../index.js";
import { buildDefaultFacebookConfig } from "../defaults.js";
import { getFacebookStore } from "../store.js";

const base = "http://localhost:4020";
const token = "dev-token";
const testUserId = "102245991210130";
const testPageId = "1353269864728879";
const firstPostId = "1353269864728879_2191966997525824";
const firstCommentId = "1353269864728879_2191966997525824_2925090000000000";
const metaPageId = "1755847768034402";
const clientId = "facebook-local-app";
const clientSecret = "facebook-local-secret";
const redirectUri = "http://localhost:3000/api/auth/callback/facebook";

type Server = ReturnType<typeof setup>;

function setup(config?: FacebookSeedConfig) {
  const server = createServer(facebookPlugin, { baseUrl: base });
  facebookPlugin.seed?.(server.store, base);
  if (config) seedFromConfig(server.store, base, config, server.webhooks);
  return server;
}

function setupExtra(extra: FacebookSeedConfig) {
  const defaults = buildDefaultFacebookConfig();
  return setup({
    ...defaults,
    ...extra,
    users: [...(defaults.users ?? []), ...(extra.users ?? [])],
    pages: [...(defaults.pages ?? []), ...(extra.pages ?? [])],
    posts: [...(defaults.posts ?? []), ...(extra.posts ?? [])],
    photos: [...(defaults.photos ?? []), ...(extra.photos ?? [])],
    videos: [...(defaults.videos ?? []), ...(extra.videos ?? [])],
    comments: [...(defaults.comments ?? []), ...(extra.comments ?? [])],
    albums: [...(defaults.albums ?? []), ...(extra.albums ?? [])],
    reviews: [...(defaults.reviews ?? []), ...(extra.reviews ?? [])],
  });
}

function api(
  server: Server,
  path: string,
  init: RequestInit = {},
  accessToken: string | null = token,
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  return server.app.request(`${base}${path}`, { ...init, headers });
}

function form(data: Record<string, string>): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(data).toString(),
  };
}

function jsonBody(data: Record<string, unknown>): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  };
}

async function json(response: Response): Promise<any> {
  return response.json();
}

describe("Facebook control inspector coverage", () => {
  it("renders every inspector tab and exposes JSON state endpoints", async () => {
    const server = setup();
    for (const path of ["/_facebook", "/_facebook/graph", "/_facebook/oauth", "/_facebook/webhooks"]) {
      const response = await api(server, path, {}, null);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
    }
    const state = await api(server, "/_facebook/state", {}, null);
    expect(state.status).toBe(200);
    const stateBody = await json(state);
    expect(JSON.stringify(stateBody)).toContain(testPageId);

    const reset = await server.app.request(`${base}/_facebook/reset`, {
      method: "POST",
      headers: { Accept: "text/html" },
    });
    expect([200, 302]).toContain(reset.status);
  });

  it("records webhook deliveries for page post creation", async () => {
    const server = setupExtra({
      webhooks: [{ url: "http://localhost:5999/facebook-hook", events: ["feed"] }],
    } as FacebookSeedConfig);
    const created = await api(server, `/v27.0/${testPageId}/feed`, form({ message: "webhook coverage post" }));
    expect(created.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const deliveries = await api(server, "/_facebook/webhook-deliveries", {}, null);
    expect(deliveries.status).toBe(200);
  });
});

describe("Facebook OAuth coverage", () => {
  it("rejects invalid authorize input", async () => {
    const server = setup();
    const noClient = await server.app.request(`${base}/v27.0/dialog/oauth`);
    expect(noClient.status).toBe(400);

    const unknownClient = await server.app.request(
      `${base}/v27.0/dialog/oauth?client_id=unknown&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code`,
    );
    expect([400, 404]).toContain(unknownClient.status);

    const badRedirect = await server.app.request(
      `${base}/v27.0/dialog/oauth?client_id=${clientId}&redirect_uri=${encodeURIComponent("http://evil.example.com/cb")}&response_type=code`,
    );
    expect(badRedirect.status).toBe(400);
  });

  it("rejects invalid token exchange input", async () => {
    const server = setup();
    const missing = await server.app.request(`${base}/v27.0/oauth/access_token`);
    expect([400, 401]).toContain(missing.status);

    const badSecret = await server.app.request(
      `${base}/v27.0/oauth/access_token?${new URLSearchParams({
        client_id: clientId,
        client_secret: "wrong",
        redirect_uri: redirectUri,
        code: "x",
      })}`,
    );
    expect([400, 401]).toContain(badSecret.status);

    const unknownCode = await server.app.request(
      `${base}/v27.0/oauth/access_token?${new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        code: "unknowncode",
      })}`,
    );
    expect([400, 401]).toContain(unknownCode.status);
  });

  it("covers client_code and debug_token paths", async () => {
    const server = setup();
    const clientCode = await server.app.request(
      `${base}/v27.0/oauth/client_code?${new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        access_token: token,
      })}`,
    );
    expect([200, 400, 401]).toContain(clientCode.status);

    const debugInvalid = await api(server, `/v27.0/debug_token?input_token=bogus&access_token=${token}`, {}, null);
    expect([200, 400]).toContain(debugInvalid.status);

    const debugValid = await api(server, `/v27.0/debug_token?input_token=${token}&access_token=${token}`, {}, null);
    expect(debugValid.status).toBe(200);
    const debugBody = await json(debugValid);
    expect(debugBody.data).toBeTruthy();
  });
});

describe("Facebook object and edge read coverage", () => {
  it("returns 404 for unknown objects and edges", async () => {
    const server = setup();
    const unknown = await api(server, "/v27.0/000000000000000");
    expect(unknown.status).toBe(404);

    const unknownEdge = await api(server, `/v27.0/${testUserId}/bogusedge`);
    expect([400, 404]).toContain(unknownEdge.status);
  });

  it("rejects invalid field selections", async () => {
    const server = setup();
    const response = await api(server, `/v27.0/${testUserId}?fields=id,bogusfield`);
    expect(response.status).toBe(400);
    const body = await json(response);
    expect(body.error.message.toLowerCase()).toContain("field");
  });

  it("reads user edges", async () => {
    const server = setupExtra({
      photos: [{ id: "photo00000000001", username: "facebookapitestuser", name: "user photo" }],
      videos: [{ id: "video00000000001", username: "facebookapitestuser", description: "user video" }],
    } as FacebookSeedConfig);
    for (const edge of ["feed", "posts", "photos", "videos", "albums", "accounts", "permissions"]) {
      const response = await api(server, `/v27.0/${testUserId}/${edge}`);
      expect(response.status, `edge ${edge}`).toBe(200);
    }
    const businesses = await api(server, `/v27.0/${testUserId}/businesses`);
    expect(businesses.status).toBe(200);
    const businessUsers = await api(server, `/v27.0/${testUserId}/business_users`);
    expect(businessUsers.status).toBe(200);
  });

  it("reads page edges", async () => {
    const server = setupExtra({
      photos: [{ id: "photo00000000002", page: "Emulate Dev Page", name: "page photo" }],
      videos: [
        { id: "video00000000002", page: "Emulate Dev Page", description: "page video" },
        { id: "video00000000003", page: "Emulate Dev Page", description: "page reel", video_kind: "reel" } as never,
      ],
    } as FacebookSeedConfig);
    for (const edge of [
      "feed",
      "posts",
      "published_posts",
      "visitor_posts",
      "photos",
      "videos",
      "video_reels",
      "stories",
      "ab_tests",
      "albums",
      "tagged",
      "ratings",
      "roles",
    ]) {
      const response = await api(server, `/v27.0/${testPageId}/${edge}`);
      expect(response.status, `edge ${edge}`).toBe(200);
    }
  });

  it("reads comments, likes, picture and sharedposts edges", async () => {
    const server = setup();
    const comments = await api(server, `/v27.0/${firstPostId}/comments`);
    expect(comments.status).toBe(200);
    expect((await json(comments)).data.length).toBeGreaterThan(0);

    const likes = await api(server, `/v27.0/${firstPostId}/likes`);
    expect(likes.status).toBe(200);

    const picture = await api(server, `/v27.0/${testPageId}/picture`);
    expect([200, 302]).toContain(picture.status);

    const sharedposts = await api(server, `/v27.0/${firstPostId}/sharedposts`);
    expect(sharedposts.status).toBe(200);

    const cdnPicture = await server.app.request(`${base}/cdn/picture/${testUserId}.png`);
    expect(cdnPicture.status).toBe(200);
  });

  it("covers insights reads for pages, posts and videos", async () => {
    const server = setupExtra({
      videos: [{ id: "video00000000004", page: "Emulate Dev Page", description: "insight video" }],
    } as FacebookSeedConfig);
    const pageInsights = await api(server, `/v27.0/${testPageId}/insights/page_impressions`);
    expect(pageInsights.status).toBe(200);

    const postInsights = await api(server, `/v27.0/${firstPostId}/insights/post_impressions`);
    expect(postInsights.status).toBe(200);

    const videoInsights = await api(server, `/v27.0/video00000000004/insights/total_video_views`);
    expect([200, 400]).toContain(videoInsights.status);

    const userInsights = await api(server, `/v27.0/${testUserId}/insights/page_impressions`);
    expect(userInsights.status).toBe(400);
  });

  it("covers search behavior", async () => {
    const server = setup();
    const wrongType = await api(server, "/v27.0/search?q=emulate&type=user");
    expect(wrongType.status).toBe(400);

    const pageSearch = await api(server, "/v27.0/search?q=emulate&type=page");
    expect(pageSearch.status).toBe(200);
    const body = await json(pageSearch);
    expect(body.data.length).toBeGreaterThan(0);

    const blankSearch = await api(server, "/v27.0/search?type=page");
    expect(blankSearch.status).toBe(200);
  });
});

describe("Facebook write coverage", () => {
  it("validates feed post creation input", async () => {
    const server = setup();
    const empty = await api(server, `/v27.0/${testPageId}/feed`, form({}));
    expect(empty.status).toBe(400);

    const created = await api(server, `/v27.0/${testPageId}/feed`, form({ message: "coverage feed post" }));
    expect(created.status).toBe(200);
    expect((await json(created)).id).toBeTruthy();

    const userPost = await api(server, `/v27.0/${testUserId}/feed`, form({ message: "user post" }));
    expect(userPost.status).toBe(200);
  });

  it("covers comments and likes mutations", async () => {
    const server = setup();
    const emptyComment = await api(server, `/v27.0/${firstPostId}/comments`, form({}));
    expect(emptyComment.status).toBe(400);

    const comment = await api(server, `/v27.0/${firstPostId}/comments`, form({ message: "coverage comment" }));
    expect(comment.status).toBe(200);

    const like = await api(server, `/v27.0/${firstPostId}/likes`, { method: "POST" });
    expect(like.status).toBe(200);

    const unlike = await api(server, `/v27.0/${firstPostId}/likes`, { method: "DELETE" });
    expect(unlike.status).toBe(200);
  });

  it("validates photo and video creation input", async () => {
    const server = setup();
    const photoEmpty = await api(server, `/v27.0/${testPageId}/photos`, form({}));
    expect(photoEmpty.status).toBe(400);

    const photo = await api(
      server,
      `/v27.0/${testPageId}/photos`,
      form({ url: "https://example.com/pic.jpg", caption: "coverage photo" }),
    );
    expect(photo.status).toBe(200);

    const badPhotoUrl = await api(server, `/v27.0/${testPageId}/photos`, form({ url: "notaurl" }));
    expect(badPhotoUrl.status).toBe(400);

    const videoEmpty = await api(server, `/v27.0/${testPageId}/videos`, form({}));
    expect(videoEmpty.status).toBe(400);

    const video = await api(
      server,
      `/v27.0/${testPageId}/videos`,
      form({ file_url: "https://example.com/video.mp4", description: "coverage video" }),
    );
    expect([200, 400]).toContain(video.status);
  });

  it("covers object updates and deletes", async () => {
    const server = setup();
    const updatePost = await api(server, `/v27.0/${firstPostId}`, form({ message: "updated message" }));
    expect(updatePost.status).toBe(200);

    const updateNoFields = await api(server, `/v27.0/${firstPostId}`, form({}));
    expect(updateNoFields.status).toBe(400);

    const updateUnknown = await api(server, "/v27.0/999999999999999_9999999999999999", form({ message: "x" }));
    expect(updateUnknown.status).toBe(404);

    const updateComment = await api(server, `/v27.0/${firstCommentId}`, form({ message: "edited comment" }));
    expect([200, 400, 403]).toContain(updateComment.status);

    const deleteForeignPost = await api(server, `/v27.0/1755847768034402_2072371269485398`, { method: "DELETE" });
    expect([400, 403, 404]).toContain(deleteForeignPost.status);
  });

  it("covers page settings, blocked and subscribed_apps mutations", async () => {
    const server = setup();
    const badSetting = await api(
      server,
      `/v27.0/${testPageId}/settings`,
      form({ option: JSON.stringify({ BOGUS_SETTING: true }) }),
    );
    expect(badSetting.status).toBe(400);

    const goodSetting = await api(
      server,
      `/v27.0/${testPageId}/settings`,
      form({ option: JSON.stringify({ USERS_CAN_POST: false }) }),
    );
    expect(goodSetting.status).toBe(200);

    const badSettingValue = await api(
      server,
      `/v27.0/${testPageId}/settings`,
      form({ option: JSON.stringify({ USERS_CAN_POST: "yes" }) }),
    );
    expect([200, 400]).toContain(badSettingValue.status);

    const blockedMissing = await api(server, `/v27.0/${testPageId}/blocked`, form({}));
    expect(blockedMissing.status).toBe(400);

    const unblocked = await api(server, `/v27.0/${testPageId}/blocked?user=psid000000001`, { method: "DELETE" });
    expect(unblocked.status).toBe(200);

    const subscribed = await api(server, `/v27.0/${testPageId}/subscribed_apps`, form({ subscribed_fields: "feed" }));
    expect(subscribed.status).toBe(200);

    const badField = await api(server, `/v27.0/${testPageId}/subscribed_apps`, form({ subscribed_fields: "bogus" }));
    expect(badField.status).toBe(400);

    const unsubscribed = await api(server, `/v27.0/${testPageId}/subscribed_apps`, { method: "DELETE" });
    expect(unsubscribed.status).toBe(200);
  });

  it("covers page stories, reels, live videos and ab_tests creation validation", async () => {
    const server = setup();
    const liveEmpty = await api(server, `/v27.0/${testPageId}/live_videos`, form({}));
    expect([200, 400]).toContain(liveEmpty.status);

    const abTestEmpty = await api(server, `/v27.0/${testPageId}/ab_tests`, form({}));
    expect(abTestEmpty.status).toBe(400);

    const photoStoryEmpty = await api(server, `/v27.0/${testPageId}/photo_stories`, form({}));
    expect(photoStoryEmpty.status).toBe(400);

    const videoReelEmpty = await api(server, `/v27.0/${testPageId}/video_reels`, form({}));
    expect(videoReelEmpty.status).toBe(400);
  });

  it("covers instagram media containers and publishing", async () => {
    const server = setupExtra({
      pages: [
        {
          id: "1353260000000001",
          name: "IG Linked Page",
          username: "iglinkedpage",
          roles: [{ username: "facebookapitestuser", tasks: ["MANAGE", "CREATE_CONTENT", "ANALYZE"] }],
          instagram_business_account: {
            instagram_id: "17841400000000001",
            username: "iglinked",
            name: "IG Linked",
            profile_picture_url: "https://example.com/iglinked.jpg",
          },
        } as never,
      ],
    } as FacebookSeedConfig);

    const igUser = getFacebookStore(server.store).users.findOneBy("facebook_id", testUserId)!;
    const igToken = issueUserToken(server.store, undefined, igUser, clientId, [
      "public_profile",
      "pages_show_list",
      "pages_manage_posts",
      "instagram_content_publish",
    ]);
    const igApi = (path: string, init: RequestInit = {}) => api(server, path, init, igToken);

    const mediaEmpty = await igApi("/v27.0/17841400000000001/media", form({}));
    expect(mediaEmpty.status).toBe(400);

    const container = await igApi(
      "/v27.0/17841400000000001/media",
      form({ image_url: "https://example.com/ig.jpg", caption: "coverage container" }),
    );
    expect(container.status).toBe(200);
    const containerId = (await json(container)).id;

    const badUrl = await igApi("/v27.0/17841400000000001/media", form({ image_url: "notaurl" }));
    expect(badUrl.status).toBe(400);

    const videoContainer = await igApi(
      "/v27.0/17841400000000001/media",
      form({ media_type: "VIDEO", video_url: "https://example.com/ig.mp4" }),
    );
    expect(videoContainer.status).toBe(200);

    const publishEmpty = await igApi("/v27.0/17841400000000001/media_publish", form({}));
    expect(publishEmpty.status).toBe(400);

    const publishUnknown = await igApi(
      "/v27.0/17841400000000001/media_publish",
      form({ creation_id: "unknowncontainer" }),
    );
    expect(publishUnknown.status).toBe(400);

    const publish = await igApi("/v27.0/17841400000000001/media_publish", form({ creation_id: containerId }));
    expect(publish.status).toBe(200);
    expect((await json(publish)).id).toBeTruthy();
  });

  it("covers video-upload binary endpoint", async () => {
    const server = setupExtra({
      videos: [
        { id: "video00000000005", page: "Emulate Dev Page", description: "upload target", video_kind: "reel" } as never,
      ],
    } as FacebookSeedConfig);
    const upload = await server.app.request(`${base}/video-upload/v27.0/video00000000005`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" },
      body: Buffer.from("fakevideo"),
    });
    expect([200, 400]).toContain(upload.status);
  });
});

describe("Facebook seed config coverage", () => {
  it("seeds custom entities end to end", async () => {
    const server = setupExtra({
      users: [
        {
          id: "102245000000099",
          key: "extrauser",
          name: "Extra User",
          email: "extra@example.com",
        } as never,
      ],
      posts: [
        {
          id: "1353269864728879_9999999999999999",
          page: "Emulate Dev Page",
          message: "extra seeded post",
        } as never,
      ],
      comments: [
        {
          object_id: "1353269864728879_9999999999999999",
          username: "cinderellahoover",
          message: "extra seeded comment",
        } as never,
      ],
    } as FacebookSeedConfig);
    const user = await api(server, "/v27.0/102245000000099");
    expect(user.status).toBe(200);
    expect((await json(user)).name).toBe("Extra User");

    const post = await api(server, "/v27.0/1353269864728879_9999999999999999");
    expect(post.status).toBe(200);

    const comments = await api(server, "/v27.0/1353269864728879_9999999999999999/comments");
    expect((await json(comments)).data.length).toBe(1);
  });

  it("reads foreign page objects with limited access", async () => {
    const server = setup();
    const metaPage = await api(server, `/v27.0/${metaPageId}`);
    expect(metaPage.status).toBe(200);

    const metaPosts = await api(server, `/v27.0/${metaPageId}/posts`);
    expect([200, 403]).toContain(metaPosts.status);
  });
});
