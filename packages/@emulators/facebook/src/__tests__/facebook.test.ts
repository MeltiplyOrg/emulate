import { describe, expect, it } from "vitest";
import { createServer } from "@emulators/core";
import facebookPlugin, { issueUserToken, seedFromConfig, type FacebookSeedConfig } from "../index.js";
import { getAccessTokens, getFacebookStore } from "../store.js";

const base = "http://localhost:4020";
const token = "dev-token";
const testUserId = "102245991210130";
const testPageId = "1353269864728879";
const firstPostId = "1353269864728879_2191966997525824";
const firstCommentId = "1353269864728879_2191966997525824_2925090000000000";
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

function authorizationParams(
  scope = "public_profile,email,pages_show_list,pages_manage_posts,pages_read_engagement,pages_manage_metadata,pages_manage_engagement,read_insights,publish_video",
) {
  return new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope,
    state: "abc123",
  });
}

async function completeAuthorize(server: Server, scope?: string) {
  const params = authorizationParams(scope);
  const page = await server.app.request(`${base}/v27.0/dialog/oauth?${params}`);
  expect(page.status).toBe(200);
  expect(await page.text()).toContain("Log in with Facebook");
  const callbackParams = new URLSearchParams(Object.fromEntries(params));
  callbackParams.set("user_id", testUserId);
  const callback = await server.app.request(`${base}/dialog/oauth/callback`, form(Object.fromEntries(callbackParams)));
  expect(callback.status).toBe(302);
  const location = new URL(callback.headers.get("location")!);
  expect(location.searchParams.get("state")).toBe("abc123");
  return location.searchParams.get("code")!;
}

async function exchangeCode(server: Server, code: string) {
  const exchange = await server.app.request(
    `${base}/v27.0/oauth/access_token?${new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
    })}`,
  );
  expect(exchange.status).toBe(200);
  return json(exchange);
}

describe("Facebook object reads and authentication", () => {
  it("returns the Meta missing-token error envelope", async () => {
    const server = setup();
    const response = await api(server, "/v27.0/me", {}, null);
    expect(response.status).toBe(400);
    const body = await json(response);
    expect(body.error).toMatchObject({
      message: "An access token is required to request this resource.",
      type: "OAuthException",
      code: 104,
    });
    expect(body.error.fbtrace_id).toEqual(expect.any(String));
  });

  it("reads /me with default public profile fields and field filtering", async () => {
    const server = setup();
    const response = await api(server, "/v27.0/me");
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({
      id: testUserId,
      name: "Facebook API Test User",
    });

    const filtered = await api(server, "/v27.0/me?fields=id,name,email,locale,timezone,verified");
    expect(await json(filtered)).toEqual({
      id: testUserId,
      name: "Facebook API Test User",
      email: "facebookapitestuser@example.com",
      locale: "en_US",
      timezone: 0,
      verified: true,
    });
  });

  it("accepts access_token in the query string and supports unversioned API paths", async () => {
    const server = setup();
    const response = await server.app.request(`${base}/me?fields=id,name&access_token=${token}`);
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({ id: testUserId, name: "Facebook API Test User" });
  });

  it("rejects unknown fields with the standard Graph error envelope", async () => {
    const server = setup();
    const response = await api(server, "/v27.0/me?fields=id,not_a_field");
    expect(response.status).toBe(400);
    const body = await json(response);
    expect(body.error).toMatchObject({ type: "GraphMethodException", code: 100 });
    expect(body.error.fbtrace_id).toEqual(expect.any(String));
  });

  it("returns profile picture JSON or redirects like the picture edge", async () => {
    const server = setup();
    const data = await api(server, "/v27.0/me/picture?redirect=false&type=large");
    expect(data.status).toBe(200);
    expect(await json(data)).toMatchObject({
      data: {
        width: 200,
        height: 200,
        is_silhouette: false,
        url: `https://graph.facebook.com/cdn/picture/${testUserId}.png`,
      },
    });
    const redirect = await api(server, "/v27.0/me/picture", { redirect: "manual" });
    expect(redirect.status).toBe(302);
  });

  it("reads Page details and the seeded post object with exact composite IDs", async () => {
    const server = setup();
    const pageResponse = await api(
      server,
      `/v27.0/${testPageId}?fields=id,name,category,category_list,about,fan_count,is_published`,
    );
    expect(pageResponse.status).toBe(200);
    expect(await json(pageResponse)).toMatchObject({
      id: testPageId,
      name: "Emulate Dev Page",
      category: "Software",
      about: "Local Facebook Page emulation.",
      fan_count: 128,
      is_published: true,
    });

    const postResponse = await api(
      server,
      `/v27.0/${firstPostId}?fields=id,message,created_time,permalink_url,from,privacy,is_published`,
    );
    expect(postResponse.status).toBe(200);
    expect(await json(postResponse)).toMatchObject({
      id: firstPostId,
      message: "Hello from the local Facebook emulator.",
      permalink_url: `https://www.facebook.com/${firstPostId}`,
      from: { id: testPageId, name: "Emulate Dev Page" },
      privacy: { value: "EVERYONE" },
      is_published: true,
    });
  });

  it("paginates Page feed with cursors and filters by since and until", async () => {
    const server = setup();
    for (let index = 0; index < 3; index += 1) {
      const created = await api(server, `/v27.0/${testPageId}/feed`, form({ message: `Pagination post ${index}` }));
      expect(created.status).toBe(200);
    }
    const firstPage = await api(server, `/v27.0/${testPageId}/feed?fields=id,message&limit=2`);
    expect(firstPage.status).toBe(200);
    const firstBody = await json(firstPage);
    expect(firstBody.data).toHaveLength(2);
    expect(firstBody.paging.next).toContain("after=");
    const after = new URL(firstBody.paging.next).searchParams.get("after")!;
    const secondPage = await api(
      server,
      `/v27.0/${testPageId}/feed?fields=id,message&limit=2&after=${encodeURIComponent(after)}`,
    );
    const secondBody = await json(secondPage);
    expect(secondBody.data.length).toBeGreaterThan(0);
    expect(secondBody.data[0].id).not.toBe(firstBody.data[0].id);

    const filtered = await api(
      server,
      `/v27.0/${testPageId}/feed?since=2026-01-01T12:00:00Z&until=2026-01-01T13:00:00Z`,
    );
    const filteredBody = await json(filtered);
    expect(filteredBody.data.map((post: any) => post.id)).toEqual([firstPostId]);
  });

  it("lists /me/accounts with Page access tokens, categories, and tasks", async () => {
    const server = setup();
    const response = await api(
      server,
      "/v27.0/me/accounts?fields=id,name,username,access_token,picture.type(square),category,tasks,fan_count,followers_count",
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      id: testPageId,
      name: "Emulate Dev Page",
      username: "emulatedevpage",
      category: "Software",
      fan_count: 128,
      followers_count: 140,
      picture: { data: { url: expect.any(String), width: 50, height: 50 } },
      tasks: expect.arrayContaining(["CREATE_CONTENT", "MANAGE", "ANALYZE"]),
    });
    expect(body.data[0].access_token).toMatch(/^EAA/);
  });

  it("exposes seeded Instagram business accounts through Page and object reads", async () => {
    const server = setup({
      pages: [
        {
          id: "1353269864728880",
          name: "Linked Instagram Page",
          instagram_business_account: {
            instagram_id: "17841405309211844",
            username: "instagramapitestuser",
            name: "Instagram API Test User",
            profile_picture_url: "https://example.com/instagramapitestuser.jpg",
          },
          roles: [{ username: "facebookapitestuser", tasks: ["MANAGE", "CREATE_CONTENT", "ANALYZE"] }],
        },
      ],
    });
    const accounts = await api(server, "/v27.0/me/accounts?fields=id,name,instagram_business_account");
    expect(accounts.status).toBe(200);
    const rows = (await json(accounts)).data;
    expect(rows.find((row: any) => row.id === "1353269864728880")).toMatchObject({
      instagram_business_account: { id: "17841405309211844" },
    });

    const pageDetails = await api(server, "/v27.0/1353269864728880?fields=id,name,access_token");
    expect(pageDetails.status).toBe(200);
    expect((await json(pageDetails)).access_token).toMatch(/^EAA/);

    const instagramUser = await api(server, "/v27.0/17841405309211844?fields=id,username,name,profile_picture_url");
    expect(instagramUser.status).toBe(200);
    expect(await json(instagramUser)).toEqual({
      id: "17841405309211844",
      username: "instagramapitestuser",
      name: "Instagram API Test User",
      profile_picture_url: "https://example.com/instagramapitestuser.jpg",
    });
  });

  it("issues a distinct Page token when broader user scopes are required", async () => {
    const server = setup();
    const user = getFacebookStore(server.store).users.findOneBy("facebook_id", testUserId)!;
    const limited = issueUserToken(server.store, undefined, user, clientId, ["public_profile", "pages_show_list"]);
    const broad = issueUserToken(server.store, undefined, user, clientId, [
      "public_profile",
      "pages_show_list",
      "instagram_content_publish",
    ]);
    const first = await api(server, `/v27.0/${testPageId}?fields=id,access_token`, {}, limited);
    const second = await api(server, `/v27.0/${testPageId}?fields=id,access_token`, {}, broad);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const firstToken = (await json(first)).access_token;
    const secondToken = (await json(second)).access_token;
    expect(secondToken).not.toBe(firstToken);
    expect(getAccessTokens(server.store).get(firstToken)?.scopes).not.toContain("instagram_content_publish");
    expect(getAccessTokens(server.store).get(secondToken)?.scopes).toContain("instagram_content_publish");
  });

  it("serves the control inspector before generic object routes", async () => {
    const server = setup();
    const response = await api(server, "/_facebook", {}, null);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("Facebook");
  });
});

describe("Facebook OAuth and token lifecycle", () => {
  it("renders the authorization page and redirects with code and state", async () => {
    const server = setup();
    const code = await completeAuthorize(server);
    expect(code).toMatch(/^FBCODE/);
  });

  it("redirects exact cancellation parameters when access is denied", async () => {
    const server = setup();
    const params = authorizationParams("public_profile,email");
    params.set("cancel", "1");
    const callback = await server.app.request(`${base}/dialog/oauth/callback`, form(Object.fromEntries(params)));
    expect(callback.status).toBe(302);
    const location = new URL(callback.headers.get("location")!);
    expect(location.searchParams.get("error_reason")).toBe("user_denied");
    expect(location.searchParams.get("error")).toBe("access_denied");
    expect(location.searchParams.get("error_description")).toBe("Permissions error.");
    expect(location.searchParams.get("state")).toBe("abc123");
  });

  it("exchanges a single-use code for a short-lived user token", async () => {
    const server = setup();
    const code = await completeAuthorize(server);
    const body = await exchangeCode(server, code);
    expect(body).toMatchObject({ token_type: "bearer", expires_in: 3600 });
    expect(body.access_token).toMatch(/^EAA/);

    const replay = await server.app.request(
      `${base}/v27.0/oauth/access_token?${new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        code,
      })}`,
    );
    expect(replay.status).toBe(400);
    expect((await json(replay)).error.message).toBe("Invalid verification code format.");
  });

  it("supports token response_type with fragment redirect parameters", async () => {
    const server = setup();
    const params = authorizationParams("public_profile,email");
    params.set("response_type", "token granted_scopes");
    const callbackParams = new URLSearchParams(Object.fromEntries(params));
    callbackParams.set("user_id", testUserId);
    const callback = await server.app.request(
      `${base}/dialog/oauth/callback`,
      form(Object.fromEntries(callbackParams)),
    );
    expect(callback.status).toBe(302);
    const location = callback.headers.get("location")!;
    const fragment = new URLSearchParams(location.split("#")[1]);
    expect(fragment.get("access_token")).toMatch(/^EAA/);
    expect(fragment.get("expires_in")).toBe("3600");
    expect(fragment.get("granted_scopes")).toContain("email");
    expect(fragment.get("state")).toBe("abc123");
    expect(location.includes("?access_token=")).toBe(false);
  });

  it("exchanges short-lived tokens for long-lived tokens and debugs token metadata", async () => {
    const server = setup();
    const user = server.store
      .collection<any>("facebook.users", ["facebook_id", "email"])
      .findOneBy("facebook_id", testUserId);
    const shortToken = issueUserToken(server.store, undefined, user, clientId, ["public_profile", "email"]);
    const exchanged = await server.app.request(
      `${base}/v27.0/oauth/access_token?${new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "fb_exchange_token",
        fb_exchange_token: shortToken,
      })}`,
    );
    expect(exchanged.status).toBe(200);
    const exchangedBody = await json(exchanged);
    expect(exchangedBody).toMatchObject({ token_type: "bearer", expires_in: 5184000 });

    const debug = await server.app.request(
      `${base}/v27.0/debug_token?input_token=${exchangedBody.access_token}&access_token=${exchangedBody.access_token}`,
    );
    expect(debug.status).toBe(200);
    expect(await json(debug)).toMatchObject({
      data: {
        app_id: clientId,
        type: "USER",
        application: "Local Facebook App",
        is_valid: true,
        scopes: ["public_profile", "email"],
        user_id: testUserId,
      },
    });
  });

  it("creates and redeems client codes with machine IDs", async () => {
    const server = setup();
    const user = server.store
      .collection<any>("facebook.users", ["facebook_id", "email"])
      .findOneBy("facebook_id", testUserId);
    const longToken = issueUserToken(server.store, undefined, user, clientId, ["public_profile"], { longLived: true });
    const createCode = await server.app.request(
      `${base}/v27.0/oauth/client_code?${new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        access_token: longToken,
      })}`,
    );
    expect(createCode.status).toBe(200);
    const created = await json(createCode);
    expect(created.code).toMatch(/^FBCODE/);
    expect(created.machine_id).toMatch(/^emu-/);

    const redeemed = await server.app.request(
      `${base}/v27.0/oauth/access_token?${new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        code: created.code,
        machine_id: created.machine_id,
      })}`,
    );
    expect(redeemed.status).toBe(200);
    const redeemedBody = await json(redeemed);
    expect(redeemedBody).toMatchObject({ token_type: "bearer", expires_in: 5184000, machine_id: created.machine_id });
  });

  it("issues app tokens through client credentials and debugs them as APP tokens", async () => {
    const server = setup();
    const response = await server.app.request(
      `${base}/v27.0/oauth/access_token?grant_type=client_credentials&client_id=${clientId}&client_secret=${clientSecret}`,
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.access_token).toBe(`${clientId}|${clientSecret}`);
    expect(body.token_type).toBe("bearer");

    const debug = await server.app.request(
      `${base}/v27.0/debug_token?input_token=${encodeURIComponent(body.access_token)}&access_token=${encodeURIComponent(body.access_token)}`,
    );
    expect(await json(debug)).toMatchObject({
      data: {
        app_id: clientId,
        type: "APP",
        is_valid: true,
      },
    });
  });
});

describe("Facebook Pages publishing and object mutation", () => {
  it("creates a Page post and supports read-after-write field selection", async () => {
    const server = setup();
    const response = await api(
      server,
      `/v27.0/${testPageId}/feed?fields=id,message,created_time,permalink_url`,
      form({ message: "A new local Page post" }),
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.id).toMatch(new RegExp(`^${testPageId}_`));
    expect(body).toMatchObject({
      message: "A new local Page post",
      permalink_url: `https://www.facebook.com/${body.id}`,
    });
    expect(body.created_time).toMatch(/\+0000$/);

    const read = await api(server, `/v27.0/${body.id}?fields=id,message,from,is_published`);
    expect(await json(read)).toMatchObject({
      id: body.id,
      message: "A new local Page post",
      from: { id: testPageId, name: "Emulate Dev Page" },
      is_published: true,
    });
  });

  it("rejects duplicate consecutive Page posts with code 506", async () => {
    const server = setup();
    const first = await api(server, `/v27.0/${testPageId}/feed`, form({ message: "Duplicate local post" }));
    expect(first.status).toBe(200);
    const duplicate = await api(server, `/v27.0/${testPageId}/feed`, form({ message: "Duplicate local post" }));
    expect(duplicate.status).toBe(400);
    expect(await json(duplicate)).toMatchObject({
      error: {
        type: "GraphMethodException",
        code: 506,
      },
    });
  });

  it("validates scheduled publish windows and stores unpublished scheduled posts", async () => {
    const server = setup();
    const tooSoon = Math.floor((Date.now() + 5 * 60 * 1000) / 1000);
    const invalid = await api(
      server,
      `/v27.0/${testPageId}/feed`,
      form({
        message: "Too soon",
        published: "false",
        scheduled_publish_time: String(tooSoon),
      }),
    );
    expect(invalid.status).toBe(400);

    const validTime = Math.floor((Date.now() + 2 * 60 * 60 * 1000) / 1000);
    const valid = await api(
      server,
      `/v27.0/${testPageId}/feed?fields=id,message,is_published,scheduled_publish_time`,
      form({
        message: "Scheduled local post",
        published: "false",
        scheduled_publish_time: String(validTime),
      }),
    );
    expect(valid.status).toBe(200);
    expect(await json(valid)).toMatchObject({
      message: "Scheduled local post",
      is_published: false,
      scheduled_publish_time: validTime,
    });
  });

  it("updates and deletes only app-created posts and returns success envelopes", async () => {
    const server = setup();
    const created = await api(server, `/v27.0/${testPageId}/feed`, form({ message: "Before update" }));
    const { id } = await json(created);

    const updated = await api(server, `/v27.0/${id}`, form({ message: "After update" }));
    expect(updated.status).toBe(200);
    expect(await json(updated)).toEqual({ success: true });
    const read = await api(server, `/v27.0/${id}?fields=id,message`);
    expect(await json(read)).toMatchObject({ message: "After update" });

    const deleted = await api(server, `/v27.0/${id}`, { method: "DELETE" });
    expect(deleted.status).toBe(200);
    expect(await json(deleted)).toEqual({ success: true });
    const missing = await api(server, `/v27.0/${id}`);
    expect(missing.status).toBe(404);
  });

  it("publishes photos with post linkage, images metadata, and album counters", async () => {
    const server = setup();
    const response = await api(
      server,
      `/v27.0/${testPageId}/photos`,
      form({
        url: "https://example.com/photo.jpg",
        caption: "A local photo",
        album_id: "10151300000000001",
      }),
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.id).toMatch(/^\d+$/);
    expect(body.post_id).toMatch(new RegExp(`^${testPageId}_`));

    const photo = await api(server, `/v27.0/${body.id}?fields=id,name,images,from,page_story_id,width,height`);
    expect(photo.status).toBe(200);
    expect(await json(photo)).toMatchObject({
      id: body.id,
      name: "A local photo",
      page_story_id: body.post_id,
      width: 1080,
      height: 1080,
    });

    const album = await api(server, "/v27.0/10151300000000001?fields=id,count,cover_photo");
    expect(await json(album)).toMatchObject({ count: 1 });
  });

  it("publishes videos with video object metadata and linked feed posts", async () => {
    const server = setup();
    const response = await api(
      server,
      `/v27.0/${testPageId}/videos`,
      form({
        file_url: "https://example.com/video.mp4",
        title: "Local video",
        description: "A local video upload",
      }),
    );
    expect(response.status).toBe(200);
    const { id } = await json(response);
    const video = await api(server, `/v27.0/${id}?fields=id,name,description,source,length,format,from`);
    expect(video.status).toBe(200);
    expect(await json(video)).toMatchObject({
      id,
      name: "Local video",
      description: "A local video upload",
      source: "https://example.com/video.mp4",
      format: [{ embed_html: expect.stringContaining("video.php"), height: 720, width: 1280 }],
    });
  });

  it("updates Page details and settings through documented field shapes", async () => {
    const server = setup();
    const update = await api(
      server,
      `/v27.0/${testPageId}`,
      jsonBody({
        about: "Updated local Page",
        website: "https://example.com",
        emails: ["hello@example.com"],
      }),
    );
    expect(update.status).toBe(200);
    expect(await json(update)).toEqual({ success: true });
    const read = await api(server, `/v27.0/${testPageId}?fields=id,about,website,emails`);
    expect(await json(read)).toMatchObject({
      about: "Updated local Page",
      website: "https://example.com",
      emails: ["hello@example.com"],
    });

    const settings = await api(
      server,
      `/v27.0/${testPageId}/settings`,
      jsonBody({
        option: { USERS_CAN_POST: false },
      }),
    );
    expect(settings.status).toBe(200);
    expect(await json(settings)).toEqual({ success: true });
    const settingsRead = await api(server, `/v27.0/${testPageId}/settings`);
    expect((await json(settingsRead)).data).toContainEqual({ setting: "USERS_CAN_POST", value: false });
  });
});

describe("Facebook comments, likes, insights, and search", () => {
  it("lists seeded comments chronologically with summary metadata", async () => {
    const server = setup();
    const response = await api(
      server,
      `/v27.0/${firstPostId}/comments?fields=id,message,from,can_comment&summary=true`,
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      id: firstCommentId,
      message: "Local comment support is working.",
      from: { name: "Cinderella Hoover" },
      can_comment: true,
    });
    expect(body.summary).toEqual({ order: "chronological", total_count: 1 });
  });

  it("creates comments and nested replies with composite IDs and counts", async () => {
    const server = setup();
    const created = await api(server, `/v27.0/${firstPostId}/comments`, form({ message: "A new local comment" }));
    expect(created.status).toBe(200);
    const comment = await json(created);
    expect(comment.id).toMatch(/^1353269864728879_2191966997525824_/);

    const reply = await api(server, `/v27.0/${comment.id}/comments`, form({ message: "A nested reply" }));
    expect(reply.status).toBe(200);
    const replyBody = await json(reply);
    expect(replyBody.id).toMatch(new RegExp(`^${comment.id.replaceAll("_", "\\_")}_`));

    const parent = await api(server, `/v27.0/${comment.id}?fields=id,message,comment_count,parent`);
    expect(parent.status).toBe(200);
    expect(await json(parent)).toMatchObject({ comment_count: 1 });

    const stream = await api(server, `/v27.0/${firstPostId}/comments?filter=stream`);
    const streamBody = await json(stream);
    expect(streamBody.data.some((item: any) => item.id === replyBody.id)).toBe(true);
  });

  it("exposes Page-scoped user IDs in comment authors and creates Page-authored comments", async () => {
    const server = setup();
    const seeded = await api(server, `/v27.0/${firstPostId}/comments?fields=id,from,message`);
    const seededBody = await json(seeded);
    expect(seededBody.data[0].from.name).toBe("Cinderella Hoover");
    expect(seededBody.data[0].from.id).toMatch(/^7\d{14}$/);
    expect(seededBody.data[0].from.id).not.toBe("102245000000001");

    const created = await api(
      server,
      `/v27.0/${firstPostId}/comments?fields=id,from,message`,
      form({ message: "Moderated Page reply" }),
    );
    expect(created.status).toBe(200);
    expect(await json(created)).toMatchObject({
      message: "Moderated Page reply",
      from: { id: testPageId, name: "Emulate Dev Page" },
    });
  });

  it("treats mention-syntax POSTs to posts and comments as comment creation", async () => {
    const server = setup();
    const mention = `Reply @[${testPageId}]`;
    const postReply = await api(server, `/v27.0/${firstPostId}`, jsonBody({ message: mention }));
    expect(postReply.status).toBe(200);
    const postReplyBody = await json(postReply);
    expect(postReplyBody.id).toMatch(new RegExp(`^${firstPostId.replaceAll("_", "\_")}_`));
    expect(postReplyBody.success).toBeUndefined();

    const commentReply = await api(server, `/v27.0/${postReplyBody.id}`, jsonBody({ message: mention }));
    expect(commentReply.status).toBe(200);
    const commentReplyBody = await json(commentReply);
    expect(commentReplyBody.id).toMatch(new RegExp(`^${postReplyBody.id.replaceAll("_", "\_")}_`));
    expect(commentReplyBody.success).toBeUndefined();
  });

  it("blocks and unblocks people by Page-scoped ID using the documented response shape", async () => {
    const server = setup();
    const comments = await api(server, `/v27.0/${firstPostId}/comments?fields=id,from`);
    const psid = (await json(comments)).data[0].from.id;
    const blocked = await api(server, `/v27.0/${testPageId}/blocked`, jsonBody({ user: psid }));
    expect(blocked.status).toBe(200);
    expect(await json(blocked)).toEqual({ [psid]: true });

    const listed = await api(server, `/v27.0/${testPageId}/blocked`);
    expect((await json(listed)).data).toContainEqual({ id: psid, name: "Cinderella Hoover" });

    const unblocked = await api(server, `/v27.0/${testPageId}/blocked?user=${psid}`, { method: "DELETE" });
    expect(await json(unblocked)).toEqual({ success: true });
    const empty = await api(server, `/v27.0/${testPageId}/blocked`);
    expect((await json(empty)).data).toEqual([]);
  });

  it("updates, hides, and deletes comments", async () => {
    const server = setup();
    const created = await api(server, `/v27.0/${firstPostId}/comments`, form({ message: "Mutable comment" }));
    const { id } = await json(created);
    const updated = await api(server, `/v27.0/${id}`, form({ message: "Edited comment", is_hidden: "true" }));
    expect(await json(updated)).toEqual({ success: true });
    const read = await api(server, `/v27.0/${id}?fields=id,message,is_hidden`);
    expect(await json(read)).toMatchObject({ message: "Edited comment", is_hidden: true });
    const deleted = await api(server, `/v27.0/${id}`, { method: "DELETE" });
    expect(await json(deleted)).toEqual({ success: true });
  });

  it("likes objects idempotently, summarizes counts, and unlikes the actor", async () => {
    const server = setup();
    const first = await api(server, `/v27.0/${firstPostId}/likes`, { method: "POST" });
    expect(await json(first)).toEqual({ success: true });
    const second = await api(server, `/v27.0/${firstPostId}/likes`, { method: "POST" });
    expect(await json(second)).toEqual({ success: true });

    const likes = await api(server, `/v27.0/${firstPostId}/likes?summary=true`);
    const likesBody = await json(likes);
    expect(likesBody.summary.total_count).toBe(1);
    expect(likesBody.data[0]).toMatchObject({ id: testUserId, name: "Facebook API Test User" });

    const deleted = await api(server, `/v27.0/${firstPostId}/likes`, { method: "DELETE" });
    expect(await json(deleted)).toEqual({ success: true });
    const after = await api(server, `/v27.0/${firstPostId}/likes?summary=true`);
    expect((await json(after)).summary.total_count).toBe(0);
  });

  it("returns deterministic Page and post insights in documented metric shape", async () => {
    const server = setup();
    const pageInsights = await api(
      server,
      `/v27.0/${testPageId}/insights?metric=page_impressions_unique,page_fans,page_posts_impressions_unique,page_daily_follows,page_video_views`,
    );
    expect(pageInsights.status).toBe(200);
    const pageBody = await json(pageInsights);
    expect(pageBody.data).toHaveLength(15);
    expect(pageBody.data[0]).toMatchObject({
      name: "page_impressions_unique",
      period: "day",
      values: expect.any(Array),
      id: `${testPageId}/insights/page_impressions_unique/day`,
    });

    const postInsights = await api(server, `/v27.0/${firstPostId}/insights/post_impressions,post_clicks`);
    expect(postInsights.status).toBe(200);
    const postBody = await json(postInsights);
    expect(postBody.data).toHaveLength(2);
    expect(postBody.data[0]).toMatchObject({ name: "post_impressions", period: "lifetime" });
    expect(postBody.data[0].values[0].value).toBe(120);

    const invalid = await api(server, `/v27.0/${testPageId}/insights?metric=not_a_metric`);
    expect(invalid.status).toBe(400);
  });

  it("searches Pages with query matching and supports app-token reads", async () => {
    const server = setup();
    const appToken = `${clientId}|${clientSecret}`;
    const response = await api(server, `/v27.0/search?type=page&q=emulate`, {}, appToken);
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({ id: testPageId, name: "Emulate Dev Page", category: "Software" });
  });

  it("reads Page roles and seeded ratings with Page-scoped user IDs", async () => {
    const server = setup();
    const roles = await api(server, `/v27.0/${testPageId}/roles`);
    expect(roles.status).toBe(200);
    expect((await json(roles)).data[0]).toMatchObject({
      name: "Facebook API Test User",
      tasks: expect.arrayContaining(["MANAGE", "ANALYZE"]),
    });

    const ratings = await api(server, `/v27.0/${testPageId}/ratings`);
    expect(ratings.status).toBe(200);
    expect((await json(ratings)).data[0]).toMatchObject({
      recommendation_type: "positive",
      review_text: "I love this local Page!",
      reviewer: { name: "Cinderella Hoover" },
    });
  });
});

it("creates and publishes Instagram media containers through the Facebook Graph host", async () => {
  const server = setup({
    pages: [
      {
        id: testPageId,
        name: "Linked Instagram Page",
        instagram_business_account: {
          instagram_id: "17841405309211844",
          username: "instagramapitestuser",
          name: "Instagram API Test User",
          profile_picture_url: "https://example.com/instagramapitestuser.jpg",
        },
        roles: [{ username: "facebookapitestuser", tasks: ["MANAGE", "CREATE_CONTENT"] }],
      },
    ],
  });
  const container = await api(
    server,
    `/v25.0/17841405309211844/media`,
    form({ image_url: "https://example.com/image.jpg", caption: "Instagram Graph validation" }),
  );
  expect(container.status).toBe(200);
  const containerBody = await json(container);
  expect(containerBody.id).toBeTruthy();
  const storyContainer = await api(
    server,
    `/v25.0/17841405309211844/media`,
    form({ media_type: "STORIES", image_url: "https://example.com/story.jpg" }),
  );
  expect(storyContainer.status).toBe(200);
  const firstChild = await json(
    await api(server, `/v25.0/17841405309211844/media`, form({ image_url: "https://example.com/one.jpg" })),
  );
  const secondChild = await json(
    await api(server, `/v25.0/17841405309211844/media`, form({ image_url: "https://example.com/two.jpg" })),
  );
  const carouselContainer = await api(
    server,
    `/v25.0/17841405309211844/media`,
    form({ media_type: "CAROUSEL", children: `${firstChild.id},${secondChild.id}` }),
  );
  expect(carouselContainer.status).toBe(200);
  const status = await api(server, `/v25.0/${containerBody.id}?fields=status_code,status`);
  expect(status.status).toBe(200);
  expect((await json(status)).status_code).toBe("FINISHED");

  const published = await api(
    server,
    `/v25.0/17841405309211844/media_publish`,
    form({ creation_id: containerBody.id }),
  );
  expect(published.status).toBe(200);
  const publishedBody = await json(published);
  expect(publishedBody.id).toBeTruthy();
  expect(publishedBody.id).not.toBe(containerBody.id);
  const media = await api(server, `/v25.0/${publishedBody.id}?fields=id,permalink`);
  expect(media.status).toBe(200);
  expect((await json(media)).permalink).toBe(`https://www.instagram.com/p/${publishedBody.id}/`);

  const accountInsights = await api(server, `/v25.0/17841405309211844/insights?metric=follower_count,reach&period=day`);
  expect(accountInsights.status).toBe(200);
  expect((await json(accountInsights)).data.map((metric: any) => metric.name)).toEqual(["follower_count", "reach"]);
  const carouselPublish = await api(
    server,
    `/v25.0/17841405309211844/media_publish`,
    form({ creation_id: (await json(carouselContainer)).id }),
  );
  expect(carouselPublish.status).toBe(200);
  const carouselMedia = await api(server, `/v25.0/${(await json(carouselPublish)).id}?fields=id,children`);
  expect((await json(carouselMedia)).children.data).toEqual([{ id: firstChild.id }, { id: secondChild.id }]);

  const mediaInsights = await api(server, `/v25.0/${publishedBody.id}/insights?metric=views,reach,likes,comments`);
  expect(mediaInsights.status).toBe(200);
  expect((await json(mediaInsights)).data.map((metric: any) => metric.name)).toEqual([
    "views",
    "reach",
    "likes",
    "comments",
  ]);
  const businesses = await api(server, "/v25.0/me/businesses");
  expect(businesses.status).toBe(200);
  expect((await json(businesses)).data).toEqual([]);
});

describe("Facebook webhooks, strict scopes, and reset", () => {
  it("installs subscribed_apps and emits feed-shaped Page webhook payloads", async () => {
    const server = setup();
    server.webhooks.register({
      url: "https://example.com/hook",
      events: ["feed"],
      active: true,
      owner: "facebook",
      id: 1,
    });
    const install = await api(server, `/v27.0/${testPageId}/subscribed_apps`, form({ subscribed_fields: "feed" }));
    expect(install.status).toBe(200);
    expect(await json(install)).toEqual({ success: "true" });

    const apps = await api(server, `/v27.0/${testPageId}/subscribed_apps`);
    expect((await json(apps)).data[0]).toMatchObject({ id: clientId, name: "Local Facebook App" });

    const created = await api(server, `/v27.0/${testPageId}/feed`, form({ message: "Webhook local post" }));
    expect(created.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const deliveries = server.webhooks.getDeliveries();
    const feedDelivery = deliveries.find((delivery: any) => delivery.event === "feed");
    expect(feedDelivery).toBeTruthy();
    expect(feedDelivery!.payload).toMatchObject({
      object: "page",
      entry: [
        {
          id: testPageId,
          changes: [
            {
              field: "feed",
              value: {
                item: "post",
                verb: "add",
                message: "Webhook local post",
              },
            },
          ],
        },
      ],
    });
  });

  it("enforces issued-token scopes when strict_scopes is enabled", async () => {
    const server = setup({ strict_scopes: true });
    const response = await api(server, "/v27.0/me");
    expect(response.status).toBe(401);
    expect((await json(response)).error).toMatchObject({ code: 190, type: "OAuthException" });
  });

  it("resets Graph objects, tokens, counters, and webhook config from seed state", async () => {
    const server = setup();
    const created = await api(server, `/v27.0/${testPageId}/feed`, form({ message: "Resettable post" }));
    expect(created.status).toBe(200);
    const before = await api(server, `/v27.0/${testPageId}/feed`);
    expect((await json(before)).data.length).toBeGreaterThan(1);

    const fs = getFacebookStore(server.store);
    fs.instagramContainers.insert({
      container_id: "1790000000000001",
      ig_user_id: "17841405309211844",
      page_id: testPageId,
      media_type: "IMAGE",
      media_url: "https://example.com/image.jpg",
      caption: null,
      children: [],
      status: "FINISHED",
      created_time: new Date().toISOString(),
    });
    fs.instagramMedia.insert({
      media_id: "1791000000000001",
      ig_user_id: "17841405309211844",
      page_id: testPageId,
      caption: null,
      media_type: "IMAGE",
      media_url: "https://example.com/image.jpg",
      children: [],
      permalink: "https://www.instagram.com/p/1791000000000001/",
      timestamp: new Date().toISOString(),
      like_count: 0,
      comments_count: 0,
    });

    const reset = await api(server, "/_facebook/reset", { method: "POST" }, null);
    expect(reset.status).toBe(200);
    expect(fs.instagramContainers.all()).toEqual([]);
    expect(fs.instagramMedia.all()).toEqual([]);
    const after = await api(server, `/v27.0/${testPageId}/feed`);
    const body = await json(after);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].id).toBe(firstPostId);
  });
});
