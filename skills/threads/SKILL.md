---
name: threads
description: Emulated Threads API for local development and testing. Use when the user needs to test Threads OAuth, profiles, publishing containers, posts, replies, mentions, ghost posts, deletion, keyword or location search, insights, webhooks, oEmbed, or Threads API error behavior without a real Threads app or account. Triggers include "Threads API", "graph.threads.com", "threads_basic", "threads_content_publish", "threads_publish", "media container", "Threads OAuth", or any task needing a local Threads provider.
allowed-tools: Bash(npx emulate:*), Bash(curl:*)
---

# Threads API Emulator

Stateful Threads API emulation with local OAuth, app-scoped users, publishing containers, media objects, replies, mentions, deletion, search, insights, webhooks, oEmbed, and rolling quota accounting. No request leaves the machine.

## Start

Local listeners bind to `127.0.0.1` by default. For access from containers or other machines, pass `--host 0.0.0.0` to the CLI or `hostname: '0.0.0.0'` to `createEmulator`. Configure `--base-url` or `baseUrl` for advertised URLs reachable by those clients.

```bash
# Threads only
npx emulate --service threads

# Zero-config port when all services run
# http://localhost:4018
```

Or programmatically:

```typescript
import { createEmulator } from 'emulate'

const threads = await createEmulator({ service: 'threads', port: 4018 })
// threads.url === 'http://localhost:4018'
```

API routes are available at the root and under `/v1.0`. Point code that would use `https://graph.threads.com/v1.0` at `${threads.url}/v1.0`.

## OAuth

The seeded client is:

```text
client_id: threads-local-app
client_secret: threads-local-secret
redirect_uri: http://localhost:3000/api/auth/callback/threads
```

The authorization flow is:

1. Open `/oauth/authorize?client_id=threads-local-app&redirect_uri=<URLENCODED_CALLBACK>&scope=threads_basic,threads_content_publish&response_type=code`.
2. Choose a seeded user. The redirect contains `code`, optional `state`, and the trailing `#_` fragment used by Threads.
3. Exchange the code with form POST `/oauth/access_token` using `client_id`, `client_secret`, `grant_type=authorization_code`, `redirect_uri`, and `code`.
4. Exchange the short-lived token with GET `/access_token?grant_type=th_exchange_token&client_secret=threads-local-secret&access_token=<TOKEN>`.
5. Refresh an eligible long-lived token with GET `/refresh_access_token?grant_type=th_refresh_token&access_token=<TOKEN>`.

Codes are single use and expire after one hour. Reused or unknown codes return the documented `OAuthException` shape. `GET /oauth/access_token` with `grant_type=client_credentials` returns an app token in the `TH|<client_id>|<client_secret>` format. `GET /debug_token` returns app, user, scope, and expiry metadata.

Unknown nonempty bearer tokens are accepted as the fallback user by default, so simple tests can use `Authorization: Bearer test`. Set `threads.strict_scopes: true` when the test should reject unissued tokens and enforce expiry, revocation, and scopes.

## Endpoints

- `GET /me` and `GET /{threads-user-id}` read profiles with field selection.
- `GET /{threads-user-id}/threads` lists owned posts with `since`, `until`, `limit`, `before`, and `after`.
- `POST /{threads-user-id}/threads` creates `TEXT`, `IMAGE`, `VIDEO`, or `CAROUSEL` containers.
- `GET /{container-id}` reads container status.
- `POST /{threads-user-id}/threads_publish` publishes a container.
- `GET /{media-id}` reads media objects.
- `GET /{threads-user-id}/replies`, `GET /{media-id}/replies`, and `GET /{media-id}/conversation` read replies.
- `POST /{media-id}/manage_reply` hides or unhides replies.
- `POST /{media-id}/manage_pending_reply` approves or ignores pending replies.
- `GET /{threads-user-id}/mentions` reads public mentions.
- `GET /{threads-user-id}/ghost_posts` reads active and archived ghost posts.
- `POST /{media-id}/repost` creates a `REPOST_FACADE` object.
- `DELETE /{media-id}` returns `success` and `deleted_id`.
- `GET /keyword_search` searches public posts.
- `GET /location_search` searches locations.
- `GET /profile_lookup` and `GET /profile_posts` read public high-follower profiles.
- `GET /{media-id}/insights` and `GET /{threads-user-id}/threads_insights` return metrics.
- `GET /oembed` returns embed HTML and provider metadata.
- `GET /{threads-user-id}/threads_publishing_limit` returns rolling quota usage.

## Publishing examples

Create and publish a text post:

```bash
curl -X POST "$THREADS_URL/v1.0/me/threads" \
  -H "Authorization: Bearer test" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "media_type=TEXT&text=Hello+from+the+local+Threads+emulator"
```

Use the returned id as `creation_id`:

```bash
curl -X POST "$THREADS_URL/v1.0/me/threads_publish" \
  -H "Authorization: Bearer test" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "creation_id=<CONTAINER_ID>"
```

Text posts accept `auto_publish_text=true`. Carousels require two to twenty child container ids and each child must be an image or video created with `is_carousel_item=true`. Repeating a publish request for an already published container returns the original media id rather than publishing twice.

Containers use `EXPIRED`, `ERROR`, `FINISHED`, `IN_PROGRESS`, and `PUBLISHED` statuses. They expire after 24 hours. Set `publish_processing_ms` in seed config to keep new containers in `IN_PROGRESS` briefly.

## Validation and response behavior

The emulator validates required media URLs, the 500 UTF-8 byte text limit, topic tags, reply controls, locations, ghost-post constraints, carousel structure and reuse, boolean spellings, alt-text length, country-code syntax, and attachment object shapes.

Errors use Meta Graph-style envelopes with `error.message`, `error.type`, `error.code`, optional `error_subcode`, optional user-facing messages, and `fbtrace_id`. Field lists support comma-separated fields and nested field syntax. Pagination uses opaque cursors and `paging.cursors`.

## Seed config

```yaml
threads:
  strict_scopes: false
  publish_processing_ms: 0
  oauth_clients:
    - client_id: threads-local-app
      client_secret: threads-local-secret
      name: Local Threads App
      redirect_uris:
        - http://localhost:3000/api/auth/callback/threads
  users:
    - username: threadsapitestuser
      name: Threads API Test User
      biography: Local test profile
  posts:
    - username: threadsapitestuser
      text: Hello from the local Threads emulator.
      timestamp: 2026-01-01T12:00:00.000Z
  locations:
    - name: Ho Chi Minh City
      address: Ho Chi Minh City, Vietnam
      latitude: 10.8231
      longitude: 106.6297
```

Posts can seed media type, media URLs, reply relationships, quote and repost relationships, carousel children, metrics, topics, locations, visibility, spoiler state, alt text, link attachments, and ghost-post state.

## Control and inspection

- `GET /_threads` opens the Threads inspector.
- `GET /_threads/media` inspects media objects.
- `GET /_threads/oauth` inspects OAuth clients, codes, and redacted token metadata.
- `GET /_threads/webhooks` inspects webhook configuration.
- `GET /_threads/state` returns redacted JSON state.
- `GET /_threads/webhook-deliveries` returns delivery records.
- `POST /_threads/reset` restores the configured seed and clears tokens, quota events, and runtime objects.

## Limits

The emulator does not download or transcode media, contact Threads, enforce real audience relationships, display real ads or recommendations, or replicate Meta account review and app-review behavior. Attachment URLs are validated syntactically but are not fetched. Metrics are deterministic local counters rather than measurements of real distribution.
