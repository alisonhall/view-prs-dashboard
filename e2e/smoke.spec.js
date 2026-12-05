const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");
const os = require("os");

// Vite's dev server transforms each ES module on-demand per request rather
// than serving a pre-bundled file, so the very first page load (React,
// ReactDOM, and dozens of helper/component files, all cold) can take
// meaningfully longer on a slow/shared CI runner than on a warm local dev
// machine - confirmed via a CI trace showing the /view-prs/data fetch
// itself succeeding in 41ms with valid PR data, zero console/page errors,
// yet the table still not painted 15s later. Give CI runs a more generous
// budget; keep local runs fast-failing at the original value.
const PR_TABLE_READY_TIMEOUT_MS = process.env.CI ? 45_000 : 15_000;

// Test selectors - how this file finds elements, so the tests keep passing
// through UI redesigns that change markup and class names (they check
// behaviour, not structure):
//   1. By role and accessible name: getByRole("button", { name: "Save other notes" }).
//      For form fields, getByLabel(...) - but for a <select> wrapped in its
//      <label>, getByRole("combobox", { name }): getByLabel matches the
//      label's raw text, which includes every option. Pass exact: true -
//      names otherwise match case-insensitive substrings ("Allow..." is
//      inside "Do not allow...").
//   2. By visible text or placeholder, when an element has no useful role.
//   3. data-testid only when nothing semantic fits - e.g. a button whose
//      visible name changes while it works ("Quick check" -> "Checking...").
//   Never by CSS class, element id, DOM structure or xpath, except inside a
//   named helper below (one place to change if that markup changes).
// When a UI change needs a new hook, add an accessible name to the component
// (it helps assistive tech too) rather than a class or id.
// Hidden elements: getByRole skips them unless includeHidden: true; getByLabel,
// getByText and getByTitle find them anyway. Use includeHidden where the
// element can be collapsed or in an inactive tab when the test looks for it.
// Note accessible names are computed for hidden elements here, but not by
// Testing Library in jest.

// The PR tables live in the "Pull requests" region (#pr-sections). Their
// sections start collapsed, so rows are often hidden - hence includeHidden
// for "has the table rendered yet?", matching the old
// waitForSelector(..., { state: "attached" }).
const prTables = (page) => page.getByRole("region", { name: "Pull requests", exact: true });
const waitForPrTable = (page) =>
  prTables(page)
    .getByRole("row", { includeHidden: true })
    .first()
    .waitFor({ state: "attached", timeout: PR_TABLE_READY_TIMEOUT_MS });
// The <summary> that opens a multi-select filter dropdown, given its list
// (a named group). <summary> has no standard role, so this one helper holds
// the structural lookup - the place to change if the dropdown markup does.
const filterDropdownSummary = (list) => list.locator("xpath=ancestor::details[1]/summary");
// The filter bar above the PR table (a region named "Filters").
const filterBar = (page) => page.getByRole("region", { name: "Filters", exact: true });
// Opens the filter bar's controls: closed in a fresh browser, and then as
// it was left (so still open after a reload).
const openFilterBar = async (page) => {
  const toggle = filterBar(page).getByRole("button", { name: /^Filters/ });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
};
// One of the filter bar's lists ("Labels", "Authors"...), by name.
const filterBarList = (page, name) => filterBar(page).getByRole("group", { name, exact: true, includeHidden: true });
// The Authors view's Author picker: a text box that narrows its list.
const authorPicker = (page) => page.getByRole("combobox", { name: "Author", exact: true });
// The picker's options, opening its list if it isn't.
const authorOptions = async (page) => {
  const picker = authorPicker(page);
  if ((await picker.getAttribute("aria-expanded")) !== "true") await picker.click();
  return page.getByRole("listbox", { name: "Author", exact: true }).getByRole("option");
};
// Picks an author by display name, typing it to narrow the list (after
// clearing the box: typing what it already says changes nothing).
const pickAuthor = async (page, name) => {
  await authorPicker(page).fill("");
  await authorPicker(page).fill(name);
  await page
    .getByRole("listbox", { name: "Author", exact: true })
    .getByRole("option", { name: new RegExp(`^${name}( |$)`) })
    .click();
  await expect(authorPicker(page)).toHaveValue(name);
};
// The filter bar's chips, one per applied filter (a group only while any is).
const filterChips = (page) => filterBar(page).getByRole("group", { name: "Applied table filters", exact: true });
// The header's two drawers (modal dialogs): Tools, for things to do, and
// Settings, for choices kept.
const settingsDrawer = (page) => page.getByRole("dialog", { name: "Settings", exact: true });
const toolsDrawer = (page) => page.getByRole("dialog", { name: "Tools", exact: true });
const TOOLS_SECTIONS = ["Run & check", "Backfill", "Export", "Action log"];
// Opens the drawer a section is in (if it isn't open) at that section (its
// nav tab's name, e.g. "Run & check") and returns it; "Script options"
// opens Run & check with its "Options for Run script" unfolded. It covers
// the page: close it before using the table.
const openSettings = async (page, section = "Run & check") => {
  if (section === "Script options") {
    const drawer = await openSettings(page, "Run & check");
    const options = drawer.locator("details", { has: page.getByText("Options for Run script", { exact: true }) });
    if (!(await options.evaluate((element) => element.open))) {
      await options.getByText("Options for Run script", { exact: true }).click();
    }
    return drawer;
  }
  const isTools = TOOLS_SECTIONS.includes(section);
  const drawer = isTools ? toolsDrawer(page) : settingsDrawer(page);
  if (!(await drawer.isVisible())) {
    const other = isTools ? settingsDrawer(page) : toolsDrawer(page);
    if (await other.isVisible()) {
      await other.getByRole("button", { name: /^Close (settings|tools)$/ }).click();
    }
    await page.getByRole("banner").getByRole("button", { name: isTools ? "Tools" : "Settings", exact: true }).click();
  }
  await drawer.getByRole("tab", { name: section, exact: true }).click();
  return drawer;
};
// Closes whichever drawer is open.
const closeSettings = async (page) => {
  const drawer = (await toolsDrawer(page).isVisible()) ? toolsDrawer(page) : settingsDrawer(page);
  await drawer.getByRole("button", { name: /^Close (settings|tools)$/ }).click();
  await expect(drawer).toHaveCount(0);
};
// A PR section (a <details> named by its title, e.g. "Open PRs").
const prSection = (page, title) =>
  prTables(page).getByRole("group", { name: title, exact: true, includeHidden: true });
// A PR row's busy icon, shown only while that PR is refreshing (it's named
// for screen readers; each rendered copy of the row has one).
const prBusyIcon = (page, prNumber) =>
  prTables(page).getByRole("img", { name: `PR #${prNumber} update in progress`, exact: true, includeHidden: true });
// Opens the first rendered copy of a row's More menu and returns the menu.
const openRowMenu = async (page, prNumber) => {
  await prTables(page).getByRole("button", { name: `More actions for PR #${prNumber}`, exact: true }).first().click();
  return page.getByRole("menu", { name: `More actions for PR #${prNumber}`, exact: true });
};
// A section's own <summary> (its header), which opens and closes it.
// <summary> has no standard role, so like filterDropdownSummary this
// helper holds the structural lookup.
const prSectionSummary = (section) => section.locator("xpath=./summary");
// PR N's summary toggle (the row chevron) in either state ("Show summary
// for PR #N" / "Hide summary for PR #N"), so a locator still matches after
// a click.
const summaryToggleFor = (scope, prNumber) =>
  scope.getByRole("button", { name: new RegExp(`^(Show|Hide) summary for PR #${prNumber}$`) });
const prNumberFromLabel = (label) => String(label || "").match(/#(\d+)$/)[1];
// The first visible "Show summary" toggle, pinned to its PR.
const firstSummaryToggle = async (page) => {
  const label = await prTables(page)
    .getByRole("button", { name: /^Show summary for PR #\d+$/ })
    .first()
    .getAttribute("aria-label");
  return summaryToggleFor(prTables(page), prNumberFromLabel(label)).first();
};
// The detail pane, docked beside the tables (the e2e window is wide): named
// "PR details" while empty, else by the PR's title.
const detailPane = (page) => prTables(page).getByRole("complementary");
// The pane's tab whose name starts with `name` (labels carry counts, e.g.
// "Conversations 2 open").
const paneTab = (page, name) => detailPane(page).getByRole("tab", { name: new RegExp(`^${name}`) });
// Shows the first visible row in the detail pane (its summary's "Show
// details"), on `tab` (Overview, Activity, Conversations, Notes), checking
// it opens. Returns the PR number.
const openFirstRowInPane = async (page, tab = "Overview") => {
  const summaryToggle = await firstSummaryToggle(page);
  const prNumber = prNumberFromLabel(await summaryToggle.getAttribute("aria-label"));
  await summaryToggle.click();
  await expect(summaryToggle).toHaveAttribute("aria-expanded", "true");
  await prTables(page).getByRole("button", { name: `Show details for PR #${prNumber}`, exact: true }).first().click();
  await expect(detailPane(page).getByRole("tablist", { name: `PR #${prNumber} details`, exact: true })).toBeVisible();
  await paneTab(page, tab).click();
  await expect(paneTab(page, tab)).toHaveAttribute("aria-selected", "true");
  return prNumber;
};
// Opens one of the Notes tab's fields for editing: its "Edit <name>"
// button, or "Add <name>" while it's empty.
const editNotesField = async (notesSection, name) => {
  await notesSection.getByRole("button", { name: new RegExp(`^(Edit|Add) ${name}$`) }).click();
};

// Test-only bridge removal (see WINDOW_BRIDGE_ELIMINATION_PLAN.md): makes a
// real "new data" poll, so the auto-render-blocking tests no longer fake a
// deferred poll through window.setPendingAutoRenderPayload. Rewrites the
// e2e server's data file (playwright.config.js exports its temp dir in
// VIEW_PRS_E2E_TEMP_DIR) with a marker field in one PR's `data`. The poll
// only queues PRs whose content changed (the per-PR manifest), so touching
// the mtime alone isn't enough; nothing renders the marker. The server is
// shared by every test, so the original bytes are put back after the test
// (afterEach below), pass or fail. Pages under test open with ?dataPollMs=
// so the poll runs within a second, not 30 s.
const pendingServerDataRestores = [];
const changeServerData = async (page) => {
  const readVersion = async () => (await (await page.request.get("/view-prs/data-meta")).json()).dataVersion;
  // Only ever the e2e run's own temp copy - never real state.
  const tempDir = path.resolve(String(process.env.VIEW_PRS_E2E_TEMP_DIR || ""));
  if (!process.env.VIEW_PRS_E2E_TEMP_DIR || !tempDir.startsWith(path.resolve(os.tmpdir()) + path.sep)) {
    throw new Error(`changeServerData: VIEW_PRS_E2E_TEMP_DIR must be a temp dir, got "${process.env.VIEW_PRS_E2E_TEMP_DIR}"`);
  }
  const dataFile = path.join(tempDir, "check-open-pr-updates.data.json");
  const original = fs.readFileSync(dataFile, "utf8");
  pendingServerDataRestores.push(() => fs.writeFileSync(dataFile, original));
  const data = JSON.parse(original);
  // PR #3, under its repo key once a script run has migrated the file
  // (rows are keyed repo#number), else its bare number.
  const key = Object.keys(data.byPrNumber).find((candidate) => candidate === "3" || candidate.endsWith("#3"));
  data.byPrNumber[key].data = { ...data.byPrNumber[key].data, e2eDataChangeMarker: Date.now() };
  const before = await readVersion();
  fs.writeFileSync(dataFile, JSON.stringify(data, null, 2));
  expect(await readVersion()).not.toBe(before);
};
test.afterEach(() => {
  while (pendingServerDataRestores.length) pendingServerDataRestores.pop()();
});

/**
 * Real-browser smoke tests for the hybrid vanilla/React PR table.
 *
 * These exist to catch the class of bug jsdom cannot see: broken static
 * asset paths (404s), missing charset handling (mojibake), and anything
 * that only shows up once a real browser actually loads and paints the
 * page. They intentionally do not re-test interaction logic already
 * covered by the jsdom suite in `src/ui/integration-tests` - keep this
 * file small.
 */

// Waits for the view-filter save triggered by the action just before the
// call to finish. Since this suite's webServer is one long-lived process
// shared by every test (see playwright.config.js's isolation comment), a
// test that ends before its own PUT lands can silently change what a
// *later*, unrelated test sees on its own fresh page load.
//
// Window-bridge elimination Phase 6 (see WINDOW_BRIDGE_ELIMINATION_PLAN.md):
// this used to call window.persistViewFilterOptionOverrides to force the save;
// that bridge is gone, so it now waits for the app's real save instead.
// FilterStateProvider's 150ms debounced effect is the only trigger. A bare
// "wait for *a* PUT" listener is unreliable: the effect also re-saves once
// after the mount-time restore, so such a listener can match that earlier
// write. Instead: (1) wait 200ms on a timer *inside the page*. Page timers
// fire in due order, so the debounce (due 150ms after the action, which was
// already dispatched) has fired by then, even on a lagging page. (2) Then wait
// until no /view-prs/user-defaults request is in flight and none has
// started or finished for USER_DEFAULTS_QUIET_MS. That covers the gap
// between a save's GET and its PUT (see FilterStateProvider's
// persistViewFilterOptions).
//
// In-flight requests are tracked as a Set of Request objects, cleared whenever
// the main frame navigates: a request the old document had in flight when a
// test reloads (e.g. the restore's own save) is cancelled with the document,
// and Playwright reports neither requestfinished nor requestfailed for it - a
// plain counter stayed stuck above zero and the wait never ended.
const USER_DEFAULTS_QUIET_MS = 100;
const userDefaultsTrackers = new WeakMap();
const trackUserDefaultsRequests = (page) => {
  const tracker = { inFlight: new Set(), lastActivityAt: 0 };
  const isUserDefaults = (request) => new URL(request.url()).pathname === "/view-prs/user-defaults";
  const onDone = (request) => {
    if (!tracker.inFlight.delete(request)) return;
    tracker.lastActivityAt = Date.now();
  };
  page.on("request", (request) => {
    if (!isUserDefaults(request)) return;
    tracker.inFlight.add(request);
    tracker.lastActivityAt = Date.now();
  });
  page.on("requestfinished", onDone);
  page.on("requestfailed", onDone);
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) return;
    tracker.inFlight.clear();
    tracker.lastActivityAt = Date.now();
  });
  userDefaultsTrackers.set(page, tracker);
};
const waitForFilterPersist = async (page) => {
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
  const tracker = userDefaultsTrackers.get(page);
  await expect
    .poll(() => tracker.inFlight.size === 0 && Date.now() - tracker.lastActivityAt >= USER_DEFAULTS_QUIET_MS, {
      intervals: [25],
    })
    .toBe(true);
};

// "Apply existing GitHub label to selected PR(s)" (the admin dropdown, not
// the payload-derived #label-list filter - see that field's own test
// comment further down) is the one feature in this whole suite with no
// fixture/isolation story: refreshAvailableRepoLabels() (index.page.js)
// hits GET /view-prs/labels, which shells out to the real `gh label list`
// CLI (src/server/app.js's listRepoLabels) against whatever repo is
// configured - there is no GH_TOKEN or network access to github.com in
// CI, so every real run 500s. That 500 is otherwise harmless (the vanilla
// code already treats it as best-effort and leaves the dropdown showing
// "Couldn't load labels - try Reload labels"), but this suite's own
// collectPageErrors() below asserts zero failed requests/console errors
// per test, so left unmocked, EVERY test failed this exact way once the
// suite got far enough to stop hanging - not a React timing bug, a
// missing fixture for a genuinely external dependency. Stub it here,
// suite-wide, the same way playwright.config.js's isolatedEnv keeps every
// other feature off real external/production state.
const mockRepoLabelsRoute = (page) =>
  page.route("**/view-prs/labels?*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, repo: "octocat/hello-world", labels: [] }),
    }),
  );

const collectPageErrors = (page) => {
  const consoleErrors = [];
  const failedRequests = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));
  page.on("response", (res) => {
    if (res.status() >= 400) failedRequests.push(`${res.status()} ${res.url()}`);
  });
  return { consoleErrors, failedRequests };
};

test.beforeEach(async ({ page }) => {
  trackUserDefaultsRequests(page);
  await mockRepoLabelsRoute(page);
});

test("the app header names the repo, switches views and says when the data was updated (the quick checks are in Tools)", async ({ page }) => {
  const { consoleErrors } = collectPageErrors(page);
  await page.goto("/");
  await waitForPrTable(page);

  const header = page.getByRole("banner");
  await expect(header.getByRole("heading", { level: 1, name: "View PR Updates" })).toBeVisible();
  await expect(header).toContainText("octocat/hello-world");
  // The fixture's last run is long past.
  await expect(header.getByText(/^Updated \d+d ago$/)).toBeVisible();
  await expect(header.getByRole("button", { name: /quick check/i })).toHaveCount(0);

  const views = header.getByRole("tablist", { name: "Views" });
  await expect(views.getByRole("tab", { name: "Pull requests" })).toHaveAttribute("aria-selected", "true");
  await views.getByRole("tab", { name: "Review stats" }).click();
  await expect(page.getByRole("tabpanel", { name: "Review stats" })).toBeVisible();
  await expect(page.getByRole("tabpanel", { name: "Pull requests", includeHidden: true })).toBeHidden();
  await views.getByRole("tab", { name: "Pull requests" }).click();
  await expect(prTables(page)).toBeVisible();
  // Nothing unsaved: no auto-update-paused banner.
  await expect(page.getByRole("status", { name: "Auto update paused", exact: true })).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});

test("at phone width the Settings sections are one row that scrolls sideways, leaving the drawer to the section", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto("/");
  await openSettings(page, "Sources");
  const nav = settingsDrawer(page).getByRole("tablist", { name: "Settings sections", exact: true });
  const firstTab = nav.getByRole("tab", { name: "Sources", exact: true });
  const lastTab = nav.getByRole("tab", { name: "Appearance", exact: true });

  // One row: the nav is about one tab high (stacked, they took over 300px).
  const navBox = await nav.boundingBox();
  const tabBox = await firstTab.boundingBox();
  expect(navBox.height).toBeLessThan(tabBox.height * 1.5);
  // Each tab keeps its label on one line (squeezed, they'd wrap), so the
  // row is wider than the drawer and scrolls inside it, not the page.
  const labelLines = await nav.getByRole("tab").evaluateAll((elements) =>
    elements.map((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getClientRects().length;
    }),
  );
  expect(labelLines.length).toBeGreaterThan(1);
  expect(labelLines).toEqual(labelLines.map(() => 1));
  expect(await nav.evaluate((element) => element.closest(".settings-nav").scrollWidth > element.closest(".settings-nav").clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);

  // End moves to the last section, which scrolls into view.
  await firstTab.focus();
  await page.keyboard.press("End");
  await expect(lastTab).toHaveAttribute("aria-selected", "true");
  await expect(lastTab).toBeInViewport();
  await expect(settingsDrawer(page).getByRole("group", { name: "Theme", exact: true })).toBeVisible();
});

test("at phone width the activity popover stays in the window, under its button", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto("/");
  const activityButton = page.getByRole("banner").getByRole("button", { name: /^Activity/ });
  await activityButton.click();
  const activityPanel = page.getByRole("dialog", { name: "Activity", exact: true });
  await expect(activityPanel).toBeInViewport({ ratio: 1 });
  const buttonBox = await activityButton.boundingBox();
  expect((await activityPanel.boundingBox()).y).toBeGreaterThanOrEqual(buttonBox.y + buttonBox.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

test("the activity popover stays open, where it is in the window, while its content or the page scrolls; a click outside closes it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("banner").getByRole("button", { name: /^Activity/ }).click();
  const activityPanel = page.getByRole("dialog", { name: "Activity", exact: true });
  const content = activityPanel.locator(".activity-popover-content");
  // Idle, it's too short to scroll: made long, as a busy one gets.
  await content.evaluate((element) => {
    const filler = document.createElement("div");
    filler.style.height = "1200px";
    element.append(filler);
  });

  const contentBox = await content.boundingBox();
  await page.mouse.move(contentBox.x + contentBox.width / 2, contentBox.y + contentBox.height / 2);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => content.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(activityPanel).toBeVisible();

  // The page scrolling leaves it open, and where it was in the window.
  const panelTop = (await activityPanel.boundingBox()).y;
  await page.mouse.move(100, 450);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(activityPanel).toBeVisible();
  expect((await activityPanel.boundingBox()).y).toBe(panelTop);

  // A click outside it closes it.
  await page.mouse.click(100, 450);
  await expect(activityPanel).toBeHidden();
});

test("tabbing out of the activity popover closes it, so Settings opens alone and Esc goes back to Settings; Esc in it closes it", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);
  const activityButton = page.getByRole("banner").getByRole("button", { name: /^Activity/ });
  await activityButton.click();
  const activityPanel = page.getByRole("dialog", { name: "Activity", exact: true });
  await expect(activityPanel).toBeFocused();

  // Its close button, then out to the header's next control.
  const settingsButton = page.getByRole("banner").getByRole("button", { name: "Settings", exact: true });
  for (let i = 0; i < 30 && !(await settingsButton.evaluate((element) => element === document.activeElement)); i += 1) {
    await page.keyboard.press("Tab");
  }
  await expect(settingsButton).toBeFocused();
  await expect(activityPanel).toBeHidden();

  await page.keyboard.press("Enter");
  await expect(settingsDrawer(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settingsDrawer(page)).toHaveCount(0);
  await expect(settingsButton).toBeFocused();

  // Esc in the popover closes it, back to its button.
  await activityButton.click();
  await expect(activityPanel).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(activityPanel).toBeHidden();
  await expect(activityButton).toBeFocused();
});

test("the Tools and Settings drawers open from the header, switch sections, and close with Esc back to their buttons", async ({ page }) => {
  const { consoleErrors } = collectPageErrors(page);
  await page.goto("/");
  await waitForPrTable(page);

  // Tools: things to do, starting at Run & check, with Run script's options folded.
  const toolsButton = page.getByRole("banner").getByRole("button", { name: "Tools", exact: true });
  await toolsButton.click();
  const tools = toolsDrawer(page);
  await expect(tools).toBeVisible();
  await expect(tools.getByRole("tab", { name: "Run & check", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(tools.getByRole("button", { name: "Run script", exact: true })).toBeVisible();
  await expect(tools.getByRole("region", { name: "Status message", exact: true })).toBeVisible();
  await expect(tools.getByLabel("Repo (owner/name)", { exact: true })).toBeHidden();
  await tools.getByText("Options for Run script", { exact: true }).click();
  await expect(tools.getByLabel("Repo (owner/name)", { exact: true })).toBeVisible();
  await expect(tools.getByText("The repo Run script fetches PRs from.", { exact: false })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tools).toHaveCount(0);
  await expect(toolsButton).toBeFocused();

  // Settings: choices kept, starting at Sources, its sections grouped.
  const settingsButton = page.getByRole("banner").getByRole("button", { name: "Settings", exact: true });
  await settingsButton.click();
  const drawer = settingsDrawer(page);
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("tab", { name: "Sources", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(drawer.getByText("Rules", { exact: true })).toBeVisible();
  await expect(drawer.getByRole("tab", { name: "Run & check" })).toHaveCount(0);

  // ↓ moves to the next section, past a group heading; End to the last.
  await drawer.getByRole("tab", { name: "Local clones", exact: true }).click();
  await page.keyboard.press("ArrowDown");
  await expect(drawer.getByRole("tab", { name: "Attention rules", exact: true })).toHaveAttribute("aria-selected", "true");
  // Each option says what it does, as its description.
  await expect(drawer.getByLabel("NO_ACTIVITY handling", { exact: true })).toHaveAccessibleDescription(/no activity on yet/);
  await expect(drawer.getByLabel("Mark CHANGED draft PRs as attention", { exact: true })).toHaveAccessibleDescription(
    "Draft PRs need attention when CHANGED, as open ones do.",
  );
  await page.keyboard.press("End");
  await expect(drawer.getByRole("tab", { name: "Appearance", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(drawer.getByRole("group", { name: "Theme", exact: true })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(settingsButton).toBeFocused();

  // Its close button is on top of the page's fixed controls (the activity
  // drawer's toggle sits in the same corner).
  await settingsButton.click();
  await closeSettings(page);
  expect(consoleErrors).toEqual([]);
});

test("page loads, PR table renders, and no requests or console calls fail", async ({ page }) => {
  const { consoleErrors, failedRequests } = collectPageErrors(page);

  await page.goto("/");
  await waitForPrTable(page);

  const rowCount = await prTables(page).getByRole("row", { includeHidden: true }).count();
  expect(rowCount).toBeGreaterThan(0);

  // The filter bar's count shouldn't be stuck on its "Loading…"
  // placeholder once the data has loaded.
  await expect(page.locator(".filter-bar-count")).not.toHaveText("Loading…");

  expect(failedRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("non-ASCII glyphs render correctly (charset regression guard)", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);

  // A missing <meta charset="utf-8"> makes the browser guess the page's
  // encoding, turning multi-byte UTF-8 glyphs (the CSS dropdown-arrow
  // content, activity icons) into mojibake. Assert the actual charset the
  // browser resolved, rather than any specific glyph, since glyph shape
  // also depends on font availability in the runner.
  const charset = await page.evaluate(() => document.characterSet);
  expect(charset.toUpperCase()).toBe("UTF-8");
});

test("In review toggle, row summary, and showing a PR in the detail pane work", async ({ page }) => {
  const { consoleErrors } = collectPageErrors(page);

  await page.goto("/");
  await waitForPrTable(page);

  // In review is in the row's More menu, worded for what choosing it does.
  // Every section open, so PR #1's row stays in view as it moves between
  // them.
  await prTables(page)
    .locator("details")
    .evaluateAll((sections) => sections.forEach((section) => (section.open = true)));
  const moreButton = prTables(page)
    .getByRole("button", { name: "More actions for PR #1", exact: true })
    .filter({ visible: true })
    .first();
  const inReviewItem = page.getByRole("menu").getByRole("menuitem", { name: /^(Mark in review|Remove from in review)$/ });
  const toggleInReview = async () => {
    await moreButton.click();
    const wasInReview = (await inReviewItem.textContent()).includes("Remove from in review");
    // The server's ack runs the update script, which can take a few seconds.
    await Promise.all([page.waitForResponse("**/view-prs/ack", { timeout: PR_TABLE_READY_TIMEOUT_MS }), inReviewItem.click()]);
    await moreButton.click();
    await expect(inReviewItem).toHaveText(wasInReview ? "Mark in review" : "Remove from in review");
    await page.keyboard.press("Escape");
  };
  // There and back, so the server state the other tests share is as it was.
  await toggleInReview();
  await toggleInReview();

  const prNumber = await openFirstRowInPane(page);
  const summaryRow = prTables(page).getByRole("row", { name: `Summary for PR #${prNumber}`, exact: true }).first();
  await expect(summaryRow.getByRole("heading", { name: "Latest activity" })).toBeVisible();
  // Indented under the title (`.pr-table td:first-child` used to win).
  await expect(summaryRow.getByRole("cell")).toHaveCSS("padding-left", "48px");
  await expect(detailPane(page).getByRole("group", { name: "Review", exact: true })).toBeVisible();

  expect(consoleErrors).toEqual([]);
});

test("the detail pane docks beside the table, follows ↑/↓ in the table, and Esc clears it", async ({ page }) => {
  const { consoleErrors } = collectPageErrors(page);
  await page.goto("/");
  await waitForPrTable(page);

  const pane = detailPane(page);
  await expect(pane).toHaveAccessibleName("PR details");
  await expect(pane).toContainText("No PR selected");
  // Docked to the right of the tables, which keep every column.
  const paneBox = await pane.boundingBox();
  const firstTable = prTables(page).getByRole("table").first();
  const tableBox = await firstTable.boundingBox();
  expect(paneBox.x).toBeGreaterThanOrEqual(tableBox.x + tableBox.width);
  for (const name of ["Author", "Size", "Activity", "Actions"]) {
    await expect(firstTable.getByRole("columnheader", { name, exact: true })).toBeVisible();
  }

  // ↓ from a row's link selects that row; ↓ again moves to the next one.
  const table = prTables(page).getByRole("table").first();
  const links = table.getByRole("link", { name: /^#\d+ opens GitHub in a new tab$/ });
  const firstNumber = (await links.first().textContent()).slice(1);
  await links.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(pane.getByRole("tablist", { name: `PR #${firstNumber} details`, exact: true })).toBeVisible();
  if ((await links.count()) > 1) {
    const secondNumber = (await links.nth(1).textContent()).slice(1);
    await page.keyboard.press("ArrowDown");
    await expect(pane.getByRole("tablist", { name: `PR #${secondNumber} details`, exact: true })).toBeVisible();
    await expect(links.nth(1)).toBeFocused();
  }

  await page.keyboard.press("Escape");
  await expect(pane).toHaveAccessibleName("PR details");

  // The pane's own close hides it, returning focus to the PR's row (its
  // visible copy); the Detail pane button shows it hidden.
  await links.first().focus();
  await page.keyboard.press("ArrowDown");
  await pane.getByRole("button", { name: "Close details", exact: true }).click();
  await expect(pane).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Detail pane", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(links.first()).toBeFocused();
  expect(consoleErrors).toEqual([]);
});

test("the docked detail pane stays in view while the page scrolls", async ({ page }) => {
  // Short enough that the open sections scroll the page.
  await page.setViewportSize({ width: 1440, height: 500 });
  await page.goto("/");
  await waitForPrTable(page);
  await prTables(page)
    .locator("details")
    .evaluateAll((sections) => sections.forEach((section) => (section.open = true)));
  await openFirstRowInPane(page);

  const pane = detailPane(page);
  // Partway down: at the very end it rightly moves up with the tables' end.
  await page.evaluate(() => window.scrollTo(0, 400));
  expect(await page.evaluate(() => window.scrollY)).toBe(400);
  // Stuck near the top of the window, not scrolled away with the table.
  const box = await pane.boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeLessThan(40);
});

test("at the end of the list the docked detail pane shrinks instead of its header going above the window", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto("/");
  await waitForPrTable(page);
  await prTables(page)
    .locator("details")
    .evaluateAll((sections) => sections.forEach((section) => (section.open = true)));
  await openFirstRowInPane(page);

  const pane = detailPane(page);
  await page.evaluate(() => window.scrollTo(0, 400));
  const stuckTop = (await pane.boundingBox()).y;
  const fullHeight = (await pane.boundingBox()).height;
  // Mid-list there's no limit, so scrolling writes nothing (and never on
  // the workspace, which would restyle every row).
  const roomSet = () =>
    page.evaluate(() =>
      [".pr-workspace", ".pr-pane"].map((selector) => document.querySelector(selector).style.getPropertyValue("--pr-pane-room")),
    );
  expect(await roomSet()).toEqual(["", ""]);

  // There's page below the list, so a full-height pane would be pushed up.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(async () => Math.round((await pane.boundingBox()).y)).toBe(Math.round(stuckTop));
  await expect(pane.getByRole("button", { name: "Close details", exact: true })).toBeInViewport({ ratio: 1 });
  const box = await pane.boundingBox();
  expect(box.height).toBeLessThan(fullHeight);
  // It ends with the list.
  const listBottom = await page.evaluate(() => document.querySelector(".pr-workspace-list").getBoundingClientRect().bottom);
  expect(Math.abs(box.y + box.height - listBottom)).toBeLessThanOrEqual(1);

  // Back up the page, it's full height again.
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect.poll(async () => (await pane.boundingBox()).height).toBe(fullHeight);
  expect(await roomSet()).toEqual(["", ""]);
});

test("a list a little shorter than the window still keeps the docked pane's header in the window at its end", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await waitForPrTable(page);
  await openFirstRowInPane(page);
  const pane = detailPane(page);
  // Enough in the pane to fill its full height, whatever the PR.
  await pane.evaluate((element) => {
    const spacer = document.createElement("div");
    spacer.style.height = "3000px";
    element.append(spacer);
  });

  // Make the window just taller than the list: taller than the pane, which
  // stops short of the window's top and bottom.
  const listHeight = await page.evaluate(() => document.querySelector(".pr-workspace-list").getBoundingClientRect().height);
  await page.setViewportSize({ width: 1440, height: Math.ceil(listHeight) + 8 });
  await expect.poll(() => page.evaluate(() => document.querySelector(".pr-workspace-list").getBoundingClientRect().height)).toBe(listHeight);
  const paneHeight = (await pane.boundingBox()).height;
  expect(paneHeight).toBeLessThan(listHeight);

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(pane.getByRole("button", { name: "Close details", exact: true })).toBeInViewport({ ratio: 1 });
  const box = await pane.boundingBox();
  const stickyTop = await pane.evaluate((element) => parseFloat(getComputedStyle(element).top));
  expect(Math.round(box.y)).toBe(Math.round(stickyTop));
});

test("an open section's header stays at the top while its rows scroll by", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 400 });
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("button", { name: "Detail pane", exact: true }).click();
  await prTables(page)
    .locator("details")
    .evaluateAll((sections) => sections.forEach((section) => (section.open = true)));

  // Scroll so the Open PRs section's top is above the window but its rows
  // are still in it.
  const section = prSection(page, "Open PRs");
  const header = prSectionSummary(section);
  await page.evaluate(() => {
    const target = document.querySelector('[data-pr-section="open"]');
    window.scrollTo(0, target.getBoundingClientRect().top + window.scrollY + 40);
  });
  const sectionBox = await section.boundingBox();
  expect(sectionBox.y).toBeLessThan(0);
  expect(sectionBox.y + sectionBox.height).toBeGreaterThan(100);
  // Its header is pinned at the top of the window, and the table's column
  // headers just below it.
  const headerBox = await header.boundingBox();
  expect(Math.round(headerBox.y)).toBe(0);
  await expect(header).toBeInViewport();
  const columnHeader = section.getByRole("columnheader", { name: "Pull request", exact: true });
  const columnBox = await columnHeader.boundingBox();
  expect(Math.abs(columnBox.y - (headerBox.y + headerBox.height))).toBeLessThanOrEqual(1);
});

test("the pane's Previous PR scrolls the row into view below the stuck headers", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 400 });
  await page.goto("/");
  await waitForPrTable(page);
  await prTables(page)
    .locator("details")
    .evaluateAll((sections) => sections.forEach((section) => (section.open = true)));
  const prNumber = await openFirstRowInPane(page);
  await detailPane(page).getByRole("button", { name: "Next PR", exact: true }).click();

  // Scroll so the first PR's row sits under its section's stuck headers.
  const row = prTables(page).locator(`tr.pr-row[data-pr-number="${prNumber}"]`).first();
  await row.evaluate((element) => window.scrollTo(0, element.getBoundingClientRect().top + window.scrollY - 10));
  await detailPane(page).getByRole("button", { name: "Previous PR", exact: true }).click();

  const section = row.locator("xpath=ancestor::details[1]");
  const columnHeader = section.getByRole("columnheader", { name: "Pull request", exact: true });
  await expect
    .poll(async () => (await row.boundingBox()).y - ((await columnHeader.boundingBox()).y + (await columnHeader.boundingBox()).height))
    .toBeGreaterThanOrEqual(0);
});

// Removes Settings choices (keys) from user-defaults.json (shared by
// every test), keeping the other settings.
const clearSavedSettings = async (request, keys) => {
  const { overrides = {} } = await (await request.get("/view-prs/user-defaults")).json();
  keys.forEach((key) => delete overrides[key]);
  await request.put("/view-prs/user-defaults", { data: overrides });
};
const clearSavedTheme = (request) => clearSavedSettings(request, ["theme"]);

test("Settings › Appearance: Dark is applied and kept after the browser is closed", async ({ page }) => {
  // Starts from no saved theme, and leaves none even if a check fails, so
  // a retry and the later tests start on Light.
  await clearSavedTheme(page.request);
  try {
    await page.goto("/");
    await waitForPrTable(page);
    const html = page.locator("html");
    await expect(html).toHaveAttribute("data-theme", "light");

    const drawer = await openSettings(page, "Appearance");
    const saved = page.waitForResponse((response) => response.url().includes("/view-prs/user-defaults") && response.request().method() === "PUT");
    await drawer.getByRole("radio", { name: "Dark", exact: true }).check();
    await saved;
    await expect(html).toHaveAttribute("data-theme", "dark");
    // The colours come from the dark tokens.
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(22, 27, 34)");

    // The browser copy sets it before the page renders...
    await page.reload();
    await expect(html).toHaveAttribute("data-theme", "dark");
    // ...and with that copy gone (a fresh browser), user-defaults.json still has it.
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await waitForPrTable(page);
    await expect(html).toHaveAttribute("data-theme", "dark");
    await expect((await openSettings(page, "Appearance")).getByRole("radio", { name: "Dark", exact: true })).toBeChecked();
  } finally {
    await clearSavedTheme(page.request);
  }
});

test("Settings › Appearance: a hidden section and a section's open-on-load choice are kept after a reload", async ({ page }) => {
  // Starts from no saved choices, and leaves none even if a check fails.
  await clearSavedSettings(page.request, ["prSections"]);
  try {
    await page.goto("/");
    await waitForPrTable(page);
    await expect(prSection(page, "Flagged")).toHaveCount(1);
    await expect(prSection(page, "Open PRs")).not.toHaveAttribute("open", "");

    const drawer = await openSettings(page, "Appearance");
    const savedHidden = page.waitForResponse((response) => response.url().includes("/view-prs/user-defaults") && response.request().method() === "PUT");
    await drawer.getByRole("checkbox", { name: "Show Flagged", exact: true }).uncheck();
    await savedHidden;
    await expect(prSection(page, "Flagged")).toHaveCount(0);
    const savedOpen = page.waitForResponse((response) => response.url().includes("/view-prs/user-defaults") && response.request().method() === "PUT");
    await drawer.getByRole("checkbox", { name: "Open Open PRs when the page loads", exact: true }).check();
    await savedOpen;

    await page.reload();
    await waitForPrTable(page);
    await expect(prSection(page, "Open PRs")).toHaveAttribute("open", "");
    await expect(prSection(page, "Flagged")).toHaveCount(0);
    const { overrides } = await (await page.request.get("/view-prs/user-defaults")).json();
    expect(overrides.prSections).toEqual({ flagged: { hidden: true }, open: { open: true } });
  } finally {
    await clearSavedSettings(page.request, ["prSections"]);
  }
});

test("Settings › Appearance: sections are listed by kind under headings, and a section moved among its kind stays moved after a reload", async ({ page }) => {
  await clearSavedSettings(page.request, ["prSectionOrder", "prSections"]);
  try {
    await page.goto("/");
    await waitForPrTable(page);
    const list = page.locator(".pr-workspace-list");
    const order = () => list.locator("[data-pr-section], h2").evaluateAll((elements) => elements.map((element) => element.getAttribute("data-pr-section") || element.textContent));
    await expect.poll(order).toEqual([
      "Smart groups",
      "flagged",
      "in-review",
      "needs-attention",
      "mine",
      "assigned-to-me",
      "review-requested",
      "interacted",
      "By status",
      "open",
      "draft",
      "closed",
      "merged",
    ]);

    const drawer = await openSettings(page, "Appearance");
    await expect(drawer.getByRole("button", { name: "Move Open PRs up", exact: true })).toBeDisabled();
    const saved = page.waitForResponse((response) => response.url().includes("/view-prs/user-defaults") && response.request().method() === "PUT");
    const moveMergedUp = drawer.getByRole("button", { name: "Move Latest Merged PRs up", exact: true });
    await moveMergedUp.click();
    await saved;
    // Its row moved, and the button keeps focus for another move.
    await expect(moveMergedUp).toBeFocused();
    await expect.poll(async () => (await order()).slice(-4)).toEqual(["open", "draft", "merged", "closed"]);

    await page.reload();
    await waitForPrTable(page);
    await expect.poll(async () => (await order()).slice(-5)).toEqual(["By status", "open", "draft", "merged", "closed"]);
    const { overrides } = await (await page.request.get("/view-prs/user-defaults")).json();
    expect(overrides.prSectionOrder.slice(-4)).toEqual(["open", "draft", "merged", "closed"]);
  } finally {
    await clearSavedSettings(page.request, ["prSectionOrder", "prSections"]);
  }
});

test("Settings › Appearance: a custom section is made, a PR is put in it from its More actions, both are kept after a reload, and deleting it takes the PR out", async ({ page }) => {
  const settingKeys = ["customSections", "prSections", "prSectionOrder"];
  // Takes any PRs out of sections a failed run left, then their settings.
  const cleanUp = async () => {
    const { overrides = {} } = await (await page.request.get("/view-prs/user-defaults")).json();
    for (const section of overrides.customSections || []) {
      await page.request.delete("/view-prs/custom-section-prs", { data: { sectionId: section.id } });
    }
    await clearSavedSettings(page.request, settingKeys);
  };
  await cleanUp();
  try {
    await page.goto("/");
    await waitForPrTable(page);
    const savedSettings = () =>
      page.waitForResponse((response) => response.url().includes("/view-prs/user-defaults") && response.request().method() === "PUT");

    const drawer = await openSettings(page, "Appearance");
    const form = drawer.getByRole("form", { name: "New custom section", exact: true });
    await form.getByRole("textbox", { name: "New section's name", exact: true }).fill("Release blockers");
    await form.getByRole("combobox", { name: "Icon", exact: true }).selectOption({ label: "Flag" });
    await form.getByRole("combobox", { name: "Colour", exact: true }).selectOption({ label: "Red" });
    const added = savedSettings();
    await form.getByRole("button", { name: "Add section", exact: true }).click();
    await added;
    await expect(drawer.getByRole("rowheader", { name: "Release blockers", exact: true })).toBeVisible();
    await closeSettings(page);

    const section = prSection(page, "Release blockers");
    await expect(section).toHaveAttribute("open", "");
    await expect(section).toContainText("No PRs in this section.");
    await expect(section.locator(".pr-section-icon")).toHaveAttribute("data-tone", "danger");

    // PR #1's rows are in closed sections until opened.
    await prTables(page)
      .getByRole("checkbox", { name: "Select PR #1", exact: true, includeHidden: true })
      .evaluateAll((checkboxes) => checkboxes.forEach((checkbox) => (checkbox.closest("details").open = true)));
    const saved = page.waitForResponse((response) => response.url().includes("/view-prs/custom-section-prs") && response.request().method() === "POST");
    await (await openRowMenu(page, 1)).getByRole("menuitem", { name: "Add to Release blockers", exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(section.getByRole("checkbox", { name: "Select PR #1", exact: true })).toBeVisible();

    await page.reload();
    await waitForPrTable(page);
    await expect(section.getByRole("checkbox", { name: "Select PR #1", exact: true })).toBeVisible();
    await expect((await openRowMenu(page, 1)).getByRole("menuitem", { name: "Remove from Release blockers", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");

    const settings = await openSettings(page, "Appearance");
    page.once("dialog", (dialog) => dialog.accept());
    const cleared = page.waitForResponse((response) => response.url().includes("/view-prs/custom-section-prs") && response.request().method() === "DELETE");
    await settings.getByRole("button", { name: "Delete Release blockers", exact: true }).click();
    await cleared;
    await expect(section).toHaveCount(0);
    const { customSectionsByRepo } = await (await page.request.get("/view-prs/data")).json();
    expect(customSectionsByRepo).toEqual({});
  } finally {
    await cleanUp();
  }
});

test("Settings › Appearance: a smart group's icon and colour are changed, kept after a reload, and put back", async ({ page }) => {
  await clearSavedSettings(page.request, ["prSections"]);
  try {
    await page.goto("/");
    await waitForPrTable(page);
    const flaggedIcon = prSection(page, "Flagged").locator(".pr-section-icon");
    await expect(flaggedIcon).toHaveAttribute("data-tone", "danger");

    const drawer = await openSettings(page, "Appearance");
    await drawer.getByText("Icons and colours of the smart groups", { exact: true }).click();
    const look = drawer.getByRole("group", { name: "Flagged's icon and colour", exact: true });
    const saved = page.waitForResponse((response) => response.url().includes("/view-prs/user-defaults") && response.request().method() === "PUT");
    await look.getByRole("combobox", { name: "Colour", exact: true }).selectOption({ label: "Purple" });
    await saved;
    await expect(flaggedIcon).toHaveAttribute("data-tone", "done");

    await page.reload();
    await waitForPrTable(page);
    await expect(flaggedIcon).toHaveAttribute("data-tone", "done");
    const { overrides } = await (await page.request.get("/view-prs/user-defaults")).json();
    expect(overrides.prSections).toEqual({ flagged: { tone: "done" } });

    const settings = await openSettings(page, "Appearance");
    await settings.getByText("Icons and colours of the smart groups", { exact: true }).click();
    await settings.getByRole("group", { name: "Flagged's icon and colour", exact: true }).getByRole("button", { name: "Use the default", exact: true }).click();
    await expect(flaggedIcon).toHaveAttribute("data-tone", "danger");
  } finally {
    await clearSavedSettings(page.request, ["prSections"]);
  }
});

test("the detail pane's Description tab shows the PR's description, rendered from Markdown, with its GitHub images and videos", async ({ page }) => {
  // The server would ask gh; here its answers are given: the description,
  // and its attachments (a 1x1 PNG).
  const asset = "https://github.com/user-attachments/assets/af1d5a16-8556-4bd3-8d5b-079f77f86d33";
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const attachments = [];
  await page.route("**/view-prs/attachment?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    attachments.push([params.get("url"), params.get("repo"), params.get("prNumber")]);
    return route.fulfill({ status: 200, contentType: "image/png", body: png });
  });
  const asked = [];
  await page.route("**/view-prs/pr-description?*", (route) => {
    asked.push(new URL(route.request().url()).searchParams.get("prNumber"));
    return route.fulfill({
      json: { ok: true, source: "fresh", body: `## Why\n\nFixes **the flaky test**.\n\n- one\n- two\n\n![screenshot](${asset})\n\n${asset}`, fetchedAt: "2026-11-13T00:00:00Z" },
    });
  });
  await page.goto("/");
  await waitForPrTable(page);
  const openSection = prSection(page, "Open PRs");
  if (!(await openSection.evaluate((el) => el.open))) {
    await openSection.getByText("Open PRs", { exact: true }).click();
  }
  await summaryToggleFor(openSection, 2).click();
  await openSection.getByRole("button", { name: "Show details for PR #2", exact: true }).click();
  expect(asked).toEqual([]);

  await paneTab(page, "Description").click();
  const pane = detailPane(page);
  await expect(pane.getByRole("heading", { name: "Why", exact: true })).toBeVisible();
  await expect(pane.getByText("the flaky test", { exact: true })).toBeVisible();
  await expect(pane.getByRole("listitem")).toHaveText(["one", "two"]);
  expect(asked).toEqual(["2"]);
  // The image comes through the server, for this PR, and shows.
  const image = pane.getByRole("img", { name: "screenshot", exact: true });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((element) => element.complete && element.naturalWidth)).toBe(1);
  // The bare link alone on its line is a video player.
  await expect(pane.locator("video.md-video")).toHaveAttribute("src", /\/view-prs\/attachment\?url=https%3A%2F%2Fgithub\.com%2Fuser-attachments/);
  // The fixture's PR #2 is octocat/hello-world's.
  expect(attachments[0]).toEqual([asset, "octocat/hello-world", "2"]);
});

test("Settings › Local clones finds and saves a repo's clone and how to check out its PRs; each PR with a local branch shows how far behind it is, with Check out and Open in editor", async ({ page }) => {
  // A real clone of the fixture's repo, for the server's git checks.
  const { execFileSync } = require("child_process");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-clone-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=E2E", "-c", "user.email=e2e@example.com", ...args], { cwd: root, encoding: "utf8" });
  git("init", "-q");
  git("remote", "add", "origin", "https://github.com/octocat/hello-world.git");
  git("commit", "--allow-empty", "-q", "-m", "base");
  // What the server finds of each PR's branch would come from the PRs'
  // head commits, which the fixture doesn't have: given here - not checked
  // out until Check out. Nothing is really checked out, nor the editor
  // opened.
  let checkedOut = false;
  await page.route("**/view-prs/local-branches", async (route) => {
    const json = await (await route.fetch()).json();
    json.prs = {
      "octocat/hello-world#2": { branch: "feature/two", oid: "abc1234def", ...(checkedOut ? { worktreePath: root } : {}), ahead: 0, behind: 2, exact: true },
    };
    return route.fulfill({ json });
  });
  const checkouts = [];
  await page.route("**/view-prs/local-branches/checkout", (route) => {
    checkouts.push(route.request().postDataJSON());
    checkedOut = true;
    return route.fulfill({ json: { ok: true, branch: "feature/two", worktreePath: root, how: "command", output: "" } });
  });
  const opened = [];
  await page.route("**/view-prs/open-folder", (route) => {
    opened.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  try {
    await page.goto("/");
    await waitForPrTable(page);

    const drawer = await openSettings(page, "Local clones");
    const field = drawer.getByLabel("octocat/hello-world", { exact: true });
    await field.fill(path.join(root, "missing"));
    await drawer.getByRole("button", { name: "Save the clone's folder for octocat/hello-world" }).click();
    await expect(drawer.getByRole("alert")).toContainText("No such folder");
    // Found in a folder, and saved from there.
    await drawer.getByLabel("Find clones in a folder", { exact: true }).fill(root);
    await drawer.getByRole("button", { name: "Find", exact: true }).click();
    await drawer.getByRole("button", { name: `Use ${root} for octocat/hello-world` }).click();
    await expect(drawer.getByText("1 branch, 1 worktree", { exact: true })).toBeVisible();
    await expect(field).toHaveValue(root);
    // Its PRs checked out with the user's own command.
    await drawer.getByText("Check out PRs with git", { exact: true }).click();
    await drawer.getByLabel("Checkout command", { exact: true }).fill("my-checkout {branch}");
    await drawer.getByLabel("Variables", { exact: true }).fill("MY_SETTING=1");
    await drawer.getByRole("button", { name: "Save how to check out octocat/hello-world's PRs" }).click();
    await expect(drawer.getByText("my-checkout {branch}", { exact: true })).toBeVisible();
    const saved = await (await page.request.get("/view-prs/local-repos")).json();
    expect(saved.repos["octocat/hello-world"].checkout).toEqual({ command: "my-checkout {branch}", env: { MY_SETTING: "1" } });
    await closeSettings(page);

    const openSection = prSection(page, "Open PRs");
    if (!(await openSection.evaluate((el) => el.open))) {
      await openSection.getByText("Open PRs", { exact: true }).click();
    }
    await expect(openSection.getByText("Local · 2 behind", { exact: true })).toHaveCount(1);
    await summaryToggleFor(openSection, 2).click();
    await openSection.getByRole("button", { name: "Show details for PR #2", exact: true }).click();
    const pane = detailPane(page);
    await expect(pane.getByText(/On this computer:/)).toContainText("feature/two · 2 behind · not checked out");
    await expect(pane.getByRole("button", { name: "Check out", exact: true })).toHaveAttribute(
      "title",
      // A local branch the clone has: git checks it out as it is, not the repo's command.
      "A worktree for your branch feature/two as it is (2 behind), with git - the PR's newer commits aren't fetched",
    );
    await pane.getByRole("button", { name: "Check out", exact: true }).click();
    await expect(pane.getByText(/On this computer:/)).toContainText(`feature/two · 2 behind in ${root}`);
    expect(checkouts).toEqual([{ repo: "octocat/hello-world", number: "2" }]);
    await expect(pane.getByRole("button", { name: "Check out", exact: true })).toHaveCount(0);
    await pane.getByRole("button", { name: "Open in editor", exact: true }).click();
    await expect.poll(() => opened).toEqual([{ repo: "octocat/hello-world", path: root, with: "editor" }]);
    await pane.getByRole("button", { name: "Open a terminal here", exact: true }).click();
    await expect.poll(() => opened.map((body) => body.with)).toEqual(["editor", "terminal"]);
  } finally {
    await page.request.delete("/view-prs/local-repos", { data: { repo: "octocat/hello-world" } });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Settings › Background updates: a repo's check interval and priority boost are saved to user-defaults.json", async ({ page }) => {
  await clearSavedSettings(page.request, ["schedulerRepoConfig"]);
  try {
    const { repos } = await (await page.request.get("/view-prs/dispatcher/settings")).json();
    expect(repos.length).toBeGreaterThan(0);
    const [repo] = repos;

    await page.goto("/");
    await waitForPrTable(page);
    const drawer = await openSettings(page, "Background updates");
    const group = drawer.getByRole("group", { name: new RegExp(`^${repo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) });
    await expect(group.getByRole("textbox", { name: "Quick check every", exact: true })).toHaveAttribute("placeholder", "5");

    await group.getByRole("textbox", { name: "Quick check every", exact: true }).fill("2");
    await group.getByRole("textbox", { name: "Priority boost", exact: true }).fill("3");
    await expect(group).toContainText("Priorities with the boost: Quick check 8, Full refresh 6, Merged/closed drain 4");
    await expect
      .poll(async () => (await (await page.request.get("/view-prs/user-defaults")).json()).overrides?.schedulerRepoConfig)
      .toEqual({ [repo]: { quickCheckIntervalMs: 120000, priority: 3 } });

    // A value that would be rejected is flagged, and not saved.
    await group.getByRole("textbox", { name: "Full refresh every", exact: true }).fill("0");
    await expect(group.getByRole("textbox", { name: "Full refresh every", exact: true })).toHaveAttribute("aria-invalid", "true");
    await expect(group).toContainText("At least 1 minute.");

    await page.reload();
    const reopened = await openSettings(page, "Background updates");
    const reopenedGroup = reopened.getByRole("group", { name: new RegExp(`^${repo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) });
    await expect(reopenedGroup.getByRole("textbox", { name: "Quick check every", exact: true })).toHaveValue("2");
    await expect(reopenedGroup.getByRole("textbox", { name: "Full refresh every", exact: true })).toHaveValue("");

    await reopenedGroup.getByRole("button", { name: `Restore defaults for ${repo}`, exact: true }).click();
    await expect
      .poll(async () => (await (await page.request.get("/view-prs/user-defaults")).json()).overrides?.schedulerRepoConfig)
      .toBeUndefined();
  } finally {
    await clearSavedSettings(page.request, ["schedulerRepoConfig"]);
  }
});

test("Settings › Appearance: a hidden section never shows while the page loads, even when the saved choices are slow", async ({ page }) => {
  const { overrides = {} } = await (await page.request.get("/view-prs/user-defaults")).json();
  await page.request.put("/view-prs/user-defaults", { data: { ...overrides, prSections: { flagged: { hidden: true } } } });
  try {
    // Records whether the Flagged section is ever on the page.
    await page.addInitScript(() => {
      window.__flaggedSeen = false;
      new MutationObserver(() => {
        if (document.querySelector('[data-pr-section="flagged"]')) window.__flaggedSeen = true;
      }).observe(document, { childList: true, subtree: true });
    });
    // user-defaults.json is read only once `release` is called.
    let release = () => {};
    const routeSlowDefaults = () => {
      const held = new Promise((resolve) => {
        release = resolve;
      });
      return page.route("**/view-prs/user-defaults", async (route) => {
        if (route.request().method() === "GET") await held;
        await route.continue();
      });
    };

    // A fresh browser: no copy, so the table waits for the saved choices.
    await routeSlowDefaults();
    await page.goto("/");
    await page.waitForTimeout(1000);
    await expect(prTables(page).locator("[data-pr-section]")).toHaveCount(0);
    release();
    await waitForPrTable(page);
    await expect(prSection(page, "Open PRs")).toHaveCount(1);
    expect(await page.evaluate(() => window.__flaggedSeen)).toBe(false);

    // Now with the browser copy, the table draws without waiting.
    await page.unrouteAll();
    await routeSlowDefaults();
    await page.reload();
    await waitForPrTable(page);
    await expect(prSection(page, "Open PRs")).toHaveCount(1);
    expect(await page.evaluate(() => window.__flaggedSeen)).toBe(false);
    release();
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await clearSavedSettings(page.request, ["prSections"]);
  }
});

test("loading the page doesn't write the saved settings back", async ({ page }) => {
  // Each save writes back every setting it read. A load's restore used to
  // trigger one that changed nothing, and its stale write could land after
  // another tab's change - or a test's cleanup, which left Flagged hidden
  // for later tests on CI.
  const { overrides = {} } = await (await page.request.get("/view-prs/user-defaults")).json();
  await page.request.put("/view-prs/user-defaults", { data: { ...overrides, limit: "50", theme: "dark" } });
  try {
    const saves = [];
    page.on("request", (request) => {
      if (request.url().includes("/view-prs/user-defaults") && request.method() === "PUT") saves.push(request);
    });
    await page.goto("/");
    await waitForPrTable(page);
    await waitForFilterPersist(page);
    expect(saves).toHaveLength(0);
  } finally {
    await clearSavedSettings(page.request, ["limit", "theme"]);
  }
});

test("in a window too narrow for the table, a section still scrolls sideways", async ({ page }) => {
  // Below 900px the pane is a drawer, so the table has the window's width.
  await page.setViewportSize({ width: 820, height: 700 });
  await page.goto("/");
  await waitForPrTable(page);
  const content = prSection(page, "Needs Attention").locator(".pr-section-content");
  await expect
    .poll(() => content.evaluate((element) => getComputedStyle(element).overflowX))
    .toBe("auto");
  expect(await content.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  // The column headers don't stick then (inside the scroll box their offset
  // would push them over the first row), so the row's chevron is clickable.
  const columnHeader = prSection(page, "Needs Attention").getByRole("columnheader", { name: "Pull request", exact: true });
  expect(await columnHeader.evaluate((element) => getComputedStyle(element).position)).toBe("static");
  const summaryToggle = prSection(page, "Needs Attention").getByRole("button", { name: /^Show summary for PR #\d+$/ }).first();
  await summaryToggle.click({ trial: true });
});

test("with the detail pane hidden, clicking a row shows it again for that PR", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("button", { name: "Detail pane", exact: true }).click();
  await expect(detailPane(page)).toHaveCount(0);

  const summaryToggle = await firstSummaryToggle(page);
  const prNumber = prNumberFromLabel(await summaryToggle.getAttribute("aria-label"));
  await summaryToggle.locator("xpath=ancestor::tr[1]").locator(".pr-cell-size").click();
  await expect(page.getByRole("button", { name: "Detail pane", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(detailPane(page).getByRole("tablist", { name: `PR #${prNumber} details`, exact: true })).toBeVisible();
});

test("clicking the PR shown in the detail pane again closes the pane", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);
  const summaryToggle = await firstSummaryToggle(page);
  const prNumber = prNumberFromLabel(await summaryToggle.getAttribute("aria-label"));
  const sizeCell = summaryToggle.locator("xpath=ancestor::tr[1]").locator(".pr-cell-size");

  await sizeCell.click();
  await expect(detailPane(page).getByRole("tablist", { name: `PR #${prNumber} details`, exact: true })).toBeVisible();

  // Closed, not left open saying "No PR selected".
  await sizeCell.click();
  await expect(detailPane(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Detail pane", exact: true })).toHaveAttribute("aria-pressed", "false");
});

test("with the detail pane docked, the Review labels and Size counts never break mid-word", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);
  await expect(prTables(page).locator(".pr-workspace")).toHaveAttribute("data-pane", "docked");
  // Each text on one line: its text's boxes (one per text node and line)
  // all share a top - its text only, as the PR link's icon sits higher.
  const lineCounts = await prTables(page)
    .locator(".pr-people-label, .pr-size-added, .pr-size-deleted, .pr-title-number-line .pr-link")
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.getClientRects().length > 0)
        .map((element) => {
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          const tops = new Set();
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const range = document.createRange();
            range.selectNodeContents(node);
            Array.from(range.getClientRects(), (rect) => tops.add(Math.round(rect.top)));
          }
          return { text: element.textContent, lines: tops.size };
        }),
    );
  expect(lineCounts.length).toBeGreaterThan(0);
  expect(lineCounts.filter(({ lines }) => lines !== 1)).toEqual([]);
});

test("with the detail pane docked, three or more badges go under their label, using the cell's width", async ({ page }) => {
  // Four assignees on every PR (the stored data has at most one).
  await page.route("**/view-prs/data", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    Object.values(json.byPrNumber || {}).forEach((entry) => {
      entry.data.assignees = ["carol", "dave", "erin", "finn"].map((login) => ({ login, name: login }));
    });
    await route.fulfill({ response, json });
  });
  await page.goto("/");
  await waitForPrTable(page);
  await expect(prTables(page).locator(".pr-workspace")).toHaveAttribute("data-pane", "docked");

  const assigned = prTables(page).getByRole("group", { name: "Assigned", exact: true }).first();
  const label = assigned.locator(".pr-people-label");
  const badges = assigned.getByRole("img");
  await expect(badges).toHaveCount(4);
  const labelBox = await label.boundingBox();
  const badgeTops = await badges.evaluateAll((elements) => elements.map((element) => Math.round(element.getBoundingClientRect().top)));
  // All four on one line, under the label.
  expect(new Set(badgeTops).size).toBe(1);
  expect(badgeTops[0]).toBeGreaterThanOrEqual(Math.round(labelBox.y + labelBox.height) - 1);
});

test("opening and closing the detail pane keeps the clicked PR row where it was on screen", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 600 });
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("button", { name: "Detail pane", exact: true }).click();
  await expect(detailPane(page)).toHaveCount(0);
  await prTables(page)
    .locator("details")
    .evaluateAll((sections) => sections.forEach((section) => (section.open = true)));

  // A row in the last section with rows, scrolled to the middle of the window.
  const row = prTables(page).locator("tr.pr-row").last();
  await row.evaluate((element) => window.scrollTo(0, element.getBoundingClientRect().top + window.scrollY - 300));
  const topBefore = (await row.boundingBox()).y;
  const tableWidthBefore = (await prTables(page).getByRole("table").last().boundingBox()).width;

  await row.locator(".pr-cell-size").click();
  await expect(detailPane(page)).toHaveCount(1);
  // The table did reflow (narrower beside the pane)...
  expect((await prTables(page).getByRole("table").last().boundingBox()).width).toBeLessThan(tableWidthBefore);
  // ...but the row stayed put.
  expect(Math.abs((await row.boundingBox()).y - topBefore)).toBeLessThanOrEqual(1);

  await row.locator(".pr-cell-size").click();
  await expect(detailPane(page)).toHaveCount(0);
  expect(Math.abs((await row.boundingBox()).y - topBefore)).toBeLessThanOrEqual(1);

  // The pane's close button and the toolbar's Detail pane button keep the
  // selected row still too. In a taller window, with the page at the top,
  // the third row is on screen with both buttons and has rows above it
  // that reflow (the first two don't move whatever the layout). Each
  // button is brought into view first, as a user would scroll to it, and
  // the row measured from there.
  await page.setViewportSize({ width: 1440, height: 1400 });
  await page.evaluate(() => window.scrollTo(0, 0));
  const topRow = prTables(page).locator("tr.pr-row").nth(2);
  await topRow.locator(".pr-cell-size").click();
  await expect(detailPane(page)).toHaveCount(1);
  const closeButton = detailPane(page).getByRole("button", { name: "Close details", exact: true });
  await closeButton.scrollIntoViewIfNeeded();
  await expect(topRow).toBeInViewport();
  const topRowBeforeClose = (await topRow.boundingBox()).y;
  await closeButton.click();
  await expect(detailPane(page)).toHaveCount(0);
  expect(Math.abs((await topRow.boundingBox()).y - topRowBeforeClose)).toBeLessThanOrEqual(1);

  await topRow.locator(".pr-cell-size").click();
  await expect(detailPane(page)).toHaveCount(1);
  const toolbarToggle = page.getByRole("button", { name: "Detail pane", exact: true });
  await toolbarToggle.scrollIntoViewIfNeeded();
  await expect(topRow).toBeInViewport();
  const topRowBefore = (await topRow.boundingBox()).y;
  await toolbarToggle.click();
  await expect(detailPane(page)).toHaveCount(0);
  expect(Math.abs((await topRow.boundingBox()).y - topRowBefore)).toBeLessThanOrEqual(1);
  await toolbarToggle.click();
  await expect(detailPane(page)).toHaveCount(1);
  expect(Math.abs((await topRow.boundingBox()).y - topRowBefore)).toBeLessThanOrEqual(1);
});

test("below 900px the detail pane is a modal drawer: Esc closes it and focus goes back to its opener", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 900 });
  await page.goto("/");
  await waitForPrTable(page);
  await expect(detailPane(page)).toHaveCount(0);

  const summaryToggle = await firstSummaryToggle(page);
  const prNumber = prNumberFromLabel(await summaryToggle.getAttribute("aria-label"));
  await summaryToggle.click();
  const showDetails = prTables(page).getByRole("button", { name: `Show details for PR #${prNumber}`, exact: true }).first();
  await showDetails.click();

  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await expect(drawer).toHaveAttribute("aria-modal", "true");
  await expect(drawer).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  // Back on the button that opened it.
  await expect(showDetails).toBeFocused();
});

test("the detail pane's Activity tab groups events by day, filters by type and collapses commit runs", async ({ page }) => {
  // The fixture's PR #2 has two comments on Jan 5 and Hubot's two commits
  // on Jan 2 (and no last-looked time, so the scope is All).
  const { consoleErrors } = collectPageErrors(page);
  await page.goto("/");
  await waitForPrTable(page);
  const openSection = prSection(page, "Open PRs");
  if (!(await openSection.evaluate((el) => el.open))) {
    await openSection.getByText("Open PRs", { exact: true }).click();
  }
  await summaryToggleFor(openSection, 2).click();
  await openSection.getByRole("button", { name: "Show details for PR #2", exact: true }).click();
  await paneTab(page, "Activity").click();

  const pane = detailPane(page);
  const dayHeadings = pane.getByRole("heading", { level: 3 });
  await expect(dayHeadings).toHaveCount(2);
  await expect(dayHeadings.nth(0)).toHaveText(/Jan 5/);
  await expect(dayHeadings.nth(1)).toHaveText(/Jan 2/);
  await expect(pane.getByText("Second comment on the fix")).toBeVisible();
  // Its lines wrap in a narrow pane: the table's Activity cell, whose lines
  // share the class, keeps its own on one line.
  await expect(pane.locator(".pr-activity-line").first()).toHaveCSS("white-space", "normal");
  await expect(openSection.locator(".pr-cell-activity .pr-activity-line").first()).toHaveCSS("white-space", "nowrap");

  const types = pane.getByRole("group", { name: "Event types", exact: true });
  const comments = types.getByRole("button", { name: /^Comments/ });
  await expect(comments).toContainText("2");
  await comments.click();
  await expect(comments).toHaveAttribute("aria-pressed", "false");
  await expect(dayHeadings).toHaveCount(1);
  await expect(pane.getByText("Second comment on the fix")).toHaveCount(0);

  const run = pane.getByRole("button", { name: /pushed 2 commits/ });
  await expect(run).toHaveAttribute("aria-expanded", "false");
  await run.click();
  await expect(pane.getByText("Fix the parser", { exact: false })).toBeVisible();

  await comments.click();
  await expect(dayHeadings).toHaveCount(2);
  expect(consoleErrors).toEqual([]);
});

test("the detail pane's Conversations tab lists unresolved threads by file and opens them with Next unresolved", async ({ page }) => {
  // The fixture's PR #2 has a thread the viewer started that hubot answered
  // (waiting on the viewer) and one octocat resolved.
  const { consoleErrors } = collectPageErrors(page);
  await page.goto("/");
  await waitForPrTable(page);
  const openSection = prSection(page, "Open PRs");
  if (!(await openSection.evaluate((el) => el.open))) {
    await openSection.getByText("Open PRs", { exact: true }).click();
  }
  await summaryToggleFor(openSection, 2).click();
  await openSection.getByRole("button", { name: "Show details for PR #2", exact: true }).click();
  await paneTab(page, "Conversations").click();

  const pane = detailPane(page);
  await expect(pane.getByText("1 waiting on you")).toBeVisible();
  const show = pane.getByRole("group", { name: "Show", exact: true });
  await expect(show.getByRole("button", { name: /^Unresolved/ })).toHaveAttribute("aria-pressed", "true");
  await expect(pane.getByRole("button", { name: /src\/parser\.js/ })).toBeVisible();
  await expect(pane.getByText("Typo in the test name")).toHaveCount(0);

  await pane.getByRole("button", { name: "Next unresolved", exact: true }).click();
  const thread = pane.getByRole("button", { name: /Can this retry forever\?/ });
  await expect(thread).toHaveAttribute("aria-expanded", "true");
  await expect(thread).toBeFocused();
  await expect(pane.getByText("No, it stops after three tries.")).toBeVisible();
  await expect(pane.getByRole("strong").filter({ hasText: "forever" })).toBeVisible();
  // The comment's HTML doesn't keep its source's line breaks, which put
  // gaps between its blocks (spacing is .pr-markdown's).
  await expect(pane.locator(".insight-thread-body").first()).toHaveCSS("white-space", "normal");

  await show.getByRole("button", { name: /^All/ }).click();
  await expect(pane.getByText("Typo in the test name")).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test("a conversation you started that someone else resolved: found by \"Resolved for you to check\", flagged on the row, confirmed in the Conversations tab", async ({ page }) => {
  // Adds to PR #2 (in the e2e run's temp copy, put back after the test, as
  // changeServerData does) a thread the viewer started that hubot resolved;
  // the user state the confirmation writes, and the saved filters (the
  // view scope picked here), are put back too - pass or fail, so a failure
  // can't leave the scope set for the tests after it.
  const tempDir = path.resolve(String(process.env.VIEW_PRS_E2E_TEMP_DIR || ""));
  if (!process.env.VIEW_PRS_E2E_TEMP_DIR || !tempDir.startsWith(path.resolve(os.tmpdir()) + path.sep)) {
    throw new Error(`VIEW_PRS_E2E_TEMP_DIR must be a temp dir, got "${process.env.VIEW_PRS_E2E_TEMP_DIR}"`);
  }
  const dataFile = path.join(tempDir, "check-open-pr-updates.data.json");
  const userStateFile = path.join(tempDir, "check-open-pr-updates.user-state.json");
  const userDefaultsFile = path.join(tempDir, "user-defaults.json");
  const restoreAfter = (file) => {
    const original = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
    pendingServerDataRestores.push(() => (original === null ? fs.rmSync(file, { force: true }) : fs.writeFileSync(file, original)));
    return original;
  };
  const originalData = restoreAfter(dataFile);
  restoreAfter(userStateFile);
  restoreAfter(userDefaultsFile);
  const data = JSON.parse(originalData);
  const key = Object.keys(data.byPrNumber).find((candidate) => candidate === "2" || candidate.endsWith("#2"));
  data.byPrNumber[key].data.reviewThreads.push({
    id: "e2e-t3",
    isResolved: true,
    isOutdated: true,
    resolvedByLogin: "hubot",
    comments: [
      { id: "e2e-t3-c1", authorLogin: "e2e-viewer", createdAt: "2026-01-04T09:00:00Z", path: "src/parser.js", line: 20, body: "Please add a guard here" },
      { id: "e2e-t3-c2", authorLogin: "hubot", createdAt: "2026-01-04T10:00:00Z", body: "Added one." },
    ],
  });
  fs.writeFileSync(dataFile, JSON.stringify(data, null, 2));

  const { consoleErrors } = collectPageErrors(page);
  await page.goto("/");
  await waitForPrTable(page);

  // Conversations' "Resolved for you to check" leaves only PR #2.
  await openFilterBar(page);
  const resolvedForMe = filterBar(page).getByRole("checkbox", { name: "Resolved for you to check", exact: true });
  await resolvedForMe.check();
  await expect(filterChips(page)).toContainText("Conversations resolved for you");
  // A PR can be in more than one section: the distinct PRs shown.
  const shownPrs = async () =>
    [...new Set(await prTables(page).getByRole("button", { name: /^Show summary for PR #\d+$/, includeHidden: true }).evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label"))))];
  await expect.poll(shownPrs).toEqual(["Show summary for PR #2"]);

  const openSection = prSection(page, "Open PRs");
  if (!(await openSection.evaluate((el) => el.open))) {
    await openSection.getByText("Open PRs", { exact: true }).click();
  }
  await expect(openSection.getByText("1 to check")).toBeVisible();

  await summaryToggleFor(openSection, 2).click();
  await openSection.getByRole("button", { name: "Show details for PR #2", exact: true }).click();
  await paneTab(page, "Conversations").click();
  const pane = detailPane(page);
  await expect(pane.getByText("resolved for you to check")).toBeVisible();
  await pane.getByRole("group", { name: "Show", exact: true }).getByRole("button", { name: /^To check/ }).click();
  await pane.getByRole("button", { name: /Please add a guard here/ }).click();
  await expect(pane.getByText("You started this, and")).toBeVisible();
  await expect(pane.getByText("replied in it")).toBeVisible();

  await pane.getByRole("button", { name: "Confirm handled", exact: true }).click();
  await expect(pane.getByText("Nothing to check")).toBeVisible();
  await expect(openSection.getByText("1 to check")).toHaveCount(0);
  expect(JSON.parse(fs.readFileSync(userStateFile, "utf8")).threadChecksByRepo).toEqual({
    "octocat/hello-world": { 2: { "e2e-t3": "hubot|2|e2e-t3-c2" } },
  });

  // Unchecked again, for the tests after this one (the shared server keeps it).
  await resolvedForMe.uncheck();
  await waitForFilterPersist(page);
  expect(consoleErrors).toEqual([]);
});

test("under \"Last updated\", a refresh holds the rows while the pointer is over the section; Re-sort or leaving it applies the new order", async ({ page }) => {
  // The real browser's events, which jsdom only imitates: the section's
  // pointer leave/enter, and focus moving to the sort menu.
  const tempDir = path.resolve(String(process.env.VIEW_PRS_E2E_TEMP_DIR || ""));
  if (!process.env.VIEW_PRS_E2E_TEMP_DIR || !tempDir.startsWith(path.resolve(os.tmpdir()) + path.sep)) {
    throw new Error(`VIEW_PRS_E2E_TEMP_DIR must be a temp dir, got "${process.env.VIEW_PRS_E2E_TEMP_DIR}"`);
  }
  const dataFile = path.join(tempDir, "check-open-pr-updates.data.json");
  const original = fs.readFileSync(dataFile, "utf8");
  pendingServerDataRestores.push(() => fs.writeFileSync(dataFile, original));
  // PR number's sourceUpdatedAt, under its repo key once a script run has
  // migrated the file, else its bare number.
  const setUpdatedAt = (prNumber, at) => {
    const data = JSON.parse(fs.readFileSync(dataFile, "utf8"));
    const key = Object.keys(data.byPrNumber).find((candidate) => candidate === String(prNumber) || candidate.endsWith(`#${prNumber}`));
    data.byPrNumber[key].data = { ...data.byPrNumber[key].data, sourceUpdatedAt: at };
    fs.writeFileSync(dataFile, JSON.stringify(data, null, 2));
  };

  await clearSavedSettings(page.request, ["prSections"]);
  try {
    await page.goto("/?dataPollMs=300");
    await waitForPrTable(page);
    const openSection = prSection(page, "Open PRs");
    if (!(await openSection.evaluate((el) => el.open))) {
      await openSection.getByText("Open PRs", { exact: true }).click();
    }
    const order = () => openSection.locator("tr.pr-row").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-pr-number")));
    const sortMenu = openSection.getByRole("button", { name: /^Sort Open PRs/ });
    await sortMenu.click();
    // Both groups show (the second, Order, was hidden once), the default checked.
    await expect(page.getByRole("menuitemradio", { name: "Date created", exact: true })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("menu").getByText("Order", { exact: true })).toBeVisible();
    await expect(page.getByRole("menuitemradio", { name: "Newest first", exact: true })).toBeVisible();
    await expect(page.getByRole("menuitemradio", { name: "Oldest first", exact: true })).toBeVisible();
    await page.getByRole("menuitemradio", { name: "Last updated", exact: true }).click();
    // #2 was updated after #1.
    await expect.poll(order).toEqual(["2", "1"]);
    const resort = openSection.getByRole("button", { name: "Order changed - re-sort Open PRs", exact: true });

    // #1 updated since: held while the pointer is over the section.
    await openSection.locator("tr.pr-row").first().hover();
    setUpdatedAt(1, "2026-01-03T09:00:00Z");
    await expect(resort).toBeVisible();
    expect(await order()).toEqual(["2", "1"]);
    // Re-sort applies it, keeping focus in the section.
    await resort.click();
    await expect.poll(order).toEqual(["1", "2"]);
    await expect(sortMenu).toBeFocused();
    await expect(resort).toHaveCount(0);

    // #2 updated since: held again, until the pointer leaves the section.
    await page.locator("body").click({ position: { x: 1, y: 1 } });
    await openSection.locator("tr.pr-row").first().hover();
    setUpdatedAt(2, "2026-01-04T09:00:00Z");
    await expect(resort).toBeVisible();
    expect(await order()).toEqual(["1", "2"]);
    await page.mouse.move(1, 1);
    await expect.poll(order).toEqual(["2", "1"]);
    await expect(resort).toHaveCount(0);
  } finally {
    await clearSavedSettings(page.request, ["prSections"]);
  }
});

test("hiding the detail pane is remembered after a reload", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);
  const toggle = page.getByRole("button", { name: "Detail pane", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(detailPane(page)).toHaveCount(0);

  await page.reload();
  await waitForPrTable(page);
  await expect(page.getByRole("button", { name: "Detail pane", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(detailPane(page)).toHaveCount(0);
});

test("lifecycle section expand/collapse and tab switching work", async ({ page }) => {
  const { consoleErrors } = collectPageErrors(page);

  await page.goto("/");
  await waitForPrTable(page);

  const openSection = prSection(page, "Open PRs");
  await expect(openSection).toHaveJSProperty("open", false);
  await openSection.getByText("Open PRs", { exact: true }).click();
  await expect(openSection).toHaveJSProperty("open", true);

  await page.getByRole("tab", { name: "Review stats" }).click();
  await expect(page.getByRole("tabpanel", { name: "Review stats", exact: true, includeHidden: true })).toBeVisible();

  await page.getByRole("tab", { name: "Authors" }).click();
  await expect(page.getByRole("tabpanel", { name: "Authors", exact: true, includeHidden: true })).toBeVisible();

  expect(consoleErrors).toEqual([]);
});

test("the filter bar starts closed with the row count, opens as it was left after a reload, and Clear all clears its chips", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);

  const toggle = filterBar(page).getByRole("button", { name: /^Filters/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(filterBar(page).getByLabel("PRs", { exact: true })).toBeHidden();
  await expect(filterBar(page)).toContainText("Showing 3 of 3 PRs");

  await openFilterBar(page);
  await page.reload();
  await waitForPrTable(page);
  await expect(toggle).toHaveAttribute("aria-expanded", "true");

  await filterBar(page).getByLabel("PRs", { exact: true }).fill("1");
  await expect(filterChips(page)).toContainText("PRs: 1");
  await expect(toggle).toHaveAccessibleName("Filters, 1 applied");
  await expect(filterBar(page)).toContainText("Showing 1 of 3 PRs");

  await filterBar(page).getByRole("button", { name: "Clear all", exact: true }).click();
  await expect(filterChips(page)).toHaveCount(0);
  await expect(filterBar(page).getByLabel("PRs", { exact: true })).toHaveValue("");
  await waitForFilterPersist(page);
});

test("a saved filter view is one click away, and kept in user-defaults.json for any browser", async ({ page }) => {
  // Starts from no saved views (the starters), and leaves none.
  await clearSavedSettings(page.request, ["savedFilterViews"]);
  try {
    await page.goto("/");
    await waitForPrTable(page);
    const views = filterBar(page).getByRole("group", { name: "Saved views", exact: true });
    await expect(views.getByRole("button", { name: "Needs attention", exact: true })).toBeVisible();

    await openFilterBar(page);
    await filterBar(page).getByLabel("PRs", { exact: true }).fill("1");
    await expect(filterBar(page)).toContainText("Showing 1 of 3 PRs");
    const saved = page.waitForResponse((response) => response.url().includes("/view-prs/user-defaults") && response.request().method() === "PUT");
    await filterBar(page).getByRole("button", { name: "Save as view", exact: true }).click();
    await filterBar(page).getByRole("textbox", { name: "Name for the new view" }).fill("Just one");
    await filterBar(page).getByRole("button", { name: "Save", exact: true }).click();
    await saved;
    const view = views.getByRole("button", { name: "Just one", exact: true });
    await expect(view).toHaveAttribute("aria-pressed", "true");

    await filterBar(page).getByRole("button", { name: "Clear all", exact: true }).click();
    await expect(filterBar(page)).toContainText("Showing 3 of 3 PRs");
    await waitForFilterPersist(page);

    // A fresh browser: nothing of it in the browser's storage.
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await waitForPrTable(page);
    await expect(view).toHaveAttribute("aria-pressed", "false");
    await view.click();
    await expect(filterBar(page)).toContainText("Showing 1 of 3 PRs");
    await expect(filterChips(page)).toContainText("PRs: 1");

    // The pressed view, clicked again, clears its filters.
    await view.click();
    await expect(filterBar(page)).toContainText("Showing 3 of 3 PRs");
    await waitForFilterPersist(page);
  } finally {
    await clearSavedSettings(page.request, ["savedFilterViews", "filter-pr-numbers"]);
  }
});

test("the search box, with the filter bar closed, shows the PRs with every word, and says where when the row doesn't show it", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);
  const search = filterBar(page).getByRole("searchbox", { name: "Search PRs" });

  // A title.
  await search.fill("Flaky TEST");
  await expect(filterBar(page)).toContainText("Showing 1 of 3 PRs");
  await expect(filterChips(page)).toContainText("Search: Flaky TEST");
  // (A PR's row is in each section it belongs to.)
  const flakyRow = prTables(page).locator('tr.pr-row[data-pr-number="2"]').filter({ visible: true }).first();
  await expect(flakyRow).toBeVisible();
  await expect(flakyRow).not.toContainText("Matches in");

  // A branch name, which the row doesn't show.
  await search.fill("feature/welcome");
  await expect(filterBar(page)).toContainText("Showing 1 of 3 PRs");
  await expect(prTables(page).locator('tr.pr-row[data-pr-number="1"]').filter({ visible: true }).first()).toContainText("Matches in branch");

  await search.fill("feature/welcome flaky");
  await expect(filterBar(page)).toContainText("Showing 0 of 3 PRs");

  // Escape clears it; a reload starts without one.
  await search.press("Escape");
  await expect(filterBar(page)).toContainText("Showing 3 of 3 PRs");
  await search.fill("banner");
  await expect(filterBar(page)).toContainText("Showing 1 of 3 PRs");
  await page.reload();
  await waitForPrTable(page);
  await expect(search).toHaveValue("");
  await expect(filterBar(page)).toContainText("Showing 3 of 3 PRs");
});

test("the filter bar's lists populate from loaded PR data", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);

  await openFilterBar(page);

  const authorOptionCount = await filterBarList(page, "Authors").getByRole("checkbox", { includeHidden: true }).count();
  expect(authorOptionCount).toBeGreaterThan(0);
});

test("typing a PR-number filter actually filters the rendered table in a real browser, not just the summary line", async ({ page }) => {
  // Regression test, now with a different trigger: the React rendering
  // path used to always show every stored PR for the repo, completely
  // ignoring the local filter - only the data-meta summary text reflected
  // it, because vanilla computed the filtered set but never told React
  // about it. This only showed up in a real browser: jsdom-based tests
  // never exercise the React rendering path at all (window.ReactMountBridge
  // doesn't exist there), so this bug was invisible to the full jsdom
  // suite. Phase H.26 (see REACT_MIGRATION_PLAN.md, "Remaining-effort
  // audit", cluster 1): "Apply filters (local)" (the button this test
  // used to click to trigger the filter) is deleted outright - filtering
  // is fully live now, confirmed by an empirical check that this exact
  // test still passes with that bridge stubbed to a no-op.
  await page.goto("/");
  await waitForPrTable(page);

  await expect(prTables(page)).toContainText("Add welcome banner");
  await expect(prTables(page)).toContainText("Fix flaky test");

  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("1");
  await waitForFilterPersist(page);
  await page.getByRole("tab", { name: "Pull requests" }).click();

  await expect(page.locator(".filter-bar-count")).toContainText("Showing 1 of");
  await expect(prTables(page)).toContainText("Add welcome banner");
  await expect(prTables(page)).not.toContainText("Fix flaky test");

  // Clear and re-persist, so this test's filter doesn't hide PR #2/#3 from
  // whatever unrelated test happens to load next against this suite's one
  // shared webServer - restored filters now actually re-apply on load
  // (see setNativeValueAndDispatch in index.page.js), so a leftover
  // persisted filter here isn't just cosmetic for the next test anymore.
  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("");
  await waitForFilterPersist(page);
});

test("Settings › Sources offers fetching older merged PRs beside a repo followed for its recent PRs", async ({ page }) => {
  // It replaced the page's Request more button, which fetched them for
  // whichever repo the last run was of.
  await page.goto("/");
  await waitForPrTable(page);
  await expect(page.getByRole("button", { name: "Request more", exact: true })).toHaveCount(0);

  await openSettings(page, "Sources");
  const panel = page.getByRole("tabpanel", { name: "Sources" });
  await expect(panel.getByRole("button", { name: "Fetch older merged PRs" }).first()).toBeVisible();
});

test("Settings › Sources' Timing… opens Background updates at the repo, which says it's from your sources", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);
  const drawer = await openSettings(page, "Sources");
  const timing = drawer.getByRole("tabpanel", { name: "Sources" }).getByRole("button", { name: /^Timing for / }).first();
  const repo = (await timing.getAttribute("aria-label")).replace(/^Timing for /, "");
  await timing.click();

  await expect(drawer.getByRole("tab", { name: "Background updates", exact: true })).toHaveAttribute("aria-selected", "true");
  const group = drawer.getByRole("group", { name: repo, exact: true });
  await expect(group.getByRole("textbox", { name: "Priority boost", exact: true })).toBeFocused();
  await expect(group).toHaveAccessibleDescription(/^From your sources: /);
});

test("scheduler-driven active-PR progress indicator reaches the React-rendered row", async ({ page }) => {
  // Regression test: applyActivePrProgressIndicators (fired from the
  // scheduler-status poll loop, independent of the main data render) used
  // to reach into #pr-sections and flip a .pr-progress-indicator span's
  // `hidden` property directly - which only works when vanilla itself
  // built that markup. Once React owns #pr-sections, that direct DOM
  // manipulation has nothing to reach (or risks fighting React's own
  // reconciliation), so the spinner never showed. It's now dispatched as a
  // 'pr-active-progress-update' CustomEvent that PrTableApp listens for.
  await page.goto("/");
  await waitForPrTable(page);

  // Checks whether the busy icon exists (hidden included), not whether it's
  // visible: this verifies the React prop wiring, not whether a human could
  // currently see the row - PR #1 can legitimately be sitting inside a
  // collapsed lifecycle section (collapsed by default, and its exact
  // section/smart-group membership can shift as other tests in this suite
  // toggle its flagged/in-review state against the same shared dev server)
  // without that being a regression in this feature.
  await expect(prBusyIcon(page, 1)).toHaveCount(0);

  await page.evaluate(() => {
    // activePrNumbers entries are { repo, prNumber } pairs, not bare
    // numbers - PR numbers are only unique within a repo, and the
    // scheduler can have several repos' PRs active at once (see app.js's
    // buildActivePrKey).
    window.dispatchEvent(
      new CustomEvent("pr-active-progress-update", {
        detail: { activePrNumbers: [{ repo: "octocat/hello-world", prNumber: "1" }] },
      }),
    );
  });

  await expect(prBusyIcon(page, 1)).not.toHaveCount(0);
});

test("editing a PR Notes field in the real React-owned row holds back a real data poll until the edit is undone", async ({ page }) => {
  // Regression test for Phase 7, sub-phase 7.5 (see REACT_MIGRATION_PLAN.md):
  // NotesSection.jsx used to report an unsaved edit via a
  // data-has-unsaved-notes DOM attribute, scanned by vanilla
  // pr-auto-render-unsaved.helpers.ts. It's NotesDirtyProvider's React state
  // now, which AutoRenderBlockingSync turns into the auto-render-blocking
  // state (window-bridge elimination Phase 7.4). Test-only bridge removal:
  // this used to read window.getDirtyNotesPrNumbers; it now checks the real
  // outcome - a real poll (changeServerData) is held back while the field
  // is dirty, and applied once the edit is undone and the field blurred.
  await page.goto("/?dataPollMs=300");
  await waitForPrTable(page);
  const indicator = page.getByRole("status", { name: "Auto update paused", exact: true, includeHidden: true });

  await openFirstRowInPane(page, "Notes");

  const notesSection = prTables(page).getByRole("group", { name: /^Notes for PR #\d+$/ }).first();
  const prNumber = prNumberFromLabel(await notesSection.getAttribute("aria-label"));
  await editNotesField(notesSection, "other notes");
  const notesTextarea = notesSection.getByPlaceholder("Other notes...");
  await expect(notesTextarea).toBeVisible();
  const originalValue = await notesTextarea.inputValue();

  await notesTextarea.fill(`${originalValue}a note left during this test`);
  await changeServerData(page);
  await expect(indicator).toBeVisible();
  // Named by repo and number (fixtures/data.json's PRs are all one repo's).
  await expect(page.getByRole("button", { name: `octocat/hello-world#${prNumber}`, exact: true })).toBeVisible();

  // Undo the edit (notes are only saved by an explicit Save) and blur the
  // field: the held-back poll applies and the indicator goes away.
  await notesTextarea.fill(originalValue);
  await notesTextarea.blur();
  await expect(indicator).toBeHidden();
  await notesSection.getByRole("button", { name: "Cancel", exact: true }).click();
});

test("typing character-by-character into the story name/URL inputs keeps every keystroke", async ({ page }) => {
  // Regression coverage for a real bug only a real browser could catch:
  // index.page.js's recomputeDirtyOnEvent (deleted in window-bridge
  // elimination Phase 7.4 - the blocking state is now recomputed in
  // AutoRenderBlockingSync's effect, after React commits) was attached to
  // #pr-sections - the same DOM node React's own table root mounts into -
  // and was registered in initPage(), before React ever mounts, so it
  // fired *before* React's own delegated listener for the same native
  // "input" event (same-node listeners fire in registration order).
  // Calling recomputeDirtyPrSectionsFields() synchronously from there (as
  // it used to, for every INPUT keystroke - TEXTAREA was already
  // debounced) triggers a React state update (AutoRenderBlockingProvider's
  // bump()) *before* React's own event handling for that same native
  // event starts, so React doesn't batch it - it flushes synchronously,
  // reconciling the controlled story input back to its
  // pre-keystroke value before React's own onChange ever runs. Each
  // keystroke was silently dropped - .fill() didn't catch this (jsdom's
  // event delegation model doesn't reproduce the real listener-ordering
  // race either), only real per-keystroke typing in a real browser does.
  await page.goto("/");
  await waitForPrTable(page);

  await openFirstRowInPane(page, "Notes");

  // A new row, so this works whether or not the PR already has stories;
  // Cancel afterwards leaves the notes unchanged.
  const stories = prTables(page).getByRole("group", { name: "Stories", exact: true }).first();
  await editNotesField(stories, "stories");
  await stories.getByRole("button", { name: "Add story" }).click();

  const storyNameInput = stories.getByRole("textbox", { name: / name$/ }).last();
  await expect(storyNameInput).toBeVisible();
  await storyNameInput.click();
  await storyNameInput.pressSequentially("US12345");
  await expect(storyNameInput).toHaveValue("US12345");

  const storyUrlInput = stories.getByRole("textbox", { name: / URL$/ }).last();
  await storyUrlInput.click();
  await storyUrlInput.pressSequentially("https://stories.example/US12345");
  await expect(storyUrlInput).toHaveValue("https://stories.example/US12345");

  await stories.getByRole("button", { name: /^Remove story / }).last().click();
  await stories.getByRole("button", { name: "Cancel", exact: true }).click();
});

test("selecting an option in the Notes section's author/tone/difficulty dropdowns actually applies it", async ({ page }) => {
  // Regression coverage for the same root cause as the story-input
  // keystroke bug above, on recomputeDirtyOnEvent's "change"/"click"
  // branches instead of "input" - a native <select> fires only "change"
  // (no "input"), and clicking the closed <select> to open its dropdown
  // is itself a "click" on a .pr-notes-* element, both of which this
  // listener used to handle synchronously, before React's own delegated
  // listener on the same #pr-sections node got a chance to run.
  await page.goto("/");
  await waitForPrTable(page);

  await openFirstRowInPane(page, "Notes");

  const notesSection = prTables(page).getByRole("group", { name: /^Notes for PR #\d+$/ }).first();

  await editNotesField(notesSection, "PR difficulty");
  const difficultySelect = notesSection.getByRole("combobox", { name: "PR difficulty", exact: true });
  await expect(difficultySelect).toBeVisible();
  const originalDifficulty = await difficultySelect.inputValue();
  const targetDifficulty = originalDifficulty === "4" ? "2" : "4";
  await difficultySelect.selectOption(targetDifficulty);
  await expect(difficultySelect).toHaveValue(targetDifficulty);
  await difficultySelect.selectOption(originalDifficulty);
  await expect(difficultySelect).toHaveValue(originalDifficulty);

  await notesSection.getByRole("group", { name: "PR difficulty", exact: true }).getByRole("button", { name: "Cancel", exact: true }).click();

  // A new comment (the last row), so this works whether or not the PR
  // already has comments; Cancel afterwards leaves them unchanged.
  const comments = notesSection.getByRole("group", { name: "Comments", exact: true });
  await editNotesField(comments, "comments");
  await comments.getByRole("button", { name: "Add comment", exact: true }).click();
  const toneSelect = comments.getByRole("combobox", { name: / tone$/ }).last();
  await expect(toneSelect).toHaveValue("Neutral");
  await toneSelect.selectOption("Negative");
  await expect(toneSelect).toHaveValue("Negative");

  const authorSelect = comments.getByRole("combobox", { name: / author$/ }).last();
  const authorOptionCount = await authorSelect.getByRole("option", { includeHidden: true }).count();
  if (authorOptionCount > 1) {
    const secondOptionValue = await authorSelect.getByRole("option", { includeHidden: true }).nth(1).getAttribute("value");
    await authorSelect.selectOption(secondOptionValue);
    await expect(authorSelect).toHaveValue(secondOptionValue);
  }
  await comments.getByRole("button", { name: "Cancel", exact: true }).click();
});

test("clicking an 'Auto update paused' chip for a PR switches back to the PR data tab and focuses that PR's unsaved Notes field's Save", async ({ page }) => {
  // Regression/coverage test for Phase G.1 (see REACT_MIGRATION_PLAN.md):
  // AutoRenderBlockedLinks.jsx's chips used to call window.navigateToPrInTable/
  // window.navigateToAuthorInsights directly - both are real hooks now
  // (state/useNavigateToPrInTable.tsx/useNavigateToAuthorInsights.tsx). No
  // existing e2e spec drove these chips directly before this test - the 2
  // "View in table" specs elsewhere in this file exercise a different,
  // sibling implementation (AuthorInsightsPrRow.tsx's "View in table" button).
  // Test-only bridge removal: opens with ?dataPollMs= and makes a real held-back
  // poll (changeServerData) instead of window.setPendingAutoRenderPayload.
  await page.goto("/?dataPollMs=300");
  await waitForPrTable(page);

  // PR #1 may also render in a smart group (membership is non-exclusive -
  // see the "non-exclusive membership" tests elsewhere in this suite/
  // PrTableApp.test.jsx), but which smart groups it currently qualifies
  // for can shift depending on what an earlier test in this shared-webServer
  // suite left behind (e.g. an In Review toggle) - scope to its own
  // lifecycle section specifically, which is stable, and open that
  // section first (same pattern as the "lifecycle section expand/collapse"
  // test elsewhere in this file - sections default to collapsed).
  const openSection = prSection(page, "Open PRs");
  if (!(await openSection.evaluate((el) => el.open))) {
    await openSection.getByText("Open PRs", { exact: true }).click();
  }
  // PR #1 in the detail pane (its summary's "Show details"), on Notes.
  const summaryToggle = summaryToggleFor(prSection(page, "Open PRs"), 1);
  await summaryToggle.click();
  await expect(summaryToggle).toHaveAttribute("aria-expanded", "true");
  await prSection(page, "Open PRs").getByRole("button", { name: "Show details for PR #1", exact: true }).click();
  await paneTab(page, "Notes").click();

  const notesGroup = detailPane(page).getByRole("group", { name: "Notes for PR #1", exact: true });
  await editNotesField(notesGroup, "other notes");
  const notesTextarea = notesGroup.getByPlaceholder("Other notes...");
  await expect(notesTextarea).toBeVisible();
  const originalValue = await notesTextarea.inputValue();
  await notesTextarea.fill(`${originalValue}a note left during this test`);

  // The "Auto update paused" indicator (and its chips) only shows once a
  // real poll's fresh data has actually been held back, not merely because
  // a field is dirty (AutoRenderBlockingProvider.tsx's `isBlocked` needs
  // both). Clicking the "Authors" view tab below blurs the dirty textarea,
  // but the field is still dirty, so the poll stays held back.
  await changeServerData(page);
  const pausedBanner = page.getByRole("status", { name: "Auto update paused", exact: true, includeHidden: true });
  await expect(pausedBanner).toBeVisible();
  // It stays stuck to the top of the window however far down you are.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(pausedBanner).toBeInViewport();
  // Its height is what the section headers and the docked pane stick below.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const height = document.getElementById("app-banner-root").getBoundingClientRect().height;
        return height > 0 && document.documentElement.style.getPropertyValue("--sticky-top") === `${Math.round(height)}px`;
      }),
    )
    .toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));

  // Switch away from the Pull requests view - the pane and its Notes stay mounted
  // underneath (only the panel's `hidden` attribute changes), so the dirty
  // state survives. Proves the chip click actually switches back, not
  // that the tab was already active.
  await page.getByRole("tab", { name: "Authors" }).click();
  await expect(page.getByRole("tabpanel", { name: "Authors", exact: true, includeHidden: true })).toBeVisible();

  const chip = page.getByRole("button", { name: "octocat/hello-world#1", exact: true });
  await expect(chip).toBeVisible();
  await chip.click();

  await expect(page.getByRole("tabpanel", { name: "Pull requests", exact: true, includeHidden: true })).toBeVisible();
  await expect(paneTab(page, "Notes")).toHaveAttribute("aria-selected", "true");
  await expect(notesGroup.getByRole("button", { name: "Save other notes", exact: true })).toBeFocused();

  // Undo the edit: with the field clean (and not focused - the save button
  // has focus), the held-back poll applies and the indicator goes away.
  await notesTextarea.fill(originalValue);
  await notesTextarea.blur();
  await expect(page.getByRole("status", { name: "Auto update paused", exact: true, includeHidden: true })).toBeHidden();
  await notesGroup.getByRole("button", { name: "Cancel", exact: true }).click();
});

test("bulk Ack/Apply-label from Settings (Run & check) shows a busy indicator on every affected row", async ({ page }) => {
  // Regression test for a real UX gap: pr-ack-label-actions.helpers.ts's
  // runAckAction (bulk operations submitted via Tools' Run & check
  // "#pr-numbers" field, as opposed to a single row's own Ack button)
  // previously gave no visible per-row feedback at all while a multi-PR
  // request was in flight - only the single-row withPrBusy wrapper in
  // PrTableApp.jsx lit up a row's spinner. Tenth follow-up (see
  // REACT_MIGRATION_PLAN.md, "Remaining-effort audit"): markPrBusy/
  // clearPrBusy are reached via usePrActivityQueue() directly now, not a
  // window.markPrsBusy/clearPrsBusy bridge - this test drives the real
  // Ack workflow through the UI (not a direct function call) so it still
  // proves the real wiring end to end, with the POST delayed just long
  // enough to observe the in-flight state before it resolves.
  await page.goto("/");
  await waitForPrTable(page);

  await expect(prBusyIcon(page, 1)).toHaveCount(0);
  await expect(prBusyIcon(page, 2)).toHaveCount(0);

  await page.route("**/view-prs/ack", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });

  // The repo is in the Settings drawer's Script options; filled explicitly
  // (not relying on its usual persisted-default value) so this test doesn't
  // depend on an earlier test in this shared-webServer suite having already
  // persisted it. The PR numbers and Apply ack only are in Run & check.
  await openSettings(page, "Script options");
  await page.getByLabel("Repo (owner/name)", { exact: true }).fill("octocat/hello-world");
  await openSettings(page, "Run & check");
  await page.getByLabel("PR number(s) (comma-separated)", { exact: true }).fill("1,2");
  await page.getByRole("button", { name: "Apply ack only" }).click();

  await expect(prBusyIcon(page, 1)).not.toHaveCount(0);
  await expect(prBusyIcon(page, 2)).not.toHaveCount(0);

  await expect(prBusyIcon(page, 1)).toHaveCount(0);
  await expect(prBusyIcon(page, 2)).toHaveCount(0);
  // The result shows in the app header too, with the Settings drawer closed.
  await closeSettings(page);
  await expect(page.getByRole("banner").getByRole("status")).toContainText("completed");
});

// A dedicated real-browser reproduction of the "queued, not yet started"
// sub-state (PrActivityQueueProvider.tsx's markPrQueued/clearPrQueued,
// PrNumberCell.jsx's .pr-progress-indicator--queued) used to live here too,
// driven via the now-deleted window.markPrsQueued/markPrsBusy bridges.
// Tenth follow-up (see REACT_MIGRATION_PLAN.md, "Remaining-effort audit"):
// reproducing it faithfully through only the 3 PRs this fixture provides
// would mean engineering a PR-number list that lands a specific PR number
// in a chunk beyond pr-ack-label-actions.helpers.ts's own CONCURRENCY_LIMIT
// (3 chunks in flight at once) while never appearing in an earlier
// in-flight chunk - fragile and tightly coupled to that implementation
// constant, for coverage two other layers already provide faithfully:
// PrNumberCell.test.jsx proves the queued-vs-active dot renders correctly
// from props alone, and PrActivityQueueProvider.test.jsx/PrTableApp.test.jsx
// (jest) prove the exact "active wins over queued" exclusion rule at the
// Context level, including via a real multi-chunk begin/in-flight/done/
// finish flow. Not reconstructed here.

test("'View in table' from Author Insights actually shows the PR in the detail pane", async ({ page }) => {
  // Regression test: vanilla's navigateToPrInTable found the PR's row and
  // flipped `.hidden`/textContent on its insights directly, which under
  // React looked like it worked but revealed nothing. It dispatches
  // 'pr-navigate-to-insights' for PrTableApp to handle via its own state,
  // which now selects the PR for the pane.
  await page.goto("/");
  await waitForPrTable(page);

  await page.getByRole("tab", { name: "Authors" }).click();
  // The created PRs' own button (the stats' Show PRs lists have one each too,
  // folded away).
  const tableLink = page
    .getByRole("region", { name: "Author's created PRs", exact: true })
    .getByRole("button", { name: "View in table", exact: true })
    .first();
  await tableLink.waitFor();
  await tableLink.click();

  await expect(detailPane(page).getByRole("tablist", { name: /^PR #\d+ details$/ })).toBeVisible();
});

test("'View in table' for a flagged PR shows and focuses it in an open section, not the closed Flagged group", async ({ page }) => {
  // A flagged PR is in the Flagged group (listed first, closed by default)
  // and in other sections. Navigation used to expand its row in the first
  // section it was in - the closed Flagged group - so nothing showed and
  // focus went nowhere. The fixture flags Hubot's PR 2, which also needs
  // attention.
  await page.goto("/");
  await waitForPrTable(page);
  await expect(
    prSection(page, "Flagged").getByRole("button", { name: "Show summary for PR #2", exact: true, includeHidden: true }),
  ).toBeAttached();

  await page.getByRole("tab", { name: "Authors" }).click();
  await pickAuthor(page, "Hubot");
  await page
    .getByRole("region", { name: "Author's created PRs", exact: true })
    .getByRole("button", { name: "View in table", exact: true })
    .first()
    .click();

  const visiblePrLinks = prTables(page).getByRole("link", { name: "#2 opens GitHub in a new tab", exact: true }).filter({ visible: true });
  await expect(visiblePrLinks.first()).toBeFocused();
  await expect(detailPane(page).getByRole("tablist", { name: "PR #2 details", exact: true })).toBeVisible();
});

test("? shows the keyboard shortcuts from anywhere but a field, and Esc goes back where you were", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts", exact: true });
  const reviewStatsTab = page.getByRole("tab", { name: "Review stats", exact: true });
  await reviewStatsTab.focus();

  await page.keyboard.press("?");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("region", { name: "The PR table, with focus in it", exact: true })).toContainText("j / k");
  // In the window, under the header.
  expect(await dialog.evaluate((element) => element.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(reviewStatsTab).toBeFocused();

  await openFilterBar(page);
  const search = filterBar(page).getByRole("searchbox", { name: /Search PRs/ });
  await search.fill("");
  await search.pressSequentially("?");
  await expect(search).toHaveValue("?");
  await expect(dialog).toHaveCount(0);
  await search.fill("");

  // Not over Settings, which would cover it.
  await openSettings(page);
  await page.keyboard.press("?");
  await expect(dialog).toHaveCount(0);
  await closeSettings(page);

  await page.getByRole("banner").getByRole("button", { name: "Shortcuts", exact: true }).click();
  await expect(dialog).toBeVisible();
});

test("in the PR table, a Acks the selected PR and j/k move the selection", async ({ page }) => {
  // The Ack is caught here, so the shared server's state doesn't change.
  const acks = [];
  await page.route("**/view-prs/ack", async (route) => {
    acks.push(route.request().postData() || "");
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
  await page.goto("/");
  await waitForPrTable(page);
  const openSection = prSection(page, "Open PRs");
  if (!(await openSection.evaluate((el) => el.open))) {
    await openSection.getByText("Open PRs", { exact: true }).click();
  }
  await summaryToggleFor(openSection, 2).click();
  await openSection.getByRole("button", { name: "Show details for PR #2", exact: true }).click();
  const row = (prNumber) => openSection.locator(`tr.pr-row[data-pr-number="${prNumber}"]`).first();
  await expect(row(2)).toHaveAttribute("aria-current", "true");

  await row(2).getByRole("link", { name: "#2 opens GitHub in a new tab", exact: true }).focus();
  await page.keyboard.press("a");
  await expect.poll(() => acks.length).toBe(1);
  expect(acks[0]).toContain("2");

  // j to the next row, k back.
  const rowNumbers = await openSection.locator("tr.pr-row").evaluateAll((rows) => rows.map((element) => element.dataset.prNumber));
  const next = rowNumbers[rowNumbers.indexOf("2") + 1];
  test.skip(!next, "PR #2 is the last open row");
  await page.keyboard.press("j");
  await expect(row(next)).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("k");
  await expect(row(2)).toHaveAttribute("aria-current", "true");
});

test("after View in table from Authors, Back to Authors returns to the author, scrolled and focused as left", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Authors" }).click();
  await pickAuthor(page, "Hubot");

  // Hubot's PR as a two-line row: its link, then the table's signals.
  const createdRoot = page.getByRole("region", { name: "Author's created PRs", exact: true });
  await expect(createdRoot.getByRole("link", { name: /^#2 / })).toBeVisible();
  await expect(createdRoot.getByRole("group", { name: "Signals", exact: true })).toBeVisible();

  const viewInTable = createdRoot.getByRole("button", { name: "View in table", exact: true });
  await viewInTable.scrollIntoViewIfNeeded();
  const scrollBefore = await page.evaluate(() => window.scrollY);
  await viewInTable.click();

  await expect(page.getByRole("tabpanel", { name: "Pull requests", exact: true })).toBeVisible();
  const banner = page.getByRole("region", { name: "Back to Authors", exact: true });
  await expect(banner).toContainText("PR #2, from Authors");
  // It stays in sight over the table, scrolled to the PR.
  await expect(banner).toBeInViewport();

  await banner.getByRole("button", { name: "Back to Authors", exact: true }).click();
  await expect(page.getByRole("tabpanel", { name: "Authors", exact: true })).toBeVisible();
  await expect(authorPicker(page)).toHaveValue("Hubot");
  await expect(viewInTable).toBeFocused();
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - scrollBefore)).toBeLessThanOrEqual(1);
  await expect(banner).toHaveCount(0);
});

test("Review stats' Reviewers narrows the table to the people picked, its list opening without moving the other controls", async ({ page }) => {
  // Comments from two reviewers on PR #1 (the stored data has none).
  await page.route("**/view-prs/data", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    Object.values(json.byPrNumber || {}).forEach((entry) => {
      if (String(entry.data.number) !== "1") return;
      entry.data.commentEvents = ["carol", "dave", "dave"].map((actor, index) => ({
        actor,
        channel: "top-level",
        occurredAt: `2026-01-0${index + 2}T12:00:00Z`,
        date: `2026-01-0${index + 2}`,
      }));
    });
    await route.fulfill({ response, json });
  });
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Review stats" }).click();
  // The default start date leaves out the fixture's PRs.
  const startDateInput = page.getByLabel("Start date", { exact: true });
  await startDateInput.fill("");
  await startDateInput.blur();
  const table = page.getByRole("table", { name: "Reviewers", exact: true });
  const reviewerNames = () => table.getByRole("rowheader").allInnerTexts();
  await expect.poll(reviewerNames).toEqual([expect.stringContaining("dave"), expect.stringContaining("carol")]);

  const list = page.getByRole("group", { name: "Reviewers", exact: true, includeHidden: true });
  const summary = filterDropdownSummary(list);
  await expect(summary).toHaveText("Reviewers: Everyone");
  const startDateTop = (await startDateInput.boundingBox()).y;
  await summary.click();
  await expect(list).toBeVisible();
  expect((await startDateInput.boundingBox()).y).toBe(startDateTop);

  // By name.
  await expect(list.getByRole("checkbox")).toHaveCount(2);
  const carol = list.getByRole("checkbox").first();
  await expect(carol).toHaveAccessibleName("carol");
  await carol.check();
  await expect(summary).toHaveText("Reviewers: carol");
  await expect.poll(reviewerNames).toEqual([expect.stringContaining("carol")]);
  const commentsCard = page.getByRole("group", { name: "Comments on others' PRs", exact: true });
  await expect(commentsCard).toContainText("1");
  await expect(page.getByRole("group", { name: "PRs", exact: true })).toContainText("With the picked reviewers' activity");

  await carol.uncheck();
  await expect(summary).toHaveText("Reviewers: Everyone");
  await expect.poll(async () => (await reviewerNames()).length).toBe(2);
});

test("after View in table from Review stats, Back returns there; showing another view instead forgets it", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Review stats" }).click();
  // The default start date leaves out the fixture's PRs.
  const startDateInput = page.getByLabel("Start date", { exact: true });
  await startDateInput.fill("");
  await startDateInput.blur();
  const prsCard = page.getByRole("group", { name: "PRs", exact: true });
  await prsCard.getByText(/^Show the (PR|\d+ PRs)$/).click();
  const viewInTable = prsCard.getByRole("button", { name: "View in table", exact: true }).first();
  await viewInTable.click();

  const banner = page.getByRole("region", { name: "Back to Review stats", exact: true });
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: "Back to Review stats", exact: true }).click();
  await expect(page.getByRole("tabpanel", { name: "Review stats", exact: true })).toBeVisible();
  await expect(viewInTable).toBeFocused();

  // Again, but leave the table by its tab: no Back afterwards.
  await viewInTable.click();
  await expect(banner).toBeVisible();
  await page.getByRole("tab", { name: "Authors" }).click();
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await expect(banner).toHaveCount(0);
});

test("React-owned PR-number filter input survives a persisted-value restore on page load", async ({ page }) => {
  // Regression test: index.page.js's restoreUiOptionOverrides() fetches a
  // persisted filter value and can resolve *before* react-app.tsx (a
  // Vite-bundled ES module, slower to load than a small same-origin JSON
  // fetch) finishes mounting - if it wins that race, it sets the value on
  // the static fallback <input>, which mounting then wiped out by
  // rendering with an empty initialValue. Also covers the reverse
  // ordering (React mounts first, restore arrives after) via
  // index.page.js's setText() helper, which now goes through the native
  // value setter + dispatches a real 'input' event instead of a plain
  // `.value = ...` assignment, so a controlled React input's state stays
  // in sync however external code writes to it after mount.
  await page.goto("/");
  await waitForPrTable(page);

  await openFilterBar(page);
  const input = filterBar(page).getByLabel("PRs", { exact: true });
  await input.fill("1");
  await waitForFilterPersist(page);

  await page.reload();
  await waitForPrTable(page);
  await openFilterBar(page);

  await expect(filterBar(page).getByLabel("PRs", { exact: true })).toHaveValue("1");

  // Clear it and leave that persisted too, so this test's filter doesn't
  // hide PR #2/#3 from whatever unrelated test happens to load next
  // against this suite's one shared webServer.
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("");
  await waitForFilterPersist(page);
});

test("React-owned notes <select> survives a persisted-value restore, and selecting still applies filters", async ({ page }) => {
  // Same restore-race class as the PR-number filter test above, this time
  // for a <select> (Phase 2's second slice) - confirms the fix generalizes
  // beyond <input>. <select> elements need a native 'change' event
  // dispatched (not just 'input') for React to notice an externally-set
  // value; see setNativeValueAndDispatch in index.page.js.
  await page.goto("/");
  await waitForPrTable(page);

  await openFilterBar(page);
  await filterBar(page).getByLabel("Other notes", { exact: true }).selectOption("without");
  await waitForFilterPersist(page);

  await page.reload();
  await waitForPrTable(page);
  await openFilterBar(page);

  await expect(filterBar(page).getByLabel("Other notes", { exact: true })).toHaveValue("without");

  // Confirm the restored control still works, not just its displayed value,
  // and leave it back at its "Any" default so this test's persisted state
  // doesn't affect whatever unrelated test happens to load next against
  // this suite's one shared webServer.
  await filterBar(page).getByLabel("Other notes", { exact: true }).selectOption("");
  await waitForFilterPersist(page);
  await expect(filterChips(page).getByText(/^Other notes:/)).toHaveCount(0);
});

test("React-owned checkbox survives a persisted-value restore, and toggling still applies filters", async ({ page }) => {
  // Same restore-race class as the two tests above, this time for a
  // checkbox (Phase 2's third slice, first checkbox conversion) - confirms
  // the pattern generalizes to checkboxes too. index.page.js's
  // setCheckbox() calls element.click() when the persisted value differs
  // from the current `checked` state (a real click, not a `.checked =`
  // assignment) - that's what a controlled React checkbox needs to notice
  // an externally-driven change.
  await page.goto("/");
  await waitForPrTable(page);

  await openFilterBar(page);
  const checkbox = filterBar(page).getByLabel("Always show PRs in review", { exact: true });
  await expect(checkbox).not.toBeChecked();
  await checkbox.check();
  await waitForFilterPersist(page);

  await page.reload();
  await waitForPrTable(page);
  await openFilterBar(page);

  await expect(filterBar(page).getByLabel("Always show PRs in review", { exact: true })).toBeChecked();

  // Confirm the restored control still works, and leave it back at the
  // unchecked default so this test's persisted state doesn't affect
  // whatever unrelated test happens to load next against this suite's one
  // shared webServer.
  await filterBar(page).getByLabel("Always show PRs in review", { exact: true }).uncheck();
  await waitForFilterPersist(page);
  await expect(filterBar(page).getByLabel("Always show PRs in review", { exact: true })).not.toBeChecked();
});

test("React-owned Needs Attention rule controls (select + checkbox batch) survive a persisted restore together", async ({ page }) => {
  // One representative test for the whole "Needs Attention rules" batch
  // (AttentionNoActivityModeSelect + 5x AttentionRuleCheckbox) rather than
  // one test per field - same pattern/fixes already covered individually
  // above, this confirms they also work correctly when several such
  // controls restore together on the same page load and a field NOT in
  // the persisted overrides correctly keeps its own default.
  await page.goto("/");
  await waitForPrTable(page);

  await openSettings(page, "Attention rules");

  await page.selectOption("#attention-no-activity-mode", "none");
  await page.getByLabel("Mark PRs with my pending (unsubmitted) comments", { exact: true }).uncheck();
  await page.getByLabel("Apply NO_ACTIVITY attention rules to draft PRs", { exact: true }).check();
  await waitForFilterPersist(page);

  await page.reload();
  await waitForPrTable(page);
  await openSettings(page, "Attention rules");

  await expect(page.getByLabel("NO_ACTIVITY handling", { exact: true })).toHaveValue("none");
  await expect(page.getByLabel("Mark PRs with my pending (unsubmitted) comments", { exact: true })).not.toBeChecked();
  await expect(page.getByLabel("Apply NO_ACTIVITY attention rules to draft PRs", { exact: true })).toBeChecked();
  // Untouched field - should still show its unpersisted default (checked).
  await expect(page.getByLabel("Include closed/merged sections in attention logic", { exact: true })).toBeChecked();

  // Reset everything back to defaults so this test's persisted state
  // doesn't affect whatever unrelated test loads next.
  await page.selectOption("#attention-no-activity-mode", "all");
  await page.getByLabel("Mark PRs with my pending (unsubmitted) comments", { exact: true }).check();
  await page.getByLabel("Apply NO_ACTIVITY attention rules to draft PRs", { exact: true }).uncheck();
  await waitForFilterPersist(page);
});

test("changing a React-owned filter auto-applies without clicking \"Apply filters (local)\"", async ({ page }) => {
  // Regression test for a bug that affected every field converted in this
  // Phase 2 slice at once, not just one: index.page.js attaches its
  // "change" -> debouncedApplyFilters (and persist) listeners directly to
  // each field via addEventListener, early during page load - before
  // react-app.tsx's deferred module has mounted. ReactDOM.createRoot().render()
  // then creates a *fresh* DOM node for that field, silently orphaning the
  // listener that was attached to the old static/fallback node. Every
  // other test in this file that checks filtering clicks the "Apply
  // filters (local)" button explicitly, which has its own separate click
  // handler unaffected by this - so this bug went uncaught until the (since
  // removed) View scope was changed with nothing but selectOption().
  // Fixed by delegating these listeners on the stable
  // <form id="run-script-form"> ancestor (never
  // replaced by React) instead of on each field directly - the native
  // "change" event still bubbles up to the form regardless of which side
  // rendered the field that changed.
  await page.goto("/");
  await waitForPrTable(page);

  await openFilterBar(page);
  const onlyAttention = filterBar(page).getByRole("checkbox", { name: "Only PRs that need attention", exact: true });
  await expect(filterChips(page)).toHaveCount(0);

  await onlyAttention.check();
  await expect(filterChips(page)).toContainText("Needs attention");

  // Reset so this test's change doesn't affect whatever loads next against
  // this suite's one shared webServer. Waiting for "a" save isn't enough:
  // the first save could still be in flight and be the one caught, and
  // then this reset's save (150ms behind it) never went out before the
  // page closed - leaving the filter on for every later test (CI,
  // 2026-10-30). So wait for saving to settle, then check the file.
  await onlyAttention.uncheck();
  await expect(filterChips(page)).toHaveCount(0);
  await waitForFilterPersist(page);
  await expect
    .poll(async () => (await (await page.request.get("/view-prs/user-defaults")).json()).overrides?.["only-needs-attention"] ?? false)
    .toBe(false);
});

test("typing a PR-number filter updates the rendered React table live, with no \"Apply filters (local)\" click at all", async ({ page }) => {
  // Phase 7 (see REACT_MIGRATION_PLAN.md, "live filtering"): filterPrNumbers
  // was already Context-backed (FilterStateProvider) before this change,
  // but only the data-meta summary and a 150ms-debounced vanilla
  // re-render ever reflected it - the React table itself only updated via
  // the vanilla pipeline's imperatively-pushed visiblePrNumbers, on the
  // SAME debounce. This proves useVisiblePrNumbers() now reads
  // filterPrNumbers reactively too, same as the multi-select test above.
  await page.goto("/");
  await waitForPrTable(page);

  await expect(prTables(page)).toContainText("Add welcome banner");
  await expect(prTables(page)).toContainText("Fix flaky test");

  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("1");

  await page.getByRole("tab", { name: "Pull requests" }).click();
  await expect(prTables(page)).toContainText("Add welcome banner");
  await expect(prTables(page)).not.toContainText("Fix flaky test");

  // Reset so this test's filter doesn't hide PRs from whatever unrelated
  // test happens to load next against this suite's one shared webServer -
  // clearing is ALSO live, same as filling above. And wait for the clear to
  // be saved, as the scope test above does: the next test once loaded with
  // "1" still saved, hiding "Fix flaky test" (2026-10-31).
  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("");
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await expect(prTables(page)).toContainText("Fix flaky test");
  await waitForFilterPersist(page);
  await expect
    .poll(async () => (await (await page.request.get("/view-prs/user-defaults")).json()).overrides?.["filter-pr-numbers"] ?? "")
    .toBe("");
});

test("checking a row-filtering multi-select (label) filters the rendered table live, with no \"Apply filters (local)\" click at all", async ({ page }) => {
  // Phase 7 (see REACT_MIGRATION_PLAN.md, "live filtering"): the 5
  // row-filtering multi-selects (include/exclude label, author, assigned,
  // approver) used to only take effect once "Apply filters (local)" was
  // explicitly clicked - their checked-state lived purely in
  // the list component's own local state, with no Context
  // mirror for a reactive derivation to read. Now mirrored into
  // RowFilterSelectionContext, feeding useVisiblePrNumbers() directly -
  // this test proves the table updates the instant a checkbox is checked,
  // never clicking Apply filters at all (contrast with the test above this
  // one, and "Apply filters (local) actually filters the rendered table",
  // which both still use the click for their own unrelated fields).
  await page.goto("/");
  await waitForPrTable(page);

  await expect(prTables(page)).toContainText("Add welcome banner");
  await expect(prTables(page)).toContainText("Fix flaky test");

  await openFilterBar(page);
  const labelDropdownSummary = filterDropdownSummary(filterBarList(page, "Labels"));
  await labelDropdownSummary.click();

  const labelList = filterBarList(page, "Labels");
  await labelList.getByLabel("enhancement", { exact: true }).check();

  await page.getByRole("tab", { name: "Pull requests" }).click();
  await expect(prTables(page)).toContainText("Add welcome banner");
  await expect(prTables(page)).not.toContainText("Fix flaky test");

  // Reset so this test's filter doesn't hide PRs from whatever unrelated
  // test happens to load next against this suite's one shared webServer -
  // uncheck is ALSO live, same as the check above, so the table should
  // show every PR again immediately too. Phase H.26 (see
  // REACT_MIGRATION_PLAN.md, "Remaining-effort audit", cluster 1):
  // label-list now auto-persists on change too (it never did before -
  // "Apply filters (local)" was its only persist trigger) - wait for the
  // clear to actually land, or a slow-to-complete fire-and-forget PUT
  // from this uncheck can race the next test's own page load.
  await openFilterBar(page);
  await labelDropdownSummary.click();
  await labelList.getByLabel("enhancement", { exact: true }).uncheck();
  await waitForFilterPersist(page);
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await expect(prTables(page)).toContainText("Fix flaky test");
});

test("a long filter list opens on its search box, which narrows it and stays in sight as it scrolls", async ({ page }) => {
  // Twelve more labels on PR #1 (the stored data has one per PR).
  await page.route("**/view-prs/data", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    Object.values(json.byPrNumber || {}).forEach((entry) => {
      if (String(entry.data.number) !== "1") return;
      entry.data.labels = [...entry.data.labels, ...Array.from({ length: 12 }, (_, index) => `area-${index + 1}`)];
    });
    await route.fulfill({ response, json });
  });
  await page.goto("/");
  await waitForPrTable(page);
  await openFilterBar(page);
  const labelList = filterBarList(page, "Labels");
  await filterDropdownSummary(labelList).click();

  const search = labelList.getByRole("searchbox", { name: "Search Labels", exact: true });
  await expect(search).toBeFocused();

  // It stays at the top of the list as the list scrolls.
  await labelList.evaluate((list) => (list.scrollTop = list.scrollHeight));
  const listTop = (await labelList.boundingBox()).y;
  expect(Math.abs((await search.boundingBox()).y - listTop)).toBeLessThan(12);

  await page.keyboard.type("BUG");
  await expect(labelList.getByRole("checkbox")).toHaveCount(1);
  await expect(labelList.getByRole("checkbox", { name: "bug", exact: true })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  await expect(labelList.getByRole("checkbox")).toHaveCount(15);
  await page.keyboard.press("Escape");
  await expect(labelList).toBeHidden();
  await expect(filterDropdownSummary(labelList)).toBeFocused();
});

test("Escape in a Settings list's search box clears and closes the list, leaving the drawer open", async ({ page }) => {
  // Twelve more people (the stored data has a few).
  await page.route("**/view-prs/data", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.actorsMap = { ...json.actorsMap };
    Array.from({ length: 12 }, (_, index) => `person-${index + 1}`).forEach((login) => (json.actorsMap[login] = login));
    await route.fulfill({ response, json });
  });
  await page.goto("/");
  await waitForPrTable(page);
  const drawer = await openSettings(page, "Change detection");
  const list = drawer.getByRole("group", { name: "Ignore comments from these authors (GitHub logins)", exact: true, includeHidden: true });
  await filterDropdownSummary(list).click();
  const search = list.getByRole("searchbox", { name: "Search Ignore comments from these authors (GitHub logins)", exact: true });
  await expect(search).toBeFocused();
  await page.keyboard.type("person-1");

  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(drawer).toBeVisible();
  await closeSettings(page);
});

test("the filter bar's count and chips update live - the old \"Applied filters\" text above it is gone", async ({ page }) => {
  // The chips say which filters apply, and "Showing N of M PRs" how many
  // rows they leave: the summary text that repeated them is gone.
  await page.goto("/");
  await waitForPrTable(page);

  await openFilterBar(page);
  await expect(page.getByRole("region", { name: "PR data summary", includeHidden: true })).toHaveCount(0);
  const count = page.locator(".filter-bar-count");

  await filterBar(page).getByLabel("PRs", { exact: true }).fill("1");
  await expect(count).toContainText("Showing 1 of");
  await expect(filterChips(page)).toContainText("PRs: 1");

  await filterBar(page).getByLabel("PRs", { exact: true }).fill("");

  const labelDropdownSummary = filterDropdownSummary(filterBarList(page, "Labels"));
  await labelDropdownSummary.click();
  await filterBarList(page, "Labels").getByLabel("enhancement", { exact: true }).check();
  await expect(filterChips(page)).toContainText("enhancement");

  // Reset so this test's filter doesn't hide PRs from whatever unrelated
  // test happens to load next against this suite's one shared webServer.
  // Phase H.26 (see REACT_MIGRATION_PLAN.md, "Remaining-effort audit",
  // cluster 1): label-list now auto-persists on change (it never did
  // before - "Apply filters (local)" was its only persist trigger) - wait
  // for the clear to actually land, or a slow-to-complete fire-and-forget
  // PUT from this uncheck can race the next test's own page load and
  // leave "enhancement" checked there instead.
  await filterBarList(page, "Labels").getByLabel("enhancement", { exact: true }).uncheck();
  await waitForFilterPersist(page);
});

test("a removable filter chip appears above the table for each non-default filter, and its \"x\" clears that one filter", async ({ page }) => {
  // Regression coverage for TableFilterChips.jsx/useTableFilterChips.tsx:
  // unlike the old "Applied filters" summary (removed in phase 8),
  // these chips live above the table itself (Data Views tab) and are each
  // individually removable - clicking a chip's "x" must clear just that
  // filter, both in the originating control and in the table's own live
  // rendering, without a page reload or an "Apply filters" click.
  await page.goto("/");
  await waitForPrTable(page);

  const chips = filterChips(page);
  await expect(chips).toHaveCount(0);

  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("1");

  await page.getByRole("tab", { name: "Pull requests" }).click();
  await expect(chips).toContainText("PRs: 1");
  await expect(prTables(page)).toContainText("Add welcome banner");
  await expect(prTables(page)).not.toContainText("Fix flaky test");

  await chips.getByRole("button", { name: "Remove filter: PRs: 1" }).click();

  await expect(chips).toHaveCount(0);
  await expect(prTables(page)).toContainText("Fix flaky test");

  // Phase H.26 follow-up (see REACT_MIGRATION_PLAN.md, "Remaining-effort
  // audit", cluster 1): same as the label chip below - a chip's "x"
  // clears via a direct Context update, not a native "change" event, so
  // it never fires index.page.js's own vanilla auto-persist-on-change
  // listeners. FilterStateProvider.tsx's own debounced Context-level
  // watcher (added as a follow-up fix, once this exact gap was found)
  // *does* still catch it, 150ms later - forcing it immediately here just
  // keeps this test from needing to wait that out. See the dedicated
  // "survives a reload with no manual persist trigger" test below for
  // proof the debounced watcher alone is sufficient, unaided.
  await waitForFilterPersist(page);

  await openFilterBar(page);
  await expect(filterBar(page).getByLabel("PRs", { exact: true })).toHaveValue("");

  // A checked label filter gets its own chip too, removable the same way.
  const labelDropdownSummary = filterDropdownSummary(filterBarList(page, "Labels"));
  await labelDropdownSummary.click();
  await filterBarList(page, "Labels").getByLabel("enhancement", { exact: true }).check();

  await page.getByRole("tab", { name: "Pull requests" }).click();
  await expect(chips).toContainText("Label: enhancement");

  await chips.getByRole("button", { name: "Remove filter: Label: enhancement" }).click();
  await expect(chips).toHaveCount(0);

  await openFilterBar(page);
  await labelDropdownSummary.click();
  await expect(filterBarList(page, "Labels").getByLabel("enhancement", { exact: true })).not.toBeChecked();

  // Phase H.26 follow-up (see REACT_MIGRATION_PLAN.md, "Remaining-effort
  // audit", cluster 1): a chip's "x" clears the filter via a direct
  // Context update (useTableFilterChips.tsx's own onRemove), not a
  // native "change" event on the checkbox - the earlier .check() above
  // already persisted "enhancement" via the vanilla auto-persist-on-change
  // listener, but this chip-driven clear never fires that listener to
  // persist the rollback; forced immediately here so this test doesn't
  // leave a stale "enhancement" override for whatever unrelated test
  // loads next (FilterStateProvider.tsx's own debounced watcher would
  // also catch this, 150ms later - see the dedicated test below).
  await waitForFilterPersist(page);
});

test("removing a filter chip persists the clear on its own, with no explicit persist call at all", async ({ page }) => {
  // Regression coverage for a real bug found during Phase H.26's own code
  // review (see REACT_MIGRATION_PLAN.md): deleting the "Apply filters
  // (local)" button removed the only persist trigger for a filter
  // chip's "x", since useTableFilterChips.tsx's onRemove clears the
  // filter via a direct Context update (setValue/toggle), never a native
  // DOM "change" event - the vanilla auto-persist-on-change listeners
  // (index.page.js) can't see that. Fixed by reinstating a debounced
  // Context-level watcher in FilterStateProvider.tsx, this time correctly
  // pointed at persistViewFilterOptions (the old, deleted
  // debouncedApplyFilters effect called the wrong, now-dead "apply"
  // function). Every other test in this file that removes a chip waits
  // for the save via waitForFilterPersist - this one deliberately does
  // NOT, to prove the production fix holds up entirely unaided, the way a
  // real user's click actually would.
  await page.goto("/");
  await waitForPrTable(page);

  await openFilterBar(page);
  const labelDropdownSummary = filterDropdownSummary(filterBarList(page, "Labels"));
  await labelDropdownSummary.click();
  await filterBarList(page, "Labels").getByLabel("enhancement", { exact: true }).check();
  await waitForFilterPersist(page);

  await page.getByRole("tab", { name: "Pull requests" }).click();
  const chips = filterChips(page);
  await expect(chips).toContainText("Label: enhancement");

  // Set up the response listener BEFORE the click, not after - the
  // debounced watcher's own PUT can land well inside the 150ms window
  // once the click itself returns, and waitForResponse only ever sees
  // responses that occur after it starts listening.
  const persistResponse = page.waitForResponse(
    (res) => res.url().includes("/view-prs/user-defaults") && res.request().method() === "PUT",
  );
  await chips.getByRole("button", { name: "Remove filter: Label: enhancement" }).click();
  await expect(chips).toHaveCount(0);

  // No explicit persist call here at all - this is
  // FilterStateProvider.tsx's own debounced Context-level watcher firing
  // entirely on its own, the same way a real user's click would trigger
  // it with no test-only help.
  await persistResponse;
  // The watcher can save again just after; let that land before reloading.
  await waitForFilterPersist(page);

  await page.reload();
  await waitForPrTable(page);
  await openFilterBar(page);
  await labelDropdownSummary.click();
  await expect(filterBarList(page, "Labels").getByLabel("enhancement", { exact: true })).not.toBeChecked();
});

test("the \"Merge commits\" rules auto-persist on change and survive a restore", async ({ page }) => {
  // A real PUT to /view-prs/user-defaults (as mergeCommitRules) fires on
  // its own from FilterStateProvider.tsx's debounced watcher, and a reload
  // restores both lists.
  await page.goto("/");
  await waitForPrTable(page);

  await openSettings(page, "Merge commits");

  const patterns = page.getByLabel("Headline patterns (regular expressions, one per line, not case-sensitive)");
  const logins = page.getByLabel("Logins whose commits always count as merges (one per line)");
  await expect(patterns).toHaveValue("^Merge\\b");
  await expect(logins).toHaveValue("");

  // waitForFilterPersist, not a bare "wait for *a* PUT" listener: the
  // debounced watcher also re-persists once right after the mount-time
  // restore (see that helper's own comment), so a bare URL/method match
  // could resolve against that unrelated, earlier write instead of this one.
  await logins.fill("dependabot[bot]");
  await patterns.fill("^Merge\\b\n(");
  await expect(page.getByRole("status").filter({ hasText: "not a valid regular expression" })).toContainText('"("');
  await waitForFilterPersist(page);

  await page.reload();
  await waitForPrTable(page);
  await openSettings(page, "Merge commits");

  await expect(patterns).toHaveValue("^Merge\\b\n(");
  await expect(logins).toHaveValue("dependabot[bot]");

  // Reset so this test's persisted state doesn't affect whatever unrelated
  // test happens to load next against this suite's one shared webServer.
  await patterns.fill("^Merge\\b");
  await logins.fill("");
  await waitForFilterPersist(page);
});

test("React-owned \"ignore commit patterns\" textarea auto-persists on change and survives a restore", async ({ page }) => {
  // Regression coverage for the only <textarea> converted so far (see
  // REACT_MIGRATION_PLAN.md) - a real PUT fires on blur/change alone,
  // without clicking "Apply filters (local)" (gone entirely now, Phase
  // H.26). Also confirms restoreUiOptionOverrides's fix for this field
  // specifically: it used to assign `textarea.value = ...` directly
  // instead of going through setText's native-setter-plus-event helper,
  // which would silently fail to notify a controlled React textarea.
  await page.goto("/");
  await waitForPrTable(page);

  await openSettings(page, "Change detection");

  const textarea = page.getByLabel("Ignore commits matching patterns (regex, one per line)", { exact: true });
  await expect(textarea).toHaveValue("");
  await textarea.fill("^docs:\n^test:");

  // waitForFilterPersist, not a bare "wait for *a* PUT" listener:
  // FilterStateProvider.tsx's debounced watcher also re-persists once right
  // after the mount-time restore (see that helper's own comment).
  await textarea.blur();
  await waitForFilterPersist(page);

  await page.reload();
  await waitForPrTable(page);
  await openSettings(page, "Change detection");

  await expect(page.getByLabel("Ignore commits matching patterns (regex, one per line)", { exact: true })).toHaveValue("^docs:\n^test:");

  // Reset so this test's persisted state doesn't affect whatever unrelated
  // test happens to load next against this suite's one shared webServer.
  const restoredTextarea = page.getByLabel("Ignore commits matching patterns (regex, one per line)", { exact: true });
  await restoredTextarea.fill("");
  await restoredTextarea.blur();
  await waitForFilterPersist(page);
});

test("React-owned Run Script options (text inputs, select, checkboxes) survive a persisted restore together", async ({ page }) => {
  // Same restore-race class as the "Needs Attention rules" batch test
  // above, this time for the "Run Script options (rarely changed)" fields
  // (ContextRunScriptTextInput x5 - repo/limit/merged-limit/jobs/pr-numbers,
  // OpenModeSelect, FilterCheckbox x3). These
  // fields have no "change" listener of their own - they're only ever read
  // via .value/.checked when the real "Run script" button is clicked (see
  // persistRunScriptOptionOverrides in index.page.js) - so unlike the
  // filter/attention-rule fields, there's no live auto-apply behavior
  // to verify here, just that mounting doesn't clobber a value
  // restoreUiOptionOverrides() already wrote (or vice versa). Persists
  // directly via the same /view-prs/user-defaults PUT the real "Run
  // script" button would send, rather than clicking that button, since
  // clicking it would actually kick off the (heavy, real-GH-API) backing
  // script.
  await page.goto("/");
  await waitForPrTable(page);

  // PUT /view-prs/user-defaults replaces the whole overrides object (see
  // writeUserDefaults in view-prs-data-routes.js) rather than merging - GET
  // the current overrides first and merge locally, exactly like the real
  // persistUiOptionOverrides does, so this doesn't clobber whatever other
  // fields happen to be persisted at this point in the shared suite.
  await page.evaluate(async () => {
    const current = await (await fetch("/view-prs/user-defaults")).json();
    await fetch("/view-prs/user-defaults", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(current?.overrides || {}),
        repo: "octocat/hello-world",
        limit: "50",
        "merged-limit": "10",
        jobs: "3",
        "pr-numbers": "912,921",
        "open-mode": "changed",
        "ack-changed": true,
        "show-reason": false,
        quiet: true,
      }),
    });
  });

  await page.reload();
  await waitForPrTable(page);
  await openSettings(page, "Script options");

  await expect(page.getByLabel("Repo (owner/name)", { exact: true })).toHaveValue("octocat/hello-world");
  await expect(page.getByLabel("Open PR limit", { exact: true })).toHaveValue("50");
  await expect(page.getByLabel("Merged PR limit", { exact: true })).toHaveValue("10");
  await expect(page.getByLabel("Parallel jobs", { exact: true })).toHaveValue("3");
  await expect(page.getByLabel("PR number(s) (comma-separated)", { exact: true })).toHaveValue("912,921");
  await expect(page.getByLabel("Open mode", { exact: true })).toHaveValue("changed");
  await expect(page.getByLabel("Ack all CHANGED non-draft PRs from this run", { exact: true })).toBeChecked();
  await expect(page.getByLabel("Show CHANGED reason in status", { exact: true })).not.toBeChecked();
  await expect(page.getByLabel("Quiet mode (hide run metadata header)", { exact: true })).toBeChecked();

  // Reset back to defaults so this test's persisted state doesn't affect
  // whatever unrelated test happens to load next against this suite's one
  // shared webServer. Wait for any save of the page's first: each save
  // writes back every setting it read, so one whose read raced ahead of the
  // reset below and whose write landed after would put "pr-numbers":
  // "912,921" back - seen leaking into the bulk-select PR-numbers test. (A
  // restore that changes nothing no longer saves at all - it used to, and
  // its stale write also wiped this test's values before the reload,
  // failing it on CI.)
  await waitForFilterPersist(page);
  await page.evaluate(async () => {
    const current = await (await fetch("/view-prs/user-defaults")).json();
    const overrides = { ...(current?.overrides || {}) };
    for (const key of ["repo", "limit", "merged-limit", "jobs", "pr-numbers", "open-mode", "ack-changed", "show-reason", "quiet"]) {
      delete overrides[key];
    }
    await fetch("/view-prs/user-defaults", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(overrides),
    });
  });
});

test("all 6 React-portaled non-credential-hint fields get their credential-manager-suppressing attributes in a real page load", async ({ page }) => {
  // Window-bridge elimination Phase 7.5: the inputs now render these
  // attributes themselves (NON_CREDENTIAL_INPUT_PROPS), so the race below
  // can't happen any more; this keeps checking the attributes in a real
  // browser. History - originally a regression test for a real race: applyNonCredentialFieldHints()
  // (index.page.js) is called once, synchronously, from initPage() -
  // which runs to completion before react-app.tsx's own module graph has
  // necessarily finished loading, so these fields (all React-portaled -
  // repo/limit/merged-limit/jobs/pr-numbers via
  // ContextRunScriptTextInput.jsx, filter-pr-numbers via
  // PrNumberFilterInput.jsx) may not exist in the DOM yet on that first
  // pass. jest's own integration suite (index.html.test.js) can't catch a
  // regression here - its test harness injects the equivalent markup
  // synchronously, before initPage() ever runs, so the race never
  // manifests there. Only a real browser load exercises the actual
  // timing. Fixed by re-running applyNonCredentialFieldHints() once more
  // on 'viewprs:react-ready', same pattern already used for the backfill
  // status badges/log text bridges. Covers every id in
  // NON_CREDENTIAL_HINT_FIELD_IDS, not just the "Run Script options"
  // group, since the fix re-runs the whole function, not a per-field list.
  await page.goto("/");
  await waitForPrTable(page);

  await openSettings(page, "Script options");

  for (const fieldLabel of [
    "Repo (owner/name)",
    "Open PR limit",
    "Merged PR limit",
    "Parallel jobs",
    "PR number(s) (comma-separated)",
  ]) {
    const field = page.getByLabel(fieldLabel, { exact: true });
    await expect(field).toHaveAttribute("autocomplete", "off");
    await expect(field).toHaveAttribute("data-lpignore", "true");
  }
  await closeSettings(page);
  await openFilterBar(page);
  const prNumbersFilter = filterBar(page).getByLabel("PRs", { exact: true });
  await expect(prNumbersFilter).toHaveAttribute("autocomplete", "off");
  await expect(prNumbersFilter).toHaveAttribute("data-lpignore", "true");
});

test("a row's bulk-select checkbox writes into the Run tab's real PR-numbers input", async ({ page }) => {
  // Regression test for Phase 7's "#pr-numbers" migration (see
  // REACT_MIGRATION_PLAN.md) - PrSelectionCell.jsx's checkbox used to read/
  // write this field through its own one-off window.getSelectedPrNumbers/
  // updateSelectedPrNumbers bridge; it now reads/writes the exact same
  // FilterStateProvider Context value the "PR number(s)" text input itself
  // is backed by (ContextRunScriptTextInput.jsx). Exercises the real
  // entanglement that deferred this migration for several prior sessions:
  // a checkbox click must land in the real "#pr-numbers" <input> (not just
  // an in-memory value disconnected from it), since a subsequent "Run
  // script" submission reads it via native FormData, not React.
  await page.goto("/");
  await waitForPrTable(page);

  // PR #1 can legitimately be sitting inside one or more currently-
  // collapsed lifecycle/smart-group sections (collapsed by default, and
  // it can appear in more than one - e.g. "open" and "in-review" - at
  // once; its exact membership can shift as other tests in this
  // shared-webServer suite toggle its flagged/in-review state) - force
  // every matching ancestor <details> open directly rather than hunting
  // for the right summary to click, same reasoning the other "PR #1 might
  // be collapsed" tests in this file document.
  await prTables(page)
    .getByRole("checkbox", { name: "Select PR #1", exact: true, includeHidden: true })
    .evaluateAll((checkboxes) => {
      checkboxes.forEach((checkbox) => {
        checkbox.closest("details").open = true;
      });
    });

  const selectCheckbox = prTables(page).getByRole("checkbox", { name: "Select PR #1", exact: true }).first();
  await expect(selectCheckbox).not.toBeChecked();

  await selectCheckbox.check();

  await openSettings(page, "Run & check");
  await expect(page.getByLabel("PR number(s) (comma-separated)", { exact: true })).toHaveValue("1");
  await closeSettings(page);
});

test("a section's select-all checkbox ticks every row it shows, shows a dash for some, and clears them again", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);
  const open = prSection(page, "Open PRs");
  if (!(await open.evaluate((el) => el.open))) {
    await prSectionSummary(open).click();
  }
  const selectAll = open.getByRole("checkbox", { name: "Select all PRs in Open PRs", exact: true });
  // The column's header is still just "Select" (read with each of its cells).
  await expect(open.getByRole("columnheader", { name: "Select", exact: true })).toBeVisible();
  const rowBoxes = open.getByRole("checkbox", { name: /^Select PR #/ });
  const numbers = (await rowBoxes.evaluateAll((boxes) => boxes.map((box) => box.dataset.prNumber))).filter(Boolean);
  expect(numbers.length).toBeGreaterThan(1);
  await expect(selectAll).not.toBeChecked();

  // One row ticked: a dash.
  await rowBoxes.first().check();
  await expect(selectAll).toHaveJSProperty("indeterminate", true);

  await selectAll.click();
  await expect(selectAll).toBeChecked();
  for (const box of await rowBoxes.all()) await expect(box).toBeChecked();
  await openSettings(page, "Run & check");
  const prNumbers = page.getByLabel("PR number(s) (comma-separated)", { exact: true });
  await expect.poll(async () => (await prNumbers.inputValue()).split(",").sort()).toEqual([...new Set(numbers)].sort());
  await closeSettings(page);

  await selectAll.click();
  await expect(selectAll).not.toBeChecked();
  await expect(selectAll).toHaveJSProperty("indeterminate", false);
  for (const box of await rowBoxes.all()) await expect(box).not.toBeChecked();
});

test("typing PR numbers into Run & check's PR-numbers field checks and unchecks the matching row checkboxes", async ({ page }) => {
  // Window-bridge elimination Phase 5 (see WINDOW_BRIDGE_ELIMINATION_PLAN.md):
  // the reverse direction of the test above. PrSelectionCell used to read the
  // field once (defaultChecked) through window.getFilterStateValues(), so
  // editing the field never touched an already-rendered row's checkbox. It now
  // subscribes to that one field through a per-key store, so the checkbox
  // follows the field. The single-row assertions run in a real browser against
  // the real React-owned #pr-numbers input.
  await page.goto("/");
  await waitForPrTable(page);

  await prTables(page)
    .getByRole("checkbox", { name: "Select PR #1", exact: true, includeHidden: true })
    .evaluateAll((checkboxes) => {
      checkboxes.forEach((checkbox) => {
        checkbox.closest("details").open = true;
      });
    });
  const selectCheckbox = prTables(page).getByRole("checkbox", { name: "Select PR #1", exact: true }).first();
  await expect(selectCheckbox).not.toBeChecked();

  await openSettings(page, "Run & check");
  const prNumbers = page.getByLabel("PR number(s) (comma-separated)", { exact: true });

  await prNumbers.fill("1");
  await expect(selectCheckbox).toBeChecked();

  // Unrelated numbers around it: PR #1 stays selected.
  await prNumbers.fill("999, 1, 998");
  await expect(selectCheckbox).toBeChecked();

  await prNumbers.fill("999");
  await expect(selectCheckbox).not.toBeChecked();

  // And the original direction still works from this state (the drawer
  // closed, so the table can be used).
  await prNumbers.fill("");
  await closeSettings(page);
  await selectCheckbox.check();
  await expect(prNumbers).toHaveValue("1");
});

test("the PR JSON modal opens and renders real JSON for a real row", async ({ page }) => {
  // Regression test for Phase 7's safeJsonStringify/getPerPrUserStateFromPayload/
  // DEFAULT_REPO migration (see REACT_MIGRATION_PLAN.md) - PrJsonModal.tsx
  // used to read all 3 off window.*; it now imports them directly. jest
  // coverage already exercises each piece in isolation with mocked
  // payloads - this proves the real, wired-together button click still
  // opens the modal and renders well-formed JSON in a real browser.
  await page.goto("/");
  await waitForPrTable(page);

  await prTables(page)
    .getByRole("checkbox", { name: "Select PR #1", exact: true, includeHidden: true })
    .evaluateAll((checkboxes) => {
      checkboxes.forEach((checkbox) => {
        checkbox.closest("details").open = true;
      });
    });

  const menu = await openRowMenu(page, 1);
  await menu.getByRole("menuitem", { name: "View PR JSON details", exact: true }).click();

  const dataFileJson = page.getByRole("dialog").getByRole("region", { name: "Data File Entry", exact: true });
  await expect(dataFileJson).toBeVisible();
  await expect(dataFileJson).not.toHaveText("Loading data file entry...");
  const jsonText = await dataFileJson.textContent();
  const parsed = JSON.parse(jsonText);
  expect(parsed.file).toBe("check-open-pr-updates.data.json");
  expect(parsed.entry).not.toBeNull();

  const userStateJson = page.getByRole("dialog").getByRole("region", { name: "User State Entry", exact: true });
  const userStateParsed = JSON.parse(await userStateJson.textContent());
  expect(userStateParsed.file).toBe("check-open-pr-updates.user-state.json");
  expect(Object.keys(userStateParsed.entry).sort()).toEqual(
    ["ackByRepo", "inReviewByRepo", "notesByPrNumber", "reverifyByRepo"].sort(),
  );

  await page.getByRole("button", { name: "Close PR JSON details" }).click();
  await expect(dataFileJson).not.toBeVisible();
});

test("Run & check's apply-label dropdown and a row's own apply-label dropdown share the same real labels list", async ({ page }) => {
  // Regression test for Phase 7's RepoLabelsProvider migration (see
  // REACT_MIGRATION_PLAN.md) - window.updateReactApplyLabelOptions (a push
  // into the old AppRoot's local state, feeding only the Run tab's dropdown)
  // and window.getAvailableRepoLabels (a pull PrActionsCell.jsx read on
  // every render) used to be two entirely separate bridges for the same
  // underlying list; this proves one real fetch now reaches both real,
  // already-mounted consumers through the one new Context.
  await page.goto("/");
  await waitForPrTable(page);

  // Override the suite-wide empty-labels mock (test.beforeEach, above)
  // just for this test - Playwright matches the most recently registered
  // handler for an overlapping pattern first.
  await page.route("**/view-prs/labels?*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, repo: "octocat/hello-world", labels: [{ name: "bug" }, { name: "enhancement" }] }),
    }),
  );

  await openSettings(page, "Run & check");
  await page.getByRole("button", { name: "Reload labels", exact: true }).click();

  const runFilterSelect = page.getByLabel("Apply existing GitHub label to selected PR(s)", { exact: true });
  await expect(runFilterSelect.getByRole("option", { includeHidden: true })).toHaveCount(3);
  await expect(runFilterSelect.getByRole("option", { name: "bug", exact: true, includeHidden: true })).toHaveCount(1);
  await closeSettings(page);

  // PR #1's own fixture already carries the "enhancement" label (see
  // e2e/fixtures/data.json) - its row's More menu correctly excludes that
  // one (PrActionsCell's existing-label filter), leaving just "bug",
  // proving both the shared-Context wiring and the per-row exclusion
  // logic together.
  await prTables(page)
    .getByRole("checkbox", { name: "Select PR #1", exact: true, includeHidden: true })
    .evaluateAll((checkboxes) => {
      checkboxes.forEach((checkbox) => {
        checkbox.closest("details").open = true;
      });
    });
  const menu = await openRowMenu(page, 1);
  const addLabel = menu.getByRole("group", { name: "Add label", exact: true });
  await expect(addLabel.getByRole("menuitem")).toHaveCount(1);
  await expect(addLabel.getByRole("menuitem", { name: "bug", exact: true })).toHaveCount(1);
  await expect(addLabel.getByRole("menuitem", { name: "enhancement", exact: true })).toHaveCount(0);
});

test("a failed In Review toggle reverts the checkbox back to its real state, instead of leaving it stuck on the click", async ({ page }) => {
  // Regression test for ROADMAP.md's documented bug ("checkbox's on-failure
  // revert ... currently dead code in the React path", fixed in
  // react-callbacks.helpers.js's handleCheckboxChange) - PrActionsCell.jsx's
  // checkbox is a fully controlled input with no local optimistic state, so
  // a failed toggle used to leave it showing the user's clicked (wrong)
  // state until some unrelated future re-render. Forces the real
  // POST /view-prs/ack call to fail, confirming the checkbox now snaps back
  // on its own right away.
  await page.goto("/");
  await waitForPrTable(page);

  await prTables(page)
    .getByRole("checkbox", { name: "Select PR #1", exact: true, includeHidden: true })
    .evaluateAll((checkboxes) => {
      checkboxes.forEach((checkbox) => {
        checkbox.closest("details").open = true;
      });
    });

  // In review is in the row's More menu now, worded from the PR's state;
  // still controlled, with no local optimistic state.
  const moreButton = prTables(page).getByRole("button", { name: "More actions for PR #1", exact: true }).first();
  const inReviewItem = page.getByRole("menu").getByRole("menuitem", { name: /^(Mark in review|Remove from in review)$/ });
  await moreButton.click();
  const before = await inReviewItem.textContent();

  await page.route("**/view-prs/ack", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: false, error: "simulated failure for this test" }),
    }),
  );

  await Promise.all([page.waitForResponse("**/view-prs/ack"), inReviewItem.click()]);
  // After the failed round-trip the menu still offers the same choice.
  await moreButton.click();
  await expect(inReviewItem).toHaveText(before);
  await page.keyboard.press("Escape");
});

test("React-owned label multi-select renders options from payload data and filtering by a checked label still works", async ({ page }) => {
  // Regression test for the first (and so far only) converted multi-select
  // dropdown - a structurally different case from every other Phase 2
  // field: its *options* are rebuilt from the PR payload on every data
  // (re)load (see FilterOptionsProvider.tsx), not just seeded once at
  // mount. React mounts directly into the existing #label-list container
  // (no wrapper span needed, unlike every static-option field converted so
  // far), so the pre-existing "change" listener delegated on that
  // container (see index.page.js, added before any of Phase 2 existed)
  // keeps working unmodified - this test also confirms that by actually
  // filtering, not just checking the checkbox's visual state.
  await page.goto("/");
  await waitForPrTable(page);

  await expect(prTables(page)).toContainText("Add welcome banner");
  await expect(prTables(page)).toContainText("Fix flaky test");

  await openFilterBar(page);
  const labelDropdownSummary = filterDropdownSummary(filterBarList(page, "Labels"));
  await labelDropdownSummary.click();

  const labelList = filterBarList(page, "Labels");
  await expect(labelList.getByRole("checkbox", { includeHidden: true })).toHaveCount(3);
  await expect(labelList).toContainText("enhancement");
  await expect(labelList).toContainText("bug");
  await expect(labelList).toContainText("dependencies");

  await labelList.getByLabel("enhancement", { exact: true }).check();
  await waitForFilterPersist(page);

  await expect(prTables(page)).toContainText("Add welcome banner");
  await expect(prTables(page)).not.toContainText("Fix flaky test");

  // Regression test for a real bug this conversion introduced (caught by
  // this exact reload, not by any jsdom test): renderPrData's React path
  // calls the vanilla filter-population pipeline *twice* per data load
  // (prDataTabOrchestrator's own side effect, then
  // populateFilterDropdownsForCurrentPayload right after, to cover the
  // React path's skipTableRender bypass). Both calls read "currently
  // checked" checkboxes from the DOM to seed the next render's selections.
  // Plain `root.render()` doesn't commit synchronously (React 18 batches
  // it) - without wrapping it in flushSync (see renderReactMultiSelectList
  // in the old react-app.jsx), the second call's DOM read saw the first call's
  // pre-commit (stale/unchecked) state and clobbered the just-restored
  // "enhancement" selection back to unchecked before this reload's first
  // paint. Confirmed by temporarily removing flushSync and seeing this
  // exact assertion fail.
  await page.reload();
  await waitForPrTable(page);
  await openFilterBar(page);
  await labelDropdownSummary.click();
  await expect(labelList.getByLabel("enhancement", { exact: true })).toBeChecked();

  // Reset so this test's filter doesn't hide PRs from whatever unrelated
  // test happens to load next against this suite's one shared webServer.
  await labelList.getByLabel("enhancement", { exact: true }).uncheck();
  await waitForFilterPersist(page);
});

test("React-owned exclude-label/author/assigned/approver multi-selects render from payload data and survive a persisted restore together", async ({ page }) => {
  // One representative test for the remaining four multi-selects converted
  // alongside label-list (see gotcha #4 in REACT_MIGRATION_PLAN.md), rather than one test per
  // field, following the same "batch" pattern as the Needs Attention rule
  // controls test above. Confirms both that options render from the PR
  // payload (author/assigned/approver derive display names differently
  // from label/exclude-label - via actorsMap - so this isn't guaranteed by
  // the label-list test alone) and that a persisted selection survives a
  // reload (the exact case gotcha #4's flushSync fix was needed for).
  await page.goto("/");
  await waitForPrTable(page);

  await openFilterBar(page);

  const excludeLabelList = filterBarList(page, "Excluded labels");
  const authorList = filterBarList(page, "Authors");
  const assignedList = filterBarList(page, "Assigned to");
  const approverList = filterBarList(page, "Approved by");
  // useMultiSelectDropdownClosing (AppShell; was index.page.js's
  // setupMultiSelectDropdownClosing until window-bridge elimination Phase 7.5) closes
  // every OTHER open <details class="multi-select-dropdown"> on any click
  // outside it - opening one dropdown, leaving it open, and then opening
  // the next closes the first, so each dropdown must be (re-)opened
  // immediately before the interaction that needs it visible.
  const openDropdown = (list) => filterDropdownSummary(list).click();

  await openDropdown(excludeLabelList);
  await expect(excludeLabelList.getByRole("checkbox", { includeHidden: true })).toHaveCount(3);

  await openDropdown(authorList);
  await expect(authorList.getByRole("checkbox", { includeHidden: true })).toHaveCount(3);
  // Display names come from resolveActorDisplayName, which resolves via a
  // server's people (data/actors.json), learned from *any* occurrence of a login
  // (assignee/approver/author alike) - since this fixture also lists
  // "octocat" as an assignee named "The Octocat" and "hubot" as an
  // approver named "Hubot", the author list shows those learned display
  // names too, not the raw logins.
  await expect(authorList).toContainText("The Octocat");
  await expect(authorList).toContainText("Hubot");

  await openDropdown(assignedList);
  await expect(assignedList.getByRole("checkbox", { includeHidden: true })).toHaveCount(1);
  await expect(assignedList).toContainText("The Octocat");

  await openDropdown(approverList);
  await expect(approverList.getByRole("checkbox", { includeHidden: true })).toHaveCount(2);
  await expect(approverList).toContainText("The Octocat");
  await expect(approverList).toContainText("Hubot");

  // Persist directly via the same /view-prs/user-defaults PUT "Apply
  // filters (local)" would send, rather than checking all four boxes and
  // clicking that button. These four categories AND together (see
  // persistUiOptionOverrides/applyLocalFilters in index.page.js) and
  // restoring now actually re-applies them on load (see gotcha #2), so
  // every selection below deliberately points at PR #1 (the only PR in
  // this fixture with a "The Octocat" author, assignee, *and* approver) -
  // any mismatched combination would filter every row out and leave no
  // <tr> for the reload-and-restore checks below to wait on.
  await page.evaluate(async () => {
    const current = await (await fetch("/view-prs/user-defaults")).json();
    await fetch("/view-prs/user-defaults", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(current?.overrides || {}),
        "exclude-label": "bug",
        author: ["octocat"],
        assigned: ["octocat"],
        approver: ["octocat"],
      }),
    });
  });

  await page.reload();
  await waitForPrTable(page);
  await openFilterBar(page);

  await openDropdown(excludeLabelList);
  await expect(excludeLabelList.getByLabel("bug", { exact: true })).toBeChecked();
  await openDropdown(authorList);
  await expect(authorList.getByLabel("The Octocat", { exact: true })).toBeChecked();
  await openDropdown(assignedList);
  await expect(assignedList.getByLabel("The Octocat", { exact: true })).toBeChecked();
  await openDropdown(approverList);
  await expect(approverList.getByLabel("The Octocat", { exact: true })).toBeChecked();

  // Reset so this test's filters don't affect whatever unrelated test
  // happens to load next against this suite's one shared webServer. Wait for
  // the restore's own debounced save to land first - it would otherwise be
  // able to write these restored filters back after the reset (see the
  // Run Script options test above).
  await waitForFilterPersist(page);
  await page.evaluate(async () => {
    const current = await (await fetch("/view-prs/user-defaults")).json();
    const overrides = { ...(current?.overrides || {}) };
    for (const key of ["exclude-label", "author", "assigned", "approver"]) {
      delete overrides[key];
    }
    await fetch("/view-prs/user-defaults", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(overrides),
    });
  });
});

test("React-owned thread-resolution allow/deny and change-filter ignore-author multi-selects render and survive a persisted restore", async ({ page }) => {
  // The four actor lists in Settings (Attention rules' allow/deny lists,
  // Change detection's ignore-author lists): options from the payload's
  // actors, and a saved selection restored after a reload.
  await page.goto("/");
  await waitForPrTable(page);

  await openSettings(page, "Attention rules");

  // Only the list the policy uses shows (see the dedicated test for that
  // below) - switch policies to reveal each list in turn.
  const allowList = page.getByRole("group", { name: "Allow PR authors to resolve threads started by", exact: true, includeHidden: true });
  const denyList = page.getByRole("group", { name: "Do not allow PR authors to resolve threads started by", exact: true, includeHidden: true });
  const ignoreCommentAuthorsList = page.getByRole("group", { name: "Ignore comments from these authors (GitHub logins)", exact: true, includeHidden: true });
  const ignoreReviewAuthorsList = page.getByRole("group", { name: "Ignore reviews from these authors (GitHub logins)", exact: true, includeHidden: true });
  const openDropdown = (list) => filterDropdownSummary(list).click();

  // The fixture's three PR authors, plus e2e-viewer from PR #2's review
  // threads.
  await page.selectOption("#attention-author-thread-resolution-mode", "allow-only");
  await expect(allowList.getByRole("checkbox", { includeHidden: true })).toHaveCount(4);
  await expect(allowList).toContainText("The Octocat");

  await page.selectOption("#attention-author-thread-resolution-mode", "deny-only");
  await expect(denyList.getByRole("checkbox", { includeHidden: true })).toHaveCount(4);
  await expect(denyList).toContainText("Hubot");

  await openSettings(page, "Change detection");
  await openDropdown(ignoreCommentAuthorsList);
  await expect(ignoreCommentAuthorsList.getByRole("checkbox", { includeHidden: true })).toHaveCount(4);
  await openDropdown(ignoreReviewAuthorsList);
  await expect(ignoreReviewAuthorsList.getByRole("checkbox", { includeHidden: true })).toHaveCount(4);

  // Persist directly via the same /view-prs/user-defaults shape
  // restoreUiOptionOverrides expects (allow/deny are top-level array keys;
  // the change-filter lists nest under "changeFilters" - see
  // restoreUiOptionOverrides in index.page.js), rather than driving all
  // four through checkbox clicks: the allow/deny lists are mutually
  // exclusive in the UI (only one mode's list is visible at a time), so
  // there's no single mode that would let a real click reach both. The
  // policy changes above save on a debounce first: let that land, or it
  // overwrites this PUT.
  await waitForFilterPersist(page);
  await page.evaluate(async () => {
    const current = await (await fetch("/view-prs/user-defaults")).json();
    await fetch("/view-prs/user-defaults", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(current?.overrides || {}),
        "attention-author-thread-resolution-allow": ["octocat"],
        "attention-author-thread-resolution-deny": ["hubot"],
        changeFilters: {
          ...(current?.overrides?.changeFilters || {}),
          ignoreCommentsFromAuthors: ["octocat"],
          ignoreReviewsFromAuthors: ["hubot"],
        },
      }),
    });
  });

  await page.reload();
  await waitForPrTable(page);
  await openSettings(page, "Attention rules");

  await page.selectOption("#attention-author-thread-resolution-mode", "allow-only");
  await expect(allowList.getByLabel("The Octocat", { exact: true })).toBeChecked();
  await page.selectOption("#attention-author-thread-resolution-mode", "deny-only");
  await expect(denyList.getByLabel("Hubot", { exact: true })).toBeChecked();
  await openSettings(page, "Change detection");
  await openDropdown(ignoreCommentAuthorsList);
  await expect(ignoreCommentAuthorsList.getByLabel("The Octocat", { exact: true })).toBeChecked();
  await openDropdown(ignoreReviewAuthorsList);
  await expect(ignoreReviewAuthorsList.getByLabel("Hubot", { exact: true })).toBeChecked();

  // Reset so this test's overrides don't affect whatever unrelated test
  // happens to load next against this suite's one shared webServer. Order
  // matters here: the policy change saves on a debounce, with every
  // field's live state (the restored picks still checked), so the
  // explicit delete-PUT below goes last, once all saves have landed - a
  // save landing between its GET and PUT would otherwise be overwritten
  // (or overwrite it).
  await openSettings(page, "Attention rules");
  await page.selectOption("#attention-author-thread-resolution-mode", "allow-all");
  await waitForFilterPersist(page);
  const [finalCleanupResponse] = await Promise.all([
    page.waitForResponse(
      (res) => res.url().includes("/view-prs/user-defaults") && res.request().method() === "PUT",
    ),
    page.evaluate(async () => {
      const current = await (await fetch("/view-prs/user-defaults")).json();
      const overrides = { ...(current?.overrides || {}) };
      delete overrides["attention-author-thread-resolution-allow"];
      delete overrides["attention-author-thread-resolution-deny"];
      if (overrides.changeFilters) {
        delete overrides.changeFilters.ignoreCommentsFromAuthors;
        delete overrides.changeFilters.ignoreReviewsFromAuthors;
      }
      await fetch("/view-prs/user-defaults", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(overrides),
      });
    }),
  ]);
  expect(finalCleanupResponse.ok()).toBe(true);
});

test("React-owned plain-metadata filter selects (PR difficulty, etc.) actually filter the table", async ({ page }) => {
  // Covers the "Any"-style selects (custom comments, other notes, PR
  // difficulty, stories, analysis of PR) converted via the generic
  // FilterOptionSelect component - see
  // REACT_MIGRATION_PLAN.md. Unlike almost every other Phase 2 field,
  // none of these ever had a vanilla "change" listener or a persisted
  // override (only read via .value when "Apply filters (local)" is
  // clicked), so there's no restore-race or event-delegation regression to
  // guard here.
  //
  // This also covers a real, pre-existing bug found and fixed alongside
  // this conversion (not caused by it, but caught while testing it):
  // deriveFilterPipelineState (pr-filter-pipeline.helpers.js) used to read
  // customComments/otherNotes/prDifficulty/(then) rallyStories/rallyLinks/
  // analysisOfPr off its input but never forward them into
  // buildRowFilterCriteria, so rowMatchesUiFilters always saw empty-string
  // criteria for all six fields regardless of what was selected - `git
  // log` showed "prDifficulty" had never appeared in that file's history,
  // confirming this predated any Phase 2 work. Fixed by forwarding all six
  // through. PR #1's fixture note (prDifficulty: "3") is the one
  // differentiator among the three fixture PRs.
  await page.goto("/");
  await waitForPrTable(page);

  await expect(prTables(page)).toContainText("Add welcome banner");
  await expect(prTables(page)).toContainText("Fix flaky test");

  await openFilterBar(page);
  await filterBar(page).getByLabel("PR difficulty", { exact: true }).selectOption("3");
  await waitForFilterPersist(page);

  await expect(prTables(page)).toContainText("Add welcome banner");
  await expect(prTables(page)).not.toContainText("Fix flaky test");

  // Reset so this test's filter doesn't hide PRs from whatever unrelated
  // test happens to load next against this suite's one shared webServer.
  await filterBar(page).getByLabel("PR difficulty", { exact: true }).selectOption("");
  await waitForFilterPersist(page);

  // Stories: PR #1's fixture notes use the pre-stories rallyStories list,
  // which the server converts to one name-only story.
  await filterBar(page).getByLabel("Stories", { exact: true }).selectOption("name-only");
  await waitForFilterPersist(page);
  await expect(prTables(page)).toContainText("Add welcome banner");
  await expect(prTables(page)).not.toContainText("Fix flaky test");

  await filterBar(page).getByLabel("Stories", { exact: true }).selectOption("name-and-url");
  await waitForFilterPersist(page);
  await expect(prTables(page)).not.toContainText("Add welcome banner");

  await filterBar(page).getByLabel("Stories", { exact: true }).selectOption("");
  await waitForFilterPersist(page);
});

test("PR author thread resolution policy select shows/hides its dependent allow/deny lists live, without a page reload", async ({ page }) => {
  // AttentionRulesSection shows the allow list only for "allow-only" and
  // the deny list only for "deny-only" (each list's dropdown summary is
  // what shows).
  await page.goto("/");
  await waitForPrTable(page);

  await openSettings(page, "Attention rules");

  const allowOptions = filterDropdownSummary(page.getByRole("group", { name: "Allow PR authors to resolve threads started by", exact: true, includeHidden: true }));
  const denyOptions = filterDropdownSummary(page.getByRole("group", { name: "Do not allow PR authors to resolve threads started by", exact: true, includeHidden: true }));
  await expect(allowOptions).toBeHidden();
  await expect(denyOptions).toBeHidden();

  await page.selectOption("#attention-author-thread-resolution-mode", "allow-only");
  await expect(allowOptions).toBeVisible();
  await expect(denyOptions).toBeHidden();

  await page.selectOption("#attention-author-thread-resolution-mode", "deny-only");
  await expect(allowOptions).toBeHidden();
  await expect(denyOptions).toBeVisible();

  await page.selectOption("#attention-author-thread-resolution-mode", "allow-all");
  await expect(allowOptions).toBeHidden();
  await expect(denyOptions).toBeHidden();
});

test("React-owned Review Stats controls render, respond to changes, and survive an unrelated stats re-render", async ({ page }) => {
  // Phase 3 (see REACT_MIGRATION_PLAN.md): the first slice of the Review
  // Stats tab converted to React. renderStatsView (index.page.js) used to
  // rebuild the controls from scratch (via `host.innerHTML = ""`) on
  // *every* stats render, the same discard-and-rebuild shape the old
  // vanilla multi-select lists had before Phase 2 converted those - so
  // mirroring Phase 1's #pr-sections approach, renderStatsView was changed
  // to never touch #stats-controls-root once React has mounted into it,
  // only the sibling #stats-content-root. This test's second half is the
  // actual regression guard: it sets a control value, forces a stats
  // re-render for a completely unrelated reason (switching tabs and
  // applying an unrelated filter), and confirms the value survived - if
  // renderStatsView still rebuilt the controls container, this would
  // reset the control back to its own default.
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Review stats" }).click();

  const controlsRoot = page.getByRole("group", { name: "Review statistics controls", exact: true, includeHidden: true });
  for (const name of ["Sort by", "Show"]) {
    await expect(controlsRoot.getByRole("combobox", { name, exact: true })).toHaveCount(1);
  }
  for (const name of ["Minimum comments", "Reviewers to list", "Start date", "End date"]) {
    await expect(controlsRoot.getByLabel(name, { exact: true })).toHaveCount(1);
  }

  const sortSelect = page.getByRole("combobox", { name: "Sort by", exact: true, includeHidden: true });
  await expect(sortSelect).toHaveValue("riskyApprovals");
  await sortSelect.selectOption("reviews");
  await expect(sortSelect).toHaveValue("reviews");

  const minCommentsInput = page.getByLabel("Minimum comments", { exact: true });
  await minCommentsInput.fill("4");
  await minCommentsInput.blur();
  await expect(minCommentsInput).toHaveValue("4");

  // Tag the actual DOM node (not just its displayed value, which vanilla's
  // createStatsControls() would also get right since it reads from the
  // same underlying statsViewState - only a survived DOM node reference
  // proves renderStatsView didn't tear the React-mounted subtree down and
  // let vanilla silently rebuild an equivalent-looking replacement).
  await sortSelect.evaluate((node) => {
    node.dataset.e2eIdentityMarker = "still-the-same-node";
  });

  // Force an unrelated stats re-render: switch to PR data, apply a
  // local filter in the filter bar (which re-renders the whole PR data view, including
  // review stats), then come back.
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("1");
  await waitForFilterPersist(page);
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await page.getByRole("tab", { name: "Review stats" }).click();

  await expect(page.getByRole("combobox", { name: "Sort by", exact: true, includeHidden: true })).toHaveValue("reviews");
  await expect(page.getByLabel("Minimum comments", { exact: true })).toHaveValue("4");
  await expect(page.getByRole("combobox", { name: "Sort by", exact: true, includeHidden: true })).toHaveAttribute(
    "data-e2e-identity-marker",
    "still-the-same-node",
  );

  // Reset so this test's filter/stats state doesn't affect whatever
  // unrelated test happens to load next against this suite's one shared
  // webServer.
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("");
  await waitForFilterPersist(page);
});

test("React-owned Review Stats content renders cards/table and \"View in table\" navigates to the React-owned PR table correctly", async ({ page }) => {
  // Phase 3 (see REACT_MIGRATION_PLAN.md): the second slice of the Review
  // Stats tab converted to React - <ReviewStatsContent /> (summary cards,
  // chart visuals wrapper, reviewer table, trend note), replacing
  // pr-review-stats-summary.component.js's renderStatsSummaryAndTable().
  //
  // This is also a real regression fix, not just a port: the vanilla
  // "View in table" button (on a card's expandable sources) built its own
  // ad hoc DOM-navigation logic inline, directly mutating `.hidden`/
  // textContent on the PR table's insights row - exactly the kind of
  // direct mutation that does nothing once React owns that row (the same
  // bug class Author Insights' own "View in table" button already hit and
  // was fixed for, via a 'pr-navigate-to-insights' CustomEvent - see
  // state/useNavigateToPrInTable.tsx). Review
  // Stats' button was never fixed the same way; this conversion routes it
  // through that same already-React-safe helper instead of rebuilding the
  // broken version a third time.
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Review stats" }).click();

  // "PRs" only counts every row unconditionally when there's no
  // active date-range filter (see buildReviewerStats in
  // pr-review-stats-aggregation.helpers.ts) - statsViewState defaults to a
  // recent start date that excludes this fixture's Jan 2026 PRs, so clear
  // it to get a predictable count.
  const startDateInput = page.getByLabel("Start date", { exact: true });
  await startDateInput.fill("");
  await startDateInput.blur();

  const contentRoot = page.getByRole("region", { name: "Review statistics", exact: true, includeHidden: true });
  for (const cardName of ["PRs", "Comments on others' PRs", "Approvals", "Useful comments"]) {
    await expect(contentRoot.getByRole("group", { name: cardName, exact: true })).toBeVisible();
  }

  const filteredRowsCard = contentRoot.getByRole("group", { name: "PRs", exact: true });
  await expect(filteredRowsCard.getByText("3", { exact: true })).toBeVisible();
  await expect(filteredRowsCard).toContainText("Every stored PR");

  await filteredRowsCard.getByText(/^Show the (PR|\d+ PRs)$/).click();
  const viewInTableButton = filteredRowsCard.getByRole("button", { name: "View in table", exact: true }).first();
  await expect(viewInTableButton).toBeVisible();
  await viewInTableButton.click();

  // Regression assertion: this used to silently do nothing under a
  // React-owned PR table (the insights never actually showed, even though
  // the vanilla code "succeeded" at finding the link and scrolling to it) -
  // now it both switches tabs and shows the PR in the detail pane, which
  // sits outside the sections, so it shows whichever section the row is in.
  await expect(page.getByRole("tabpanel", { name: "Pull requests", exact: true, includeHidden: true })).toBeVisible();
  await expect(detailPane(page).getByRole("tablist", { name: /^PR #\d+ details$/ })).toBeVisible();
});

test("Review stats: a column chosen in the Columns menu is kept after a reload; a narrow window scrolls the table, not the page", async ({ page }) => {
  // Starts from no saved choices, and leaves none even if a check fails.
  await clearSavedSettings(page.request, ["reviewStatsColumns"]);
  try {
    await page.goto("/");
    await waitForPrTable(page);
    await page.getByRole("tab", { name: "Review stats" }).click();
    const table = page.getByRole("table", { name: "Reviewers", exact: true });
    await expect(table.getByRole("columnheader", { name: "Comments", exact: true })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Thread comments", exact: true })).toHaveCount(0);

    await page.locator(".stats-columns summary").click();
    const saved = page.waitForResponse((response) => response.url().includes("/view-prs/user-defaults") && response.request().method() === "PUT");
    await page.getByRole("checkbox", { name: "Thread comments", exact: true }).check();
    await saved;
    await expect(table.getByRole("columnheader", { name: "Thread comments", exact: true })).toBeVisible();

    // Without the browser copy (a fresh browser), user-defaults.json still has it.
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await waitForPrTable(page);
    await page.getByRole("tab", { name: "Review stats" }).click();
    await expect(table.getByRole("columnheader", { name: "Thread comments", exact: true })).toBeVisible();
    const { overrides } = await (await page.request.get("/view-prs/user-defaults")).json();
    expect(overrides.reviewStatsColumns).toEqual({ threadComments: true });

    // At 600px the table scrolls in its box, the headings unbroken, and
    // the page itself doesn't scroll sideways.
    await page.setViewportSize({ width: 600, height: 900 });
    const widths = await page.evaluate(() => {
      const box = document.querySelector(".stats-table-scroll");
      const headings = [...document.querySelectorAll(".stats-table thead th")];
      // The lines a one-word heading's text takes (its own text, not its
      // tooltip's hidden description).
      const lines = (th) => {
        const range = document.createRange();
        range.selectNodeContents(th.querySelector(".stats-explained"));
        return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
      };
      return {
        boxScrolls: box.scrollWidth > box.clientWidth,
        pageScrolls: document.documentElement.scrollWidth > window.innerWidth,
        reviewerSticky: getComputedStyle(headings[0]).position,
        oneWordLines: headings.filter((th) => !th.querySelector(".stats-explained").textContent.trim().includes(" ")).map(lines),
      };
    });
    expect(widths).toMatchObject({ boxScrolls: true, pageScrolls: false, reviewerSticky: "sticky" });
    // "Reviewer", "Comments"... each on one line, not "Revi / ewe / r".
    expect(widths.oneWordLines.length).toBeGreaterThan(2);
    expect(new Set(widths.oneWordLines)).toEqual(new Set([1]));
  } finally {
    await clearSavedSettings(page.request, ["reviewStatsColumns"]);
  }
});

test("Review stats: a card's label and a column heading say how they're counted, on hover and on focus", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Review stats" }).click();
  const tooltip = page.locator(".ui-tooltip");

  const heading = page.getByRole("table", { name: "Reviewers", exact: true }).getByRole("columnheader", { name: "Risky approvals", exact: true });
  await heading.locator(".stats-explained").hover();
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText("Their approvals after which the PR got a comment, review, change request or commit.");

  // From the keyboard: the card's label takes focus and opens its own.
  await page.mouse.move(0, 0);
  await expect(tooltip).toBeHidden();
  const approvalsLabel = page.getByRole("group", { name: "Approvals", exact: true }).locator(".ui-tooltip-target");
  await approvalsLabel.focus();
  await expect(tooltip).toHaveText(/^Approvals of PRs\. Risky: /);
  await page.keyboard.press("Escape");
  await expect(tooltip).toBeHidden();
});

test("Review stats: an empty table says why in its one row, and Clear dates clears the start date", async ({ page }) => {
  // The fixture's PRs are from Jan 2026, before the default start date
  // (three months back), and have no reviewer activity anyway.
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Review stats" }).click();

  const table = page.getByRole("region", { name: "Review statistics", exact: true }).getByRole("table");
  await expect(table.getByRole("row")).toHaveCount(2); // the headings and the empty row
  await expect(table).toContainText(/No reviewer activity since [A-Z][a-z]{2} \d{1,2}, \d{4}\./);

  await table.getByRole("button", { name: "Clear dates", exact: true }).click();
  await expect(page.getByLabel("Start date", { exact: true })).toHaveValue("");
  // The button is gone; focus is on the table, not lost.
  await expect(table).toBeFocused();
  await expect(table).toContainText("No reviewer activity yet: no one has commented on or reviewed someone else's PR.");
  await expect(table.getByRole("button")).toHaveCount(0);
});

test("React-owned Author Insights selector renders options, changes the selected author, and survives an unrelated re-render", async ({ page }) => {
  // Phase 3 (see REACT_MIGRATION_PLAN.md), then Track C: the Author
  // Insights tab's "Author" selector converted to React, then (Track C)
  // switched from an incrementing-`key` remount (needed while it held its
  // own local `useState` seeded from a pushed prop) to a plain
  // Context-controlled input - `payload`/`selectedAuthorLogin` are read
  // live from PrDataContext on every render, so there's no local state to
  // go stale and nothing to force-remount anymore. The DOM node itself is
  // now expected to be stable across an unrelated re-render (same as the
  // Review Stats controls test's identity check), unlike when this test
  // was first written. The real regression this guards is structural:
  // renderAuthorInsights (pr-author-insights.component.js) used to rebuild
  // the selector via the *same* `host.innerHTML = ""` that rebuilt every
  // other section - if that still covered #author-insights-selector-root,
  // the static container React mounted into would be destroyed and
  // recreated on the next render, leaving the old react-app.jsx's mount holding a
  // reference to a detached node - the selector would silently vanish from
  // the page after any unrelated re-render, not just fail to preserve a
  // value.
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Authors" }).click();

  const select = authorPicker(page);
  await expect(select).toBeVisible();
  const options = await authorOptions(page);
  expect(await options.count()).toBeGreaterThan(1);

  await options.nth(1).click();
  const selectedValue = await select.inputValue();
  await expect(page.getByRole("region", { name: "Selected author", exact: true }).getByRole("list", { name: "Counts", exact: true })).toBeVisible();

  // Force an unrelated author-insights re-render: switch to PR data,
  // apply an unrelated local filter in the filter bar (which re-renders the whole PR data
  // view, including author insights via the same pipeline as review
  // stats), then come back.
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("1");
  await waitForFilterPersist(page);
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await page.getByRole("tab", { name: "Authors" }).click();

  await expect(select).toBeVisible();
  await expect(select).toHaveValue(selectedValue);

  // Reset so this test's filter doesn't affect whatever unrelated test
  // happens to load next against this suite's one shared webServer.
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("");
  await waitForFilterPersist(page);
});

test("React-owned Author Insights \"created PRs\" section updates on author switch and survives an unrelated re-render", async ({ page }) => {
  // Phase 3 (see REACT_MIGRATION_PLAN.md): the Author Insights tab's "PRs
  // created by this author" section converted to React
  // (<AuthorCreatedPrsSection />, wrapping the existing vanilla DOM
  // builder via a ref rather than reimplementing its several helper
  // dependencies in JSX - same choice as Review Stats' chart visuals).
  //
  // The first assertion here is a real regression this conversion could
  // have introduced and didn't catch until manual browser testing:
  // switching authors calls renderAuthorInsights again with the *same*
  // `rows` array reference (authorInsightsState.latestRows, unchanged),
  // so a naive `useEffect(..., [rows])` dependency would never re-run and
  // the section would keep showing the previously-selected author's PRs.
  // Fixed by mounting with an incrementing `key` on every update call
  // (forcing a fresh mount, not just a prop diff) - same shape as
  // AuthorInsightsSelector.
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Authors" }).click();

  const createdRoot = page.getByRole("region", { name: "Author's created PRs", exact: true, includeHidden: true });
  await expect(createdRoot.getByRole("heading", { name: "PRs created by this author", exact: true })).toBeVisible();

  const optionCount = await (await authorOptions(page)).count();
  expect(optionCount).toBeGreaterThan(1);

  const textForEachAuthor = [];
  for (let i = 0; i < optionCount; i++) {
    await (await authorOptions(page)).nth(i).click();
    textForEachAuthor.push(await createdRoot.textContent());
  }
  // Every author's fixture PR is different, so the section's content must
  // actually change each time, not get stuck on whichever author was
  // selected first.
  expect(new Set(textForEachAuthor).size).toBe(optionCount);

  // Select PR #1's own author before filtering the table down to PR #1 -
  // renderAuthorInsights resets the selected author to the first
  // remaining option whenever the current selection isn't among the
  // authors left after a filter, so filtering to PR #1 while a
  // *different* author was selected would legitimately change the
  // selection for reasons unrelated to what this test is guarding
  // against. Selecting PR #1's author first keeps the selection stable
  // across the filter, so any change in the section afterward is
  // actually the regression this test exists to catch.
  await pickAuthor(page, "The Octocat");
  const pr1AuthorText = await createdRoot.textContent();

  // Force an unrelated author-insights re-render: switch to PR data,
  // apply an unrelated local filter in the filter bar, then come back - the created-PRs
  // container must still be present and showing the same author's PRs
  // (not vanished, per the container-split fix's own regression class -
  // see the sibling Author Insights selector test above for the same
  // class of bug caught the same way).
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("1");
  await waitForFilterPersist(page);
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await page.getByRole("tab", { name: "Authors" }).click();

  await expect(createdRoot.getByRole("heading", { name: "PRs created by this author", exact: true })).toBeVisible();
  await expect(createdRoot).toHaveText(pr1AuthorText);

  // Reset so this test's filter doesn't affect whatever unrelated test
  // happens to load next against this suite's one shared webServer.
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("");
  await waitForFilterPersist(page);
});

test("React-owned Author Insights header updates on author switch and survives an unrelated re-render", async ({ page }) => {
  // Phase 3 (see REACT_MIGRATION_PLAN.md): the "Showing insights for
  // <author>" header converted to React (<AuthorInsightsHeader />, mounted
  // into #author-insights-header-root, same container-split approach as
  // the selector/created-PRs sections). The regression this guards against
  // is the same structural one those tests guard against: renderAuthorInsights
  // used to rebuild every section (including this header) via the same
  // `host.innerHTML = ""` that rebuilt #author-insights-content-root - if
  // that coverage regressed to include #author-insights-header-root again,
  // the mounted React root's container would be destroyed on the next
  // render and the header would vanish after any unrelated re-render.
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Authors" }).click();

  const headerRoot = page.getByRole("region", { name: "Selected author", exact: true, includeHidden: true });
  const header = headerRoot.locator(".author-insights-selected");
  await expect(header).toBeVisible();

  const optionCount = await (await authorOptions(page)).count();
  expect(optionCount).toBeGreaterThan(1);

  const textForEachAuthor = [];
  for (let i = 0; i < optionCount; i++) {
    await (await authorOptions(page)).nth(i).click();
    textForEachAuthor.push(await header.textContent());
  }
  // Every author's name is different, so the header's text must actually
  // change each time, not get stuck on whichever author was selected first.
  expect(new Set(textForEachAuthor).size).toBe(optionCount);

  await pickAuthor(page, "The Octocat");
  const headerText = await header.textContent();

  // Force an unrelated author-insights re-render: switch to PR data,
  // apply an unrelated local filter in the filter bar, then come back.
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("1");
  await waitForFilterPersist(page);
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await page.getByRole("tab", { name: "Authors" }).click();

  await expect(header).toBeVisible();
  await expect(header).toHaveText(headerText);

  // Reset so this test's filter doesn't affect whatever unrelated test
  // happens to load next against this suite's one shared webServer.
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("");
  await waitForFilterPersist(page);
});

test("Authors: the picker narrows to what's typed and picks from the keyboard; the header shows the author and their counts", async ({ page }) => {
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Authors" }).click();
  const picker = authorPicker(page);
  const list = page.getByRole("listbox", { name: "Author", exact: true });
  await expect(picker).toBeVisible();
  await expect(list).toBeHidden();

  // Typing narrows the list (by login too); Enter picks the first match.
  await picker.fill("hub");
  await expect(list).toBeVisible();
  await expect(list.getByRole("option")).toHaveCount(1);
  await expect(list.getByRole("option")).toHaveAccessibleName(/^Hubot( |$)/);
  await page.keyboard.press("Enter");
  await expect(picker).toHaveValue("Hubot");
  await expect(list).toBeHidden();
  await expect(picker).toBeFocused();

  const header = page.getByRole("region", { name: "Selected author", exact: true });
  await expect(header.locator(".author-insights-selected-name")).toHaveText(/^Hubot/);
  await expect(header.getByRole("list", { name: "Counts", exact: true }).getByRole("listitem").first()).toHaveText(/^\d+ open PRs?$/);
  await expect(header.getByRole("listitem").nth(1)).toHaveText(/^\d+ merged$/);
  // Once the author's comments have loaded.
  await expect(header.getByRole("listitem").nth(2)).toHaveText(/^\d+ comments? saved$/);

  // Down opens it on the picked author; Escape closes it without a change.
  await page.keyboard.press("ArrowDown");
  await expect(list).toBeVisible();
  const activeId = await picker.getAttribute("aria-activedescendant");
  await expect(page.locator(`[id="${activeId}"]`)).toHaveAccessibleName(/^Hubot( |$)/);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(picker).toHaveValue("Hubot");

  // Nothing matching says so.
  await picker.fill("no-such-author-zzz");
  await expect(list).toContainText("No authors match");
  await page.keyboard.press("Escape");
  await expect(picker).toHaveValue("Hubot");
});

test("React-owned Author Insights PR-linked notes section survives an unrelated re-render", async ({ page }) => {
  // Phase 3 (see REACT_MIGRATION_PLAN.md): the "PR-linked custom comments
  // and sentiment" section converted to React (<AuthorInsightsNotesSection />,
  // mounted into #author-insights-notes-root, wrapping the existing
  // vanilla DOM builder via a ref - same choice as the created-PRs
  // section, since it depends on the same PR-link/meta-formatting
  // helpers). Unlike the created-PRs section, this component receives a
  // freshly-computed `selectedAuthor` object as a prop on every render
  // (see AuthorInsightsNotesSection.tsx's own comment), so it needs no
  // incrementing `key` - a plain effect dependency array already re-runs
  // on every author switch. This test guards the same structural
  // container-split regression as the header/selector/created-PRs tests:
  // the section must not vanish after an unrelated re-render.
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Authors" }).click();

  const notesRoot = page.getByRole("region", { name: "Author's PR notes", exact: true, includeHidden: true });
  await expect(notesRoot.getByRole("heading", { name: "PR-linked custom comments and sentiment", exact: true })).toBeVisible();
  await expect(notesRoot).toContainText("PR-linked custom comments and sentiment");

  // Force an unrelated author-insights re-render: switch to PR data,
  // apply an unrelated local filter in the filter bar, then come back.
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("1");
  await waitForFilterPersist(page);
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await page.getByRole("tab", { name: "Authors" }).click();

  await expect(notesRoot.getByRole("heading", { name: "PR-linked custom comments and sentiment", exact: true })).toBeVisible();
  await expect(notesRoot).toContainText("PR-linked custom comments and sentiment");

  // Reset so this test's filter doesn't affect whatever unrelated test
  // happens to load next against this suite's one shared webServer.
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("");
  await waitForFilterPersist(page);
});

test("React-owned Author Insights manual comments composer can save and edit a comment, and survives an unrelated re-render", async ({ page }) => {
  // Phase 3 (see REACT_MIGRATION_PLAN.md): the "Manual author comments"
  // composer/list converted to React (<AuthorInsightsCommentsSection />,
  // reusing #author-insights-content-root, wrapping the existing vanilla
  // builder via a ref - same choice as the created-PRs/notes sections).
  // This is the highest-risk conversion in Author Insights: it owns
  // mutable draft state and issues real save/edit POST requests (against
  // this suite's isolated per-run DATA_DIR, not real data - see
  // playwright.config.js). The save/edit round-trip below exercises those
  // side effects end-to-end, not just static rendering; the final section
  // exercises the same structural container-split regression the
  // header/notes/created-PRs tests guard against.
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Authors" }).click();

  await pickAuthor(page, "The Octocat");

  const commentsRoot = page.getByRole("region", { name: "Author comments", exact: true, includeHidden: true });
  const textarea = commentsRoot.getByPlaceholder("Add a manual comment about this author...");
  const saveButton = commentsRoot.getByRole("button", { name: "Save comment", exact: true });

  const noteText = `e2e manual comment ${Date.now()}`;
  await textarea.fill(noteText);
  await saveButton.click();

  // The save success handler immediately triggers a full renderAuthorInsights
  // re-render (rebuilding this section from scratch, including the status
  // span), so "Saved." is too ephemeral to reliably observe here - the
  // saved comment actually showing up in the rebuilt list is the real proof
  // the save round-trip worked.
  const item = commentsRoot.getByRole("listitem").filter({ hasText: noteText });
  await expect(item).toBeVisible();

  // Edit the just-saved comment.
  await item.getByRole("button", { name: "Edit", exact: true }).click();
  const editedText = `${noteText} (edited)`;
  const editTextarea = item.getByRole("textbox");
  await editTextarea.fill(editedText);
  await item.getByRole("button", { name: "Save changes", exact: true }).click();

  const editedItem = commentsRoot.getByRole("listitem").filter({ hasText: editedText });
  await expect(editedItem).toBeVisible();

  // Force an unrelated author-insights re-render: switch to PR data,
  // apply an unrelated local filter in the filter bar, then come back - the comments
  // container must not vanish, and the saved comment must still be there.
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("1");
  await waitForFilterPersist(page);
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await page.getByRole("tab", { name: "Authors" }).click();

  await expect(commentsRoot.getByRole("heading", { name: "Manual author comments", exact: true })).toBeVisible();
  await expect(commentsRoot.getByRole("listitem").filter({ hasText: editedText })).toBeVisible();

  // Reset so this test's filter doesn't affect whatever unrelated test
  // happens to load next against this suite's one shared webServer.
  await page.getByRole("tab", { name: "Pull requests" }).click();
  await openFilterBar(page);
  await filterBar(page).getByLabel("PRs", { exact: true }).fill("");
  await waitForFilterPersist(page);
});

test("typing in the Author Insights manual comment composer isn't blocked by a synchronous dirty-fields recompute", async ({ page }) => {
  // Regression coverage for a real lag bug: AuthorInsightsDraftsProvider's
  // bump() used to call window.recomputeDirtyPrSectionsFields?.() -  a real
  // scan plus a DOM re-render of #auto-render-blocked-pr-links - directly
  // inside updateComposerDraft/updateEditDraft, the same synchronous call
  // stack as the composer textarea's own per-keystroke local setState.
  // React batches both into one commit, so it couldn't paint the typed
  // character until that whole handler (including the recompute) finished -
  // every keystroke was visibly delayed. Deferred to a useEffect instead
  // (same pattern NotesDirtyProvider.tsx's own write path already used
  // correctly), so the recompute runs after React has already painted.
  await page.goto("/");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Authors" }).click();
  await expect(page.getByRole("tabpanel", { name: "Authors", exact: true, includeHidden: true })).toBeVisible();

  const composer = page.getByPlaceholder("Add a manual comment about this author...");
  await expect(composer).toBeVisible();
  await composer.click();

  const start = Date.now();
  await composer.pressSequentially("regression check", { delay: 0 });
  const elapsedMs = Date.now() - start;
  await expect(composer).toHaveValue("regression check");
  // Generous ceiling (not a tight perf assertion) - this is here to catch
  // a reintroduced synchronous-recompute-in-the-hot-path regression, which
  // was ~2.4x slower than the fixed version even against this suite's tiny
  // fixture dataset, not to pin down exact timing.
  expect(elapsedMs).toBeLessThan(2000);

  await composer.fill("");
});

test("typing an unsaved Author Insights comment draft holds back a real data poll until the draft is cleared", async ({ page }) => {
  // Regression test for Phase 7 (see REACT_MIGRATION_PLAN.md): the Author
  // Insights manual-comment composer/edit drafts used to live only in a
  // vanilla module-scope object, read by pr-auto-render-blocking.helpers.ts's
  // getBlockingAuthorInsightsLogins to decide whether a background poll
  // must be deferred instead of silently discarding an unsaved comment
  // draft. They're AuthorInsightsDraftsProvider Context state now, read by
  // AutoRenderBlockingSync (window-bridge elimination Phase 7.4). Test-only
  // bridge removal: this used to read window.getAuthorInsightsDraftsSnapshot;
  // it now checks the real outcome - a real poll (changeServerData) is
  // held back, with an "Author:" chip, until the draft is cleared.
  await page.goto("/?dataPollMs=300");
  await waitForPrTable(page);
  await page.getByRole("tab", { name: "Authors" }).click();
  const indicator = page.getByRole("status", { name: "Auto update paused", exact: true, includeHidden: true });

  await pickAuthor(page, "The Octocat");

  const textarea = page.getByRole("region", { name: "Author comments", exact: true, includeHidden: true }).getByPlaceholder("Add a manual comment about this author...");
  await textarea.fill("an unsaved draft left during this test");
  await changeServerData(page);
  await expect(indicator).toBeVisible();
  await expect(page.getByRole("button", { name: "Author: The Octocat" })).toBeVisible();

  // Clear it back out (drafts are client-side; nothing to restore on the
  // server) and blur: the held-back poll applies and the indicator goes away.
  await textarea.fill("");
  await textarea.blur();
  await expect(indicator).toBeHidden();
});

test("React-owned Backfill status badges render and survive a status refresh", async ({ page }) => {
  // Tools › Backfill's status badges (BackfillBadges). Only exercises
  // the read-only status GET (opening the section and "Refresh status"
  // both just reload status - this test never starts or stops the actual
  // backfill process).
  await page.goto("/");
  await openSettings(page, "Backfill");

  const badgeHost = page.getByRole("group", { name: "Backfill status badges", exact: true, includeHidden: true });
  const badges = badgeHost.getByText(/^Backfill: /);
  await expect(badges.first()).toBeVisible();
  await expect(badges.first()).toHaveText(/Backfill: (running|stopped)/);

  // Refresh status - a real GET request against this suite's isolated
  // per-run server, not a destructive action - and confirm the badges are
  // still there afterward (not vanished, the structural regression class
  // every other Phase 3 conversion's own tests guard against).
  await page.getByRole("button", { name: "Refresh status", exact: true }).click();
  await expect(badges.first()).toBeVisible();
  await expect(badges.first()).toHaveText(/Backfill: (running|stopped)/);
});

test("Tools › Backfill's details and log text replace their loading placeholders from BackfillStatusProvider's state", async ({ page }) => {
  // Window-bridge elimination Phase 4 (see WINDOW_BRIDGE_ELIMINATION_PLAN.md):
  // the badges, details text and log text live in <BackfillStatusProvider />,
  // which the Tools drawer's Backfill section reads via Context. jsdom
  // covers the Provider
  // and each consumer separately; this proves the real wired path, from a
  // real status GET through the Provider's state into the real DOM. Only the
  // read-only status/log GETs run - the backfill process is never started.
  await page.goto("/");
  await openSettings(page, "Backfill");

  await expect(page.getByRole("region", { name: "Backfill status details", exact: true, includeHidden: true })).not.toHaveText("Loading backfill status...");
  await expect(page.getByRole("region", { name: "Backfill status details", exact: true, includeHidden: true })).not.toHaveText("");
  await expect(page.getByRole("region", { name: "Backfill log", exact: true, includeHidden: true })).not.toHaveText("Loading backfill log...");
  await expect(page.getByRole("region", { name: "Backfill log", exact: true, includeHidden: true })).not.toHaveText("");

  // The log's "Refresh log" button is enabled from the Provider's button state.
  await expect(page.getByRole("button", { name: "Refresh log", exact: true, includeHidden: true })).toBeEnabled();
});

test("opening Tools › Backfill and leaving it idle does not trigger a status/log refetch loop", async ({ page }) => {
  // useBackfillAutoRefresh lists useBackfillActions()'s
  // triggerBackfillTabLoad as an effect dependency and re-fetches whenever
  // that function's identity changes while the section is showing - and each
  // fetch updates state that re-renders its caller. So a single unstable
  // dependency anywhere in the provider chain would turn this section into a
  // request loop. jsdom pins the identity (useBackfillActions.test.jsx); this
  // proves it from the network side in a real browser. Read-only GETs only.
  const counts = { status: 0, log: 0 };
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() !== "GET") return;
    if (url.pathname === "/view-prs/backfill") counts.status += 1;
    if (url.pathname === "/view-prs/backfill/log") counts.log += 1;
  });

  await page.goto("/");
  await openSettings(page, "Backfill");
  await expect(page.getByRole("region", { name: "Backfill status details", exact: true, includeHidden: true })).not.toHaveText("Loading backfill status...");

  // Sit idle long enough that a loop would pile up dozens of requests.
  await page.waitForTimeout(3000);

  // A page load plus one opening: a handful at most, never a stream.
  expect(counts.status).toBeGreaterThan(0);
  expect(counts.status).toBeLessThanOrEqual(5);
  expect(counts.log).toBeLessThanOrEqual(5);
});

test("Tools › Action log loads its entries on its very first opening, not just on a second one", async ({ page }) => {
  // Deferred-items follow-up, item 5 (see REACT_MIGRATION_PLAN.md):
  // ActionLogSection is lazy-loaded, mounting only once its section is
  // first opened - pr-management-tabs.helpers.js's tab-click handler
  // calls window.triggerActionLogLoad?.() synchronously on click, which
  // used to work because the component (and its bridge) was always
  // eagerly mounted well before any click. Lazily mounting it broke that:
  // the click's trigger call fired before the async chunk/component had
  // mounted to register the bridge, so it silently no-op'd - the fetch
  // this test waits for simply never happened, forever, on a real first
  // visit. (Asserting the *rendered text* instead would not have caught
  // this: "No actions logged yet." is shown both when the log is
  // genuinely empty and when it was never fetched at all - the same text
  // either way.) No jsdom unit test could catch this - it's a real
  // mount-timing race, not logic - which is exactly why this suite exists.
  // Fixed by having the component load itself on mount instead of relying
  // solely on the external trigger; this guards against a regression.
  await page.goto("/");

  const [response] = await Promise.all([
    page.waitForResponse(
      (res) => res.url().includes("/view-prs/action-log") && res.request().method() === "GET",
    ),
    openSettings(page, "Action log"),
  ]);
  expect(response.ok()).toBe(true);
});

test("Tools › Action log lists background runs and your actions one line each, filtered, with the rest folded", async ({ page }) => {
  const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
  await page.route("**/view-prs/action-log", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        entries: [
          { action: "job/quickCheck", kind: "quickCheck", origin: "background", ok: true, triggeredAt: minutesAgo(2), timestamp: minutesAgo(2), durationMs: 3200, detail: { repos: ["acme/api", "acme/web"], reposCheckedCount: 2, newPendingOpenCount: 1 } },
          { action: "job/autoRefresh", kind: "autoRefresh", origin: "background", skipped: true, ok: null, triggeredAt: minutesAgo(9), timestamp: minutesAgo(9), detail: { reason: "circuit-open", message: "auto refresh circuit open for acme/web", repos: ["acme/web"] } },
          { action: "post/ack", ok: false, error: "gh auth expired", triggeredAt: minutesAgo(20), timestamp: minutesAgo(20), durationMs: 900, detail: { repo: "acme/api", prNumber: 12 } },
        ],
      }),
    }),
  );
  await page.goto("/");
  await openSettings(page, "Action log");

  const entries = page.getByRole("list", { name: "Action log entries" }).getByRole("listitem");
  await expect(entries).toHaveCount(3);
  await expect(entries.nth(0)).toContainText("Quick check");
  await expect(entries.nth(0)).toContainText("Background");
  await expect(entries.nth(0)).toContainText("2 repos checked · 1 open changed");
  await expect(entries.nth(1)).toContainText("Skippedacme/webauto refresh circuit open for acme/web");
  await expect(entries.nth(2)).toContainText("You");
  await expect(entries.nth(2)).toContainText("gh auth expired");

  await page.getByLabel("Outcome", { exact: true }).selectOption("problems");
  await expect(entries).toHaveCount(2);
  await page.getByLabel("Who", { exact: true }).selectOption("you");
  await expect(entries).toHaveCount(1);
  await expect(page.getByText("Showing 1 of 3")).toBeVisible();

  // Its details, folded under its line.
  await expect(entries.nth(0).getByText("prNumber")).toBeHidden();
  await entries.nth(0).locator("summary").click();
  await expect(entries.nth(0).getByText("prNumber")).toBeVisible();

  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(entries).toHaveCount(3);
});

test("a row whose last refresh failed says so, with how old its data is, and Retry updates it", async ({ page }) => {
  // The scheduler state's refreshFailures, as its live frames bring them
  // (RequestActivityProvider's pr-active-progress-update) - a real failing
  // refresh needs gh failing, which this server can't be made to. The live
  // connection is blocked, so a real frame can't replace them meanwhile.
  await page.route("**/view-prs/events", (route) => route.abort());
  const runRequests = [];
  await page.route("**/view-prs/run", (route) => {
    runRequests.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, output: "" }) });
  });
  await page.goto("/");
  await waitForPrTable(page);
  await page.evaluate(() => {
    const at = new Date().toISOString();
    window.dispatchEvent(
      new CustomEvent("pr-active-progress-update", {
        detail: {
          activePrNumbers: [],
          queuedPrNumbers: [],
          refreshFailures: { "octocat/hello-world": { at, since: at, error: "simulated failure", prNumbers: ["1"] } },
          unreachablePrs: {},
        },
      }),
    );
  });

  const retry = page.getByRole("button", { name: "Retry refreshing PR #1" }).first();
  await expect(retry).toBeVisible();
  await expect(page.locator(".pr-refresh-problem").first()).toContainText("Couldn't refresh · data from");
  await retry.click();
  await expect.poll(() => runRequests.length).toBeGreaterThan(0);
  expect(runRequests[0]).toMatchObject({ repo: "octocat/hello-world", prNumber: "1" });
});

test("the Run tab's output panel shows a real run's output from OutputTextProvider, replacing the placeholder", async ({ page }) => {
  // Window-bridge elimination Phase 3c (see WINDOW_BRIDGE_ELIMINATION_PLAN.md):
  // the output text lives in <OutputTextProvider />, which RunCheckSection reads
  // back via Context to render #output. jsdom covers the Provider and each
  // hook separately; this proves the real wired path lands in the real
  // #output element in a real browser, in place of the static placeholder
  // rather than appended to it. Test-only bridge removal: this used to write
  // through window.updateReactOutputText (deleted); it now clicks the real
  // "Run script" button, with /view-prs/run intercepted so no script runs.
  // Asserts only on the stdout text, which appears however many PRs the
  // (shared-server, possibly persisted) PR-numbers field targets.
  await page.route("**/view-prs/run", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, output: "hello from an intercepted run" }),
    }),
  );
  await page.goto("/");
  await waitForPrTable(page);

  const output = page.getByRole("region", { name: "Latest request output", exact: true, includeHidden: true });
  await expect(output).toHaveText("Run the script to see output");

  await openSettings(page, "Run & check");
  await page.getByRole("button", { name: "Run script" }).click();

  await expect(output).toContainText("hello from an intercepted run");
  await expect(output).not.toContainText("Run the script to see output");
});

test("no React-portaled status/log panel shows its old static placeholder text stuck onto the real content", async ({ page }) => {
  // Deferred-items follow-up (full vanilla-to-React sweep, see
  // REACT_MIGRATION_PLAN.md): found via manual verification while
  // converting the 7 vanilla `.textContent =` status/log panels -
  // `createPortal(children, container)` does NOT clear a target's
  // pre-existing content the way the old `.textContent =` write did, so
  // every one of these (plus 2 already-converted containers from an
  // earlier migration phase, #stats-content-root and
  // #author-insights-content-root, found to have the identical bug) used
  // to render as e.g. "Loading...Applied filters: ..." - the real content
  // stuck directly onto the end of the stale static placeholder text
  // index.html never cleared before React mounted. Fixed by emptying each
  // container's static markup. The existing "page loads..." test's
  // `not.toHaveText("Loading...")` check (line ~98) would NOT have caught
  // this specific bug - an exact-string mismatch check still passes
  // against "Loading...Applied filters: ..." since that isn't equal to
  // the literal string "Loading..." either.
  //
  // Checking a plain "doesn't start with the placeholder" would be wrong
  // here: for panels like #status/#output, the placeholder text ("Not
  // run"/"Run the script to see output") is the CORRECT, unchanged value
  // on a fresh page load where no action has run yet - that's not the bug,
  // it's this container simply not having anything new to show. The actual
  // bug signature is the placeholder text appearing as a PREFIX of a
  // LONGER string (real content stuck onto its end) - so this only flags
  // a placeholder that's present but the text isn't *exactly* that
  // placeholder (i.e. something got appended after it).
  await page.goto("/");
  await waitForPrTable(page);

  const assertNoStalePrefix = async (locator, placeholder) => {
    const text = await locator.textContent();
    const hasStuckPlaceholder = text !== placeholder && Boolean(text?.startsWith(placeholder));
    expect(hasStuckPlaceholder).toBe(false);
  };

  await assertNoStalePrefix(page.locator(".filter-bar-count"), "Loading…");
  await assertNoStalePrefix(page.getByRole("region", { name: "Status message", exact: true, includeHidden: true }), "Not run");
  await assertNoStalePrefix(page.getByRole("region", { name: "Latest request output", exact: true, includeHidden: true }), "Run the script to see output");

  await openSettings(page, "Backfill");
  await assertNoStalePrefix(page.getByRole("region", { name: "Backfill status details", exact: true, includeHidden: true }), "Loading backfill status...");
  await assertNoStalePrefix(page.getByRole("region", { name: "Backfill log", exact: true, includeHidden: true }), "Loading backfill log...");
  await closeSettings(page);

  await page.getByRole("tab", { name: "Review stats" }).click();
  await assertNoStalePrefix(page.getByRole("region", { name: "Review statistics", exact: true, includeHidden: true }), "Loading...");

  await page.getByRole("tab", { name: "Authors" }).click();
  await assertNoStalePrefix(page.getByRole("region", { name: "Author comments", exact: true, includeHidden: true }), "Loading...");

});

test("Settings › People loads everyone on its very first opening, a row each with their logins; a save is sent as one list", async ({ page }) => {
  // Same class of bug, and same reasoning for asserting on the network
  // request, as the Action Log test above (the old Actor names section's
  // window.triggerActorNameCacheLoad bridge). The save is answered here, so
  // the shared server's people stay as they are.
  await page.goto("/");
  await waitForPrTable(page);

  const [listed] = await Promise.all([
    page.waitForResponse((res) => res.url().includes("/view-prs/actors") && res.request().method() === "GET"),
    openSettings(page, "People"),
  ]);
  expect(listed.ok()).toBe(true);
  const people = (await listed.json()).actors;
  expect(people.length).toBeGreaterThan(0);
  const panel = page.getByRole("tabpanel", { name: "People", exact: true });
  await expect(panel.getByRole("list", { name: "People", exact: true }).getByRole("listitem")).toHaveCount(people.length);

  const first = people[0];
  const label = first.name || first.logins[0];
  await panel.getByRole("textbox", { name: `Name for ${label}`, exact: true }).fill("Renamed Person");
  let sent = null;
  await page.route("**/view-prs/actors", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    sent = route.request().postDataJSON();
    await route.fulfill({ json: { ok: true, actors: sent.actors } });
  });
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel.getByRole("status")).toHaveText(`Saved ${people.length} ${people.length === 1 ? "person" : "people"}.`);
  expect(sent.actors[0]).toEqual({ id: first.id, name: "Renamed Person", logins: first.logins });
});

test("Tools › Export's field catalog and Preview JSON produce a real export payload from real page data", async ({ page }) => {
  // Phase 7 (see REACT_MIGRATION_PLAN.md): getExportFieldCatalog/
  // getVisiblePrNumbersFromSectionsHost/buildExportPayload used to be
  // exposed on window by index.page.js - ExportSection.tsx now builds and
  // calls all 3 directly (pr-export.helpers.ts). This tab had zero prior
  // e2e coverage of any kind (confirmed by grep) - this is the only real-
  // browser check that the catalog/preview actually work end-to-end
  // against real page data, not a mocked window.* bridge.
  await page.goto("/");
  await waitForPrTable(page);

  await openSettings(page, "Export");
  const fieldList = page.getByRole("group", { name: "Export fields", exact: true, includeHidden: true });
  await expect(fieldList.getByRole("checkbox", { includeHidden: true })).not.toHaveCount(0);

  await page.getByRole("button", { name: "Preview JSON" }).click();

  const statusText = page.getByRole("tabpanel", { name: "Export", exact: true, includeHidden: true }).getByRole("region", { name: "Export status", exact: true, includeHidden: true });
  await expect(statusText).toHaveText(/Prepared export JSON for \d+ visible PRs?\./);

  const previewText = await page.getByRole("region", { name: "Export preview", exact: true, includeHidden: true }).textContent();
  const exportPayload = JSON.parse(previewText);
  expect(exportPayload.prCount).toBeGreaterThan(0);
  expect(Array.isArray(exportPayload.prs)).toBe(true);
  expect(exportPayload.prs).toHaveLength(exportPayload.prCount);
  expect(exportPayload.prs[0]).toHaveProperty("prNumber");

  // The data's own object is a group, folded: one checkbox leaves out all
  // of its fields, which show once it's opened. (Preview saves the choice;
  // it's cleared after, for the tests that follow.)
  try {
    const dataGroup = fieldList.getByRole("checkbox", { name: /^All of data, / });
    await expect(dataGroup).toBeChecked();
    await expect(fieldList.getByRole("checkbox", { name: "DATA data.title", exact: true })).toHaveCount(0);
    await dataGroup.uncheck();
    await fieldList.getByRole("button", { name: "Fields in data", exact: true }).click();
    await expect(fieldList.getByRole("checkbox", { name: "DATA data.title", exact: true })).not.toBeChecked();
    await page.getByRole("button", { name: "Preview JSON" }).click();
    const preview = page.getByRole("region", { name: "Export preview", exact: true });
    // The first preview's text is there until this one replaces it.
    await expect
      .poll(async () => JSON.parse(await preview.textContent()).selectedFields.data.filter((path) => path.startsWith("data.")))
      .toEqual([]);
    expect(JSON.parse(await preview.textContent()).selectedFields.data).toContain("prNumber");
  } finally {
    await clearSavedSettings(page.request, ["export-data-fields", "export-user-state-fields"]);
  }
});

test("an export profile picks its fields in one click, and is kept in user-defaults.json for any browser", async ({ page }) => {
  // Starts from no profiles and no saved field choice, and leaves none.
  const keys = ["exportFieldProfiles", "export-data-fields", "export-user-state-fields"];
  await clearSavedSettings(page.request, keys);
  try {
    await page.goto("/");
    await waitForPrTable(page);
    await openSettings(page, "Export");
    const exportPanel = page.getByRole("tabpanel", { name: "Export", exact: true });
    const checked = exportPanel.getByRole("group", { name: "Export fields", exact: true }).getByRole("checkbox", { checked: true });

    await exportPanel.getByRole("button", { name: "Select none", exact: true }).click();
    await exportPanel.getByRole("checkbox", { name: "DATA prNumber", exact: true }).check();
    // Esc in the name box cancels it, and leaves Settings open.
    await exportPanel.getByRole("button", { name: "Save as profile", exact: true }).click();
    await exportPanel.getByRole("textbox", { name: "Name for the new profile" }).press("Escape");
    await expect(exportPanel.getByRole("button", { name: "Save as profile", exact: true })).toBeFocused();
    await expect(toolsDrawer(page)).toBeVisible();
    const saved = page.waitForResponse((response) => response.url().includes("/view-prs/user-defaults") && response.request().method() === "PUT");
    await exportPanel.getByRole("button", { name: "Save as profile", exact: true }).click();
    await exportPanel.getByRole("textbox", { name: "Name for the new profile" }).fill("Numbers");
    await exportPanel.getByRole("button", { name: "Save", exact: true }).click();
    await saved;
    const profile = exportPanel.getByRole("group", { name: "Export profiles", exact: true }).getByRole("button", { name: "Numbers", exact: true });
    await expect(profile).toHaveAttribute("aria-pressed", "true");

    // A fresh browser: nothing of it in the browser's storage.
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await waitForPrTable(page);
    await openSettings(page, "Export");
    await exportPanel.getByRole("button", { name: "Select all", exact: true }).click();
    await expect(profile).toHaveAttribute("aria-pressed", "false");
    await profile.click();
    await expect(profile).toHaveAttribute("aria-pressed", "true");
    await expect(checked).toHaveCount(1);
    await expect(checked).toHaveAccessibleName("DATA prNumber");

    // Its fields show on hover, above the drawer (the tooltip is on <body>,
    // which the drawer covers).
    await profile.hover();
    const tooltip = page.getByRole("tooltip");
    await expect(tooltip).toHaveText("Data: prNumber");
    const box = await tooltip.boundingBox();
    const onTop = await page.evaluate(
      ({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('[role="tooltip"]')),
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    );
    expect(onTop).toBe(true);
  } finally {
    await clearSavedSettings(page.request, keys);
  }
});

test("Export follows the table's open sections: closing the sections that are open by default drops their PRs", async ({ page }) => {
  // UI redesign phase 1: Export reads the open sections from React state
  // (PrTableUiStateProvider) instead of `<details open>` in the DOM.
  // Closing a section that's open by default used to be recorded as "open"
  // in that state (flipping "no choice yet" gave true), which Export would
  // now trust - this checks the real toggle end to end. On a fresh page the
  // sections open by default are In Review, Needs Attention and the
  // viewer's own three; which PRs they hold can change as earlier tests
  // edit the shared server's data, so this checks the counts reach zero
  // rather than exact numbers.
  const openByDefault = ["In Review", "Needs Attention", "My Open & Draft PRs", "Assigned to Me", "Me as Reviewer"];
  await page.goto("/");
  await waitForPrTable(page);

  await openSettings(page, "Export");
  const exportPanel = page.getByRole("tabpanel", { name: "Export", exact: true });
  await expect(exportPanel.getByText(new RegExp(`Expanded PR sections: ${openByDefault.length}$`, "m"))).toBeVisible();
  await expect(exportPanel.getByText(/Visible PR rows eligible for export: [1-9]\d*\//)).toBeVisible();

  // The drawer covers the table: close it to toggle sections. Export stays
  // mounted, so its summary follows while it's closed.
  for (const [index, title] of openByDefault.entries()) {
    await closeSettings(page);
    await prSectionSummary(prSection(page, title)).click();
    await openSettings(page, "Export");
    await expect(exportPanel.getByText(new RegExp(`Expanded PR sections: ${openByDefault.length - index - 1}$`, "m"))).toBeVisible();
  }
  await expect(exportPanel.getByText(/Visible PR rows eligible for export: 0\//)).toBeVisible();

  await page.getByRole("button", { name: "Preview JSON" }).click();
  await expect(exportPanel.getByRole("region", { name: "Export status", exact: true })).toHaveText(
    "Prepared export JSON for 0 visible PRs.",
  );
});

test("Snackbar shows a real failure as an error and a real poll failure as a warning, closes, and clears when polling recovers", async ({ page }) => {
  // Deferred-items follow-up (full vanilla-to-React sweep, see
  // REACT_MIGRATION_PLAN.md): the snackbar is fully React-owned
  // (Snackbar.tsx/SnackbarProvider.tsx). Test-only bridge removal: this used
  // to call window.showErrorNotification/showWarningNotification (deleted);
  // it now drives both variants through real app paths, with requests
  // intercepted. The auto-dismiss timer (no production caller passes a
  // non-zero duration explicitly) is covered by SnackbarProvider.test.jsx.
  await page.goto("/?dataPollMs=300");
  await waitForPrTable(page);
  const snackbar = page.getByRole("alert", { includeHidden: true });
  const message = page.getByRole("alert", { includeHidden: true });
  await expect(snackbar).toBeHidden();

  // Error: a failed "Run script" request (useRunScript shows a persistent error).
  await page.route("**/view-prs/run", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ ok: false, error: "simulated run failure" }),
    }),
  );
  await openSettings(page, "Run & check");
  await page.getByRole("button", { name: "Run script" }).click();
  await expect(snackbar).toBeVisible();
  await expect(snackbar).not.toHaveClass(/error-snackbar-warning/);
  await expect(message).toContainText("Request failed for:");

  await page.getByRole("button", { name: "Close notification", exact: true }).click();
  await expect(snackbar).toBeHidden();
  await closeSettings(page);

  // Warning: a failing background poll (PrDataProvider's showPollFailureWarning),
  // cleared by the next successful poll (markPollSuccess).
  await page.route("**/view-prs/data-meta", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ ok: false, error: "simulated poll failure" }),
    }),
  );
  await expect(snackbar).toBeVisible();
  await expect(snackbar).toHaveClass(/error-snackbar-warning/);
  await expect(message).toContainText("Auto-refresh warning");
  await expect(message).toContainText("simulated poll failure");

  await page.unroute("**/view-prs/data-meta");
  await expect(snackbar).toBeHidden();
});

test("the activity popover opens, connects over real SSE (not the jsdom-faked EventSource), and shows what's running and next", async ({ page }) => {
  // Activity drawer feature (see REACT_MIGRATION_PLAN.md) - a real gap this
  // closes: every other test for this feature (JobEventsProvider.test.jsx,
  // ActivityPopover.test.tsx, etc.) runs under jsdom with a hand-rolled fake
  // EventSource - none of them prove a real browser's actual EventSource
  // can open GET /view-prs/events through the real server, let alone
  // through Vite's dev proxy (vite.config.js forwards /view-prs to
  // localhost:9000 - never previously exercised for a streaming response
  // in this suite, only ordinary fetch/JSON routes).
  //
  // Placed deliberately BEFORE "Full refresh now and Quick check..." below:
  // every test in this suite shares one long-lived server process
  // (playwright.config.js), and that test's own "Full refresh now" click
  // starts a real auto-refresh that - with no real GitHub network/auth in
  // whatever environment runs this suite - can stay "in progress" for a
  // long time afterward (the button itself only waits for the fire-and-
  // forget POST to respond, not for the job to finish). Running this test
  // first guarantees a clean, idle scheduler state to assert against.
  const { consoleErrors, failedRequests } = collectPageErrors(page);

  await page.goto("/");
  await waitForPrTable(page);

  const activityButton = page.getByRole("banner").getByRole("button", { name: /^Activity/ });
  await activityButton.click();
  const activityPanel = page.getByRole("dialog", { name: "Activity", exact: true });
  await expect(activityPanel).toBeFocused();
  // Under its button, wholly in the window.
  await expect(activityPanel).toBeInViewport({ ratio: 1 });
  const buttonBox = await activityButton.boundingBox();
  const panelBox = await activityPanel.boundingBox();
  expect(panelBox.y).toBeGreaterThanOrEqual(buttonBox.y + buttonBox.height);
  await expect(activityPanel.getByRole("region", { name: "Now", exact: true })).toBeVisible();

  // No live-updates problem should still be showing a few seconds after
  // open - the real EventSource must have actually reached `open`, not be
  // stuck retrying or unsupported.
  await expect(activityPanel.getByRole("region", { name: "Problems", exact: true })).toHaveCount(0, { timeout: 10000 });

  // Escape closes it, focus back on its button; a click outside closes it.
  await page.keyboard.press("Escape");
  await expect(activityPanel).toBeHidden();
  await expect(activityButton).toBeFocused();
  await activityButton.click();
  await expect(activityPanel).toBeVisible();
  await page.getByRole("heading", { name: "View PR Updates", exact: true }).click();
  await expect(activityPanel).toBeHidden();

  expect(failedRequests.filter((entry) => entry.includes("/view-prs/events"))).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("a Quick check pushes a real 'running' state into the open activity popover over SSE, not a poll", async ({ page }) => {
  // Also placed before "Full refresh now and Quick check..." below, for
  // the same shared-server reason as the test above - this one would
  // otherwise see quickCheck immediately skipped (isAutoRunInProgress
  // already true from that other test), never reaching "Running" at all.
  //
  // Deliberately does NOT wait for the quick check to actually finish -
  // the underlying script shells out to `gh`, which can hang for a long
  // time (or indefinitely) with no real GitHub network/auth available in
  // whatever environment runs this suite. runViewPrsQuickCheck's own
  // "start" SSE emit fires synchronously, right after its in-memory guards
  // pass and before any of that network work begins (see app.js) - waiting
  // only for "Running" to appear proves the same real push end-to-end
  // without depending on how long (or whether) the job itself completes.
  await page.goto("/");
  await waitForPrTable(page);

  await page.getByRole("banner").getByRole("button", { name: /^Activity/ }).click();
  const now = page.getByRole("dialog", { name: "Activity", exact: true }).getByRole("region", { name: "Now", exact: true });
  await expect(now.getByRole("listitem").filter({ hasText: "Quick check" })).toHaveCount(0);

  // Starts it as Run & check's Quick check button does (the same POST, an
  // empty PR-numbers field sending {}), with the popover kept open: a click
  // on the button would close it. "Full refresh now and Quick check
  // buttons..." below covers the button itself.
  // Not awaited: the check can run a long time here (see above).
  await page.evaluate(() => {
    void fetch("/view-prs/quick-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  });

  // Started by a request: yours, not the scheduler's.
  await expect(now.getByRole("listitem").filter({ hasText: "Quick check" })).toContainText("You", {
    timeout: 10000,
  });
});

test("Full refresh now and Quick check buttons click, show a transient state, and settle back to enabled", async ({ page }) => {
  // Deferred-items follow-up (full vanilla-to-React sweep, see
  // REACT_MIGRATION_PLAN.md): both buttons are now React-owned
  // (TriggerAutoRunButton.jsx/QuickCheckButton.jsx), replacing
  // index.page.js's own direct `btn.disabled`/`.textContent` mutation - no
  // e2e coverage existed for either button before this conversion.
  await page.goto("/");
  await waitForPrTable(page);

  await openSettings(page, "Run & check");
  const triggerBtn = page.getByTestId("trigger-auto-run-button");
  await expect(triggerBtn).toHaveText("Full refresh now");
  await triggerBtn.click();
  await expect(triggerBtn).toHaveText("Full refresh now", { timeout: 5000 });
  await expect(triggerBtn).toBeEnabled();

  const quickCheckBtn = page.getByTestId("quick-check-button");
  await expect(quickCheckBtn).toHaveText("Quick check");
  await quickCheckBtn.click();
  await expect(quickCheckBtn).toBeEnabled({ timeout: 5000 });

  // The Quick check group's two (once the header's Quick check all):
  // what each asks the server, answered here so the shared server's state
  // stays as it is.
  const requests = [];
  await page.route(/\/view-prs\/quick-check(-all)?$/, async (route) => {
    requests.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() });
    await route.fulfill({
      json: { ok: true, newPendingOpenCount: 1, newPendingMergedClosedCount: 0, reposChecked: ["octocat/hello-world"], reposFailed: [] },
    });
  });
  const openAndMerged = page.getByTestId("quick-check-open-merged-button");
  await expect(openAndMerged).toHaveText("Quick check open and latest merged");
  await openAndMerged.click();
  await expect(openAndMerged).toHaveText("1 update found across 1 repo");
  const all = page.getByTestId("quick-check-all-button");
  await expect(all).toHaveText("Quick check all");
  await all.click();
  await expect(all).toHaveText("1 update found across 1 repo");
  expect(requests[0]).toEqual({ path: "/view-prs/quick-check", body: {} });
  expect(requests[1].path).toBe("/view-prs/quick-check-all");
  expect(requests[1].body.repos).toEqual([expect.objectContaining({ repo: "octocat/hello-world" })]);
});

test("a row's More menu opens from the keyboard with its first item focused, and the arrow keys move through it", async ({ page }) => {
  // The menu is visibility: hidden until it's placed, and a real browser
  // won't focus a hidden element - jsdom does, so only a browser catches
  // the item being focused too early (focus stayed on the button).
  await page.goto("/");
  await waitForPrTable(page);
  await prTables(page)
    .getByRole("checkbox", { name: "Select PR #1", exact: true, includeHidden: true })
    .evaluateAll((checkboxes) => {
      checkboxes.forEach((checkbox) => {
        checkbox.closest("details").open = true;
      });
    });

  const button = prTables(page).getByRole("button", { name: "More actions for PR #1", exact: true }).first();
  await button.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: "More actions for PR #1", exact: true });
  const items = menu.getByRole("menuitem");
  await expect(items.first()).toBeFocused();

  await page.keyboard.press("End");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("a search, or an author only archived PRs have, finds archived PRs; Latest Merged PRs offers them (Show older) and shows them once asked for", async ({ page }) => {
  // The archive file beside the e2e run's temp data file (the script moves
  // merged and closed PRs past the cutoff there), removed after the test.
  const tempDir = path.resolve(String(process.env.VIEW_PRS_E2E_TEMP_DIR || ""));
  if (!process.env.VIEW_PRS_E2E_TEMP_DIR || !tempDir.startsWith(path.resolve(os.tmpdir()) + path.sep)) {
    throw new Error(`VIEW_PRS_E2E_TEMP_DIR must be a temp dir, got "${process.env.VIEW_PRS_E2E_TEMP_DIR}"`);
  }
  const archiveFile = path.join(tempDir, "check-open-pr-updates.data.archive.json");
  pendingServerDataRestores.push(() => fs.rmSync(archiveFile, { force: true }));
  fs.writeFileSync(
    archiveFile,
    JSON.stringify({
      byPrNumber: {
        "octocat/hello-world#901": {
          prNumber: "901",
          repo: "octocat/hello-world",
          section: "merged",
          updatedAt: "2025-06-02T10:00:00Z",
          data: {
            number: "901",
            title: "An old archived change",
            url: "https://github.com/octocat/hello-world/pull/901",
            mergedAt: "2025-06-01T10:00:00Z",
            authorLogin: "old-timer",
            author: "Old Timer",
          },
        },
      },
    }),
  );

  const { consoleErrors } = collectPageErrors(page);
  await page.goto("/");
  await waitForPrTable(page);

  const merged = prSection(page, "Latest Merged PRs");
  if (!(await merged.evaluate((el) => el.open))) {
    await prSectionSummary(merged).click();
  }
  const rowFor901 = merged.getByRole("button", { name: "Show summary for PR #901", exact: true });
  await expect(rowFor901).toHaveCount(0);

  // A search looks through them too - counted apart - and they go again
  // when it's cleared.
  const search = filterBar(page).getByRole("searchbox", { name: "Search PRs" });
  await search.fill("old archived");
  await expect(rowFor901).toBeVisible();
  const count = filterBar(page).getByText(/^Showing /);
  await expect(count).toHaveText(/^Showing 0 of \d+ PRs · 1 archived$/);
  await search.press("Escape");
  await expect(rowFor901).toHaveCount(0);
  await expect(count).not.toContainText("archived");

  // The Authors list offers its author, whose PRs are all archived: picking
  // them shows it.
  await openFilterBar(page);
  const authors = filterBarList(page, "Authors");
  await filterDropdownSummary(authors).click();
  const oldTimer = authors
    .getByRole("group", { name: "Only in archived PRs", exact: true })
    .getByRole("checkbox", { name: "Old Timer", exact: true });
  await oldTimer.check();
  await expect(rowFor901).toBeVisible();
  await oldTimer.uncheck();
  await expect(rowFor901).toHaveCount(0);
  await filterDropdownSummary(authors).click();
  await waitForFilterPersist(page);

  await merged.getByRole("button", { name: "Show older (1)", exact: true }).click();
  await expect(rowFor901).toBeVisible();
  await expect(merged.getByRole("button", { name: /Show older/ })).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});
