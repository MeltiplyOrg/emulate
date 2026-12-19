import type { ConsoleService, ConsoleVariable } from "./types";

const bearerHeaders = {
  Authorization: "Bearer linkedin_access_token",
  "Content-Type": "application/json",
  "Linkedin-Version": "202611",
  "X-Restli-Protocol-Version": "2.0.0",
};
const form = { "Content-Type": "application/x-www-form-urlencoded" };
const client = "client_id=emu_linkedin_client_id&client_secret=emu_linkedin_client_secret";
const redirectUri = "redirect_uri=https://playground.emulate.local/oauth/api/auth/callback/linkedin";
const person = "urn:li:person:abc123";

const variables: ConsoleVariable[] = [
  {
    name: "code",
    label: "Authorization code",
    hint: "Filled in when you run Approve sign-in. Codes are single use and expire after 10 minutes.",
  },
  {
    name: "token",
    label: "Access token",
    hint: "Filled in when you run Exchange authorization code. The other presets use the seeded linkedin_access_token credential.",
  },
  {
    name: "post_urn",
    label: "Post URN",
    hint: "Filled in when you run Create legacy UGC post. You can also paste a post URN returned in an x-restli-id header.",
  },
  {
    name: "image_urn",
    label: "Image URN",
    hint: "Filled in when you run Initialize image upload. Use it in image post content.",
  },
  {
    name: "upload_url",
    label: "Upload URL",
    hint: "Filled in when you run Initialize image upload. It includes the local upload token.",
  },
];

function body(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/** LinkedIn API requests for the request console: OAuth, posts, media, comments, reactions, and organizations. */
export const linkedin: ConsoleService = {
  name: "linkedin",
  label: "LinkedIn",
  description:
    "Stateful LinkedIn OAuth, Posts, legacy UGC Posts, media upload, comments, reactions, social metadata, and organization service.",
  variables,
  groups: [
    {
      title: "OAuth and identity",
      presets: [
        {
          label: "Read discovery document",
          description: "Fetches the OpenID configuration with the issuer, endpoints, and supported scopes.",
          method: "GET",
          path: "/.well-known/openid-configuration",
        },
        {
          label: "Fetch signing keys",
          description: "Fetches the RS256 public keys that verify the ID tokens the emulator issues.",
          method: "GET",
          path: "/oauth/openid/jwks",
        },
        {
          label: "Approve sign-in",
          description: "Stands in for picking a member on the authorization page and keeps the returned code.",
          method: "POST",
          path: "/oauth/v2/authorization/callback",
          headers: form,
          body: `person_id=abc123&${redirectUri}&scope=openid+profile+email+w_member_social&state=playground&client_id=emu_linkedin_client_id&nonce=playground&code_challenge=&code_challenge_method=`,
          captures: { code: "@location.code" },
        },
        {
          label: "Exchange authorization code",
          description: "Trades the captured code for an access token, refresh token, and OIDC ID token.",
          method: "POST",
          path: "/oauth/v2/accessToken",
          headers: form,
          body: `code={{code}}&${client}&${redirectUri}&grant_type=authorization_code`,
          captures: { token: "access_token" },
        },
        {
          label: "Read userinfo",
          description: "Reads the OIDC profile for the seeded bearer token.",
          method: "GET",
          path: "/v2/userinfo",
          headers: bearerHeaders,
        },
        {
          label: "Read member profile",
          description: "Reads the legacy v2 member profile for the seeded bearer token.",
          method: "GET",
          path: "/v2/me",
          headers: bearerHeaders,
        },
      ],
    },
    {
      title: "Posts",
      presets: [
        {
          label: "Create modern post",
          description: "Creates a text post through the current Posts API. The URN is returned in x-restli-id.",
          method: "POST",
          path: "/rest/posts",
          headers: bearerHeaders,
          body: body({
            author: person,
            commentary: "Hello from the emulate LinkedIn playground.",
            visibility: "PUBLIC",
            distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
            lifecycleState: "PUBLISHED",
            isReshareDisabledByAuthor: false,
          }),
        },
        {
          label: "Create legacy UGC post",
          description: "Creates a post through the legacy UGC Posts API and captures its URN for later presets.",
          method: "POST",
          path: "/v2/ugcPosts",
          headers: bearerHeaders,
          body: body({
            author: person,
            lifecycleState: "PUBLISHED",
            specificContent: {
              "com.linkedin.ugc.ShareContent": {
                shareCommentary: { text: "Legacy LinkedIn post from the emulate playground." },
                shareMediaCategory: "NONE",
              },
            },
            visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
          }),
          captures: { post_urn: "id" },
        },
        {
          label: "Read post",
          description: "Reads the captured post through the current Posts API.",
          method: "GET",
          path: "/rest/posts/{{post_urn}}",
          headers: bearerHeaders,
        },
        {
          label: "Edit post commentary",
          description: "Updates the captured post with a Rest.li partial update.",
          method: "PATCH",
          path: "/rest/posts/{{post_urn}}",
          headers: bearerHeaders,
          body: body({ patch: { $set: { commentary: "Edited in the emulate LinkedIn playground." } } }),
        },
      ],
    },
    {
      title: "Media",
      presets: [
        {
          label: "Initialize image upload",
          description: "Creates an image upload session and captures its image URN and upload URL.",
          method: "POST",
          path: "/rest/images?action=initializeUpload",
          headers: bearerHeaders,
          body: body({ initializeUploadRequest: { owner: person } }),
          captures: { image_urn: "value.image", upload_url: "value.uploadUrl" },
        },
        {
          label: "Upload image bytes",
          description: "Uploads small test bytes to the captured local upload URL.",
          method: "PUT",
          path: "{{upload_url}}",
          headers: { "Content-Type": "image/png" },
          body: "fake-image-bytes",
        },
        {
          label: "Read image status",
          description: "Reads processing state and the local download URL for the captured image.",
          method: "GET",
          path: "/rest/images/{{image_urn}}",
          headers: bearerHeaders,
        },
        {
          label: "Initialize document upload",
          description: "Creates a document upload session for the seeded member.",
          method: "POST",
          path: "/rest/documents?action=initializeUpload",
          headers: bearerHeaders,
          body: body({ initializeUploadRequest: { owner: person } }),
        },
      ],
    },
    {
      title: "Comments and reactions",
      presets: [
        {
          label: "Create comment",
          description: "Adds a comment to the captured post.",
          method: "POST",
          path: "/rest/socialActions/{{post_urn}}/comments",
          headers: bearerHeaders,
          body: body({ actor: person, object: "{{post_urn}}", message: { text: "A comment from the playground." } }),
        },
        {
          label: "List comments",
          description: "Lists first-level comments on the captured post.",
          method: "GET",
          path: "/rest/socialActions/{{post_urn}}/comments",
          headers: bearerHeaders,
        },
        {
          label: "React to post",
          description: "Adds a PRAISE reaction to the captured post.",
          method: "POST",
          path: `/rest/reactions?actor=${encodeURIComponent(person)}`,
          headers: bearerHeaders,
          body: body({ root: "{{post_urn}}", reactionType: "PRAISE" }),
        },
        {
          label: "Read social metadata",
          description: "Reads comment and reaction summaries for the captured post.",
          method: "GET",
          path: "/rest/socialMetadata/{{post_urn}}",
          headers: bearerHeaders,
        },
      ],
    },
    {
      title: "Organizations",
      presets: [
        {
          label: "Lookup organization",
          description: "Finds the seeded organization by vanity name.",
          method: "GET",
          path: "/rest/organizationsLookup?vanityName=emulate-dev",
          headers: bearerHeaders,
        },
        {
          label: "List organization access",
          description: "Lists approved organization roles for the authenticated member.",
          method: "GET",
          path: "/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED",
          headers: bearerHeaders,
        },
        {
          label: "Read follower statistics",
          description: "Reads seeded follower statistics for the organization.",
          method: "GET",
          path: "/v2/organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=urn%3Ali%3Aorganization%3A2414183",
          headers: bearerHeaders,
        },
      ],
    },
    {
      title: "Inspector",
      presets: [
        {
          label: "LinkedIn inspector",
          description:
            "Renders the inspector with members, organizations, credentials, posts, comments, reactions, and media.",
          method: "GET",
          path: "/",
        },
      ],
    },
  ],
};
