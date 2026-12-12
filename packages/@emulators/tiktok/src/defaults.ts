import type { TikTokSeedConfig } from "./entities.js";

export function buildDefaultTikTokConfig(): TikTokSeedConfig {
  return {
    strict_scopes: false,
    publish_processing_ms: 0,
    max_video_post_duration_sec: 600,
    oauth_clients: [
      {
        client_key: "tiktok-local-app",
        client_secret: "tiktok-local-secret",
        name: "Local TikTok App",
        redirect_uris: ["http://localhost:3000/api/auth/callback/tiktok"],
      },
    ],
    users: [
      {
        open_id: "6920000000000000001",
        union_id: "6920000000000000101",
        username: "tiktokapitestuser",
        display_name: "TikTok API Test User",
        bio_description: "Local test profile",
        is_verified: false,
        follower_count: 128,
        following_count: 64,
        likes_count: 1024,
        video_count: 1,
      },
      {
        open_id: "6920000000000000002",
        union_id: "6920000000000000102",
        username: "tiktok",
        display_name: "TikTok",
        bio_description: "The official TikTok profile.",
        is_verified: true,
        follower_count: 90000000,
        following_count: 1,
        likes_count: 1200000000,
        video_count: 1,
      },
    ],
    videos: [
      {
        id: "7330000000000000001",
        username: "tiktokapitestuser",
        create_time: 1767220800,
        title: "Hello from the local TikTok emulator.",
        video_description: "Hello from the local TikTok emulator. #emulation",
        duration: 12,
        height: 1080,
        width: 1920,
        like_count: 24,
        comment_count: 1,
        share_count: 2,
        view_count: 240,
      },
      {
        id: "7330000000000000002",
        username: "tiktok",
        create_time: 1767224400,
        title: "Make every second count.",
        video_description: "Make every second count. #emulation",
        duration: 15,
        height: 1080,
        width: 1920,
        like_count: 24000,
        comment_count: 0,
        share_count: 500,
        view_count: 200000,
      },
    ],
    comments: [
      {
        id: "7440000000000000001",
        video_id: "7330000000000000001",
        username: "tiktok",
        text: "Local comment support is working.",
        like_count: 3,
        create_time: 1767222600,
      },
    ],
  };
}
