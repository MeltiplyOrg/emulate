import type { FacebookSeedConfig } from "./entities.js";
import { ALL_PAGE_TASKS } from "./helpers.js";

export function buildDefaultFacebookConfig(): FacebookSeedConfig {
  return {
    strict_scopes: false,
    oauth_clients: [
      {
        client_id: "facebook-local-app",
        client_secret: "facebook-local-secret",
        name: "Local Facebook App",
        category: "Business",
        link: "https://developers.facebook.com/apps/facebook-local-app",
        redirect_uris: ["http://localhost:3000/api/auth/callback/facebook"],
      },
    ],
    users: [
      {
        id: "102245991210130",
        key: "facebookapitestuser",
        first_name: "Facebook",
        last_name: "User",
        middle_name: "API",
        name: "Facebook API Test User",
        email: "facebookapitestuser@example.com",
        locale: "en_US",
        timezone: 0,
        gender: "female",
        verified: true,
      },
      {
        id: "102245000000001",
        key: "cinderellahoover",
        first_name: "Cinderella",
        last_name: "Hoover",
        name: "Cinderella Hoover",
        email: "cinderella@example.com",
        locale: "en_US",
        timezone: 0,
      },
    ],
    pages: [
      {
        id: "1353269864728879",
        name: "Emulate Dev Page",
        username: "emulatedevpage",
        category: "Software",
        category_list: [{ id: "2256", name: "Software" }],
        about: "Local Facebook Page emulation.",
        bio: "A local Page for Graph API tests.",
        website: "https://emulate.dev",
        emails: ["hello@emulate.dev"],
        fan_count: 128,
        followers_count: 140,
        verification_status: "blue_verified",
        roles: [{ username: "facebookapitestuser", tasks: [...ALL_PAGE_TASKS] }],
      },
      {
        id: "1755847768034402",
        name: "Meta",
        username: "meta",
        category: "Internet Company",
        category_list: [{ id: "2256", name: "Internet Company" }],
        about: "The official Meta Page.",
        fan_count: 10000000,
        followers_count: 10000000,
        verification_status: "blue_verified",
        roles: [],
      },
    ],
    posts: [
      {
        id: "1353269864728879_2191966997525824",
        page: "Emulate Dev Page",
        message: "Hello from the local Facebook emulator.",
        created_time: "2026-01-01T12:00:00+0000",
        impressions: 120,
        clicks: 12,
        reactions_total: 8,
      },
      {
        id: "1755847768034402_2072371269485398",
        page: "Meta",
        message: "Connect with what you love to make things happen.",
        created_time: "2026-01-01T13:00:00+0000",
        impressions: 10000,
        clicks: 800,
        reactions_total: 1000,
      },
    ],
    albums: [
      {
        id: "10151300000000001",
        page: "Emulate Dev Page",
        name: "Timeline Photos",
        description: "Photos published by the local Page.",
        type: "wall",
      },
    ],
    comments: [
      {
        object_id: "1353269864728879_2191966997525824",
        username: "cinderellahoover",
        message: "Local comment support is working.",
        created_time: "2026-01-01T12:30:00+0000",
      },
    ],
    reviews: [
      {
        page: "Emulate Dev Page",
        username: "cinderellahoover",
        recommendation_type: "positive",
        review_text: "I love this local Page!",
        created_time: "2026-01-01T14:00:00+0000",
      },
    ],
  };
}
