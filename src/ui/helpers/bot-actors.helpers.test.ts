import { isBotActor } from './bot-actors.helpers';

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
});
