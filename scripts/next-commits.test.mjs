import assert from "node:assert/strict";
import { test } from "node:test";
import {
  inNext,
  nextReleasing,
  pushedCommits,
  pushedShas,
  releasingTypes,
} from "./next-commits.mjs";

const sections = [
  { type: "feat", section: "Features" },
  { type: "fix", section: "Bug Fixes" },
  { type: "deps", section: "Dependencies" },
  { type: "chore", section: "Miscellaneous Chores", hidden: true },
  { type: "test", section: "Tests", hidden: true },
];
const releasing = releasingTypes(sections);
/**
 * @param {string} message
 * @param {string[]} files
 */
const commit = (message, files) => ({ sha: "0".repeat(40), message, files });
const onlyNext = ["next/package.json", "next/apps/trail/src/app.ts"];

test("the types the changelog lists are the ones that release", () => {
  assert.deepEqual([...releasing].sort(), ["deps", "feat", "fix"]);
});

test("only paths below next/ count as next/", () => {
  assert.equal(inNext("next/package.json"), true);
  assert.equal(inNext("nextcloud/package.json"), false);
  assert.equal(inNext("package.json"), false);
});

test("a commit that touches next/ and has a releasing type is found", () => {
  const found = nextReleasing(
    [
      commit("feat(next): a thing", onlyNext),
      commit("fix: a thing", onlyNext),
      commit("deps(next): bump", onlyNext),
    ],
    releasing,
  );
  assert.equal(found.length, 3);
});

test("a releasing type written with other capitals is found", () => {
  const found = nextReleasing(
    [commit("Feat(next): a thing", onlyNext), commit("FIX: a thing", onlyNext)],
    releasing,
  );
  assert.equal(found.length, 2);
});

test("a releasing type on a commit that touches next/ with production files is found", () => {
  const found = nextReleasing(
    [commit("feat(next): a thing", [...onlyNext, "docs/architecture.md"])],
    releasing,
  );
  assert.equal(found.length, 1);
});

test("the scope next alone is enough, whatever the files", () => {
  const found = nextReleasing([commit("fix(Next): a thing", ["docs/api.md"])], releasing);
  assert.equal(found.length, 1);
});

test("a breaking mark or footer, or a forced version, releases whatever the type", () => {
  const found = nextReleasing(
    [
      commit("chore(next)!: a thing", onlyNext),
      commit("chore(next): a thing\n\nBREAKING CHANGE: it breaks\n", onlyNext),
      commit("chore(next): a thing\n\nRelease-As: 1.0.0\n", onlyNext),
      commit("chore(next): a thing\n\nrelease-as: 1.0.0\n", onlyNext),
    ],
    releasing,
  );
  assert.equal(found.length, 4);
});

test("hidden types, including Dependabot's prefix for next/, are fine", () => {
  const found = nextReleasing(
    [
      commit("chore(next): bump the keelwerk group", onlyNext),
      commit("Test(next): a case", onlyNext),
      commit("not a conventional subject", onlyNext),
    ],
    releasing,
  );
  assert.deepEqual(found, []);
});

test("a production commit with no mention of next/ is not this guard's business", () => {
  const found = nextReleasing(
    [commit("feat: a thing", ["docs/api.md"]), commit("fix!: a thing", []), commit("fix: a", [])],
    releasing,
  );
  assert.deepEqual(found, []);
});

// pushedShas reads the hook's input and pushedCommits takes the git function as a
// parameter; these tests hand them text and a stub, so no git, no child process and no
// repository is involved. The stub knows which commits origin/main lacks, per pushed sha,
// and refuses any question it was not told about.
const zero = "0".repeat(40);
const sha = (/** @type {string} */ letter) => letter.repeat(40);
/** @param {Record<string, { message: string; files: string }>} byCommit */
const stubGit = (byCommit, /** @type {Record<string, string[]>} */ added) => {
  return (/** @type {string[]} */ ...args) => {
    const [verb, a, b, c] = args;
    if (verb === "merge-base" && b === "origin/main" && a !== undefined && a in added)
      return "base";
    if (verb === "log" && a === "--format=%H" && c === "--not" && b !== undefined && b in added)
      return (added[b] ?? []).join("\n");
    const commit = byCommit[args.at(-1) ?? ""];
    if (verb === "show" && commit) return commit.message;
    if (verb === "diff-tree" && commit) return commit.files;
    throw new Error(`unexpected git ${args.join(" ")}`);
  };
};
const push = (/** @type {string[]} */ ...refs) => refs.join("\n");
const checkPush = (
  /** @type {string} */ input,
  /** @type {Record<string, { message: string; files: string }>} */ byCommit,
  /** @type {Record<string, string[]>} */ added,
) =>
  nextReleasing(pushedCommits(stubGit(byCommit, added), pushedShas(input)), releasing).map(
    ({ message }) => message,
  );

test("when git cannot see origin/main from the pushed sha, the guard fails", () => {
  const git = (/** @type {string[]} */ ...args) => {
    if (args[0] === "merge-base") throw new Error("fatal: no merge base");
    return "";
  };
  assert.throws(() => pushedCommits(git, [sha("a")]), /cannot compare with origin\/main/);
});

test("a releasing commit on a ref pushed by name is refused, whatever is checked out", () => {
  // The input names refs/heads/bad; the checked-out branch never appears in the stub.
  const input = push(`refs/heads/bad ${sha("b")} refs/heads/bad ${zero}`);
  const byCommit = { [sha("c")]: { message: "feat(next): x", files: "next/a" } };
  assert.deepEqual(checkPush(input, byCommit, { [sha("b")]: [sha("c")] }), ["feat(next): x"]);
});

test("one pushed ref with nothing new does not hide another that has a releasing commit", () => {
  const input = push(
    `refs/heads/prod ${sha("a")} refs/heads/prod ${sha("a")}`,
    `refs/heads/bad ${sha("b")} refs/heads/bad ${zero}`,
  );
  const byCommit = { [sha("c")]: { message: "fix(next): x", files: "next/a" } };
  assert.deepEqual(checkPush(input, byCommit, { [sha("a")]: [], [sha("b")]: [sha("c")] }), [
    "fix(next): x",
  ]);
});

test("a merge commit with a releasing subject is refused, by the files it lists too", () => {
  const input = push(`refs/heads/m ${sha("b")} refs/heads/m ${zero}`);
  const byCommit = {
    [sha("c")]: { message: "fix: merge it", files: "next/a" },
    [sha("d")]: { message: "feat(next): merged", files: "" },
  };
  assert.deepEqual(checkPush(input, byCommit, { [sha("b")]: [sha("c"), sha("d")] }), [
    "fix: merge it",
    "feat(next): merged",
  ]);
});

test("a deleted ref adds no commit and is passed", () => {
  const input = push(`(delete) ${zero} refs/heads/old ${sha("b")}`);
  assert.deepEqual(pushedShas(input), []);
  assert.deepEqual(checkPush(input, {}, {}), []);
});

test("an ordinary production push passes", () => {
  const input = push(`refs/heads/main ${sha("b")} refs/heads/main ${sha("a")}`);
  const byCommit = {
    [sha("c")]: { message: "feat(api): a thing", files: "apps/api/src/a.ts" },
    [sha("d")]: { message: "Merge pull request #1 from x/y", files: "apps/api/src/a.ts" },
  };
  assert.deepEqual(checkPush(input, byCommit, { [sha("b")]: [sha("c"), sha("d")] }), []);
});

test("the same sha pushed under two names is checked once", () => {
  const input = push(
    `refs/heads/a ${sha("b")} refs/heads/a ${zero}`,
    `refs/tags/t ${sha("b")} refs/tags/t ${zero}`,
  );
  assert.deepEqual(pushedShas(input), [sha("b")]);
});
