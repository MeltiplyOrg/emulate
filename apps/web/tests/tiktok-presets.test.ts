import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "@emulators/core";
import * as tiktokEmulator from "@emulators/tiktok";

// `seeds.ts` reads the playground origin at import time, which does not exist under Node.
Object.defineProperty(globalThis, "location", {
  value: { origin: "https://playground.emulate.local" },
  configurable: true,
});

const { tiktok } = await import("../lib/playground/services/tiktok.ts");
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

test("every TikTok console preset succeeds against the playground seed", async () => {
  const app = createServer(tiktokEmulator.tiktokPlugin, { baseUrl: "http://localhost:4021" });
  assert.ok(seeds.tiktok, "the playground needs a TikTok seed");
  tiktokEmulator.seedFromConfig(app.store, app.baseUrl, seeds.tiktok);

  const presets = tiktok.groups.flatMap((group) => group.presets);
  assert.equal(presets.length, 24, "the console catalog should keep every preset covered");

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

    const expectedStatus = preset.label === "Approve sign-in" ? 302 : preset.label === "Upload video bytes" ? 201 : 200;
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
      const captured = capturePath.startsWith("@location.")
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
    "client_token",
    "open_id",
    "video_id",
    "publish_id",
    "upload_publish_id",
    "upload_url",
    "inbox_publish_id",
    "comment_id",
  ]) {
    assert.ok(variables.get(name), `expected ${name} to be captured`);
  }
});
