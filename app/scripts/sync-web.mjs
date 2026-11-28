// Copy the website (../site) into www/, the folder Capacitor bundles into the Android and iOS apps.
// The site is the single codebase: change pages in site/, then run `npm run sync` here.
// Build scripts and docs are left out; data (including the corridor elevation tiles) goes in,
// so the map and contours work without signal.
import { cpSync, rmSync, existsSync, statSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, "..", "..", "site");
const www = join(here, "..", "www");
const skip = new Set(["build", "README.md"]);

if (!existsSync(join(site, "index.html"))) throw new Error(`no site at ${site}`);
rmSync(www, { recursive: true, force: true });
cpSync(site, www, {
  recursive: true,
  filter: src => !skip.has(src.slice(site.length + 1).split(/[\\/]/)[0]),
});

const size = dir => readdirSync(dir).reduce((n, f) => {
  const p = join(dir, f), s = statSync(p);
  return n + (s.isDirectory() ? size(p) : s.size);
}, 0);
console.log(`copied site -> www (${(size(www) / 1e6).toFixed(1)} MB)`);
