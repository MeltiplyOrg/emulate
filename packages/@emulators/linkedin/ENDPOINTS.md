# LinkedIn API endpoint inventory

Inventoried from LinkedIn's public authentication, Sign in with LinkedIn using OpenID Connect, Posts, Images, Videos, Documents, Assets, UGC Posts, Shares, Network Update Social Actions, Reactions, Social Metadata, Organizations, Organization Access Control, and organization statistics documentation.

This inventory is the implementation checklist for the emulator. LinkedIn does not publish one complete public OpenAPI document for this surface, so routes are grouped by product area. Implemented routes are marked. Compatibility aliases that older social managers use are included with the canonical route.

## Authentication and OpenID Connect

| Status      | Method | Path                                | Purpose                                     |
| ----------- | ------ | ----------------------------------- | ------------------------------------------- |
| Implemented | `GET`  | `/.well-known/openid-configuration` | OIDC discovery document                     |
| Implemented | `GET`  | `/oauth/openid/jwks`                | RS256 signing keys                          |
| Implemented | `GET`  | `/oauth/v2/authorization`           | Authorization code sign-in UI               |
| Implemented | `POST` | `/oauth/v2/authorization/callback`  | Emulator-only local consent callback        |
| Implemented | `POST` | `/oauth/v2/accessToken`             | Authorization code and refresh token grants |
| Implemented | `POST` | `/oauth/v2/revoke`                  | Token revocation                            |
| Implemented | `GET`  | `/v2/userinfo`                      | OIDC member profile                         |
| Implemented | `GET`  | `/v2/me`                            | Legacy member profile                       |

## Posts API

| Status      | Method   | Path                                                           | Purpose                                            |
| ----------- | -------- | -------------------------------------------------------------- | -------------------------------------------------- |
| Implemented | `POST`   | `/rest/posts`                                                  | Create organic, sponsored-shaped, or reshare posts |
| Implemented | `GET`    | `/rest/posts/{postUrn}`                                        | Read one post                                      |
| Implemented | `GET`    | `/rest/posts?ids=List(...)`                                    | Batch read posts                                   |
| Implemented | `GET`    | `/rest/posts?q=author&author=...`                              | List posts by author                               |
| Implemented | `PATCH`  | `/rest/posts/{postUrn}`                                        | Partially update commentary and supported fields   |
| Implemented | `POST`   | `/rest/posts/{postUrn}` with `X-Restli-Method: PARTIAL_UPDATE` | Rest.li partial update override                    |
| Implemented | `DELETE` | `/rest/posts/{postUrn}`                                        | Delete a post                                      |

## Images API

| Status      | Method | Path                                                             | Purpose                                        |
| ----------- | ------ | ---------------------------------------------------------------- | ---------------------------------------------- |
| Implemented | `POST` | `/rest/images?action=initializeUpload`                           | Initialize image upload                        |
| Implemented | `PUT`  | `/mediaUpload/image/{id}/{part}?ut=...`                          | Local upload target returned by initialization |
| Implemented | `GET`  | `/rest/images/{imageUrn}`                                        | Read image status and download URL             |
| Implemented | `GET`  | `/rest/images?ids=List(...)`                                     | Batch read images                              |
| Implemented | `POST` | `/rest/images/{imageUrn}` with `X-Restli-Method: PARTIAL_UPDATE` | Update alt text                                |
| Implemented | `GET`  | `/mediaDownload/image/{id}`                                      | Serve locally uploaded bytes                   |

## Videos API

| Status      | Method | Path                                                             | Purpose                            |
| ----------- | ------ | ---------------------------------------------------------------- | ---------------------------------- |
| Implemented | `POST` | `/rest/videos?action=initializeUpload`                           | Initialize multipart video upload  |
| Implemented | `PUT`  | `/mediaUpload/video/{id}/{part}?ut=...`                          | Upload one video part              |
| Implemented | `POST` | `/rest/videos?action=finalizeUpload`                             | Finalize a multipart video upload  |
| Implemented | `GET`  | `/rest/videos/{videoUrn}`                                        | Read video status and download URL |
| Implemented | `GET`  | `/rest/videos?ids=List(...)`                                     | Batch read videos                  |
| Implemented | `POST` | `/rest/videos/{videoUrn}` with `X-Restli-Method: PARTIAL_UPDATE` | Supported partial updates          |
| Implemented | `GET`  | `/mediaDownload/video/{id}`                                      | Serve locally uploaded bytes       |

## Documents API

| Status      | Method | Path                                                                   | Purpose                                        |
| ----------- | ------ | ---------------------------------------------------------------------- | ---------------------------------------------- |
| Implemented | `POST` | `/rest/documents?action=initializeUpload`                              | Initialize document upload                     |
| Implemented | `PUT`  | `/mediaUpload/document/{id}/{part}?ut=...`                             | Local upload target returned by initialization |
| Implemented | `GET`  | `/rest/documents/{documentUrn}`                                        | Read document status and download URL          |
| Implemented | `GET`  | `/rest/documents?ids=List(...)`                                        | Batch read documents                           |
| Implemented | `POST` | `/rest/documents/{documentUrn}` with `X-Restli-Method: PARTIAL_UPDATE` | Supported partial updates                      |
| Implemented | `GET`  | `/mediaDownload/document/{id}`                                         | Serve locally uploaded bytes                   |

## Legacy media and posting APIs

| Status      | Method   | Path                                 | Purpose                              |
| ----------- | -------- | ------------------------------------ | ------------------------------------ |
| Implemented | `POST`   | `/v2/assets?action=registerUpload`   | Register a digitalmediaAsset upload  |
| Implemented | `POST`   | `/rest/assets?action=registerUpload` | Rest.li alias for asset registration |
| Implemented | `GET`    | `/v2/assets/{assetUrn}`              | Read asset status                    |
| Implemented | `GET`    | `/rest/assets/{assetUrn}`            | Rest.li alias for asset status       |
| Implemented | `POST`   | `/v2/ugcPosts`                       | Create legacy UGC post               |
| Implemented | `GET`    | `/v2/ugcPosts/{ugcPostUrn}`          | Read legacy UGC post                 |
| Implemented | `GET`    | `/v2/ugcPosts?authors=List(...)`     | List legacy UGC posts by author      |
| Implemented | `DELETE` | `/v2/ugcPosts/{ugcPostUrn}`          | Delete legacy UGC post               |
| Implemented | `POST`   | `/rest/ugcPosts`                     | Rest.li alias for UGC creation       |
| Implemented | `POST`   | `/v2/shares`                         | Create legacy share                  |
| Implemented | `GET`    | `/v2/shares/{shareUrn}`              | Read legacy share                    |
| Implemented | `POST`   | `/rest/shares`                       | Rest.li alias for share creation     |
| Implemented | `GET`    | `/rest/shares/{shareUrn}`            | Rest.li alias for share reads        |

## Network Update Social Actions and comments

| Status      | Method   | Path                                                                            | Purpose                                          |
| ----------- | -------- | ------------------------------------------------------------------------------- | ------------------------------------------------ |
| Implemented | `POST`   | `/rest/socialActions/{shareUrn\|ugcPostUrn\|commentUrn}/comments`               | Create a comment or reply                        |
| Implemented | `GET`    | `/rest/socialActions/{shareUrn\|ugcPostUrn\|commentUrn}/comments`               | List comments or replies                         |
| Implemented | `GET`    | `/rest/socialActions/{shareUrn\|ugcPostUrn\|commentUrn}/comments/{commentId}`   | Read one comment                                 |
| Implemented | `GET`    | `/rest/socialActions/{shareUrn\|ugcPostUrn\|commentUrn}/comments?ids=List(...)` | Batch read comments                              |
| Implemented | `GET`    | `/rest/socialActions/{shareUrn\|ugcPostUrn}`                                    | Legacy aggregate like and comment summary        |
| Implemented | `POST`   | `/v2/socialActions/{urn}/comments`                                              | Legacy compatibility alias for comment creation  |
| Implemented | `GET`    | `/v2/socialActions/{urn}/comments`                                              | Legacy compatibility alias for comment listing   |
| Implemented | `GET`    | `/v2/socialActions/{urn}`                                                       | Legacy aggregate summary used by social managers |
| Implemented | `PATCH`  | `/rest/comments/{commentUrn}`                                                   | Edit a comment                                   |
| Implemented | `POST`   | `/rest/comments/{commentUrn}` with `X-Restli-Method: PARTIAL_UPDATE`            | Rest.li comment edit override                    |
| Implemented | `DELETE` | `/rest/comments/{commentUrn}`                                                   | Delete a comment                                 |

## Reactions and legacy likes

| Status      | Method   | Path                               | Purpose                                              |
| ----------- | -------- | ---------------------------------- | ---------------------------------------------------- |
| Implemented | `POST`   | `/rest/reactions?actor={actorUrn}` | Create or replace a reaction                         |
| Implemented | `GET`    | `/rest/reactions`                  | List reactions, optionally filtered by actor or root |
| Implemented | `DELETE` | `/rest/reactions/{reactionKey}`    | Delete a reaction                                    |
| Implemented | `POST`   | `/v2/reactions`                    | Compatibility alias                                  |
| Implemented | `POST`   | `/v2/likes`                        | Legacy like creation                                 |
| Implemented | `DELETE` | `/v2/likes/{likeKey}`              | Legacy like deletion                                 |

## Social metadata

| Status      | Method | Path                                                      | Purpose                             |
| ----------- | ------ | --------------------------------------------------------- | ----------------------------------- |
| Implemented | `GET`  | `/rest/socialMetadata/{shareUrn\|ugcPostUrn\|commentUrn}` | Read reaction and comment summaries |
| Implemented | `GET`  | `/rest/socialMetadata?ids=List(...)`                      | Batch read social metadata          |
| Implemented | `POST` | `/rest/socialMetadata/{shareUrn\|ugcPostUrn}`             | Open or close comments on a thread  |
| Implemented | `GET`  | `/v2/socialMetadata/{urn}`                                | Compatibility alias                 |

## Organizations and access control

| Status      | Method | Path                                                     | Purpose                                                        |
| ----------- | ------ | -------------------------------------------------------- | -------------------------------------------------------------- |
| Implemented | `GET`  | `/rest/organizationsLookup?vanityName=...`               | Find an organization by vanity name                            |
| Implemented | `GET`  | `/rest/organizationsLookup?ids=List(...)`                | Look up organizations by ID or URN                             |
| Implemented | `GET`  | `/rest/organizations/{id}`                               | Read one organization                                          |
| Implemented | `GET`  | `/rest/organizations?ids=List(...)`                      | Batch read organizations                                       |
| Implemented | `GET`  | `/v2/organizations/{id}`                                 | Legacy organization read                                       |
| Implemented | `GET`  | `/v2/organizations?q=vanityName&vanityName=...`          | Legacy vanity-name search                                      |
| Implemented | `GET`  | `/rest/organizationAcls?q=roleAssignee`                  | List a member's organization roles                             |
| Implemented | `GET`  | `/rest/organizationAcls?q=organization&organization=...` | List administrators for an organization                        |
| Implemented | `GET`  | `/v2/organizationAcls`                                   | Legacy ACL compatibility route                                 |
| Implemented | `GET`  | `/v2/organizationalEntityAcls`                           | Legacy organizational entity ACL route used by social managers |

## Organization statistics

| Status      | Method | Path                                                                                         | Purpose              |
| ----------- | ------ | -------------------------------------------------------------------------------------------- | -------------------- |
| Implemented | `GET`  | `/v2/organizationPageStatistics?q=organization&organization=...`                             | Page view statistics |
| Implemented | `GET`  | `/v2/organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=...` | Follower statistics  |
| Implemented | `GET`  | `/v2/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=...`    | Share statistics     |

## Deliberately out of scope

Advertising Campaign Management, Marketing Developer Platform audiences, lead generation, events, jobs, learning, sales navigator, messaging, compliance, live activities, webhooks, real-time organization media processing topics, and rate-limit quota simulation are not implemented. Organization statistics are deterministic local counters rather than production analytics.
