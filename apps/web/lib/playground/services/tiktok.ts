import type { ConsoleService, ConsoleVariable } from "./types";

const FORM = { "Content-Type": "application/x-www-form-urlencoded" };
const JSON_HEADERS = { "Content-Type": "application/json" };
const BEARER = { Authorization: "Bearer {{token}}" };
const JSON_AUTH = { ...JSON_HEADERS, ...BEARER };
const RESEARCH_AUTH = { ...JSON_HEADERS, Authorization: "Bearer {{client_token}}" };
const signInFlow = "https://playground.emulate.local/playground/flows/oauth-sign-in";
const redirectUri = `redirect_uri=${encodeURIComponent(signInFlow)}`;

const variables: ConsoleVariable[] = [
  {
    name: "token",
    label: "User access token",
    hint: "Any nonempty value works with the permissive fallback. Exchange authorization code and Refresh access token replace it with an issued user token.",
  },
  {
    name: "refresh_token",
    label: "Refresh token",
    hint: "Filled in when you run Exchange authorization code. It rotates every time Refresh access token succeeds.",
  },
  {
    name: "client_token",
    label: "Research client token",
    hint: "Filled in when you run Create client token.",
  },
  {
    name: "code",
    label: "Authorization code",
    hint: "Filled in when you run Approve sign-in. Codes are single use.",
  },
  {
    name: "open_id",
    label: "TikTok open ID",
    hint: "Filled in when you run Get user profile.",
  },
  {
    name: "video_id",
    label: "Video ID",
    hint: "Filled in when you run List videos.",
  },
  {
    name: "publish_id",
    label: "Publish ID",
    hint: "Filled in when you initialize a pull-from-URL post.",
  },
  {
    name: "upload_publish_id",
    label: "Upload publish ID",
    hint: "Filled in when you initialize a file upload.",
  },
  {
    name: "upload_url",
    label: "Upload URL",
    hint: "Filled in when you initialize a file upload.",
  },
  {
    name: "inbox_publish_id",
    label: "Inbox publish ID",
    hint: "Filled in when you initialize a Creator Inbox share.",
  },
  {
    name: "comment_id",
    label: "Comment ID",
    hint: "Filled in when you run Create comment.",
  },
];

/** TikTok Open API requests for the request console: Login Kit, display data, publishing, uploads, comments, research reads, and control. */
export const tiktok: ConsoleService = {
  name: "tiktok",
  label: "TikTok",
  description:
    "TikTok Login Kit OAuth, user and video reads, direct posting, chunked uploads, comments, research reads, and webhooks.",
  variables,
  groups: [
    {
      title: "OAuth",
      presets: [
        {
          label: "Approve sign-in",
          description: "Stands in for choosing the seeded TikTok user and keeps the returned authorization code.",
          method: "POST",
          path: "/v2/auth/authorize/callback/",
          headers: FORM,
          body: `client_key=emu_tiktok_client_key&${redirectUri}&response_type=code&scope=user.info.basic,user.info.profile,user.info.stats,video.list,video.publish,video.upload&state=playground&open_id=6920000000000000001`,
          captures: { code: "@location.code" },
        },
        {
          label: "Exchange authorization code",
          description: "Trades the single-use code for a user access token and refresh token.",
          method: "POST",
          path: "/v2/oauth/token/",
          headers: FORM,
          body: `client_key=emu_tiktok_client_key&client_secret=emu_tiktok_client_secret&grant_type=authorization_code&${redirectUri}&code={{code}}`,
          captures: { token: "access_token", refresh_token: "refresh_token" },
        },
        {
          label: "Refresh access token",
          description: "Rotates the current refresh token and replaces both credentials.",
          method: "POST",
          path: "/v2/oauth/token/",
          headers: FORM,
          body: "client_key=emu_tiktok_client_key&client_secret=emu_tiktok_client_secret&grant_type=refresh_token&refresh_token={{refresh_token}}",
          captures: { token: "access_token", refresh_token: "refresh_token" },
        },
        {
          label: "Create client token",
          description: "Uses client credentials to create a Research API client token.",
          method: "POST",
          path: "/v2/oauth/client_credentials/",
          headers: FORM,
          body: "client_key=emu_tiktok_client_key&client_secret=emu_tiktok_client_secret&grant_type=client_credentials",
          captures: { client_token: "access_token" },
        },
      ],
    },
    {
      title: "Users and videos",
      presets: [
        {
          label: "Get user profile",
          description: "Reads the authenticated TikTok user with profile and stats fields.",
          method: "GET",
          path: "/v2/user/info/?fields=open_id,union_id,username,display_name,bio_description,is_verified,follower_count,following_count,likes_count,video_count",
          headers: BEARER,
          captures: { open_id: "data.user.open_id" },
        },
        {
          label: "Get creator info",
          description: "Returns privacy and interaction options required before publishing.",
          method: "POST",
          path: "/v2/post/publish/creator_info/query/",
          headers: JSON_AUTH,
          body: "{}",
        },
        {
          label: "List videos",
          description: "Lists owned videos with millisecond cursor pagination and captures the first video id.",
          method: "POST",
          path: "/v2/video/list/?fields=id,create_time,username,title,video_description,like_count,comment_count,share_count,view_count",
          headers: JSON_AUTH,
          body: JSON.stringify({ max_count: 10 }),
          captures: { video_id: "data.videos.0.id" },
        },
        {
          label: "Query video",
          description: "Reads selected fields for the captured video id.",
          method: "POST",
          path: "/v2/video/query/?fields=id,title,video_description,share_url,duration,width,height",
          headers: JSON_AUTH,
          body: JSON.stringify({ filters: { video_ids: ["{{video_id}}"] } }),
        },
      ],
    },
    {
      title: "Publishing",
      presets: [
        {
          label: "Initialize pull-from-URL post",
          description: "Creates a direct video post from a public video URL and captures its publish id.",
          method: "POST",
          path: "/v2/post/publish/video/init/",
          headers: JSON_AUTH,
          body: JSON.stringify({
            post_info: {
              title: "Posted from the local TikTok playground",
              privacy_level: "SELF_ONLY",
              disable_comment: false,
            },
            source_info: { source: "PULL_FROM_URL", video_url: "https://example.com/playground-video.mp4" },
          }),
          captures: { publish_id: "data.publish_id" },
        },
        {
          label: "Check publish status",
          description: "Reads the direct post lifecycle and public post id.",
          method: "POST",
          path: "/v2/post/publish/status/fetch/",
          headers: JSON_AUTH,
          body: JSON.stringify({ publish_id: "{{publish_id}}" }),
        },
        {
          label: "Initialize photo post",
          description: "Creates a direct photo post from image URLs.",
          method: "POST",
          path: "/v2/post/publish/content/init/",
          headers: JSON_AUTH,
          body: JSON.stringify({
            post_info: { title: "A local playground photo", privacy_level: "SELF_ONLY" },
            source_info: {
              source: "PULL_FROM_URL",
              photo_images: ["https://example.com/playground-photo.jpg"],
              photo_cover_index: 0,
            },
          }),
        },
        {
          label: "Initialize file upload",
          description: "Creates a direct file-upload post for eleven bytes of local video data.",
          method: "POST",
          path: "/v2/post/publish/video/init/",
          headers: JSON_AUTH,
          body: JSON.stringify({
            post_info: { title: "A local uploaded playground video", privacy_level: "SELF_ONLY" },
            source_info: { source: "FILE_UPLOAD", video_size: 11, chunk_size: 11, total_chunk_count: 1 },
          }),
          captures: { upload_publish_id: "data.publish_id", upload_url: "data.upload_url" },
        },
        {
          label: "Upload video bytes",
          description: "Uploads the single initialized chunk with an exact byte range.",
          method: "PUT",
          path: "{{upload_url}}",
          headers: {
            ...BEARER,
            "Content-Type": "video/mp4",
            "Content-Length": "11",
            "Content-Range": "bytes 0-10/11",
          },
          body: "hello-video",
        },
        {
          label: "Check upload status",
          description: "Reads byte accounting and the completed direct post.",
          method: "POST",
          path: "/v2/post/publish/status/fetch/",
          headers: JSON_AUTH,
          body: JSON.stringify({ publish_id: "{{upload_publish_id}}" }),
        },
        {
          label: "Initialize Creator Inbox share",
          description: "Sends a video to the local Creator Inbox as a draft.",
          method: "POST",
          path: "/v2/post/publish/inbox/video/init/",
          headers: JSON_AUTH,
          body: JSON.stringify({
            source_info: { source: "PULL_FROM_URL", video_url: "https://example.com/playground-inbox-video.mp4" },
          }),
          captures: { inbox_publish_id: "data.publish_id" },
        },
        {
          label: "Check inbox status",
          description: "Reads the Creator Inbox delivery state.",
          method: "POST",
          path: "/v2/post/publish/status/fetch/",
          headers: JSON_AUTH,
          body: JSON.stringify({ publish_id: "{{inbox_publish_id}}" }),
        },
      ],
    },
    {
      title: "Comments and research",
      presets: [
        {
          label: "Create comment",
          description: "Creates a comment on the captured video and captures its comment id.",
          method: "POST",
          path: "/v2/comment/publish/",
          headers: JSON_AUTH,
          body: JSON.stringify({ video_id: "{{video_id}}", text: "A local TikTok playground comment" }),
          captures: { comment_id: "data.comment_id" },
        },
        {
          label: "List research comments",
          description: "Uses the Research API to read comments for the captured video.",
          method: "POST",
          path: "/v2/research/video/comment/list/?fields=id,video_id,text,username,like_count,create_time",
          headers: RESEARCH_AUTH,
          body: JSON.stringify({ video_id: "{{video_id}}", max_count: 100 }),
        },
        {
          label: "Delete comment",
          description: "Deletes the comment created above.",
          method: "POST",
          path: "/v2/comment/delete/",
          headers: JSON_AUTH,
          body: JSON.stringify({ comment_id: "{{comment_id}}" }),
        },
        {
          label: "Query research videos",
          description: "Finds seeded videos by username with a Research API query.",
          method: "POST",
          path: "/v2/research/video/query/?fields=id,username,video_description,create_time,like_count",
          headers: RESEARCH_AUTH,
          body: JSON.stringify({
            query: { and: [{ operation: "EQ", field_name: "username", field_values: ["tiktok"] }] },
            start_date: "20250101",
            end_date: "20260101",
            max_count: 10,
          }),
        },
        {
          label: "Research user info",
          description: "Reads public profile fields for the seeded TikTok account.",
          method: "POST",
          path: "/v2/research/user/info/?fields=username,display_name,follower_count,following_count,likes_count",
          headers: RESEARCH_AUTH,
          body: JSON.stringify({ username: "tiktok" }),
        },
      ],
    },
    {
      title: "Control and inspection",
      presets: [
        {
          label: "Read redacted state",
          description: "Reads seeded users, videos, comments, publishes, OAuth clients, and redacted token metadata.",
          method: "GET",
          path: "/_tiktok/state",
        },
        {
          label: "Read webhook deliveries",
          description: "Reads configured webhook delivery records.",
          method: "GET",
          path: "/_tiktok/webhook-deliveries",
        },
        {
          label: "Reset state",
          description: "Restores the configured playground seed and clears runtime objects and tokens.",
          method: "POST",
          path: "/_tiktok/reset",
        },
      ],
    },
  ],
};
