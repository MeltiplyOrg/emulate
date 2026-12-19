---
name: bluesky
description: Emulated Bluesky AT Protocol and AppView API for local development and testing. Use when the user needs to test Bluesky posting, app-password sessions, AT Protocol repository records, media upload, video jobs, timelines, profiles, follows, likes, reposts, notifications, or social manager integrations without hitting live Bluesky. Triggers include "Bluesky API", "AT Protocol", "atproto", "emulate Bluesky", "bsky.social", "XRPC", "social scheduler Bluesky", or offline Bluesky integration tests.
allowed-tools: Bash(npx emulate:*)
---

# Bluesky AT Protocol Emulator

Stateful Bluesky Personal Data Server and AppView emulation for publishing and social management workloads.

## Start

Local listeners bind to `127.0.0.1` by default. For access from containers or other machines, pass `--host 0.0.0.0` to the CLI or `hostname: '0.0.0.0'` to `createEmulator`.

```bash
# Bluesky only (defaults to http://localhost:4000)
npx emulate --service bluesky

# HTTPS through portless (https://bluesky.emulate.localhost)
npx emulate --service bluesky --portless
```

Default URL: `http://localhost:4019` when all services are started, or `http://localhost:4000` when Bluesky is the only service.

## URL Mapping

| Real Bluesky host                          | Emulator path |
| ------------------------------------------ | ------------- |
| `https://bsky.social/xrpc`                 | `/xrpc`       |
| `https://public.api.bsky.app/xrpc`         | `/xrpc`       |
| `https://video.bsky.app/xrpc`              | `/xrpc`       |

Configure clients with the emulator origin as the PDS service URL. The official `@atproto/api` client accepts `new BskyAgent({ service: emulatorUrl })`. Clients that hardcode production hosts need a proxy, host mapping, or configurable service override.

## Credentials

- Handle: `testuser.bsky.social`
- Password: `bluesky_test_password`
- Seeded bearer token: `bluesky_test_token`
- Second account: `dev.bsky.social` with the same default password

Use `POST /xrpc/com.atproto.server.createSession` for realistic app-password sessions. Access JWTs expire after two hours, refresh tokens rotate, concurrent refresh reuse returns the same next token during the grace period, and `deleteSession` revokes refresh tokens.

## Main Endpoints

- `POST /xrpc/com.atproto.server.createSession`, `refreshSession`, and `deleteSession` - session lifecycle
- `GET /xrpc/com.atproto.server.getSession`, `describeServer`, and `getServiceAuth` - session and service metadata
- `GET /xrpc/com.atproto.identity.resolveHandle` - handle resolution
- `POST /xrpc/com.atproto.repo.createRecord`, `putRecord`, `deleteRecord`, and atomic `applyWrites` batches - repository writes
- `GET /xrpc/com.atproto.repo.getRecord`, `listRecords`, and `describeRepo` - repository reads
- `POST /xrpc/com.atproto.repo.uploadBlob` and `GET /xrpc/com.atproto.sync.getBlob` - media storage
- `GET /xrpc/app.bsky.feed.getPosts`, `getPostThread`, `getAuthorFeed`, `getTimeline`, and `searchPosts` - post reads
- `GET /xrpc/app.bsky.actor.getProfile`, `getProfiles`, `searchActors`, and `getPreferences` - actor reads
- `GET /xrpc/app.bsky.graph.getFollows` and `getFollowers` - graph reads
- `GET /xrpc/app.bsky.notification.listNotifications` and `getUnreadCount` - notifications
- `POST /xrpc/app.bsky.video.uploadVideo` and `GET /xrpc/app.bsky.video.getJobStatus` - video processing

## Behavior Notes

Responses use AT Protocol field names, AT URIs, valid CID encodings, XRPC error envelopes, and repeated array query parameters. Repository writes are limited to the authenticated account. Post validation covers grapheme and byte limits, reply references, language and tag counts, and image, video, and external embed shapes. AppView counts, viewer state, threads, feeds, and notifications derive from repository records.

Video uploads use service-auth JWTs. Jobs complete locally in about one second and return blob references suitable for `app.bsky.embed.video` records.

## Seed Config

```yaml
bluesky:
  users:
    - handle: testuser.bsky.social
      display_name: Test User
      email: testuser@example.com
      password: bluesky_test_password
    - handle: dev.bsky.social
      display_name: Developer
      email: dev@example.com
      password: bluesky_test_password
  tokens:
    - token: bluesky_test_token
      user: testuser.bsky.social
  follows:
    - follower: testuser.bsky.social
      following: dev.bsky.social
  posts:
    - author: dev.bsky.social
      text: Hello from the local Bluesky emulator.
```

## Limits

Account creation, PLC mutation, federation, firehose sync, OAuth provider flows, direct messages, moderation administration, feed generator hosting, labeler services, spaces, and recommendation backends are not implemented. Unsupported `/xrpc` routes return `XRPCNotSupported` in the standard XRPC error envelope.
