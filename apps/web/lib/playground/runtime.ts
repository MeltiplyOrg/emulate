import {
  BUILD_HEADER,
  CLAIM_MESSAGE,
  EMULATOR_MOUNT,
  PING_SEGMENT,
  RAW_REDIRECT_HEADER,
  RESET_SEGMENT,
} from "./sw/protocol";

export interface EmulatorRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  body?: string;
}

/** A response body as text, or as an object URL for an image, audio, or video the page can play. */
export type EmulatorBody =
  | { kind: "text"; text: string }
  | { kind: "media"; media: "image" | "audio" | "video"; type: string; url: string };

export interface EmulatorResponse {
  status: number;
  statusText: string;
  body: EmulatorBody;
  location: string | null;
}

async function readBody(response: Response): Promise<EmulatorBody> {
  const type = response.headers.get("Content-Type") ?? "";
  const media = /^(image|audio|video)\//i.exec(type)?.[1].toLowerCase() as "image" | "audio" | "video" | undefined;
  return media
    ? { kind: "media", media, type, url: URL.createObjectURL(await response.blob()) }
    : { kind: "text", text: await response.text() };
}

export interface Emulator {
  /** The emulator's base URL on this origin. The browser can open any of its pages from here. */
  baseUrl: string;
  /** Sends a request and reports a redirect's status and Location instead of following it. */
  send(request: EmulatorRequest): Promise<EmulatorResponse>;
  /** Sends any request to the emulator and returns the raw response, for callers that need headers or bytes. */
  fetch(path: string, init?: RequestInit): Promise<Response>;
}

const running = new Map<string, Promise<Emulator>>();
let workerReady: Promise<void> | undefined;
let workerKeepAlive: number | undefined;

const START_FAILED = "The playground could not start its emulators. Reload the page.";
const START_TIMEOUT_MS = 15000;
const WORKER_KEEPALIVE_INTERVAL_MS = 10000;
const BUILD = process.env.NEXT_PUBLIC_PLAYGROUND_BUILD ?? "";

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timeout: number | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timeout = window.setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, expired]).finally(() => window.clearTimeout(timeout));
}

/** True when the worker that answers emulator URLs for this page was built with it. False while no worker, or an older one, answers. */
async function workerAnswers(): Promise<boolean> {
  try {
    const response = await fetch(`${EMULATOR_MOUNT}/${PING_SEGMENT}`, { cache: "no-store" });
    return response.headers.get(BUILD_HEADER) === BUILD;
  } catch {
    return false;
  }
}

function readSessionStorage(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSessionStorage(key: string, value: string): boolean {
  try {
    window.sessionStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function removeSessionStorage(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {}
}

function startWorkerKeepAlive(): void {
  if (workerKeepAlive !== undefined) return;
  workerKeepAlive = window.setInterval(() => {
    if (!navigator.serviceWorker.controller) return;
    void fetch(`${EMULATOR_MOUNT}/${PING_SEGMENT}`, { cache: "no-store" }).catch(() => undefined);
  }, WORKER_KEEPALIVE_INTERVAL_MS);
}

/**
 * Registers the playground service worker, which runs every emulator, and waits until this build's worker answers
 * this page. Until it does, the page asks an active worker to take control and asks the browser to fetch the newest
 * one, which covers a first visit, a hard reload, and a worker left over from an earlier build. The scope is the whole
 * site because a client-side link into the playground keeps the document it started on, and a worker can only take
 * control of a document that was opened inside its scope.
 */
function workerControlsPage(): Promise<void> {
  workerReady ??= (async () => {
    if (!("serviceWorker" in navigator)) {
      throw new Error("The playground needs service workers, and this browser has them turned off.");
    }
    const registration = await withTimeout(
      navigator.serviceWorker.register(new URL("./sw/worker.ts", import.meta.url), {
        scope: "/",
        updateViaCache: "none",
      }),
      START_TIMEOUT_MS,
      START_FAILED,
    );
    const deadline = Date.now() + START_TIMEOUT_MS;
    const reloadKey = `emulate-playground-worker-reload:${BUILD}`;
    let askedForUpdate = false;
    let claimAttempts = 0;
    while (!(await workerAnswers())) {
      if (Date.now() > deadline) throw new Error(START_FAILED);
      registration.active?.postMessage(CLAIM_MESSAGE);
      if (registration.active?.state === "activated" && !navigator.serviceWorker.controller) {
        claimAttempts += 1;
        const lastReload = Number(readSessionStorage(reloadKey) ?? "0");
        if (
          claimAttempts === 5 &&
          Date.now() - lastReload > 60000 &&
          writeSessionStorage(reloadKey, String(Date.now()))
        ) {
          window.location.reload();
        }
      } else {
        claimAttempts = 0;
      }
      if (!askedForUpdate) {
        askedForUpdate = true;
        void registration.update().catch(() => undefined);
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    removeSessionStorage(reloadKey);
    startWorkerKeepAlive();
  })();
  workerReady.catch(() => {
    workerReady = undefined;
  });
  return workerReady;
}

const providerOrigins = new Set([
  "https://graph.facebook.com",
  "https://rupload.facebook.com",
  "https://www.googleapis.com",
  "https://youtube.googleapis.com",
  "https://youtubeanalytics.googleapis.com",
  "https://oauth2.googleapis.com",
]);

function emulatorUrl(mount: string, path: string): string {
  if (/^https?:\/\//i.test(path)) {
    const url = new URL(path);
    if (url.origin === window.location.origin && (url.pathname === mount || url.pathname.startsWith(`${mount}/`)))
      return `${url.pathname}${url.search}`;
    if (providerOrigins.has(url.origin)) return `${mount}${url.pathname}${url.search}`;
  }
  return mount + path;
}

async function create(name: string): Promise<Emulator> {
  await workerControlsPage();
  const mount = `${EMULATOR_MOUNT}/${name}`;
  return {
    baseUrl: `${window.location.origin}${mount}`,
    fetch: (path, init) => fetch(emulatorUrl(mount, path), init),
    async send({ method, path, headers, body }) {
      const response = await fetch(emulatorUrl(mount, path), {
        method,
        headers: { ...headers, [RAW_REDIRECT_HEADER]: "1" },
        body,
      });
      const redirect = response.headers.get("X-Emulate-Status");
      return {
        status: redirect ? Number(redirect) : response.status,
        statusText: redirect ? (response.headers.get("X-Emulate-Status-Text") ?? "") : response.statusText,
        body: await readBody(response),
        location: response.headers.get("X-Emulate-Location") ?? response.headers.get("Location"),
      };
    },
  };
}

/** Returns the emulator for a service once the service worker that runs it controls this page. */
export function getEmulator(name: string): Promise<Emulator> {
  let emulator = running.get(name);
  if (!emulator) {
    emulator = create(name);
    emulator.catch(() => running.delete(name));
    running.set(name, emulator);
  }
  return emulator;
}

/** Resets a service's emulator to fresh seed data. Requests made after this call wait for the reset. */
export function resetEmulator(name: string): Promise<void> {
  const reset = getEmulator(name).then(async (emulator) => {
    const response = await fetch(`${EMULATOR_MOUNT}/${RESET_SEGMENT}/${name}`, { method: "POST" });
    if (!response.ok) throw new Error(`The emulator reset failed with status ${response.status}.`);
    return emulator;
  });
  reset.catch(() => running.delete(name));
  running.set(name, reset);
  return reset.then(() => undefined);
}
