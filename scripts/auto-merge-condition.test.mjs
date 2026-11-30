// Evaluates the condition under which dependabot-auto-merge.yml enables auto-merge, for the
// pull requests that matter. The expression language is read as JavaScript with GitHub's two
// functions (startsWith ignores case there) and hyphenated output names as properties.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const workflow = readFileSync(
  new URL("../.github/workflows/dependabot-auto-merge.yml", import.meta.url),
  "utf8",
);
const text = /- if: >-\n(?<condition>(?: {10}.*\n)+) {8}run:/.exec(workflow)?.groups?.["condition"];
assert.ok(text, "the auto-merge step's condition is not where this test looks for it");
const expression = text.replace(/\s+/g, " ").replace(/\.([a-z]+(?:-[a-z]+)+)/g, '["$1"]');
const evaluate = new Function("startsWith", "github", "steps", `return (${expression});`);
/** @param {unknown} text @param {string} prefix */
const startsWith = (text, prefix) =>
  String(text ?? "")
    .toLowerCase()
    .startsWith(prefix.toLowerCase());

/**
 * @param {string} title
 * @param {{ directory?: string; type?: string; group?: string }} [what]
 */
const merges = (
  title,
  { directory = "/", type = "version-update:semver-minor", group = "" } = {},
) =>
  evaluate(
    startsWith,
    { event: { pull_request: { title } } },
    {
      meta: { outputs: { directory, "update-type": type, "dependency-group": group } },
    },
  );

test("a root update still merges by itself, a major, Biome and TypeScript still do not", () => {
  assert.equal(merges("chore(deps): bump the minor-and-patch group"), true);
  assert.equal(merges("chore(deps): bump x", { type: "version-update:semver-major" }), false);
  assert.equal(merges("chore(deps): bump biome", { group: "biome" }), false);
  assert.equal(merges("chore(deps): bump typescript", { group: "typescript" }), false);
});

test("nothing under next/ merges by itself: not by its title, not by its directory", () => {
  const patch = { type: "version-update:semver-patch" };
  assert.equal(merges("chore(next): bump the keelwerk group", patch), false);
  assert.equal(merges("Chore(Next): bump x", { directory: "/", ...patch }), false);
  assert.equal(merges("bump x", { directory: "/next", ...patch }), false);
  assert.equal(merges("bump x", { directory: "/next/.launchway", ...patch }), false);
  assert.equal(merges("bump x", { directory: "next", ...patch }), false);
  assert.equal(merges("chore(next): bump", { directory: "", ...patch }), false);
});
