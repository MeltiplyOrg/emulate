import type { RouteContext } from "@emulators/core";
import {
  advanceMediaProcessing,
  forbidden,
  invalidRequest,
  mediaUploadData,
  nextXId,
  requireXAuth,
  resourceNotFound,
} from "../helpers.js";
import { getXStore } from "../store.js";
import type { XMedia } from "../entities.js";

const VALID_CATEGORIES = new Set([
  "amplify_video",
  "dm_gif",
  "dm_image",
  "dm_video",
  "subtitles",
  "tweet_gif",
  "tweet_image",
  "tweet_video",
]);

function inferType(mimeType: string, category: string): XMedia["type"] {
  if (category === "subtitles") return "subtitle";
  if (mimeType.startsWith("video/") || category.endsWith("video") || category === "amplify_video") return "video";
  if (mimeType === "image/gif" || category.endsWith("gif")) return "animated_gif";
  return "photo";
}

function validateCategory(category: string): boolean {
  return VALID_CATEGORIES.has(category);
}

function maxBytes(type: XMedia["type"]): number {
  if (type === "photo") return 5 * 1024 * 1024;
  if (type === "animated_gif") return 15 * 1024 * 1024;
  return 512 * 1024 * 1024;
}

export function createMedia(
  ctx: RouteContext,
  userId: string,
  input: {
    mimeType: string;
    category: string;
    size: number;
    totalBytes?: number;
    data?: string;
    finalized?: boolean;
    processing?: boolean;
  },
): XMedia {
  const xs = getXStore(ctx.store);
  const id = nextXId(ctx.store);
  const type = inferType(input.mimeType, input.category);
  const processingRequired = input.processing ?? (type === "video" || type === "animated_gif");
  return xs.media.insert({
    media_id: id,
    media_key: `3_${id}`,
    user_id: userId,
    type,
    mime_type: input.mimeType || "application/octet-stream",
    media_category: input.category,
    data: input.data ?? "",
    size: input.size,
    total_bytes: input.totalBytes ?? input.size,
    uploaded_bytes: input.data ? input.size : 0,
    segment_indexes: [],
    finalized: input.finalized ?? true,
    processing_state: processingRequired && (input.finalized ?? true) ? "pending" : null,
    processing_started_at: processingRequired ? Date.now() : null,
    alt_text: null,
    width: type === "photo" ? 1200 : 1280,
    height: type === "photo" ? 675 : 720,
    duration_ms: type === "video" || type === "animated_gif" ? 1000 : null,
    expires_at: Date.now() + 24 * 60 * 60 * 1000,
    additional_owners: [],
  });
}

async function bodyBytes(value: unknown): Promise<Buffer> {
  if (value instanceof File) return Buffer.from(await value.arrayBuffer());
  if (value instanceof Blob) return Buffer.from(await value.arrayBuffer());
  if (typeof value === "string") return Buffer.from(value, "base64");
  if (value && typeof value === "object" && "arrayBuffer" in value && typeof value.arrayBuffer === "function") {
    return Buffer.from(await value.arrayBuffer());
  }
  return Buffer.alloc(0);
}

type MultipartValue = File | Blob | string;

function multipartBoundary(contentType: string): string | null {
  const match = /(?:^|;)\s*boundary=(?:("([^"]+)")|([^;]+))/i.exec(contentType);
  return match ? (match[2] ?? match[3] ?? "").trim() : null;
}

function dispositionParams(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(";").slice(1)) {
    const equals = part.indexOf("=");
    if (equals < 0) continue;
    const key = part.slice(0, equals).trim().toLowerCase();
    let value = part.slice(equals + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1).replace(/\\(["\\])/g, "$1");
    out[key] = value;
  }
  return out;
}

function appendMultipartValue(
  form: Record<string, MultipartValue | MultipartValue[]>,
  key: string,
  value: MultipartValue,
) {
  const existing = form[key];
  if (existing === undefined) form[key] = value;
  else if (Array.isArray(existing)) existing.push(value);
  else form[key] = [existing, value];
}

function binaryContentType(contentType: string): boolean {
  const type = contentType.toLowerCase();
  if (!type) return false;
  return !(
    type.startsWith("text/") ||
    type.includes("json") ||
    type.includes("xml") ||
    type.includes("x-www-form-urlencoded")
  );
}

/** Parses multipart bodies without text-decoding binary fields that omit a filename, as produced by twitter-api-v2. */
async function parseBinaryMultipart(c: Parameters<Parameters<RouteContext["app"]["get"]>[1]>[0]) {
  const contentType = c.req.header("Content-Type") ?? "";
  const boundary = multipartBoundary(contentType);
  const form: Record<string, MultipartValue | MultipartValue[]> = {};
  if (!boundary) return form;
  const body = Buffer.from(await c.req.arrayBuffer());
  const marker = Buffer.from(`--${boundary}`);
  const closeMarker = Buffer.from(`\r\n--${boundary}`);
  let cursor = body.indexOf(marker);
  while (cursor >= 0) {
    cursor += marker.length;
    if (body.subarray(cursor, cursor + 2).toString() === "--") break;
    if (body.subarray(cursor, cursor + 2).toString() !== "\r\n") break;
    cursor += 2;
    const headersEnd = body.indexOf("\r\n\r\n", cursor);
    if (headersEnd < 0) break;
    const headers = body
      .subarray(cursor, headersEnd)
      .toString("latin1")
      .split("\r\n")
      .map((line) => {
        const colon = line.indexOf(":");
        return colon < 0 ? null : ([line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()] as const);
      })
      .filter((line): line is readonly [string, string] => line !== null);
    const contentStart = headersEnd + 4;
    const contentEnd = body.indexOf(closeMarker, contentStart);
    if (contentEnd < 0) break;
    const bytes = body.subarray(contentStart, contentEnd);
    const headerMap = new Map(headers);
    const disposition = dispositionParams(headerMap.get("content-disposition") ?? "");
    const name = disposition.name;
    if (name) {
      const type = headerMap.get("content-type") ?? "";
      let value: MultipartValue;
      if (disposition.filename !== undefined) value = new File([bytes], disposition.filename, { type });
      else if (binaryContentType(type)) value = new Blob([bytes], { type });
      else value = bytes.toString("utf8");
      appendMultipartValue(form, name, value);
    }
    cursor = contentEnd + 2;
  }
  return form;
}

async function parseMediaForm(c: Parameters<Parameters<RouteContext["app"]["get"]>[1]>[0]) {
  const contentType = c.req.header("Content-Type") ?? "";
  if (contentType.includes("multipart/form-data")) return parseBinaryMultipart(c);
  return c.req.parseBody();
}

function mediaOr404(c: Parameters<Parameters<RouteContext["app"]["get"]>[1]>[0], ctx: RouteContext, id: string) {
  const xs = getXStore(ctx.store);
  return xs.media.findOneBy("media_id", id) ?? xs.media.findOneBy("media_key", id) ?? resourceNotFound(c, "media", id);
}

export function mediaRoutes(ctx: RouteContext): void {
  const { app, store, tokenMap } = ctx;
  const xs = getXStore(store);

  app.post("/2/media/upload", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const contentType = c.req.header("Content-Type") ?? "";
    if (!contentType.includes("multipart/form-data")) {
      return invalidRequest(c, "Media uploads must use multipart/form-data.");
    }
    const form = await parseMediaForm(c);
    const command = typeof form.command === "string" ? form.command.toUpperCase() : "";
    if (command) {
      if (command === "INIT") {
        const totalBytes = Number(form.total_bytes);
        const mimeType = String(form.media_type ?? "");
        const category = String(form.media_category ?? "tweet_image");
        if (!mimeType || !Number.isFinite(totalBytes) || totalBytes <= 0)
          return invalidRequest(c, "`media_type` and `total_bytes` are required.");
        if (!validateCategory(category))
          return invalidRequest(c, "The media_category is invalid.", { parameter: "media_category" });
        const type = inferType(mimeType, category);
        if (totalBytes > maxBytes(type))
          return invalidRequest(c, "The media is too large.", { parameter: "total_bytes" });
        const media = createMedia(ctx, auth.user.x_id, {
          mimeType,
          category,
          size: 0,
          totalBytes,
          finalized: false,
          processing: false,
        });
        return c.json({ data: mediaUploadData(media, false), errors: [] });
      }

      const media = xs.media.findOneBy("media_id", String(form.media_id ?? ""));
      if (!media) return resourceNotFound(c, "media", String(form.media_id ?? ""));
      if (media.user_id !== auth.user.x_id) return forbidden(c, "You can only modify your own uploads.");
      if (command === "APPEND") {
        const segmentIndex = Number(form.segment_index);
        const bytes = await bodyBytes(form.media ?? form.media_data);
        if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex > 999) {
          return invalidRequest(c, "`segment_index` must be an integer between 0 and 999.", {
            parameter: "segment_index",
          });
        }
        if (bytes.length === 0) return invalidRequest(c, "The media segment is empty.", { parameter: "media" });
        if (bytes.length > 5 * 1024 * 1024)
          return invalidRequest(c, "A media segment cannot exceed 5 MB.", { parameter: "media" });
        if (!media.segment_indexes.includes(segmentIndex)) {
          const segments = store.getData<Record<string, string>>(`x.media.segments.${media.media_id}`) ?? {};
          segments[String(segmentIndex)] = bytes.toString("base64");
          store.setData(`x.media.segments.${media.media_id}`, segments);
          xs.media.update(media.id, {
            uploaded_bytes: media.uploaded_bytes + bytes.length,
            segment_indexes: [...media.segment_indexes, segmentIndex].sort((a, b) => a - b),
          });
        }
        return c.json({ data: { expires_at: Math.floor(media.expires_at / 1000) }, errors: [] });
      }
      if (command === "FINALIZE") {
        if (media.finalized) return c.json({ data: mediaUploadData(media), errors: [] });
        if (media.uploaded_bytes < media.total_bytes)
          return invalidRequest(c, "Not all media bytes have been uploaded.");
        const segments = store.getData<Record<string, string>>(`x.media.segments.${media.media_id}`) ?? {};
        const data = Buffer.concat(
          media.segment_indexes.map((index) => Buffer.from(segments[String(index)] ?? "", "base64")),
        ).toString("base64");
        const processingRequired = media.type === "video" || media.type === "animated_gif";
        xs.media.update(media.id, {
          finalized: true,
          data,
          size: media.uploaded_bytes,
          processing_state: processingRequired ? "pending" : "succeeded",
          processing_started_at: processingRequired ? Date.now() : null,
        });
        const updated = xs.media.get(media.id)!;
        return c.json({ data: mediaUploadData(updated, processingRequired), errors: [] });
      }
      return invalidRequest(c, "Unsupported media upload command.", { parameter: "command" });
    }

    const category = typeof form.media_category === "string" ? form.media_category : "tweet_image";
    if (!validateCategory(category))
      return invalidRequest(c, "The media_category is invalid.", { parameter: "media_category" });
    const bytes = await bodyBytes(form.media);
    if (bytes.length === 0) return invalidRequest(c, "The media field is required.", { parameter: "media" });
    const mimeType =
      form.media instanceof File ? form.media.type || "application/octet-stream" : "application/octet-stream";
    const type = inferType(mimeType, category);
    if (bytes.length > maxBytes(type)) return invalidRequest(c, "The media is too large.", { parameter: "media" });
    const media = createMedia(ctx, auth.user.x_id, {
      mimeType,
      category,
      size: bytes.length,
      data: bytes.toString("base64"),
      finalized: true,
    });
    if (typeof form.additional_owners === "string" && form.additional_owners) {
      media.additional_owners = form.additional_owners.split(",").filter(Boolean);
      xs.media.update(media.id, { additional_owners: media.additional_owners });
    }
    return c.json({ data: mediaUploadData(media, false), errors: [] });
  });

  app.post("/2/media/upload/initialize", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => ({}));
    const totalBytes = Number(body.total_bytes);
    const mimeType = String(body.media_type ?? "");
    const category = String(body.media_category ?? "tweet_image");
    if (!mimeType || !Number.isFinite(totalBytes) || totalBytes <= 0)
      return invalidRequest(c, "`media_type` and `total_bytes` are required.");
    if (!validateCategory(category))
      return invalidRequest(c, "The media_category is invalid.", { parameter: "media_category" });
    const type = inferType(mimeType, category);
    if (totalBytes > maxBytes(type)) return invalidRequest(c, "The media is too large.", { parameter: "total_bytes" });
    const media = createMedia(ctx, auth.user.x_id, {
      mimeType,
      category,
      size: 0,
      totalBytes,
      finalized: false,
      processing: false,
    });
    return c.json({ data: mediaUploadData(media, false), errors: [] });
  });

  app.post("/2/media/upload/:id/append", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const media = mediaOr404(c, ctx, c.req.param("id"));
    if (media instanceof Response) return media;
    if (media.user_id !== auth.user.x_id) return forbidden(c, "You can only append to your own uploads.");
    if (media.finalized) return invalidRequest(c, "This upload has already been finalized.");

    const contentType = c.req.header("Content-Type") ?? "";
    let bytes: Buffer<ArrayBufferLike> = Buffer.alloc(0);
    let segmentIndex = Number(c.req.query("segment_index"));
    if (contentType.includes("multipart/form-data")) {
      const form = await parseMediaForm(c);
      bytes = await bodyBytes(form.media);
      if (!Number.isFinite(segmentIndex)) segmentIndex = Number(form.segment_index);
    } else {
      bytes = Buffer.from(await c.req.arrayBuffer());
    }
    if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex > 999) {
      return invalidRequest(c, "`segment_index` must be an integer between 0 and 999.", { parameter: "segment_index" });
    }
    if (bytes.length === 0) return invalidRequest(c, "The media segment is empty.", { parameter: "media" });
    if (bytes.length > 5 * 1024 * 1024)
      return invalidRequest(c, "A media segment cannot exceed 5 MB.", { parameter: "media" });
    if (media.segment_indexes.includes(segmentIndex)) {
      return c.json({ data: { expires_at: Math.floor(media.expires_at / 1000) }, errors: [] });
    }
    const segments = store.getData<Record<string, string>>(`x.media.segments.${media.media_id}`) ?? {};
    segments[String(segmentIndex)] = bytes.toString("base64");
    store.setData(`x.media.segments.${media.media_id}`, segments);
    xs.media.update(media.id, {
      uploaded_bytes: media.uploaded_bytes + bytes.length,
      segment_indexes: [...media.segment_indexes, segmentIndex].sort((a, b) => a - b),
    });
    return c.json({ data: { expires_at: Math.floor(media.expires_at / 1000) }, errors: [] });
  });

  app.post("/2/media/upload/:id/finalize", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const media = mediaOr404(c, ctx, c.req.param("id"));
    if (media instanceof Response) return media;
    if (media.user_id !== auth.user.x_id) return forbidden(c, "You can only finalize your own uploads.");
    if (media.finalized) return c.json({ data: mediaUploadData(media) });
    if (media.uploaded_bytes < media.total_bytes) return invalidRequest(c, "Not all media bytes have been uploaded.");
    const segments = store.getData<Record<string, string>>(`x.media.segments.${media.media_id}`) ?? {};
    const data = Buffer.concat(
      media.segment_indexes.map((index) => Buffer.from(segments[String(index)] ?? "", "base64")),
    ).toString("base64");
    const processingRequired = media.type === "video" || media.type === "animated_gif";
    xs.media.update(media.id, {
      finalized: true,
      data,
      size: media.uploaded_bytes,
      processing_state: processingRequired ? "pending" : "succeeded",
      processing_started_at: processingRequired ? Date.now() : null,
    });
    const updated = xs.media.get(media.id)!;
    return c.json({ data: mediaUploadData(updated, processingRequired) });
  });

  app.get("/2/media/upload", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    if ((c.req.query("command") ?? "").toUpperCase() !== "STATUS")
      return invalidRequest(c, "Only command=STATUS is supported on this endpoint.");
    const media = mediaOr404(c, ctx, c.req.query("media_id") ?? "");
    if (media instanceof Response) return media;
    advanceMediaProcessing(media);
    xs.media.update(media.id, { processing_state: media.processing_state });
    return c.json({
      data: {
        id: media.media_id,
        media_key: media.media_key,
        processing_info: mediaUploadData(media).processing_info ?? { state: "succeeded", progress_percent: 100 },
      },
    });
  });

  app.post("/2/media/metadata", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => ({}));
    const id = String(body.id ?? body.media_id ?? "");
    const media = xs.media.findOneBy("media_id", id);
    if (!media) return resourceNotFound(c, "media", id);
    if (media.user_id !== auth.user.x_id) return forbidden(c, "You can only modify your own media.");
    const text = String(body.metadata?.alt_text?.text ?? body.alt_text?.text ?? "");
    if (text.length > 1000)
      return invalidRequest(c, "Alt text cannot exceed 1000 characters.", { parameter: "metadata.alt_text.text" });
    xs.media.update(media.id, { alt_text: text });
    return c.json({});
  });

  app.post("/1.1/media/upload.json", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const contentType = c.req.header("Content-Type") ?? "";
    const form =
      contentType.includes("multipart/form-data") || contentType.includes("application/x-www-form-urlencoded")
        ? await parseMediaForm(c)
        : {};
    const command = String(form.command ?? "").toUpperCase();

    if (!command) {
      let bytes: Buffer<ArrayBufferLike> = Buffer.alloc(0);
      if (form.media) bytes = await bodyBytes(form.media);
      else if (typeof form.media_data === "string") bytes = Buffer.from(form.media_data, "base64");
      if (bytes.length === 0) return invalidRequest(c, "The media field is required.", { parameter: "media" });
      const mimeType =
        form.media instanceof File ? form.media.type || "application/octet-stream" : "application/octet-stream";
      const category = typeof form.media_category === "string" ? form.media_category : "tweet_image";
      const media = createMedia(ctx, auth.user.x_id, {
        mimeType,
        category,
        size: bytes.length,
        data: bytes.toString("base64"),
        finalized: true,
      });
      return c.json(
        {
          media_id: Number(media.media_id),
          media_id_string: media.media_id,
          media_key: media.media_key,
          size: media.size,
          expires_after_secs: 86400,
          image: { image_type: mimeType, w: media.width, h: media.height },
        },
        201,
      );
    }

    if (command === "INIT") {
      const totalBytes = Number(form.total_bytes);
      const mimeType = String(form.media_type ?? "");
      const category = String(form.media_category ?? "tweet_image");
      if (!mimeType || !Number.isFinite(totalBytes) || totalBytes <= 0)
        return invalidRequest(c, "`media_type` and `total_bytes` are required.");
      const media = createMedia(ctx, auth.user.x_id, {
        mimeType,
        category,
        size: 0,
        totalBytes,
        finalized: false,
        processing: false,
      });
      return c.json(
        {
          media_id: Number(media.media_id),
          media_id_string: media.media_id,
          media_key: media.media_key,
          expires_after_secs: 86400,
        },
        202,
      );
    }

    const media = xs.media.findOneBy("media_id", String(form.media_id ?? ""));
    if (!media) return resourceNotFound(c, "media", String(form.media_id ?? ""));
    if (command === "APPEND") {
      const segmentIndex = Number(form.segment_index);
      const bytes = await bodyBytes(form.media ?? form.media_data);
      if (!Number.isInteger(segmentIndex) || bytes.length === 0)
        return invalidRequest(c, "`segment_index` and `media` are required.");
      const segments = store.getData<Record<string, string>>(`x.media.segments.${media.media_id}`) ?? {};
      if (!media.segment_indexes.includes(segmentIndex)) {
        segments[String(segmentIndex)] = bytes.toString("base64");
        store.setData(`x.media.segments.${media.media_id}`, segments);
        xs.media.update(media.id, {
          uploaded_bytes: media.uploaded_bytes + bytes.length,
          segment_indexes: [...media.segment_indexes, segmentIndex].sort((a, b) => a - b),
        });
      }
      return new Response(null, { status: 204 });
    }
    if (command === "FINALIZE") {
      if (media.uploaded_bytes < media.total_bytes) return invalidRequest(c, "Not all media bytes have been uploaded.");
      const segments = store.getData<Record<string, string>>(`x.media.segments.${media.media_id}`) ?? {};
      const data = Buffer.concat(
        media.segment_indexes.map((index) => Buffer.from(segments[String(index)] ?? "", "base64")),
      ).toString("base64");
      const processingRequired = media.type === "video" || media.type === "animated_gif";
      xs.media.update(media.id, {
        finalized: true,
        data,
        size: media.uploaded_bytes,
        processing_state: processingRequired ? "pending" : "succeeded",
        processing_started_at: processingRequired ? Date.now() : null,
      });
      const updated = xs.media.get(media.id)!;
      const processing = mediaUploadData(updated).processing_info;
      return c.json({
        media_id: Number(updated.media_id),
        media_id_string: updated.media_id,
        media_key: updated.media_key,
        size: updated.size,
        expires_after_secs: 86400,
        ...(processing ? { processing_info: processing } : {}),
      });
    }
    return invalidRequest(c, "Unsupported media upload command.", { parameter: "command" });
  });

  app.get("/1.1/media/upload.json", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const media = xs.media.findOneBy("media_id", c.req.query("media_id") ?? "");
    if (!media) return resourceNotFound(c, "media", c.req.query("media_id") ?? "");
    advanceMediaProcessing(media);
    xs.media.update(media.id, { processing_state: media.processing_state });
    return c.json({
      media_id: Number(media.media_id),
      media_id_string: media.media_id,
      media_key: media.media_key,
      processing_info: mediaUploadData(media).processing_info ?? { state: "succeeded", progress_percent: 100 },
    });
  });

  app.post("/1.1/media/metadata/create.json", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => ({}));
    const media = xs.media.findOneBy("media_id", String(body.media_id ?? ""));
    if (!media) return resourceNotFound(c, "media", String(body.media_id ?? ""));
    xs.media.update(media.id, { alt_text: String(body.alt_text?.text ?? "") });
    return new Response(null, { status: 204 });
  });

  app.get("/x-media/:id", (c) => {
    const media = xs.media.findOneBy("media_id", c.req.param("id"));
    if (!media || !media.data) return resourceNotFound(c, "media", c.req.param("id"));
    return new Response(Buffer.from(media.data, "base64"), { headers: { "Content-Type": media.mime_type } });
  });
}
