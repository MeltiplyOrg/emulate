import type { ConsoleService, ConsoleVariable } from "./types";

const bearerHeaders = {
  Authorization: "Bearer x_test_token",
  "Content-Type": "application/json",
};

const variables: ConsoleVariable[] = [
  {
    name: "post_id",
    label: "Post id",
    hint: "Filled in when you run Create post. Used to read, edit, like, repost, bookmark, and delete that post.",
  },
  {
    name: "media_id",
    label: "Media id",
    hint: "Filled in when you run Upload media metadata. Use it when attaching media to a post.",
  },
];

function body(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/** X API requests for the request console: posts, media, users, social actions, and legacy compatibility. */
export const x: ConsoleService = {
  name: "x",
  label: "X",
  description:
    "Stateful X API v2 and legacy v1.1 compatibility service with posts, users, media, lists, direct messages, articles, and social actions.",
  variables,
  groups: [
    {
      title: "Posts",
      presets: [
        {
          label: "Create post",
          description: "Creates a post as the seeded test user and keeps its id in post_id.",
          method: "POST",
          path: "/2/tweets",
          headers: bearerHeaders,
          body: body({ text: "Hello from the emulate X playground." }),
          captures: { post_id: "data.id" },
        },
        {
          label: "Read post",
          description: "Reads the post captured by Create post with public metrics and edit history.",
          method: "GET",
          path: "/2/tweets/{{post_id}}?tweet.fields=created_at,public_metrics,edit_history_tweet_ids,author_id",
          headers: bearerHeaders,
        },
        {
          label: "Edit post",
          description: "Edits the captured post. X returns a new post id for the edited version.",
          method: "PUT",
          path: "/2/tweets/{{post_id}}",
          headers: bearerHeaders,
          body: body({ text: "Edited in the emulate X playground." }),
          captures: { post_id: "data.id" },
        },
        {
          label: "Search recent posts",
          description: "Searches recent posts containing emulate.",
          method: "GET",
          path: "/2/tweets/search/recent?query=emulate&tweet.fields=author_id,created_at,public_metrics",
          headers: bearerHeaders,
        },
        {
          label: "Delete post",
          description: "Deletes the captured post and every edit in its chain.",
          method: "DELETE",
          path: "/2/tweets/{{post_id}}",
          headers: bearerHeaders,
        },
      ],
    },
    {
      title: "Social actions",
      presets: [
        {
          label: "Like post",
          description: "Likes the captured post as the authenticated user.",
          method: "POST",
          path: "/2/users/2244994945/likes",
          headers: bearerHeaders,
          body: body({ tweet_id: "{{post_id}}" }),
        },
        {
          label: "Repost post",
          description: "Reposts the captured post as the authenticated user.",
          method: "POST",
          path: "/2/users/2244994945/retweets",
          headers: bearerHeaders,
          body: body({ tweet_id: "{{post_id}}" }),
        },
        {
          label: "Bookmark post",
          description: "Bookmarks the captured post as the authenticated user.",
          method: "POST",
          path: "/2/users/2244994945/bookmarks",
          headers: bearerHeaders,
          body: body({ tweet_id: "{{post_id}}" }),
        },
      ],
    },
    {
      title: "Users and media",
      presets: [
        {
          label: "Read authenticated user",
          description: "Reads the user represented by x_test_token.",
          method: "GET",
          path: "/2/users/me?user.fields=created_at,description,public_metrics,verified",
          headers: bearerHeaders,
        },
        {
          label: "Lookup user by username",
          description: "Reads the seeded dev user by username.",
          method: "GET",
          path: "/2/users/by/username/dev?user.fields=description,public_metrics",
          headers: bearerHeaders,
        },
        {
          label: "Upload media metadata",
          description: "Initializes a small media object through the endpoint-style v2 chunked upload flow.",
          method: "POST",
          path: "/2/media/upload/initialize",
          headers: bearerHeaders,
          body: body({ media_type: "image/png", total_bytes: 9, media_category: "tweet_image" }),
          captures: { media_id: "data.id" },
        },
        {
          label: "Legacy create post",
          description: "Creates a post through the legacy v1.1 statuses endpoint used by older social managers.",
          method: "POST",
          path: "/1.1/statuses/update.json",
          headers: {
            Authorization: "Bearer x_test_token",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: "status=Legacy%20v1.1%20post%20from%20the%20emulate%20playground.",
        },
      ],
    },
    {
      title: "Inspector",
      presets: [
        {
          label: "X inspector",
          description: "Renders the inspector with users, OAuth credentials, posts, media, lists, and direct messages.",
          method: "GET",
          path: "/",
        },
      ],
    },
  ],
};
