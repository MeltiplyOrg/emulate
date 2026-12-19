# @emulators/bluesky

Stateful Bluesky AT Protocol and AppView emulator for [emulate](https://emulate.dev).

## Usage

```bash
npx emulate --service bluesky
npx emulate --service bluesky --portless
```

```typescript
import { createEmulator } from "emulate";

const bluesky = await createEmulator({ service: "bluesky", port: 0 });
const sessionResponse = await fetch(`${bluesky.url}/xrpc/com.atproto.server.createSession`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ identifier: "testuser.bsky.social", password: "bluesky_test_password" }),
});
const session = await sessionResponse.json();

const postResponse = await fetch(`${bluesky.url}/xrpc/com.atproto.repo.createRecord`, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${session.accessJwt}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    repo: session.did,
    collection: "app.bsky.feed.post",
    record: { text: "Hello from a local test", createdAt: new Date().toISOString() },
  }),
});
console.log(await postResponse.json());
await bluesky.close();
```

See the [Bluesky docs](https://emulate.dev/docs/bluesky) for authentication, repository records, AppView reads, media, seed config, compatibility notes, and limits.
