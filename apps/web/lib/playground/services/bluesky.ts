import type { ConsoleService, ConsoleVariable } from "./types";

function body(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

const variables: ConsoleVariable[] = [
  {
    name: "access_jwt",
    label: "Access JWT",
    hint: "Filled in when you run Create session. Used as the bearer token for repository writes, preferences, timelines, and notifications.",
  },
  {
    name: "did",
    label: "Account DID",
    hint: "Filled in when you run Create session. Used as the repository in record writes.",
  },
  {
    name: "post_uri",
    label: "Post AT URI",
    hint: "Filled in when you run Create post. Used to read the post, inspect its thread, and create likes or reposts.",
  },
  {
    name: "post_cid",
    label: "Post CID",
    hint: "Filled in when you run Create post. Used in strong references for likes and reposts.",
  },
];

function authed(json = true): Record<string, string> {
  return {
    Authorization: "Bearer {{access_jwt}}",
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

/** Bluesky AT Protocol requests for the request console: sessions, records, feeds, graph, and notifications. */
export const bluesky: ConsoleService = {
  name: "bluesky",
  label: "Bluesky",
  description:
    "Stateful Bluesky AT Protocol service with app-password sessions, repository records, blobs, posts, feeds, graph state, notifications, and video jobs.",
  variables,
  groups: [
    {
      title: "Session",
      presets: [
        {
          label: "Create session",
          description: "Logs in the seeded test user and keeps access_jwt and did for later requests.",
          method: "POST",
          path: "/xrpc/com.atproto.server.createSession",
          headers: { "Content-Type": "application/json" },
          body: body({ identifier: "testuser.bsky.social", password: "bluesky_test_password" }),
          captures: { access_jwt: "accessJwt", did: "did" },
        },
        {
          label: "Get session",
          description: "Reads the account represented by the captured access token.",
          method: "GET",
          path: "/xrpc/com.atproto.server.getSession",
          headers: authed(false),
        },
        {
          label: "Describe server",
          description: "Reads the local service DID, handle domains, and blob upload limit.",
          method: "GET",
          path: "/xrpc/com.atproto.server.describeServer",
        },
        {
          label: "Resolve handle",
          description: "Resolves the seeded dev.bsky.social handle to its DID.",
          method: "GET",
          path: "/xrpc/com.atproto.identity.resolveHandle?handle=dev.bsky.social",
        },
      ],
    },
    {
      title: "Posts",
      presets: [
        {
          label: "Create post",
          description: "Creates a feed post in the authenticated account repository and keeps its AT URI and CID.",
          method: "POST",
          path: "/xrpc/com.atproto.repo.createRecord",
          headers: authed(),
          body: body({
            repo: "{{did}}",
            collection: "app.bsky.feed.post",
            record: {
              $type: "app.bsky.feed.post",
              text: "Hello from the emulate Bluesky playground.",
              createdAt: new Date().toISOString(),
            },
          }),
          captures: { post_uri: "uri", post_cid: "cid" },
        },
        {
          label: "Read post",
          description: "Hydrates the captured post with author, counts, viewer state, and embed data.",
          method: "GET",
          path: "/xrpc/app.bsky.feed.getPosts?uris={{post_uri}}",
          headers: authed(false),
        },
        {
          label: "Read post thread",
          description: "Reads the captured post as a thread with parents and replies.",
          method: "GET",
          path: "/xrpc/app.bsky.feed.getPostThread?uri={{post_uri}}&depth=2",
        },
        {
          label: "Author feed",
          description: "Lists posts by the seeded test user.",
          method: "GET",
          path: "/xrpc/app.bsky.feed.getAuthorFeed?actor=testuser.bsky.social",
        },
        {
          label: "Timeline",
          description: "Lists the authenticated account home timeline.",
          method: "GET",
          path: "/xrpc/app.bsky.feed.getTimeline",
          headers: authed(false),
        },
        {
          label: "Search posts",
          description: "Searches posts containing emulate.",
          method: "GET",
          path: "/xrpc/app.bsky.feed.searchPosts?q=emulate",
        },
      ],
    },
    {
      title: "Social actions",
      presets: [
        {
          label: "Like post",
          description: "Creates an app.bsky.feed.like record for the captured post.",
          method: "POST",
          path: "/xrpc/com.atproto.repo.createRecord",
          headers: authed(),
          body: body({
            repo: "{{did}}",
            collection: "app.bsky.feed.like",
            record: {
              $type: "app.bsky.feed.like",
              subject: { uri: "{{post_uri}}", cid: "{{post_cid}}" },
              createdAt: new Date().toISOString(),
            },
          }),
        },
        {
          label: "Repost post",
          description: "Creates an app.bsky.feed.repost record for the captured post.",
          method: "POST",
          path: "/xrpc/com.atproto.repo.createRecord",
          headers: authed(),
          body: body({
            repo: "{{did}}",
            collection: "app.bsky.feed.repost",
            record: {
              $type: "app.bsky.feed.repost",
              subject: { uri: "{{post_uri}}", cid: "{{post_cid}}" },
              createdAt: new Date().toISOString(),
            },
          }),
        },
        {
          label: "Notifications",
          description: "Lists notifications for the authenticated account.",
          method: "GET",
          path: "/xrpc/app.bsky.notification.listNotifications",
          headers: authed(false),
        },
        {
          label: "Follow developer",
          description: "Creates a follow record for the seeded dev.bsky.social account.",
          method: "POST",
          path: "/xrpc/com.atproto.repo.createRecord",
          headers: authed(),
          body: body({
            repo: "{{did}}",
            collection: "app.bsky.graph.follow",
            record: {
              $type: "app.bsky.graph.follow",
              subject: "did:plc:bl2f3gcnurp2iqoivzczgckd",
              createdAt: new Date().toISOString(),
            },
          }),
        },
      ],
    },
    {
      title: "Profiles",
      presets: [
        {
          label: "Read profile",
          description: "Reads the seeded test user with detailed counts.",
          method: "GET",
          path: "/xrpc/app.bsky.actor.getProfile?actor=testuser.bsky.social",
          headers: authed(false),
        },
        {
          label: "Search actors",
          description: "Searches actors whose handle, name, or description contains dev.",
          method: "GET",
          path: "/xrpc/app.bsky.actor.searchActors?q=dev",
        },
        {
          label: "Read preferences",
          description: "Reads preferences for the authenticated account.",
          method: "GET",
          path: "/xrpc/app.bsky.actor.getPreferences",
          headers: authed(false),
        },
        {
          label: "Followers",
          description: "Lists followers of the seeded dev account.",
          method: "GET",
          path: "/xrpc/app.bsky.graph.getFollowers?actor=dev.bsky.social",
        },
      ],
    },
    {
      title: "Inspector",
      presets: [
        {
          label: "Bluesky inspector",
          description: "Renders seeded actors, credentials, repository records, blobs, notifications, and video jobs.",
          method: "GET",
          path: "/",
        },
      ],
    },
  ],
};
