---
name: facebook
description: Emulated Facebook Graph API for local development and testing. Use when the user needs to test Facebook Login OAuth, user and Page access tokens, Pages, feed publishing, photos, videos, Reels, stories, live videos, video A/B tests, comments, mention replies, likes, Page settings, roles, ratings, blocked users, post and video insights, Page search, webhooks, pagination, or Meta Graph error behavior without a real Facebook app, user, or Page. Triggers include "Facebook Graph API", "graph.facebook.com", "Facebook Login", "pages_manage_posts", "Page access token", "subscribed_apps", or any task needing a local Facebook provider.
allowed-tools: Bash(npx emulate:*), Bash(curl:*)
---

# Facebook Graph API Emulator

Stateful Facebook Graph API emulation with local Login OAuth, user and Page tokens, public profiles, Pages, publishing, media objects, Reels, stories, live videos, video A/B tests, comments and mention replies, likes, Page administration, deterministic post and video insights, Page search, webhooks, field selection, and cursor pagination. No request leaves the machine.

## Start

Local listeners bind to `127.0.0.1` by default. For access from containers or other machines, pass `--host 0.0.0.0` to the CLI or `hostname: '0.0.0.0'` to `createEmulator`. Configure `--base-url` or `baseUrl` for advertised URLs reachable by those clients.

```bash
# Facebook only
npx emulate --service facebook

# Zero-config port when all services run
# http://localhost:4020
```

Or programmatically:

```typescript
import { createEmulator } from 'emulate'

const facebook = await createEmulator({ service: 'facebook', port: 4020 })
// facebook.url === 'http://localhost:4020'
```

Graph routes are available at the root and under version prefixes from `/v21.0` through `/v27.0`. Point code that would use `https://graph.facebook.com/v27.0` at `${facebook.url}/v27.0`. Point Facebook Login dialog URLs that would use `https://www.facebook.com/v27.0/dialog/oauth` at `${facebook.url}/v27.0/dialog/oauth`.

## OAuth

The seeded client is:

```text
client_id: facebook-local-app
client_secret: facebook-local-secret
redirect_uri: http://localhost:3000/api/auth/callback/facebook
```

The authorization flow is:

1. Open `/v27.0/dialog/oauth?client_id=facebook-local-app&redirect_uri=<URLENCODED_CALLBACK>&scope=public_profile,email,pages_show_list,pages_manage_posts&response_type=code`.
2. Choose a seeded user. The redirect contains a single-use `code` and optional `state`.
3. Exchange the code with GET or form POST `/v27.0/oauth/access_token` using `client_id`, `client_secret`, `redirect_uri`, and `code`.
4. Exchange a short-lived token with `grant_type=fb_exchange_token` for a token that expires in 60 days.
5. Read `/v27.0/me/accounts` for Page access tokens, categories, and task lists.
6. Inspect token metadata with `/v27.0/debug_token`.

The dialog supports `code`, `token`, `code token`, and `granted_scopes` response combinations. Token responses use the URL fragment. Cancellation redirects with `error_reason=user_denied`, `error=access_denied`, and the documented description. Codes expire after one hour.

`GET /v27.0/oauth/access_token?grant_type=client_credentials&client_id=<ID>&client_secret=<SECRET>` returns the documented app token form, `{app-id}|{app-secret}`. `/v27.0/oauth/client_code` implements the long-lived-token client-code flow and preserves `machine_id` when the code is redeemed.

Unknown nonempty bearer tokens are accepted as the fallback user by default, so simple tests can use `Authorization: Bearer test`. Set `facebook.strict_scopes: true` when the test should reject unissued tokens and enforce expiry and scopes.

## Endpoints

- `GET /me` and `GET /{user-id}` read public-profile fields.
- `GET /{user-id}/picture`, `/permissions`, `/accounts`, `/feed`, `/posts`, `/photos`, `/videos`, `/albums`, and `/likes` read user edges.
- `GET /{page-id}` reads Page details.
- `GET /{page-id}/feed`, `/posts`, `/published_posts`, `/visitor_posts`, `/photos`, `/videos`, `/albums`, `/tagged`, `/settings`, `/roles`, `/ratings`, and `/blocked` read Page edges.
- `POST /{page-id}/feed` and `POST /{user-id}/feed` create feed posts.
- `POST /{owner-id}/photos` and `POST /{owner-id}/videos` create media objects and linked feed posts, including unpublished staged photos, crossposted videos, and slideshow videos.
- `GET` and `POST /{page-id}/video_reels` list and publish Reels.
- `POST /{page-id}/live_videos`, `/{page-id}/photo_stories`, `/{page-id}/video_stories`, and `/{page-id}/ab_tests` create live broadcasts, stories, and video experiments. `POST /video-upload/{version}/{video-id}` completes Reel and video-story uploads with a remote `file_url` header or binary bytes with `offset` and `file_size` headers.
- `GET /{page-id}/stories` reads published story rows keyed by `media_id` and `post_id`.
- `GET`, `POST`, and `DELETE /{post-id}` read, update, and delete posts within the permissions the emulator models.
- `GET` and `POST /{object-id}/comments` read and create comments on posts, photos, videos, albums, and comments.
- `POST /{post-or-comment-id}` with a message containing `@[id]` creates a mention reply and returns `{ "id": "comment_id" }`.
- `POST` and `DELETE /{object-id}/likes` like and unlike supported objects.
- `GET /{object-id}/likes?summary=true` returns actor listings and total counts.
- `GET /{page-id}/insights`, `GET /{post-id}/insights`, `GET /{video-id}/video_insights`, `GET /{ig-user-id}/insights`, and `GET /{instagram-media-id}/insights` return deterministic metrics.
- `POST /{ig-user-id}/media` and `POST /{ig-user-id}/media_publish` create and publish media for a linked Instagram professional account.
- `GET /search?type=page&q=<QUERY>` searches seeded Pages.
- `GET`, `POST`, and `DELETE /{page-id}/subscribed_apps` manage local Page app installation for webhooks.

## Publishing examples

Create a Page post with a Page access token from `/me/accounts`:

```bash
curl -X POST "$FACEBOOK_URL/v27.0/<PAGE_ID>/feed" \
  -H "Authorization: Bearer <PAGE_ACCESS_TOKEN>" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "message=Hello+from+the+local+Facebook+emulator"
```

Create an unpublished scheduled post:

```bash
curl -X POST "$FACEBOOK_URL/v27.0/<PAGE_ID>/feed" \
  -H "Authorization: Bearer <PAGE_ACCESS_TOKEN>" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "message=Scheduled+locally&published=false&scheduled_publish_time=%2B2%20hours"
```

Create a photo and its linked feed post:

```bash
curl -X POST "$FACEBOOK_URL/v27.0/<PAGE_ID>/photos" \
  -H "Authorization: Bearer <PAGE_ACCESS_TOKEN>" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "url=https%3A%2F%2Fexample.com%2Fphoto.jpg&caption=A+local+photo"
```

Page posts require a message, link, or attached media. Feed publishing accepts `attached_media`, `child_attachments`, and `multi_share_optimized`; attached photos must already exist as unpublished Page photos. Reel finishing accepts `PUBLISHED`, `DRAFT`, and `SCHEDULED` video states. Consecutive duplicate Page posts return Graph error code `506`. When `published=false` includes `scheduled_publish_time`, the schedule must be between 10 minutes and 30 days in the future. Numeric UNIX timestamps, ISO timestamps, `tomorrow`, and relative strings such as `+2 weeks` are accepted.

## Validation and response behavior

The emulator validates exact redirect URIs, supported response types and scopes, single-use authorization codes, token expiry, Page tasks, post ownership by OAuth client, scheduled publish windows, duplicate consecutive Page posts, HTTP and HTTPS media URLs, boolean spellings, unknown fields, and unsupported edges.

Errors use Meta Graph-style envelopes with `error.message`, `error.type`, `error.code`, optional `error_subcode`, optional user-facing fields, and `fbtrace_id`. Missing tokens return code `104`; invalid or expired tokens return code `190` with subcode `467`; unknown fields and invalid parameters return code `100`. Field lists support comma-separated fields and nested syntax. Pagination uses opaque cursors and `paging.cursors`.

## Seed config

```yaml
facebook:
  strict_scopes: false
  oauth_clients:
    - client_id: facebook-local-app
      client_secret: facebook-local-secret
      name: Local Facebook App
      redirect_uris:
        - http://localhost:3000/api/auth/callback/facebook
  users:
    - id: "102245991210130"
      key: facebookapitestuser
      first_name: Facebook
      last_name: User
      name: Facebook API Test User
      email: facebookapitestuser@example.com
  pages:
    - id: "1353269864728879"
      name: Emulate Dev Page
      category: Software
      instagram_business_account:
        instagram_id: "17841405309211844"
        username: instagramapitestuser
        name: Instagram API Test User
        profile_picture_url: https://example.com/instagram.jpg
      roles:
        - username: facebookapitestuser
          tasks: [ADVERTISE, ANALYZE, CREATE_CONTENT, MANAGE, MANAGE_LEADS, MESSAGING, MODERATE, VIEW_MONETIZATION_INSIGHTS]
  posts:
    - page: Emulate Dev Page
      message: Hello from the local Facebook emulator.
```

Pages can link one Instagram professional account through `instagram_business_account`; linked accounts appear in `/me/accounts`, support `/media` and `/media_publish`, and return deterministic account and media insights.

Seed references use `username` as the stable key for a configured user because Facebook people do not have public usernames. The `key` field controls that reference; when omitted, it is derived from the email address or name. Pages, posts, photos, videos, albums, comments, reviews, OAuth clients, and webhook subscriptions can use deterministic external IDs. Seeded videos accept optional `video_kind`, `view_count`, and `share_count` values.

## Webhooks

Seed `facebook.webhooks` with callback URL, events, secret, and active state. Install the local app on a Page with `POST /{page-id}/subscribed_apps?subscribed_fields=feed`. Post, photo, video, and comment creation then dispatches Page-shaped webhook payloads with `object=page`, `entry[].changes[].field=feed`, and the documented post or comment value fields. Secrets use the shared `X-Hub-Signature-256` signing behavior.

## Control and inspection

- `GET /_facebook` opens the Facebook inspector.
- `GET /_facebook/graph` inspects Pages, posts, media, and comments.
- `GET /_facebook/oauth` inspects OAuth clients, codes, and redacted token metadata.
- `GET /_facebook/webhooks` inspects webhook configuration and deliveries.
- `GET /_facebook/state` returns redacted JSON state.
- `GET /_facebook/webhook-deliveries` returns delivery records.
- `POST /_facebook/reset` restores the configured seed and clears tokens, runtime objects, blocked-user state, and Page app installations.

## Limits

The emulator models API behavior rather than Facebook's internal systems. It does not enforce app review, Business Manager ownership, real privacy graph visibility, or production rate-limit scoring. User IDs are stable seeded IDs rather than separate app-scoped IDs for each OAuth client. Nested field expansion accepts nested syntax but does not apply every nested modifier exactly. Insights are deterministic counters rather than sampled analytics. Marketing API objects, ads, Messenger conversations, live video production, events, groups, and commerce surfaces are not currently emulated.
