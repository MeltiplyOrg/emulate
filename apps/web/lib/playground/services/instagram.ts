import type { ConsoleService, ConsoleVariable } from "./types";

const FORM = { "Content-Type": "application/x-www-form-urlencoded" };
const JSON_BODY = { "Content-Type": "application/json" };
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
    label: "Instagram user ID",
    hint: "Filled in when you run Exchange authorization code or Get professional account.",
  },
  {
    name: "container_id",
    label: "Media container ID",
    hint: "Filled in when you run Create image container or Create resumable reel session.",
  },
  {
    name: "media_id",
    label: "Media ID",
    hint: "Filled in when you run Publish container or List media.",
  },
  {
    name: "comment_id",
    label: "Comment ID",
    hint: "Filled in when you run Create comment or List comments.",
  },
  {
    name: "hashtag_id",
    label: "Hashtag ID",
    hint: "Filled in when you run Search hashtag.",
  },
];

/** Instagram Platform requests for the request console: OAuth, media, publishing, comments, discovery, insights, and control. */
export const instagram: ConsoleService = {
  name: "instagram",
  label: "Instagram",
  description:
    "Instagram OAuth, professional accounts, media publishing, resumable uploads, comments, hashtags, and insights.",
  variables,
  groups: [
    {
      title: "OAuth",
      presets: [
        {
          label: "Approve sign-in",
          description:
            "Stands in for choosing the seeded Instagram professional account and keeps the returned authorization code.",
          method: "POST",
          path: "/oauth/authorize/callback",
          headers: FORM,
          body: `client_id=emu_instagram_client_id&${redirectUri}&scope=instagram_business_basic,instagram_business_content_publish,instagram_business_manage_comments,instagram_business_manage_insights&state=playground&user_id=17841405309211844`,
          captures: { code: "@location.code" },
        },
        {
          label: "Exchange authorization code",
          description: "Trades the single-use code for a short-lived Instagram user access token.",
          method: "POST",
          path: "/oauth/access_token",
          headers: FORM,
          body: `client_id=emu_instagram_client_id&client_secret=emu_instagram_client_secret&grant_type=authorization_code&${redirectUri}&code={{code}}`,
          captures: { token: "data.0.access_token", user_id: "data.0.user_id" },
        },
        {
          label: "Exchange for long-lived token",
          description: "Trades the short-lived token for a token that expires in 60 days.",
          method: "GET",
          path: "/access_token?grant_type=ig_exchange_token&client_secret=emu_instagram_client_secret&access_token={{token}}",
          captures: { token: "access_token" },
        },
        {
          label: "Debug token",
          description: "Returns app, user, scope, and expiry metadata for the current token.",
          method: "GET",
          path: "/debug_token?access_token={{token}}&input_token={{token}}",
        },
      ],
    },
    {
      title: "Profiles and media",
      presets: [
        {
          label: "Get professional account",
          description: "Reads the authenticated Instagram professional account and captures its numeric user id.",
          method: "GET",
          path: "/v27.0/me?fields=id,user_id,username,name,biography,followers_count,follows_count,media_count,account_type",
          headers: BEARER,
          captures: { user_id: "user_id" },
        },
        {
          label: "List media",
          description: "Lists feed and reel media owned by the authenticated account in reverse chronological order.",
          method: "GET",
          path: "/v27.0/me/media?fields=id,caption,media_type,media_product_type,media_url,permalink,timestamp,username&limit=10",
          headers: BEARER,
          captures: { media_id: "data.0.id" },
        },
        {
          label: "Read media object",
          description: "Reads one Instagram media object with owner and engagement metadata.",
          method: "GET",
          path: "/v27.0/{{media_id}}?fields=id,caption,media_type,media_product_type,media_url,permalink,owner,username,timestamp,shortcode,comments_count,like_count",
          headers: BEARER,
        },
        {
          label: "Business discovery",
          description: "Reads the seeded Meta professional account through business discovery.",
          method: "GET",
          path: "/v27.0/me/business_discovery?username=meta&fields=id,username,name,biography,followers_count,media_count,media",
          headers: BEARER,
        },
      ],
    },
    {
      title: "Publishing",
      presets: [
        {
          label: "Create image container",
          description: "Creates an unpublished image media container and captures its container id.",
          method: "POST",
          path: "/v27.0/me/media",
          headers: FORM,
          body: "image_url=https%3A%2F%2Fexample.com%2Fplayground-image.jpg&caption=Posted+from+the+local+Instagram+playground+%23emulation",
          captures: { container_id: "id" },
        },
        {
          label: "Check container status",
          description: "Reads container processing status before publication.",
          method: "GET",
          path: "/v27.0/{{container_id}}?fields=id,status_code,copyright_check_status",
          headers: BEARER,
        },
        {
          label: "Publish container",
          description: "Publishes the container and captures the resulting Instagram media id.",
          method: "POST",
          path: "/v27.0/me/media_publish",
          headers: FORM,
          body: "creation_id={{container_id}}",
          captures: { media_id: "id" },
        },
        {
          label: "Create resumable reel session",
          description: "Creates a reel container for resumable upload and captures its container id.",
          method: "POST",
          path: "/v27.0/me/media",
          headers: JSON_BODY,
          body: '{"media_type":"REELS","upload_type":"resumable","caption":"A local playground reel"}',
          captures: { container_id: "id" },
        },
        {
          label: "Complete hosted-file upload",
          description:
            "Completes the resumable upload with a hosted file URL. Run Create resumable reel session first.",
          method: "POST",
          path: "/ig-api-upload/v27.0/{{container_id}}",
          headers: {
            Authorization: "OAuth {{token}}",
            offset: "0",
            file_size: "1024",
            file_url: "https://example.com/playground-reel.mp4",
          },
        },
        {
          label: "Publishing quota",
          description: "Returns rolling API publishing usage and the documented quota config.",
          method: "GET",
          path: "/v27.0/me/content_publishing_limit?fields=quota_usage,config",
          headers: BEARER,
        },
      ],
    },
    {
      title: "Comments and discovery",
      presets: [
        {
          label: "List comments",
          description: "Lists comments on the captured media id and captures the first comment id.",
          method: "GET",
          path: "/v27.0/{{media_id}}/comments?fields=id,text,username,hidden,timestamp&limit=10",
          headers: BEARER,
          captures: { comment_id: "data.0.id" },
        },
        {
          label: "Create comment",
          description: "Creates a comment on the captured media id. Run Publish container or List media first.",
          method: "POST",
          path: "/v27.0/{{media_id}}/comments",
          headers: JSON_BODY,
          body: '{"message":"A local Instagram playground comment"}',
          captures: { comment_id: "id" },
        },
        {
          label: "Reply to comment",
          description: "Creates a nested reply under the captured comment id.",
          method: "POST",
          path: "/v27.0/{{comment_id}}/replies",
          headers: JSON_BODY,
          body: '{"message":"A nested playground reply"}',
        },
        {
          label: "Hide comment",
          description: "Hides the captured comment on owned media.",
          method: "POST",
          path: "/v27.0/{{comment_id}}",
          headers: FORM,
          body: "hide=true",
        },
        {
          label: "Search hashtag",
          description: "Finds the emulation hashtag and captures its node id.",
          method: "GET",
          path: "/v27.0/ig_hashtag_search?q=emulation&user_id={{user_id}}",
          headers: BEARER,
          captures: { hashtag_id: "data.0.id" },
        },
        {
          label: "Hashtag recent media",
          description: "Lists recent local media tagged with the captured hashtag.",
          method: "GET",
          path: "/v27.0/{{hashtag_id}}/recent_media?fields=id,caption,media_type,timestamp,username",
          headers: BEARER,
        },
        {
          label: "Media insights",
          description:
            "Returns deterministic likes, comments, reach, shares, saves, and views for the captured media id.",
          method: "GET",
          path: "/v27.0/{{media_id}}/insights?metric=likes,comments,reach,shares,saved,views&period=lifetime",
          headers: BEARER,
        },
        {
          label: "User insights",
          description: "Returns deterministic user-level Instagram insights in the documented metric shape.",
          method: "GET",
          path: "/v27.0/me/insights?metric=follower_count,views,reach,total_interactions&period=lifetime",
          headers: BEARER,
        },
      ],
    },
    {
      title: "Control",
      presets: [
        {
          label: "Open media inspector",
          description: "Renders the Instagram media inspection page.",
          method: "GET",
          path: "/_instagram/media",
        },
        {
          label: "Inspect redacted state",
          description: "Returns seeded users, media, containers, comments, hashtags, and redacted OAuth metadata.",
          method: "GET",
          path: "/_instagram/state",
        },
        {
          label: "Reset Instagram state",
          description: "Restores seed data and clears tokens, containers, comments, runtime media, and search events.",
          method: "POST",
          path: "/_instagram/reset",
        },
      ],
    },
  ],
};
