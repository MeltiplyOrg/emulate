import { createHash, createHmac, randomBytes } from "node:crypto";
import type { Context, Store } from "@emulators/core";
import type { BlueskyActor, BlueskyBlob, BlueskyRecord } from "./entities.js";
import { getBlueskyStore } from "./store.js";

const JWT_SECRET = "emulate-local-bluesky-signing-key";
const ACCESS_SCOPES = new Set(["com.atproto.access", "com.atproto.appPass", "com.atproto.appPassPrivileged"]);
const BASE32 = "234567abcdefghijklmnopqrstuvwxyz";

export interface BlueskyAuthContext {
  actor: BlueskyActor;
  token: string;
  scope: string;
  serviceAuth: boolean;
}

export function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function xrpcError(c: Context, status: number, error: string, message: string): Response {
  return c.json({ error, message }, status);
}

export function invalidRequest(c: Context, message: string, error = "InvalidRequest"): Response {
  return xrpcError(c, 400, error, message);
}

export function authRequired(c: Context, message = "Authentication Required", error = "AuthMissing"): Response {
  return xrpcError(c, 401, error, message);
}

export function forbidden(c: Context, message = "Forbidden"): Response {
  return xrpcError(c, 403, "Forbidden", message);
}

export function notFound(c: Context, message = "Not Found", error = "NotFound"): Response {
  return xrpcError(c, 404, error, message);
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function sign(data: string): string {
  return createHmac("sha256", JWT_SECRET).update(data).digest("base64url");
}

export function makeJwt(input: {
  did: string;
  audience: string;
  scope: string;
  typ: "at+jwt" | "refresh+jwt" | "service+jwt";
  expiresInSeconds: number;
  jti?: string;
  lxm?: string;
}): { token: string; jti: string; expiresAt: number } {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + input.expiresInSeconds;
  const jti = input.jti ?? randomBytes(32).toString("base64url");
  const header = base64url(JSON.stringify({ typ: input.typ, alg: "HS256" }));
  const payload = base64url(
    JSON.stringify({
      scope: input.scope,
      sub: input.did,
      aud: input.audience,
      iat,
      exp,
      ...(input.typ !== "at+jwt" ? { jti } : {}),
      ...(input.lxm ? { lxm: input.lxm } : {}),
    }),
  );
  const body = `${header}.${payload}`;
  return { token: `${body}.${sign(body)}`, jti, expiresAt: exp * 1000 };
}

export function makeServiceJwt(input: {
  issuer: string;
  audience: string;
  expiresAtSeconds: number;
  lxm?: string;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ typ: "JWT", alg: "HS256" }));
  const payload = base64url(
    JSON.stringify({
      iat: now,
      iss: input.issuer,
      aud: input.audience,
      exp: input.expiresAtSeconds,
      ...(input.lxm ? { lxm: input.lxm } : {}),
      jti: randomBytes(8).toString("hex"),
    }),
  );
  const body = `${header}.${payload}`;
  return `${body}.${sign(body)}`;
}

export type JwtInspection =
  | { status: "valid"; payload: Record<string, unknown> }
  | { status: "malformed" }
  | { status: "bad-signature" }
  | { status: "expired"; payload: Record<string, unknown> };

export function inspectJwt(token: string): JwtInspection {
  const parts = token.split(".");
  if (parts.length !== 3) return { status: "malformed" };
  const body = `${parts[0]}.${parts[1]}`;
  if (!cryptoSafeEqual(parts[2], sign(body))) return { status: "bad-signature" };
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString()) as Record<string, unknown>;
    if (typeof payload.exp !== "number" || payload.exp * 1000 <= Date.now()) return { status: "expired", payload };
    return { status: "valid", payload };
  } catch {
    return { status: "malformed" };
  }
}

export function verifyJwt(token: string): Record<string, unknown> | null {
  const inspected = inspectJwt(token);
  return inspected.status === "valid" ? inspected.payload : null;
}

function cryptoSafeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index++) diff |= left[index] ^ right[index];
  return diff === 0;
}

export function serviceDid(baseUrl: string): string {
  return `did:web:${encodeURIComponent(new URL(baseUrl).host)}`;
}

function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

export function makeDid(seed: string): string {
  const digest = createHash("sha256").update(seed).digest();
  return `did:plc:${base32Encode(digest).slice(0, 24)}`;
}

const RFC_BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

function rfcBase32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += RFC_BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += RFC_BASE32[(value << (5 - bits)) & 31];
  return output;
}

function cidForDigest(digest: Buffer, codec: number): string {
  const binary = Buffer.concat([Buffer.from([1, codec, 0x12, 0x20]), digest]);
  return `b${rfcBase32Encode(binary)}`;
}

export function makeCid(value: unknown): string {
  const json = typeof value === "string" ? value : JSON.stringify(value);
  return cidForDigest(createHash("sha256").update(json).digest(), 0x71);
}

export function makeRawCid(bytes: Buffer): string {
  return cidForDigest(createHash("sha256").update(bytes).digest(), 0x55);
}

function s32Encode(value: number): string {
  let output = "";
  while (value) {
    output = BASE32[value % 32] + output;
    value = Math.floor(value / 32);
  }
  return output;
}

let lastTidTimestamp = 0;
let tidTimestampCount = 0;
let tidClockId: number | null = null;

export function makeTid(nowMs = Date.now()): string {
  const time = Math.max(Math.floor(nowMs), lastTidTimestamp);
  if (time === lastTidTimestamp) tidTimestampCount++;
  lastTidTimestamp = time;
  const timestamp = time * 1000 + tidTimestampCount;
  if (tidClockId === null) tidClockId = randomBytes(1)[0] % 32;
  return `${s32Encode(timestamp)}${s32Encode(tidClockId).padStart(2, "2")}`;
}

export function actorByRef(store: Store, ref: string | undefined | null): BlueskyActor | undefined {
  if (!ref) return undefined;
  const bs = getBlueskyStore(store);
  const normalized = ref.trim().replace(/^@/, "").toLowerCase();
  return (
    bs.actors.findOneBy("did", ref) ??
    bs.actors.findOneBy("handle", normalized) ??
    bs.actors.findOneBy("email", normalized) ??
    bs.actors
      .all()
      .find((actor) => actor.handle.toLowerCase() === normalized || actor.email?.toLowerCase() === normalized)
  );
}

export function didDoc(actor: BlueskyActor, baseUrl: string): Record<string, unknown> {
  return {
    "@context": ["https://www.w3.org/ns/did/v1"],
    id: actor.did,
    alsoKnownAs: [`at://${actor.handle}`],
    verificationMethod: [
      {
        id: `${actor.did}#atproto`,
        type: "Multikey",
        controller: actor.did,
        publicKeyMultibase: `z${base32Encode(createHash("sha256").update(actor.did).digest()).slice(0, 48)}`,
      },
    ],
    service: [
      {
        id: "#atproto_pds",
        type: "AtprotoPersonalDataServer",
        serviceEndpoint: baseUrl.replace(/\/$/, ""),
      },
    ],
  };
}

export function sessionBody(actor: BlueskyActor, baseUrl: string, accessJwt?: string, refreshJwt?: string) {
  return {
    ...(accessJwt ? { accessJwt } : {}),
    ...(refreshJwt ? { refreshJwt } : {}),
    handle: actor.handle,
    did: actor.did,
    didDoc: didDoc(actor, baseUrl),
    ...(actor.email ? { email: actor.email } : {}),
    emailConfirmed: actor.email_confirmed,
    emailAuthFactor: false,
    active: actor.active,
    ...(actor.active ? {} : { status: actor.status ?? "deactivated" }),
  };
}

export function authenticateBluesky(c: Context, store: Store, serviceLxm?: string): BlueskyAuthContext | null {
  const header = c.req.header("Authorization") ?? "";
  if (!/^Bearer\s+/i.test(header)) return null;
  const token = header.replace(/^Bearer\s+/i, "").trim();
  const bs = getBlueskyStore(store);

  const seeded = bs.accessTokens.findOneBy("token", token);
  if (seeded && seeded.expires_at > Date.now()) {
    const actor = actorByRef(store, seeded.did);
    if (actor) return { actor, token, scope: seeded.scope, serviceAuth: false };
  }

  const payload = verifyJwt(token);
  if (!payload) return null;

  if (serviceLxm) {
    if (typeof payload.iss !== "string" || payload.lxm !== serviceLxm) return null;
    const actor = actorByRef(store, payload.iss);
    if (!actor || !actor.active) return null;
    return { actor, token, scope: "com.atproto.service", serviceAuth: true };
  }

  if (typeof payload.sub !== "string" || typeof payload.scope !== "string") return null;
  const actor = actorByRef(store, payload.sub);
  if (!actor || !actor.active) return null;
  const scope = payload.scope;
  if (!ACCESS_SCOPES.has(scope)) return null;
  return { actor, token, scope, serviceAuth: false };
}

export function requireBlueskyAuth(c: Context, store: Store, serviceLxm?: string): BlueskyAuthContext | Response {
  const auth = authenticateBluesky(c, store, serviceLxm);
  if (auth) return auth;
  const header = c.req.header("Authorization") ?? "";
  if (!/^Bearer\s+/i.test(header)) return authRequired(c);
  const token = header.replace(/^Bearer\s+/i, "").trim();
  const inspected = inspectJwt(token);
  if (inspected.status === "expired") return invalidRequest(c, "Token has expired", "ExpiredToken");
  if (inspected.status !== "valid") return invalidRequest(c, "Token could not be verified", "InvalidToken");
  const expectedScope = serviceLxm ?? "com.atproto.access";
  if (inspected.payload.scope !== expectedScope) return invalidRequest(c, "Bad token scope", "InvalidToken");
  return invalidRequest(c, "Token could not be verified", "InvalidToken");
}

export function requireRefreshToken(c: Context, store: Store) {
  const header = c.req.header("Authorization") ?? "";
  const token = /^Bearer\s+/i.test(header) ? header.replace(/^Bearer\s+/i, "").trim() : "";
  if (!token) return null;
  const bs = getBlueskyStore(store);
  const row = bs.refreshTokens.findOneBy("token", token);
  if (!row || row.revoked) return null;
  const now = Date.now();
  const validUntil = row.grace_expires_at ?? row.expires_at;
  if (row.expires_at <= now || validUntil <= now) return null;
  const payload = verifyJwt(token);
  if (!payload || payload.scope !== "com.atproto.refresh" || payload.sub !== row.did) return null;
  return row;
}

export function validateRefreshRequest(
  c: Context,
  store: Store,
  options: { allowExpired?: boolean } = {},
): { row?: ReturnType<typeof requireRefreshToken>; response?: Response } {
  const header = c.req.header("Authorization") ?? "";
  if (!/^Bearer\s+/i.test(header)) return { response: authRequired(c) };
  const token = header.replace(/^Bearer\s+/i, "").trim();
  const inspected = inspectJwt(token);
  if (inspected.status === "malformed" || inspected.status === "bad-signature") {
    return { response: invalidRequest(c, "Token could not be verified", "InvalidToken") };
  }
  if (inspected.status === "expired" && !options.allowExpired) {
    return { response: invalidRequest(c, "Token has expired", "ExpiredToken") };
  }
  if (inspected.status !== "valid" && inspected.status !== "expired") {
    return { response: invalidRequest(c, "Token could not be verified", "InvalidToken") };
  }
  if (inspected.payload.scope !== "com.atproto.refresh" || typeof inspected.payload.sub !== "string") {
    return { response: invalidRequest(c, "Bad token scope", "InvalidToken") };
  }
  const row = requireRefreshToken(c, store);
  if (!row && !options.allowExpired) {
    return { response: invalidRequest(c, "Token has been revoked", "ExpiredToken") };
  }
  return { row: row ?? undefined };
}

export function parseAtUri(uri: string): { did: string; collection: string; rkey: string } | null {
  const match = uri.match(/^at:\/\/([^/]+)\/([^/]+)\/([^/?#]+)$/);
  if (!match) return null;
  return { did: match[1], collection: match[2], rkey: match[3] };
}

export function recordByUri(store: Store, uri: string | undefined | null): BlueskyRecord | undefined {
  if (!uri) return undefined;
  return getBlueskyStore(store).records.findOneBy("uri", uri);
}

export function recordFor(store: Store, repoDid: string, collection: string, rkey: string): BlueskyRecord | undefined {
  return getBlueskyStore(store)
    .records.all()
    .find((record) => record.repo_did === repoDid && record.collection === collection && record.rkey === rkey);
}

export function blobRef(blob: BlueskyBlob): Record<string, unknown> {
  return {
    $type: "blob",
    ref: { $link: blob.cid },
    mimeType: blob.mime_type,
    size: blob.size,
  };
}

export function parseLimit(value: string | undefined, fallback: number, max = 100): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(parsed)));
}

export function parseBoolean(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

export function queryValues(c: Context, name: string): string[] {
  return new URL(c.req.url).searchParams
    .getAll(name)
    .flatMap((value) => {
      if (value.includes(",")) return value.split(",");
      return [value];
    })
    .map((value) => value.trim())
    .filter(Boolean);
}

export function paginate<T>(c: Context, items: T[], limitDefault = 50, max = 100): { items: T[]; cursor?: string } {
  const limit = parseLimit(c.req.query("limit"), limitDefault, max);
  const cursor = c.req.query("cursor");
  const start = cursor ? Number(Buffer.from(cursor, "base64url").toString()) || 0 : 0;
  const page = items.slice(start, start + limit);
  const end = start + limit;
  return {
    items: page,
    ...(end < items.length && page.length > 0 ? { cursor: Buffer.from(String(end)).toString("base64url") } : {}),
  };
}

export function postRecords(store: Store): BlueskyRecord[] {
  return getBlueskyStore(store)
    .records.all()
    .filter((record) => record.collection === "app.bsky.feed.post")
    .sort((a, b) => b.indexed_at.localeCompare(a.indexed_at) || b.uri.localeCompare(a.uri));
}

export function recordsByCollection(store: Store, collection: string): BlueskyRecord[] {
  return getBlueskyStore(store)
    .records.all()
    .filter((record) => record.collection === collection)
    .sort((a, b) => b.indexed_at.localeCompare(a.indexed_at));
}

export function subjectUri(record: BlueskyRecord): string | undefined {
  const subject = asObject(record.value.subject);
  return typeof subject.uri === "string" ? subject.uri : undefined;
}

export function subjectDid(record: BlueskyRecord): string | undefined {
  const subject = record.value.subject;
  if (typeof subject === "string") return subject;
  const nested = asObject(subject).did;
  return typeof nested === "string" ? nested : undefined;
}

export function postMetrics(
  store: Store,
  uri: string,
): {
  likeCount: number;
  repostCount: number;
  replyCount: number;
  quoteCount: number;
  bookmarkCount: number;
} {
  const bs = getBlueskyStore(store);
  let likeCount = 0;
  let repostCount = 0;
  let replyCount = 0;
  let quoteCount = 0;
  for (const record of bs.records.all()) {
    if (record.collection === "app.bsky.feed.like" && subjectUri(record) === uri) likeCount++;
    if (record.collection === "app.bsky.feed.repost" && subjectUri(record) === uri) repostCount++;
    if (record.collection === "app.bsky.feed.post") {
      const reply = asObject(record.value.reply);
      if (asObject(reply.parent).uri === uri) replyCount++;
      const embed = asObject(record.value.embed);
      const embedded = asObject(embed.record);
      const withMedia = asObject(embed.media);
      if (
        (embed.$type === "app.bsky.embed.record" && embedded.uri === uri) ||
        (embed.$type === "app.bsky.embed.recordWithMedia" &&
          (embedded.uri === uri || asObject(withMedia.record).uri === uri))
      ) {
        quoteCount++;
      }
    }
  }
  return { likeCount, repostCount, replyCount, quoteCount, bookmarkCount: 0 };
}

function verificationState() {
  return { verifications: [], verifiedStatus: "none", trustedVerifierStatus: "none" };
}

export function actorViewerState(
  store: Store,
  actor: BlueskyActor,
  viewerDid?: string,
): Record<string, unknown> | undefined {
  if (!viewerDid) return undefined;
  const bs = getBlueskyStore(store);
  const following = bs.records
    .all()
    .find(
      (record) =>
        record.collection === "app.bsky.graph.follow" &&
        record.repo_did === viewerDid &&
        subjectDid(record) === actor.did,
    );
  const followedBy = bs.records
    .all()
    .find(
      (record) =>
        record.collection === "app.bsky.graph.follow" &&
        record.repo_did === actor.did &&
        subjectDid(record) === viewerDid,
    );
  const blocking = bs.records
    .all()
    .find(
      (record) =>
        record.collection === "app.bsky.graph.block" &&
        record.repo_did === viewerDid &&
        subjectDid(record) === actor.did,
    );
  return {
    muted: false,
    blockedBy: false,
    ...(blocking ? { blocking: blocking.uri } : {}),
    ...(following ? { following: following.uri } : {}),
    ...(followedBy ? { followedBy: followedBy.uri } : {}),
  };
}

function dynamicActorCounts(store: Store, actor: BlueskyActor) {
  const bs = getBlueskyStore(store);
  const posts = bs.records
    .all()
    .filter((record) => record.repo_did === actor.did && record.collection === "app.bsky.feed.post").length;
  const follows = bs.records
    .all()
    .filter((record) => record.repo_did === actor.did && record.collection === "app.bsky.graph.follow").length;
  const followers = bs.records
    .all()
    .filter((record) => record.collection === "app.bsky.graph.follow" && subjectDid(record) === actor.did).length;
  return {
    postsCount: actor.posts_count + posts,
    followsCount: actor.follows_count + follows,
    followersCount: actor.followers_count + followers,
  };
}

export function profileViewBasic(store: Store, actor: BlueskyActor, viewerDid?: string): Record<string, unknown> {
  return {
    did: actor.did,
    handle: actor.handle,
    ...(actor.display_name ? { displayName: actor.display_name } : {}),
    ...(actor.pronouns ? { pronouns: actor.pronouns } : {}),
    ...(actor.avatar ? { avatar: actor.avatar } : {}),
    ...(actor.banner ? { banner: actor.banner } : {}),
    associated: { lists: 0, feedgens: 0, starterPacks: 0, labeler: false },
    viewer: actorViewerState(store, actor, viewerDid),
    labels: [],
    createdAt: actor.created_at,
    verification: verificationState(),
  };
}

export function profileView(store: Store, actor: BlueskyActor, viewerDid?: string): Record<string, unknown> {
  return {
    ...profileViewBasic(store, actor, viewerDid),
    ...(actor.description ? { description: actor.description } : {}),
    indexedAt: actor.indexed_at,
  };
}

export function profileViewDetailed(store: Store, actor: BlueskyActor, viewerDid?: string): Record<string, unknown> {
  const counts = dynamicActorCounts(store, actor);
  return {
    ...profileView(store, actor, viewerDid),
    ...(actor.website ? { website: actor.website } : {}),
    ...counts,
  };
}

function blobUrl(baseUrl: string, record: BlueskyRecord, blobInput: unknown): string | undefined {
  const blob = asObject(blobInput);
  const link = asObject(blob.ref).$link;
  return typeof link === "string"
    ? `${baseUrl}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(record.repo_did)}&cid=${encodeURIComponent(link)}`
    : undefined;
}

export function embedView(
  store: Store,
  baseUrl: string,
  record: BlueskyRecord,
  viewerDid?: string,
  depth = 0,
): Record<string, unknown> | undefined {
  const embed = asObject(record.value.embed);
  const type = embed.$type;
  if (type === "app.bsky.embed.images" && Array.isArray(embed.images)) {
    return {
      $type: "app.bsky.embed.images#view",
      images: embed.images.map((imageInput) => {
        const image = asObject(imageInput);
        const url = blobUrl(baseUrl, record, image.image);
        return {
          ...(url ? { thumb: url, fullsize: url } : {}),
          alt: typeof image.alt === "string" ? image.alt : "",
          ...(image.aspectRatio ? { aspectRatio: image.aspectRatio } : {}),
        };
      }),
    };
  }
  if (type === "app.bsky.embed.video") {
    const url = blobUrl(baseUrl, record, embed.video);
    const cid = asObject(asObject(embed.video).ref).$link;
    return {
      $type: "app.bsky.embed.video#view",
      ...(typeof cid === "string" ? { cid } : {}),
      ...(url ? { playlist: url, thumbnail: url } : {}),
      ...(typeof embed.alt === "string" ? { alt: embed.alt } : {}),
      ...(embed.aspectRatio ? { aspectRatio: embed.aspectRatio } : {}),
    };
  }
  if (type === "app.bsky.embed.external") {
    const external = asObject(embed.external);
    return {
      $type: "app.bsky.embed.external#view",
      external: {
        uri: external.uri,
        title: external.title,
        description: external.description,
        ...(blobUrl(baseUrl, record, external.thumb) ? { thumb: blobUrl(baseUrl, record, external.thumb) } : {}),
      },
    };
  }
  if ((type === "app.bsky.embed.record" || type === "app.bsky.embed.recordWithMedia") && depth < 2) {
    const embeddedRef = asObject(embed.record);
    const embedded = recordByUri(store, typeof embeddedRef.uri === "string" ? embeddedRef.uri : undefined);
    const embeddedView = embedded
      ? {
          $type: "app.bsky.embed.record#viewRecord",
          uri: embedded.uri,
          cid: embedded.cid,
          author:
            embedded.repo_did === record.repo_did
              ? profileViewBasic(store, actorByRef(store, embedded.repo_did)!, viewerDid)
              : profileViewBasic(store, actorByRef(store, embedded.repo_did)!, viewerDid),
          value: embedded.value,
          labels: [],
          indexedAt: embedded.indexed_at,
        }
      : { $type: "app.bsky.embed.record#viewNotFound", uri: embeddedRef.uri, notFound: true };
    if (type === "app.bsky.embed.record") {
      return { $type: "app.bsky.embed.record#view", record: embeddedView };
    }
    const mediaRecord = { ...record, value: { ...record.value, embed: asObject(embed.media) } } as BlueskyRecord;
    return {
      $type: "app.bsky.embed.recordWithMedia#view",
      record: embeddedView,
      media: embedView(store, baseUrl, mediaRecord, viewerDid, depth + 1),
    };
  }
  return undefined;
}

export function postViewerState(
  store: Store,
  record: BlueskyRecord,
  viewerDid?: string,
): Record<string, unknown> | undefined {
  if (!viewerDid) return undefined;
  const bs = getBlueskyStore(store);
  const like = bs.records
    .all()
    .find(
      (row) => row.collection === "app.bsky.feed.like" && row.repo_did === viewerDid && subjectUri(row) === record.uri,
    );
  const repost = bs.records
    .all()
    .find(
      (row) =>
        row.collection === "app.bsky.feed.repost" && row.repo_did === viewerDid && subjectUri(row) === record.uri,
    );
  return {
    ...(repost ? { repost: repost.uri } : {}),
    ...(like ? { like: like.uri } : {}),
    bookmarked: false,
    threadMuted: false,
    replyDisabled: false,
    embeddingDisabled: false,
    pinned: false,
  };
}

export function postView(
  store: Store,
  baseUrl: string,
  record: BlueskyRecord,
  viewerDid?: string,
  depth = 0,
): Record<string, unknown> {
  const author = actorByRef(store, record.repo_did);
  const metrics = postMetrics(store, record.uri);
  return {
    uri: record.uri,
    cid: record.cid,
    author: author ? profileViewBasic(store, author, viewerDid) : { did: record.repo_did, handle: "handle.invalid" },
    record: record.value,
    ...(depth < 2 ? { embed: embedView(store, baseUrl, record, viewerDid, depth) } : {}),
    bookmarkCount: metrics.bookmarkCount,
    replyCount: metrics.replyCount,
    repostCount: metrics.repostCount,
    likeCount: metrics.likeCount,
    quoteCount: metrics.quoteCount,
    indexedAt: record.indexed_at,
    viewer: postViewerState(store, record, viewerDid),
    labels: [],
  };
}

export function graphemeLength(text: string): number {
  const SegmenterCtor = Intl.Segmenter;
  if (!SegmenterCtor) return Array.from(text).length;
  return Array.from(new SegmenterCtor(undefined, { granularity: "grapheme" }).segment(text)).length;
}

export function validatePostRecord(store: Store, record: Record<string, unknown>): string | null {
  if (typeof record.text !== "string") return "Record must have a text string";
  if (typeof record.createdAt !== "string" || Number.isNaN(Date.parse(record.createdAt))) {
    return "Record must have a valid createdAt datetime";
  }
  if (Buffer.byteLength(record.text, "utf8") > 3000 || graphemeLength(record.text) > 300) {
    return "Post text is too long";
  }
  if (
    record.langs !== undefined &&
    (!Array.isArray(record.langs) || record.langs.length > 3 || record.langs.some((lang) => typeof lang !== "string"))
  ) {
    return "Post langs must be an array of at most 3 languages";
  }
  if (
    record.tags !== undefined &&
    (!Array.isArray(record.tags) || record.tags.length > 8 || record.tags.some((tag) => typeof tag !== "string"))
  ) {
    return "Post tags must be an array of at most 8 strings";
  }
  if (record.reply !== undefined) {
    const reply = asObject(record.reply);
    for (const key of ["root", "parent"]) {
      const ref = asObject(reply[key]);
      if (typeof ref.uri !== "string" || typeof ref.cid !== "string")
        return `Post reply.${key} must be a strong reference`;
    }
  }
  if (record.facets !== undefined && !Array.isArray(record.facets)) return "Post facets must be an array";
  if (record.embed !== undefined) {
    const embed = asObject(record.embed);
    if (embed.$type === "app.bsky.embed.images") {
      if (!Array.isArray(embed.images) || embed.images.length > 4) return "Image embeds must contain at most 4 images";
      for (const imageInput of embed.images) {
        const image = asObject(imageInput);
        if (typeof image.alt !== "string") return "Embedded images require alt text";
        const blobInput = asObject(image.image);
        const cid = asObject(blobInput.ref).$link;
        const blob = typeof cid === "string" ? getBlueskyStore(store).blobs.findOneBy("cid", cid) : undefined;
        if (!blob) return "Embedded image references an unknown blob";
        if (!blob.mime_type.startsWith("image/")) return "Embedded image blob must use an image media type";
        if (blob.size > 2_000_000) return "Embedded image blob exceeds 2000000 bytes";
      }
    } else if (embed.$type === "app.bsky.embed.video") {
      const blobInput = asObject(embed.video);
      const cid = asObject(blobInput.ref).$link;
      const blob = typeof cid === "string" ? getBlueskyStore(store).blobs.findOneBy("cid", cid) : undefined;
      if (!blob) {
        const videoJob = getBlueskyStore(store)
          .videoJobs.all()
          .find((job) => asObject(job.blob?.ref).$link === cid);
        if (!videoJob) return "Embedded video references an unknown blob";
      } else {
        if (blob.mime_type !== "video/mp4") return "Embedded video blob must use video/mp4";
        if (blob.size > 300_000_000) return "Embedded video blob exceeds 300000000 bytes";
      }
    } else if (embed.$type === "app.bsky.embed.external") {
      const external = asObject(embed.external);
      if (
        typeof external.uri !== "string" ||
        typeof external.title !== "string" ||
        typeof external.description !== "string"
      ) {
        return "External embeds require uri, title, and description";
      }
    } else if (embed.$type !== "app.bsky.embed.record" && embed.$type !== "app.bsky.embed.recordWithMedia") {
      return "Unsupported post embed type";
    }
  }
  return null;
}

export function bumpCommit(store: Store, did: string): { cid: string; rev: string } {
  const key = `bluesky.commit.${did}`;
  const count = (store.getData<number>(key) ?? 0) + 1;
  store.setData(key, count);
  const rev = makeTid(Date.now() + count);
  return { cid: makeCid(`${did}:${rev}:${count}`), rev };
}

export function writeNotification(
  store: Store,
  input: Omit<
    Parameters<ReturnType<typeof getBlueskyStore>["notifications"]["insert"]>[0],
    "uri" | "cid" | "is_read" | "indexed_at"
  >,
): void {
  if (input.author_did === input.recipient_did) return;
  const bs = getBlueskyStore(store);
  const uri = `at://emulate.local/app.bsky.notification/${makeTid()}`;
  bs.notifications.insert({
    ...input,
    uri,
    cid: makeCid({ uri, input }),
    is_read: false,
    indexed_at: new Date().toISOString(),
  });
}

export function afterRecordWrite(store: Store, record: BlueskyRecord, action: "create" | "update" | "delete"): void {
  const bs = getBlueskyStore(store);
  const actor = actorByRef(store, record.repo_did);
  if (actor && record.collection === "app.bsky.actor.profile" && action !== "delete") {
    const value = record.value;
    bs.actors.update(actor.id, {
      display_name: typeof value.displayName === "string" ? value.displayName : actor.display_name,
      description: typeof value.description === "string" ? value.description : actor.description,
      pronouns: typeof value.pronouns === "string" ? value.pronouns : actor.pronouns,
      website: typeof value.website === "string" ? value.website : actor.website,
    });
  }

  if (action === "delete") {
    for (const notification of bs.notifications.all()) {
      if (notification.record.uri === record.uri || notification.reason_subject === record.uri) {
        bs.notifications.delete(notification.id);
      }
    }
    return;
  }

  if (record.collection === "app.bsky.feed.like" || record.collection === "app.bsky.feed.repost") {
    const subject = subjectUri(record);
    const target = recordByUri(store, subject);
    if (target) {
      writeNotification(store, {
        author_did: record.repo_did,
        recipient_did: target.repo_did,
        reason: record.collection === "app.bsky.feed.like" ? "like" : "repost",
        reason_subject: target.uri,
        record: record.value,
      });
    }
  }

  if (record.collection === "app.bsky.graph.follow") {
    const targetDid = subjectDid(record);
    if (typeof targetDid === "string") {
      writeNotification(store, {
        author_did: record.repo_did,
        recipient_did: targetDid,
        reason: "follow",
        reason_subject: null,
        record: record.value,
      });
    }
  }

  if (record.collection === "app.bsky.feed.post") {
    const reply = asObject(record.value.reply);
    const parentUri = asObject(reply.parent).uri;
    const parent = recordByUri(store, typeof parentUri === "string" ? parentUri : undefined);
    if (parent) {
      writeNotification(store, {
        author_did: record.repo_did,
        recipient_did: parent.repo_did,
        reason: "reply",
        reason_subject: parent.uri,
        record: record.value,
      });
    }
    const embed = asObject(record.value.embed);
    const embeddedUri = asObject(embed.record).uri;
    const embedded = recordByUri(store, typeof embeddedUri === "string" ? embeddedUri : undefined);
    if (embedded && embedded.uri !== parent?.uri) {
      writeNotification(store, {
        author_did: record.repo_did,
        recipient_did: embedded.repo_did,
        reason: "quote",
        reason_subject: embedded.uri,
        record: record.value,
      });
    }
    if (Array.isArray(record.value.facets)) {
      for (const facetInput of record.value.facets) {
        const features = asObject(facetInput).features;
        if (!Array.isArray(features)) continue;
        for (const featureInput of features) {
          const feature = asObject(featureInput);
          if (feature.$type !== "app.bsky.richtext.facet#mention" || typeof feature.did !== "string") continue;
          if (feature.did === parent?.repo_did) continue;
          writeNotification(store, {
            author_did: record.repo_did,
            recipient_did: feature.did,
            reason: "mention",
            reason_subject: record.uri,
            record: record.value,
          });
        }
      }
    }
  }
}
