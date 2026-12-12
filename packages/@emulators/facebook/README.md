# @emulators/facebook

Local Facebook Graph API emulator for development and testing. It implements the Login dialog, user and Page tokens, Graph objects, Page publishing, comments and mentions, likes, settings, reviews, blocking, insights, Page search, webhooks, field selection, pagination, and Meta-style error envelopes.

## Run

```bash
npm install -D emulate
npx emulate start --service facebook
```

The default port is `4020`. The Graph API and Login dialog are served from the same local origin:

```text
http://localhost:4020/v27.0/me
http://localhost:4020/v27.0/dialog/oauth
http://localhost:4020/_facebook
```

Use any non-empty bearer token in permissive mode:

```bash
curl -H "Authorization: Bearer dev-token" \
  "http://localhost:4020/v27.0/me?fields=id,name,email"
```

## OAuth flow

The emulator implements the manually built Facebook Login flow:

1. Open `/v27.0/dialog/oauth` with `client_id`, `redirect_uri`, `response_type`, `scope`, and optional `state`.
2. Choose a seeded local user in the authorization UI.
3. Receive a single-use authorization code, a fragment token response, or both according to `response_type`.
4. Exchange the code at `/v27.0/oauth/access_token` with the matching `client_id`, `client_secret`, `redirect_uri`, and `code`.
5. Exchange a short-lived user token with `grant_type=fb_exchange_token` for a 60-day token.
6. Use `/v27.0/me/accounts` to receive Page access tokens and task lists.
7. Inspect tokens with `/v27.0/debug_token`.

Client credentials return the documented app-token form, `{app-id}|{app-secret}`. `/v27.0/oauth/client_code` implements the long-lived-token client-code flow and preserves `machine_id` when the code is redeemed.

## Graph coverage

| Area | Implemented behavior |
| --- | --- |
| Users | `/me`, public-profile fields, picture edge, permissions, accounts, feed, posts, photos, videos, albums, likes |
| Pages | Details, settings, roles, feed, posts, published posts, visitor posts, photos, videos, albums, tagged posts, ratings, blocked users |
| Publishing | Page and user feed posts, links, unpublished scheduled posts, duplicate detection, photos, videos, app-created-post enforcement |
| Objects | Post, photo, video, album, and comment reads, supported updates, deletion, field filtering, deterministic timestamps |
| Engagement | Top-level and stream comment listing, replies, mention replies with `@[id]`, hiding, likes and unlikes, summary counts |
| Insights | Deterministic Page, post, and linked Instagram account or media metrics |
| Linked Instagram | Instagram business account discovery, media containers, publishing, and permalink reads for linked Pages |
| Discovery | Page search through `/search?type=page&q=...` |
| Webhooks | Page app installation through `subscribed_apps` and Page-shaped `feed` webhook payloads |
| Graph behavior | Versioned and unversioned paths, cursor pagination, `since` and `until` filtering, read-after-write fields, standard error envelopes |

Comments made through the Pages API are authored by the Page, matching the Pages API documentation. User authors on Page objects are exposed with deterministic Page-scoped IDs. Mention-style POSTs to a post or comment with `@[id]` create comments and return `{ "id": "comment_id" }` rather than updating the object.

## Validation modeled

- Authorization codes are single-use and expire after one hour.
- Redirect URIs must exactly match the seeded client registration.
- Scheduled posts must be between 10 minutes and 30 days in the future when `published=false`.
- Consecutive duplicate Page posts return Graph error code `506`.
- Unknown fields return Graph error code `100`.
- Missing tokens return OAuth error code `104`; invalid or expired tokens return code `190` with subcode `467`.
- Page mutations check seeded Page tasks such as `CREATE_CONTENT`, `MANAGE`, `MODERATE`, and `ANALYZE`.
- Posts created by one OAuth client cannot be updated or deleted through another client.
- Unpublished Pages reject comment creation with code `1705`.
- Photo and video URLs must be valid HTTP or HTTPS URLs.

## Seed config

Configure deterministic users, Pages, content, OAuth clients, and webhook subscriptions under the `facebook` key:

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
```

Pages can link one Instagram professional account through `instagram_business_account`; linked accounts appear in `/me/accounts`, support `/media` and `/media_publish`, and return deterministic account and media insights.

Seed references use `username` as the stable key for a configured user because Facebook people do not have public usernames. The `key` field on a user controls that reference; when omitted, it is derived from the email address or name.

Reset seeded state and issued tokens with:

```bash
curl -X POST http://localhost:4020/_facebook/reset
```

Inspect redacted state, Graph objects, OAuth clients, token metadata, subscriptions, and webhook deliveries at `http://localhost:4020/_facebook`.

## Current limitations

The emulator models API behavior rather than Facebook's internal systems. It does not enforce app review, Business Manager ownership, real privacy graph visibility, or production rate-limit scoring. User IDs are stable seeded IDs rather than separate app-scoped IDs for each OAuth client. Nested field expansion accepts nested syntax but does not yet apply every nested modifier exactly. Insights are deterministic counters, not sampled analytics. Marketing API objects, ads, Messenger conversations, live video production, events, groups, and commerce surfaces are outside this package's scope.
