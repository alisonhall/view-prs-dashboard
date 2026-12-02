const fs = require("fs");
const path = require("path");

// Patch runViewPrsScript to avoid running real shell scripts in tests
const appModule = require("../app.js");
// Patch BEFORE app creation so the Express app uses the mock
appModule.runViewPrsScript = async (args, _maxBufferBytes, _options) => {
  return {
    stdout: "MOCK STDOUT",
    stderr: "",
    command: `bash ${args.join(" ")}`,
  };
};
// getViewPrsBackfillPublicState/runViewPrsBackfillAction (GET /backfill,
// POST /backfill/start,/stop) go through runViewPrsShellScript, not
// runViewPrsScript above - without this, every one of those routes would
// shell out to the real backfill-missing-bg.sh script. Output shaped to
// match what parseBackfillCommandOutput (app.js) actually looks for, so
// the route tests below still see a real-looking running/summary/pid.
// The last call's options (env), for the review request times flag.
let lastShellScriptOptions = null;
appModule.runViewPrsShellScript = async (_scriptName, scriptArgs, _maxBuffer, options) => {
  lastShellScriptOptions = options || null;
  const action = Array.isArray(scriptArgs) ? scriptArgs[0] : scriptArgs;
  const stdout =
    action === "start"
      ? "Started background backfill\nPID: 12345\nLog: /tmp/mock-backfill.log"
      : action === "stop"
        ? "Stopped background backfill"
        : "Backfill status: not running";
  return { stdout, stderr: "", command: `bash backfill-missing-bg.sh ${action}` };
};
appModule.getDependencyStatus = () => ({ ok: true, missing: [] });
const { createViewPrsApp } = appModule;

const requestJson = async (server, route) => {
  const address = server.address();
  if (!address || typeof address !== "object") {
    throw new Error("Unable to resolve server address");
  }

  const response = await fetch(`http://127.0.0.1:${address.port}${route}`, {
    headers: {
      Connection: "close",
    },
  });
  const payload = await response.json();
  return { response, payload };
};

const postJson = async (server, route, body) => {
  const address = server.address();
  if (!address || typeof address !== "object") {
    throw new Error("Unable to resolve server address");
  }

  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${address.port}${route}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Connection: "close",
        },
        body: JSON.stringify(body || {}),
      });

      const payload = await response.json();
      return { response, payload };
    } catch (error) {
      lastError = error;
      const message = String(error?.message || "");
      const isConnectionReset = /ECONNRESET/i.test(message);
      if (!isConnectionReset || attempt === 1) {
        throw error;
      }
    }
  }

  throw lastError || new Error("POST request failed");
};

describe("route behavior", () => {
  jest.setTimeout(20000);
  let server;
  let userDefaultsFilePath;
  let userDefaultsFileExisted;
  let originalUserDefaultsRaw;
  let authorCommentsFilePath;
  let authorCommentsFileExisted;
  let originalAuthorCommentsRaw;
  let actorNameCacheFilePath;
  let actorNameCacheFileExisted;
  let originalActorNameCacheRaw;
  let actorLoginAliasesFilePath;
  let actorLoginAliasesFileExisted;
  let originalActorLoginAliasesRaw;
  let actorsFilePath;
  let actorsFileExisted;
  let originalActorsRaw;
  let actionLogFilePath;
  let actionLogFileExisted;
  let originalActionLogRaw;

  beforeAll(() => {
    process.env.BACKFILL_EXTRA_ARGS = "--dry-run --max-prs 1";
    process.env.BACKFILL_DELAY_MS = "0";
    process.env.BACKFILL_MAX_PRS = "1";
    process.env.BACKFILL_JOBS = "1";

    userDefaultsFilePath = appModule.viewPrsUserDefaultsFile;
    userDefaultsFileExisted = fs.existsSync(userDefaultsFilePath);
    originalUserDefaultsRaw = userDefaultsFileExisted
      ? fs.readFileSync(userDefaultsFilePath, "utf8")
      : "";

    authorCommentsFilePath = appModule.viewPrsAuthorCommentsFile;
    authorCommentsFileExisted = fs.existsSync(authorCommentsFilePath);
    originalAuthorCommentsRaw = authorCommentsFileExisted
      ? fs.readFileSync(authorCommentsFilePath, "utf8")
      : "";

    actorNameCacheFilePath = appModule.viewPrsActorNameCacheFile;
    actorNameCacheFileExisted = fs.existsSync(actorNameCacheFilePath);
    originalActorNameCacheRaw = actorNameCacheFileExisted
      ? fs.readFileSync(actorNameCacheFilePath, "utf8")
      : "";

    actorLoginAliasesFilePath = appModule.viewPrsActorLoginAliasesFile;
    actorLoginAliasesFileExisted = fs.existsSync(actorLoginAliasesFilePath);
    originalActorLoginAliasesRaw = actorLoginAliasesFileExisted
      ? fs.readFileSync(actorLoginAliasesFilePath, "utf8")
      : "";

    actorsFilePath = appModule.viewPrsActorsFile;
    actorsFileExisted = fs.existsSync(actorsFilePath);
    originalActorsRaw = actorsFileExisted ? fs.readFileSync(actorsFilePath, "utf8") : "";

    actionLogFilePath = appModule.viewPrsActionLogFile;
    actionLogFileExisted = fs.existsSync(actionLogFilePath);
    originalActionLogRaw = actionLogFileExisted
      ? fs.readFileSync(actionLogFilePath, "utf8")
      : "";

    // Force startup path that creates the defaults file when missing.
    fs.rmSync(userDefaultsFilePath, { force: true });
    fs.rmSync(authorCommentsFilePath, { force: true });
    fs.rmSync(actorNameCacheFilePath, { force: true });
    fs.rmSync(actorLoginAliasesFilePath, { force: true });
    fs.rmSync(actorsFilePath, { force: true });
    fs.rmSync(actionLogFilePath, { force: true });

    const app = createViewPrsApp();
    server = app.listen(0);
  });

  afterAll(() => {
    return new Promise((resolve, reject) => {
      if (typeof server.closeAllConnections === "function") {
        server.closeAllConnections();
      }
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }

        try {
          if (userDefaultsFileExisted) {
            fs.mkdirSync(path.dirname(userDefaultsFilePath), { recursive: true });
            fs.writeFileSync(userDefaultsFilePath, originalUserDefaultsRaw, "utf8");
          } else {
            fs.rmSync(userDefaultsFilePath, { force: true });
          }

          if (authorCommentsFileExisted) {
            fs.mkdirSync(path.dirname(authorCommentsFilePath), { recursive: true });
            fs.writeFileSync(
              authorCommentsFilePath,
              originalAuthorCommentsRaw,
              "utf8",
            );
          } else {
            fs.rmSync(authorCommentsFilePath, { force: true });
          }

          if (actorNameCacheFileExisted) {
            fs.mkdirSync(path.dirname(actorNameCacheFilePath), { recursive: true });
            fs.writeFileSync(
              actorNameCacheFilePath,
              originalActorNameCacheRaw,
              "utf8",
            );
          } else {
            fs.rmSync(actorNameCacheFilePath, { force: true });
          }

          if (actorLoginAliasesFileExisted) {
            fs.mkdirSync(path.dirname(actorLoginAliasesFilePath), { recursive: true });
            fs.writeFileSync(
              actorLoginAliasesFilePath,
              originalActorLoginAliasesRaw,
              "utf8",
            );
          } else {
            fs.rmSync(actorLoginAliasesFilePath, { force: true });
          }

          if (actorsFileExisted) {
            fs.writeFileSync(actorsFilePath, originalActorsRaw, "utf8");
          } else {
            fs.rmSync(actorsFilePath, { force: true });
          }

          if (actionLogFileExisted) {
            fs.mkdirSync(path.dirname(actionLogFilePath), { recursive: true });
            fs.writeFileSync(actionLogFilePath, originalActionLogRaw, "utf8");
          } else {
            fs.rmSync(actionLogFilePath, { force: true });
          }
        } catch (_restoreError) {
          // Best effort restore only.
        }

        resolve();
      });
    });
  });

  test("returns scheduler and data metadata when GET /data is requested", async () => {
    const { response, payload } = await requestJson(server, "/data");

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload).toMatchObject({
      scheduler: expect.objectContaining({
        intervalMinutes: 15,
        manualCooldownMinutes: 15,
      }),
      byPrNumber: expect.anything(),
      dataMeta: expect.anything(),
      backfill: expect.any(Object),
    });
    // lastRun can be null or an object
    expect(payload).toHaveProperty("lastRun");

    const scheduler = payload.scheduler;
    const requiredSchedulerKeys = [
      "activePrNumbers",
      "startedAt",
      "isAutoRunInProgress",
      "lastManualRunAt",
      "lastAutoAttemptAt",
      "lastAutoRunAt",
      "lastAutoSkipReason",
      "lastAutoError",
      "autoCircuitFailureThreshold",
      "autoCircuitCooldownMinutes",
      "consecutiveAutoFailures",
      "autoCircuitOpenUntil",
      "lastAutoCircuitOpenedAt",
    ];
    requiredSchedulerKeys.forEach((key) => {
      expect(scheduler).toHaveProperty(key);
    });
    expect(Array.isArray(scheduler.activePrNumbers)).toBe(true);

    expect(payload.backfill).toMatchObject({
      ok: expect.any(Boolean),
      running: expect.any(Boolean),
      // pid can be null or a number/string, so just check defined
      logFile: expect.anything(),
      pidFile: expect.anything(),
      summary: expect.anything(),
      output: expect.anything(),
    });
    expect(payload.backfill).toHaveProperty("pid");
  });

  test("creates and returns author comments when author comments endpoints are used", async () => {
    const createResult = await postJson(server, "/author-comments", {
      authorLogin: "ahall236_uhg",
      note: "Helpful reviewer patterns",
      sentiment: "positive",
    });

    expect(createResult.response.status).toBe(200);
    expect(createResult.payload.ok).toBe(true);
    expect(createResult.payload.authorLogin).toBe("ahall236_uhg");
    expect(Array.isArray(createResult.payload.comments)).toBe(true);
    expect(createResult.payload.comments.length).toBe(1);
    expect(createResult.payload.comments[0]).toMatchObject({
      note: "Helpful reviewer patterns",
      sentiment: "positive",
    });
    expect(typeof createResult.payload.comments[0].createdAt).toBe("string");

    const readResult = await requestJson(
      server,
      "/author-comments?authorLogin=ahall236_uhg",
    );
    expect(readResult.response.status).toBe(200);
    expect(readResult.payload.ok).toBe(true);
    expect(readResult.payload.authorLogin).toBe("ahall236_uhg");
    expect(readResult.payload.comments.length).toBe(1);
  });

  test("given an aliased author login, when author comments are created and read across both logins, then they share one canonical author identity", async () => {
    fs.mkdirSync(path.dirname(actorsFilePath), { recursive: true });
    fs.writeFileSync(
      actorsFilePath,
      JSON.stringify({
        version: 1,
        actors: [{ id: "actor:mthom486_uhg", name: "", logins: ["mthom486_uhg", "7c7240971101674017d4597caddf24_uhg"] }],
      }),
      "utf8",
    );

    const createResult = await postJson(server, "/author-comments", {
      authorLogin: "7c7240971101674017d4597caddf24_uhg",
      note: "Merged alias author comment",
      sentiment: "positive",
    });

    expect(createResult.response.status).toBe(200);
    expect(createResult.payload.ok).toBe(true);
    // Kept under the person's id, whichever login it came with.
    expect(createResult.payload.authorLogin).toBe("actor:mthom486_uhg");

    const readCanonical = await requestJson(
      server,
      "/author-comments?authorLogin=mthom486_uhg",
    );
    expect(readCanonical.response.status).toBe(200);
    expect(readCanonical.payload.authorLogin).toBe("actor:mthom486_uhg");
    expect(readCanonical.payload.comments.some((comment) => comment.note === "Merged alias author comment")).toBe(true);

    const readAlias = await requestJson(
      server,
      "/author-comments?authorLogin=7c7240971101674017d4597caddf24_uhg",
    );
    expect(readAlias.response.status).toBe(200);
    expect(readAlias.payload.authorLogin).toBe("actor:mthom486_uhg");
    expect(readAlias.payload.comments.some((comment) => comment.note === "Merged alias author comment")).toBe(true);

    // The page asks by the person's id.
    const readById = await requestJson(server, "/author-comments?authorLogin=actor%3Amthom486_uhg");
    expect(readById.payload.comments.some((comment) => comment.note === "Merged alias author comment")).toBe(true);
  });

  test("given two people merged in Settings › People, when the removed one's id is asked for, then it's the other's: their comments and the payload say so", async () => {
    const address = server.address();
    const put = (actors) =>
      fetch(`http://127.0.0.1:${address.port}/actors`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actors }),
      });
    await put([
      { id: "actor:merge_main", name: "Main", logins: ["merge_main"] },
      { id: "actor:merge_alt", name: "", logins: ["merge_alt"] },
    ]);
    await postJson(server, "/author-comments", { authorLogin: "actor:merge_alt", note: "Under the alt person", sentiment: "neutral" });

    // Merge: the alt login joins the main person, whose row stays; the alt row goes.
    await put([{ id: "actor:merge_main", name: "Main", logins: ["merge_main", "merge_alt"] }]);

    const { payload } = await requestJson(server, "/author-comments?authorLogin=actor%3Amerge_main");
    expect(payload.comments.map((comment) => comment.note)).toContain("Under the alt person");
    const { payload: byOldId } = await requestJson(server, "/author-comments?authorLogin=actor%3Amerge_alt");
    expect(byOldId.authorLogin).toBe("actor:merge_main");
    await withDataFile({ 10007: { data: { number: 10007, repo: "owner/repo", authorLogin: "merge_main" } } }, async () => {
      const { payload: manifest } = await requestJson(server, "/data-manifest");
      expect(manifest.actorMaps.actorIdMoves).toMatchObject({ "actor:merge_alt": "actor:merge_main" });
    });
  });

  test("given comments kept under a login before ids, when the person's id is asked for, then they're theirs", async () => {
    fs.writeFileSync(
      actorsFilePath,
      JSON.stringify({ version: 1, actors: [{ id: "actor:old_keyed", name: "", logins: ["old_keyed", "old_keyed_alt"] }] }),
      "utf8",
    );
    fs.writeFileSync(
      authorCommentsFilePath,
      JSON.stringify({
        byAuthorLogin: {
          old_keyed: { comments: [{ id: "c-old-1", note: "Kept under the main login", sentiment: "neutral", createdAt: "2026-01-01T00:00:00Z" }] },
          old_keyed_alt: { comments: [{ id: "c-old-2", note: "Kept under another login", sentiment: "neutral", createdAt: "2026-01-02T00:00:00Z" }] },
        },
      }),
      "utf8",
    );

    const { response, payload } = await requestJson(server, "/author-comments?authorLogin=actor%3Aold_keyed");

    expect(response.status).toBe(200);
    expect(payload.comments.map((comment) => comment.note)).toEqual(["Kept under the main login", "Kept under another login"]);
  });

  test("updates saved author comments via PUT /author-comments", async () => {
    const created = await postJson(server, "/author-comments", {
      authorLogin: "reviewer1",
      note: "Original note",
      sentiment: "neutral",
    });
    const existingCommentId = created.payload.comments[0].id;
    const existingCreatedAt = created.payload.comments[0].createdAt;

    const address = server.address();
    const updateResponse = await fetch(
      `http://127.0.0.1:${address.port}/author-comments`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Connection: "close",
        },
        body: JSON.stringify({
          authorLogin: "reviewer1",
          id: existingCommentId,
          note: "Updated note",
          sentiment: "negative",
        }),
      },
    );
    const updatePayload = await updateResponse.json();

    expect(updateResponse.status).toBe(200);
    expect(updatePayload.ok).toBe(true);
    expect(updatePayload.comment).toMatchObject({
      id: existingCommentId,
      note: "Updated note",
      sentiment: "negative",
    });
    expect(updatePayload.comment.createdAt).toBe(existingCreatedAt);
    expect(typeof updatePayload.comment.updatedAt).toBe("string");

    const actionLogEntry = appModule
      .readActionLog()
      .find(
        (entry) =>
          entry?.action === "put/author-comments" &&
          entry?.detail?.commentId === existingCommentId,
      );
    expect(actionLogEntry).toBeTruthy();
    expect(actionLogEntry.detail).toEqual({
      authorLogin: "reviewer1",
      commentId: existingCommentId,
      file: appModule.viewPrsAuthorCommentsFile,
    });
  });

  test("returns 400 for invalid author comment payloads", async () => {
    const missingAuthor = await postJson(server, "/author-comments", {
      note: "Missing author",
      sentiment: "neutral",
    });
    expect(missingAuthor.response.status).toBe(400);
    expect(missingAuthor.payload.ok).toBe(false);

    const missingNote = await postJson(server, "/author-comments", {
      authorLogin: "reviewer2",
      note: "   ",
      sentiment: "neutral",
    });
    expect(missingNote.response.status).toBe(400);
    expect(missingNote.payload.ok).toBe(false);
  });

  test("returns 400 when GET /author-comments omits authorLogin", async () => {
    const { response, payload } = await requestJson(server, "/author-comments");

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
    expect(payload.error).toContain("authorLogin");
  });

  test("returns 400 when PUT /author-comments omits comment id", async () => {
    const address = server.address();
    const updateResponse = await fetch(
      `http://127.0.0.1:${address.port}/author-comments`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Connection: "close",
        },
        body: JSON.stringify({
          authorLogin: "reviewer3",
          note: "Missing id",
          sentiment: "neutral",
        }),
      },
    );
    const updatePayload = await updateResponse.json();

    expect(updateResponse.status).toBe(400);
    expect(updatePayload.ok).toBe(false);
    expect(updatePayload.error).toContain("comment id");
  });

  test("returns 404 when PUT /author-comments references an unknown author", async () => {
    const address = server.address();
    const updateResponse = await fetch(
      `http://127.0.0.1:${address.port}/author-comments`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Connection: "close",
        },
        body: JSON.stringify({
          authorLogin: "unknown-author",
          id: "ac-does-not-exist",
          note: "Update attempt",
          sentiment: "neutral",
        }),
      },
    );
    const updatePayload = await updateResponse.json();

    expect(updateResponse.status).toBe(404);
    expect(updatePayload.ok).toBe(false);
    expect(updatePayload.error).toContain("Author comments not found");
  });

  test("returns 404 when PUT /author-comments references an unknown comment id for an existing author", async () => {
    await postJson(server, "/author-comments", {
      authorLogin: "reviewer-existing",
      note: "Seed comment",
      sentiment: "neutral",
    });

    const address = server.address();
    const updateResponse = await fetch(
      `http://127.0.0.1:${address.port}/author-comments`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Connection: "close",
        },
        body: JSON.stringify({
          authorLogin: "reviewer-existing",
          id: "ac-unknown",
          note: "Update attempt",
          sentiment: "negative",
        }),
      },
    );
    const updatePayload = await updateResponse.json();

    expect(updateResponse.status).toBe(404);
    expect(updatePayload.ok).toBe(false);
    expect(updatePayload.error).toContain("Comment not found");
  });

  test("returns data metadata when GET /data-meta is requested", async () => {
    const { response, payload } = await requestJson(server, "/data-meta");

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload.supportsDataManifest).toBe(true);
    expect(payload).toHaveProperty("dataVersion");
    expect(payload).toHaveProperty("lastModifiedAt");
    expect(payload).toHaveProperty("sizeBytes");
  });

  test("returns per-PR manifest when GET /data-manifest is requested", async () => {
    const { response, payload } = await requestJson(server, "/data-manifest");

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(typeof payload.manifest).toBe("object");
    expect(payload.manifest).not.toBeNull();
    expect(payload).toHaveProperty("dataMeta");
  });

  test("returns per-PR deltas when POST /data-delta is requested", async () => {
    const initialData = await requestJson(server, "/data");
    const knownPrNumber = Object.keys(initialData.payload?.byPrNumber || {})[0];
    const requested = [knownPrNumber || "123456789", "999999999"];

    const { response, payload } = await postJson(server, "/data-delta", {
      prNumbers: requested,
    });

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload.requestedCount).toBe(2);
    expect(payload).toHaveProperty("byPrNumber");
    expect(Array.isArray(payload.missingPrNumbers)).toBe(true);
    if (knownPrNumber) {
      expect(payload.byPrNumber).toHaveProperty(String(knownPrNumber));
    }
    expect(payload.missingPrNumbers).toContain("999999999");
  });

  test("returns 400 when POST /data-delta omits prNumbers", async () => {
    const { response, payload } = await postJson(server, "/data-delta", {
      numbers: ["1"],
    });

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
  });

  test("returns scheduler state when GET /scheduler is requested", async () => {
    const { response, payload } = await requestJson(server, "/scheduler");

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload).toHaveProperty("scheduler");
    expect(payload.scheduler).toMatchObject({
      intervalMinutes: 15,
      manualCooldownMinutes: 15,
    });
  });

  test("manually bumps a dispatcher entry and returns the updated scheduler payload when POST /dispatcher/bump is requested", async () => {
    const { response, payload } = await postJson(server, "/dispatcher/bump", {
      repo: "test-org/test-repo",
      taskType: "mergedDrain",
    });

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload.scheduler).toHaveProperty("dispatcherQueue");
    const bumpedEntry = payload.scheduler.dispatcherQueue.find(
      (entry) => entry.repo === "test-org/test-repo" && entry.taskType === "mergedDrain",
    );
    expect(bumpedEntry).toBeDefined();
    expect(["running", "due"]).toContain(bumpedEntry.status);
    // This entry had never been seen before this call, so getOrInitRegistry
    // created it fresh with nextDueAt = now - already "due" before the bump
    // even ran, so the bump itself had no real effect.
    expect(payload.applied).toBe(false);
  });

  test("reports applied:true when POST /dispatcher/bump pulls forward a genuinely not-yet-due entry", async () => {
    const key = "test-org/test-repo::autoRefresh";
    // Seed a real "scheduled" (not-yet-due) entry directly, same pattern as
    // app.scheduler.test.js's own direct dispatcher.entries manipulation -
    // the opposite case from the test above, where the entry is already due
    // the moment it's created.
    appModule.viewPrsSchedulerState.dispatcher = appModule.viewPrsSchedulerState.dispatcher || {
      entries: {},
      reservedGhSlots: 0,
    };
    appModule.viewPrsSchedulerState.dispatcher.entries[key] = {
      repo: "test-org/test-repo",
      taskType: "autoRefresh",
      priority: 3,
      intervalMs: 900000,
      nextDueAt: new Date(Date.now() + 900000).toISOString(),
      lastStartedAt: null,
      lastFinishedAt: null,
      lastOk: null,
      lastError: null,
      isRunning: false,
      runCount: 0,
      consecutiveFailureCount: 0,
    };

    const { response, payload } = await postJson(server, "/dispatcher/bump", {
      repo: "test-org/test-repo",
      taskType: "autoRefresh",
    });

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload.applied).toBe(true);
  });

  test("returns 400 when POST /dispatcher/bump omits repo", async () => {
    const { response, payload } = await postJson(server, "/dispatcher/bump", {
      taskType: "mergedDrain",
    });

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
  });

  test("returns 400 when POST /dispatcher/bump has an invalid taskType", async () => {
    const { response, payload } = await postJson(server, "/dispatcher/bump", {
      repo: "test-org/test-repo",
      taskType: "notARealTaskType",
    });

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
  });

  test("returns 404 when POST /dispatcher/bump targets an unknown repo", async () => {
    const { response, payload } = await postJson(server, "/dispatcher/bump", {
      repo: "nobody/nowhere",
      taskType: "mergedDrain",
    });

    expect(response.status).toBe(404);
    expect(payload.ok).toBe(false);
  });

  test("serves stylesheet content when GET /styles/common.css is requested", async () => {
    const address = server.address();
    if (!address || typeof address !== "object") {
      throw new Error("Unable to resolve server address");
    }

    const response = await fetch(`http://127.0.0.1:${address.port}/styles/common.css`);
    const css = await response.text();

    expect(response.status).toBe(200);
    expect(String(response.headers.get("content-type") || "")).toContain(
      "text/css",
    );
    expect(css.length).toBeGreaterThan(0);
  });

  test("serves favicon when GET /favicon.ico is requested and file exists", async () => {
    const address = server.address();
    if (!address || typeof address !== "object") {
      throw new Error("Unable to resolve server address");
    }

    const faviconPath = path.join(appModule.viewPrsDir, "favicon.png");
    const faviconExisted = fs.existsSync(faviconPath);

    try {
      // Ensure favicon exists for this test
      if (!faviconExisted) {
        fs.writeFileSync(faviconPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]), "binary");
      }

      const response = await fetch(`http://127.0.0.1:${address.port}/favicon.ico`);

      expect(response.status).toBe(200);
      expect(String(response.headers.get("content-type") || "")).toContain(
        "image/png",
      );
      expect(String(response.headers.get("cache-control") || "")).toContain(
        "max-age=86400",
      );
    } finally {
      if (!faviconExisted) {
        fs.rmSync(faviconPath, { force: true });
      }
    }
  });

  test("serves favicon when GET /favicon.png is requested and file exists", async () => {
    const address = server.address();
    if (!address || typeof address !== "object") {
      throw new Error("Unable to resolve server address");
    }

    const faviconPath = path.join(appModule.viewPrsDir, "favicon.png");
    const faviconExisted = fs.existsSync(faviconPath);

    try {
      // Ensure favicon exists for this test
      if (!faviconExisted) {
        fs.writeFileSync(faviconPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]), "binary");
      }

      const response = await fetch(`http://127.0.0.1:${address.port}/favicon.png`);

      expect(response.status).toBe(200);
      expect(String(response.headers.get("content-type") || "")).toContain(
        "image/png",
      );
      expect(String(response.headers.get("cache-control") || "")).toContain(
        "max-age=86400",
      );
    } finally {
      if (!faviconExisted) {
        fs.rmSync(faviconPath, { force: true });
      }
    }
  });

  test("returns 404 when GET /favicon.ico is requested and file does not exist", async () => {
    const address = server.address();
    if (!address || typeof address !== "object") {
      throw new Error("Unable to resolve server address");
    }

    const faviconPath = path.join(appModule.viewPrsDir, "favicon.png");
    const faviconExisted = fs.existsSync(faviconPath);
    const originalContent = faviconExisted ? fs.readFileSync(faviconPath) : null;

    try {
      // Ensure favicon does NOT exist for this test
      fs.rmSync(faviconPath, { force: true });

      const response = await fetch(`http://127.0.0.1:${address.port}/favicon.ico`);
      const body = await response.text();

      expect(response.status).toBe(404);
      expect(body).toContain("Favicon not found");
    } finally {
      if (faviconExisted && originalContent) {
        fs.writeFileSync(faviconPath, originalContent);
      }
    }
  });

  test("returns 404 when GET /favicon.png is requested and file does not exist", async () => {
    const address = server.address();
    if (!address || typeof address !== "object") {
      throw new Error("Unable to resolve server address");
    }

    const faviconPath = path.join(appModule.viewPrsDir, "favicon.png");
    const faviconExisted = fs.existsSync(faviconPath);
    const originalContent = faviconExisted ? fs.readFileSync(faviconPath) : null;

    try {
      // Ensure favicon does NOT exist for this test
      fs.rmSync(faviconPath, { force: true });

      const response = await fetch(`http://127.0.0.1:${address.port}/favicon.png`);
      const body = await response.text();

      expect(response.status).toBe(404);
      expect(body).toContain("Favicon not found");
    } finally {
      if (faviconExisted && originalContent) {
        fs.writeFileSync(faviconPath, originalContent);
      }
    }
  });

  test("returns 200 and dependency status when GET /health/deps is requested and all deps are present and gh is authenticated", async () => {
    const originalDeps = appModule.getDependencyStatus;
    const originalAuth = appModule.isGhAuthenticated;
    appModule.getDependencyStatus = () => ({
      ok: true,
      commands: { bash: true, gh: true, jq: true },
      packages: { marked: true },
      missingCommands: [],
      missingPackages: [],
      missing: [],
    });
    appModule.isGhAuthenticated = () => true;

    try {
      const { response, payload } = await requestJson(server, "/health/deps");

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.missing).toEqual([]);
      expect(payload.ghAuthenticated).toBe(true);
    } finally {
      appModule.getDependencyStatus = originalDeps;
      appModule.isGhAuthenticated = originalAuth;
    }
  });

  // npm run data:move asks it, and won't move the folder while it answers.
  test("GET /health says it's this app, and its data folder", async () => {
    const { response, payload } = await requestJson(server, "/health");

    expect(response.status).toBe(200);
    expect(payload).toEqual({ app: "view-prs", dataDir: appModule.viewPrsDataDir });
  });

  test("returns 503 and the missing list when GET /health/deps is requested and a dependency is absent", async () => {
    const originalDeps = appModule.getDependencyStatus;
    const originalAuth = appModule.isGhAuthenticated;
    appModule.getDependencyStatus = () => ({
      ok: false,
      commands: { bash: true, gh: false, jq: true },
      packages: { marked: true },
      missingCommands: ["gh"],
      missingPackages: [],
      missing: ["gh"],
    });
    appModule.isGhAuthenticated = () => null;

    try {
      const { response, payload } = await requestJson(server, "/health/deps");

      expect(response.status).toBe(503);
      expect(payload.ok).toBe(false);
      expect(payload.missing).toEqual(["gh"]);
      expect(payload.missingCommands).toEqual(["gh"]);
      expect(payload.ghAuthenticated).toBeNull();
    } finally {
      appModule.getDependencyStatus = originalDeps;
      appModule.isGhAuthenticated = originalAuth;
    }
  });

  test("returns 503 when GET /health/deps is requested, gh is installed, but not authenticated", async () => {
    const originalDeps = appModule.getDependencyStatus;
    const originalAuth = appModule.isGhAuthenticated;
    appModule.getDependencyStatus = () => ({
      ok: true,
      commands: { bash: true, gh: true, jq: true },
      packages: { marked: true },
      missingCommands: [],
      missingPackages: [],
      missing: [],
    });
    appModule.isGhAuthenticated = () => false;

    try {
      const { response, payload } = await requestJson(server, "/health/deps");

      expect(response.status).toBe(503);
      expect(payload.ok).toBe(false);
      expect(payload.ghAuthenticated).toBe(false);
      expect(payload.missing).toContain("gh:auth");
      // The base dependency status itself is untouched - only the merged
      // route response reflects the auth failure.
      expect(payload.missingCommands).toEqual([]);
    } finally {
      appModule.getDependencyStatus = originalDeps;
      appModule.isGhAuthenticated = originalAuth;
    }
  });

  test("creates the user-defaults file on startup when it is missing", () => {
    expect(fs.existsSync(userDefaultsFilePath)).toBe(true);

    const persisted = JSON.parse(fs.readFileSync(userDefaultsFilePath, "utf8"));
    expect(persisted).toEqual({});
  });

  test("returns an overrides object when GET /user-defaults is requested", async () => {
    const { response, payload } = await requestJson(server, "/user-defaults");

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(typeof payload.overrides).toBe("object");
    expect(payload.overrides).not.toBeNull();
    expect(Array.isArray(payload.overrides)).toBe(false);
  });

  test("returns persisted overrides when GET /user-defaults reads a saved file", async () => {
    fs.writeFileSync(
      userDefaultsFilePath,
      JSON.stringify(
        {
          "scope-mode": "needs-attention",
          "attention-include-closed-merged": false,
        },
        null,
        2,
      ),
      "utf8",
    );

    const { response, payload } = await requestJson(server, "/user-defaults");

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload.overrides["scope-mode"]).toBe("needs-attention");
    expect(payload.overrides["attention-include-closed-merged"]).toBe(false);
  });

  test("returns an empty overrides object when /user-defaults file JSON is invalid", async () => {
    fs.writeFileSync(userDefaultsFilePath, "{invalid-json", "utf8");

    const { response, payload } = await requestJson(server, "/user-defaults");

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload.overrides).toEqual({});
  });

  test("persists overrides when PUT /user-defaults receives a valid body", async () => {
    const address = server.address();
    const putResponse = await fetch(
      `http://127.0.0.1:${address.port}/user-defaults`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ "scope-mode": "mine" }),
      },
    );
    const putPayload = await putResponse.json();
    expect(putResponse.status).toBe(200);
    expect(putPayload.ok).toBe(true);

    const { response, payload } = await requestJson(server, "/user-defaults");
    expect(response.status).toBe(200);
    expect(payload.overrides["scope-mode"]).toBe("mine");
  });

  test("a schedulerRepoConfig override in /user-defaults takes effect on the dispatcher's next registry read, with no restart", async () => {
    // Per-repo cadence/priority config for this round's dispatcher (see
    // REACT_MIGRATION_PLAN.md and view-prs-dispatcher-helpers.js) is read
    // fresh from this same PUT/GET JSON blob - no dedicated settings route.
    const address = server.address();
    const putResponse = await fetch(
      `http://127.0.0.1:${address.port}/user-defaults`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schedulerRepoConfig: {
            "acme-org/repo-config-test": { priority: 9, autoRefreshIntervalMs: 60000 },
          },
        }),
      },
    );
    expect(putResponse.status).toBe(200);

    const savedAutoRepos = process.env.VIEW_PRS_AUTO_REPOS;
    process.env.VIEW_PRS_AUTO_REPOS = "acme-org/repo-config-test";
    try {
      appModule.viewPrsSchedulerState.dispatcher = { entries: {}, reservedGhSlots: 0 };
      appModule.dispatcherHelpers.getOrInitRegistry();

      const entry =
        appModule.viewPrsSchedulerState.dispatcher.entries[
          "acme-org/repo-config-test::autoRefresh"
        ];
      // The boost adds to auto refresh's default priority, 3.
      expect(entry.priority).toBe(3 + 9);
      expect(entry.intervalMs).toBe(60000);
    } finally {
      if (savedAutoRepos === undefined) {
        delete process.env.VIEW_PRS_AUTO_REPOS;
      } else {
        process.env.VIEW_PRS_AUTO_REPOS = savedAutoRepos;
      }
      appModule.viewPrsSchedulerState.dispatcher = { entries: {}, reservedGhSlots: 0 };
    }
  });

  test("GET /view-prs/dispatcher/settings lists the scheduled repos and each task type's defaults", async () => {
    const savedAutoRepos = process.env.VIEW_PRS_AUTO_REPOS;
    process.env.VIEW_PRS_AUTO_REPOS = "acme-org/settings-a,acme-org/settings-b";
    try {
      const { response, payload } = await requestJson(server, "/view-prs/dispatcher/settings");
      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.repos).toEqual(expect.arrayContaining(["acme-org/settings-a", "acme-org/settings-b"]));
      expect(payload.taskTypes.map((entry) => [entry.taskType, entry.priority])).toEqual([
        ["quickCheck", 5],
        ["autoRefresh", 3],
        ["mergedDrain", 1],
      ]);
      payload.taskTypes.forEach((entry) => expect(entry.intervalMs).toBeGreaterThan(0));
    } finally {
      if (savedAutoRepos === undefined) {
        delete process.env.VIEW_PRS_AUTO_REPOS;
      } else {
        process.env.VIEW_PRS_AUTO_REPOS = savedAutoRepos;
      }
    }
  });

  test("returns 400 when PUT /user-defaults receives a non-object body", async () => {
    const address = server.address();
    const putResponse = await fetch(
      `http://127.0.0.1:${address.port}/user-defaults`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify([1, 2, 3]),
      },
    );
    const putPayload = await putResponse.json();
    expect(putResponse.status).toBe(400);
    expect(putPayload.ok).toBe(false);
  });

  // A /data read with this data in place (the file put back after).
  const withDataFile = async (byPrNumber, run) => {
    const dataFilePath = appModule.viewPrsDataFile;
    const dataFileExisted = fs.existsSync(dataFilePath);
    const originalDataRaw = dataFileExisted ? fs.readFileSync(dataFilePath, "utf8") : "";
    try {
      fs.mkdirSync(path.dirname(dataFilePath), { recursive: true });
      fs.writeFileSync(dataFilePath, JSON.stringify({ byPrNumber, lastRun: "2026-07-07T00:00:00.000Z" }, null, 2), "utf8");
      await run();
    } finally {
      if (dataFileExisted) {
        fs.writeFileSync(dataFilePath, originalDataRaw, "utf8");
      } else {
        fs.rmSync(dataFilePath, { force: true });
      }
    }
  };
  const savedActors = () => JSON.parse(fs.readFileSync(actorsFilePath, "utf8")).actors;
  const putActors = async (body) => {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/actors`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { response, payload: await response.json() };
  };

  test("given no actors file, when GET /actors is requested, then the people are moved over from the old name cache and aliases, and saved", async () => {
    fs.rmSync(actorsFilePath, { force: true });
    fs.writeFileSync(actorNameCacheFilePath, JSON.stringify({ ahall236_uhg: "Alison Hall", other: "other" }), "utf8");
    fs.writeFileSync(actorLoginAliasesFilePath, JSON.stringify({ alison_alt: "ahall236_uhg" }), "utf8");
    try {
      const { response, payload } = await requestJson(server, "/actors");

      expect(response.status).toBe(200);
      expect(payload.actors).toEqual([
        { id: "actor:ahall236_uhg", name: "Alison Hall", logins: ["ahall236_uhg", "alison_alt"] },
        { id: "actor:other", name: "", logins: ["other"] },
      ]);
      expect(savedActors()).toEqual(payload.actors);
    } finally {
      fs.rmSync(actorNameCacheFilePath, { force: true });
      fs.rmSync(actorLoginAliasesFilePath, { force: true });
    }
  });

  test("given a new login in the data, when GET /data is requested, then a person is added for it, named as the data names them", async () => {
    await putActors({ actors: [{ name: "Someone", logins: ["someone"] }] });
    await withDataFile(
      { 9999: { data: { number: 9999, repo: "owner/repo", authorLogin: "new_author_login", author: "New Author" } } },
      async () => {
        const { response, payload } = await requestJson(server, "/data");
        expect(response.status).toBe(200);
        expect(savedActors()).toContainEqual({ id: "actor:new_author_login", name: "New Author", logins: ["new_author_login"] });
        expect(payload.actorsMap["actor:new_author_login"]).toBe("New Author");
        expect(payload.actors).toContainEqual({ id: "actor:new_author_login", name: "New Author", logins: ["new_author_login"] });
      },
    );
  });

  test("given 'unknown' and a GitHub bot in the data, when GET /data is requested, then 'unknown' isn't added and the bot is named as GitHub names it", async () => {
    await putActors({ actors: [{ name: "Someone", logins: ["someone"] }] });
    await withDataFile(
      {
        10002: { data: { number: 10002, repo: "owner/repo", authorLogin: "unknown", author: "Unknown Person" } },
        10003: { data: { number: 10003, repo: "owner/repo", authorLogin: "copilot-pull-request-reviewer" } },
      },
      async () => {
        await requestJson(server, "/data");
        expect(savedActors().flatMap((actor) => actor.logins)).not.toContain("unknown");
        // GitHub's own name for it, without asking gh.
        expect(savedActors()).toContainEqual({
          id: "actor:copilot-pull-request-reviewer",
          name: "Copilot",
          logins: ["copilot-pull-request-reviewer"],
        });
      },
    );
  });

  test("given a person already named, when GET /data sees one of their logins (in another case) under another name, then the person is kept as they are", async () => {
    await putActors({ actors: [{ id: "actor:keep", name: "Preserved Name", logins: ["preserved_login", "preserved_alt"] }] });
    await withDataFile(
      { 10004: { data: { number: 10004, repo: "owner/repo", authorLogin: "PRESERVED_ALT", author: "Other Name" } } },
      async () => {
        const { payload } = await requestJson(server, "/data");
        expect(savedActors()).toEqual([{ id: "actor:keep", name: "Preserved Name", logins: ["preserved_login", "preserved_alt"] }]);
        expect(payload.actorsMap).toEqual({ "actor:keep": "Preserved Name" });
        expect(payload.actors).toEqual([{ id: "actor:keep", name: "Preserved Name", logins: ["preserved_login", "preserved_alt"] }]);
      },
    );
  });

  test("given an unreadable actors file, when GET /data and GET /actors are requested, then the data still loads, the file is left as it is, and /actors says it's unreadable", async () => {
    fs.writeFileSync(actorsFilePath, "{ not json", "utf8");
    try {
      await withDataFile(
        { 10005: { data: { number: 10005, repo: "owner/repo", authorLogin: "someone_new", author: "Someone New" } } },
        async () => {
          const { response } = await requestJson(server, "/data");
          expect(response.status).toBe(200);
          expect(fs.readFileSync(actorsFilePath, "utf8")).toBe("{ not json");
          const { payload } = await requestJson(server, "/actors");
          expect(payload).toMatchObject({ ok: true, actors: [], unreadable: true });
        },
      );
    } finally {
      fs.rmSync(actorsFilePath, { force: true });
    }
  });

  test("given people, when PUT /actors is requested, then they're saved and returned, ids kept and made where missing", async () => {
    const { response, payload } = await putActors({
      actors: [
        { id: "actor:alison", name: "Alison Hall", logins: ["ahall236_uhg", "alison_alt"] },
        { name: "Reviewer One", logins: ["reviewer1"] },
      ],
    });

    expect(response.status).toBe(200);
    expect(payload.actors).toEqual([
      { id: "actor:alison", name: "Alison Hall", logins: ["ahall236_uhg", "alison_alt"] },
      { id: "actor:reviewer1", name: "Reviewer One", logins: ["reviewer1"] },
    ]);
    expect(savedActors()).toEqual(payload.actors);
    const { payload: listed } = await requestJson(server, "/actors");
    expect(listed.actors).toEqual(payload.actors);
  });

  test("given a save in Settings › People, when the page polls, then the data version moves and the manifest carries the new names", async () => {
    await putActors({ actors: [{ id: "actor:ann", name: "Ann", logins: ["ann"] }] });
    await withDataFile({ 10006: { data: { number: 10006, repo: "owner/repo", authorLogin: "ann" } } }, async () => {
      // Settle what the first read adds, then compare.
      await requestJson(server, "/data-manifest");
      const before = (await requestJson(server, "/data-meta")).payload.dataVersion;
      // A file's mtime can repeat within a tick: make the size differ too.
      await putActors({ actors: [{ id: "actor:ann", name: "Ann Lee-Smith", logins: ["ann", "ann-2"] }] });

      expect((await requestJson(server, "/data-meta")).payload.dataVersion).not.toBe(before);
      const { payload } = await requestJson(server, "/data-manifest");
      expect(payload.actorMaps.actorsMap).toMatchObject({ "actor:ann": "Ann Lee-Smith" });
      expect(payload.actorMaps.actors).toEqual([{ id: "actor:ann", name: "Ann Lee-Smith", logins: ["ann", "ann-2"] }]);
    });
  });

  test("given a login in two people, when PUT /actors is requested, then it's refused, naming both, and nothing changes", async () => {
    await putActors({ actors: [{ name: "Ann", logins: ["ann"] }] });
    const { response, payload } = await putActors({
      actors: [
        { name: "Ann", logins: ["ann"] },
        { name: "Bob", logins: ["bob", "Ann"] },
      ],
    });

    expect(response.status).toBe(400);
    expect(payload.error).toBe("Ann is in two people: Ann and Bob.");
    expect(savedActors().map((actor) => actor.name)).toEqual(["Ann"]);
  });

  test("given no one, when PUT /actors is requested, then clearing everyone is blocked", async () => {
    const { response, payload } = await putActors({ actors: [] });

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
    expect(String(payload.error || "")).toContain("Clearing everyone is blocked");
  });

  test("the old name cache and alias routes are gone: a save to either isn't handled", async () => {
    const address = server.address();
    for (const route of ["/actor-name-cache", "/actor-login-aliases"]) {
      const response = await fetch(`http://127.0.0.1:${address.port}${route}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ someone: "Someone" }),
      });
      expect(response.status).toBe(404);
    }
  });

  test("returns backfill status when GET /backfill is requested", async () => {
    const { response, payload } = await requestJson(server, "/backfill");

    expect(response.status).toBe(200);
    expect(typeof payload.running).toBe("boolean");
  });

  test("returns backfill log details when GET /backfill/log is requested", async () => {
    const { response, payload } = await requestJson(server, "/backfill/log");

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload).toHaveProperty("logFile");
    expect(payload).toHaveProperty("linesRequested");
    expect(payload).toHaveProperty("lineCount");
    expect(payload).toHaveProperty("tail");
    expect(payload).toHaveProperty("summary");
  });

  test("returns ok and entries when GET /action-log is requested", async () => {
    const { response, payload } = await requestJson(server, "/action-log");

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(Array.isArray(payload.entries)).toBe(true);
  });

  test("returns 400 when POST /backfill/restart omits an action", async () => {
    const { response, payload } = await postJson(
      server,
      "/backfill/restart",
      {},
    );

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
  });

  test("starts backfill when POST /backfill/start is requested", async () => {
    const { response, payload } = await postJson(server, "/backfill/start", {});

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(String(payload.summary || "").length).toBeGreaterThan(0);
  });

  test("POST /backfill/start with reviewRequestTimes adds --review-request-times to the backfill's extra args; without it, nothing extra", async () => {
    const previous = process.env.BACKFILL_EXTRA_ARGS;
    try {
      delete process.env.BACKFILL_EXTRA_ARGS;
      await postJson(server, "/backfill/start", { reviewRequestTimes: true });
      expect(lastShellScriptOptions?.env).toEqual({ BACKFILL_EXTRA_ARGS: "--review-request-times" });
      await postJson(server, "/backfill/start", {});
      expect(lastShellScriptOptions?.env).toBeUndefined();
      // Extra args already set for the backfill are kept.
      process.env.BACKFILL_EXTRA_ARGS = "--repo owner/repo";
      await postJson(server, "/backfill/start", { reviewRequestTimes: true });
      expect(lastShellScriptOptions?.env).toEqual({ BACKFILL_EXTRA_ARGS: "--repo owner/repo --review-request-times" });
    } finally {
      if (previous === undefined) delete process.env.BACKFILL_EXTRA_ARGS;
      else process.env.BACKFILL_EXTRA_ARGS = previous;
    }
  });

  test("stops backfill when POST /backfill/stop is requested", async () => {
    const { response, payload } = await postJson(server, "/backfill/stop", {});

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload.running).toBe(false);
  });

  test("returns 400 when POST /run receives an invalid repo", async () => {
    const { response, payload } = await postJson(server, "/run", {
      repo: "owner/repo/extra",
      openMode: "none",
    });

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
    expect(String(payload.error || "")).toContain("Invalid --repo value");
  });

  test("returns 400 when POST /run receives an invalid open mode", async () => {
    const { response, payload } = await postJson(server, "/run", {
      openMode: "bad-mode",
    });

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
    expect(String(payload.error || "")).toContain("Invalid --open mode");
  });

  test("returns 400 when POST /merged/request-more receives an invalid repo", async () => {
    const { response, payload } = await postJson(
      server,
      "/merged/request-more",
      {
        repo: "owner/repo/extra",
        count: 30,
      },
    );

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
    expect(String(payload.error || "")).toContain("Invalid repo");
  });

  test("omits local-only filters from command args when POST /run is called", async () => {
    const { response, payload } = await postJson(server, "/run", {
      repo: "owner/repo",
      author: "ahall236_uhg",
      label: "bug,frontend",
      excludeLabel: "blocked",
      openMode: "none",
    });

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(String(payload.command || "")).not.toContain("--author");
    expect(String(payload.command || "")).not.toContain("--label");
    expect(String(payload.command || "")).not.toContain("--exclude-label");
  });

  test("returns 400 when POST /ack does not include any operation", async () => {
    const { response, payload } = await postJson(server, "/ack", {
      repo: "owner/repo",
    });

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
    expect(String(payload.error || "")).toContain(
      "Provide at least one operation",
    );
  });

  test("returns 400 when POST /ack receives an invalid repo", async () => {
    const { response, payload } = await postJson(server, "/ack", {
      repo: "owner/repo/extra",
      ack: "123",
    });

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
    expect(String(payload.error || "")).toContain("Invalid --repo value");
  });

  test("returns 202 when POST /run-auto is requested while idle", async () => {
    appModule.viewPrsSchedulerState.isAutoRunInProgress = false;

    const { response, payload } = await postJson(server, "/run-auto", {});

    expect(response.status).toBe(202);
    expect(payload.ok).toBe(true);
  });

  test("returns 202 when POST /view-prs/run-auto alias is requested while idle", async () => {
    appModule.viewPrsSchedulerState.isAutoRunInProgress = false;

    const { response, payload } = await postJson(server, "/view-prs/run-auto", {});

    expect(response.status).toBe(202);
    expect(payload.ok).toBe(true);
  });

  test("writes an action-log entry when POST /run-auto is requested", async () => {
    appModule.viewPrsSchedulerState.isAutoRunInProgress = false;

    const { response } = await postJson(server, "/run-auto", {});
    expect(response.status).toBe(202);

    const { payload: actionLogPayload } = await requestJson(server, "/action-log");
    expect(actionLogPayload.ok).toBe(true);
    expect(Array.isArray(actionLogPayload.entries)).toBe(true);

    const runAutoEntry = actionLogPayload.entries.find(
      (entry) => String(entry?.action || "") === "post/run-auto",
    );
    expect(runAutoEntry).toBeTruthy();
    expect(runAutoEntry).toHaveProperty("triggeredAt");
    expect(runAutoEntry).toHaveProperty("ok");
  });

  test("returns 409 when POST /run-auto is requested during an active auto run for the same repo(s)", async () => {
    appModule.viewPrsSchedulerState.isAutoRunInProgress = true;
    // An unscoped /run-auto body targets every configured repo - populate
    // autoRefreshInProgressRepos with that same set so this is a genuine
    // full-overlap collision (auto refresh is now per-repo-aware - see
    // autoRefreshInProgressRepos's own comment in app.js).
    appModule.viewPrsSchedulerState.autoRefreshInProgressRepos = new Set(
      appModule.getViewPrsAutoRefreshRepos(),
    );
    try {
      const { response, payload } = await postJson(server, "/run-auto", {});

      expect(response.status).toBe(409);
      expect(payload.ok).toBe(false);
      expect(String(payload.error || "")).toMatch(/already in progress/i);
    } finally {
      appModule.viewPrsSchedulerState.isAutoRunInProgress = false;
      appModule.viewPrsSchedulerState.autoRefreshInProgressRepos = new Set();
    }
  });

  test("returns 200 and actually refreshes the free repo when POST /run-auto is scoped to a repo not currently running", async () => {
    appModule.viewPrsSchedulerState.isAutoRunInProgress = true;
    appModule.viewPrsSchedulerState.autoRefreshInProgressRepos = new Set([
      "owner/repo-run-auto-busy",
    ]);
    const originalRun = appModule.runViewPrsScript;
    const scriptCalls = [];
    const tasksSeen = [];
    appModule.runViewPrsScript = async (commandArgs) => {
      const repoIndex = commandArgs.indexOf("--repo");
      scriptCalls.push(repoIndex >= 0 ? commandArgs[repoIndex + 1] : null);
      tasksSeen.push(...appModule.getViewPrsSchedulerPublicState().tasks);
      return { stdout: "", stderr: "" };
    };
    try {
      const { response, payload } = await postJson(server, "/run-auto", {
        repo: "owner/repo-run-auto-free",
      });

      // Fire-and-forget route - 202 Accepted, matching buildRunAutoSuccessResult.
      expect(response.status).toBe(202);
      expect(payload.ok).toBe(true);
      // The fire-and-forget refresh itself runs asynchronously - give it a
      // turn before asserting it actually touched the free repo's script.
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
      expect(scriptCalls).toContain("owner/repo-run-auto-free");
      expect(scriptCalls).not.toContain("owner/repo-run-auto-busy");
      // Activity says you started it.
      expect(tasksSeen).toContainEqual(expect.objectContaining({ kind: "autoRefresh", origin: "you" }));
    } finally {
      appModule.runViewPrsScript = originalRun;
      appModule.viewPrsSchedulerState.isAutoRunInProgress = false;
      appModule.viewPrsSchedulerState.autoRefreshInProgressRepos = new Set();
    }
  });

  test("POST /run-auto scoped to a repo only resets that repo's own circuit breaker, not every repo's", async () => {
    appModule.viewPrsSchedulerState.autoCircuitByRepo["owner/repo-run-auto-scoped"] = {
      consecutiveFailures: 3,
      circuitOpenUntil: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      lastCircuitOpenedAt: new Date().toISOString(),
    };
    appModule.viewPrsSchedulerState.autoCircuitByRepo["owner/repo-run-auto-unrelated"] = {
      consecutiveFailures: 2,
      circuitOpenUntil: null,
      lastCircuitOpenedAt: null,
    };
    const originalRun = appModule.runViewPrsScript;
    appModule.runViewPrsScript = async () => ({ stdout: "", stderr: "" });
    try {
      const { response } = await postJson(server, "/run-auto", {
        repo: "owner/repo-run-auto-scoped",
      });

      expect(response.status).toBe(202);
      expect(
        appModule.viewPrsSchedulerState.autoCircuitByRepo["owner/repo-run-auto-scoped"],
      ).toBeUndefined();
      expect(
        appModule.viewPrsSchedulerState.autoCircuitByRepo["owner/repo-run-auto-unrelated"]
          .consecutiveFailures,
      ).toBe(2);
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      appModule.runViewPrsScript = originalRun;
      appModule.viewPrsSchedulerState.autoCircuitByRepo = {};
    }
  });

  test("runs a quick check and reports this run's own pending counts when POST /quick-check succeeds", async () => {
    const originalRun = appModule.runViewPrsScript;
    const originalAutoRepos = process.env.VIEW_PRS_AUTO_REPOS;
    process.env.VIEW_PRS_AUTO_REPOS = "owner/repo-quick-check-route";
    const tasksSeen = [];
    appModule.runViewPrsScript = async () => {
      tasksSeen.push(...appModule.getViewPrsSchedulerPublicState().tasks);
      return {
        stdout: JSON.stringify({ pendingOpen: ["901", "902"], pendingMergedClosed: ["903"] }),
        stderr: "",
      };
    };
    try {
      const { response, payload } = await postJson(server, "/quick-check", {});

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.newPendingOpenCount).toBe(2);
      expect(payload.newPendingMergedClosedCount).toBe(1);
      expect(payload.reposChecked).toContain("owner/repo-quick-check-route");
      expect(payload.reposFailed).toEqual([]);
      expect(payload).toHaveProperty("lastQuickCheckAt");
      // Activity says you started it.
      expect(tasksSeen).toContainEqual(expect.objectContaining({ kind: "quickCheck", origin: "you" }));
    } finally {
      appModule.runViewPrsScript = originalRun;
      if (originalAutoRepos === undefined) {
        delete process.env.VIEW_PRS_AUTO_REPOS;
      } else {
        process.env.VIEW_PRS_AUTO_REPOS = originalAutoRepos;
      }
      delete appModule.viewPrsSchedulerState.pendingByRepo["owner/repo-quick-check-route"];
    }
  });

  test("reports ok:true with reposFailed populated when one of several repos fails to check", async () => {
    const originalRun = appModule.runViewPrsScript;
    const originalAutoRepos = process.env.VIEW_PRS_AUTO_REPOS;
    process.env.VIEW_PRS_AUTO_REPOS = "owner/repo-qc-ok,owner/repo-qc-broken";
    appModule.runViewPrsScript = async (commandArgs) => {
      const repoFlagIndex = commandArgs.findIndex((arg) => arg === "--repo");
      const repo = repoFlagIndex >= 0 ? String(commandArgs[repoFlagIndex + 1] || "") : "";
      if (repo === "owner/repo-qc-broken") {
        throw new Error("gh auth expired");
      }
      return { stdout: JSON.stringify({ pendingOpen: [], pendingMergedClosed: [] }), stderr: "" };
    };
    try {
      const { response, payload } = await postJson(server, "/quick-check", {});

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.reposChecked).toContain("owner/repo-qc-ok");
      expect(payload.reposFailed).toEqual([
        expect.objectContaining({ repo: "owner/repo-qc-broken" }),
      ]);
      expect(String(payload.error || "")).toContain("owner/repo-qc-broken");
    } finally {
      appModule.runViewPrsScript = originalRun;
      if (originalAutoRepos === undefined) {
        delete process.env.VIEW_PRS_AUTO_REPOS;
      } else {
        process.env.VIEW_PRS_AUTO_REPOS = originalAutoRepos;
      }
      delete appModule.viewPrsSchedulerState.pendingByRepo["owner/repo-qc-ok"];
      delete appModule.viewPrsSchedulerState.pendingByRepo["owner/repo-qc-broken"];
    }
  });

  test("scopes to the entered PR numbers and repo when POST /quick-check includes prNumbers", async () => {
    const originalRun = appModule.runViewPrsScript;
    const originalAutoRepos = process.env.VIEW_PRS_AUTO_REPOS;
    const originalRunDispatcherTick = appModule.runDispatcherTick;
    process.env.VIEW_PRS_AUTO_REPOS = "owner/repo-not-touched";
    // Pre-existing flakiness, unrelated to this test's own assertions: the
    // mocked script below always reports a pending merged/closed PR (for
    // whichever repo it's called with), which fast-follow-bumps a dispatcher
    // tick. That tick's own getOrInitRegistry() call discovers
    // "owner/repo-not-touched" (set above) for the FIRST time, so its entries
    // start out immediately due - the tick can then opportunistically also
    // run ITS quickCheck/autoRefresh, racing this test's own assertions on
    // scriptCalls. Neutralized here since this test is about prNumbers
    // scoping, not dispatcher behavior (covered separately elsewhere).
    appModule.runDispatcherTick = async () => {};
    const scriptCalls = [];
    appModule.runViewPrsScript = async (commandArgs) => {
      scriptCalls.push(commandArgs);
      return {
        stdout: JSON.stringify({ pendingOpen: [], pendingMergedClosed: ["501"] }),
        stderr: "",
      };
    };
    try {
      const { response, payload } = await postJson(server, "/quick-check", {
        repo: "owner/repo-numbers",
        prNumbers: "501,502",
      });

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.newPendingMergedClosedCount).toBe(1);
      expect(payload.reposChecked).toEqual(["owner/repo-numbers"]);
      // The configured all-repos default (owner/repo-not-touched) is never
      // checked when explicit numbers are supplied.
      expect(scriptCalls).toHaveLength(1);
      expect(scriptCalls[0]).toEqual(
        expect.arrayContaining([
          "--repo",
          "owner/repo-numbers",
          "--quick-check-numbers",
          "501,502",
        ]),
      );
    } finally {
      appModule.runViewPrsScript = originalRun;
      appModule.runDispatcherTick = originalRunDispatcherTick;
      if (originalAutoRepos === undefined) {
        delete process.env.VIEW_PRS_AUTO_REPOS;
      } else {
        process.env.VIEW_PRS_AUTO_REPOS = originalAutoRepos;
      }
      delete appModule.viewPrsSchedulerState.pendingByRepo["owner/repo-numbers"];
    }
  });

  test("omitting prNumbers on POST /quick-check still exercises the existing all-repos default", async () => {
    const originalRun = appModule.runViewPrsScript;
    const originalAutoRepos = process.env.VIEW_PRS_AUTO_REPOS;
    process.env.VIEW_PRS_AUTO_REPOS = "owner/repo-default-path";
    const scriptCalls = [];
    appModule.runViewPrsScript = async (commandArgs) => {
      scriptCalls.push(commandArgs);
      return { stdout: JSON.stringify({ pendingOpen: [], pendingMergedClosed: [] }), stderr: "" };
    };
    try {
      const { response, payload } = await postJson(server, "/quick-check", {});

      expect(response.status).toBe(200);
      expect(payload.reposChecked).toEqual(["owner/repo-default-path"]);
      expect(scriptCalls[0]).not.toContain("--quick-check-numbers");
    } finally {
      appModule.runViewPrsScript = originalRun;
      if (originalAutoRepos === undefined) {
        delete process.env.VIEW_PRS_AUTO_REPOS;
      } else {
        process.env.VIEW_PRS_AUTO_REPOS = originalAutoRepos;
      }
      delete appModule.viewPrsSchedulerState.pendingByRepo["owner/repo-default-path"];
    }
  });

  test("checks every repo grouped in the body when POST /quick-check-all succeeds", async () => {
    const originalRun = appModule.runViewPrsScript;
    const originalRunDispatcherTick = appModule.runDispatcherTick;
    // Pre-existing flakiness, unrelated to this test's own assertions - see
    // the identical comment on "scopes to the entered PR numbers..." above:
    // the mocked script always reports a pending merged/closed PR, which
    // fast-follow-bumps and ticks the dispatcher, which can then
    // opportunistically also run the default repo's own due quickCheck/
    // autoRefresh, racing this test's scriptCalls assertions.
    appModule.runDispatcherTick = async () => {};
    const scriptCalls = [];
    appModule.runViewPrsScript = async (commandArgs) => {
      scriptCalls.push(commandArgs);
      return {
        stdout: JSON.stringify({ pendingOpen: [], pendingMergedClosed: ["501"] }),
        stderr: "",
      };
    };
    try {
      const { response, payload } = await postJson(server, "/quick-check-all", {
        repos: [
          { repo: "owner/repo-all-a", prNumbers: "501,502" },
          { repo: "owner/repo-all-b", prNumbers: "601" },
        ],
      });

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.reposChecked).toEqual(["owner/repo-all-a", "owner/repo-all-b"]);
      expect(payload.newPendingMergedClosedCount).toBe(2);
      expect(scriptCalls).toHaveLength(2);
      expect(scriptCalls[0]).toEqual(expect.arrayContaining(["--quick-check-numbers", "501,502"]));
      expect(scriptCalls[1]).toEqual(expect.arrayContaining(["--quick-check-numbers", "601"]));
    } finally {
      appModule.runViewPrsScript = originalRun;
      appModule.runDispatcherTick = originalRunDispatcherTick;
      delete appModule.viewPrsSchedulerState.pendingByRepo["owner/repo-all-a"];
      delete appModule.viewPrsSchedulerState.pendingByRepo["owner/repo-all-b"];
    }
  });

  test("reports ok:true with reposFailed populated when one repo fails in POST /quick-check-all", async () => {
    const originalRun = appModule.runViewPrsScript;
    appModule.runViewPrsScript = async (commandArgs) => {
      const repoFlagIndex = commandArgs.findIndex((arg) => arg === "--repo");
      const repo = repoFlagIndex >= 0 ? String(commandArgs[repoFlagIndex + 1] || "") : "";
      if (repo === "owner/repo-all-broken") {
        throw new Error("gh auth expired");
      }
      return { stdout: JSON.stringify({ pendingOpen: [], pendingMergedClosed: [] }), stderr: "" };
    };
    try {
      const { response, payload } = await postJson(server, "/quick-check-all", {
        repos: [
          { repo: "owner/repo-all-broken", prNumbers: "1" },
          { repo: "owner/repo-all-ok", prNumbers: "2" },
        ],
      });

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.reposChecked).toEqual(["owner/repo-all-ok"]);
      expect(payload.reposFailed).toEqual([
        expect.objectContaining({ repo: "owner/repo-all-broken" }),
      ]);
    } finally {
      appModule.runViewPrsScript = originalRun;
      delete appModule.viewPrsSchedulerState.pendingByRepo["owner/repo-all-ok"];
      delete appModule.viewPrsSchedulerState.pendingByRepo["owner/repo-all-broken"];
    }
  });

  test("returns a clean success with nothing checked when POST /quick-check-all is sent an empty repos array", async () => {
    const originalRun = appModule.runViewPrsScript;
    const scriptCalls = [];
    appModule.runViewPrsScript = async (commandArgs) => {
      scriptCalls.push(commandArgs);
      return { stdout: JSON.stringify({ pendingOpen: [], pendingMergedClosed: [] }), stderr: "" };
    };
    try {
      const { response, payload } = await postJson(server, "/quick-check-all", { repos: [] });

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.reposChecked).toEqual([]);
      expect(scriptCalls).toHaveLength(0);
    } finally {
      appModule.runViewPrsScript = originalRun;
    }
  });

  test("returns 409 when POST /quick-check-all is requested while a quick check is already in progress for the same repo", async () => {
    appModule.viewPrsSchedulerState.isQuickCheckInProgress = true;
    // Quick check is now per-repo-aware - populate quickCheckInProgressRepos
    // with the exact repo this request targets so this is a genuine
    // full-overlap collision (see quickCheckInProgressRepos's own comment
    // in app.js).
    appModule.viewPrsSchedulerState.quickCheckInProgressRepos = new Set([
      "owner/repo-all-conflict",
    ]);
    try {
      const { response, payload } = await postJson(server, "/quick-check-all", {
        repos: [{ repo: "owner/repo-all-conflict", prNumbers: "1" }],
      });

      expect(response.status).toBe(409);
      expect(payload.ok).toBe(false);
      expect(String(payload.error || "")).toMatch(/already in progress/i);
    } finally {
      appModule.viewPrsSchedulerState.isQuickCheckInProgress = false;
      appModule.viewPrsSchedulerState.quickCheckInProgressRepos = new Set();
    }
  });

  test("returns 503 when POST /quick-check is requested while the auto-refresh circuit is open", async () => {
    // /quick-check with an empty body targets every configured repo -
    // populate that same set's own circuit breaker entries (circuit
    // breaker is now per-repo - see autoCircuitByRepo's own comment in
    // app.js).
    const openUntilIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    appModule.getViewPrsAutoRefreshRepos().forEach((repo) => {
      appModule.viewPrsSchedulerState.autoCircuitByRepo[repo] = {
        consecutiveFailures: 3,
        circuitOpenUntil: openUntilIso,
        lastCircuitOpenedAt: new Date().toISOString(),
      };
    });
    try {
      const { response, payload } = await postJson(server, "/quick-check", {});

      expect(response.status).toBe(503);
      expect(payload.ok).toBe(false);
      expect(String(payload.error || "")).toMatch(/circuit breaker is open/i);
    } finally {
      appModule.viewPrsSchedulerState.autoCircuitByRepo = {};
    }
  });

  test("POST /circuit-breaker/reset clears just one repo's breaker when scoped, leaving others alone", async () => {
    appModule.viewPrsSchedulerState.autoCircuitByRepo["owner/repo-reset-a"] = {
      consecutiveFailures: 3,
      circuitOpenUntil: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      lastCircuitOpenedAt: new Date().toISOString(),
    };
    appModule.viewPrsSchedulerState.autoCircuitByRepo["owner/repo-reset-b"] = {
      consecutiveFailures: 2,
      circuitOpenUntil: null,
      lastCircuitOpenedAt: null,
    };
    try {
      const { response, payload } = await postJson(server, "/circuit-breaker/reset", {
        repo: "owner/repo-reset-a",
      });

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(appModule.viewPrsSchedulerState.autoCircuitByRepo["owner/repo-reset-a"]).toBeUndefined();
      expect(
        appModule.viewPrsSchedulerState.autoCircuitByRepo["owner/repo-reset-b"].consecutiveFailures,
      ).toBe(2);
    } finally {
      appModule.viewPrsSchedulerState.autoCircuitByRepo = {};
    }
  });

  test("POST /circuit-breaker/reset with no body clears every repo's breaker", async () => {
    appModule.viewPrsSchedulerState.autoCircuitByRepo["owner/repo-reset-all"] = {
      consecutiveFailures: 3,
      circuitOpenUntil: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      lastCircuitOpenedAt: new Date().toISOString(),
    };
    try {
      const { response, payload } = await postJson(server, "/circuit-breaker/reset", {});

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(appModule.viewPrsSchedulerState.autoCircuitByRepo).toEqual({});
    } finally {
      appModule.viewPrsSchedulerState.autoCircuitByRepo = {};
    }
  });

  test("returns 400 when POST /circuit-breaker/reset is given a non-string repo", async () => {
    const { response, payload } = await postJson(server, "/circuit-breaker/reset", {
      repo: 123,
    });

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
  });

  test("POST /circuit-breaker/reset pushes a scheduler-state-changed SSE frame so other tabs update live", async () => {
    // Resetting has no OTHER side effect (unlike /dispatcher/bump, which
    // triggers a real tick) that would naturally emit a job event carrying
    // a fresh scheduler snapshot - this route must push one explicitly.
    const originalEmitSchedulerStateChanged = appModule.emitSchedulerStateChanged;
    let callCount = 0;
    appModule.emitSchedulerStateChanged = () => {
      callCount += 1;
      return null;
    };
    try {
      const { response } = await postJson(server, "/circuit-breaker/reset", {});

      expect(response.status).toBe(200);
      expect(callCount).toBe(1);
    } finally {
      appModule.emitSchedulerStateChanged = originalEmitSchedulerStateChanged;
    }
  });

  test("POST /circuit-breaker/reset actually retries the affected repo soon, not just clears breaker bookkeeping", async () => {
    // Regression test: resetAutoCircuitBreaker alone never touched the
    // dispatcher, so the affected repo's entries could still be up to a
    // full task interval away from their next natural attempt even after
    // a "successful" reset - this route must also bump + tick them.
    // Must be a CONFIGURED repo (getOrInitRegistry only creates entries for
    // repos getViewPrsAutoRefreshRepos() actually returns).
    const [targetRepo] = appModule.getViewPrsAutoRefreshRepos();
    appModule.viewPrsSchedulerState.autoCircuitByRepo[targetRepo] = {
      consecutiveFailures: 3,
      circuitOpenUntil: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      lastCircuitOpenedAt: new Date().toISOString(),
    };
    const originalRunDispatcherTick = appModule.runDispatcherTick;
    let tickCalled = false;
    appModule.runDispatcherTick = async () => {
      tickCalled = true;
    };
    try {
      const { response } = await postJson(server, "/circuit-breaker/reset", {
        repo: targetRepo,
      });

      expect(response.status).toBe(200);
      expect(tickCalled).toBe(true);
      const entries = appModule.viewPrsSchedulerState.dispatcher.entries;
      ["quickCheck", "autoRefresh", "mergedDrain"].forEach((taskType) => {
        const entry = entries[`${targetRepo}::${taskType}`];
        expect(entry).toBeDefined();
        expect(Date.parse(entry.nextDueAt)).toBeLessThanOrEqual(Date.now());
      });
    } finally {
      appModule.runDispatcherTick = originalRunDispatcherTick;
      appModule.viewPrsSchedulerState.autoCircuitByRepo = {};
    }
  });

  test("POST /circuit-breaker/reset clears a stale 'circuit open' lastAutoSkipReason, but leaves an unrelated skip reason alone", async () => {
    appModule.viewPrsSchedulerState.lastAutoSkipReason =
      "auto refresh circuit open for owner/repo-stale until 2026-01-01T00:00:00.000Z";
    try {
      await postJson(server, "/circuit-breaker/reset", {});
      expect(appModule.viewPrsSchedulerState.lastAutoSkipReason).toBeNull();
    } finally {
      appModule.viewPrsSchedulerState.lastAutoSkipReason = null;
    }

    appModule.viewPrsSchedulerState.lastAutoSkipReason = "missing dependencies: gh";
    try {
      await postJson(server, "/circuit-breaker/reset", {});
      expect(appModule.viewPrsSchedulerState.lastAutoSkipReason).toBe("missing dependencies: gh");
    } finally {
      appModule.viewPrsSchedulerState.lastAutoSkipReason = null;
    }
  });

  test("returns 409 when POST /quick-check is requested while a quick check is already in progress for the same repo(s)", async () => {
    appModule.viewPrsSchedulerState.isQuickCheckInProgress = true;
    // /quick-check with an empty body targets every configured repo -
    // populate quickCheckInProgressRepos with that same set for a genuine
    // full-overlap collision (quick check is now per-repo-aware).
    appModule.viewPrsSchedulerState.quickCheckInProgressRepos = new Set(
      appModule.getViewPrsAutoRefreshRepos(),
    );
    try {
      const { response, payload } = await postJson(server, "/quick-check", {});

      expect(response.status).toBe(409);
      expect(payload.ok).toBe(false);
      expect(String(payload.error || "")).toMatch(/already in progress/i);
    } finally {
      appModule.viewPrsSchedulerState.isQuickCheckInProgress = false;
      appModule.viewPrsSchedulerState.quickCheckInProgressRepos = new Set();
    }
  });

  test("returns 409 when POST /quick-check is requested during an active auto run for the same repo(s)", async () => {
    appModule.viewPrsSchedulerState.isAutoRunInProgress = true;
    // /quick-check with an empty body targets every configured repo (see
    // runViewPrsQuickCheck's own target-repo resolution) - populate
    // autoRefreshInProgressRepos with that exact same set so this is a
    // genuine full-overlap collision (quick check is now per-repo-aware,
    // see autoRefreshInProgressRepos's own comment in app.js).
    appModule.viewPrsSchedulerState.autoRefreshInProgressRepos = new Set(
      appModule.getViewPrsAutoRefreshRepos(),
    );
    try {
      const { response, payload } = await postJson(server, "/quick-check", {});

      expect(response.status).toBe(409);
      expect(payload.ok).toBe(false);
      expect(String(payload.error || "")).toMatch(/already in progress/i);
    } finally {
      appModule.viewPrsSchedulerState.isAutoRunInProgress = false;
      appModule.viewPrsSchedulerState.autoRefreshInProgressRepos = new Set();
    }
  });

  test("returns 500 when POST /quick-check is requested while a dependency is missing", async () => {
    const originalDeps = appModule.getDependencyStatus;
    appModule.getDependencyStatus = () => ({ ok: false, missing: ["gh"] });
    try {
      const { response, payload } = await postJson(server, "/quick-check", {});

      expect(response.status).toBe(500);
      expect(payload.ok).toBe(false);
      expect(payload.error).toBe("Missing required command(s): gh");
    } finally {
      appModule.getDependencyStatus = originalDeps;
    }
  });

  test("returns 500 when POST /run is requested while a dependency is missing", async () => {
    const originalDeps = appModule.getDependencyStatus;
    appModule.getDependencyStatus = () => ({ ok: false, missing: ["gh"] });
    try {
      const { response, payload } = await postJson(server, "/run", {
        repo: "owner/repo",
        openMode: "none",
      });

      expect(response.status).toBe(500);
      expect(payload.ok).toBe(false);
      expect(payload.error).toBe("Missing required command(s): gh");
    } finally {
      appModule.getDependencyStatus = originalDeps;
    }
  });

  test("returns 500 when POST /run's script execution rejects", async () => {
    const originalRun = appModule.runViewPrsScript;
    appModule.runViewPrsScript = async () => {
      // Matches the real rejection shape from command-execution-helpers.js's
      // finishReject: { error, stdout, stderr, ... }, not a plain Error -
      // formatScriptFailureMessage reads failure.error.message.
      throw { error: new Error("script exploded"), stdout: "partial output", stderr: "boom" };
    };
    try {
      const { response, payload } = await postJson(server, "/run", {
        repo: "owner/repo",
        openMode: "none",
      });

      expect(response.status).toBe(500);
      expect(payload.ok).toBe(false);
      expect(String(payload.error || "")).toContain("script exploded");
    } finally {
      appModule.runViewPrsScript = originalRun;
    }
  });

  test("returns 500 when POST /run-auto is requested while a dependency is missing", async () => {
    const originalDeps = appModule.getDependencyStatus;
    appModule.getDependencyStatus = () => ({ ok: false, missing: ["jq"] });
    try {
      const { response, payload } = await postJson(server, "/run-auto", {});

      expect(response.status).toBe(500);
      expect(payload.ok).toBe(false);
      expect(payload.error).toBe("Missing required command(s): jq");
    } finally {
      appModule.getDependencyStatus = originalDeps;
    }
  });

  test("returns 500 when POST /ack's script execution rejects", async () => {
    const originalRun = appModule.runViewPrsScript;
    appModule.runViewPrsScript = async () => {
      throw { error: new Error("ack script exploded"), stdout: "", stderr: "" };
    };
    try {
      const { response, payload } = await postJson(server, "/ack", {
        repo: "owner/repo",
        ack: "501",
      });

      expect(response.status).toBe(500);
      expect(payload.ok).toBe(false);
      expect(String(payload.error || "")).toContain("ack script exploded");
    } finally {
      appModule.runViewPrsScript = originalRun;
    }
  });

  test("refreshes each acknowledged PR when POST /ack includes an ack (non-checkbox) operation", async () => {
    const { response, payload } = await postJson(server, "/ack", {
      repo: "owner/repo",
      ack: "501",
    });

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload.refreshedPrs).toContain("501");
    expect(payload.refreshErrors).toEqual([]);
  });

  test("returns 500 when POST /merged/request-more is requested while a dependency is missing", async () => {
    const originalDeps = appModule.getDependencyStatus;
    appModule.getDependencyStatus = () => ({ ok: false, missing: ["gh"] });
    try {
      const { response, payload } = await postJson(server, "/merged/request-more", {
        repo: "owner/repo",
        count: 10,
      });

      expect(response.status).toBe(500);
      expect(payload.ok).toBe(false);
      expect(payload.error).toBe("Missing required command(s): gh");
    } finally {
      appModule.getDependencyStatus = originalDeps;
    }
  });

  test("lists scanned/missing candidates when POST /merged/request-more succeeds", async () => {
    const originalBash = appModule.runViewPrsBashCommand;
    appModule.runViewPrsBashCommand = async () => ({
      stdout: JSON.stringify([
        { number: 601, mergedAt: "2026-01-01T00:00:00Z" },
        { number: 602, mergedAt: "2026-01-02T00:00:00Z" },
      ]),
      stderr: "",
    });
    try {
      const { response, payload } = await postJson(server, "/merged/request-more", {
        repo: "owner/repo",
        count: 2,
      });

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.scannedCandidates).toBe(2);
      expect(payload.missingCandidates).toEqual(
        expect.arrayContaining(["601", "602"]),
      );
      expect(payload.refreshedPrs).toEqual(
        expect.arrayContaining(["601", "602"]),
      );
    } finally {
      appModule.runViewPrsBashCommand = originalBash;
    }
  });

  test("returns 500 when POST /merged/request-more's candidate lookup rejects", async () => {
    const originalBash = appModule.runViewPrsBashCommand;
    appModule.runViewPrsBashCommand = async () => {
      throw new Error("gh call failed");
    };
    try {
      const { response, payload } = await postJson(server, "/merged/request-more", {
        repo: "owner/repo",
        count: 2,
      });

      expect(response.status).toBe(500);
      expect(payload.ok).toBe(false);
      expect(String(payload.error || "")).toContain("gh call failed");
    } finally {
      appModule.runViewPrsBashCommand = originalBash;
    }
  });

  test("returns a repo's labels when GET /labels succeeds", async () => {
    const originalBash = appModule.runViewPrsBashCommand;
    appModule.runViewPrsBashCommand = async () => ({
      stdout: JSON.stringify([
        { name: "bug", color: "ff0000" },
        { name: "frontend", color: "00ff00" },
      ]),
      stderr: "",
    });
    try {
      const { response, payload } = await requestJson(
        server,
        "/labels?repo=owner/repo",
      );

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.labels).toEqual([
        { name: "bug", color: "ff0000" },
        { name: "frontend", color: "00ff00" },
      ]);
    } finally {
      appModule.runViewPrsBashCommand = originalBash;
    }
  });

  test("returns 500 when GET /labels's gh call rejects", async () => {
    const originalBash = appModule.runViewPrsBashCommand;
    appModule.runViewPrsBashCommand = async () => {
      throw new Error("gh label list failed");
    };
    try {
      const { response, payload } = await requestJson(
        server,
        "/labels?repo=owner/repo",
      );

      expect(response.status).toBe(500);
      expect(payload.ok).toBe(false);
      expect(String(payload.error || "")).toContain("gh label list failed");
    } finally {
      appModule.runViewPrsBashCommand = originalBash;
    }
  });

  test("returns 400 when GET /labels receives an invalid repo", async () => {
    const { response, payload } = await requestJson(
      server,
      "/labels?repo=owner/repo/extra",
    );

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
    expect(payload.error).toContain("Invalid repo");
  });

  test("returns 400 when POST /labels/apply receives an invalid repo", async () => {
    const { response, payload } = await postJson(server, "/labels/apply", {
      repo: "owner/repo/extra",
      label: "bug",
      prNumbers: "701",
    });

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
    expect(payload.error).toContain("Invalid repo");
  });

  test("returns 400 when POST /labels/apply is missing a label", async () => {
    const { response, payload } = await postJson(server, "/labels/apply", {
      repo: "owner/repo",
      prNumbers: "701",
    });

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
    expect(payload.error).toBe("Label is required");
  });

  test("returns 400 when POST /labels/apply is missing PR numbers", async () => {
    const { response, payload } = await postJson(server, "/labels/apply", {
      repo: "owner/repo",
      label: "bug",
    });

    expect(response.status).toBe(400);
    expect(payload.ok).toBe(false);
    expect(payload.error).toContain('"prNumbers"');
  });

  test("returns 500 when POST /labels/apply is requested while a dependency is missing", async () => {
    const originalDeps = appModule.getDependencyStatus;
    appModule.getDependencyStatus = () => ({ ok: false, missing: ["gh"] });
    try {
      const { response, payload } = await postJson(server, "/labels/apply", {
        repo: "owner/repo",
        label: "bug",
        prNumbers: "701",
      });

      expect(response.status).toBe(500);
      expect(payload.ok).toBe(false);
      expect(payload.error).toBe("Missing required command(s): gh");
    } finally {
      appModule.getDependencyStatus = originalDeps;
    }
  });

  test("applies a label and reports it could not patch stored state for a PR with no matching stored row", async () => {
    const originalBash = appModule.runViewPrsBashCommand;
    appModule.runViewPrsBashCommand = async () => ({ stdout: "[]", stderr: "" });
    try {
      const { response, payload } = await postJson(server, "/labels/apply", {
        repo: "owner/repo",
        label: "bug",
        prNumbers: "701",
      });

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.appliedPrs).toEqual(["701"]);
      expect(payload.applyErrors).toEqual([]);
      // No stored PR entry for 701 exists in this test's data file, so the
      // label-state patch step can't find a row to update - covers that
      // "found nothing to patch" branch distinctly from a `gh` failure.
      expect(payload.refreshErrors).toEqual([
        { prNumber: "701", error: "No matching stored PR entry to update" },
      ]);
    } finally {
      appModule.runViewPrsBashCommand = originalBash;
    }
  });

  test("patches the stored PR entry's labels when POST /labels/apply succeeds and a matching stored row exists", async () => {
    const dataFilePath = appModule.viewPrsDataFile;
    const dataFileExisted = fs.existsSync(dataFilePath);
    const originalDataRaw = dataFileExisted
      ? fs.readFileSync(dataFilePath, "utf8")
      : "";
    const originalBash = appModule.runViewPrsBashCommand;

    fs.mkdirSync(path.dirname(dataFilePath), { recursive: true });
    fs.writeFileSync(
      dataFilePath,
      JSON.stringify({
        byPrNumber: {
          703: { repo: "owner/repo", data: { number: 703, labels: [] } },
        },
        lastRun: null,
      }),
      "utf8",
    );
    appModule.runViewPrsBashCommand = async (bashArgs) => {
      const command = String(bashArgs?.[1] || "");
      if (command.includes("gh pr view")) {
        return { stdout: JSON.stringify(["bug"]), stderr: "" };
      }
      return { stdout: "", stderr: "" };
    };

    try {
      const { response, payload } = await postJson(server, "/labels/apply", {
        repo: "owner/repo",
        label: "bug",
        prNumbers: "703",
      });

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.appliedPrs).toEqual(["703"]);
      expect(payload.refreshErrors).toEqual([]);

      const updated = JSON.parse(fs.readFileSync(dataFilePath, "utf8"));
      expect(updated.byPrNumber["703"].data.labels).toEqual(["bug"]);
    } finally {
      appModule.runViewPrsBashCommand = originalBash;
      if (dataFileExisted) {
        fs.writeFileSync(dataFilePath, originalDataRaw, "utf8");
      } else {
        fs.rmSync(dataFilePath, { force: true });
      }
    }
  });

  test("POST /labels/apply still patches the stored labels past a PR-data lock left by a killed script run (over a minute old), and leaves it", async () => {
    const dataFilePath = appModule.viewPrsDataFile;
    const lockDir = dataFilePath.replace(/\.json$/, ".lock");
    const dataFileExisted = fs.existsSync(dataFilePath);
    const originalDataRaw = dataFileExisted ? fs.readFileSync(dataFilePath, "utf8") : "";
    const originalBash = appModule.runViewPrsBashCommand;

    fs.mkdirSync(path.dirname(dataFilePath), { recursive: true });
    fs.writeFileSync(
      dataFilePath,
      JSON.stringify({ byPrNumber: { 704: { repo: "owner/repo", data: { number: 704, labels: [] } } }, lastRun: null }),
      "utf8",
    );
    fs.mkdirSync(lockDir, { recursive: true });
    const old = new Date(Date.now() - 5 * 60 * 1000);
    fs.utimesSync(lockDir, old, old);
    appModule.runViewPrsBashCommand = async (bashArgs) =>
      String(bashArgs?.[1] || "").includes("gh pr view")
        ? { stdout: JSON.stringify(["bug"]), stderr: "" }
        : { stdout: "", stderr: "" };

    try {
      const { response, payload } = await postJson(server, "/labels/apply", { repo: "owner/repo", label: "bug", prNumbers: "704" });

      expect(response.status).toBe(200);
      expect(payload.refreshErrors).toEqual([]);
      expect(JSON.parse(fs.readFileSync(dataFilePath, "utf8")).byPrNumber["704"].data.labels).toEqual(["bug"]);
      // Not this patch's to remove: the script recovers it.
      expect(fs.existsSync(lockDir)).toBe(true);
    } finally {
      appModule.runViewPrsBashCommand = originalBash;
      fs.rmSync(lockDir, { recursive: true, force: true });
      if (dataFileExisted) {
        fs.writeFileSync(dataFilePath, originalDataRaw, "utf8");
      } else {
        fs.rmSync(dataFilePath, { force: true });
      }
    }
  });

  test("collects a refresh error without failing the whole request when POST /labels/apply's post-apply label lookup fails", async () => {
    const dataFilePath = appModule.viewPrsDataFile;
    const dataFileExisted = fs.existsSync(dataFilePath);
    const originalDataRaw = dataFileExisted
      ? fs.readFileSync(dataFilePath, "utf8")
      : "";
    const originalBash = appModule.runViewPrsBashCommand;

    fs.mkdirSync(path.dirname(dataFilePath), { recursive: true });
    fs.writeFileSync(
      dataFilePath,
      JSON.stringify({
        byPrNumber: {
          704: { repo: "owner/repo", data: { number: 704, labels: [] } },
        },
        lastRun: null,
      }),
      "utf8",
    );
    appModule.runViewPrsBashCommand = async (bashArgs) => {
      const command = String(bashArgs?.[1] || "");
      if (command.includes("gh pr view")) {
        throw new Error("gh pr view failed");
      }
      return { stdout: "", stderr: "" };
    };

    try {
      const { response, payload } = await postJson(server, "/labels/apply", {
        repo: "owner/repo",
        label: "bug",
        prNumbers: "704",
      });

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.appliedPrs).toEqual(["704"]);
      expect(payload.refreshErrors).toEqual([
        { prNumber: "704", error: "gh pr view failed" },
      ]);
    } finally {
      appModule.runViewPrsBashCommand = originalBash;
      if (dataFileExisted) {
        fs.writeFileSync(dataFilePath, originalDataRaw, "utf8");
      } else {
        fs.rmSync(dataFilePath, { force: true });
      }
    }
  });

  test("collects a per-PR error without failing the whole request when POST /labels/apply's gh call fails for one PR", async () => {
    const originalBash = appModule.runViewPrsBashCommand;
    appModule.runViewPrsBashCommand = async (bashArgs) => {
      const command = String(bashArgs?.[1] || "");
      if (command.includes("gh pr edit")) {
        throw new Error("gh pr edit failed");
      }
      return { stdout: "[]", stderr: "" };
    };
    try {
      const { response, payload } = await postJson(server, "/labels/apply", {
        repo: "owner/repo",
        label: "bug",
        prNumbers: "702",
      });

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.appliedPrs).toEqual([]);
      expect(payload.applyErrors).toEqual([
        { prNumber: "702", error: "gh pr edit failed" },
      ]);
    } finally {
      appModule.runViewPrsBashCommand = originalBash;
    }
  });

  describe("emitDataChanged (activity popover - other tabs learn about data changes over SSE)", () => {
    // These 4 routes are the ones that write to the stored PR data file
    // outside the 3 already-SSE-instrumented scheduler jobs (see
    // REACT_MIGRATION_PLAN.md) - audited directly against the route bodies
    // before wiring anything, not assumed. Each test below captures calls
    // via the same module.exports.X override pattern already used
    // elsewhere in this file for runViewPrsScript/runViewPrsBashCommand,
    // reusing whatever mocks each route already needs to succeed.
    let originalEmitDataChanged;
    let dataChangedCallCount;

    beforeEach(() => {
      originalEmitDataChanged = appModule.emitDataChanged;
      dataChangedCallCount = 0;
      appModule.emitDataChanged = () => {
        dataChangedCallCount += 1;
        return null;
      };
    });

    afterEach(() => {
      appModule.emitDataChanged = originalEmitDataChanged;
    });

    test("POST /run emits data-changed on a successful run", async () => {
      const { response, payload } = await postJson(server, "/run", {
        repo: "owner/repo",
      });

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(dataChangedCallCount).toBe(1);
    });

    test("POST /ack emits data-changed for a real ack (non-checkbox) operation that actually refreshed a PR", async () => {
      const { response, payload } = await postJson(server, "/ack", {
        repo: "owner/repo",
        ack: "501",
      });

      expect(response.status).toBe(200);
      expect(payload.refreshedPrs).toContain("501");
      expect(dataChangedCallCount).toBe(1);
    });

    test("POST /ack does NOT emit data-changed for a checkbox-only (flagged/inReview) operation", async () => {
      const { response, payload } = await postJson(server, "/ack", {
        repo: "owner/repo",
        flagged: "501",
      });

      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(dataChangedCallCount).toBe(0);
    });

    test("POST /labels/apply emits data-changed when a matching stored row is actually patched", async () => {
      const dataFilePath = appModule.viewPrsDataFile;
      const dataFileExisted = fs.existsSync(dataFilePath);
      const originalDataRaw = dataFileExisted
        ? fs.readFileSync(dataFilePath, "utf8")
        : "";
      const originalBash = appModule.runViewPrsBashCommand;

      fs.mkdirSync(path.dirname(dataFilePath), { recursive: true });
      fs.writeFileSync(
        dataFilePath,
        JSON.stringify({
          byPrNumber: {
            704: { repo: "owner/repo", data: { number: 704, labels: [] } },
          },
          lastRun: null,
        }),
        "utf8",
      );
      appModule.runViewPrsBashCommand = async (bashArgs) => {
        const command = String(bashArgs?.[1] || "");
        if (command.includes("gh pr view")) {
          return { stdout: JSON.stringify(["bug"]), stderr: "" };
        }
        return { stdout: "", stderr: "" };
      };

      try {
        const { response, payload } = await postJson(server, "/labels/apply", {
          repo: "owner/repo",
          label: "bug",
          prNumbers: "704",
        });

        expect(response.status).toBe(200);
        expect(payload.appliedPrs).toEqual(["704"]);
        expect(dataChangedCallCount).toBe(1);
      } finally {
        appModule.runViewPrsBashCommand = originalBash;
        if (dataFileExisted) {
          fs.writeFileSync(dataFilePath, originalDataRaw, "utf8");
        } else {
          fs.rmSync(dataFilePath, { force: true });
        }
      }
    });

    test("POST /labels/apply does NOT emit data-changed when there is no matching stored row to patch", async () => {
      const dataFilePath = appModule.viewPrsDataFile;
      const dataFileExisted = fs.existsSync(dataFilePath);
      const originalDataRaw = dataFileExisted
        ? fs.readFileSync(dataFilePath, "utf8")
        : "";
      const originalBash = appModule.runViewPrsBashCommand;

      fs.mkdirSync(path.dirname(dataFilePath), { recursive: true });
      fs.writeFileSync(dataFilePath, JSON.stringify({ byPrNumber: {}, lastRun: null }), "utf8");
      appModule.runViewPrsBashCommand = async () => ({ stdout: "[]", stderr: "" });

      try {
        const { response, payload } = await postJson(server, "/labels/apply", {
          repo: "owner/repo",
          label: "bug",
          prNumbers: "705",
        });

        expect(response.status).toBe(200);
        // The GitHub-side apply (gh pr edit) still succeeds - appliedPrs
        // reflects that, not whether the local patch found a row. The
        // subsequent patchStoredPrLabels finds no matching stored "705"
        // entry (byPrNumber is empty here), so refreshedPrs - the thing
        // emitDataChangedSafe is actually gated on - stays empty and
        // nothing was written to the data file.
        expect(payload.appliedPrs).toEqual(["705"]);
        expect(payload.refreshErrors).toEqual([
          { prNumber: "705", error: "No matching stored PR entry to update" },
        ]);
        expect(dataChangedCallCount).toBe(0);
      } finally {
        appModule.runViewPrsBashCommand = originalBash;
        if (dataFileExisted) {
          fs.writeFileSync(dataFilePath, originalDataRaw, "utf8");
        } else {
          fs.rmSync(dataFilePath, { force: true });
        }
      }
    });

    test("POST /merged/request-more emits data-changed when it actually refreshes candidates", async () => {
      const originalBash = appModule.runViewPrsBashCommand;
      appModule.runViewPrsBashCommand = async () => ({
        stdout: JSON.stringify([{ number: 603, mergedAt: "2026-01-03T00:00:00Z" }]),
        stderr: "",
      });

      try {
        const { response, payload } = await postJson(server, "/merged/request-more", {
          repo: "owner/repo",
          count: 1,
        });

        expect(response.status).toBe(200);
        expect(payload.refreshedPrs).toEqual(expect.arrayContaining(["603"]));
        expect(dataChangedCallCount).toBe(1);
      } finally {
        appModule.runViewPrsBashCommand = originalBash;
      }
    });

    test("POST /merged/request-more does NOT emit data-changed when there are no missing candidates to refresh", async () => {
      const originalBash = appModule.runViewPrsBashCommand;
      appModule.runViewPrsBashCommand = async () => ({ stdout: "[]", stderr: "" });

      try {
        const { response, payload } = await postJson(server, "/merged/request-more", {
          repo: "owner/repo",
          count: 1,
        });

        expect(response.status).toBe(200);
        expect(payload.refreshedPrs).toEqual([]);
        expect(dataChangedCallCount).toBe(0);
      } finally {
        appModule.runViewPrsBashCommand = originalBash;
      }
    });
  });

  describe("reserveGhSlots/releaseGhSlots (manual routes count against the dispatcher's gh-process budget)", () => {
    // Regression test for a real gap: these two functions (view-prs-
    // dispatcher-helpers.js) were fully built and unit-tested in isolation,
    // but no mutation route actually called them - the dispatcher's budget
    // was never actually aware of concurrent manual work despite app.js's
    // own comment claiming otherwise. Spies on the real
    // appModule.dispatcherHelpers methods (not a full override - other
    // code paths, like runDispatcherTick, still need the real object's
    // other methods) to confirm each route reserves exactly once and
    // releases exactly once, in balance, regardless of success or failure.
    let reserveSpy;
    let releaseSpy;

    beforeEach(() => {
      reserveSpy = jest.spyOn(appModule.dispatcherHelpers, "reserveGhSlots");
      releaseSpy = jest.spyOn(appModule.dispatcherHelpers, "releaseGhSlots");
    });

    afterEach(() => {
      reserveSpy.mockRestore();
      releaseSpy.mockRestore();
    });

    test("POST /run reserves and releases a slot around the script invocation", async () => {
      const { response } = await postJson(server, "/run", { repo: "owner/repo" });

      expect(response.status).toBe(200);
      expect(reserveSpy).toHaveBeenCalledTimes(1);
      expect(releaseSpy).toHaveBeenCalledTimes(1);
    });

    test("POST /quick-check reserves and releases a slot even when the check itself is skipped", async () => {
      appModule.viewPrsSchedulerState.isQuickCheckInProgress = true;
      appModule.viewPrsSchedulerState.quickCheckInProgressRepos = new Set(
        appModule.getViewPrsAutoRefreshRepos(),
      );
      try {
        const { response } = await postJson(server, "/quick-check", {});

        expect(response.status).toBe(409);
        expect(reserveSpy).toHaveBeenCalledTimes(1);
        expect(releaseSpy).toHaveBeenCalledTimes(1);
      } finally {
        appModule.viewPrsSchedulerState.isQuickCheckInProgress = false;
        appModule.viewPrsSchedulerState.quickCheckInProgressRepos = new Set();
      }
    });

    test("POST /ack reserves and releases a slot, including for a checkbox-only operation", async () => {
      const { response } = await postJson(server, "/ack", {
        repo: "owner/repo",
        flagged: "501",
      });

      expect(response.status).toBe(200);
      expect(reserveSpy).toHaveBeenCalledTimes(1);
      expect(releaseSpy).toHaveBeenCalledTimes(1);
    });

    test("POST /labels/apply reserves and releases a slot even when the apply itself fails", async () => {
      const originalBash = appModule.runViewPrsBashCommand;
      appModule.runViewPrsBashCommand = async () => {
        throw new Error("gh rate limited");
      };

      try {
        const { response } = await postJson(server, "/labels/apply", {
          repo: "owner/repo",
          label: "bug",
          prNumbers: "704",
        });

        expect(response.status).toBe(200);
        expect(reserveSpy).toHaveBeenCalledTimes(1);
        expect(releaseSpy).toHaveBeenCalledTimes(1);
      } finally {
        appModule.runViewPrsBashCommand = originalBash;
      }
    });

    test("POST /run-auto (fire-and-forget) reserves immediately and releases once the background refresh settles", async () => {
      const { response } = await postJson(server, "/run-auto", {});

      expect(response.status).toBe(202);
      expect(reserveSpy).toHaveBeenCalledTimes(1);
      // The actual refresh is fire-and-forget - give its mocked (near-
      // instant) promise a tick to settle before asserting the release.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(releaseSpy).toHaveBeenCalledTimes(1);
    });

    test("POST /run-auto reserves more than the default 1 slot - it's the one manual route that fans out across repos in parallel", async () => {
      await postJson(server, "/run-auto", {});
      await new Promise((resolve) => setTimeout(resolve, 50));

      // Matches the dispatcher's own autoRefresh entry cost (4) - see
      // runAutoGhReservationCost in app.js - not the flat 1 every other
      // manual route reserves.
      expect(reserveSpy).toHaveBeenCalledWith(4);
      expect(releaseSpy).toHaveBeenCalledWith(4);
    });
  });
});
