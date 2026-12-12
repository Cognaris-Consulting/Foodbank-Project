// Team sync. Runs when a session starts and before each prompt, so no prompt is
// spent on old code. It fetches `main` from GitHub and compares it with what
// this laptop has checked out.
//  - Up to date: silent.
//  - On `main` with nothing uncommitted: fast-forwards to the new `main` itself
//    (a fast-forward cannot conflict) and says what changed.
//  - Anything else: changes nothing, and tells this laptop's Claude to merge
//    `origin/main` into the branch before doing what its person asked.
// On any error it does nothing, so it can never jam a session.
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MAX_FILES = 15;

const git = (args, timeout = 5000) =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", timeout, stdio: ["ignore", "pipe", "ignore"] }).trim();
const list = (text) => text.split("\n").map((s) => s.trim()).filter(Boolean);
const show = (files) =>
  files.slice(0, MAX_FILES).join(", ") + (files.length > MAX_FILES ? `, and ${files.length - MAX_FILES} more` : "");

try {
  git(["fetch", "--quiet", "origin", "main"], 8000);
  const behind = Number(git(["rev-list", "--count", "HEAD..origin/main"]));
  if (!behind) process.exit(0);

  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
  const dirty = list(git(["diff", "--name-only", "HEAD"])); // uncommitted changes to tracked files
  const incoming = list(git(["diff", "--name-only", "HEAD...origin/main"]));
  const commits = `${behind} new commit${behind === 1 ? "" : "s"}`;
  const npmNote = incoming.some((f) => f === "package.json" || f === "package-lock.json")
    ? " Packages changed: run `npm install` before building or testing."
    : "";

  if (branch === "main" && dirty.length === 0) {
    try {
      git(["merge", "--ff-only", "--quiet", "origin/main"], 8000);
      console.log(
        `TEAM SYNC: this laptop was behind. It is now updated to the latest \`main\` (${commits}). ` +
          `Files that changed: ${show(incoming)}. Re-read any of these you already looked at.${npmNote}`
      );
      process.exit(0);
    } catch {
      // local commits on main, or something else in the way: fall through to the message
    }
  }

  const mine = new Set([...dirty, ...list(git(["diff", "--name-only", "origin/main...HEAD"]))]);
  const overlap = incoming.filter((f) => mine.has(f));
  console.log(
    `TEAM SYNC: \`main\` on GitHub has ${commits} that this checkout (branch \`${branch}\`) does not have. ` +
      "Bring them in BEFORE doing what your person asked, so you don't build on old code:"
  );
  console.log(
    branch === "main"
      ? "  1. You are on `main` with work that is not on GitHub. Move it to a branch first (`git checkout -b <role>/<short-task>`) and commit it there."
      : "  1. Commit your work in progress on this branch."
  );
  console.log("  2. `git merge origin/main`");
  console.log(
    "  3. If it conflicts: resolve it in your own files; if the conflict is in a file another role owns, stop and tell your person."
  );
  console.log(`  Files changed on main: ${show(incoming)}.${npmNote}`);
  if (overlap.length) console.log(`  You have also changed: ${show(overlap)}. Expect a conflict there.`);
  console.log("  Tell your person in one line that you synced, then carry on with their request.");
} catch {
  // fail quiet
}
