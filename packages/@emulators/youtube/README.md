# @emulators/youtube

Local YouTube Data API v3 emulator for tests, CI, and agent workflows.

## Run

```bash
npx emulate --service youtube --port 4022
```

The emulator serves `/youtube/v3` and `/upload/youtube/v3` on one origin. Inspect seeded state, OAuth state, webhooks, and content at `/_youtube`. Reset with `POST /_youtube/reset`.

## Authentication

The emulator supports Google-style OAuth authorization-code and refresh-token flows, PKCE, token revocation, and API keys for public reads.

```bash
curl "http://localhost:4022/o/oauth2/v2/auth?client_id=youtube-local-app.apps.googleusercontent.com&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fapi%2Fauth%2Fcallback%2Fyoutube&response_type=code&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fyoutube&access_type=offline"
```

OAuth responses use Google token response fields. Legacy `/o/oauth2/auth`, `/oauth2/v4/token`, `/oauth2/v3/userinfo`, `/oauth2/v2/userinfo`, `/userinfo/v2/me`, and tokeninfo endpoints support common Google OAuth clients. Data API errors use the Google error envelope with `error.code`, `error.message`, and `error.errors[]` entries containing `domain`, `reason`, and `message`.

## API coverage

Implemented resource families include:

- `channels.list` and `channels.update`
- `videos.list`, `videos.insert`, `videos.update`, `videos.delete`, `videos.rate`, `videos.getRating`, and `videos.reportAbuse`
- multipart/related inserts and resumable uploads with initiation, byte-range probes, and completion
- `playlists` and `playlistItems` list, insert, update, and delete
- `search.list`
- `commentThreads` and `comments`, including replies, editing, moderation, spam marking, and deletion
- `subscriptions` list, insert, and delete
- `thumbnails.set`
- `captions` list, insert, update, delete, and download
- `videoCategories`, `i18nLanguages`, `i18nRegions`, and `videoAbuseReportReasons`
- `activities.list`
- `channelSections` list, insert, update, and delete

Most methods require a valid `part` parameter and validate unsupported parts, exact-one selector rules, ownership, write-body part mismatches, privacy visibility, and OAuth or API-key access.

## Seed config

Configure records through the `youtube` section in `.emulate.yaml`. Supported keys include `users`, `channels`, `videos`, `playlists`, `playlist_items`, `comments`, `subscriptions`, `captions`, `channel_sections`, `oauth_clients`, `api_keys`, and `webhooks`. Channels also accept optional `thumbnail_url` and `banner_url` values.

Unknown bearer tokens are permissive by default so tests can use stable development tokens. Set `youtube.strict_scopes` to `true` to require emulator-issued tokens.
