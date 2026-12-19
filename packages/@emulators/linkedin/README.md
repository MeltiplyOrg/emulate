# @emulators/linkedin

Stateful LinkedIn OAuth, Posts, media, social actions, and organization emulator for [emulate](https://emulate.dev).

## Usage

```bash
npx emulate --service linkedin
npx emulate --service linkedin --portless
```

```typescript
import { createEmulator } from "emulate";

const linkedin = await createEmulator({ service: "linkedin", port: 0 });
const res = await fetch(`${linkedin.url}/rest/posts`, {
  method: "POST",
  headers: {
    Authorization: "Bearer linkedin_access_token",
    "Content-Type": "application/json",
    "Linkedin-Version": "202611",
    "X-Restli-Protocol-Version": "2.0.0",
  },
  body: JSON.stringify({
    author: "urn:li:person:abc123",
    commentary: "Hello from a local test",
    visibility: "PUBLIC",
    lifecycleState: "PUBLISHED",
  }),
});
console.log(res.headers.get("x-restli-id"));
await linkedin.close();
```

See the [LinkedIn API docs](https://emulate.dev/docs/linkedin) for OAuth, media uploads, posts, seed config, compatibility notes, and limits.
