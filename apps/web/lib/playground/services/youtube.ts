import type { ConsoleService, ConsoleVariable } from "./types";

const FORM = { "Content-Type": "application/x-www-form-urlencoded" };
const JSON_HEADERS = { "Content-Type": "application/json" };
const BEARER = { Authorization: "Bearer {{token}}" };
const JSON_AUTH = { ...JSON_HEADERS, ...BEARER };
const signInFlow = "https://playground.emulate.local/playground/flows/oauth-sign-in";
const redirectUri = `redirect_uri=${encodeURIComponent(signInFlow)}`;
const youtubeScopes = encodeURIComponent(
  "https://www.googleapis.com/auth/youtube https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.force-ssl https://www.googleapis.com/auth/yt-analytics.readonly",
);

const variables: ConsoleVariable[] = [
  {
    name: "token",
    label: "User access token",
    hint: "Any nonempty value works with the permissive fallback. OAuth exchange and refresh replace it with an issued token.",
  },
  {
    name: "refresh_token",
    label: "Refresh token",
    hint: "Filled in when you run Exchange authorization code. It remains valid across refresh-token uses.",
  },
  {
    name: "code",
    label: "Authorization code",
    hint: "Filled in when you run Approve sign-in. Codes are single use.",
  },
  { name: "channel_id", label: "Channel ID", hint: "Filled in when you run Get channel." },
  { name: "video_id", label: "Video ID", hint: "Filled in when you run Get video." },
  { name: "playlist_id", label: "Playlist ID", hint: "Filled in when you run List playlists." },
  { name: "playlist_item_id", label: "Playlist item ID", hint: "Filled in when you run List playlist items." },
  { name: "new_playlist_id", label: "Created playlist ID", hint: "Filled in when you create a playlist." },
  { name: "new_item_id", label: "Created playlist item ID", hint: "Filled in when you add a video to a playlist." },
  { name: "upload_url", label: "Upload URL", hint: "Filled in when you initialize a resumable upload." },
  { name: "broadcast_id", label: "Live broadcast ID", hint: "Filled in when you create a live broadcast." },
  { name: "stream_id", label: "Live stream ID", hint: "Filled in when you create a live stream." },
  { name: "thread_id", label: "Comment thread ID", hint: "Filled in when you create a comment thread." },
  { name: "comment_id", label: "Comment ID", hint: "Filled in when you create a comment reply." },
  { name: "subscription_id", label: "Subscription ID", hint: "Filled in when you list subscriptions." },
  { name: "caption_id", label: "Caption ID", hint: "Filled in when you create a caption track." },
  { name: "section_id", label: "Channel section ID", hint: "Filled in when you create a channel section." },
];

/** YouTube Data API v3 requests for the request console: OAuth, channels, videos, uploads, live broadcasts, playlists, comments, subscriptions, captions, taxonomy, and control. */
export const youtube: ConsoleService = {
  name: "youtube",
  label: "YouTube",
  description:
    "YouTube Data API reads and writes, Google OAuth, API-key public reads, resumable uploads, comments, subscriptions, captions, and channel organization.",
  variables,
  groups: [
    {
      title: "OAuth",
      presets: [
        {
          label: "Approve sign-in",
          description: "Stands in for choosing the seeded YouTube user and keeps the returned authorization code.",
          method: "POST",
          path: "/o/oauth2/v2/auth/callback",
          headers: FORM,
          body: `client_id=emu_youtube_client_id&${redirectUri}&response_type=code&scope=${youtubeScopes}&state=playground&access_type=offline&email=youtubeapitestuser%40example.com`,
          captures: { code: "@location.code" },
        },
        {
          label: "Exchange authorization code",
          description: "Trades the single-use code for a user access token and refresh token.",
          method: "POST",
          path: "/oauth2/token",
          headers: FORM,
          body: `client_id=emu_youtube_client_id&client_secret=emu_youtube_client_secret&grant_type=authorization_code&${redirectUri}&code={{code}}`,
          captures: { token: "access_token", refresh_token: "refresh_token" },
        },
        {
          label: "Refresh access token",
          description: "Exchanges the refresh token for a new access token without rotating the refresh token.",
          method: "POST",
          path: "/oauth2/token",
          headers: FORM,
          body: "client_id=emu_youtube_client_id&client_secret=emu_youtube_client_secret&grant_type=refresh_token&refresh_token={{refresh_token}}",
          captures: { token: "access_token" },
        },
      ],
    },
    {
      title: "Channels and videos",
      presets: [
        {
          label: "Get channel",
          description: "Reads the authenticated channel and captures its channel id.",
          method: "GET",
          path: "/youtube/v3/channels?part=snippet,contentDetails,statistics,status&mine=true",
          headers: BEARER,
          captures: { channel_id: "items.0.id" },
        },
        {
          label: "Get video",
          description: "Reads the seeded public video and captures its video id.",
          method: "GET",
          path: "/youtube/v3/videos?part=snippet,contentDetails,status,statistics&id=seedvideo01",
          headers: BEARER,
          captures: { video_id: "items.0.id" },
        },
        {
          label: "Update video",
          description: "Changes title, tags, privacy, and audience settings on the owned video.",
          method: "PUT",
          path: "/youtube/v3/videos?part=snippet,status",
          headers: JSON_AUTH,
          body: JSON.stringify({
            id: "{{video_id}}",
            snippet: {
              title: "Updated from the YouTube playground",
              description: "Updated locally",
              categoryId: "28",
              tags: ["playground"],
            },
            status: { privacyStatus: "unlisted", embeddable: true, madeForKids: false },
          }),
        },
        {
          label: "Rate video",
          description: "Rates the captured video as liked.",
          method: "POST",
          path: "/youtube/v3/videos/rate?id={{video_id}}&rating=like",
          headers: BEARER,
        },
        {
          label: "Get rating",
          description: "Reads the authenticated user's rating for the video.",
          method: "GET",
          path: "/youtube/v3/videos/getRating?id={{video_id}}",
          headers: BEARER,
        },
        {
          label: "Popular videos",
          description: "Reads the local mostPopular chart with the seeded API key.",
          method: "GET",
          path: "/youtube/v3/videos?part=snippet,statistics&chart=mostPopular&key=emu_youtube_api_key",
        },
        {
          label: "Search videos",
          description: "Searches public local videos by keyword.",
          method: "GET",
          path: "/youtube/v3/search?part=snippet&q=emulator&type=video&key=emu_youtube_api_key",
        },
      ],
    },
    {
      title: "Resumable upload",
      presets: [
        {
          label: "Initialize resumable upload",
          description: "Creates an upload session for eleven bytes and captures its upload URL.",
          method: "POST",
          path: "/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
          headers: JSON_AUTH,
          body: JSON.stringify({
            snippet: {
              title: "Uploaded from the YouTube playground",
              description: "A local resumable upload",
              categoryId: "22",
            },
            status: { privacyStatus: "private" },
          }),
          captures: { upload_url: "@location" },
        },
        {
          label: "Probe upload status",
          description: "Checks how many bytes the upload session has received.",
          method: "PUT",
          path: "{{upload_url}}",
          headers: { ...BEARER, "Content-Range": "bytes */11" },
        },
        {
          label: "Complete upload",
          description: "Uploads the single byte range and creates the video.",
          method: "PUT",
          path: "{{upload_url}}",
          headers: { ...BEARER, "Content-Type": "video/mp4", "Content-Range": "bytes 0-10/11" },
          body: "hello-video",
        },
      ],
    },
    {
      title: "Live broadcasts",
      presets: [
        {
          label: "Create live broadcast",
          description: "Creates an auto-starting live broadcast and captures its broadcast id.",
          method: "POST",
          path: "/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails",
          headers: JSON_AUTH,
          body: JSON.stringify({
            snippet: {
              title: "Playground live event",
              description: "Created in the YouTube playground",
              scheduledStartTime: "2027-01-01T12:00:00.000Z",
            },
            status: { privacyStatus: "unlisted", selfDeclaredMadeForKids: false },
            contentDetails: {
              enableAutoStart: true,
              enableAutoStop: true,
              monitorStream: { enableMonitorStream: false },
            },
          }),
          captures: { broadcast_id: "id" },
        },
        {
          label: "Create live stream",
          description: "Creates an active reusable RTMP stream and captures its stream id.",
          method: "POST",
          path: "/youtube/v3/liveStreams?part=snippet,cdn,status,contentDetails",
          headers: JSON_AUTH,
          body: JSON.stringify({
            snippet: { title: "Playground live event" },
            cdn: { ingestionType: "rtmp", resolution: "variable", frameRate: "variable" },
            contentDetails: { isReusable: false },
          }),
          captures: { stream_id: "id" },
        },
        {
          label: "Bind broadcast to stream",
          description: "Binds the captured stream. With auto-start enabled, the broadcast becomes live.",
          method: "POST",
          path: "/youtube/v3/liveBroadcasts/bind?id={{broadcast_id}}&streamId={{stream_id}}&part=id,contentDetails,status",
          headers: BEARER,
        },
        {
          label: "Read live broadcast",
          description: "Reads broadcast lifecycle, privacy, binding, and scheduling state.",
          method: "GET",
          path: "/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails&id={{broadcast_id}}",
          headers: BEARER,
        },
        {
          label: "Read ingest credentials",
          description: "Reads the stream's RTMPS ingestion address and stream key.",
          method: "GET",
          path: "/youtube/v3/liveStreams?part=cdn,status&id={{stream_id}}",
          headers: BEARER,
        },
        {
          label: "Complete live broadcast",
          description: "Transitions a live broadcast to complete and sets its end time.",
          method: "POST",
          path: "/youtube/v3/liveBroadcasts/transition?broadcastStatus=complete&id={{broadcast_id}}&part=id,status",
          headers: BEARER,
        },
        {
          label: "Delete live broadcast",
          description: "Deletes the captured broadcast and its backing video resource.",
          method: "DELETE",
          path: "/youtube/v3/liveBroadcasts?id={{broadcast_id}}",
          headers: BEARER,
        },
      ],
    },
    {
      title: "Playlists",
      presets: [
        {
          label: "List playlists",
          description: "Lists the authenticated channel's playlists and captures the seeded playlist id.",
          method: "GET",
          path: "/youtube/v3/playlists?part=snippet,contentDetails,status&mine=true",
          headers: BEARER,
          captures: { playlist_id: "items.0.id" },
        },
        {
          label: "List playlist items",
          description: "Reads the captured playlist's items and captures the first item id.",
          method: "GET",
          path: "/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId={{playlist_id}}",
          headers: BEARER,
          captures: { playlist_item_id: "items.0.id" },
        },
        {
          label: "Create playlist",
          description: "Creates a private playlist and captures its id.",
          method: "POST",
          path: "/youtube/v3/playlists?part=snippet,status,contentDetails",
          headers: JSON_AUTH,
          body: JSON.stringify({
            snippet: { title: "Created in the YouTube playground", description: "A local playlist" },
            status: { privacyStatus: "private" },
          }),
          captures: { new_playlist_id: "id" },
        },
        {
          label: "Add video to playlist",
          description: "Adds the captured video to the new playlist and captures the playlist item id.",
          method: "POST",
          path: "/youtube/v3/playlistItems?part=snippet,contentDetails",
          headers: JSON_AUTH,
          body: JSON.stringify({
            snippet: {
              playlistId: "{{new_playlist_id}}",
              resourceId: { kind: "youtube#video", videoId: "{{video_id}}" },
              position: 0,
            },
          }),
          captures: { new_item_id: "id" },
        },
        {
          label: "Delete playlist item",
          description: "Removes the created playlist item.",
          method: "DELETE",
          path: "/youtube/v3/playlistItems?id={{new_item_id}}",
          headers: BEARER,
        },
      ],
    },
    {
      title: "Comments",
      presets: [
        {
          label: "Create comment thread",
          description: "Creates a top-level comment on the captured video and captures the thread id.",
          method: "POST",
          path: "/youtube/v3/commentThreads?part=snippet,replies",
          headers: JSON_AUTH,
          body: JSON.stringify({
            snippet: {
              videoId: "{{video_id}}",
              topLevelComment: { snippet: { textOriginal: "A comment from the playground" } },
            },
          }),
          captures: { thread_id: "id" },
        },
        {
          label: "Create comment reply",
          description: "Replies to the captured thread and captures the comment id.",
          method: "POST",
          path: "/youtube/v3/comments?part=snippet",
          headers: JSON_AUTH,
          body: JSON.stringify({ snippet: { parentId: "{{thread_id}}", textOriginal: "A local reply" } }),
          captures: { comment_id: "id" },
        },
        {
          label: "Update comment reply",
          description: "Edits the captured reply text.",
          method: "PUT",
          path: "/youtube/v3/comments?part=snippet",
          headers: JSON_AUTH,
          body: JSON.stringify({ id: "{{comment_id}}", snippet: { textOriginal: "An edited local reply" } }),
        },
        {
          label: "List comment threads",
          description: "Reads top-level comments and replies for the captured video.",
          method: "GET",
          path: "/youtube/v3/commentThreads?part=snippet,replies&videoId={{video_id}}",
          headers: BEARER,
        },
        {
          label: "Delete comment reply",
          description: "Deletes the reply created above.",
          method: "DELETE",
          path: "/youtube/v3/comments?id={{comment_id}}",
          headers: BEARER,
        },
      ],
    },
    {
      title: "Subscriptions and captions",
      presets: [
        {
          label: "List subscriptions",
          description: "Lists the authenticated channel's subscriptions and captures the seeded subscription id.",
          method: "GET",
          path: "/youtube/v3/subscriptions?part=snippet,contentDetails&mine=true",
          headers: BEARER,
          captures: { subscription_id: "items.0.id" },
        },
        {
          label: "Delete subscription",
          description: "Deletes the seeded subscription so it can be recreated below.",
          method: "DELETE",
          path: "/youtube/v3/subscriptions?id={{subscription_id}}",
          headers: BEARER,
        },
        {
          label: "Create subscription",
          description: "Subscribes the authenticated channel to the second seeded channel.",
          method: "POST",
          path: "/youtube/v3/subscriptions?part=snippet",
          headers: JSON_AUTH,
          body: JSON.stringify({ snippet: { resourceId: { kind: "youtube#channel", channelId: "UCseedchan2" } } }),
        },
        {
          label: "List captions",
          description: "Reads caption tracks for the captured video.",
          method: "GET",
          path: "/youtube/v3/captions?part=snippet&videoId={{video_id}}",
          headers: BEARER,
        },
        {
          label: "Create caption",
          description: "Creates a Spanish caption track and captures its caption id.",
          method: "POST",
          path: "/youtube/v3/captions?part=snippet",
          headers: JSON_AUTH,
          body: JSON.stringify({
            snippet: { videoId: "{{video_id}}", language: "es", name: "Spanish" },
            content: "WEBVTT\n\n00:00.000 --> 00:01.000\nHola\n",
          }),
          captures: { caption_id: "id" },
        },
        {
          label: "Download caption",
          description: "Downloads the created caption track as WebVTT.",
          method: "GET",
          path: "/youtube/v3/captions/{{caption_id}}",
          headers: BEARER,
        },
        {
          label: "Delete caption",
          description: "Deletes the created caption track.",
          method: "DELETE",
          path: "/youtube/v3/captions?id={{caption_id}}",
          headers: BEARER,
        },
        {
          label: "Set thumbnail",
          description: "Uploads a small local thumbnail body for the captured video.",
          method: "POST",
          path: "/youtube/v3/thumbnails/set?videoId={{video_id}}",
          headers: { ...BEARER, "Content-Type": "image/jpeg" },
          body: "local-thumbnail-bytes",
        },
      ],
    },
    {
      title: "Analytics",
      presets: [
        {
          label: "Video analytics report",
          description:
            "Reads lifetime views, likes, comments, and shares for the captured video through YouTube Analytics.",
          method: "GET",
          path: "/v2/reports?ids=channel=={{channel_id}}&startDate=2005-02-14&endDate=2026-01-02&metrics=views,likes,comments,shares&filters=video=={{video_id}}",
          headers: BEARER,
        },
        {
          label: "Channel analytics report",
          description: "Reads aggregate authenticated-channel video metrics with optional video rows.",
          method: "GET",
          path: "/v2/reports?ids=channel==mine&startDate=2005-02-14&endDate=2026-01-02&metrics=views,likes,comments,shares&dimensions=video",
          headers: BEARER,
        },
      ],
    },
    {
      title: "Taxonomy and channel organization",
      presets: [
        {
          label: "Video categories",
          description: "Lists assignable video categories for the United States.",
          method: "GET",
          path: "/youtube/v3/videoCategories?part=snippet&regionCode=US&key=emu_youtube_api_key",
        },
        {
          label: "Interface languages",
          description: "Lists supported interface languages.",
          method: "GET",
          path: "/youtube/v3/i18nLanguages?part=snippet&key=emu_youtube_api_key",
        },
        {
          label: "Content regions",
          description: "Lists supported content regions.",
          method: "GET",
          path: "/youtube/v3/i18nRegions?part=snippet&key=emu_youtube_api_key",
        },
        {
          label: "Abuse report reasons",
          description: "Lists report reasons accepted by videos.reportAbuse.",
          method: "GET",
          path: "/youtube/v3/videoAbuseReportReasons?part=snippet&key=emu_youtube_api_key",
        },
        {
          label: "Channel activities",
          description: "Reads recent upload and playlist activity for the authenticated channel.",
          method: "GET",
          path: "/youtube/v3/activities?part=snippet,contentDetails&channelId={{channel_id}}",
          headers: BEARER,
        },
        {
          label: "Create channel section",
          description: "Creates a featured-playlist channel section and captures its id.",
          method: "POST",
          path: "/youtube/v3/channelSections?part=snippet,contentDetails",
          headers: JSON_AUTH,
          body: JSON.stringify({
            snippet: { type: "singlePlaylist", title: "Playground section" },
            contentDetails: { playlists: ["{{playlist_id}}"] },
          }),
          captures: { section_id: "id" },
        },
        {
          label: "Update channel section",
          description: "Renames and repositions the created channel section.",
          method: "PUT",
          path: "/youtube/v3/channelSections?part=snippet,contentDetails",
          headers: JSON_AUTH,
          body: JSON.stringify({
            id: "{{section_id}}",
            snippet: { title: "Updated playground section", position: 1 },
            contentDetails: { playlists: ["{{playlist_id}}"] },
          }),
        },
        {
          label: "Delete channel section",
          description: "Deletes the created channel section.",
          method: "DELETE",
          path: "/youtube/v3/channelSections?id={{section_id}}",
          headers: BEARER,
        },
        {
          label: "Inspect state",
          description: "Reads redacted local YouTube state from the control API.",
          method: "GET",
          path: "/_youtube/state",
        },
      ],
    },
  ],
};
