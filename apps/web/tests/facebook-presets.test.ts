import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "@emulators/core";
import * as facebookEmulator from "@emulators/facebook";

// `seeds.ts` reads the playground origin at import time, which does not exist under Node.
Object.defineProperty(globalThis, "location", {
  value: { origin: "https://playground.emulate.local" },
  configurable: true,
});

const { facebook } = await import("../lib/playground/services/facebook.ts");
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

test("every Facebook console preset succeeds against the playground seed", async () => {
  const app = createServer(facebookEmulator.facebookPlugin, { baseUrl: "http://localhost:4020" });
  assert.ok(seeds.facebook, "the playground needs a Facebook seed");
  facebookEmulator.seedFromConfig(app.store, app.baseUrl, seeds.facebook);

  const presets = facebook.groups.flatMap((group) => group.presets);
  assert.equal(presets.length, 28, "the console catalog should keep every preset covered");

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

    const expectedStatus = preset.label === "Approve sign-in" ? 302 : 200;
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

  for (const name of ["code", "user_id", "page_id", "post_id", "feed_post_id", "comment_id", "photo_id"]) {
    assert.ok(variables.get(name), `expected ${name} to be captured`);
  }
});
