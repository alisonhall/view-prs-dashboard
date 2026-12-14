const path = require("path");
const { writeFileReplacingSync } = require("../helpers/file-io-helpers");

// Which PRs are in view, and why (the sources file, VIEW_PRS_SOURCES_FILE):
// - subscriptions: repos followed as a whole. mode "recent" takes the
//   repo's recent PRs, as the dashboard always has; mode "numbers" only
//   the PR numbers listed.
// - trackedPrs: PRs added one by one (by URL), from any repo.
// - trackedBranches: branches with no PR, chosen from a clone's local
//   branches (Settings › Local clones) - { repo, branch, base?, note?,
//   addedAt? }: base overrides the repo's default branch as what it's
//   compared with. They don't change which PRs are fetched; their status
//   is read from this computer's clone (view-prs-local-branches.js).
//   prDismissed: the number of an open PR it was taken back from (the
//   conversion's Undo), so that PR doesn't turn it into a PR again.
// - convertedBranches: tracked branches that became their PR - { repo,
//   branch, number, base?, note?, addedAt?, convertedAt, addedTo? } - so
//   one whose PR is closed without merging can be tracked again as it was
//   (view-prs-tracked-branch-prs.js). addedTo says where the conversion
//   put the PR to keep it in view ("trackedPrs" or "numbers"), for Undo.
//   noteWhole: the PR had no Other notes before, so they're the branch's
//   note from then on, edits included - and its note when it comes back.
//   noteAdded: the conversion added the note to them (Undo takes it out).
// Rows are still keyed by repo and number in the data file; this says
// which repos and PRs the background updates fetch. Only the server writes
// it, whole (writeFileReplacingSync). A file that doesn't exist yet is
// seeded once from the repos the dashboard tracked before it existed
// (inferTrackedRepos), so nothing changes when it first appears - once:
// a marker beside it (<file>.seeded) says it has been, so one deleted or
// set aside later starts empty rather than seeded again, which would
// subscribe every repo with a row (those unsubscribed, and those of PRs
// added one by one, included).

const SOURCES_VERSION = 1;
const SUBSCRIPTION_MODES = new Set(["recent", "numbers"]);
const CONVERSION_ADDED_TO = new Set(["trackedPrs", "numbers"]);
const HOSTNAME_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

const toTrimmed = (value) => (value === null || value === undefined ? "" : String(value).trim());

// A branch name git would take (git check-ref-format's rules, near enough):
// no spaces or control characters, none of ~^:?*[\, no "..", "@{" or "//",
// not starting with - or /, not ending with /, . or .lock.
const MAX_BRANCH_LENGTH = 255;
const MAX_NOTE_LENGTH = 4000;
const isBranchName = (value) => {
  const name = String(value || "");
  return (
    name.length > 0 &&
    name.length <= MAX_BRANCH_LENGTH &&
    // eslint-disable-next-line no-control-regex
    !/[\x00-\x20\x7f~^:?*[\\]/.test(name) &&
    !/\.\.|@\{|\/\//.test(name) &&
    !/^[-/]/.test(name) &&
    !/(\/|\.|\.lock)$/.test(name) &&
    !/(^|\/)\./.test(name) &&
    name !== "@"
  );
};
// A tracked branch's key, as the page and the routes name it: repo:branch
// (git allows no ":" in a branch name).
const trackedBranchKey = (repo, branch) => `${repo}:${branch}`;

const isPlainObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

const createViewPrsSourcesStorage = ({ fs, sourcesFile, isRepoSlug, console: logger = console }) => {
  // A GitHub Enterprise host ("github.example.com"); github.com is the
  // default, so it's left out.
  const normalizeHost = (value) => {
    const host = toTrimmed(value).toLowerCase();
    return host && host !== "github.com" && HOSTNAME_PATTERN.test(host) ? host : "";
  };

  const normalizeNumbers = (list) =>
    Array.from(new Set((Array.isArray(list) ? list : []).map(toTrimmed).filter((value) => /^\d+$/.test(value))));

  const normalizeSources = (raw) => {
    const source = isPlainObject(raw) ? raw : {};
    const subscriptions = [];
    const seenRepos = new Set();
    (Array.isArray(source.subscriptions) ? source.subscriptions : []).forEach((entry) => {
      const repo = toTrimmed(entry?.repo);
      if (!isRepoSlug(repo) || seenRepos.has(repo)) return;
      seenRepos.add(repo);
      const mode = SUBSCRIPTION_MODES.has(entry?.mode) ? entry.mode : "recent";
      const host = normalizeHost(entry?.host);
      subscriptions.push({
        repo,
        mode,
        ...(mode === "numbers" ? { numbers: normalizeNumbers(entry?.numbers) } : {}),
        ...(host ? { host } : {}),
      });
    });

    const trackedPrs = [];
    const seenPrs = new Set();
    (Array.isArray(source.trackedPrs) ? source.trackedPrs : []).forEach((entry) => {
      const repo = toTrimmed(entry?.repo);
      const number = toTrimmed(entry?.number);
      const key = `${repo}#${number}`;
      if (!isRepoSlug(repo) || !/^\d+$/.test(number) || seenPrs.has(key)) return;
      seenPrs.add(key);
      const host = normalizeHost(entry?.host);
      trackedPrs.push({
        repo,
        number,
        ...(toTrimmed(entry?.url) ? { url: toTrimmed(entry.url) } : {}),
        ...(host ? { host } : {}),
        ...(toTrimmed(entry?.addedAt) ? { addedAt: toTrimmed(entry.addedAt) } : {}),
      });
    });

    const trackedBranches = [];
    const seenBranches = new Set();
    (Array.isArray(source.trackedBranches) ? source.trackedBranches : []).forEach((entry) => {
      const repo = toTrimmed(entry?.repo);
      const branch = toTrimmed(entry?.branch);
      const key = trackedBranchKey(repo, branch);
      if (!isRepoSlug(repo) || !isBranchName(branch) || seenBranches.has(key)) return;
      seenBranches.add(key);
      const base = toTrimmed(entry?.base);
      const note = typeof entry?.note === "string" ? entry.note.slice(0, MAX_NOTE_LENGTH) : "";
      const prDismissed = toTrimmed(entry?.prDismissed);
      trackedBranches.push({
        repo,
        branch,
        ...(base && isBranchName(base) ? { base } : {}),
        ...(note.trim() ? { note } : {}),
        ...(toTrimmed(entry?.addedAt) ? { addedAt: toTrimmed(entry.addedAt) } : {}),
        ...(/^\d+$/.test(prDismissed) ? { prDismissed } : {}),
      });
    });

    const convertedBranches = [];
    const seenConverted = new Set();
    (Array.isArray(source.convertedBranches) ? source.convertedBranches : []).forEach((entry) => {
      const repo = toTrimmed(entry?.repo);
      const branch = toTrimmed(entry?.branch);
      const number = toTrimmed(entry?.number);
      const key = trackedBranchKey(repo, branch);
      if (!isRepoSlug(repo) || !isBranchName(branch) || !/^\d+$/.test(number) || seenConverted.has(key)) return;
      seenConverted.add(key);
      const base = toTrimmed(entry?.base);
      const note = typeof entry?.note === "string" ? entry.note.slice(0, MAX_NOTE_LENGTH) : "";
      const addedTo = CONVERSION_ADDED_TO.has(entry?.addedTo) ? entry.addedTo : "";
      convertedBranches.push({
        repo,
        branch,
        number,
        ...(base && isBranchName(base) ? { base } : {}),
        ...(note.trim() ? { note } : {}),
        ...(toTrimmed(entry?.addedAt) ? { addedAt: toTrimmed(entry.addedAt) } : {}),
        convertedAt: toTrimmed(entry?.convertedAt) || new Date(0).toISOString(),
        ...(addedTo ? { addedTo } : {}),
        ...(entry?.noteWhole === true ? { noteWhole: true } : {}),
        ...(entry?.noteAdded === true ? { noteAdded: true } : {}),
      });
    });

    // When it started empty because the file was lost (see loadSources),
    // and where an unreadable one was set aside: until the next change.
    const lost =
      isPlainObject(source.lost) && toTrimmed(source.lost.at)
        ? {
            at: toTrimmed(source.lost.at),
            ...(toTrimmed(source.lost.asidePath) ? { asidePath: toTrimmed(source.lost.asidePath) } : {}),
          }
        : null;

    return {
      version: SOURCES_VERSION,
      subscriptions,
      trackedPrs,
      ...(trackedBranches.length > 0 ? { trackedBranches } : {}),
      ...(convertedBranches.length > 0 ? { convertedBranches } : {}),
      ...(lost ? { lost } : {}),
    };
  };

  const seededMarkerFile = `${sourcesFile}.seeded`;
  const wasSeeded = () => fs.existsSync(seededMarkerFile);
  const markSeeded = () => {
    if (wasSeeded()) return;
    try {
      fs.writeFileSync(seededMarkerFile, `${new Date().toISOString()}\n`, "utf8");
    } catch (error) {
      logger.warn?.(`[view-prs] unable to write ${seededMarkerFile}: ${error.message}`);
    }
  };

  // Where the last unreadable file was set aside, for loadSources to say.
  let lastAsidePath = "";

  // The stored sources, or null when there's no file - or an unreadable
  // one, which is set aside (not deleted) so it can be seeded afresh.
  const readSources = () => {
    if (!fs.existsSync(sourcesFile)) return null;
    try {
      const stored = normalizeSources(JSON.parse(fs.readFileSync(sourcesFile, "utf8")));
      // A file from before the marker counts as seeded too.
      markSeeded();
      return stored;
    } catch (error) {
      const asidePath = `${sourcesFile}.unreadable-${Date.now()}`;
      try {
        fs.renameSync(sourcesFile, asidePath);
        lastAsidePath = asidePath;
        logger.warn?.(`[view-prs] sources file unreadable (${error.message}); kept as ${asidePath}`);
      } catch (_renameError) {
        logger.warn?.(`[view-prs] sources file unreadable (${error.message})`);
      }
      return null;
    }
  };

  const writeSources = (sources) => {
    const normalized = normalizeSources(sources);
    fs.mkdirSync(path.dirname(sourcesFile), { recursive: true });
    writeFileReplacingSync(fs, sourcesFile, `${JSON.stringify(normalized, null, 2)}\n`);
    markSeeded();
    return normalized;
  };

  // A change made here (not loadSources' start): the file no longer stands
  // for a lost one.
  const writeChange = (sources) => writeSources({ ...sources, lost: undefined });

  const seededSources = (repos) =>
    normalizeSources({ subscriptions: repos.map((repo) => ({ repo, mode: "recent" })) });

  // The sources to start from without a file: none once the file has been
  // seeded (the marker), or else the seed's - null when the seed can't tell
  // (seedRepos returns null: the data couldn't be read).
  const startingSources = (seedRepos) => {
    if (wasSeeded()) return normalizeSources({});
    const seed = seedRepos();
    return Array.isArray(seed) ? seededSources(seed) : null;
  };

  // The sources, seeded and written the first time: a "recent"
  // subscription for each repo seedRepos() names. Null - nothing written -
  // while there's no file and the seed names no repo, or can't tell. Written
  // then, it would stand for good: every repo dropped by one failed read.
  // A file gone after it was seeded starts empty, and says so.
  const loadSources = ({ seedRepos = () => null } = {}) => {
    const stored = readSources();
    if (stored) return stored;
    const seeded = wasSeeded();
    const starting = startingSources(seedRepos);
    if (!starting || (!seeded && starting.subscriptions.length === 0)) return null;
    let toWrite = starting;
    if (seeded) {
      logger.warn?.(`[view-prs] sources file missing (${sourcesFile}); starting with no subscriptions or added PRs`);
      toWrite = { ...starting, lost: { at: new Date().toISOString(), asidePath: lastAsidePath } };
    }
    lastAsidePath = "";
    try {
      return writeSources(toWrite);
    } catch (error) {
      logger.warn?.(`[view-prs] unable to write sources file: ${error.message}`);
      return normalizeSources(toWrite);
    }
  };

  // The stored sources, or those to start from; null when they can't be
  // told (see startingSources), and a change then is better not written: a
  // file of it alone would drop the seed's repos.
  const readOrStartSources = (seedRepos) => readSources() || startingSources(seedRepos);

  const getRecentSubscriptionRepos = (sources) =>
    (sources?.subscriptions || []).filter((entry) => entry.mode === "recent").map((entry) => entry.repo);

  // Each repo's PRs fetched on their own rather than with the rest of the
  // repo: those of a "numbers" subscription and those added one by one.
  const getExplicitPrNumbersByRepo = (sources) => {
    const byRepo = {};
    const add = (repo, number) => {
      byRepo[repo] = byRepo[repo] || [];
      if (!byRepo[repo].includes(number)) byRepo[repo].push(number);
    };
    (sources?.subscriptions || [])
      .filter((entry) => entry.mode === "numbers")
      .forEach((entry) => (entry.numbers || []).forEach((number) => add(entry.repo, number)));
    (sources?.trackedPrs || []).forEach((entry) => add(entry.repo, entry.number));
    return byRepo;
  };

  // The GitHub Enterprise host a repo is on ("" for github.com): its
  // subscription's, or else a PR added from it.
  const getRepoHost = (sources, repo) =>
    [...(sources?.subscriptions || []), ...(sources?.trackedPrs || [])].find(
      (entry) => entry.repo === repo && entry.host,
    )?.host || "";

  // Subscribes a repo to its recent PRs, unless it's subscribed already
  // (in either mode, which is kept). Returns whether it was added. Without
  // a file, the seed's repos come too - unless the seed can't tell, when
  // nothing is written. Its rows seed it later anyway.
  const subscribeRepo = (repo, { seedRepos = () => null } = {}) => {
    const safeRepo = toTrimmed(repo);
    if (!isRepoSlug(safeRepo)) return false;
    const sources = readOrStartSources(seedRepos);
    if (!sources) return false;
    if (sources.subscriptions.some((entry) => entry.repo === safeRepo)) return false;
    writeChange({ ...sources, subscriptions: [...sources.subscriptions, { repo: safeRepo, mode: "recent" }] });
    return true;
  };

  // Tracks a PR added on its own (by URL). { added, entry }: added false
  // when it was tracked already (entry is the stored one). Throws when the
  // sources can't be told (as subscribeRepo writes nothing then) or the PR
  // isn't one.
  const addTrackedPr = ({ repo, number, url, host }, { seedRepos = () => null, now = () => new Date() } = {}) => {
    const safeRepo = toTrimmed(repo);
    const safeNumber = toTrimmed(number);
    if (!isRepoSlug(safeRepo) || !/^\d+$/.test(safeNumber)) {
      throw new Error(`Not a PR: ${safeRepo}#${safeNumber}`);
    }
    const sources = readOrStartSources(seedRepos);
    if (!sources) {
      throw new Error("The stored PR data couldn't be read, so the sources file wasn't written; try again once it can be");
    }
    const existing = sources.trackedPrs.find((entry) => entry.repo === safeRepo && entry.number === safeNumber);
    if (existing) return { added: false, entry: existing };
    const written = writeChange({
      ...sources,
      trackedPrs: [...sources.trackedPrs, { repo: safeRepo, number: safeNumber, url, host, addedAt: now().toISOString() }],
    });
    return {
      added: true,
      entry: written.trackedPrs.find((entry) => entry.repo === safeRepo && entry.number === safeNumber),
    };
  };

  // Subscribes a repo, or changes its subscription: mode "recent" (its
  // recent PRs) or "numbers" (only these). Keeps its place in the list, and
  // its host unless given one. Returns the subscription. Throws as
  // addTrackedPr does.
  const upsertSubscription = ({ repo, mode, numbers, host }, { seedRepos = () => null } = {}) => {
    const safeRepo = toTrimmed(repo);
    if (!isRepoSlug(safeRepo)) throw new Error(`Not a repo: ${safeRepo}`);
    if (!SUBSCRIPTION_MODES.has(mode)) throw new Error(`Not a subscription mode: ${mode}`);
    const sources = readOrStartSources(seedRepos);
    if (!sources) {
      throw new Error("The stored PR data couldn't be read, so the sources file wasn't written; try again once it can be");
    }
    const existing = sources.subscriptions.find((entry) => entry.repo === safeRepo);
    const next = { repo: safeRepo, mode, numbers, host: host === undefined ? existing?.host : host };
    const subscriptions = existing
      ? sources.subscriptions.map((entry) => (entry === existing ? next : entry))
      : [...sources.subscriptions, next];
    return writeChange({ ...sources, subscriptions }).subscriptions.find((entry) => entry.repo === safeRepo);
  };

  // Unsubscribes a repo (its PRs added one by one stay). Returns whether it
  // was subscribed.
  const removeSubscription = (repo) => {
    const sources = readSources();
    if (!sources) return false;
    const safeRepo = toTrimmed(repo);
    const subscriptions = sources.subscriptions.filter((entry) => entry.repo !== safeRepo);
    if (subscriptions.length === sources.subscriptions.length) return false;
    writeChange({ ...sources, subscriptions });
    return true;
  };

  // Stops tracking a PR added on its own. Returns whether it was tracked.
  const removeTrackedPr = (repo, number) => {
    const sources = readSources();
    if (!sources) return false;
    const safeRepo = toTrimmed(repo);
    const safeNumber = toTrimmed(number);
    const trackedPrs = sources.trackedPrs.filter((entry) => !(entry.repo === safeRepo && entry.number === safeNumber));
    if (trackedPrs.length === sources.trackedPrs.length) return false;
    writeChange({ ...sources, trackedPrs });
    return true;
  };

  // The sources to change, or a throw saying why they can't be (as
  // addTrackedPr).
  const sourcesToChange = (seedRepos) => {
    const sources = readOrStartSources(seedRepos);
    if (!sources) {
      throw new Error("The stored PR data couldn't be read, so the sources file wasn't written; try again once it can be");
    }
    return sources;
  };
  const findTrackedBranch = (sources, repo, branch) =>
    (sources?.trackedBranches || []).find((entry) => entry.repo === repo && entry.branch === branch) || null;

  // Tracks a branch with no PR, with a base and note when given (Untrack's
  // Undo gives back both, and when it was first tracked). { added, entry }:
  // added false when it was tracked already. Throws when it isn't a repo
  // and branch, or the sources can't be told.
  const addTrackedBranch = ({ repo, branch, base, note, addedAt }, { seedRepos = () => null, now = () => new Date() } = {}) => {
    const safeRepo = toTrimmed(repo);
    const safeBranch = toTrimmed(branch);
    if (!isRepoSlug(safeRepo)) throw new Error(`Not a repo: ${safeRepo}`);
    if (!isBranchName(safeBranch)) throw new Error(`Not a branch name: ${safeBranch}`);
    const safeBase = toTrimmed(base);
    if (safeBase && !isBranchName(safeBase)) throw new Error(`Not a branch name: ${safeBase}`);
    if (note !== undefined && note !== null && typeof note !== "string") throw new Error("Not a note: give text");
    if (typeof note === "string" && note.length > MAX_NOTE_LENGTH) throw new Error(`The note is too long (over ${MAX_NOTE_LENGTH} characters)`);
    const safeNote = typeof note === "string" && note.trim() ? note : "";
    const safeAddedAt = toTrimmed(addedAt) && !Number.isNaN(Date.parse(toTrimmed(addedAt))) ? toTrimmed(addedAt) : now().toISOString();
    const sources = sourcesToChange(seedRepos);
    const existing = findTrackedBranch(sources, safeRepo, safeBranch);
    if (existing) return { added: false, entry: existing };
    const written = writeChange({
      ...sources,
      trackedBranches: [
        ...(sources.trackedBranches || []),
        { repo: safeRepo, branch: safeBranch, ...(safeBase ? { base: safeBase } : {}), ...(safeNote ? { note: safeNote } : {}), addedAt: safeAddedAt },
      ],
    });
    return { added: true, entry: findTrackedBranch(written, safeRepo, safeBranch) };
  };

  // Changes a tracked branch's base ("" or null: the repo's default branch
  // again) or note ("" clears it); what isn't given stays. The entry, or
  // null when it isn't tracked. Throws as addTrackedBranch does.
  const updateTrackedBranch = ({ repo, branch, base, note }, { seedRepos = () => null } = {}) => {
    const safeRepo = toTrimmed(repo);
    const safeBranch = toTrimmed(branch);
    if (base !== undefined && base !== null && toTrimmed(base) && !isBranchName(toTrimmed(base))) {
      throw new Error(`Not a branch name: ${toTrimmed(base)}`);
    }
    if (note !== undefined && note !== null && typeof note !== "string") throw new Error("Not a note: give text");
    if (typeof note === "string" && note.length > MAX_NOTE_LENGTH) throw new Error(`The note is too long (over ${MAX_NOTE_LENGTH} characters)`);
    const sources = sourcesToChange(seedRepos);
    const existing = findTrackedBranch(sources, safeRepo, safeBranch);
    if (!existing) return null;
    const next = { ...existing };
    if (base !== undefined) {
      if (toTrimmed(base)) next.base = toTrimmed(base);
      else delete next.base;
    }
    if (note !== undefined) {
      if (typeof note === "string" && note.trim()) next.note = note;
      else delete next.note;
    }
    const written = writeChange({
      ...sources,
      trackedBranches: sources.trackedBranches.map((entry) => (entry === existing ? next : entry)),
    });
    return findTrackedBranch(written, safeRepo, safeBranch);
  };

  // Stops tracking a branch (the branch itself is untouched). Returns the
  // entry it was, or null when it wasn't tracked.
  const removeTrackedBranch = (repo, branch) => {
    const sources = readSources();
    if (!sources) return null;
    const existing = findTrackedBranch(sources, toTrimmed(repo), toTrimmed(branch));
    if (!existing) return null;
    const trackedBranches = sources.trackedBranches.filter((entry) => entry !== existing);
    writeChange({ ...sources, trackedBranches });
    return existing;
  };

  const findConverted = (sources, repo, branch) =>
    (sources?.convertedBranches || []).find((entry) => entry.repo === repo && entry.branch === branch) || null;
  const withoutConverted = (sources, record) => (sources.convertedBranches || []).filter((entry) => entry !== record);

  // A tracked branch whose PR has opened becomes that PR: the branch entry
  // goes, a record of it is kept (convertedBranches), and the PR is kept in
  // view as its repo is followed - nothing for a repo subscribed to its
  // recent PRs, its number added to a "numbers" subscription, else added
  // to trackedPrs. One write. { record, addedTo } - addedTo "" when nothing
  // was added - or null when the branch isn't tracked.
  const convertTrackedBranch = ({ repo, branch, number, noteWhole = false, noteAdded = false }, { now = () => new Date() } = {}) => {
    const safeNumber = toTrimmed(number);
    if (!/^\d+$/.test(safeNumber)) throw new Error(`Not a PR number: ${safeNumber}`);
    const sources = readSources();
    if (!sources) return null;
    const existing = findTrackedBranch(sources, toTrimmed(repo), toTrimmed(branch));
    if (!existing) return null;
    const subscription = sources.subscriptions.find((entry) => entry.repo === existing.repo);
    let { subscriptions, trackedPrs } = sources;
    let addedTo = "";
    if (subscription?.mode === "numbers") {
      if (!(subscription.numbers || []).includes(safeNumber)) {
        addedTo = "numbers";
        subscriptions = subscriptions.map((entry) =>
          entry === subscription ? { ...entry, numbers: [...(entry.numbers || []), safeNumber] } : entry,
        );
      }
    } else if (!subscription && !trackedPrs.some((entry) => entry.repo === existing.repo && entry.number === safeNumber)) {
      addedTo = "trackedPrs";
      trackedPrs = [...trackedPrs, { repo: existing.repo, number: safeNumber, addedAt: now().toISOString() }];
    }
    const record = {
      repo: existing.repo,
      branch: existing.branch,
      number: safeNumber,
      ...(existing.base ? { base: existing.base } : {}),
      ...(existing.note ? { note: existing.note } : {}),
      ...(existing.addedAt ? { addedAt: existing.addedAt } : {}),
      convertedAt: now().toISOString(),
      ...(addedTo ? { addedTo } : {}),
      ...(noteWhole ? { noteWhole: true } : {}),
      ...(noteAdded ? { noteAdded: true } : {}),
    };
    const written = writeChange({
      ...sources,
      subscriptions,
      trackedPrs,
      trackedBranches: sources.trackedBranches.filter((entry) => entry !== existing),
      convertedBranches: [...(sources.convertedBranches || []).filter((entry) => !(entry.repo === record.repo && entry.branch === record.branch)), record],
    });
    return { record: findConverted(written, record.repo, record.branch), addedTo };
  };

  // A converted branch tracked again as it was before (its base, note and
  // when it was first tracked), its record gone. dismiss (the
  // conversion's Undo): its PR is taken out of view again where the
  // conversion put it, and marked so it doesn't convert the branch again
  // while it stays open. note, when given, in place of the record's (its
  // PR's notes as they are now; "" for none). Returns the tracked entry, or
  // null when there's no such record.
  const trackConvertedBranchAgain = ({ repo, branch, dismiss = false, note }) => {
    const sources = readSources();
    if (!sources) return null;
    const record = findConverted(sources, toTrimmed(repo), toTrimmed(branch));
    if (!record) return null;
    let { subscriptions, trackedPrs } = sources;
    if (dismiss && record.addedTo === "numbers") {
      subscriptions = subscriptions.map((entry) =>
        entry.repo === record.repo && entry.mode === "numbers"
          ? { ...entry, numbers: (entry.numbers || []).filter((value) => value !== record.number) }
          : entry,
      );
    } else if (dismiss && record.addedTo === "trackedPrs") {
      trackedPrs = trackedPrs.filter((entry) => !(entry.repo === record.repo && entry.number === record.number));
    }
    const safeNote = typeof note === "string" ? note.slice(0, MAX_NOTE_LENGTH) : record.note || "";
    const entry = {
      repo: record.repo,
      branch: record.branch,
      ...(record.base ? { base: record.base } : {}),
      ...(safeNote.trim() ? { note: safeNote } : {}),
      ...(record.addedAt ? { addedAt: record.addedAt } : {}),
      ...(dismiss ? { prDismissed: record.number } : {}),
    };
    const already = findTrackedBranch(sources, record.repo, record.branch);
    const written = writeChange({
      ...sources,
      subscriptions,
      trackedPrs,
      trackedBranches: already
        ? sources.trackedBranches.map((item) => (item === already ? { ...item, ...(dismiss ? { prDismissed: record.number } : {}) } : item))
        : [...(sources.trackedBranches || []), entry],
      convertedBranches: withoutConverted(sources, record),
    });
    return findTrackedBranch(written, record.repo, record.branch);
  };

  // Lets a branch's PR convert it again (the PR it was taken back from has
  // been closed or merged since). Returns whether it was marked.
  const clearPrDismissed = (repo, branch) => {
    const sources = readSources();
    if (!sources) return false;
    const existing = findTrackedBranch(sources, toTrimmed(repo), toTrimmed(branch));
    if (!existing?.prDismissed) return false;
    const { prDismissed: _dismissed, ...rest } = existing;
    writeChange({ ...sources, trackedBranches: sources.trackedBranches.map((entry) => (entry === existing ? rest : entry)) });
    return true;
  };

  // Forgets a converted branch's record (its PR merged, or closed with the
  // branch deleted). Returns the record, or null.
  const dropConvertedBranch = (repo, branch) => {
    const sources = readSources();
    if (!sources) return null;
    const record = findConverted(sources, toTrimmed(repo), toTrimmed(branch));
    if (!record) return null;
    writeChange({ ...sources, convertedBranches: withoutConverted(sources, record) });
    return record;
  };

  return {
    sourcesFile,
    normalizeSources,
    readSources,
    writeSources,
    loadSources,
    getRecentSubscriptionRepos,
    getExplicitPrNumbersByRepo,
    getRepoHost,
    subscribeRepo,
    upsertSubscription,
    removeSubscription,
    addTrackedPr,
    removeTrackedPr,
    addTrackedBranch,
    updateTrackedBranch,
    removeTrackedBranch,
    convertTrackedBranch,
    trackConvertedBranchAgain,
    dropConvertedBranch,
    clearPrDismissed,
  };
};

module.exports = { createViewPrsSourcesStorage, SOURCES_VERSION, isBranchName, trackedBranchKey };
