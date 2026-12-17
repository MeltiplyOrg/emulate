---
name: x
description: Emulated X API v2 and legacy v1.1 API for local development and testing. Use when the user needs to test X or Twitter posting, OAuth, media upload, social scheduling, timelines, lists, direct messages, or social manager integrations without hitting live X. Triggers include "X API", "Twitter API", "emulate X", "emulate Twitter", "social scheduler X", "x-api", "twitter-api-v2", or offline X integration tests.
allowed-tools: Bash(npx emulate:*)
---

# X API Emulator

Stateful X API v2 and legacy v1.1 compatibility emulation for publishing and social management workloads.

## Start

Local listeners bind to `127.0.0.1` by default. For access from containers or other machines, pass `--host 0.0.0.0` to the CLI or `hostname: '0.0.0.0'` to `createEmulator`.

```bash
# X only (defaults to http://localhost:4000)
npx emulate --service x

# HTTPS through portless (https://x.emulate.localhost)
npx emulate --service x --portless
```

Default URL: `http://localhost:4018` when all services are started, or `http://localhost:4000` when X is the only service.

## URL Mapping

| Real X host                        | Emulator path         |
| ---------------------------------- | --------------------- |
| `https://api.x.com/2`              | `/2`                  |
| `https://api.twitter.com/2`        | `/2`                  |
| `https://api.twitter.com/1.1`      | `/1.1`                |
| `https://upload.twitter.com/1.1`   | `/1.1`                |
| `https://x.com/i/oauth2/authorize` | `/i/oauth2/authorize` |

Many X SDKs hardcode `https://api.x.com` or `https://api.twitter.com`. Use portless with host mapping or the client's base URL override. Direct tests can use the emulator URL without a proxy.

## Credentials

- OAuth 2.0 confidential client: `x_example_client_id` / `x_example_client_secret`
- OAuth 2.0 public client: `x_public_client_id`
- OAuth 1.0a consumer credentials: `x_consumer_key` / `x_consumer_secret`
- OAuth 1.0a user credentials: `x_access_token` / `x_access_token_secret`
- Bearer token: `x_test_token`
- Refresh token: `x_test_refresh_token`

## Main Endpoints

- `POST /2/tweets` - create a post, status `201`
- `GET /2/tweets/:id`, `GET /2/tweets` - lookup posts
- `PUT /2/tweets/:id`, `DELETE /2/tweets/:id` - edit and delete posts
- `GET /2/tweets/search/recent` and `/2/tweets/search/all` - search posts
- `GET /2/users/me` - authenticated user
- `POST /2/users/:id/likes` and `/retweets` and `/bookmarks` - social actions
- `POST /2/media/upload` - simple or multipart command upload
- `POST /2/media/upload/initialize`, `/append`, `/finalize` - endpoint-style chunked upload
- `POST /1.1/statuses/update.json` and `/1.1/statuses/update_with_media.json` - legacy create posts
- `POST /1.1/media/upload.json` - legacy simple and chunked media upload
- `POST /2/oauth2/token` - authorization code, refresh token, and OAuth1 token exchange grants
- `POST /oauth/request_token` and `/oauth/access_token` - OAuth 1.0a flow

## Behavior Notes

Responses use X-shaped data, includes, errors, meta, and `application/problem+json` errors. Field and expansion parameters affect output. Duplicate text from the same author is rejected. Edits create new IDs and enforce the 30 minute and five edit limits. Chunked media processing advances through status polling. Refresh tokens rotate.

## Seed Config

```yaml
x:
  users:
    - username: testuser
      name: Test User
  tokens:
    - token: x_test_token
      user: testuser
      scopes: [tweet.read, tweet.write, users.read, media.write]
  oauth1_credentials:
    - consumer_key: x_consumer_key
      consumer_secret: x_consumer_secret
      access_token: x_access_token
      access_token_secret: x_access_token_secret
      user: testuser
```

## Limits

Spaces, compliance, webhooks, streams, trends ranking, communities, ads, enterprise APIs, and rate-limit quota simulation are not implemented. OAuth 1.0a requests authenticate the access token and secret pair but do not reverify each HMAC signature. Unsupported routes return X-shaped problem responses.
