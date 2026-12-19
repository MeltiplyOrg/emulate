import type { Context, RouteContext } from "@emulators/core";
import { getLinkedInStore } from "../store.js";
import {
  authenticateLinkedIn,
  canUseAuthor,
  forbidden,
  invalidRequest,
  mediaId,
  normalizeUrnParam,
  notFound,
  parseRestliList,
  randomToken,
  unprocessable,
} from "../helpers.js";
import type { LinkedInMedia, LinkedInMediaKind } from "../entities.js";

const VIDEO_PART_SIZE = 4 * 1024 * 1024;
const UPLOAD_TTL_MS = 60 * 60 * 1000;

function uploadUrl(baseUrl: string, media: LinkedInMedia, part = 0): string {
  return `${baseUrl}/mediaUpload/${media.kind}/${media.media_id}/${part}?ut=${encodeURIComponent(media.upload_token)}`;
}

function downloadUrl(baseUrl: string, media: LinkedInMedia): string | undefined {
  return media.data || Object.keys(media.parts).length > 0
    ? `${baseUrl}/mediaDownload/${media.kind}/${media.media_id}`
    : undefined;
}

function mediaToApi(baseUrl: string, media: LinkedInMedia): Record<string, unknown> {
  const download = downloadUrl(baseUrl, media);
  const common: Record<string, unknown> = {
    id: media.urn,
    owner: media.owner,
    status: media.status,
    ...(download ? { downloadUrl: download, downloadUrlExpiresAt: Date.now() + UPLOAD_TTL_MS } : {}),
    ...(media.media_library_metadata ? { mediaLibraryMetadata: media.media_library_metadata } : {}),
  };
  if (media.kind === "image") {
    return {
      ...common,
      aspectRatioWidth: 16,
      aspectRatioHeight: 9,
      ...(media.alt_text ? { altText: media.alt_text } : {}),
    };
  }
  if (media.kind === "video") return { ...common, duration: 1000, aspectRatioWidth: 16, aspectRatioHeight: 9 };
  if (media.kind === "document") return common;
  return {
    ...common,
    status: media.finalized ? "ALLOWED" : media.status,
    recipes: media.recipes.map((recipe) => ({ recipe, status: media.finalized ? "AVAILABLE" : "WAITING_UPLOAD" })),
  };
}

function findMedia(store: RouteContext["store"], urnOrId: string): LinkedInMedia | undefined {
  const ls = getLinkedInStore(store);
  const value = normalizeUrnParam(urnOrId);
  return ls.media.findOneBy("urn", value) ?? ls.media.findOneBy("media_id", value.split(":").pop() ?? value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function combinedMediaData(media: LinkedInMedia): string {
  if (media.data) return media.data;
  const hex = Object.keys(media.parts)
    .sort((a, b) => Number(a) - Number(b))
    .map((part) => media.parts[part])
    .join("");
  return hex ? Buffer.from(hex, "hex").toString("base64") : "";
}

export function mediaRoutes(ctx: RouteContext): void {
  const { app, store, baseUrl } = ctx;
  const ls = getLinkedInStore(store);

  const requireOwner = (c: Context, owner: string) => {
    const authenticated = authenticateLinkedIn(c, store, ctx.tokenMap);
    if (!authenticated) return forbidden(c, "A valid bearer token is required.");
    if (!canUseAuthor(store, authenticated, owner))
      return forbidden(c, "The token cannot upload media for this owner.");
    return null;
  };

  const createMedia = (
    kind: LinkedInMediaKind,
    owner: string,
    input: {
      fileSizeBytes?: number;
      mediaLibraryMetadata?: Record<string, unknown> | null;
      recipes?: string[];
      legacy?: boolean;
    } = {},
  ): LinkedInMedia => {
    const id = mediaId();
    const urn = input.legacy || kind === "asset" ? `urn:li:digitalmediaAsset:${id}` : `urn:li:${kind}:${id}`;
    return ls.media.insert({
      media_id: id,
      urn,
      kind: input.legacy ? "asset" : kind,
      owner,
      status: "WAITING_UPLOAD",
      upload_token: randomToken("liu"),
      upload_expires_at: Date.now() + UPLOAD_TTL_MS,
      file_size_bytes: input.fileSizeBytes ?? null,
      data: "",
      parts: {},
      finalized: false,
      mime_type: "application/octet-stream",
      alt_text: null,
      recipes: input.recipes ?? [],
      media_library_metadata: input.mediaLibraryMetadata ?? null,
    });
  };

  const initializeImageOrDocument = (kind: "image" | "document") => {
    app.post(`/rest/${kind}s`, async (c) => {
      if ((c.req.query("action") ?? "") !== "initializeUpload") return invalidRequest(c, "Unsupported action.");
      const body = asRecord(await c.req.json().catch(() => ({})));
      const request = asRecord(body.initializeUploadRequest);
      const owner = typeof request.owner === "string" ? request.owner : "";
      if (!owner) return invalidRequest(c, "initializeUploadRequest.owner is required.");
      const rejection = requireOwner(c, owner);
      if (rejection) return rejection;
      const media = createMedia(kind, owner, { mediaLibraryMetadata: asRecord(request.mediaLibraryMetadata) });
      return c.json({
        value: {
          uploadUrlExpiresAt: media.upload_expires_at,
          uploadUrl: uploadUrl(baseUrl, media),
          [kind]: media.urn,
        },
      });
    });
  };

  initializeImageOrDocument("image");
  initializeImageOrDocument("document");

  app.post("/rest/videos", async (c) => {
    const action = c.req.query("action") ?? "";
    const authenticated = authenticateLinkedIn(c, store, ctx.tokenMap);
    if (!authenticated) return forbidden(c, "A valid bearer token is required.");

    if (action === "initializeUpload") {
      const body = asRecord(await c.req.json().catch(() => ({})));
      const request = asRecord(body.initializeUploadRequest);
      const owner = typeof request.owner === "string" ? request.owner : "";
      if (!owner) return invalidRequest(c, "initializeUploadRequest.owner is required.");
      const rejection = requireOwner(c, owner);
      if (rejection) return rejection;
      const size = Number(request.fileSizeBytes);
      if (!Number.isFinite(size) || size <= 0)
        return invalidRequest(c, "initializeUploadRequest.fileSizeBytes is required for videos.");
      const media = createMedia("video", owner, {
        fileSizeBytes: size,
        mediaLibraryMetadata: asRecord(request.mediaLibraryMetadata),
      });
      const instructions = [];
      for (let firstByte = 0, part = 0; firstByte < size; firstByte += VIDEO_PART_SIZE, part += 1) {
        instructions.push({
          uploadUrl: uploadUrl(baseUrl, media, part),
          firstByte,
          lastByte: Math.min(firstByte + VIDEO_PART_SIZE, size) - 1,
        });
      }
      return c.json({
        value: {
          video: media.urn,
          uploadToken: media.upload_token,
          uploadUrlsExpireAt: media.upload_expires_at,
          uploadInstructions: instructions,
        },
      });
    }

    if (action !== "finalizeUpload") return invalidRequest(c, "Unsupported action.");
    const body = asRecord(await c.req.json().catch(() => ({})));
    const request = asRecord(body.finalizeUploadRequest);
    const urn = typeof request.video === "string" ? request.video : "";
    const media = findMedia(store, urn);
    if (!media || media.kind !== "video") return notFound(c, "Video not found.");
    if (request.uploadToken !== "" && request.uploadToken !== media.upload_token)
      return invalidRequest(c, "The uploadToken does not match this video upload.");
    if (Object.keys(media.parts).length === 0) return unprocessable(c, "No video bytes have been uploaded.");
    ls.media.update(media.id, { finalized: true, status: "AVAILABLE", data: combinedMediaData(media) });
    return c.body(null, 200);
  });

  const readModern = (kind: "image" | "video" | "document") => {
    app.get(`/rest/${kind}s/:urn`, (c) => {
      const media = findMedia(store, c.req.param("urn"));
      if (!media || media.kind !== kind) return notFound(c, `${kind} not found.`);
      return c.json(mediaToApi(baseUrl, media));
    });
    app.get(`/rest/${kind}s`, (c) => {
      const ids = parseRestliList(c.req.query("ids"));
      if (ids.length === 0) return invalidRequest(c, "ids=List(...) is required.");
      const rows = ids
        .map((urn) => findMedia(store, urn))
        .filter((row): row is LinkedInMedia => Boolean(row && row.kind === kind));
      return c.json({
        statuses: {},
        results: Object.fromEntries(rows.map((row) => [row.urn, mediaToApi(baseUrl, row)])),
        errors: {},
      });
    });
    app.post(`/rest/${kind}s/:urn`, async (c) => {
      if ((c.req.header("X-Restli-Method") ?? "").toUpperCase() !== "PARTIAL_UPDATE") {
        return invalidRequest(c, "X-Restli-Method must be PARTIAL_UPDATE.");
      }
      const media = findMedia(store, c.req.param("urn"));
      if (!media || media.kind !== kind) return notFound(c, `${kind} not found.`);
      const body = asRecord(await c.req.json().catch(() => ({})));
      const set = asRecord(asRecord(body.patch).$set);
      const updates: Partial<LinkedInMedia> = {};
      if (typeof set.altText === "string") updates.alt_text = set.altText;
      ls.media.update(media.id, updates);
      return c.body(null, 200);
    });
  };

  readModern("image");
  readModern("video");
  readModern("document");

  const registerAsset = async (c: Context) => {
    if ((c.req.query("action") ?? "") !== "registerUpload") return invalidRequest(c, "Unsupported action.");
    const body = asRecord(await c.req.json().catch(() => ({})));
    const request = asRecord(body.registerUploadRequest);
    const owner = typeof request.owner === "string" ? request.owner : "";
    if (!owner) return invalidRequest(c, "registerUploadRequest.owner is required.");
    const rejection = requireOwner(c, owner);
    if (rejection) return rejection;
    const recipes = Array.isArray(request.recipes)
      ? request.recipes.filter((item): item is string => typeof item === "string")
      : [];
    const media = createMedia("asset", owner, { recipes, legacy: true });
    return c.json({
      value: {
        uploadMechanism: {
          "com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest": {
            headers: recipes.some((recipe) => recipe.includes("image")) ? { "media-type-family": "STILLIMAGE" } : {},
            uploadUrl: uploadUrl(baseUrl, media),
          },
        },
        mediaArtifact: `urn:li:digitalmediaMediaArtifact:(${media.urn},urn:li:digitalmediaMediaArtifactClass:feedshare-uploadedImage)`,
        asset: media.urn,
        assetRealTimeTopic: `urn:li-realtime:digitalmediaAssetUpdatesTopic:${media.urn}`,
      },
    });
  };
  app.post("/v2/assets", registerAsset);
  app.post("/rest/assets", registerAsset);

  const readAsset = (c: Context) => {
    const media = findMedia(store, c.req.param("urn"));
    if (!media || media.kind !== "asset") return notFound(c, "Asset not found.");
    return c.json(mediaToApi(baseUrl, media));
  };
  app.get("/v2/assets/:urn", readAsset);
  app.get("/rest/assets/:urn", readAsset);

  const upload = async (c: Context) => {
    const media = ls.media.findOneBy("media_id", c.req.param("id"));
    if (!media) return notFound(c, "Upload not found.");
    if ((c.req.query("ut") ?? "") !== media.upload_token) return forbidden(c, "The upload URL is invalid or expired.");
    if (media.upload_expires_at <= Date.now()) return forbidden(c, "The upload URL is expired.");
    const bytes = Buffer.from(await c.req.arrayBuffer());
    if (bytes.length === 0) return invalidRequest(c, "The upload body is empty.");

    if (media.kind === "video") {
      const part = c.req.param("part") ?? "0";
      const encoded = bytes.toString("hex");
      const parts = { ...media.parts, [part]: (media.parts[part] ?? "") + encoded };
      ls.media.update(media.id, { parts, status: "PROCESSING" });
      return new Response(null, {
        status: 201,
        headers: { ETag: `"${media.upload_token}-${part}-${parts[part].length}"` },
      });
    }

    ls.media.update(media.id, {
      data: bytes.toString("base64"),
      finalized: true,
      status: media.kind === "asset" ? "ALLOWED" : "AVAILABLE",
      mime_type: c.req.header("Content-Type") || media.mime_type,
    });
    return c.body(null, 201);
  };
  app.put("/mediaUpload/:kind/:id/:part", upload);
  app.post("/mediaUpload/:kind/:id/:part", upload);

  app.get("/mediaDownload/:kind/:id", (c) => {
    const media = ls.media.findOneBy("media_id", c.req.param("id"));
    if (!media) return notFound(c, "Media not found.");
    const data = combinedMediaData(media);
    if (!data) return notFound(c, "Media bytes are not available.");
    const bytes = Buffer.from(data, "base64");
    return new Response(bytes, {
      headers: { "Content-Type": media.mime_type, "Content-Length": String(bytes.length) },
    });
  });
}
