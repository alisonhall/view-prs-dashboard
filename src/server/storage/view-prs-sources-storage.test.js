const fs = require("fs");
const os = require("os");
const path = require("path");
const { createViewPrsSourcesStorage } = require("./view-prs-sources-storage");

const isRepoSlug = (value) => /^[^/\s]+\/[^/\s]+$/.test(String(value || "").trim());

describe("view-prs sources storage", () => {
  let tempDir;
  let sourcesFile;
  let storage;
  let warnings;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "view-prs-sources-"));
    sourcesFile = path.join(tempDir, "check-open-pr-updates.sources.json");
    warnings = [];
    storage = createViewPrsSourcesStorage({
      fs,
      sourcesFile,
      isRepoSlug,
      console: { warn: (message) => warnings.push(message) },
    });
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("normalizes subscriptions and tracked PRs: valid entries once each, a mode, numbers only for numbers mode, Enterprise hosts only", () => {
    const normalized = storage.normalizeSources({
      subscriptions: [
        { repo: "acme/api" },
        { repo: "acme/api", mode: "numbers", numbers: ["1"] },
        { repo: "acme/web", mode: "numbers", numbers: ["4", " 4", "x", 12], host: "GitHub.Example.com" },
        { repo: "not a repo" },
        { repo: "acme/docs", mode: "everything", numbers: ["3"], host: "github.com" },
      ],
      trackedPrs: [
        { repo: "other/lib", number: "9", url: "https://github.com/other/lib/pull/9", addedAt: "2026-11-03T10:00:00Z" },
        { repo: "other/lib", number: "9" },
        { repo: "other/lib", number: "nine" },
        { repo: "corp/tool", number: 5, host: "not_a_host" },
      ],
    });

    expect(normalized).toEqual({
      version: 1,
      subscriptions: [
        { repo: "acme/api", mode: "recent" },
        { repo: "acme/web", mode: "numbers", numbers: ["4", "12"], host: "github.example.com" },
        { repo: "acme/docs", mode: "recent" },
      ],
      trackedPrs: [
        { repo: "other/lib", number: "9", url: "https://github.com/other/lib/pull/9", addedAt: "2026-11-03T10:00:00Z" },
        { repo: "corp/tool", number: "5" },
      ],
    });
  });

  test("the first load seeds recent subscriptions and writes them; later loads read the file, not the seed", () => {
    const seedRepos = jest.fn(() => ["acme/api", "acme/web"]);

    const first = storage.loadSources({ seedRepos });
    const second = storage.loadSources({ seedRepos: () => ["something/else"] });

    expect(first.subscriptions).toEqual([
      { repo: "acme/api", mode: "recent" },
      { repo: "acme/web", mode: "recent" },
    ]);
    expect(second).toEqual(first);
    expect(seedRepos).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fs.readFileSync(sourcesFile, "utf8"))).toEqual(first);
  });

  // Written, a seed stands for good - so not one from data that couldn't be
  // read (null), nor one naming no repo yet.
  test("without a file, a seed that can't tell or names no repo writes nothing and loads as null", () => {
    expect(storage.loadSources({ seedRepos: () => null })).toBeNull();
    expect(storage.loadSources({ seedRepos: () => [] })).toBeNull();
    expect(fs.existsSync(sourcesFile)).toBe(false);
  });

  test("subscribing without a file takes in the seed's repos, or writes nothing when the seed can't tell", () => {
    expect(storage.subscribeRepo("acme/api", { seedRepos: () => null })).toBe(false);
    expect(fs.existsSync(sourcesFile)).toBe(false);

    expect(storage.subscribeRepo("acme/api", { seedRepos: () => ["acme/web"] })).toBe(true);
    expect(storage.readSources().subscriptions).toEqual([
      { repo: "acme/web", mode: "recent" },
      { repo: "acme/api", mode: "recent" },
    ]);
  });

  test("subscribing without a file or any seeded repo writes the one subscription", () => {
    expect(storage.subscribeRepo("acme/api", { seedRepos: () => [] })).toBe(true);
    expect(storage.readSources().subscriptions).toEqual([{ repo: "acme/api", mode: "recent" }]);
  });

  test("an unreadable file is kept aside, not overwritten, and the sources are seeded afresh", () => {
    fs.writeFileSync(sourcesFile, "{ not json", "utf8");

    const loaded = storage.loadSources({ seedRepos: () => ["acme/api"] });

    expect(loaded.subscriptions).toEqual([{ repo: "acme/api", mode: "recent" }]);
    const aside = fs.readdirSync(tempDir).filter((name) => name.includes(".unreadable-"));
    expect(aside).toHaveLength(1);
    expect(fs.readFileSync(path.join(tempDir, aside[0]), "utf8")).toBe("{ not json");
    expect(warnings.join("\n")).toMatch(/sources file unreadable/);
  });

  test("subscribing adds a recent subscription once, and leaves a repo already subscribed in numbers mode as it is", () => {
    storage.writeSources({ subscriptions: [{ repo: "acme/web", mode: "numbers", numbers: ["4"] }] });

    expect(storage.subscribeRepo("acme/api")).toBe(true);
    expect(storage.subscribeRepo("acme/api")).toBe(false);
    expect(storage.subscribeRepo("acme/web")).toBe(false);
    expect(storage.subscribeRepo("not a repo")).toBe(false);

    expect(storage.readSources().subscriptions).toEqual([
      { repo: "acme/web", mode: "numbers", numbers: ["4"] },
      { repo: "acme/api", mode: "recent" },
    ]);
    expect(storage.getRecentSubscriptionRepos(storage.readSources())).toEqual(["acme/api"]);
  });

  // Seeded again, it would subscribe every repo with a row: those
  // unsubscribed, and those of PRs added one by one.
  test("once seeded, a file gone later starts empty, and says so, rather than being seeded again", () => {
    storage.loadSources({ seedRepos: () => ["acme/api"] });
    fs.rmSync(sourcesFile);

    const loaded = storage.loadSources({ seedRepos: () => ["acme/api", "other/lib"] });

    expect(loaded).toEqual({ version: 1, subscriptions: [], trackedPrs: [], lost: { at: expect.any(String) } });
    expect(storage.readSources()).toEqual(loaded);
    expect(warnings.join("\n")).toMatch(/sources file missing/);
    // The next change is a deliberate one: the file no longer stands for a lost one.
    expect(storage.subscribeRepo("acme/web", { seedRepos: () => ["acme/api"] })).toBe(true);
    expect(storage.readSources()).toEqual({ version: 1, subscriptions: [{ repo: "acme/web", mode: "recent" }], trackedPrs: [] });
  });

  test("once seeded, an unreadable file starts empty too, saying where it was kept", () => {
    storage.loadSources({ seedRepos: () => ["acme/api"] });
    fs.writeFileSync(sourcesFile, "{ not json", "utf8");

    const loaded = storage.loadSources({ seedRepos: () => ["acme/api"] });

    expect(loaded.subscriptions).toEqual([]);
    expect(loaded.lost.asidePath).toMatch(/\.unreadable-\d+$/);
    expect(fs.readFileSync(loaded.lost.asidePath, "utf8")).toBe("{ not json");
  });

  test("a file from before the seeded marker counts as seeded once read", () => {
    fs.writeFileSync(sourcesFile, JSON.stringify({ subscriptions: [{ repo: "acme/api" }] }), "utf8");
    storage.readSources();
    fs.rmSync(sourcesFile);

    expect(storage.loadSources({ seedRepos: () => ["acme/api"] }).subscriptions).toEqual([]);
  });

  test("adds a tracked PR once, with when it was added, and removes it", () => {
    storage.writeSources({ subscriptions: [{ repo: "acme/api", mode: "recent" }] });
    const now = () => new Date("2026-11-04T09:00:00Z");

    const first = storage.addTrackedPr(
      { repo: "corp/tool", number: "5", url: "https://github.example.com/corp/tool/pull/5", host: "github.example.com" },
      { now },
    );
    const again = storage.addTrackedPr({ repo: "corp/tool", number: "5" }, { now });

    const entry = {
      repo: "corp/tool",
      number: "5",
      url: "https://github.example.com/corp/tool/pull/5",
      host: "github.example.com",
      addedAt: "2026-11-04T09:00:00.000Z",
    };
    expect(first).toEqual({ added: true, entry });
    expect(again).toEqual({ added: false, entry });
    expect(storage.readSources().trackedPrs).toEqual([entry]);
    expect(() => storage.addTrackedPr({ repo: "corp/tool", number: "x" })).toThrow(/Not a PR/);

    expect(storage.removeTrackedPr("corp/tool", "5")).toBe(true);
    expect(storage.removeTrackedPr("corp/tool", "5")).toBe(false);
    expect(storage.readSources().trackedPrs).toEqual([]);
  });

  test("adding a tracked PR without a file seeds it first, and writes nothing when the seed can't tell", () => {
    expect(() => storage.addTrackedPr({ repo: "corp/tool", number: "5" }, { seedRepos: () => null })).toThrow(/couldn't be read/);
    expect(fs.existsSync(sourcesFile)).toBe(false);

    storage.addTrackedPr({ repo: "corp/tool", number: "5" }, { seedRepos: () => ["acme/api"] });

    expect(storage.readSources().subscriptions).toEqual([{ repo: "acme/api", mode: "recent" }]);
    expect(storage.readSources().trackedPrs.map((entry) => `${entry.repo}#${entry.number}`)).toEqual(["corp/tool#5"]);
  });

  test("subscribes a repo, changes its mode in place keeping its host, and unsubscribes it", () => {
    storage.writeSources({
      subscriptions: [
        { repo: "acme/api", mode: "recent" },
        { repo: "acme/web", mode: "recent", host: "github.example.com" },
      ],
    });

    expect(storage.upsertSubscription({ repo: "acme/web", mode: "numbers", numbers: ["4", "x"] })).toEqual({
      repo: "acme/web",
      mode: "numbers",
      numbers: ["4"],
      host: "github.example.com",
    });
    expect(storage.upsertSubscription({ repo: "acme/docs", mode: "recent" })).toEqual({ repo: "acme/docs", mode: "recent" });
    expect(storage.readSources().subscriptions.map((entry) => entry.repo)).toEqual(["acme/api", "acme/web", "acme/docs"]);
    expect(() => storage.upsertSubscription({ repo: "acme/api", mode: "all" })).toThrow(/Not a subscription mode/);
    expect(() => storage.upsertSubscription({ repo: "nope", mode: "recent" })).toThrow(/Not a repo/);

    expect(storage.removeSubscription("acme/api")).toBe(true);
    expect(storage.removeSubscription("acme/api")).toBe(false);
    expect(storage.readSources().subscriptions.map((entry) => entry.repo)).toEqual(["acme/web", "acme/docs"]);
  });

  test("lists each repo's PRs fetched on their own, and a repo's Enterprise host", () => {
    const sources = storage.normalizeSources({
      subscriptions: [
        { repo: "acme/api", mode: "recent" },
        { repo: "acme/web", mode: "numbers", numbers: ["4", "7"], host: "github.example.com" },
      ],
      trackedPrs: [
        { repo: "acme/web", number: "7" },
        { repo: "acme/web", number: "9" },
        { repo: "corp/tool", number: "5", host: "ghe.corp.example" },
      ],
    });

    expect(storage.getExplicitPrNumbersByRepo(sources)).toEqual({
      "acme/web": ["4", "7", "9"],
      "corp/tool": ["5"],
    });
    expect(storage.getRepoHost(sources, "acme/web")).toBe("github.example.com");
    expect(storage.getRepoHost(sources, "corp/tool")).toBe("ghe.corp.example");
    expect(storage.getRepoHost(sources, "acme/api")).toBe("");
  });

  test("tracked branches: valid names once each per repo, a base and a note kept only when set; none leaves the field out", () => {
    const normalized = storage.normalizeSources({
      trackedBranches: [
        { repo: "acme/api", branch: "feature/x", base: "development", note: "WIP", addedAt: "2026-11-17T10:00:00Z" },
        { repo: "acme/api", branch: "feature/x" },
        { repo: "acme/web", branch: "feature/x", base: "bad base", note: "   " },
        { repo: "acme/api", branch: "has space" },
        { repo: "acme/api", branch: "-dash" },
        { repo: "not a repo", branch: "ok" },
      ],
    });
    expect(normalized.trackedBranches).toEqual([
      { repo: "acme/api", branch: "feature/x", base: "development", note: "WIP", addedAt: "2026-11-17T10:00:00Z" },
      { repo: "acme/web", branch: "feature/x" },
    ]);
    expect(storage.normalizeSources({})).not.toHaveProperty("trackedBranches");
  });

  test("tracks a branch, changes its base and note, and stops tracking it - written to the file each time", () => {
    const now = () => new Date("2026-11-17T12:00:00Z");
    const seedRepos = () => ["acme/api"];
    expect(storage.addTrackedBranch({ repo: "acme/api", branch: "wip" }, { seedRepos, now })).toEqual({
      added: true,
      entry: { repo: "acme/api", branch: "wip", addedAt: "2026-11-17T12:00:00.000Z" },
    });
    expect(storage.addTrackedBranch({ repo: "acme/api", branch: "wip" }, { seedRepos, now }).added).toBe(false);
    expect(() => storage.addTrackedBranch({ repo: "acme/api", branch: "a..b" }, { seedRepos })).toThrow("Not a branch name: a..b");
    expect(() => storage.addTrackedBranch({ repo: "nope", branch: "wip" }, { seedRepos })).toThrow("Not a repo: nope");

    expect(storage.updateTrackedBranch({ repo: "acme/api", branch: "wip", base: "development", note: "Spike" }, { seedRepos })).toEqual({
      repo: "acme/api",
      branch: "wip",
      base: "development",
      note: "Spike",
      addedAt: "2026-11-17T12:00:00.000Z",
    });
    // What isn't given stays; "" puts the default base back and clears the note.
    expect(storage.updateTrackedBranch({ repo: "acme/api", branch: "wip", note: "" }, { seedRepos })).toEqual({
      repo: "acme/api",
      branch: "wip",
      base: "development",
      addedAt: "2026-11-17T12:00:00.000Z",
    });
    expect(storage.updateTrackedBranch({ repo: "acme/api", branch: "wip", base: "" }, { seedRepos })).not.toHaveProperty("base");
    expect(storage.updateTrackedBranch({ repo: "acme/api", branch: "other" }, { seedRepos })).toBeNull();
    expect(() => storage.updateTrackedBranch({ repo: "acme/api", branch: "wip", base: "x y" }, { seedRepos })).toThrow("Not a branch name");

    const stored = JSON.parse(fs.readFileSync(sourcesFile, "utf8"));
    expect(stored.subscriptions).toEqual([{ repo: "acme/api", mode: "recent" }]);
    expect(stored.trackedBranches).toEqual([{ repo: "acme/api", branch: "wip", addedAt: "2026-11-17T12:00:00.000Z" }]);

    expect(storage.removeTrackedBranch("acme/api", "wip")).toMatchObject({ branch: "wip" });
    expect(storage.removeTrackedBranch("acme/api", "wip")).toBeNull();
    expect(JSON.parse(fs.readFileSync(sourcesFile, "utf8"))).not.toHaveProperty("trackedBranches");

    // Put back as it was (Untrack's Undo): its base, note and first-tracked time.
    expect(
      storage.addTrackedBranch({ repo: "acme/api", branch: "wip", base: "development", note: "Spike", addedAt: "2026-11-01T00:00:00.000Z" }, { seedRepos, now }).entry,
    ).toEqual({ repo: "acme/api", branch: "wip", base: "development", note: "Spike", addedAt: "2026-11-01T00:00:00.000Z" });
  });

  test("a branch isn't tracked while the sources can't be told", () => {
    expect(() => storage.addTrackedBranch({ repo: "acme/api", branch: "wip" }, { seedRepos: () => null })).toThrow("couldn't be read");
    expect(fs.existsSync(sourcesFile)).toBe(false);
  });

  test("a tracked branch becomes its PR as its repo is followed, and is tracked again as it was - Undo taking the PR back out", () => {
    const now = () => new Date("2026-12-10T09:00:00Z");
    storage.writeSources({
      subscriptions: [
        { repo: "acme/api", mode: "recent" },
        { repo: "acme/web", mode: "numbers", numbers: ["3"] },
      ],
      trackedPrs: [],
      trackedBranches: [
        { repo: "acme/api", branch: "a", base: "development", note: "Spike", addedAt: "2026-11-01T00:00:00.000Z" },
        { repo: "acme/web", branch: "b" },
        { repo: "other/lib", branch: "c", note: "Mine" },
      ],
    });

    // Followed for its recent PRs: nothing added.
    expect(storage.convertTrackedBranch({ repo: "acme/api", branch: "a", number: "12" }, { now })).toEqual({
      addedTo: "",
      record: {
        repo: "acme/api",
        branch: "a",
        number: "12",
        base: "development",
        note: "Spike",
        addedAt: "2026-11-01T00:00:00.000Z",
        convertedAt: "2026-12-10T09:00:00.000Z",
      },
    });
    // Followed by numbers: the number added. Not followed: a tracked PR.
    expect(storage.convertTrackedBranch({ repo: "acme/web", branch: "b", number: "7" }, { now }).addedTo).toBe("numbers");
    expect(storage.convertTrackedBranch({ repo: "other/lib", branch: "c", number: "4" }, { now }).addedTo).toBe("trackedPrs");
    expect(storage.convertTrackedBranch({ repo: "other/lib", branch: "c", number: "4" }, { now })).toBeNull();

    let stored = storage.readSources();
    expect(stored).not.toHaveProperty("trackedBranches");
    expect(stored.subscriptions[1]).toEqual({ repo: "acme/web", mode: "numbers", numbers: ["3", "7"] });
    expect(stored.trackedPrs).toEqual([{ repo: "other/lib", number: "4", addedAt: "2026-12-10T09:00:00.000Z" }]);
    expect(stored.convertedBranches.map((record) => `${record.repo}:${record.branch}#${record.number}`)).toEqual([
      "acme/api:a#12",
      "acme/web:b#7",
      "other/lib:c#4",
    ]);

    // Its PR closed without merging: tracked again as it was; the PR stays in view.
    expect(storage.trackConvertedBranchAgain({ repo: "acme/api", branch: "a" })).toEqual({
      repo: "acme/api",
      branch: "a",
      base: "development",
      note: "Spike",
      addedAt: "2026-11-01T00:00:00.000Z",
    });
    // Undo: the PR out of view where the conversion put it, and not converting it again.
    expect(storage.trackConvertedBranchAgain({ repo: "acme/web", branch: "b", dismiss: true })).toEqual({ repo: "acme/web", branch: "b", prDismissed: "7" });
    expect(storage.trackConvertedBranchAgain({ repo: "other/lib", branch: "c", dismiss: true })).toMatchObject({ note: "Mine", prDismissed: "4" });
    expect(storage.trackConvertedBranchAgain({ repo: "other/lib", branch: "c" })).toBeNull();
    stored = storage.readSources();
    expect(stored.subscriptions[1].numbers).toEqual(["3"]);
    expect(stored.trackedPrs).toEqual([]);
    expect(stored).not.toHaveProperty("convertedBranches");
    expect(stored.trackedBranches.map((entry) => entry.branch)).toEqual(["a", "b", "c"]);

    // Its PR closed since: the mark goes, so a reopened PR converts it again.
    expect(storage.clearPrDismissed("acme/web", "b")).toBe(true);
    expect(storage.clearPrDismissed("acme/web", "b")).toBe(false);
    expect(storage.readSources().trackedBranches[1]).toEqual({ repo: "acme/web", branch: "b" });
  });

  test("a converted branch whose PR's notes were its note alone comes back with them as they are now", () => {
    storage.writeSources({ subscriptions: [{ repo: "acme/api", mode: "recent" }], trackedPrs: [], trackedBranches: [{ repo: "acme/api", branch: "a", note: "Spike" }] });
    expect(storage.convertTrackedBranch({ repo: "acme/api", branch: "a", number: "12", noteWhole: true }).record).toMatchObject({ noteWhole: true });
    expect(storage.readSources().convertedBranches[0].noteWhole).toBe(true);
    expect(storage.trackConvertedBranchAgain({ repo: "acme/api", branch: "a", note: "Spike, and Redis was faster" })).toMatchObject({ note: "Spike, and Redis was faster" });
    storage.convertTrackedBranch({ repo: "acme/api", branch: "a", number: "12" });
    // Notes cleared on the PR: none.
    expect(storage.trackConvertedBranchAgain({ repo: "acme/api", branch: "a", note: "" })).not.toHaveProperty("note");
  });

  test("a converted branch's record is forgotten, and kept through a reload of the file", () => {
    storage.writeSources({
      subscriptions: [],
      trackedPrs: [],
      convertedBranches: [
        { repo: "acme/api", branch: "a", number: "12", convertedAt: "2026-12-10T09:00:00.000Z", addedTo: "trackedPrs" },
        { repo: "acme/api", branch: "bad", number: "x" },
      ],
    });
    expect(storage.readSources().convertedBranches).toEqual([
      { repo: "acme/api", branch: "a", number: "12", convertedAt: "2026-12-10T09:00:00.000Z", addedTo: "trackedPrs" },
    ]);
    expect(storage.dropConvertedBranch("acme/api", "a")).toMatchObject({ number: "12" });
    expect(storage.dropConvertedBranch("acme/api", "a")).toBeNull();
    expect(storage.readSources()).not.toHaveProperty("convertedBranches");
  });
});
