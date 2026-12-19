import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "@emulators/core";
import * as linkedinEmulator from "@emulators/linkedin";
import type { ConsolePreset } from "../lib/playground/services/types.ts";

// `seeds.ts` reads the playground origin at import time, which does not exist under Node.
Object.defineProperty(globalThis, "location", {
  value: { origin: "https://playground.emulate.local" },
  configurable: true,
});

const { linkedin } = await import("../lib/playground/services/linkedin.ts");
const { seeds } = await import("../lib/playground/seeds.ts");

function fill(template: string, variables: Map<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) => variables.get(name) ?? match);
}

function readPath(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => {
    if (current === null || typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[key];
  }, value);
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

test("every LinkedIn console preset succeeds against the playground seed", async () => {
  const app = createServer(linkedinEmulator.linkedinPlugin, { baseUrl: "http://localhost:4019" });
  linkedinEmulator.linkedinPlugin.seed!(app.store, app.baseUrl);
  assert.ok(seeds.linkedin, "the playground needs a LinkedIn seed");
  linkedinEmulator.seedFromConfig(app.store, app.baseUrl, seeds.linkedin);

  const presets: ConsolePreset[] = linkedin.groups.flatMap((group) => group.presets);
  assert.equal(presets.length, 22, "the console catalog should keep every preset covered");

  const variables = new Map<string, string>();
  let createdModernPost = false;
  for (const preset of presets) {
    const path = fill(preset.path, variables);
    const body = preset.body === undefined ? undefined : fill(preset.body, variables);
    const target = /^https?:\/\//.test(path) ? path : `http://localhost:4019${path}`;
    const response = await app.app.request(target, { method: preset.method, headers: preset.headers, body });

    if (preset.label === "Approve sign-in") {
      assert.equal(response.status, 302, `${preset.label} responded ${response.status}`);
    } else if (
      ["Create modern post", "Create legacy UGC post", "Create comment", "React to post"].includes(preset.label)
    ) {
      assert.equal(response.status, 201, `${preset.label} responded ${response.status}`);
    } else if (preset.label === "Upload image bytes") {
      assert.equal(response.status, 201, `${preset.label} responded ${response.status}`);
    } else {
      assert.equal(response.status, 200, `${preset.label} responded ${response.status}`);
    }

    if (preset.label === "Create modern post") {
      createdModernPost = true;
      assert.match(response.headers.get("x-restli-id") ?? "", /^urn:li:(share|ugcPost):\d+$/);
      assert.equal(await response.text(), "");
      continue;
    }
    if (preset.label === "Edit post commentary") {
      assert.equal(await response.text(), "");
      continue;
    }
    if (preset.label === "LinkedIn inspector") {
      assert.match(await response.text(), /LinkedIn/);
      continue;
    }

    const json = await readJson(response);
    switch (preset.label) {
      case "Read discovery document":
        assert.equal(json.issuer, "http://localhost:4019");
        break;
      case "Fetch signing keys":
        assert.ok(Array.isArray(json.keys) && json.keys.length > 0, "JWKS returned no keys");
        break;
      case "Exchange authorization code":
        assert.equal(typeof json.access_token, "string");
        assert.equal(typeof json.refresh_token, "string");
        assert.equal(typeof json.id_token, "string");
        break;
      case "Read userinfo":
        assert.equal(json.sub, "abc123");
        break;
      case "Read member profile":
        assert.equal(json.id, "abc123");
        break;
      case "Create legacy UGC post":
        assert.match(String(json.id), /^urn:li:ugcPost:\d+$/);
        break;
      case "Read post":
        assert.equal(json.author, "urn:li:person:abc123");
        break;
      case "Initialize image upload":
        assert.match(String((json.value as Record<string, unknown>).image), /^urn:li:image:/);
        break;
      case "Read image status":
        assert.equal(json.status, "AVAILABLE");
        break;
      case "Initialize document upload":
        assert.match(String((json.value as Record<string, unknown>).document), /^urn:li:document:/);
        break;
      case "Create comment":
        assert.equal(json.object, variables.get("post_urn"));
        break;
      case "List comments":
        assert.ok(Array.isArray(json.elements) && json.elements.length === 1, "expected one comment");
        break;
      case "React to post":
        assert.equal(json.reactionType, "PRAISE");
        break;
      case "Read social metadata":
        assert.equal((json.commentSummary as Record<string, unknown>).count, 1);
        assert.equal((json.reactionSummaries as Record<string, Record<string, unknown>>).PRAISE.count, 1);
        break;
      case "Lookup organization":
        assert.equal((json.elements as Record<string, unknown>[])[0].vanityName, "emulate-dev");
        break;
      case "List organization access":
        assert.equal((json.elements as Record<string, unknown>[])[0].role, "ADMINISTRATOR");
        break;
      case "Read follower statistics":
        assert.equal(
          (json.elements as Record<string, unknown>[])[0].organizationalEntity,
          "urn:li:organization:2414183",
        );
        break;
    }

    for (const [name, capturePath] of Object.entries(preset.captures ?? {})) {
      let captured: unknown;
      if (capturePath.startsWith("@location.")) {
        const key = capturePath.slice("@location.".length);
        captured = new URL(response.headers.get("location") ?? "http://invalid.local/").searchParams.get(key);
      } else {
        captured = readPath(json, capturePath);
      }
      assert.equal(typeof captured, "string", `${preset.label} did not capture ${name}`);
      assert.notEqual(captured, "", `${preset.label} captured an empty ${name}`);
      variables.set(name, captured as string);
    }
  }

  assert.equal(createdModernPost, true);
  assert.deepEqual([...variables.keys()].sort(), ["code", "image_urn", "post_urn", "token", "upload_url"]);
});
