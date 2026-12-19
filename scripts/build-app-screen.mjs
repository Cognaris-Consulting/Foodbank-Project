// Builds the screen as plain files in out/, for the installed app: `npm run build:app`.
//
// In the installed app the Python back end serves these files itself, at the same address as its
// own calls, so the page asks for "/state" and not "http://127.0.0.1:8000/state".
// The two settings below say so (next.config.ts and src/lib/data/engine.ts read them).
// They are set here, not on the command line, so the same command works on macOS and Windows.

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const next = createRequire(import.meta.url).resolve("next/dist/bin/next");

const result = spawnSync(process.execPath, [next, "build"], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, DONOR_TOOL_EXPORT: "1", NEXT_PUBLIC_ENGINE_SAME_ORIGIN: "1" },
});
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
