import "../../emulator-browser/buffer";
import { createAdapterRuntime, type AdapterEmulatorModule, type PersistenceAdapter } from "@emulators/core";

/** Sentinel constructor so CBOR prototype checks succeed in browsers where SharedArrayBuffer is unavailable. */
class UnavailableSharedArrayBuffer {
  constructor() {
    throw new TypeError("SharedArrayBuffer is not available in this context");
  }
}

if (typeof globalThis.SharedArrayBuffer === "undefined") {
  Object.assign(globalThis, { SharedArrayBuffer: UnavailableSharedArrayBuffer });
}
import {
  BUILD_HEADER,
  CLAIM_MESSAGE,
  EMULATOR_MOUNT,
  PING_SEGMENT,
  RAW_REDIRECT_HEADER,
  RESET_SEGMENT,
} from "./protocol";
import { fallbackUsers, seeds } from "../seeds";
import emulatorNames from "../emulator-names.json";

interface FetchEventLike {
  request: Request;
  respondWith(response: Promise<Response>): void;
  waitUntil(work: Promise<unknown>): void;
}

interface WorkerScope {
  location: Location;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  addEventListener(type: "install", listener: () => void): void;
  addEventListener(type: "activate", listener: (event: { waitUntil(work: Promise<unknown>): void }) => void): void;
  addEventListener(type: "fetch", listener: (event: FetchEventLike) => void): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
}

type Runtime = ReturnType<typeof createAdapterRuntime>;
type ModuleGlobal = { __emulatePlaygroundModules?: Record<string, AdapterEmulatorModule | undefined> };

const worker = self as unknown as WorkerScope;
const emulatorNameSet = new Set<string>(emulatorNames);
const DATABASE = "emulate-playground";
const STORE = "state";
const BUILD = process.env.NEXT_PUBLIC_PLAYGROUND_BUILD ?? "";
const runtimes = new Map<string, Promise<Runtime>>();
const moduleLoads = new Map<string, Promise<AdapterEmulatorModule>>();
const resets = new Map<string, Promise<void>>();

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

/**
 * Keeps one emulator's state in IndexedDB, because the browser stops an idle worker and its memory goes with it.
 * State saved by another build of the site is ignored, so a deploy or a dev server restart starts every emulator from its seed.
 */
function persistenceFor(name: string): PersistenceAdapter {
  return {
    async load() {
      const saved = await withStore<{ build: string; data: string } | undefined>("readonly", (store) =>
        store.get(name),
      );
      return saved && saved.build === BUILD ? saved.data : null;
    },
    async save(data) {
      await withStore("readwrite", (store) => store.put({ build: BUILD, data }, name));
    },
  };
}

/**
 * Loads one emulator's browser bundle on first use. Keeping this entry small limits the work Chromium must finish while
 * registering the worker, and each emulator pays its own parse cost only when a request reaches it. Chromium does
 * not allow late `importScripts` or dynamic module imports in a service worker, so the same-origin build artifact is
 * fetched and evaluated here instead.
 */
function loadEmulator(name: string): Promise<AdapterEmulatorModule> {
  let pending = moduleLoads.get(name);
  if (!pending) {
    pending = (async () => {
      const url = new URL(`/playground/modules/${name}.js`, worker.location.origin);
      url.searchParams.set("v", BUILD);
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error(`The ${name} emulator module returned ${response.status}.`);
      const source = await response.text();
      new Function(`${source}\n//# sourceURL=${url.pathname}`)();
      const emulator = (globalThis as ModuleGlobal).__emulatePlaygroundModules?.[name];
      if (!emulator) throw new Error(`The ${name} emulator module did not register itself.`);
      return emulator;
    })();
    pending.catch(() => {
      if (moduleLoads.get(name) === pending) moduleLoads.delete(name);
    });
    moduleLoads.set(name, pending);
  }
  return pending;
}

/**
 * Returns the runtime for one emulator, creating it on first use so a request only pays for the emulator it reaches.
 * To add an emulator, add it to `emulator-names.json` and give it a seed and a fallback user in `seeds.ts`.
 * The site's own origin is named as the public address, so an emulator that only answers on hosts it trusts answers here.
 */
function runtimeFor(name: string): Promise<Runtime> {
  let runtime = runtimes.get(name);
  if (!runtime) {
    runtime = (async () => {
      const emulator = await loadEmulator(name);
      return createAdapterRuntime(
        {
          services: { [name]: { emulator, seed: seeds[name], fallbackUser: fallbackUsers[name] } },
          persistence: persistenceFor(name),
          publicUrl: worker.location.origin,
        },
        (mountPath, service) => `${mountPath}/${service}`,
      );
    })();
    runtime.catch(() => {
      if (runtimes.get(name) === runtime) runtimes.delete(name);
    });
    runtimes.set(name, runtime);
  }
  return runtime;
}

/**
 * Waits until any reset in flight for one emulator finishes, so a request never builds a runtime from state that is
 * being deleted.
 */
async function waitForReset(name: string): Promise<void> {
  while (resets.has(name)) await resets.get(name);
}

/** Drops one emulator and its saved state, so its next request starts from fresh seed data. */
async function reset(name: string): Promise<Response> {
  const previous = resets.get(name);
  const pending = (async () => {
    await previous;
    const runtime = runtimes.get(name);
    runtimes.delete(name);
    await runtime?.then(
      (instance) => instance.close(),
      () => undefined,
    );
    await withStore("readwrite", (store) => store.delete(name));
  })();
  resets.set(name, pending);
  try {
    await pending;
  } finally {
    if (resets.get(name) === pending) resets.delete(name);
  }
  return new Response(null, { status: 204 });
}

/**
 * A page cannot read the status or Location of a redirect it fetched, so a request that asks for it gets the redirect
 * back as a 200 that names both in headers.
 */
function describeRedirect(response: Response): Response {
  if (response.status < 300 || response.status > 399) return response;
  const headers = new Headers(response.headers);
  headers.set("X-Emulate-Status", String(response.status));
  headers.set("X-Emulate-Status-Text", response.statusText);
  headers.set("X-Emulate-Location", response.headers.get("location") ?? "");
  headers.delete("location");
  return new Response(response.body, { status: 200, headers });
}

/** Who sent a request: a page this worker controls, a navigation started on this site, or a navigation started anywhere else. */
type Sender = "page" | "site-navigation" | "outside-navigation";

/**
 * Only pages on this site are controlled by the worker, so a request that is not a navigation comes from one of them.
 * A navigation can be started by any website, with a link or a form, and its referrer says where it started.
 */
function senderOf(request: Request): Sender {
  if (request.mode !== "navigate") return "page";
  try {
    return new URL(request.referrer).origin === worker.location.origin ? "site-navigation" : "outside-navigation";
  } catch {
    return "outside-navigation";
  }
}

/** Answers one request for an emulator URL from the emulator running in this worker. A navigation from outside this site is refused whatever its method, because some emulator GET routes change state. */
async function answer(request: Request, url: URL): Promise<Response> {
  if (senderOf(request) === "outside-navigation") {
    return new Response("Only the playground can send this request.", {
      status: 403,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  const segments = url.pathname.slice(EMULATOR_MOUNT.length + 1).split("/");
  const [name, target] = segments;
  if (name === PING_SEGMENT) return new Response(null, { status: 204, headers: { [BUILD_HEADER]: BUILD } });
  if (name === RESET_SEGMENT && request.method === "POST" && emulatorNameSet.has(target ?? "")) {
    return reset(target);
  }
  if (!emulatorNameSet.has(name)) return new Response(`Unknown service: ${name}`, { status: 404 });

  const headers = new Headers(request.headers);
  const raw = headers.has(RAW_REDIRECT_HEADER);
  headers.delete(RAW_REDIRECT_HEADER);
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const plain = new Request(url, {
    method: request.method,
    headers,
    body: hasBody ? await request.arrayBuffer() : undefined,
  });
  await waitForReset(name);
  const response = await (await runtimeFor(name)).handle(plain, segments, EMULATOR_MOUNT);
  return raw ? describeRedirect(response) : response;
}

worker.addEventListener("install", () => {
  void worker.skipWaiting();
});

worker.addEventListener("activate", (event) => {
  event.waitUntil(worker.clients.claim());
});

worker.addEventListener("message", (event) => {
  if (event.data === CLAIM_MESSAGE) void worker.clients.claim();
});

worker.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== worker.location.origin || !url.pathname.startsWith(`${EMULATOR_MOUNT}/`)) return;
  const response = answer(event.request, url);
  event.waitUntil(response);
  event.respondWith(response);
});
