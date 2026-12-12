# @emulators/tiktok

Local TikTok Open API emulator for development and testing. It implements Login Kit OAuth, access and refresh token rotation, user info, video reads, creator info, direct video and photo posting, Creator Inbox uploads, byte-ranged file upload, publish status, comments, Research API reads, webhooks, field selection, cursors, and TikTok-shaped error envelopes.

## Run

```bash
npm install -D emulate
npx emulate start --service tiktok
```

The default port is `4021`. Login Kit, Open API routes, upload URLs, and the inspector are served from the same local origin:

```text
http://localhost:4021/v2/auth/authorize/
http://localhost:4021/v2/user/info/
http://localhost:4021/v2/post/publish/video/init/
http://localhost:4021/_tiktok
```

Use any non-empty bearer token in permissive mode:

```bash
curl -H "Authorization: Bearer dev-token" \
  "http://localhost:4021/v2/user/info/?fields=open_id,username,display_name"
```

## OAuth flow

1. Open `/v2/auth/authorize/` with `client_key`, `redirect_uri`, `response_type=code`, comma-separated `scope`, optional `state`, and optional PKCE parameters.
2. Choose a seeded local user in the authorization UI.
3. Receive a single-use authorization code, comma-separated scopes, and state at the exact registered redirect URI.
4. POST form fields to `/v2/oauth/token/` with the client credentials, authorization code, matching redirect URI, and optional `code_verifier`.
5. Refresh with `grant_type=refresh_token`. The returned refresh token replaces the old one immediately.
6. Revoke credentials with `/v2/oauth/revoke/`.
7. Create Research API credentials with `grant_type=client_credentials`.

Access tokens expire after two hours. Refresh tokens expire after 180 days. OAuth errors use `error`, `error_description`, and `log_id`.

## API coverage

| Area | Implemented behavior |
| --- | --- |
| User info | Required fields, scope-gated profile and stats visibility |
| Videos | Owned video list and query, field validation, ownership checks, cursor pagination |
| Creator info | Privacy and interaction options for publishing UX |
| Direct posts | Pull-from-URL and file-upload video initialization, photo posts, validation and local object creation |
| Creator Inbox | Pending shares, the local five-item cap, and inbox delivery status |
| Uploads | Video content types, `Content-Length`, ordered byte ranges, chunk validation, byte accounting, expiry |
| Status | Processing, completion, inbox delivery, failure state, and `publicaly_available_post_id` |
| Comments | Comment and reply creation, owned-comment deletion, counters |
| Research | Client credentials, video query, user info, comment and reply listing |
| Webhooks | Publish completion, failure, and inbox delivery events |
| Inspection | Redacted state, OAuth records, webhook deliveries, and reset |

Open API responses use `data` plus an error object with `code`, `message`, and `log_id`. TikTok object IDs are int64-sized decimal strings generated without JavaScript precision loss.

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

Seed references use `username` to connect videos and comments to users. Users, videos, comments, OAuth clients, and webhook subscriptions can use deterministic external IDs. Set `strict_scopes: true` to reject unissued tokens and enforce expiry, revocation, and requested scopes.

## Control and inspection

- `GET /_tiktok` opens the TikTok inspector.
- `GET /_tiktok/content` inspects videos, comments, and publish records.
- `GET /_tiktok/oauth` inspects OAuth clients and redacted token metadata.
- `GET /_tiktok/webhooks` inspects webhook configuration and deliveries.
- `GET /_tiktok/state` returns redacted JSON state.
- `GET /_tiktok/webhook-deliveries` returns delivery records.
- `POST /_tiktok/reset` restores the configured seed and clears runtime objects and tokens.

See the [full TikTok emulator documentation](https://emulate.dev/docs/tiktok).
