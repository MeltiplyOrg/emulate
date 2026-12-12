---
name: tiktok
description: Emulated TikTok Open API for local development and testing. Use when the user needs to test TikTok Login Kit OAuth, access and refresh token rotation, user info, video list and query, creator info, direct video or photo posting, Creator Inbox uploads, byte-ranged upload URLs, publish status, comments, Research API reads, webhooks, pagination, or TikTok error behavior without a real TikTok developer app or account. Triggers include "TikTok Open API", "open.tiktokapis.com", "TikTok Login Kit", "video.publish", "video.upload", "Creator Inbox", "publish_id", or any task needing a local TikTok provider.
allowed-tools: Bash(npx emulate:*), Bash(curl:*)
---

# TikTok Open API Emulator

Stateful TikTok Open API emulation with Login Kit OAuth, rotating credentials, user info, video reads, creator info, direct video and photo posts, Creator Inbox drafts, byte-ranged uploads, publish status, comments, Research API reads, webhooks, field selection, and cursor pagination. No request leaves the machine.

## Start

Local listeners bind to `127.0.0.1` by default. For access from containers or other machines, pass `--host 0.0.0.0` to the CLI or `hostname: '0.0.0.0'` to `createEmulator`. Configure `--base-url` or `baseUrl` for advertised URLs reachable by those clients.

```bash
# TikTok only
npx emulate --service tiktok

# Zero-config port when all services run
# http://localhost:4021
```

Or programmatically:

```typescript
import { createEmulator } from 'emulate'

const tiktok = await createEmulator({ service: 'tiktok', port: 4021 })
// tiktok.url === 'http://localhost:4021'
```

Point code that would use `https://open.tiktokapis.com/v2` or `https://www.tiktok.com/v2` at `${tiktok.url}/v2`. Use the upload URL returned by initialization calls rather than constructing an upload URL manually.

## OAuth

The seeded client is:

```text
client_key: tiktok-local-app
client_secret: tiktok-local-secret
redirect_uri: http://localhost:3000/api/auth/callback/tiktok
```

The authorization flow is:

1. Open `/v2/auth/authorize/?client_key=tiktok-local-app&redirect_uri=<URLENCODED_CALLBACK>&scope=user.info.basic,video.list&response_type=code`.
2. Choose a seeded user. The redirect contains a single-use `code`, comma-separated `scopes`, and optional `state`.
3. POST form fields to `/v2/oauth/token/` with `grant_type=authorization_code`, `client_key`, `client_secret`, the exact `redirect_uri`, and `code`.
4. Use `code_verifier` when the authorization request used PKCE.
5. Refresh with `grant_type=refresh_token`. Refresh tokens rotate, and the replaced pair stops working immediately.
6. Revoke credentials with `POST /v2/oauth/revoke/`.
7. Use `grant_type=client_credentials` to create a Research API token with the `clt.` prefix.

Access tokens expire after two hours. Refresh tokens expire after 180 days. User token responses include `access_token`, `expires_in`, `refresh_token`, `refresh_expires_in`, `open_id`, comma-separated `scope`, and `token_type: Bearer`.

Unknown nonempty bearer tokens are accepted as the fallback user by default, so simple tests can use `Authorization: Bearer test`. Set `tiktok.strict_scopes: true` when the test should reject unissued tokens and enforce expiry, revocation, and scopes.

## Endpoints

- `GET` and `POST /v2/user/info/` read the authorized user with required comma-separated `fields` and scope-gated visibility.
- `POST /v2/video/list/` lists owned videos with `cursor` in milliseconds and `max_count` up to 20.
- `POST /v2/video/query/` reads up to 20 owned videos from `filters.video_ids`.
- `POST /v2/post/publish/creator_info/query/` returns creator privacy and interaction options.
- `POST /v2/post/publish/video/init/` initializes direct or Creator Inbox video posts.
- `POST /v2/post/publish/content/init/` initializes photo posts with one to 35 image URLs.
- `POST /v2/post/publish/inbox/video/init/` initializes Creator Inbox video drafts.
- `PUT` to the returned upload URL uploads video chunks using `Content-Length` and `Content-Range`.
- `POST /v2/post/publish/status/fetch/` returns lifecycle state, byte accounting, failure metadata, and `publicaly_available_post_id`.
- `POST /v2/comment/publish/` creates comments and replies.
- `POST /v2/comment/delete/` deletes comments owned by the authorized user.
- `POST /v2/research/video/query/` queries public seeded videos with Research API client credentials.
- `POST /v2/research/video/comment/list/` lists comments or replies with Research API client credentials.
- `POST /v2/research/user/info/` reads public user fields with Research API client credentials.

## Publishing examples

Initialize a direct pull-from-URL post:

```bash
curl -X POST "$TIKTOK_URL/v2/post/publish/video/init/" \
  -H "Authorization: Bearer <ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "post_info": {
      "title": "Hello from the local TikTok emulator",
      "privacy_level": "SELF_ONLY",
      "disable_comment": false
    },
    "source_info": {
      "source": "PULL_FROM_URL",
      "video_url": "https://example.com/video.mp4"
    }
  }'
```

Initialize a file upload:

```bash
curl -X POST "$TIKTOK_URL/v2/post/publish/video/init/" \
  -H "Authorization: Bearer <ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "post_info": {
      "title": "A local uploaded video",
      "privacy_level": "SELF_ONLY"
    },
    "source_info": {
      "source": "FILE_UPLOAD",
      "video_size": 5242880,
      "chunk_size": 5242880,
      "total_chunk_count": 1
    }
  }'
```

Upload the initialized chunk to the returned `upload_url`:

```bash
curl -X PUT "<UPLOAD_URL>" \
  -H "Authorization: Bearer <ACCESS_TOKEN>" \
  -H "Content-Type: video/mp4" \
  -H "Content-Length: 5242880" \
  -H "Content-Range: bytes 0-5242879/5242880" \
  --data-binary @video.mp4
```

Chunks must be sent in byte order and cannot overlap. Upload URLs expire after 24 hours. Completed direct posts appear in `/v2/video/list/`; inbox uploads move to `SEND_TO_USER_INBOX` without creating public posts.

## Validation and response behavior

The emulator validates exact redirect URIs, supported scopes, PKCE verification, single-use authorization codes, token expiry, refresh rotation, revocation, required `fields`, media privacy, interaction booleans, unaudited-client privacy, upload source requirements, chunk size and order, publish-ID ownership, comment ownership, and Research API token type.

Open API responses use `{ "data": ..., "error": { "code": "ok", "message": "", "log_id": "..." } }`. Error responses use codes such as `invalid_param`, `access_token_invalid`, `scope_not_authorized`, `invalid_publish_id`, and `token_not_authorized_for_specified_publish_id`. OAuth errors use `error`, `error_description`, and `log_id`. TikTok object IDs are int64-sized decimal strings generated without JavaScript precision loss.

## Seed config

```yaml
tiktok:
  strict_scopes: false
  publish_processing_ms: 0
  oauth_clients:
    - client_key: tiktok-local-app
      client_secret: tiktok-local-secret
      name: Local TikTok App
      redirect_uris:
        - http://localhost:3000/api/auth/callback/tiktok
  users:
    - username: tiktokapitestuser
      display_name: TikTok API Test User
      bio_description: Local test profile
  videos:
    - username: tiktokapitestuser
      title: Hello from the local TikTok emulator.
      video_description: Hello from the local TikTok emulator. #emulation
```

Seed references use `username` to connect videos and comments to users. Users can define `open_id`, `union_id`, profile fields, and counters. Videos can define external `id`, timestamps, metadata, engagement counts, privacy, and media type. OAuth clients and webhook subscriptions can use deterministic local credentials.

`publish_processing_ms` keeps pull-from-URL publishes in a processing state for the specified number of milliseconds. `strict_scopes` rejects tokens the emulator did not issue and enforces expiry, revocation, and requested scopes.

## Webhooks

Seed `tiktok.webhooks` with callback URL, events, secret, and active state. Completed, failed, and inbox-delivered publishes dispatch `post.publish.complete`, `post.publish.failed`, and `post.publish.inbox_delivered` payloads with the client key, user open ID, publish ID, creation time, post type, and publish type.

## Control and inspection

- `GET /_tiktok` opens the TikTok inspector.
- `GET /_tiktok/content` inspects videos, comments, and publish records.
- `GET /_tiktok/oauth` inspects OAuth clients and redacted token metadata.
- `GET /_tiktok/webhooks` inspects webhook configuration and deliveries.
- `GET /_tiktok/state` returns redacted JSON state.
- `GET /_tiktok/webhook-deliveries` returns delivery records.
- `POST /_tiktok/reset` restores the configured seed and clears tokens, publish records, and runtime objects.

## Limits

The emulator models API behavior rather than TikTok's internal media pipeline. It does not download or transcode media, detect spam, enforce active-user caps, audit URL ownership, or apply production rate-limit scoring. Creator-info availability is deterministic. Comment writing is a functional local subset because the developer-lane API is write-only. Research query operators cover documented high-value fields and do not reproduce production ranking or indexing.
