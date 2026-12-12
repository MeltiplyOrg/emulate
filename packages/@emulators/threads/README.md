# @emulators/threads

Threads API emulation with local OAuth, app-scoped users, publishing containers, posts, replies, mentions, deletion, search, insights, webhooks, oEmbed, and rate-limit accounting. No request leaves the machine.

Part of [emulate](https://github.com/vercel-labs/emulate), local drop-in replacement services for CI and no-network sandboxes.

## Install

```bash
npm install @emulators/threads
```

Most applications use the `emulate` CLI instead:

```bash
npx emulate --service threads --port 4020
```

The API is served both at the root and under `/v1.0`, matching `https://graph.threads.com/v1.0` routes.

## OAuth

The emulator implements the Threads authorization-code flow:

1. Open `/oauth/authorize?client_id=threads-local-app&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fapi%2Fauth%2Fcallback%2Fthreads&scope=threads_basic,threads_content_publish&response_type=code`.
2. Choose the seeded user. The redirect contains `code`, optional `state`, and the trailing `#_` fragment used by Threads.
3. Exchange the code with form POST `/oauth/access_token` using `client_id`, `client_secret`, `grant_type=authorization_code`, `redirect_uri`, and `code`.
4. Exchange the short-lived token with GET `/access_token?grant_type=th_exchange_token&client_secret=threads-local-secret&access_token=<TOKEN>`.
5. Refresh an eligible long-lived token with GET `/refresh_access_token?grant_type=th_refresh_token&access_token=<TOKEN>`.

Token responses use the documented Threads shapes. The exchange response includes `access_token`, `token_type`, `expires_in`, and `user_id`. App access tokens use `GET /oauth/access_token` with `grant_type=client_credentials` and return `TH|<client_id>|<client_secret>`. `GET /debug_token` returns the documented `data` object.

The seeded OAuth client is:

```text
client_id: threads-local-app
client_secret: threads-local-secret
redirect_uri: http://localhost:3000/api/auth/callback/threads
```

Unknown nonempty bearer tokens are accepted by default so local tests remain easy to write. Set `threads.strict_scopes: true` to reject tokens the emulator did not issue and to enforce expiry, revocation, and requested scopes strictly.

## API coverage

| Area | Routes and behavior |
| --- | --- |
| Profiles | `GET /me` and `GET /{threads-user-id}` with field selection |
| Posts | `GET /{threads-user-id}/threads`, media object reads, chronological ordering, time filters, cursors |
| Publishing | `POST /{threads-user-id}/threads`, `GET /{container-id}`, `POST /{threads-user-id}/threads_publish` |
| Replies | Reply creation through publishing, `/replies`, `/conversation`, approval, hiding, and reply audience metadata |
| Mentions | `GET /{threads-user-id}/mentions` |
| Ghost posts | `GET /{threads-user-id}/ghost_posts` and expiration metadata |
| Reposts | `POST /{threads-media-id}/repost` creates a `REPOST_FACADE` object |
| Deletion | `DELETE /{threads-media-id}` returns `success` and `deleted_id` |
| Search | `GET /keyword_search`, `GET /location_search`, profile discovery through `/profile_lookup` and `/profile_posts` |
| Insights | `GET /{media-id}/insights` and `GET /{threads-user-id}/insights` |
| Embeds | `GET /oembed` returns the documented embed payload |
| Quotas | `GET /{threads-user-id}/threads_publishing_limit` tracks rolling post, reply, delete, and location-search usage |

Publishing supports `TEXT`, `IMAGE`, `VIDEO`, and `CAROUSEL` containers. It validates required media URLs, the 500 UTF-8 byte text limit, topic tags, reply controls, locations, ghost-post constraints, two to twenty carousel children, carousel-item ownership and reuse, boolean spellings, alt-text length, country-code syntax, and attachment object shapes. Repeating a publish request for an already published container returns the original media id rather than publishing twice.

Container status follows the documented lifecycle: `EXPIRED`, `ERROR`, `FINISHED`, `IN_PROGRESS`, and `PUBLISHED`. Containers expire after 24 hours. Set `publish_processing_ms` in seed config to keep new containers in `IN_PROGRESS` briefly.

Responses use Meta Graph-style errors with `error.message`, `error.type`, `error.code`, optional subcodes and user messages, and `fbtrace_id`. Field lists support comma-separated fields and nested field syntax for objects such as `children` and `reposted_post`.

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

Posts can seed media type, media URLs, reply relationships, quote and repost relationships, carousel children, metrics, topics, locations, visibility, spoiler state, alt text, link attachments, and ghost-post state. Numeric external ids can be supplied, but the emulator normally allocates Threads-style numeric id strings without JavaScript integer precision loss.

## Webhooks

Seed `threads.webhooks` with callback URL, verify token, and fields. The control inspector can register subscriptions as well. Publish, reply, moderate, delete, and mention events dispatch local webhook payloads through the shared emulator webhook dispatcher.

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
