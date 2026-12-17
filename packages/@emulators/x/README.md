# @emulators/x

Stateful X API v2 and legacy v1.1 compatibility emulator for [emulate](https://emulate.dev).

## Usage

```bash
npx emulate --service x
npx emulate --service x --portless
```

```typescript
import { createEmulator } from "emulate";

const x = await createEmulator({ service: "x", port: 0 });
const res = await fetch(`${x.url}/2/tweets`, {
  method: "POST",
  headers: {
    Authorization: "Bearer x_test_token",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ text: "Hello from a local test" }),
});
console.log(await res.json());
await x.close();
```

See the [X API docs](https://emulate.dev/docs/x) for OAuth, media, posts, seed config, compatibility notes, and limits.
