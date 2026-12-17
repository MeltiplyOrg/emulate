import { build } from "esbuild";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(scriptDir, "..");
const repoDir = resolve(appDir, "../..");
const require = createRequire(import.meta.url);

const services = JSON.parse(readFileSync(join(appDir, "lib/playground/emulator-names.json"), "utf8"));
const buildId = process.env.VERCEL_GIT_COMMIT_SHA ?? Date.now().toString(36);

const shimFiles = {
  crypto: "crypto.ts",
  "dns/promises": "dns-promises.ts",
  fs: "fs.ts",
  "fs/promises": "fs-promises.ts",
  http: "http.ts",
  https: "https.ts",
  net: "net.ts",
  path: "path.ts",
  stream: "stream.ts",
  url: "url.ts",
  vm: "vm.ts",
  zlib: "zlib.ts",
};

const alias = Object.fromEntries(
  Object.entries(shimFiles).flatMap(([name, file]) => {
    const target = join(appDir, "lib/emulator-browser", file);
    return [
      [name, target],
      [`node:${name}`, target],
    ];
  }),
);
const processShim = require.resolve("next/dist/compiled/process/browser.js");
Object.assign(alias, { process: processShim, "node:process": processShim });

const modulesDir = join(appDir, "public/playground/modules");
rmSync(modulesDir, { recursive: true, force: true });
mkdirSync(modulesDir, { recursive: true });

const tempDir = mkdtempSync(join(tmpdir(), "emulate-playground-worker-"));

function outputFile(result) {
  const output = result.outputFiles.find((file) => file.path.endsWith(".js"));
  if (!output) throw new Error("esbuild did not produce a JavaScript output");
  return output.contents;
}

function writeAtomically(path, contents) {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, contents);
  renameSync(temporary, path);
}

async function bundle(entryPoint, outfile) {
  const result = await build({
    entryPoints: [entryPoint],
    outfile,
    write: false,
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    minify: true,
    sourcemap: false,
    mainFields: ["browser", "module", "main"],
    alias,
    define: {
      "import.meta.url": JSON.stringify("file:///emulator.js"),
      "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV ?? "production"),
    },
    logLevel: "warning",
  });
  return outputFile(result);
}

try {
  await Promise.all(
    services.map(async (service) => {
      const packageDir = join(repoDir, "packages/@emulators", service);
      const distEntry = join(packageDir, "dist/index.js");
      if (!existsSync(distEntry)) {
        throw new Error(`Build @emulators/${service} before building the playground worker.`);
      }
      const entry = join(tempDir, `${service}.entry.js`);
      // Every module bundles its own Buffer copy, so patch that copy before emulator code evaluates it.
      writeFileSync(
        entry,
        `import ${JSON.stringify(join(appDir, "lib/emulator-browser/buffer.ts"))};\n` +
          `import * as emulator from ${JSON.stringify(distEntry)};\n` +
          `(globalThis.__emulatePlaygroundModules ??= {})[${JSON.stringify(service)}] = emulator;\n`,
      );
      const contents = await bundle(entry, join(modulesDir, `${service}.js`));
      writeAtomically(join(modulesDir, `${service}.js`), contents);
    }),
  );

  writeFileSync(join(appDir, ".playground-build"), `${buildId}\n`);
  console.log(`Built ${services.length} playground emulator modules.`);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
