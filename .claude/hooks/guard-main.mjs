// Team guard: keeps Claude sessions from putting changes on `main` unless this
// laptop's role (CLAUDE.local.md) is one that merges. It runs before every shell
// command. It is a seatbelt for Claude sessions, not a GitHub lock.
// On any error it lets the command run, so it can never jam a session.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MERGER_ROLES = ["orchestrator", "backend-data-api"];
const PROTECTED = "main";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function readRole() {
  try {
    const text = readFileSync(join(ROOT, "CLAUDE.local.md"), "utf8");
    return (text.match(/Role:\s*([a-z-]+)/i)?.[1] ?? "").toLowerCase();
  } catch {
    return "";
  }
}

function git(cwd, args) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

// Split a shell command into simple commands, each a list of words.
// Quoted text stays inside one word, so a commit message is never read as a command.
function splitCommands(command) {
  const commands = [];
  let words = [];
  let word = "";
  let inWord = false;
  let quote = null;
  const endWord = () => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length) commands.push(words);
    words = [];
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"' && i + 1 < command.length) word += command[++i];
      else word += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      inWord = true;
    } else if (ch === "\\" && i + 1 < command.length) {
      word += command[++i];
      inWord = true;
    } else if (/\s/.test(ch) && ch !== "\n") {
      endWord();
    } else if (";\n&|()".includes(ch)) {
      endCommand();
    } else {
      word += ch;
      inWord = true;
    }
  }
  endCommand();
  return commands;
}

const isMain = (ref) => ref === PROTECTED || ref === `refs/heads/${PROTECTED}`;

function pushTargetsMain(args, branch) {
  const takesValue = ["-o", "--push-option", "--repo", "--receive-pack", "--exec"];
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (["--all", "--mirror", "--branches"].includes(arg)) return true;
    if (takesValue.includes(arg)) i++;
    else if (!arg.startsWith("-")) positional.push(arg);
  }
  const refspecs = positional.slice(1);
  if (refspecs.length === 0) return branch === PROTECTED;
  return refspecs.some((spec) => {
    const clean = spec.replace(/^\+/, "");
    const dst = clean.includes(":") ? clean.split(":").pop() : clean;
    if (isMain(dst)) return true;
    return (dst === "HEAD" || dst === "@") && branch === PROTECTED;
  });
}

function check(command, startDir) {
  let cwd = startDir;
  let branch; // looked up only when a command needs it
  const currentBranch = () => (branch ??= git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]) ?? "");

  for (const raw of splitCommands(command)) {
    const words = [...raw];
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift();
    const [tool, ...rest] = words;

    if (tool === "cd" && rest[0]) {
      cwd = resolve(cwd, rest[0]);
      branch = undefined;
      continue;
    }

    if (tool === "gh") {
      if (rest[0] === "pr" && rest[1] === "merge") return "merge";
      if (rest[0] === "api" && rest.some((w) => /\/merges?(\b|$)/.test(w))) return "merge";
      continue;
    }

    if (tool !== "git") continue;

    let dir = cwd;
    let i = 0;
    while (i < rest.length && rest[i].startsWith("-")) {
      if (rest[i] === "-C" && rest[i + 1]) dir = resolve(dir, rest[i + 1]);
      i += rest[i] === "-C" || rest[i] === "-c" ? 2 : 1;
    }
    const sub = rest[i];
    const args = rest.slice(i + 1);
    const here = () => (dir === cwd ? currentBranch() : git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]) ?? "");

    if (sub === "checkout" || sub === "switch") {
      if (args.includes("--")) continue; // restoring files, not changing branch
      const create = args.findIndex((a) => ["-b", "-B", "-c", "-C", "--create", "--force-create", "--orphan"].includes(a));
      if (create !== -1 && args[create + 1]) {
        branch = args[create + 1];
        continue;
      }
      const target = args.find((a) => !a.startsWith("-"));
      if (!target) continue;
      const exists =
        isMain(target) ||
        git(dir, ["rev-parse", "--verify", "--quiet", `refs/heads/${target}`]) !== null ||
        git(dir, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${target}`]) !== null;
      if (exists) branch = target;
    } else if (sub === "commit") {
      if (here() === PROTECTED) return "commit";
    } else if (sub === "push") {
      if (pushTargetsMain(args, here())) return "push";
    }
  }
  return null;
}

const FIX = {
  commit:
    "This would commit on `main`. Make a branch first with `git switch -c <role>/<short-task>` (your changes come with you), then commit there.",
  push:
    "This would push to `main`. Push your own branch and open a pull request with `gh pr create --fill`, then give your person the link.",
  merge:
    "This would merge into `main`. Give your person the pull request link and tell them Tyler or Back end 1 will merge it.",
};

try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const command = input?.tool_input?.command;
  if (typeof command === "string" && !MERGER_ROLES.includes(readRole())) {
    const hit = check(command, input.cwd || ROOT);
    if (hit) {
      console.error(
        `Blocked by the team guard (.claude/hooks/guard-main.mjs). ${FIX[hit]} ` +
          "Only the orchestrator (Tyler) and Back end 1 put changes on `main`. Do not look for a way around this."
      );
      process.exit(2);
    }
  }
} catch {
  // fail open
}
