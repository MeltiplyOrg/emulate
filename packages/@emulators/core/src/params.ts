import type { Context } from "./http.js";

export function parseBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return fallback;
  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes"].includes(normalized)) return true;
  if (["false", "0", "no"].includes(normalized)) return false;
  return fallback;
}

export function parseInteger(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) return Number(value);
  return fallback;
}

export function parseJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  if (!["{", "[", '"'].includes(trimmed[0]) && !["true", "false", "null"].includes(trimmed) && !/^-?\d/.test(trimmed)) {
    return value;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

export async function readParams(c: Context): Promise<Record<string, unknown>> {
  const params: Record<string, unknown> = {};
  const url = new URL(c.req.url);
  for (const [key, value] of url.searchParams) params[key] = value;

  if (!["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method)) return params;

  const contentType = c.req.header("Content-Type") ?? "";
  if (contentType.includes("application/json")) {
    const body = (await c.req.json().catch(() => ({}))) as unknown;
    if (body && typeof body === "object" && !Array.isArray(body)) {
      Object.assign(params, body as Record<string, unknown>);
    }
    return params;
  }

  const body = await c.req.parseBody().catch(() => ({}));
  for (const [key, value] of Object.entries(body)) {
    if (Array.isArray(value)) params[key] = value.map((item) => String(item));
    else if (value !== undefined) params[key] = String(value);
  }
  return params;
}
