---
name: youtube
description: Emulated YouTube Data API v3 and YouTube Analytics API for local development and testing. Use when the user needs to test Google OAuth for YouTube, YouTube API keys, channels, videos, video statistics reports, resumable uploads, live broadcasts, live streams, playlists, playlist items, search, comment threads, comments, subscriptions, thumbnails, captions, taxonomy, activities, channel sections, webhooks, pagination, or Google-shaped error behavior without a real Google Cloud project or YouTube channel. Triggers include "YouTube Data API", "youtube.googleapis.com", "videos.insert", "resumable upload", "part=snippet", "commentThreads", or any task needing a local YouTube provider.
allowed-tools: Bash(npx emulate:*), Bash(curl:*)
---

# YouTube Data API Emulator

Stateful YouTube Data API v3 and YouTube Analytics emulation with Google-style OAuth, API keys, channels, videos, video statistics reports, resumable uploads, live broadcasts and streams, playlists, playlist items, search, comments, subscriptions, thumbnails, captions, taxonomy, activities, channel sections, validation, webhooks, and page-token pagination. No request leaves the machine.

## Start

Local listeners bind to `127.0.0.1` by default. For access from containers or other machines, pass `--host 0.0.0.0` to the CLI or `hostname: '0.0.0.0'` to `createEmulator`. Configure `--base-url` or `baseUrl` for advertised URLs reachable by those clients.

```bash
# YouTube only
npx emulate --service youtube

# Zero-config port when all services run
# http://localhost:4022
```

Or programmatically:

```typescript
import { createEmulator } from "emulate";

const youtube = await createEmulator({ service: "youtube", port: 4022 });
// youtube.url === 'http://localhost:4022'
```

Point code that would use `https://www.googleapis.com/youtube/v3` or `https://youtube.googleapis.com/youtube/v3`, the matching upload path families, or `https://youtubeanalytics.googleapis.com/v2/reports` at `${youtube.url}/youtube/v3`, `${youtube.url}/upload/youtube/v3`, or `${youtube.url}/v2/reports`. Point OAuth clients at `${youtube.url}/o/oauth2/v2/auth`, `${youtube.url}/oauth2/token`, and `${youtube.url}/oauth2/revoke`.

## OAuth and API keys

The seeded OAuth client is:

```text
client_id: youtube-local-app.apps.googleusercontent.com
client_secret: youtube-local-secret
redirect_uri: http://localhost:3000/api/auth/callback/youtube
```

The seeded API key is `youtube-local-api-key`.

The authorization flow is:

1. Open `/o/oauth2/v2/auth` with `client_id`, exact `redirect_uri`, `response_type=code`, space-separated `scope`, optional `state`, optional `access_type=offline`, and optional PKCE fields.
2. Choose a seeded user. The redirect contains a single-use `code`, the granted space-separated `scope`, and optional `state`.
3. POST form fields to `/oauth2/token` with `grant_type=authorization_code`, `client_id`, `client_secret`, the exact `redirect_uri`, and `code`.
4. Use `code_verifier` when the authorization request used PKCE.
5. Refresh with `grant_type=refresh_token`. Refresh tokens remain valid across uses, and refresh-grant responses omit `refresh_token`, matching Google OAuth behavior.
6. Revoke access or refresh credentials with `POST /oauth2/revoke` and a form or query `token` field.

Access tokens expire after one hour. Token responses contain `access_token`, `expires_in`, `refresh_token`, space-separated `scope`, and `token_type: Bearer`.

Unknown nonempty bearer tokens are accepted as the fallback user by default, so simple tests can use `Authorization: Bearer test`. Set `youtube.strict_scopes: true` when the test should reject unissued tokens and enforce expiry, revocation, and scopes. API keys passed as `key` work for public reads only. OAuth is required for `mine` filters and writes.

Useful scopes are:

```text
https://www.googleapis.com/auth/youtube
https://www.googleapis.com/auth/youtube.readonly
https://www.googleapis.com/auth/youtube.upload
https://www.googleapis.com/auth/youtube.force-ssl
https://www.googleapis.com/auth/youtubepartner
https://www.googleapis.com/auth/yt-analytics.readonly
```

## Endpoints

- `GET /youtube/v3/channels` and `PUT /youtube/v3/channels` read and update channels. List selectors enforce exactly one of `forHandle`, `forUsername`, `id`, `managedByMe`, or `mine`.
- `GET /youtube/v3/videos`, `POST /youtube/v3/videos`, `PUT /youtube/v3/videos`, and `DELETE /youtube/v3/videos` read and mutate videos. List selectors enforce exactly one of `id`, `chart`, or `myRating`.
- `POST /youtube/v3/videos/rate`, `GET /youtube/v3/videos/getRating`, and `POST /youtube/v3/videos/reportAbuse` model user feedback and abuse reports.
- `POST /upload/youtube/v3/videos?uploadType=multipart` accepts multipart/related metadata plus media inserts.
- `POST /upload/youtube/v3/videos?uploadType=resumable` starts a resumable upload. `PUT` to the returned `Location` uploads byte ranges or probes status. A probe omits `Range` until bytes arrive.
- `GET`, `POST`, `PUT`, and `DELETE /youtube/v3/liveBroadcasts` manage broadcasts. `POST /youtube/v3/liveBroadcasts/bind` binds a stream, and `POST /youtube/v3/liveBroadcasts/transition` moves a bound broadcast to `testing`, `live`, or `complete` when its current lifecycle permits the transition.
- `GET`, `POST`, `PUT`, and `DELETE /youtube/v3/liveStreams` manage streams and expose RTMP ingestion metadata. New streams are active because the emulator does not ingest RTMP bytes. Binding an active stream to a broadcast with `enableAutoStart` starts that broadcast immediately.
- `GET`, `POST`, `PUT`, and `DELETE /youtube/v3/playlists` manage playlists.
- `GET`, `POST`, `PUT`, and `DELETE /youtube/v3/playlistItems` manage playlist membership and positions.
- `GET /youtube/v3/search` searches local public channels, videos, and playlists.
- `GET` and `POST /youtube/v3/commentThreads` list and create top-level comment threads.
- `GET`, `POST`, `PUT`, and `DELETE /youtube/v3/comments` manage comments and replies.
- `POST /youtube/v3/comments/markAsSpam` and `POST /youtube/v3/comments/setModerationStatus` moderate comments on owned channels.
- `GET`, `POST`, and `DELETE /youtube/v3/subscriptions` manage subscriptions and subscriber counts.
- `POST /youtube/v3/thumbnails/set` uploads a thumbnail body for an owned video.
- `GET`, `POST`, `PUT`, and `DELETE /youtube/v3/captions` manage caption tracks. `GET /youtube/v3/captions/:id` downloads WebVTT content.
- `GET /youtube/v3/videoCategories`, `/youtube/v3/i18nLanguages`, `/youtube/v3/i18nRegions`, and `/youtube/v3/videoAbuseReportReasons` read taxonomy.
- `GET /youtube/v3/activities` reads upload and playlist activity for channels, the authenticated channel, or the subscription-home feed.
- `GET`, `POST`, `PUT`, and `DELETE /youtube/v3/channelSections` manage channel sections and referenced playlists or channels.
- `GET /v2/reports` returns YouTube Analytics result tables for the authenticated channel. It requires `ids`, `startDate`, `endDate`, and `metrics`; supports `filters=video==<VIDEO_ID>` and optional `video` or `day` dimensions; and reports stored views, likes, comments, and shares. Lifetime counters are attributed to each video publication date for `day` rows.

## Examples

Read a video with an API key:

```bash
curl "$YOUTUBE_URL/youtube/v3/videos?part=snippet,contentDetails,statistics&id=seedvideo01&key=youtube-local-api-key"
```

Read the authenticated channel:

```bash
curl "$YOUTUBE_URL/youtube/v3/channels?part=snippet,contentDetails,statistics&mine=true" \
  -H "Authorization: Bearer <ACCESS_TOKEN>"
```

Create a playlist:

```bash
curl -X POST "$YOUTUBE_URL/youtube/v3/playlists?part=snippet,status,contentDetails" \
  -H "Authorization: Bearer <ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "snippet": {
      "title": "Local test playlist",
      "description": "Created against the emulator"
    },
    "status": {
      "privacyStatus": "private"
    }
  }'
```

Start a resumable upload:

```bash
curl -X POST "$YOUTUBE_URL/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status" \
  -H "Authorization: Bearer <ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "snippet": {
      "title": "A local uploaded video",
      "description": "Uploaded in chunks",
      "categoryId": "22"
    },
    "status": {
      "privacyStatus": "private"
    }
  }' \
  -i
```

Use the `Location` response header as the upload URL. Direct local initiation returns Google's canonical opaque session URI, `https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=<SESSION>`, so provider clients can validate and rewrite it like a real upload URI. Probe progress with an empty body and `Content-Range: bytes */<TOTAL>`; unfinished uploads return 308 with a `Range` header. Upload chunks in order with `Content-Range: bytes <FIRST>-<LAST>/<TOTAL>`. The final chunk returns 201 and the created `youtube#video` resource.

Create a live broadcast, stream, and binding in the same order used by applications with an external encoder:

```bash
curl -X POST "$YOUTUBE_URL/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails" \
  -H "Authorization: Bearer <ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"snippet":{"title":"Local live event","scheduledStartTime":"2027-01-01T12:00:00.000Z"},"status":{"privacyStatus":"unlisted"},"contentDetails":{"enableAutoStart":true,"monitorStream":{"enableMonitorStream":false}}}'

curl -X POST "$YOUTUBE_URL/youtube/v3/liveStreams?part=snippet,cdn,status,contentDetails" \
  -H "Authorization: Bearer <ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"snippet":{"title":"Local live event"},"cdn":{"ingestionType":"rtmp","resolution":"variable","frameRate":"variable"},"contentDetails":{"isReusable":false}}'

curl -X POST "$YOUTUBE_URL/youtube/v3/liveBroadcasts/bind?id=<BROADCAST_ID>&streamId=<STREAM_ID>&part=id,contentDetails,status" \
  -H "Authorization: Bearer <ACCESS_TOKEN>"
```

Read the stream with `part=cdn` to obtain `cdn.ingestionInfo.rtmpsIngestionAddress` and `streamName`. End a live broadcast with `POST /youtube/v3/liveBroadcasts/transition?broadcastStatus=complete&id=<BROADCAST_ID>&part=id,status`.

Read lifetime statistics for one video through YouTube Analytics:

```bash
curl "$YOUTUBE_URL/v2/reports?ids=channel==<CHANNEL_ID>&startDate=2005-02-14&endDate=<YYYY-MM-DD>&metrics=views,likes,comments,shares&filters=video==<VIDEO_ID>" \
  -H "Authorization: Bearer <ACCESS_TOKEN>"
```

## Validation and response behavior

Nearly every method requires `part`. Unsupported parts return `invalidPart`. Write requests reject structured body parts that are missing from the query `part` parameter with `partNotWritable`. The emulator validates exact redirect URIs, PKCE, single-use authorization codes, refresh-token reuse, revocation, OAuth scope authorization, API-key read access, exact-one selector rules, resource ownership, privacy visibility, duplicate playlist items, duplicate and self subscriptions, upload byte order, and referenced channel-section resources.

List responses use `kind: youtube#<resource>ListResponse`, `etag`, `items`, `pageInfo`, and `nextPageToken` or `prevPageToken` when applicable. Errors use the Google envelope:

```json
{
  "error": {
    "code": 400,
    "message": "The request specifies an invalid part: contentOwnerDetails.",
    "errors": [
      {
        "domain": "youtube.parameter",
        "reason": "invalidPart",
        "message": "The request specifies an invalid part: contentOwnerDetails.",
        "location": "part",
        "locationType": "parameter"
      }
    ]
  }
}
```

## Seed config

```yaml
youtube:
  strict_scopes: false
  oauth_clients:
    - client_id: youtube-local-app.apps.googleusercontent.com
      client_secret: youtube-local-secret
      name: Local YouTube App
      redirect_uris:
        - http://localhost:3000/api/auth/callback/youtube
  api_keys:
    - key: youtube-local-api-key
      name: Local API key
  users:
    - email: youtubeapitestuser@example.com
      name: YouTube API Test User
  channels:
    - owner: youtubeapitestuser@example.com
      title: Emulate Dev Channel
      handle: emulatedev
      thumbnail_url: https://example.com/channel.jpg
  videos:
    - channel: Emulate Dev Channel
      title: Hello from the local YouTube emulator.
      description: A seeded video for local integration tests.
```

Supported seed keys are `users`, `channels`, `videos`, `playlists`, `playlist_items`, `comments`, `subscriptions`, `captions`, `channel_sections`, `oauth_clients`, `api_keys`, `webhooks`, and `strict_scopes`. Channels also accept optional `thumbnail_url` and `banner_url` values. Seeded videos accept optional `view_count`, `like_count`, `comment_count`, and `share_count` values used by YouTube Analytics. Seed references use titles, handles, channel IDs, email addresses, or explicit IDs depending on the object.

## Webhooks

Seed `youtube.webhooks` with callback URL, events, secret, and active state. Video upload completion, playlist creation, and comment creation dispatch local webhook deliveries.

## Control and inspection

- `GET /_youtube` opens the YouTube inspector.
- `GET /_youtube/content` inspects channels, videos, and comments.
- `GET /_youtube/oauth` inspects OAuth clients and redacted token metadata.
- `GET /_youtube/webhooks` inspects webhook configuration and deliveries.
- `GET /_youtube/state` returns redacted JSON state.
- `GET /_youtube/webhook-deliveries` returns delivery records.
- `POST /_youtube/reset` restores the configured seed and clears tokens, upload sessions, and runtime objects.

## Limits

The emulator models API behavior rather than YouTube's internal media pipeline. It does not transcode media, inspect video bytes, enforce quota costs, scan copyright, calculate production ranking, or reproduce global rate limiting. Thumbnail and caption uploads validate presence and ownership but do not parse media or subtitle syntax. The OAuth UI is a local test double, not a Google account.
