# @emulators/instagram

Instagram Platform emulation with Business Login OAuth, professional-account profiles, media reading, publishing containers, resumable upload sessions, comments, hashtags, business discovery, mentions, insights, webhooks, and publishing quotas. No request leaves the machine.

Part of [emulate](https://github.com/vercel-labs/emulate), local drop-in replacement services for CI and no-network sandboxes.

## Install

```bash
npm install @emulators/instagram
```

Most applications use the `emulate` CLI instead:

```bash
npx emulate --service instagram --port 4019
```

The API is served at the root and under Graph API version prefixes such as `/v27.0`. It emulates the route families documented for `graph.instagram.com`, the Instagram Platform surface on `graph.facebook.com`, Business Login on `www.instagram.com` and `api.instagram.com`, and resumable upload routes on `rupload.facebook.com`.

## OAuth

The emulator implements the Instagram Business Login authorization-code flow:

1. Open `/oauth/authorize?client_id=instagram-local-app&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fapi%2Fauth%2Fcallback%2Finstagram&scope=instagram_business_basic,instagram_business_content_publish&response_type=code`.
2. Choose the seeded professional account. The redirect contains `code`, optional `state`, and the trailing `#_` fragment used by Instagram.
3. Exchange the code with form POST `/oauth/access_token` using `client_id`, `client_secret`, `grant_type=authorization_code`, `redirect_uri`, and `code`.
4. Exchange the short-lived token with GET `/access_token?grant_type=ig_exchange_token&client_secret=instagram-local-secret&access_token=<TOKEN>`.
5. Refresh an eligible long-lived token with GET `/refresh_access_token?grant_type=ig_refresh_token&access_token=<TOKEN>`.

The initial exchange returns the documented `data` array containing `access_token`, string `user_id`, and comma-separated `permissions`. Authorization codes expire after one hour and are single-use. Short-lived tokens expire after one hour. Long-lived tokens expire after 60 days and become refreshable after 24 hours.

The seeded OAuth client is:

```text
client_id: instagram-local-app
client_secret: instagram-local-secret
redirect_uri: http://localhost:3000/api/auth/callback/instagram
```

The emulator accepts both the Instagram Login permission family, such as `instagram_business_basic`, and the Facebook and Unified Login family, such as `instagram_basic`. Unknown nonempty bearer tokens are accepted by default so local tests remain easy to write. Set `instagram.strict_scopes: true` to reject tokens the emulator did not issue and to enforce expiry and requested scopes strictly.

## API coverage

| Area | Routes and behavior |
| --- | --- |
| Professional accounts | `GET /me` and `GET /{ig-user-id}` with field selection |
| Media reading | `GET /{ig-user-id}/media`, `GET /{ig-media-id}`, stories, tags, mentions, collaborative media, children, cursors, and time filters |
| Publishing | `POST /{ig-user-id}/media`, `GET /{ig-container-id}`, `POST /{ig-user-id}/media_publish` |
| Resumable upload | `POST /ig-api-upload/v27.0/{container-id}` with `OAuth` authorization, `offset`, `file_size`, binary data, or `file_url` |
| Comments | `GET` and `POST /{ig-media-id}/comments`, `/replies`, hide and unhide, delete, and comment-enabled control |
| Hashtags | `GET /ig_hashtag_search`, `/top_media`, `/recent_media`, and `/recently_searched_hashtags` |
| Discovery | `GET /{ig-user-id}/business_discovery` for seeded professional accounts |
| Insights | `GET /{ig-media-id}/insights` and `GET /{ig-user-id}/insights` with deterministic local metrics |
| Quotas | `GET /{ig-user-id}/content_publishing_limit` tracks API publishing in a rolling 24 hour period |

Publishing supports image, video, reel, story, and carousel containers. It validates JPEG image URLs, mutually exclusive media URLs, the 2200 character caption limit, story caption restrictions, resumable-upload conflicts, carousel-item ownership and reuse, two to twenty carousel children, and the rule that reels cannot appear in carousels. Containers expire after 24 hours. Each account can create 400 containers and publish 50 API posts in a rolling 24 hour period.

Resumable creation with `upload_type=resumable` returns both `id` and `uri`. The upload endpoint tracks byte offsets and file sizes, reports offset mismatches with the documented `debug_info` envelope, and prevents publishing until the upload is complete.

Responses use Meta Graph-style errors with `error.message`, `error.type`, `error.code`, optional subcodes and user messages, and `fbtrace_id`. Field lists support comma-separated fields and nested field syntax. Media objects omit `media_url` when seeded with `media_url_omitted`, matching the documented copyright and reel-download behavior.

## Seed config

```yaml
instagram:
  strict_scopes: false
  publish_processing_ms: 0
  oauth_clients:
    - client_id: instagram-local-app
      client_secret: instagram-local-secret
      name: Local Instagram App
      redirect_uris:
        - http://localhost:3000/api/auth/callback/instagram
  users:
    - username: instagramapitestuser
      name: Instagram API Test User
      biography: Local test profile
      account_type: BUSINESS
  media:
    - username: instagramapitestuser
      caption: Hello from the local Instagram emulator. #emulation
      media_type: IMAGE
      media_product_type: FEED
      media_url: https://example.com/image.jpg
  comments:
    - username: meta
      media_shortcode: localimage
      text: Local comment support is working.
  hashtags:
    - name: emulation
```

Seeded media can set caption, media type and product type, media and thumbnail URLs, timestamp, shortcode, permalink, engagement counters, comment settings, alt text, carousel children, location, tagged and mentioned users, collaborators, audio name, and media-url omission. Numeric external ids can be supplied, but the emulator normally allocates Instagram-style numeric id strings without JavaScript integer precision loss.

## Webhooks

Seed `instagram.webhooks` with callback URL, events, secret, and active state. Comment creation dispatches Instagram-shaped `comments` webhook payloads through the shared emulator webhook dispatcher.

## Control and inspection

- `GET /_instagram` opens the Instagram inspector.
- `GET /_instagram/media` inspects media, containers, and comments.
- `GET /_instagram/oauth` inspects OAuth clients, codes, and redacted token metadata.
- `GET /_instagram/webhooks` inspects webhook configuration.
- `GET /_instagram/state` returns redacted JSON state.
- `GET /_instagram/webhook-deliveries` returns delivery records.
- `POST /_instagram/reset` restores the configured seed and clears tokens, containers, comments, runtime media, and hashtag-search events.

## Limits

The emulator does not download or transcode media, validate image dimensions or video codecs, contact Instagram, enforce real app-review or Page task relationships, or replicate Meta account-review behavior. Media URLs are validated syntactically but are not fetched. Metrics are deterministic local counters rather than measurements of real distribution. Messaging API conversations and messages, live video, shopping product-tag eligibility checks, ads boosting, and real copyright scanning are not currently emulated.
