const {
  toPlanRows,
  planGithubQuestions,
  planTrackedBranchSync,
  buildRepoQuery,
  readRepoAnswer,
  createTrackedBranchGithub,
  addNoteToOtherNotes,
  removeNoteFromOtherNotes,
} = require("./view-prs-tracked-branch-prs");

const row = (repo, number, branch, extra = {}) => ({ repo, prNumber: number, data: { number, sourceBranch: branch, ...extra } });
const pushed = { found: true, upstream: { remote: "origin", branch: "x", ahead: 0, behind: 0 } };

describe("tracked branches' PRs", () => {
  test("reads the rows' branch and state, open, merged or closed", () => {
    expect(
      toPlanRows([
        row("acme/api", "1", "a"),
        row("acme/api", "2", "b", { mergedAt: "2026-12-01" }),
        row("acme/api", "3", "c", { closedAt: "2026-12-01", crossRepository: true }),
        { repo: "acme/api" },
      ]),
    ).toEqual([
      { repo: "acme/api", number: "1", branch: "a", crossRepository: false, state: "open" },
      { repo: "acme/api", number: "2", branch: "b", crossRepository: false, state: "merged" },
      { repo: "acme/api", number: "3", branch: "c", crossRepository: true, state: "closed" },
    ]);
  });

  test("converts a branch whose open PR is in the rows, or found by the clone, or on GitHub - not a fork's, not one taken back by Undo", () => {
    const rows = toPlanRows([
      row("acme/api", "10", "a"),
      row("acme/api", "11", "fork", { crossRepository: true }),
      row("acme/api", "12", "closed", { closedAt: "2026-12-01" }),
      row("acme/api", "13", "kept"),
    ]);
    const trackedBranches = [
      { repo: "acme/api", branch: "a" },
      { repo: "acme/api", branch: "fork" },
      { repo: "acme/api", branch: "closed" },
      { repo: "acme/api", branch: "local-name" },
      { repo: "acme/api", branch: "elsewhere" },
      { repo: "acme/api", branch: "kept", prDismissed: "13" },
    ];
    const statuses = { "acme/api:local-name": { found: true, pr: { number: "20", done: false } } };
    const github = { "acme/api": { branches: { elsewhere: { exists: true, prs: [{ number: "30", state: "OPEN", crossRepository: false }] } }, prs: {} } };
    expect(planTrackedBranchSync({ trackedBranches, rows, statuses, github })).toEqual({
      convert: [
        { repo: "acme/api", branch: "a", number: "10" },
        { repo: "acme/api", branch: "local-name", number: "20" },
        { repo: "acme/api", branch: "elsewhere", number: "30" },
      ],
      trackAgain: [],
      drop: [],
      undismiss: [],
    });
  });

  test("a branch taken back from a PR by Undo can be converted by it again once that PR has been closed or merged", () => {
    const rows = toPlanRows([row("acme/api", "13", "kept", { closedAt: "2026-12-01" }), row("acme/api", "14", "open-still")]);
    const trackedBranches = [
      { repo: "acme/api", branch: "kept", prDismissed: "13" },
      { repo: "acme/api", branch: "open-still", prDismissed: "14" },
      { repo: "acme/api", branch: "by-clone", prDismissed: "15" },
    ];
    const statuses = { "acme/api:by-clone": { found: true, pr: { number: "15", done: true, merged: true } } };
    expect(planTrackedBranchSync({ trackedBranches, rows, statuses }).undismiss).toEqual([
      { repo: "acme/api", branch: "kept", number: "13" },
      { repo: "acme/api", branch: "by-clone", number: "15" },
    ]);
  });

  test("asks GitHub only what the rows can't tell: pushed branches with no open PR, and converted branches whose PR isn't open", () => {
    const rows = toPlanRows([
      row("acme/api", "10", "has-pr"),
      row("acme/api", "40", "c1", { closedAt: "2026-12-01" }),
      row("acme/api", "41", "c2", { mergedAt: "2026-12-01" }),
      row("acme/api", "42", "c3"),
    ]);
    const questions = planGithubQuestions({
      trackedBranches: [
        { repo: "acme/api", branch: "has-pr" },
        { repo: "acme/api", branch: "pushed" },
        { repo: "acme/api", branch: "local-only" },
        { repo: "acme/api", branch: "gone" },
        { repo: "other/lib", branch: "pushed-no-upstream" },
      ],
      convertedBranches: [
        { repo: "acme/api", branch: "c1", number: "40" },
        { repo: "acme/api", branch: "c2", number: "41" },
        { repo: "acme/api", branch: "c3", number: "42" },
        { repo: "other/lib", branch: "c4", number: "43" },
      ],
      rows,
      statuses: {
        "acme/api:has-pr": pushed,
        "acme/api:pushed": pushed,
        "acme/api:local-only": { found: true, unpushed: 2 },
        "acme/api:gone": { found: true, upstream: { remote: "origin", branch: "gone", gone: true } },
        "other/lib:pushed-no-upstream": { found: true, pushed: true },
      },
    });
    expect(questions).toEqual({
      "acme/api": { branches: ["pushed", "c1"], prs: [] },
      "other/lib": { branches: ["pushed-no-upstream", "c4"], prs: ["43"] },
    });
  });

  test("a converted branch whose PR was closed comes back while its branch is on GitHub; merged, deleted or tracked by hand, it's forgotten", () => {
    const rows = toPlanRows([
      row("acme/api", "40", "back", { closedAt: "2026-12-01" }),
      row("acme/api", "41", "merged", { mergedAt: "2026-12-01" }),
      row("acme/api", "42", "deleted", { closedAt: "2026-12-01" }),
      row("acme/api", "43", "open"),
      row("acme/api", "44", "unknown", { closedAt: "2026-12-01" }),
    ]);
    const convertedBranches = [
      { repo: "acme/api", branch: "back", number: "40" },
      { repo: "acme/api", branch: "merged", number: "41" },
      { repo: "acme/api", branch: "deleted", number: "42" },
      { repo: "acme/api", branch: "open", number: "43" },
      { repo: "acme/api", branch: "unknown", number: "44" },
      { repo: "acme/api", branch: "retracked", number: "45" },
      // No row: GitHub's state.
      { repo: "other/lib", branch: "gh-closed", number: "5" },
      { repo: "other/lib", branch: "gh-merged", number: "6" },
    ];
    const github = {
      "acme/api": { branches: { back: { exists: true, prs: [] }, deleted: { exists: false, prs: [] } }, prs: {} },
      "other/lib": { branches: { "gh-closed": { exists: true, prs: [] }, "gh-merged": { exists: false, prs: [] } }, prs: { 5: { state: "CLOSED" }, 6: { state: "MERGED" } } },
    };
    const plan = planTrackedBranchSync({ trackedBranches: [{ repo: "acme/api", branch: "retracked" }], convertedBranches, rows, github });
    expect(plan.trackAgain).toEqual([
      { repo: "acme/api", branch: "back", number: "40" },
      { repo: "other/lib", branch: "gh-closed", number: "5" },
    ]);
    expect(plan.drop).toEqual([
      { repo: "acme/api", branch: "merged", number: "41", why: "merged" },
      { repo: "acme/api", branch: "deleted", number: "42", why: "deleted" },
      { repo: "acme/api", branch: "retracked", number: "45", why: "tracked" },
      { repo: "other/lib", branch: "gh-merged", number: "6", why: "merged" },
    ]);
    // The retracked branch has a row with no open PR, so isn't converted.
    expect(plan.convert).toEqual([]);
  });

  test("builds one query per repo with the branch names as variables, and reads its answer", () => {
    const { query, variables } = buildRepoQuery("acme/api", { branches: ["feature/x", 'we"ird'], prs: ["7"] });
    expect(variables).toEqual({ owner: "acme", name: "api", b0: "refs/heads/feature/x", b1: 'refs/heads/we"ird' });
    expect(query).toContain("$b1: String!");
    expect(query).toContain("b1: ref(qualifiedName: $b1)");
    expect(query).toContain("p0: pullRequest(number: 7) { state }");
    expect(query).not.toContain("feature/x");

    expect(
      readRepoAnswer(
        { branches: ["feature/x", "gone"], prs: ["7"] },
        { b0: { associatedPullRequests: { nodes: [{ number: 12, state: "OPEN", isCrossRepository: false }] } }, b1: null, p0: { state: "MERGED" } },
      ),
    ).toEqual({
      branches: {
        "feature/x": { exists: true, prs: [{ number: "12", state: "OPEN", crossRepository: false }] },
        gone: { exists: false, prs: [] },
      },
      prs: { 7: { state: "MERGED" } },
    });
  });

  test("keeps GitHub's answers a few minutes, forgets a repo's on request, and leaves out a repo whose query fails", async () => {
    let time = 0;
    const calls = [];
    const warnings = [];
    const github = createTrackedBranchGithub({
      now: () => time,
      cacheMs: 1000,
      console: { warn: (message) => warnings.push(message) },
      runGraphql: async ({ repo, variables }) => {
        calls.push(repo);
        if (repo === "bad/repo") throw new Error("HTTP 502");
        return { repository: { b0: variables.b0 ? { associatedPullRequests: { nodes: [] } } : null } };
      },
    });
    const questions = { "acme/api": { branches: ["a"], prs: [] }, "bad/repo": { branches: ["a"], prs: [] } };
    expect(await github.ask(questions)).toEqual({ "acme/api": { branches: { a: { exists: true, prs: [] } }, prs: {} } });
    expect(warnings).toHaveLength(1);
    await github.ask({ "acme/api": { branches: ["a"], prs: [] } });
    expect(calls).toEqual(["acme/api", "bad/repo"]);
    github.forget("acme/api");
    await github.ask({ "acme/api": { branches: ["a"], prs: [] } });
    time = 2000;
    await github.ask({ "acme/api": { branches: ["a"], prs: [] } });
    expect(calls).toEqual(["acme/api", "bad/repo", "acme/api", "acme/api"]);
  });

  test("a repo whose query keeps failing is logged when it starts, then at most once an hour, and once when it works again", async () => {
    let time = 0;
    let failing = true;
    const warnings = [];
    const github = createTrackedBranchGithub({
      now: () => time,
      cacheMs: 0,
      logEveryMs: 1000,
      console: { warn: (message) => warnings.push(message) },
      runGraphql: async () => {
        if (failing) throw new Error("gh auth login");
        return { repository: { b0: null } };
      },
    });
    const questions = { "acme/api": { branches: ["a"], prs: [] } };
    for (const at of [0, 100, 500, 999]) {
      time = at;
      await github.ask(questions);
    }
    expect(warnings).toHaveLength(1);
    time = 1000;
    await github.ask(questions);
    expect(warnings).toHaveLength(2);
    failing = false;
    time = 1100;
    await github.ask(questions);
    await github.ask(questions);
    expect(warnings).toHaveLength(3);
    expect(warnings[2]).toContain("works again");
  });

  test("adds a branch's note to a PR's Other notes once, and takes it out again only while it's as it was put", () => {
    expect(addNoteToOtherNotes("", "Spike")).toBe("Spike");
    expect(addNoteToOtherNotes("Mine\n", "Spike")).toBe("Mine\n\nSpike");
    expect(addNoteToOtherNotes("Mine\n\nSpike", "Spike")).toBe("Mine\n\nSpike");
    expect(removeNoteFromOtherNotes("Spike", "Spike")).toBe("");
    expect(removeNoteFromOtherNotes("Mine\n\nSpike", "Spike")).toBe("Mine");
    expect(removeNoteFromOtherNotes("Spike, edited", "Spike")).toBe("Spike, edited");
  });
});
