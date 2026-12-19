---
name: linkedin
description: Emulated LinkedIn API for local development and testing. Use when the user needs to test LinkedIn posting, OAuth or OpenID Connect, image, video, document, or legacy asset upload, comments, reactions, organization pages, or social manager integrations without hitting live LinkedIn. Triggers include "LinkedIn API", "emulate LinkedIn", "social scheduler LinkedIn", "linkedin-api", "UGC Posts", or offline LinkedIn integration tests.
allowed-tools: Bash(npx emulate:*)
---

# LinkedIn API Emulator

Stateful LinkedIn OAuth, Posts, media, social actions, and organization emulation for publishing and social management workloads.

## Start

Local listeners bind to `127.0.0.1` by default. For access from containers or other machines, pass `--host 0.0.0.0` to the CLI or `hostname: '0.0.0.0'` to `createEmulator`.

```bash
# LinkedIn only (defaults to http://localhost:4000)
npx emulate --service linkedin

# HTTPS through portless (https://linkedin.emulate.localhost)
npx emulate --service linkedin --portless
```

Default URL: `http://localhost:4019` when all services are started, or `http://localhost:4000` when LinkedIn is the only service.

## URL Mapping

| Real LinkedIn host | Emulator path |
| --- | --- |
| `https://api.linkedin.com/rest` | `/rest` |
| `https://api.linkedin.com/v2` | `/v2` |
| `https://www.linkedin.com/oauth/v2` | `/oauth/v2` |
| `https://www.linkedin.com/oauth/openid` | `/oauth/openid` |

Many LinkedIn clients hardcode `https://api.linkedin.com` or `https://www.linkedin.com`. Use portless with host mapping or the client's base URL override. Direct tests can use the emulator URL without a proxy.

Versioned `/rest` routes require `Linkedin-Version` in `YYYYMM` format and `X-Restli-Protocol-Version: 2.0.0`.

## Credentials

- OAuth confidential client: `linkedin_client_id` / `linkedin_client_secret`
- Bearer token: `linkedin_access_token`
- Refresh token: `linkedin_refresh_token`
- Default member: `urn:li:person:abc123`
- Default organization: `urn:li:organization:2414183`

## Main Endpoints

- `POST /rest/posts` - create a post, status `201`, URN in `x-restli-id`
- `GET /rest/posts/:urn`, `PATCH /rest/posts/:urn`, `DELETE /rest/posts/:urn` - read, edit, and delete posts
- `POST /v2/ugcPosts` and `/v2/shares` - legacy create posts
- `POST /rest/images?action=initializeUpload` - initialize image upload
- `POST /rest/videos?action=initializeUpload` and `finalizeUpload` - multipart video upload
- `POST /rest/documents?action=initializeUpload` - initialize document upload
- `POST /v2/assets?action=registerUpload` - legacy digitalmediaAsset registration
- `POST /rest/socialActions/:urn/comments` - create comments and threaded replies
- `POST /rest/reactions` and `/v2/likes` - create reactions and legacy likes
- `GET /rest/socialMetadata/:urn` - comment and reaction summaries
- `GET /rest/organizationsLookup` and `/rest/organizationAcls` - organization lookup and access control
- `GET /v2/userinfo` and `/v2/me` - member identity
- `POST /oauth/v2/accessToken` - authorization code and refresh token grants

## Behavior Notes

Responses use LinkedIn-shaped JSON errors, Rest.li paging, batch `results` maps, and `x-restli-id` creation headers. Current Posts API creation returns an empty `201` body. Refresh tokens rotate. Video finalization marks multipart uploads available. Organization posting requires an approved administrator ACL and an organization write scope. Closing comments deletes existing comments in the thread, matching LinkedIn's documented state behavior.

## Seed Config

```yaml
linkedin:
  users:
    - person_id: abc123
      first_name: Test
      last_name: Member
      email: test.member@example.com
  organizations:
    - organization_id: "2414183"
      vanity_name: emulate-dev
      localized_name: Emulate Dev
      admins: [abc123]
  tokens:
    - token: linkedin_access_token
      user: abc123
      scopes: [openid, profile, email, w_member_social, rw_organization_admin, w_organization_social]
  oauth_clients:
    - client_id: linkedin_client_id
      client_secret: linkedin_client_secret
      redirect_uris: [http://localhost:3000/api/auth/callback/linkedin]
```

## Limits

Advertising, lead generation, events, jobs, learning, sales navigator, messaging, compliance, webhooks, live activities, real-time media processing topics, and rate-limit quota simulation are not implemented. Organization statistics are deterministic local counters. Media bytes are stored in memory. Unsupported routes return LinkedIn-shaped JSON errors.
