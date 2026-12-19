import { describe, expect, it } from "vitest";
import { Hono, Store, WebhookDispatcher, authMiddleware, type AppEnv, type TokenMap } from "@emulators/core";
import { linkedinPlugin, seedFromConfig } from "../index.js";

const base = "http://localhost:4000";
const token = "linkedin_access_token";
const person = "urn:li:person:abc123";
const organization = "urn:li:organization:2414183";

function fixture() {
  const app = new Hono<AppEnv>();
  const store = new Store();
  const tokens: TokenMap = new Map();
  const fallback = { login: "abc123", id: 1, scopes: [] };
  app.use("*", authMiddleware(tokens, undefined, fallback));
  linkedinPlugin.register(app, store, new WebhookDispatcher(), base, tokens);
  app.notFound((c) => linkedinPlugin.formatError?.(new Error("Not Found"), c, 404) ?? c.text("Not Found", 404));
  linkedinPlugin.seed?.(store, base);
  seedFromConfig(store, base, {
    users: [{ person_id: "alice1", first_name: "Alice", last_name: "Example", email: "alice@example.com" }],
    oauth_clients: [
      { client_id: "client", client_secret: "secret", redirect_uris: ["http://client.example/callback"] },
    ],
  });

  function request(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);
    headers.set("Linkedin-Version", "202611");
    headers.set("X-Restli-Protocol-Version", "2.0.0");
    return app.request(`${base}${path}`, { ...init, headers });
  }

  function json(
    path: string,
    body?: unknown,
    method = body === undefined ? "GET" : "POST",
    extraHeaders: Record<string, string> = {},
  ) {
    return request(path, {
      method,
      headers: { "Content-Type": "application/json", ...extraHeaders },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  function form(path: string, body: Record<string, string>, method = "POST") {
    return request(path, {
      method,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body).toString(),
    });
  }

  return { app, store, request, json, form };
}

describe("LinkedIn OAuth and identity", () => {
  it("serves OIDC discovery, userinfo, and v2 me", async () => {
    const { json } = fixture();
    const discovery = await json("/.well-known/openid-configuration");
    expect(discovery.status).toBe(200);
    expect(((await discovery.json()) as any).issuer).toBe(base);

    const userinfo = await json("/v2/userinfo");
    expect(userinfo.status).toBe(200);
    expect(await userinfo.json()).toMatchObject({
      sub: "abc123",
      email: "test.member@example.com",
      email_verified: true,
    });

    const me = await json("/v2/me");
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ id: "abc123", localizedFirstName: "Test", localizedLastName: "Member" });
  });

  it("rejects API calls without a LinkedIn emulator token", async () => {
    const { request } = fixture();
    const response = await request("/rest/posts", { headers: { Authorization: "" } });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ status: 401 });
  });

  it("completes authorization code, PKCE, OIDC, refresh rotation, and revocation", async () => {
    const { form } = fixture();
    const verifier = "correct-horse-battery-staple";
    const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString(
      "base64url",
    );
    const callback = await form("/oauth/v2/authorization/callback", {
      person_id: "abc123",
      redirect_uri: "http://client.example/callback",
      scope: "openid profile email w_member_social",
      state: "state123",
      client_id: "client",
      nonce: "nonce123",
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    expect(callback.status).toBe(302);
    const target = new URL(callback.headers.get("Location")!);
    expect(target.searchParams.get("state")).toBe("state123");
    const code = target.searchParams.get("code")!;

    const exchange = await form("/oauth/v2/accessToken", {
      grant_type: "authorization_code",
      client_id: "client",
      client_secret: "secret",
      redirect_uri: "http://client.example/callback",
      code,
      code_verifier: verifier,
    });
    expect(exchange.status).toBe(200);
    const issued = (await exchange.json()) as any;
    expect(issued.expires_in).toBe(5184000);
    expect(issued.scope).toBe("openid profile email w_member_social");
    const payload = JSON.parse(Buffer.from(issued.id_token.split(".")[1], "base64url").toString()) as any;
    expect(payload).toMatchObject({ iss: base, aud: "client", sub: "abc123", nonce: "nonce123" });

    const refreshed = await form("/oauth/v2/accessToken", {
      grant_type: "refresh_token",
      client_id: "client",
      client_secret: "secret",
      refresh_token: issued.refresh_token,
    });
    expect(refreshed.status).toBe(200);
    const rotated = (await refreshed.json()) as any;
    expect(rotated.access_token).not.toBe(issued.access_token);

    const oldRefresh = await form("/oauth/v2/accessToken", {
      grant_type: "refresh_token",
      client_id: "client",
      client_secret: "secret",
      refresh_token: issued.refresh_token,
    });
    expect(oldRefresh.status).toBe(400);

    const badRevoke = await form("/oauth/v2/revoke", {
      client_id: "client",
      client_secret: "wrong",
      token: rotated.access_token,
    });
    expect(badRevoke.status).toBe(401);
    const revoke = await form("/oauth/v2/revoke", {
      client_id: "client",
      client_secret: "secret",
      token: rotated.access_token,
    });
    expect(revoke.status).toBe(200);
  });
});

describe("LinkedIn modern media and posts", () => {
  it("initializes and uploads an image, creates and edits a post, and returns Rest.li identifiers", async () => {
    const { json, request } = fixture();
    const initialize = await json("/rest/images?action=initializeUpload", {
      initializeUploadRequest: { owner: person },
    });
    expect(initialize.status).toBe(200);
    const imageInit = (await initialize.json()) as any;
    expect(imageInit.value.image).toMatch(/^urn:li:image:/);
    const upload = await request(
      new URL(imageInit.value.uploadUrl).pathname + new URL(imageInit.value.uploadUrl).search,
      {
        method: "PUT",
        body: Buffer.from("fake-image"),
        headers: { "Content-Type": "image/png", Authorization: "" },
      },
    );
    expect(upload.status).toBe(201);

    const imageStatus = await json(`/rest/images/${encodeURIComponent(imageInit.value.image)}`);
    expect(imageStatus.status).toBe(200);
    expect(await imageStatus.json()).toMatchObject({ id: imageInit.value.image, owner: person, status: "AVAILABLE" });

    const created = await json("/rest/posts", {
      author: person,
      commentary: "Hello LinkedIn",
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED",
      content: { media: { id: imageInit.value.image, altText: "Example image" } },
      isReshareDisabledByAuthor: false,
    });
    expect(created.status).toBe(201);
    const urn = created.headers.get("x-restli-id")!;
    expect(urn).toMatch(/^urn:li:(share|ugcPost):\d+$/);

    const fetched = await json(`/rest/posts/${encodeURIComponent(urn)}`);
    expect(fetched.status).toBe(200);
    expect(await fetched.json()).toMatchObject({
      id: urn,
      author: person,
      commentary: "Hello LinkedIn",
      lifecycleState: "PUBLISHED",
    });

    const updated = await json(
      `/rest/posts/${encodeURIComponent(urn)}`,
      {
        patch: { $set: { commentary: "Updated LinkedIn post" } },
      },
      "PATCH",
    );
    expect(updated.status).toBe(200);
    const edited = await json(`/rest/posts/${encodeURIComponent(urn)}`);
    expect(((await edited.json()) as any).commentary).toBe("Updated LinkedIn post");

    const overridden = await json(
      `/rest/posts/${encodeURIComponent(urn)}`,
      {
        patch: { $set: { commentary: "Overridden LinkedIn post" } },
      },
      "POST",
      { "X-Restli-Method": "PARTIAL_UPDATE" },
    );
    expect(overridden.status).toBe(200);
    const reread = await json(`/rest/posts/${encodeURIComponent(urn)}`);
    expect(((await reread.json()) as any).commentary).toBe("Overridden LinkedIn post");
  });

  it("uploads multipart video chunks and finalizes them", async () => {
    const { json, request } = fixture();
    const size = 3 * 1024 * 1024;
    const initialize = await json("/rest/videos?action=initializeUpload", {
      initializeUploadRequest: { owner: person, fileSizeBytes: size, uploadCaptions: false, uploadThumbnail: false },
    });
    expect(initialize.status).toBe(200);
    const videoInit = (await initialize.json()) as any;
    expect(videoInit.value.uploadInstructions).toHaveLength(1);
    expect(videoInit.value.uploadUrlsExpireAt).toBeGreaterThan(Date.now());

    const etags: string[] = [];
    for (const [index, instruction] of videoInit.value.uploadInstructions.entries()) {
      const url = new URL(instruction.uploadUrl);
      const response = await request(url.pathname + url.search, {
        method: "PUT",
        body: Buffer.alloc(1024, index + 1),
        headers: { Authorization: "" },
      });
      expect(response.status).toBe(201);
      etags.push(response.headers.get("etag")!);
    }

    const finalized = await json("/rest/videos?action=finalizeUpload", {
      finalizeUploadRequest: {
        video: videoInit.value.video,
        uploadToken: videoInit.value.uploadToken,
        uploadedPartIds: etags,
      },
    });
    expect(finalized.status).toBe(200);
    const status = await json(`/rest/videos/${encodeURIComponent(videoInit.value.video)}`);
    const videoStatus = (await status.json()) as any;
    expect(videoStatus).toMatchObject({ id: videoInit.value.video, status: "AVAILABLE" });
    const downloadUrl = new URL(videoStatus.downloadUrl);
    const download = await request(downloadUrl.pathname, { headers: { Authorization: "" } });
    expect(Buffer.from(await download.arrayBuffer())).toEqual(Buffer.alloc(1024, 1));
  });

  it("validates overlong commentary and unknown media references", async () => {
    const { json } = fixture();
    const long = await json("/rest/posts", {
      author: person,
      commentary: "x".repeat(3001),
      visibility: "PUBLIC",
      lifecycleState: "PUBLISHED",
    });
    expect(long.status).toBe(422);
    const missing = await json("/rest/posts", {
      author: person,
      commentary: "missing media",
      visibility: "PUBLIC",
      lifecycleState: "PUBLISHED",
      content: { media: { id: "urn:li:image:missing" } },
    });
    expect(missing.status).toBe(422);

    const initialized = await json("/rest/images?action=initializeUpload", {
      initializeUploadRequest: { owner: person },
    });
    const imageUrn = ((await initialized.json()) as any).value.image;
    const processing = await json("/rest/posts", {
      author: person,
      commentary: "processing media",
      visibility: "PUBLIC",
      lifecycleState: "PUBLISHED",
      content: { media: { id: imageUrn } },
    });
    expect(processing.status).toBe(422);
  });
});

describe("LinkedIn legacy assets, UGC posts, comments, reactions, and organizations", () => {
  it("registers a legacy asset and creates a UGC image post", async () => {
    const { json, request } = fixture();
    const registered = await json("/v2/assets?action=registerUpload", {
      registerUploadRequest: {
        owner: person,
        recipes: ["urn:li:digitalmediaRecipe:feedshare-image"],
        serviceRelationships: [{ relationshipType: "OWNER", identifier: "urn:li:userGeneratedContent" }],
      },
    });
    expect(registered.status).toBe(200);
    const assetInit = (await registered.json()) as any;
    expect(assetInit.value.asset).toMatch(/^urn:li:digitalmediaAsset:/);
    const uploadUrl =
      assetInit.value.uploadMechanism["com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest"].uploadUrl;
    const url = new URL(uploadUrl);
    const upload = await request(url.pathname + url.search, {
      method: "PUT",
      body: Buffer.from("legacy-image"),
      headers: { Authorization: "" },
    });
    expect(upload.status).toBe(201);

    const created = await json("/v2/ugcPosts", {
      author: person,
      lifecycleState: "PUBLISHED",
      specificContent: {
        "com.linkedin.ugc.ShareContent": {
          shareCommentary: { text: "Legacy image post" },
          shareMediaCategory: "IMAGE",
          media: [{ status: "READY", media: assetInit.value.asset, description: { text: "Alt text" } }],
        },
      },
      visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
    });
    expect(created.status).toBe(201);
    expect(created.headers.get("x-restli-id")).toMatch(/^urn:li:ugcPost:/);
    expect(await created.json()).toMatchObject({ id: created.headers.get("x-restli-id") });
  });

  it("creates threaded comments, reactions, and social metadata", async () => {
    const { json } = fixture();
    const created = await json("/rest/posts", {
      author: person,
      commentary: "comment target",
      visibility: "PUBLIC",
      lifecycleState: "PUBLISHED",
    });
    const urn = created.headers.get("x-restli-id")!;
    const encoded = encodeURIComponent(urn);

    const comment = await json(`/rest/socialActions/${encoded}/comments`, {
      actor: person,
      object: urn,
      message: { text: "First comment" },
    });
    expect(comment.status).toBe(201);
    const commentBody = (await comment.json()) as any;
    expect(commentBody).toMatchObject({ object: urn, actor: person, message: { text: "First comment" } });
    expect(commentBody.commentUrn).toMatch(/^urn:li:comment:/);

    const nested = await json(`/rest/socialActions/${encodeURIComponent(commentBody.commentUrn)}/comments`, {
      actor: person,
      object: commentBody.commentUrn,
      message: { text: "Nested reply" },
    });
    expect(nested.status).toBe(201);

    const list = await json(`/rest/socialActions/${encoded}/comments`);
    expect(((await list.json()) as any).elements).toHaveLength(1);

    const readComment = await json(`/rest/socialActions/${encoded}/comments/${commentBody.id}`);
    expect(readComment.status).toBe(200);
    const batchComments = await json(`/rest/socialActions/${encoded}/comments?ids=List(${commentBody.id})`);
    expect(((await batchComments.json()) as any).results[commentBody.id].commentUrn).toBe(commentBody.commentUrn);

    const reaction = await json(`/rest/reactions?actor=${encodeURIComponent(person)}`, {
      root: urn,
      reactionType: "PRAISE",
    });
    expect(reaction.status).toBe(201);

    const metadata = await json(`/rest/socialMetadata/${encoded}`);
    expect(await metadata.json()).toMatchObject({
      entity: urn,
      commentsState: "OPEN",
      commentSummary: { count: 2, topLevelCount: 1 },
      reactionSummaries: { PRAISE: { reactionType: "PRAISE", count: 1 } },
    });

    const legacySummary = await json(`/v2/socialActions/${encoded}`);
    expect(await legacySummary.json()).toMatchObject({
      likesSummary: { totalLikes: 1, aggregatedTotalLikes: 1 },
      commentsSummary: { totalFirstLevelComments: 1, aggregatedTotalComments: 2 },
    });
  });

  it("returns organizations, access control lists, and organization statistics", async () => {
    const { json } = fixture();
    const lookup = await json("/rest/organizationsLookup?vanityName=emulate-dev");
    expect(((await lookup.json()) as any).elements[0]).toMatchObject({
      vanityName: "emulate-dev",
      localizedName: "Emulate Dev",
    });

    const acls = await json("/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED");
    expect(((await acls.json()) as any).elements[0]).toMatchObject({
      role: "ADMINISTRATOR",
      organizationTarget: organization,
      state: "APPROVED",
    });

    const legacyAcls = await json("/v2/organizationalEntityAcls?q=roleAssignee&state=APPROVED");
    expect(((await legacyAcls.json()) as any).elements[0]).toMatchObject({ organizationalTarget: organization });

    const followers = await json(
      `/v2/organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(organization)}`,
    );
    expect(((await followers.json()) as any).elements[0].followerCounts.organicFollowerCount).toBe(128);
    const shares = await json(
      `/v2/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(organization)}`,
    );
    expect(shares.status).toBe(200);
  });

  it("allows the seeded organization administrator to post as the organization", async () => {
    const { json } = fixture();
    const response = await json("/rest/posts", {
      author: organization,
      commentary: "Organization post",
      visibility: "PUBLIC",
      lifecycleState: "PUBLISHED",
    });
    expect(response.status).toBe(201);
  });
});
