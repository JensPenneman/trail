// `npm run check:next` runs the checks of next/, the new Trail: its install, linter, types
// and tests (next/package.json, `check`) with its own package manager. It needs no git, so it
// can run in a container that has none. The release guard that keeps next/ out of
// production's releases needs git and runs in the git hooks instead: `--guard`
// (lefthook.yml, pre-push), which stops after the guard. The hook passes it the refs being
// pushed on its standard input; it checks the commits those refs add to origin/main
// (see next-commits.mjs for what that does and does not cover).
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { nextReleasing, pushedCommits, pushedShas, releasingTypes } from "./next-commits.mjs";

if (process.argv.includes("--guard")) {
  /** @param {string[]} args */
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
  let commits;
  try {
    commits = pushedCommits(git, pushedShas(process.stdin.isTTY ? "" : readFileSync(0, "utf8")));
  } catch (error) {
    console.error(`check:next: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
  const config = JSON.parse(readFileSync("release-please-config.json", "utf8"));
  const releasing = nextReleasing(commits, releasingTypes(config["changelog-sections"]));
  for (const { sha, message } of releasing) {
    console.error(
      `${sha.slice(0, 7)} belongs to next/ but would release production Trail: ${message.split("\n")[0]}`,
    );
  }
  if (releasing.length > 0) {
    console.error(
      "Use a hidden commit type (chore, build, test, refactor, docs, ci, style) with the scope next, no breaking mark and no Release-As footer, and keep production files in commits of their own.",
    );
    process.exit(1);
  }
  process.exit(0);
}

console.log("check:next: the release guard runs in the git hooks (pre-push), not here.");
const all = process.argv.includes("--all");
if (!all) {
  console.log(
    "check:next: the Postgres lane (apps/trail, needs Docker) is not part of this run; the complete check is `npm run check:next -- --all`.",
  );
}
// next/ links packages of the root workspace (packages/contracts), which need the root's
// node_modules. The root installs in full: `npm ci -w` would strip the root's node_modules
// down to one workspace, and lefthook and biome would be gone for a local run.
const root = spawnSync("npm", ["ci", "--no-audit", "--no-fund"], { stdio: "inherit" });
if (root.status !== 0) process.exit(root.status ?? 1);
const { packageManager } = JSON.parse(readFileSync("next/package.json", "utf8"));
for (const args of [
  ["install", "--frozen-lockfile"],
  ["run", "check"],
  ...(all ? [["run", "check:docker-lane"]] : []),
]) {
  const run = spawnSync(
    "npm",
    ["exec", "--yes", `--package=${packageManager}`, "--", "pnpm", "--dir", "next", ...args],
    { stdio: "inherit" },
  );
  if (run.status !== 0) process.exit(run.status ?? 1);
}
