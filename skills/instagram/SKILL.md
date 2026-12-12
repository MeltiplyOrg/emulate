---
name: instagram
description: Emulated Instagram Platform API for local development and testing. Use when the user needs to test Instagram Business Login OAuth, professional accounts, media reading, publishing containers, resumable uploads, comments, hashtags, business discovery, mentions, insights, webhooks, publishing quotas, or Meta Graph error behavior without a real Instagram professional account. Triggers include "Instagram API", "Instagram Platform", "graph.instagram.com", "instagram_business_basic", "instagram_content_publish", "media container", "Instagram OAuth", or any task needing a local Instagram provider.
allowed-tools: Bash(npx emulate:*), Bash(curl:*)
---

# Instagram Platform API Emulator

Stateful Instagram Platform emulation with local OAuth, professional accounts, media objects, publishing containers, resumable upload sessions, comments, hashtags, discovery, mentions, deterministic insights, webhooks, and rolling quotas. No request leaves the machine.

## Start

Local listeners bind to `127.0.0.1` by default. For access from containers or other machines, pass `--host 0.0.0.0` to the CLI or `hostname: '0.0.0.0'` to `createEmulator`. Configure `--base-url` or `baseUrl` for advertised URLs reachable by those clients.

```bash
# Instagram only
npx emulate --service instagram

# Zero-config port when all services run
# http://localhost:4019
```

Or programmatically:

```typescript
import { createEmulator } from 'emulate'

const instagram = await createEmulator({ service: 'instagram', port: 4019 })
// instagram.url === 'http://localhost:4019'
```

API routes are available at the root and under Graph API version prefixes such as `/v27.0`. Point code that would use `https://graph.instagram.com/v27.0` or the Instagram Platform surface on `https://graph.facebook.com/v27.0` at `${instagram.url}/v27.0`.

## OAuth

The seeded client is:

```text
client_id: instagram-local-app
client_secret: instagram-local-secret
redirect_uri: http://localhost:3000/api/auth/callback/instagram
```

The authorization flow is:

1. Open `/oauth/authorize?client_id=instagram-local-app&redirect_uri=<URLENCODED_CALLBACK>&scope=instagram_business_basic,instagram_business_content_publish&response_type=code`.
2. Choose a seeded professional account. The redirect contains `code`, optional `state`, and the trailing `#_` fragment used by Instagram.
3. Exchange the code with form POST `/oauth/access_token` using `client_id`, `client_secret`, `grant_type=authorization_code`, `redirect_uri`, and `code`.
4. Exchange the short-lived token with GET `/access_token?grant_type=ig_exchange_token&client_secret=instagram-local-secret&access_token=<TOKEN>`.
5. Refresh an eligible long-lived token with GET `/refresh_access_token?grant_type=ig_refresh_token&access_token=<TOKEN>`.

The initial exchange returns a `data` array containing `access_token`, string `user_id`, and comma-separated `permissions`. Codes are single use and expire after one hour. Short-lived tokens expire after one hour. Long-lived tokens expire after 60 days and become refreshable after 24 hours.

Unknown nonempty bearer tokens are accepted as the fallback user by default, so simple tests can use `Authorization: Bearer test`. Set `instagram.strict_scopes: true` when the test should reject unissued tokens and enforce expiry and scopes.

## Endpoints

- `GET /me` and `GET /{ig-user-id}` read professional accounts with field selection.
- `GET /{ig-user-id}/media` and `GET /{media-id}` read media objects.
- `GET /{ig-user-id}/stories`, `/tags`, `/mentioned_media`, `/mentioned_comment`, and `/collaborative_media` read discovery edges.
- `POST /{ig-user-id}/media` creates image, video, reel, story, carousel-item, or carousel containers.
- `GET /{container-id}` reads container status.
- `POST /ig-api-upload/v27.0/{container-id}` uploads resumable media with `Authorization: OAuth <TOKEN>`, `offset`, and `file_size`.
- `POST /{ig-user-id}/media_publish` publishes a complete container.
- `GET` and `POST /{media-id}/comments` read and create comments.
- `GET` and `POST /{comment-id}/replies` read and create replies.
- `POST /{comment-id}` with `hide=true` or `hide=false` hides or unhides a comment.
- `DELETE /{comment-id}` deletes a comment and its local replies.
- `POST /{media-id}` with `comment_enabled=false` disables comments.
- `GET /ig_hashtag_search?q=<TAG>&user_id=<IG_USER_ID>` finds or creates a hashtag node.
- `GET /{hashtag-id}/top_media` and `GET /{hashtag-id}/recent_media` read tagged local media.
- `GET /{ig-user-id}/recently_searched_hashtags` reads rolling seven-day search history.
- `GET /{ig-user-id}/business_discovery?username=<USERNAME>` reads seeded professional accounts.
- `GET /{media-id}/insights` and `GET /{ig-user-id}/insights` return deterministic metrics.
- `GET /{ig-user-id}/content_publishing_limit` returns rolling API publishing quota usage.

## Publishing examples

Create and publish an image:

```bash
curl -X POST "$INSTAGRAM_URL/v27.0/me/media" \
  -H "Authorization: Bearer test" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "image_url=https%3A%2F%2Fexample.com%2Fimage.jpg&caption=Hello+from+the+local+Instagram+emulator"
```

Use the returned id as `creation_id`:

```bash
curl -X POST "$INSTAGRAM_URL/v27.0/me/media_publish" \
  -H "Authorization: Bearer test" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "creation_id=<CONTAINER_ID>"
```

Create a resumable reel session:

```bash
curl -X POST "$INSTAGRAM_URL/v27.0/me/media" \
  -H "Authorization: Bearer test" \
  -H "Content-Type: application/json" \
  -d '{"media_type":"REELS","upload_type":"resumable","caption":"A local reel"}'
```

Upload bytes to the returned `uri`:

```bash
curl -X POST "$INSTAGRAM_URL/ig-api-upload/v27.0/<CONTAINER_ID>" \
  -H "Authorization: OAuth test" \
  -H "offset: 0" \
  -H "file_size: 11" \
  --data-binary "hello video"
```

Carousels require two to twenty child container ids. Each child must be an image or video created with `is_carousel_item=true`. Reels cannot appear in carousels. Containers expire after 24 hours. Accounts can create 400 containers and publish 50 API posts in a rolling 24 hour period.

## Validation and response behavior

The emulator validates JPEG image URLs, mutually exclusive media URLs, the 2200 character caption limit, story caption restrictions, resumable-upload conflicts, carousel structure and reuse, boolean spellings, and user-tag object shapes.

Errors use Meta Graph-style envelopes with `error.message`, `error.type`, `error.code`, optional `error_subcode`, optional user-facing messages, and `fbtrace_id`. Field lists support comma-separated fields and nested field syntax. Pagination uses opaque cursors and `paging.cursors`.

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
  hashtags:
    - name: emulation
```

Seeded media can set caption, media type and product type, media and thumbnail URLs, timestamp, shortcode, permalink, engagement counters, comment settings, alt text, carousel children, location, tagged and mentioned users, collaborators, audio name, and media-url omission.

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
