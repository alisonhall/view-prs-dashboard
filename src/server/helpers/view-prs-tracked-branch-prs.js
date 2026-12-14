// Tracked branches and their PRs (Tracked Branches, phase 3): a tracked
// branch whose PR opens becomes that PR, and one whose PR is then closed
// without merging - its branch still on GitHub - is tracked again.
//
// What a branch's PR is comes from the PR rows first (and the clone's
// match of a row's branch to the local one, describeBranch's pr), then
// from GitHub, asked only what the rows can't tell: a PR outside them (a
// repo not followed, or followed by numbers), and whether a closed PR's
// branch is still there. One small GraphQL query per repo, kept a few
// minutes.

const GITHUB_CACHE_MS = 3 * 60 * 1000;
const PRS_PER_BRANCH = 5;

// A row's state: "open", "merged" or "closed".
const rowState = (row) => (row.mergedAt ? "merged" : row.closedAt ? "closed" : "open");

// The rows as the plan wants them: [{ repo, number, branch,
// crossRepository, state }].
const toPlanRows = (rows) =>
  (rows || [])
    .filter((entry) => entry && entry.repo && entry.data)
    .map((entry) => ({
      repo: entry.repo,
      number: String(entry.prNumber || entry.data.number || ""),
      branch: String(entry.data.sourceBranch || ""),
      crossRepository: entry.data.crossRepository === true,
      state: rowState(entry.data),
    }))
    .filter((row) => /^\d+$/.test(row.number));

// The newest open PR from the branch (this repo's, not a fork's of the
// same name): its row's, else the clone's match's, else GitHub's.
const openPrOf = (entry, { rows, status, github }) => {
  const fromRows = rows
    .filter((row) => row.repo === entry.repo && row.branch === entry.branch && !row.crossRepository && row.state === "open")
    .sort((a, b) => Number(b.number) - Number(a.number))[0];
  if (fromRows) return fromRows.number;
  if (status?.pr && !status.pr.done) return String(status.pr.number);
  const fromGithub = (github?.branches?.[entry.branch]?.prs || []).find((pr) => pr.state === "OPEN" && !pr.crossRepository);
  return fromGithub ? String(fromGithub.number) : "";
};

// Whether a branch is on GitHub as far as the clone knows - pushed, so
// worth asking GitHub about.
const isPushed = (status) => Boolean(status?.found && ((status.upstream && !status.upstream.gone) || status.pushed));

// What GitHub has to be asked, by repo: { repo: { branches: [name],
// prs: [number] } } - the pushed tracked branches with no open PR in the
// rows, and each converted branch whose PR isn't open in the rows (its
// state, unless a row says it, and whether its branch is still there).
const planGithubQuestions = ({ trackedBranches = [], convertedBranches = [], rows = [], statuses = {} }) => {
  const questions = {};
  const ask = (repo, kind, value) => {
    questions[repo] = questions[repo] || { branches: [], prs: [] };
    if (!questions[repo][kind].includes(value)) questions[repo][kind].push(value);
  };
  trackedBranches.forEach((entry) => {
    const status = statuses[`${entry.repo}:${entry.branch}`];
    if (openPrOf(entry, { rows, status })) return;
    if (isPushed(status)) ask(entry.repo, "branches", entry.branch);
  });
  convertedBranches.forEach((record) => {
    const row = rows.find((item) => item.repo === record.repo && item.number === record.number);
    if (row?.state === "open" || row?.state === "merged") return;
    if (!row) ask(record.repo, "prs", record.number);
    ask(record.repo, "branches", record.branch);
  });
  return questions;
};

// What to do: { convert: [{ repo, branch, number }], trackAgain: [{ repo,
// branch, number }], drop: [{ repo, branch, number, why: "merged" |
// "deleted" | "tracked" }], undismiss: [{ repo, branch, number }] - a
// branch taken back from a PR (Undo) that has since been closed or merged,
// so the PR converts it again if it's reopened }. github: repo => { branches: name => {
// exists, prs: [{ number, state, crossRepository }] }, prs: number => {
// state } } (GitHub's states: OPEN, CLOSED, MERGED) - a repo, branch or PR
// it has no answer for is left until it has.
const planTrackedBranchSync = ({ trackedBranches = [], convertedBranches = [], rows = [], statuses = {}, github = {} }) => {
  const plan = { convert: [], trackAgain: [], drop: [], undismiss: [] };
  trackedBranches.forEach((entry) => {
    if (entry.prDismissed) {
      const row = rows.find((item) => item.repo === entry.repo && item.number === entry.prDismissed);
      const status = statuses[`${entry.repo}:${entry.branch}`];
      const done = (row && row.state !== "open") || (status?.pr && String(status.pr.number) === entry.prDismissed && status.pr.done);
      if (done) plan.undismiss.push({ repo: entry.repo, branch: entry.branch, number: entry.prDismissed });
    }
    const number = openPrOf(entry, { rows, status: statuses[`${entry.repo}:${entry.branch}`], github: github[entry.repo] });
    if (number && number !== entry.prDismissed) plan.convert.push({ repo: entry.repo, branch: entry.branch, number });
  });
  convertedBranches.forEach((record) => {
    const item = { repo: record.repo, branch: record.branch, number: record.number };
    // Tracked again by hand meanwhile: nothing left to bring back.
    if (trackedBranches.some((entry) => entry.repo === record.repo && entry.branch === record.branch)) {
      plan.drop.push({ ...item, why: "tracked" });
      return;
    }
    const row = rows.find((candidate) => candidate.repo === record.repo && candidate.number === record.number);
    const answers = github[record.repo];
    const branch = answers?.branches?.[record.branch];
    const githubState = answers?.prs?.[record.number]?.state || (branch?.prs || []).find((pr) => String(pr.number) === record.number)?.state;
    const state = row?.state || (githubState ? githubState.toLowerCase() : "");
    if (state === "merged") plan.drop.push({ ...item, why: "merged" });
    else if (state === "closed") {
      if (branch?.exists === true) plan.trackAgain.push(item);
      else if (branch?.exists === false) plan.drop.push({ ...item, why: "deleted" });
    }
  });
  return plan;
};

// The GraphQL query for one repo's questions, and its variables: each
// branch's ref (null once deleted) with its newest PRs, each PR's state.
const buildRepoQuery = (repo, { branches = [], prs = [] }) => {
  const [owner, name] = repo.split("/");
  const variables = { owner, name };
  const params = ["$owner: String!", "$name: String!"];
  const fields = [];
  branches.forEach((branch, index) => {
    variables[`b${index}`] = `refs/heads/${branch}`;
    params.push(`$b${index}: String!`);
    fields.push(
      `b${index}: ref(qualifiedName: $b${index}) { associatedPullRequests(first: ${PRS_PER_BRANCH}, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { number state isCrossRepository } } }`,
    );
  });
  prs.forEach((number, index) => {
    fields.push(`p${index}: pullRequest(number: ${Number(number)}) { state }`);
  });
  return { query: `query(${params.join(", ")}) { repository(owner: $owner, name: $name) { ${fields.join(" ")} } }`, variables };
};

// GitHub's answer as planTrackedBranchSync takes it.
const readRepoAnswer = ({ branches = [], prs = [] }, repository) => {
  const answer = { branches: {}, prs: {} };
  if (!repository) return answer;
  branches.forEach((branch, index) => {
    const ref = repository[`b${index}`];
    answer.branches[branch] = {
      exists: Boolean(ref),
      prs: (ref?.associatedPullRequests?.nodes || []).map((pr) => ({
        number: String(pr.number),
        state: String(pr.state || ""),
        crossRepository: pr.isCrossRepository === true,
      })),
    };
  });
  prs.forEach((number, index) => {
    const pr = repository[`p${index}`];
    if (pr?.state) answer.prs[number] = { state: String(pr.state) };
  });
  return answer;
};

// Asks GitHub, a repo at a time, keeping each answer for cacheMs (the same
// questions of the same repo aren't asked again sooner). runGraphql({ repo,
// query, variables }) resolves to the response's data. A repo whose query
// fails is left out, so the rest still sync: logged when it starts failing,
// then at most once every logEveryMs while it goes on (gh not signed in
// fails every minute the page is open), and once more when it works again.
const LOG_EVERY_MS = 60 * 60 * 1000;
const createTrackedBranchGithub = ({
  runGraphql,
  now = () => Date.now(),
  cacheMs = GITHUB_CACHE_MS,
  logEveryMs = LOG_EVERY_MS,
  console: logger = console,
}) => {
  const cache = new Map();
  // repo => when its failure was last logged, while it's failing.
  const failingSince = new Map();
  const ask = async (questions) => {
    const answers = {};
    await Promise.all(
      Object.entries(questions).map(async ([repo, wanted]) => {
        const sorted = { branches: [...wanted.branches].sort(), prs: [...wanted.prs].sort() };
        if (sorted.branches.length === 0 && sorted.prs.length === 0) return;
        const cacheKey = `${repo}\n${JSON.stringify(sorted)}`;
        const cached = cache.get(cacheKey);
        if (cached && now() - cached.at < cacheMs) {
          answers[repo] = cached.answer;
          return;
        }
        try {
          const { query, variables } = buildRepoQuery(repo, sorted);
          const data = await runGraphql({ repo, query, variables });
          const answer = readRepoAnswer(sorted, data?.repository);
          // A repo GitHub doesn't know (renamed, no access): no answer.
          if (!data?.repository) return;
          [...cache.keys()].filter((key) => key.startsWith(`${repo}\n`)).forEach((key) => cache.delete(key));
          cache.set(cacheKey, { at: now(), answer });
          answers[repo] = answer;
          if (failingSince.delete(repo)) logger.warn?.(`[view-prs] asking GitHub about ${repo}'s tracked branches works again`);
        } catch (error) {
          const lastLogged = failingSince.get(repo);
          if (lastLogged === undefined || now() - lastLogged >= logEveryMs) {
            failingSince.set(repo, now());
            logger.warn?.(
              `[view-prs] asking GitHub about ${repo}'s tracked branches failed (said again at most hourly while it fails): ${error?.message || error}`,
            );
          }
        }
      }),
    );
    return answers;
  };
  // Forgets a repo's answers (after a change of ours, so the next sync asks).
  const forget = (repo) => [...cache.keys()].filter((key) => key.startsWith(`${repo}\n`)).forEach((key) => cache.delete(key));
  return { ask, forget };
};

// A converted branch's note added to its PR's Other notes (on its own, or
// after what's there, a blank line between); and taken out again (Undo)
// when it's still as it was put.
const NOTE_SEPARATOR = "\n\n";
const addNoteToOtherNotes = (otherNotes, note) => {
  const current = String(otherNotes || "");
  const text = String(note || "");
  if (!text.trim() || current.includes(text)) return current;
  return current.trim() ? `${current.replace(/\s+$/, "")}${NOTE_SEPARATOR}${text}` : text;
};
const removeNoteFromOtherNotes = (otherNotes, note) => {
  const current = String(otherNotes || "");
  const text = String(note || "");
  if (!text.trim()) return current;
  if (current === text) return "";
  if (current.endsWith(`${NOTE_SEPARATOR}${text}`)) return current.slice(0, -(NOTE_SEPARATOR.length + text.length));
  return current;
};

module.exports = {
  GITHUB_CACHE_MS,
  toPlanRows,
  planGithubQuestions,
  planTrackedBranchSync,
  buildRepoQuery,
  readRepoAnswer,
  createTrackedBranchGithub,
  addNoteToOtherNotes,
  removeNoteFromOtherNotes,
};
