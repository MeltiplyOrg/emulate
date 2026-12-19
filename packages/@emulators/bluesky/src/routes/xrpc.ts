import type { Context, RouteContext, Store } from "@emulators/core";
import type { BlueskyRecord } from "../entities.js";
import {
  actorByRef,
  afterRecordWrite,
  asObject,
  blobRef,
  bumpCommit,
  didDoc,
  forbidden,
  invalidRequest,
  makeCid,
  makeJwt,
  makeServiceJwt,
  makeRawCid,
  makeTid,
  notFound,
  paginate,
  parseBoolean,
  recordFor,
  requireBlueskyAuth,
  validateRefreshRequest,
  serviceDid,
  sessionBody,
  validatePostRecord,
  xrpcError,
} from "../helpers.js";
import { getBlueskyStore } from "../store.js";

function jsonError(c: Context): Response {
  return invalidRequest(c, "The request body must be a JSON object");
}

async function rejectUnexpectedBody(c: Context): Promise<Response | null> {
  const body = await c.req.arrayBuffer().catch(() => null);
  if (body && body.byteLength > 0) return invalidRequest(c, "A request body was provided when none was expected");
  return null;
}

async function jsonBody(c: Context): Promise<Record<string, unknown> | null> {
  const body = await c.req.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

function requiredString(body: Record<string, unknown>, key: string): string | null {
  const value = body[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function validateKnownRecord(store: Store, collection: string, record: Record<string, unknown>): string | null {
  const type = typeof record.$type === "string" ? record.$type : undefined;
  if (type && type !== collection) return `Record type ${type} does not match collection ${collection}`;
  if (collection === "app.bsky.feed.post") return validatePostRecord(store, record);
  if (collection === "app.bsky.feed.like" || collection === "app.bsky.feed.repost") {
    const subject = asObject(record.subject);
    if (typeof subject.uri !== "string" || typeof subject.cid !== "string")
      return "Record subject must be a strong reference";
    if (typeof record.createdAt !== "string") return "Record must have a createdAt datetime";
  }
  if (collection === "app.bsky.graph.follow" || collection === "app.bsky.graph.block") {
    if (typeof record.subject !== "string" || !record.subject.startsWith("did:")) return "Record subject must be a DID";
    if (typeof record.createdAt !== "string") return "Record must have a createdAt datetime";
  }
  return null;
}

function writeRecord(
  store: Store,
  input: {
    repo: string;
    collection: string;
    record: Record<string, unknown>;
    rkey?: string;
    validate?: boolean;
    mode: "create" | "update";
  },
): { record?: BlueskyRecord; error?: string; status?: number } {
  if (!/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/.test(input.collection))
    return { error: "Collection must be a valid NSID", status: 400 };
  if (input.rkey !== undefined && (input.rkey.length === 0 || input.rkey.length > 512 || input.rkey.includes("/"))) {
    return { error: "Record key is invalid", status: 400 };
  }
  if (input.validate !== false) {
    const validationError = validateKnownRecord(store, input.collection, input.record);
    if (validationError) return { error: validationError, status: 400 };
  }

  const rkey = input.rkey ?? makeTid();
  const existing = recordFor(store, input.repo, input.collection, rkey);
  if (input.mode === "create" && existing) return { error: "Record already exists", status: 400 };
  if (input.mode === "update" && input.rkey === undefined) return { error: "Record key is required", status: 400 };

  const uri = `at://${input.repo}/${input.collection}/${rkey}`;
  const value = { ...input.record, $type: input.record.$type ?? input.collection };
  const cid = makeCid({ uri, value });
  const bs = getBlueskyStore(store);
  let row: BlueskyRecord | undefined;
  if (existing) {
    row = bs.records.update(existing.id, {
      cid,
      value,
      indexed_at: existing.indexed_at,
      validation_status: "valid",
    });
  } else {
    row = bs.records.insert({
      uri,
      cid,
      repo_did: input.repo,
      collection: input.collection,
      rkey,
      value,
      indexed_at: new Date().toISOString(),
      validation_status: "valid",
    });
  }
  if (!row) return { error: "Record write failed", status: 500 };
  afterRecordWrite(store, row, existing ? "update" : "create");
  return { record: row };
}

function writeResult(record: BlueskyRecord) {
  return { uri: record.uri, cid: record.cid, validationStatus: record.validation_status };
}

function writeOutput(store: Store, record: BlueskyRecord) {
  return { ...writeResult(record), commit: bumpCommit(store, record.repo_did) };
}

function resolveOwnedRepo(c: Context, store: Store, repoInput: string): { did?: string; response?: Response } {
  const auth = requireBlueskyAuth(c, store);
  if (auth instanceof Response) return { response: auth };
  const repo = actorByRef(store, repoInput);
  if (!repo) return { response: invalidRequest(c, `Could not find repo: ${repoInput}`, "RepoNotFound") };
  if (repo.did !== auth.actor.did)
    return { response: forbidden(c, "Repository writes are limited to the authenticated account") };
  return { did: repo.did };
}

function applyWrite(
  c: Context,
  store: Store,
  input: {
    repo: string;
    collection: unknown;
    rkey?: unknown;
    record?: unknown;
    validate?: boolean;
    mode: "create" | "update";
  },
): { output?: Record<string, unknown>; response?: Response } {
  if (typeof input.collection !== "string") return { response: invalidRequest(c, "Write collection must be a string") };
  if (!input.record || typeof input.record !== "object" || Array.isArray(input.record)) {
    return { response: invalidRequest(c, "Write record must be an object") };
  }
  const result = writeRecord(store, {
    repo: input.repo,
    collection: input.collection,
    record: input.record as Record<string, unknown>,
    rkey: typeof input.rkey === "string" ? input.rkey : undefined,
    validate: input.validate,
    mode: input.mode,
  });
  if (!result.record) return { response: invalidRequest(c, result.error ?? "Record write failed") };
  return { output: writeResult(result.record) };
}

function deleteRecord(
  store: Store,
  repo: string,
  collection: unknown,
  rkey: unknown,
): { found: boolean; error?: string } {
  if (typeof collection !== "string" || typeof rkey !== "string")
    return { found: false, error: "Collection and rkey are required" };
  const existing = recordFor(store, repo, collection, rkey);
  if (!existing) return { found: false };
  getBlueskyStore(store).records.delete(existing.id);
  afterRecordWrite(store, existing, "delete");
  return { found: true };
}

function makeVideoBlob(store: Store, jobId: string): Record<string, unknown> | null {
  const bs = getBlueskyStore(store);
  const job = bs.videoJobs.findOneBy("job_id", jobId);
  if (!job) return null;
  if (job.blob) return job.blob;
  const cid = makeRawCid(Buffer.from(job.data, "base64"));
  let blob = bs.blobs.findOneBy("cid", cid);
  if (!blob) {
    blob = bs.blobs.insert({
      cid,
      did: job.did,
      mime_type: job.mime_type,
      size: job.size,
      data: job.data,
      permanent: true,
    });
  }
  const ref = blobRef(blob);
  bs.videoJobs.update(job.id, { blob: ref, state: "JOB_STATE_COMPLETED", progress: 100 });
  return ref;
}

function videoJobStatus(store: Store, jobId: string): Record<string, unknown> | null {
  const bs = getBlueskyStore(store);
  const job = bs.videoJobs.findOneBy("job_id", jobId);
  if (!job) return null;
  let state = job.state;
  let progress = job.progress;
  let blob = job.blob;
  if (state !== "JOB_STATE_FAILED") {
    const elapsed = Date.now() - new Date(job.created_at).getTime();
    if (elapsed >= 1000) {
      blob = makeVideoBlob(store, jobId);
      state = "JOB_STATE_COMPLETED";
      progress = 100;
    } else if (elapsed > 100) {
      state = "JOB_STATE_PROGRESS";
      progress = Math.max(progress, Math.min(95, Math.floor(elapsed / 10)));
      bs.videoJobs.update(job.id, { state, progress });
    }
  }
  return {
    jobId: job.job_id,
    did: job.did,
    state,
    ...(progress ? { progress } : {}),
    ...(blob ? { blob } : {}),
    ...(job.error ? { error: job.error } : {}),
    ...(job.message ? { message: job.message } : {}),
  };
}

export function xrpcRoutes(ctx: RouteContext): void {
  const { app, store, baseUrl } = ctx;
  const bs = getBlueskyStore(store);

  app.post("/xrpc/com.atproto.server.createSession", async (c) => {
    const body = await jsonBody(c);
    if (!body) return jsonError(c);
    const identifier = requiredString(body, "identifier");
    const password = requiredString(body, "password");
    if (!identifier || !password) return invalidRequest(c, "identifier and password are required");
    const actor = actorByRef(store, identifier);
    if (!actor || actor.password !== password) {
      return xrpcError(c, 401, "AuthenticationRequired", "Invalid identifier or password");
    }
    if (!actor.active && body.allowTakendown !== true) {
      return xrpcError(c, 401, "AccountTakedown", "Account has been taken down");
    }

    const audience = serviceDid(baseUrl);
    const scope = "com.atproto.appPass";
    const access = makeJwt({ did: actor.did, audience, scope, typ: "at+jwt", expiresInSeconds: 120 * 60 });
    const refresh = makeJwt({
      did: actor.did,
      audience,
      scope: "com.atproto.refresh",
      typ: "refresh+jwt",
      expiresInSeconds: 90 * 24 * 60 * 60,
    });
    bs.refreshTokens.insert({
      token: refresh.token,
      next_token: null,
      did: actor.did,
      jti: refresh.jti,
      expires_at: refresh.expiresAt,
      grace_expires_at: null,
      revoked: false,
      scope,
    });
    return c.json(sessionBody(actor, baseUrl, access.token, refresh.token));
  });

  app.post("/xrpc/com.atproto.server.refreshSession", async (c) => {
    const unexpectedBody = await rejectUnexpectedBody(c);
    if (unexpectedBody) return unexpectedBody;
    const validated = validateRefreshRequest(c, store);
    if (validated.response) return validated.response;
    const row = validated.row!;
    const actor = actorByRef(store, row.did);
    if (!actor || !actor.active) return xrpcError(c, 401, "AccountTakedown", "Account has been taken down");

    let refreshToken = row.next_token ? bs.refreshTokens.findOneBy("token", row.next_token) : undefined;
    if (!refreshToken) {
      const audience = serviceDid(baseUrl);
      const refresh = makeJwt({
        did: actor.did,
        audience,
        scope: "com.atproto.refresh",
        typ: "refresh+jwt",
        expiresInSeconds: 90 * 24 * 60 * 60,
      });
      refreshToken = bs.refreshTokens.insert({
        token: refresh.token,
        next_token: null,
        did: actor.did,
        jti: refresh.jti,
        expires_at: refresh.expiresAt,
        grace_expires_at: null,
        revoked: false,
        scope: row.scope,
      });
      bs.refreshTokens.update(row.id, {
        next_token: refresh.token,
        grace_expires_at: Math.min(row.expires_at, Date.now() + 2 * 60 * 60 * 1000),
      });
    }

    const access = makeJwt({
      did: actor.did,
      audience: serviceDid(baseUrl),
      scope: row.scope,
      typ: "at+jwt",
      expiresInSeconds: 120 * 60,
    });
    return c.json(sessionBody(actor, baseUrl, access.token, refreshToken.token));
  });

  app.get("/xrpc/com.atproto.server.getSession", (c) => {
    const auth = requireBlueskyAuth(c, store);
    if (auth instanceof Response) return auth;
    return c.json(sessionBody(auth.actor, baseUrl));
  });

  app.post("/xrpc/com.atproto.server.deleteSession", async (c) => {
    const unexpectedBody = await rejectUnexpectedBody(c);
    if (unexpectedBody) return unexpectedBody;
    const validated = validateRefreshRequest(c, store, { allowExpired: true });
    if (validated.response) return validated.response;
    const header = c.req.header("Authorization") ?? "";
    const token = header.replace(/^Bearer\s+/i, "").trim();
    const row = bs.refreshTokens.findOneBy("token", token);
    if (row) bs.refreshTokens.update(row.id, { revoked: true });
    return c.body(null, 200);
  });

  app.get("/xrpc/com.atproto.server.describeServer", (c) => {
    return c.json({
      did: serviceDid(baseUrl),
      availableUserDomains: [".bsky.social"],
      inviteCodeRequired: false,
      phoneVerificationRequired: false,
      blobUploadLimit: 5 * 1024 * 1024,
    });
  });

  app.get("/xrpc/com.atproto.server.getServiceAuth", (c) => {
    const auth = requireBlueskyAuth(c, store);
    if (auth instanceof Response) return auth;
    const aud = c.req.query("aud");
    if (!aud) return invalidRequest(c, "aud is required");
    if (!/^did:[a-z0-9]+:[A-Za-z0-9._:%-]+(?:#[A-Za-z0-9._-]+)?$/.test(aud)) {
      return invalidRequest(c, "aud must be a valid atproto DID or did#serviceId reference");
    }
    const requestedExp = Number(c.req.query("exp"));
    const now = Math.floor(Date.now() / 1000);
    const exp = Number.isFinite(requestedExp) && requestedExp > 0 ? Math.floor(requestedExp) : now + 60;
    const lxm = c.req.query("lxm");
    const lifetimeMs = exp * 1000 - Date.now();
    if (lifetimeMs < 0) return invalidRequest(c, "expiration is in past", "BadExpiration");
    if (lifetimeMs > 60 * 60 * 1000) {
      return invalidRequest(
        c,
        "cannot request a token with an expiration more than an hour in the future",
        "BadExpiration",
      );
    }
    if (!lxm && lifetimeMs > 60 * 1000) {
      return invalidRequest(
        c,
        "cannot request a method-less token with an expiration more than a minute in the future",
        "BadExpiration",
      );
    }
    return c.json({ token: makeServiceJwt({ issuer: auth.actor.did, audience: aud, expiresAtSeconds: exp, lxm }) });
  });

  app.get("/xrpc/com.atproto.identity.resolveHandle", (c) => {
    const handle = c.req.query("handle");
    if (!handle) return invalidRequest(c, "handle is required");
    const actor = actorByRef(store, handle);
    if (!actor) return invalidRequest(c, "Unable to resolve handle", "HandleNotFound");
    return c.json({ did: actor.did });
  });

  app.get("/xrpc/com.atproto.repo.describeRepo", (c) => {
    const repo = actorByRef(store, c.req.query("repo"));
    if (!repo) return invalidRequest(c, `Could not find repo: ${c.req.query("repo")}`, "RepoNotFound");
    const collections = [
      ...new Set(
        bs.records
          .all()
          .filter((record) => record.repo_did === repo.did)
          .map((record) => record.collection),
      ),
    ].sort();
    return c.json({
      handle: repo.handle,
      did: repo.did,
      didDoc: didDoc(repo, baseUrl),
      collections,
      handleIsCorrect: true,
    });
  });

  app.post("/xrpc/com.atproto.repo.createRecord", async (c) => {
    const body = await jsonBody(c);
    if (!body) return jsonError(c);
    const repoInput = requiredString(body, "repo");
    const collection = requiredString(body, "collection");
    if (!repoInput || !collection) return invalidRequest(c, "repo and collection are required");
    const owned = resolveOwnedRepo(c, store, repoInput);
    if (owned.response) return owned.response;
    if (!body.record || typeof body.record !== "object" || Array.isArray(body.record))
      return invalidRequest(c, "record must be an object");
    const result = writeRecord(store, {
      repo: owned.did!,
      collection,
      record: body.record as Record<string, unknown>,
      rkey: typeof body.rkey === "string" ? body.rkey : undefined,
      validate: typeof body.validate === "boolean" ? body.validate : undefined,
      mode: "create",
    });
    if (!result.record) return invalidRequest(c, result.error ?? "Record write failed");
    return c.json(writeOutput(store, result.record));
  });

  app.post("/xrpc/com.atproto.repo.putRecord", async (c) => {
    const body = await jsonBody(c);
    if (!body) return jsonError(c);
    const repoInput = requiredString(body, "repo");
    const collection = requiredString(body, "collection");
    const rkey = requiredString(body, "rkey");
    if (!repoInput || !collection || !rkey) return invalidRequest(c, "repo, collection, and rkey are required");
    const owned = resolveOwnedRepo(c, store, repoInput);
    if (owned.response) return owned.response;
    if (!body.record || typeof body.record !== "object" || Array.isArray(body.record))
      return invalidRequest(c, "record must be an object");
    const existing = recordFor(store, owned.did!, collection, rkey);
    if (body.swapRecord !== undefined && body.swapRecord !== null && body.swapRecord !== existing?.cid) {
      return invalidRequest(c, "swapRecord did not match current record", "InvalidSwap");
    }
    const result = writeRecord(store, {
      repo: owned.did!,
      collection,
      record: body.record as Record<string, unknown>,
      rkey,
      validate: typeof body.validate === "boolean" ? body.validate : undefined,
      mode: "update",
    });
    if (!result.record) return invalidRequest(c, result.error ?? "Record write failed");
    return c.json(writeOutput(store, result.record));
  });

  app.post("/xrpc/com.atproto.repo.deleteRecord", async (c) => {
    const body = await jsonBody(c);
    if (!body) return jsonError(c);
    const repoInput = requiredString(body, "repo");
    const collection = requiredString(body, "collection");
    const rkey = requiredString(body, "rkey");
    if (!repoInput || !collection || !rkey) return invalidRequest(c, "repo, collection, and rkey are required");
    const owned = resolveOwnedRepo(c, store, repoInput);
    if (owned.response) return owned.response;
    const existing = recordFor(store, owned.did!, collection, rkey);
    if (body.swapRecord !== undefined && body.swapRecord !== existing?.cid) {
      return invalidRequest(c, "swapRecord did not match current record", "InvalidSwap");
    }
    const deleted = deleteRecord(store, owned.did!, collection, rkey);
    return c.json(deleted.found ? { commit: bumpCommit(store, owned.did!) } : {});
  });

  app.post("/xrpc/com.atproto.repo.applyWrites", async (c) => {
    const body = await jsonBody(c);
    if (!body) return jsonError(c);
    const repoInput = requiredString(body, "repo");
    if (!repoInput || !Array.isArray(body.writes)) return invalidRequest(c, "repo and writes are required");
    if (body.writes.length > 200) return invalidRequest(c, "Too many writes. Max: 200");
    const owned = resolveOwnedRepo(c, store, repoInput);
    if (owned.response) return owned.response;
    const beforeWrites = store.snapshot();
    const results: Array<Record<string, unknown>> = [];
    let changed = false;
    for (const writeInput of body.writes) {
      const write = asObject(writeInput);
      const type = typeof write.$type === "string" ? write.$type : "";
      const isCreate = type.endsWith("#create") || (!type && write.value !== undefined && write.rkey === undefined);
      const isUpdate =
        type.endsWith("#update") || (!type && write.value !== undefined && typeof write.rkey === "string");
      const isDelete = type.endsWith("#delete") || (!type && write.value === undefined);
      if (isCreate && !isUpdate) {
        const result = applyWrite(c, store, {
          repo: owned.did!,
          collection: write.collection,
          rkey: write.rkey,
          record: write.value,
          validate: typeof body.validate === "boolean" ? body.validate : undefined,
          mode: "create",
        });
        if (result.response) {
          store.restore(beforeWrites);
          return result.response;
        }
        changed = true;
        results.push({
          uri: result.output!.uri,
          cid: result.output!.cid,
          validationStatus: result.output!.validationStatus,
          $type: "com.atproto.repo.applyWrites#createResult",
        });
      } else if (isUpdate && !isCreate) {
        const result = applyWrite(c, store, {
          repo: owned.did!,
          collection: write.collection,
          rkey: write.rkey,
          record: write.value,
          validate: typeof body.validate === "boolean" ? body.validate : undefined,
          mode: "update",
        });
        if (result.response) {
          store.restore(beforeWrites);
          return result.response;
        }
        changed = true;
        results.push({
          uri: result.output!.uri,
          cid: result.output!.cid,
          validationStatus: result.output!.validationStatus,
          $type: "com.atproto.repo.applyWrites#updateResult",
        });
      } else if (isDelete) {
        const deleted = deleteRecord(store, owned.did!, write.collection, write.rkey);
        if (deleted.found) changed = true;
        results.push({ $type: "com.atproto.repo.applyWrites#deleteResult" });
      } else {
        store.restore(beforeWrites);
        return invalidRequest(c, "Writes must be create, update, or delete operations");
      }
    }
    return c.json({ ...(changed ? { commit: bumpCommit(store, owned.did!) } : {}), results });
  });

  app.get("/xrpc/com.atproto.repo.getRecord", (c) => {
    const repo = actorByRef(store, c.req.query("repo"));
    const collection = c.req.query("collection");
    const rkey = c.req.query("rkey");
    if (!repo || !collection || !rkey) return invalidRequest(c, "repo, collection, and rkey are required");
    const record = recordFor(store, repo.did, collection, rkey);
    if (!record) return invalidRequest(c, "Record not found", "RecordNotFound");
    return c.json({ uri: record.uri, cid: record.cid, value: record.value });
  });

  app.get("/xrpc/com.atproto.repo.listRecords", (c) => {
    const repo = actorByRef(store, c.req.query("repo"));
    const collection = c.req.query("collection");
    if (!repo || !collection) return invalidRequest(c, "repo and collection are required");
    const reverse = parseBoolean(c.req.query("reverse")) ?? false;
    const records = bs.records
      .all()
      .filter((record) => record.repo_did === repo.did && record.collection === collection)
      .sort((a, b) => (reverse ? a.rkey.localeCompare(b.rkey) : b.rkey.localeCompare(a.rkey)));
    const page = paginate(c, records, 50, 100);
    return c.json({
      records: page.items.map((record) => ({ uri: record.uri, cid: record.cid, value: record.value })),
      ...(page.cursor ? { cursor: page.cursor } : {}),
    });
  });

  app.post("/xrpc/com.atproto.repo.uploadBlob", async (c) => {
    const auth = requireBlueskyAuth(c, store);
    if (auth instanceof Response) return auth;
    const mimeType =
      (c.req.header("Content-Type") ?? "application/octet-stream").split(";")[0].trim() || "application/octet-stream";
    const bytes = Buffer.from(await c.req.arrayBuffer());
    if (bytes.length === 0) return invalidRequest(c, "Blob body is required");
    if (bytes.length > 5 * 1024 * 1024) return xrpcError(c, 413, "PayloadTooLarge", "Blob exceeds 5242880 bytes");
    const cid = makeRawCid(bytes);
    let blob = bs.blobs.findOneBy("cid", cid);
    if (!blob) {
      blob = bs.blobs.insert({
        cid,
        did: auth.actor.did,
        mime_type: mimeType,
        size: bytes.length,
        data: bytes.toString("base64"),
        permanent: false,
      });
    }
    return c.json({ blob: blobRef(blob) });
  });

  app.get("/xrpc/com.atproto.sync.getBlob", (c) => {
    const did = c.req.query("did");
    const cid = c.req.query("cid");
    if (!did || !cid) return invalidRequest(c, "did and cid are required");
    const blob = bs.blobs.all().find((row) => row.did === did && row.cid === cid) ?? bs.blobs.findOneBy("cid", cid);
    if (!blob) return notFound(c, "Blob not found", "BlobNotFound");
    return c.file(Buffer.from(blob.data, "base64"), blob.mime_type);
  });

  app.get("/xrpc/app.bsky.video.getUploadLimits", (c) => {
    let auth = requireBlueskyAuth(c, store);
    if (auth instanceof Response) auth = requireBlueskyAuth(c, store, "app.bsky.video.getUploadLimits");
    if (auth instanceof Response) return auth;
    return c.json({ canUpload: true, remainingDailyVideos: 100, remainingDailyBytes: 10_000_000_000 });
  });

  app.post("/xrpc/app.bsky.video.uploadVideo", async (c) => {
    const auth = requireBlueskyAuth(c, store, "com.atproto.repo.uploadBlob");
    if (auth instanceof Response) return auth;
    const did = c.req.query("did");
    if (!did || did !== auth.actor.did) return invalidRequest(c, "did must match the authenticated account");
    const mimeType = (c.req.header("Content-Type") ?? "video/mp4").split(";")[0].trim();
    if (mimeType !== "video/mp4") return xrpcError(c, 415, "UnsupportedMediaType", "Video uploads must use video/mp4");
    const bytes = Buffer.from(await c.req.arrayBuffer());
    if (bytes.length === 0) return invalidRequest(c, "Video body is required");
    if (bytes.length > 300_000_000) return xrpcError(c, 413, "PayloadTooLarge", "Video exceeds 300000000 bytes");
    const fingerprint = makeCid({ did, data: bytes.toString("base64"), mimeType });
    const existing = bs.videoJobs
      .all()
      .find(
        (job) => job.did === did && makeCid({ did: job.did, data: job.data, mimeType: job.mime_type }) === fingerprint,
      );
    if (existing) {
      const jobStatus = videoJobStatus(store, existing.job_id)!;
      return c.json({ jobId: existing.job_id, state: jobStatus.state, jobStatus }, 409);
    }
    const jobId = makeTid();
    bs.videoJobs.insert({
      job_id: jobId,
      did,
      state: "JOB_STATE_CREATED",
      progress: 0,
      blob: null,
      mime_type: mimeType,
      size: bytes.length,
      data: bytes.toString("base64"),
      error: null,
      message: null,
    });
    const jobStatus = videoJobStatus(store, jobId)!;
    return c.json({ jobId, state: jobStatus.state, jobStatus });
  });

  app.get("/xrpc/app.bsky.video.getJobStatus", (c) => {
    const jobId = c.req.query("jobId");
    if (!jobId) return invalidRequest(c, "jobId is required");
    const jobStatus = videoJobStatus(store, jobId);
    if (!jobStatus) return notFound(c, "Video job not found", "JobNotFound");
    return c.json({ jobStatus });
  });
}
