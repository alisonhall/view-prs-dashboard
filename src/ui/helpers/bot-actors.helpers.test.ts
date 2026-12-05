import { isBotActor, parseBotLogins, setExtraBotLogins } from './bot-actors.helpers';

describe('isBotActor', () => {
  test('bots however GitHub names them: [bot], app/, and known bots without [bot]', () => {
    ['github-actions', 'github-actions[bot]', 'app/github-actions', 'codecov', 'Codecov[bot]', 'renovate', 'dependabot', 'coderabbitai', 'sonarcloud', 'changeset-bot', 'some-new-app[bot]'].forEach(
      (login) => expect([login, isBotActor(login)]).toEqual([login, true]),
    );
  });

  test('Copilot by its login or its name', () => {
    expect(isBotActor('copilot-pull-request-reviewer')).toBe(true);
    expect(isBotActor('Copilot')).toBe(true);
    expect(isBotActor('reviewer-bot-ish', 'GitHub Copilot')).toBe(true);
  });

  test('people are not bots', () => {
    ['alisonhall', 'bob', 'robotics-fan', 'abbot', 'github-actions-user', ''].forEach((login) =>
      expect([login, isBotActor(login)]).toEqual([login, false]),
    );
  });

  test('other bots the viewer names count too, however written', () => {
    expect(isBotActor('ci-runner')).toBe(false);
    setExtraBotLogins(parseBotLogins('@ci-runner, Deploy-App[bot]\nrelease-train'));
    expect(['ci-runner', 'CI-Runner[bot]', 'deploy-app', 'release-train'].map((login) => isBotActor(login))).toEqual([true, true, true, true]);
    setExtraBotLogins([]);
    expect(isBotActor('ci-runner')).toBe(false);
  });

  test('a typed list of logins: commas, spaces or lines, no @, each once', () => {
    expect(parseBotLogins(' a, @b  c\na ')).toEqual(['a', 'b', 'c']);
  });
});
