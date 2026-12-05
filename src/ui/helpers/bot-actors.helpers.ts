// Whether a login (and name) is a bot's, so the stats can leave it out:
// a bot's coverage report or automatic review isn't anyone reviewing.
//
// GitHub names a bot differently depending on where it's read: its
// GraphQL API (what the script reads comments and reviews with) gives
// "github-actions", its REST API "github-actions[bot]", and gh a PR
// author "app/github-actions". So besides "…[bot]" and "app/…", the
// common bots that comment on PRs are known by name, and Copilot by
// "copilot" anywhere in the login or name. The viewer can name others
// (setExtraBotLogins).

// Common GitHub Apps that comment on or review PRs, as GraphQL names them.
export const KNOWN_BOT_LOGINS: ReadonlySet<string> = new Set([
  "github-actions",
  "github-advanced-security",
  "dependabot",
  "dependabot-preview",
  "renovate",
  "renovate-bot",
  "codecov",
  "codecov-commenter",
  "sonarcloud",
  "sonarqubecloud",
  "coderabbitai",
  "netlify",
  "vercel",
  "snyk-bot",
  "mergify",
  "imgbot",
  "allcontributors",
  "changeset-bot",
  "gitguardian",
  "deepsource-autofix",
  "sentry-io",
  "socket-security",
  "codeclimate",
  "azure-pipelines",
  "cla-assistant",
  "google-cla",
  "pre-commit-ci",
  "graphite-app",
  "greptile-apps",
]);

// Logins the viewer named as bots too (Review stats' and the Authors view's
// "Other bots", useStatsSkip), as their base logins.
let extraBotLogins: ReadonlySet<string> = new Set();
export const setExtraBotLogins = (logins: readonly string[]): void => {
  extraBotLogins = new Set(logins.map((login) => baseLogin(login)).filter(Boolean));
};

// "a, b c" or one per line: the logins in a typed list.
export const parseBotLogins = (value: unknown): string[] => [
  ...new Set(
    String(value || "")
      .split(/[\s,]+/)
      .map((login) => login.trim().replace(/^@/, ""))
      .filter(Boolean),
  ),
];

function baseLogin(login: unknown): string {
  return String(login || "")
    .trim()
    .toLowerCase()
    .replace(/^app\//, "")
    .replace(/\[bot\]$/, "");
}


export const isBotActor = (login: unknown, name: unknown = ""): boolean => {
  const value = String(login || "").trim().toLowerCase();
  if (!value) return false;
  if (value.startsWith("app/") || value.endsWith("[bot]")) return true;
  if (/copilot/i.test(`${value} ${String(name || "")}`)) return true;
  const base = baseLogin(value);
  return KNOWN_BOT_LOGINS.has(base) || extraBotLogins.has(base) || /-bot$/.test(base);
};
