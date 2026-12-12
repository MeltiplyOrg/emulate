import type { ConsoleService, ConsoleVariable } from "./types";

const FORM = { "Content-Type": "application/x-www-form-urlencoded" };
const BEARER = { Authorization: "Bearer {{token}}" };
const signInFlow = "https://playground.emulate.local/playground/flows/oauth-sign-in";
const redirectUri = `redirect_uri=${encodeURIComponent(signInFlow)}`;

const variables: ConsoleVariable[] = [
  {
    name: "token",
    label: "Access token",
    hint: "Any nonempty value works with the permissive fallback. Exchange authorization code replaces it with an issued token.",
  },
  {
    name: "code",
    label: "Authorization code",
    hint: "Filled in when you run Approve sign-in. Codes are single use and expire after one hour.",
  },
  {
    name: "user_id",
    label: "Threads user ID",
    hint: "Filled in when you run Exchange authorization code or Get profile.",
  },
  {
    name: "container_id",
    label: "Media container ID",
    hint: "Filled in when you run Create text container. Publish it before it expires.",
  },
  {
    name: "media_id",
    label: "Media ID",
    hint: "Filled in when you run Publish container or List posts.",
  },
  {
    name: "location_id",
    label: "Location ID",
    hint: "Filled in when you run Search locations.",
  },
];

/** Threads API requests for the request console: OAuth, profiles, publishing, replies, search, insights, and control. */
export const threads: ConsoleService = {
  name: "threads",
  label: "Threads",
  description: "Threads OAuth, profiles, publishing containers, replies, search, insights, and media management.",
  variables,
  groups: [
    {
      title: "OAuth",
      presets: [
        {
          label: "Approve sign-in",
          description: "Stands in for choosing the seeded Threads user and keeps the returned authorization code.",
          method: "POST",
          path: "/oauth/authorize/callback",
          headers: FORM,
          body: `client_id=emu_threads_client_id&${redirectUri}&scope=threads_basic,threads_content_publish,threads_manage_replies,threads_read_replies,threads_manage_insights,threads_keyword_search,threads_delete,threads_profile_discovery,threads_location_search,threads_manage_mentions&state=playground&user_id=17841405793187218`,
          captures: { code: "@location.code" },
        },
        {
          label: "Exchange authorization code",
          description: "Trades the single-use code for a short-lived Threads user access token.",
          method: "POST",
          path: "/oauth/access_token",
          headers: FORM,
          body: `client_id=emu_threads_client_id&client_secret=emu_threads_client_secret&grant_type=authorization_code&${redirectUri}&code={{code}}`,
          captures: { token: "access_token", user_id: "user_id" },
        },
        {
          label: "Exchange for long-lived token",
          description: "Trades the short-lived token for a token that expires in 60 days.",
          method: "GET",
          path: "/access_token?grant_type=th_exchange_token&client_secret=emu_threads_client_secret&access_token={{token}}",
          captures: { token: "access_token" },
        },
        {
          label: "Debug token",
          description: "Returns app, user, scope, and expiry metadata for the current token.",
          method: "GET",
          path: "/debug_token?access_token={{token}}",
        },
      ],
    },
    {
      title: "Profiles and posts",
      presets: [
        {
          label: "Get profile",
          description: "Reads the authenticated Threads profile and captures its numeric user id.",
          method: "GET",
          path: "/v1.0/me?fields=id,username,name,threads_biography,is_verified",
          headers: BEARER,
          captures: { user_id: "id" },
        },
        {
          label: "List posts",
          description: "Lists posts owned by the authenticated user in reverse chronological order.",
          method: "GET",
          path: "/v1.0/me/threads?fields=id,media_type,text,timestamp,permalink,shortcode&limit=10",
          headers: BEARER,
          captures: { media_id: "data.0.id" },
        },
        {
          label: "Read media object",
          description: "Reads one Threads post with owner, reply, and attachment metadata.",
          method: "GET",
          path: "/v1.0/{{media_id}}?fields=id,media_product_type,media_type,text,permalink,username,timestamp,shortcode,has_replies,is_reply",
          headers: BEARER,
        },
        {
          label: "Look up public profile",
          description: "Uses Threads profile discovery to read the seeded verified Meta profile.",
          method: "GET",
          path: "/v1.0/profile_lookup?username=meta",
          headers: BEARER,
        },
      ],
    },
    {
      title: "Publishing",
      presets: [
        {
          label: "Create text container",
          description: "Creates an unpublished text media container and captures its container id.",
          method: "POST",
          path: "/v1.0/me/threads",
          headers: FORM,
          body: "media_type=TEXT&text=Posted+from+the+local+Threads+playground&topic_tag=emulate",
          captures: { container_id: "id" },
        },
        {
          label: "Check container status",
          description: "Reads container processing status before publication.",
          method: "GET",
          path: "/v1.0/{{container_id}}?fields=id,status,error_message",
          headers: BEARER,
        },
        {
          label: "Publish container",
          description: "Publishes the container and captures the resulting Threads media id.",
          method: "POST",
          path: "/v1.0/me/threads_publish",
          headers: FORM,
          body: "creation_id={{container_id}}",
          captures: { media_id: "id" },
        },
        {
          label: "Create reply container",
          description: "Creates a reply to the captured media id. Run Publish container or List posts first.",
          method: "POST",
          path: "/v1.0/me/threads",
          headers: FORM,
          body: "media_type=TEXT&text=A+local+reply+from+the+playground&reply_to_id={{media_id}}",
          captures: { container_id: "id" },
        },
        {
          label: "Repost media",
          description: "Creates a REPOST_FACADE object for the captured media id.",
          method: "POST",
          path: "/v1.0/{{media_id}}/repost",
          headers: BEARER,
        },
        {
          label: "Delete media",
          description: "Deletes the captured media object and returns the documented deleted_id response.",
          method: "DELETE",
          path: "/v1.0/{{media_id}}",
          headers: BEARER,
        },
      ],
    },
    {
      title: "Discovery and insights",
      presets: [
        {
          label: "Keyword search",
          description: "Searches public posts for playground text.",
          method: "GET",
          path: "/v1.0/keyword_search?q=playground&search_type=TOP&fields=id,username,text,timestamp",
          headers: BEARER,
        },
        {
          label: "Search locations",
          description: "Finds the seeded Ho Chi Minh City location and captures its id.",
          method: "GET",
          path: "/v1.0/location_search?q=Ho%20Chi%20Minh",
          headers: BEARER,
          captures: { location_id: "data.0.id" },
        },
        {
          label: "Read location",
          description: "Reads the captured Threads location object.",
          method: "GET",
          path: "/v1.0/{{location_id}}?fields=id,name,address,latitude,longitude",
          headers: BEARER,
        },
        {
          label: "Media insights",
          description: "Returns views, likes, replies, reposts, quotes, and shares for the captured media id.",
          method: "GET",
          path: "/v1.0/{{media_id}}/insights?metric=views,likes,replies,reposts,quotes,shares",
          headers: BEARER,
        },
        {
          label: "User insights",
          description: "Returns user-level Threads insights in the documented metric shape.",
          method: "GET",
          path: "/v1.0/me/threads_insights?metric=views,likes,replies,reposts,quotes,followers_count",
          headers: BEARER,
        },
        {
          label: "Publishing quota",
          description: "Returns rolling post, reply, delete, and location-search quota usage.",
          method: "GET",
          path: "/v1.0/me/threads_publishing_limit?fields=quota_usage,config,reply_quota_usage,reply_config,delete_quota_usage,delete_config,location_search_quota_usage,location_search_config",
          headers: BEARER,
        },
      ],
    },
    {
      title: "Control",
      presets: [
        {
          label: "Open media inspector",
          description: "Renders the Threads media inspection page.",
          method: "GET",
          path: "/_threads/media",
        },
        {
          label: "Inspect redacted state",
          description: "Returns seeded users, media, containers, locations, and redacted OAuth metadata.",
          method: "GET",
          path: "/_threads/state",
        },
        {
          label: "Reset Threads state",
          description: "Restores seed data and clears tokens, runtime media, quota events, and webhook records.",
          method: "POST",
          path: "/_threads/reset",
        },
      ],
    },
  ],
};
