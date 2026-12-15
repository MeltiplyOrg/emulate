import type { YouTubeSeedConfig } from "./entities.js";

export function buildDefaultYouTubeConfig(): YouTubeSeedConfig {
  return {
    strict_scopes: false,
    oauth_clients: [
      {
        client_id: "youtube-local-app.apps.googleusercontent.com",
        client_secret: "youtube-local-secret",
        name: "Local YouTube App",
        redirect_uris: ["http://localhost:3000/api/auth/callback/youtube"],
      },
    ],
    api_keys: [{ key: "youtube-local-api-key", name: "Local API key", active: true }],
    users: [
      {
        subject: "100000000000000000001",
        email: "youtubeapitestuser@example.com",
        name: "YouTube API Test User",
        channel_id: "UCseedchan1",
      },
    ],
    channels: [
      {
        id: "UCseedchan1",
        owner: "youtubeapitestuser@example.com",
        title: "Emulate Dev Channel",
        handle: "emulatedev",
        custom_url: "@emulatedev",
        description: "Local YouTube channel emulation.",
        country: "US",
        subscriber_count: 128,
        view_count: 4096,
      },
      {
        id: "UCseedchan2",
        owner: "creator@example.com",
        title: "YouTube Creator",
        handle: "youtubecreator",
        custom_url: "@youtubecreator",
        description: "A second seeded creator channel.",
        country: "US",
        subscriber_count: 2048,
        view_count: 90000,
      },
    ],
    videos: [
      {
        id: "seedvideo01",
        channel: "Emulate Dev Channel",
        title: "Hello from the local YouTube emulator",
        description: "A seeded video in the local YouTube emulator.",
        tags: ["emulation", "youtube"],
        category_id: "28",
        published_at: "2026-01-01T12:00:00.000Z",
        view_count: 120,
        like_count: 12,
        comment_count: 1,
        share_count: 3,
      },
      {
        id: "seedvideo02",
        channel: "YouTube Creator",
        title: "Seeded creator upload",
        description: "A public video from the second channel.",
        tags: ["creator"],
        category_id: "22",
        published_at: "2026-01-02T12:00:00.000Z",
        view_count: 2400,
        like_count: 120,
        comment_count: 0,
        share_count: 40,
      },
    ],
    playlists: [
      {
        id: "PLseedlist1",
        channel: "Emulate Dev Channel",
        title: "Emulate playlist",
        description: "Seeded playlist",
        privacy_status: "public",
      },
    ],
    playlist_items: [{ id: "PLIseeditem", playlist: "Emulate playlist", video: "seedvideo01", position: 0 }],
    comments: [
      {
        id: "seedcomment",
        video: "seedvideo01",
        author: "YouTube Creator",
        text: "A seeded YouTube comment.",
        published_at: "2026-01-01T13:00:00.000Z",
      },
    ],
    subscriptions: [{ id: "SUseedsub01", subscriber: "Emulate Dev Channel", channel: "YouTube Creator" }],
    captions: [
      {
        id: "CAseedcap01",
        video: "seedvideo01",
        language: "en",
        name: "English",
        content: "WEBVTT\n\n00:00.000 --> 00:02.000\nHello from the local YouTube emulator.\n",
      },
    ],
    channel_sections: [
      {
        id: "SCseedsec01",
        channel: "Emulate Dev Channel",
        type: "singlePlaylist",
        title: "Featured playlist",
        position: 0,
        playlists: ["PLseedlist1"],
      },
    ],
  };
}
