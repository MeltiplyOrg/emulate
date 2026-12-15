import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "@emulators/core";
import * as youtubeEmulator from "@emulators/youtube";

// `seeds.ts` reads the playground origin at import time, which does not exist under Node.
Object.defineProperty(globalThis, "location", {
  value: { origin: "https://playground.emulate.local" },
  configurable: true,
});

const { youtube } = await import("../lib/playground/services/youtube.ts");
const { seeds } = await import("../lib/playground/seeds.ts");

type Json = Record<string, unknown>;

function fill(template: string | undefined, variables: Map<string, string>): string | undefined {
  return template?.replace(/\{\{(\w+)\}\}/g, (match, name: string) => variables.get(name) ?? match);
}

function readPath(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => {
    if (current === null || typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[key];
  }, value);
}

test("every YouTube console preset succeeds against the playground seed", async () => {
  const app = createServer(youtubeEmulator.youtubePlugin, { baseUrl: "http://localhost:4022" });
  assert.ok(seeds.youtube, "the playground needs a YouTube seed");
  youtubeEmulator.seedFromConfig(app.store, app.baseUrl, seeds.youtube);

  const presets = youtube.groups.flatMap((group) => group.presets);
  assert.equal(presets.length, 49, "the console catalog should keep every preset covered");

  const variables = new Map<string, string>([["token", "playground-token"]]);
  for (const preset of presets) {
    const headers = Object.fromEntries(
      Object.entries(preset.headers ?? {}).map(([name, value]) => [name, fill(value, variables) ?? ""]),
    );
    const response = await app.app.request(fill(preset.path, variables)!, {
      method: preset.method,
      headers,
      body: fill(preset.body, variables),
    });

    const expectedStatus =
      preset.label === "Approve sign-in"
        ? 302
        : preset.label === "Probe upload status"
          ? 308
          : preset.label === "Complete upload"
            ? 201
            : preset.method === "DELETE" || preset.label === "Rate video"
              ? 204
              : 200;
    assert.equal(
      response.status,
      expectedStatus,
      `${preset.label} responded ${response.status}: ${await response.clone().text()}`,
    );

    let json: Json | undefined;
    try {
      json = (await response.clone().json()) as Json;
    } catch {
      json = undefined;
    }
    const location = response.headers.get("location");
    const redirect = location ? new URL(location) : null;

    for (const [name, capturePath] of Object.entries(preset.captures ?? {})) {
      const captured =
        capturePath === "@location"
          ? location
          : capturePath.startsWith("@location.")
            ? redirect?.searchParams.get(capturePath.slice("@location.".length))
            : readPath(json, capturePath);
      assert.equal(typeof captured, "string", `${preset.label} did not capture ${name}`);
      assert.notEqual(captured, "", `${preset.label} captured an empty ${name}`);
      variables.set(name, captured as string);
    }
  }

  for (const name of [
    "code",
    "refresh_token",
    "channel_id",
    "video_id",
    "playlist_id",
    "playlist_item_id",
    "new_playlist_id",
    "new_item_id",
    "upload_url",
    "broadcast_id",
    "stream_id",
    "thread_id",
    "comment_id",
    "subscription_id",
    "caption_id",
    "section_id",
  ]) {
    assert.ok(variables.get(name), `expected ${name} to be captured`);
  }
});
