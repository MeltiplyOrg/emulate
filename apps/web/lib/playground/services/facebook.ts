import type { ConsoleService, ConsoleVariable } from "./types";

const FORM = { "Content-Type": "application/x-www-form-urlencoded" };
const BEARER = { Authorization: "Bearer {{token}}" };
const FORM_AUTH = { ...FORM, ...BEARER };
const signInFlow = "https://playground.emulate.local/playground/flows/oauth-sign-in";
const redirectUri = `redirect_uri=${encodeURIComponent(signInFlow)}`;

const variables: ConsoleVariable[] = [
  {
    name: "token",
    label: "Access token",
    hint: "Any nonempty value works with the permissive fallback. Exchange authorization code replaces it with an issued user token, and List Pages replaces it with a Page token.",
  },
  {
    name: "code",
    label: "Authorization code",
    hint: "Filled in when you run Approve sign-in. Codes are single use and expire after one hour.",
  },
  {
    name: "user_id",
    label: "Facebook user ID",
    hint: "Filled in when you run Get user profile.",
  },
  {
    name: "page_id",
    label: "Page ID",
    hint: "Filled in when you run List Pages or Search Pages.",
  },
  {
    name: "post_id",
    label: "Post ID",
    hint: "Filled in when you run Create Page post or List Page feed.",
  },
  {
    name: "feed_post_id",
    label: "Seeded feed post ID",
    hint: "Filled in when you run List Page feed and used for comment examples that need existing engagement.",
  },
  {
    name: "comment_id",
    label: "Comment ID",
    hint: "Filled in when you run Create comment or List comments.",
  },
  {
    name: "photo_id",
    label: "Photo ID",
    hint: "Filled in when you run Create photo.",
  },
];

/** Facebook Graph requests for the request console: Login OAuth, users, Pages, publishing, engagement, insights, and control. */
export const facebook: ConsoleService = {
  name: "facebook",
  label: "Facebook",
  description:
    "Facebook Login OAuth, user and Page tokens, Pages, feed publishing, comments, likes, insights, and webhooks.",
  variables,
  groups: [
    {
      title: "OAuth",
      presets: [
        {
          label: "Approve sign-in",
          description: "Stands in for choosing the seeded Facebook user and keeps the returned authorization code.",
          method: "POST",
          path: "/dialog/oauth/callback",
          headers: FORM,
          body: `client_id=emu_facebook_client_id&${redirectUri}&response_type=code&scope=public_profile,email,user_posts,pages_show_list,pages_read_engagement,pages_manage_posts,pages_manage_engagement,pages_manage_metadata,read_insights,publish_video&state=playground&user_id=102245991210130`,
          captures: { code: "@location.code" },
        },
        {
          label: "Exchange authorization code",
          description: "Trades the single-use code for a short-lived Facebook user access token.",
          method: "POST",
          path: "/v27.0/oauth/access_token",
          headers: FORM,
          body: `client_id=emu_facebook_client_id&client_secret=emu_facebook_client_secret&${redirectUri}&code={{code}}`,
          captures: { token: "access_token" },
        },
        {
          label: "Exchange for long-lived token",
          description: "Trades the short-lived user token for a token that expires in 60 days.",
          method: "GET",
          path: "/v27.0/oauth/access_token?grant_type=fb_exchange_token&client_id=emu_facebook_client_id&client_secret=emu_facebook_client_secret&fb_exchange_token={{token}}",
          captures: { token: "access_token" },
        },
        {
          label: "Create app token",
          description: "Uses client credentials to return the documented app token form.",
          method: "GET",
          path: "/v27.0/oauth/access_token?grant_type=client_credentials&client_id=emu_facebook_client_id&client_secret=emu_facebook_client_secret",
        },
        {
          label: "Debug token",
          description: "Returns app, user, scope, and expiry metadata for the current token.",
          method: "GET",
          path: "/v27.0/debug_token?input_token={{token}}",
        },
      ],
    },
    {
      title: "Users and Pages",
      presets: [
        {
          label: "Get user profile",
          description: "Reads the authenticated Facebook user and captures its user id.",
          method: "GET",
          path: "/v27.0/me?fields=id,name,first_name,last_name,email,locale,verified",
          headers: BEARER,
          captures: { user_id: "id" },
        },
        {
          label: "List Pages",
          description: "Lists Pages the user can manage and captures the first Page id and Page access token.",
          method: "GET",
          path: "/v27.0/me/accounts?fields=id,name,category,tasks,access_token",
          headers: BEARER,
          captures: { page_id: "data.0.id", token: "data.0.access_token" },
        },
        {
          label: "Read Page",
          description: "Reads the captured Page with category, fan, follower, and verification metadata.",
          method: "GET",
          path: "/v27.0/{{page_id}}?fields=id,name,category,about,website,fan_count,followers_count,is_published,verification_status",
          headers: BEARER,
        },
        {
          label: "Page roles",
          description: "Lists seeded Page roles and task lists.",
          method: "GET",
          path: "/v27.0/{{page_id}}/roles",
          headers: BEARER,
        },
        {
          label: "Search Pages",
          description: "Searches published local Pages and captures the first result.",
          method: "GET",
          path: "/v27.0/search?type=page&q=Emulate&fields=id,name,category",
          headers: BEARER,
          captures: { page_id: "data.0.id" },
        },
      ],
    },
    {
      title: "Publishing",
      presets: [
        {
          label: "List Page feed",
          description: "Lists Page feed posts in reverse chronological order and captures the first post id.",
          method: "GET",
          path: "/v27.0/{{page_id}}/feed?fields=id,message,created_time,permalink_url,is_published&limit=10",
          headers: BEARER,
          captures: { post_id: "data.0.id", feed_post_id: "data.0.id" },
        },
        {
          label: "Create Page post",
          description: "Creates a Page feed post with the captured Page token and captures its composite post id.",
          method: "POST",
          path: "/v27.0/{{page_id}}/feed?fields=id,message,created_time,permalink_url",
          headers: FORM_AUTH,
          body: "message=Posted+from+the+local+Facebook+playground",
          captures: { post_id: "id" },
        },
        {
          label: "Create scheduled post",
          description: "Creates an unpublished post scheduled two hours in the future.",
          method: "POST",
          path: "/v27.0/{{page_id}}/feed?fields=id,message,is_published,scheduled_publish_time",
          headers: FORM_AUTH,
          body: "message=Scheduled+from+the+local+Facebook+playground&published=false&scheduled_publish_time=%2B2%20hours",
        },
        {
          label: "Create photo",
          description: "Creates a photo object and its linked feed post, then captures the photo id.",
          method: "POST",
          path: "/v27.0/{{page_id}}/photos?fields=id,link,post_id,images",
          headers: FORM_AUTH,
          body: "url=https%3A%2F%2Fexample.com%2Fplayground-photo.jpg&caption=A+local+Facebook+playground+photo",
          captures: { photo_id: "id" },
        },
        {
          label: "Read photo",
          description: "Reads the captured photo object with image metadata.",
          method: "GET",
          path: "/v27.0/{{photo_id}}?fields=id,name,link,images,created_time,page_story_id",
          headers: BEARER,
        },
        {
          label: "Create video",
          description: "Creates a video object and its linked feed post.",
          method: "POST",
          path: "/v27.0/{{page_id}}/videos?fields=id,source,post_id,length",
          headers: FORM_AUTH,
          body: "file_url=https%3A%2F%2Fexample.com%2Fplayground-video.mp4&description=A+local+Facebook+playground+video",
        },
      ],
    },
    {
      title: "Engagement and insights",
      presets: [
        {
          label: "List comments",
          description: "Lists comments on the captured post and captures the first comment id.",
          method: "GET",
          path: "/v27.0/{{feed_post_id}}/comments?fields=id,message,from,created_time,comment_count,like_count&summary=true",
          headers: BEARER,
          captures: { comment_id: "data.0.id" },
        },
        {
          label: "Create comment",
          description: "Creates a Page-authored comment on the captured post.",
          method: "POST",
          path: "/v27.0/{{feed_post_id}}/comments?fields=id,message,from,created_time",
          headers: FORM_AUTH,
          body: "message=A+local+Facebook+playground+comment",
          captures: { comment_id: "id" },
        },
        {
          label: "Reply to comment",
          description: "Creates a nested reply under the captured comment id.",
          method: "POST",
          path: "/v27.0/{{comment_id}}/comments",
          headers: FORM_AUTH,
          body: "message=A+nested+playground+reply",
        },
        {
          label: "Like post",
          description: "Likes the captured post with the current token.",
          method: "POST",
          path: "/v27.0/{{post_id}}/likes",
          headers: BEARER,
        },
        {
          label: "Unlike post",
          description: "Removes the current actor's like from the captured post.",
          method: "DELETE",
          path: "/v27.0/{{post_id}}/likes",
          headers: BEARER,
        },
        {
          label: "Page insights",
          description: "Returns deterministic Page insights in the documented metric shape.",
          method: "GET",
          path: "/v27.0/{{page_id}}/insights?metric=page_impressions_unique,page_fans,page_post_engagements",
          headers: BEARER,
        },
        {
          label: "Post insights",
          description: "Returns deterministic post impressions, clicks, and reactions.",
          method: "GET",
          path: "/v27.0/{{feed_post_id}}/insights/post_impressions,post_clicks,post_reactions_total",
          headers: BEARER,
        },
      ],
    },
    {
      title: "Webhooks and control",
      presets: [
        {
          label: "Install Page app",
          description: "Installs the OAuth client on the captured Page for feed webhook events.",
          method: "POST",
          path: "/v27.0/{{page_id}}/subscribed_apps",
          headers: FORM_AUTH,
          body: "subscribed_fields=feed",
        },
        {
          label: "List Page apps",
          description: "Lists local app subscriptions for the captured Page.",
          method: "GET",
          path: "/v27.0/{{page_id}}/subscribed_apps",
          headers: BEARER,
        },
        {
          label: "Open Graph inspector",
          description: "Renders the Facebook Graph inspection page.",
          method: "GET",
          path: "/_facebook/graph",
        },
        {
          label: "Inspect redacted state",
          description: "Returns seeded users, Pages, Graph objects, webhook data, and redacted OAuth metadata.",
          method: "GET",
          path: "/_facebook/state",
        },
        {
          label: "Reset Facebook state",
          description:
            "Restores seed data and clears tokens, runtime objects, blocked-user state, and Page app installations.",
          method: "POST",
          path: "/_facebook/reset",
        },
      ],
    },
  ],
};
