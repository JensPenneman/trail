// What keeps next/ (the new Trail) out of production Trail's releases: release-please
// releases production Trail for every commit whose type its changelog lists
// (release-please-config.json, `changelog-sections` without `hidden`), for every
// breaking commit and for every commit with a `Release-As:` footer. A commit that touches
// next/ (or names it as its scope) must therefore carry a hidden type and no such footer,
// and must not be mixed with production files: a releasing commit that touches next/ at
// all is refused, whatever else it touches.
//
// What it checks, and where: lefthook's pre-push hook hands it the refs being pushed (the
// hook's own input), and for each one it checks every commit, merge commits included, that
// origin/main does not have yet, whatever branch is checked out. A push that deletes a ref
// is passed. It fails loudly when it cannot see origin/main (a shallow clone, no remote branch).
//
// What it does not catch: a push made with the hooks switched off (--no-verify, LEFTHOOK=0);
// a machine where the hooks were never installed (`npm run hooks`); a commit already on
// main; and a second change named in the body of a commit (release-please's multi-change
// footer, `fix(api): y` on a line of its own). `exclude-paths` in release-please-config.json
// is the second line, for commits that touch only next/.

const subjectPattern = /^(?<type>[A-Za-z]+)(?:\((?<scope>[^)]*)\))?(?<breaking>!)?:/;
// A footer that breaks, or forces a version: release-please reads both.
const forcingFooter = /^(?:BREAKING[ -]CHANGE|Release-As):/im;

/** @param {string} file */
export function inNext(file) {
  return file.startsWith("next/");
}

/**
 * The commit types that release production Trail.
 * @param {readonly { type: string; hidden?: boolean }[]} sections
 * @returns {Set<string>}
 */
export function releasingTypes(sections) {
  return new Set(
    sections.filter((section) => section.hidden !== true).map((section) => section.type),
  );
}

/**
 * The commits that belong to next/ (they touch a file below it, or name it as their scope)
 * and yet would release production Trail.
 * @param {readonly { sha: string; message: string; files: readonly string[] }[]} commits
 * @param {ReadonlySet<string>} releasing
 */
export function nextReleasing(commits, releasing) {
  return commits.filter(({ message, files }) => {
    const groups = subjectPattern.exec(message)?.groups;
    if (!files.some(inNext) && groups?.["scope"]?.toLowerCase() !== "next") return false;
    return (
      groups?.["breaking"] !== undefined ||
      forcingFooter.test(message) ||
      releasing.has(groups?.["type"]?.toLowerCase() ?? "")
    );
  });
}

/** @param {string} text */
const lines = (text) => (text === "" ? [] : text.split("\n"));

/**
 * The commits a push would add: the local sha of every pushed ref, from the hook's input
 * (`<local ref> <local sha> <remote ref> <remote sha>` per line). A deleted ref has the
 * all-zero sha and adds nothing.
 * @param {string} input
 * @returns {string[]}
 */
export function pushedShas(input) {
  const shas = lines(input.trim())
    .map((line) => line.split(/\s+/)[1] ?? "")
    .filter((sha) => sha !== "" && !/^0+$/.test(sha));
  return [...new Set(shas)];
}

/**
 * Every commit, merge commits included, that origin/main does not have, reachable from
 * the pushed shas, whatever branch is checked out. Throws when origin/main cannot be
 * seen from a sha (a shallow clone, no remote branch): the guard never falls back to
 * checking nothing.
 * @param {(...args: string[]) => string} git runs git and returns its trimmed output
 * @param {readonly string[]} shas
 */
export function pushedCommits(git, shas) {
  try {
    const found = new Set();
    for (const sha of shas) {
      git("merge-base", sha, "origin/main");
      for (const added of lines(git("log", "--format=%H", sha, "--not", "origin/main")))
        found.add(added);
    }
    return [...found].map((sha) => ({
      sha,
      message: git("show", "-s", "--format=%B", sha),
      // -m: a merge commit lists its files against each parent instead of none.
      files: lines(git("diff-tree", "--no-commit-id", "--name-only", "-r", "-m", sha)),
    }));
  } catch (cause) {
    throw new Error(
      "cannot compare with origin/main (a shallow clone, or no remote branch): fetch it first",
      { cause },
    );
  }
}
