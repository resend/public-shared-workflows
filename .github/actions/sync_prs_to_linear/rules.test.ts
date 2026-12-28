import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hasWriteAccess, isInternalAuthor, resolveSyncTarget } from './rules';

describe('isInternalAuthor', () => {
  const repoWriters = new Set(['NicolasLopes7']);

  it('treats a repo writer as internal even when GitHub reports them as a contributor', () => {
    const author = { login: 'NicolasLopes7', type: 'User', association: 'CONTRIBUTOR' };
    assert.equal(isInternalAuthor(author, repoWriters), true);
  });

  it('treats a repo writer as internal on their first contribution to a repo', () => {
    const author = { login: 'NicolasLopes7', type: 'User', association: 'FIRST_TIME_CONTRIBUTOR' };
    assert.equal(isInternalAuthor(author, repoWriters), true);
  });

  it('treats a repo collaborator outside the org as internal', () => {
    const author = { login: 'someone', type: 'User', association: 'COLLABORATOR' };
    assert.equal(isInternalAuthor(author, repoWriters), true);
  });

  it('treats bots as internal', () => {
    assert.equal(isInternalAuthor({ login: 'renovate[bot]', type: 'Bot', association: 'NONE' }, repoWriters), true);
    assert.equal(isInternalAuthor({ login: 'release-bot', type: 'User', association: 'NONE' }, repoWriters), true);
    assert.equal(isInternalAuthor({ login: 'Copilot', type: 'Bot', association: 'NONE' }, repoWriters), true);
  });

  it('treats a contributor without write access as external', () => {
    const author = { login: 'MiirzaBaig', type: 'User', association: 'CONTRIBUTOR' };
    assert.equal(isInternalAuthor(author, repoWriters), false);
  });

  it('treats a first-time contributor without write access as external', () => {
    const author = { login: 'QuentinCody', type: 'User', association: 'FIRST_TIME_CONTRIBUTOR' };
    assert.equal(isInternalAuthor(author, repoWriters), false);
  });
});

describe('hasWriteAccess', () => {
  it('accepts only the permissions GitHub reports for people who can push', () => {
    assert.equal(hasWriteAccess('admin'), true);
    assert.equal(hasWriteAccess('write'), true);
    assert.equal(hasWriteAccess('read'), false);
    assert.equal(hasWriteAccess('none'), false);
  });
});

describe('resolveSyncTarget', () => {
  const issueTicket = { id: 'uuid-3589', identifier: 'DEV-3589' };
  const prTicket = { id: 'uuid-3596', identifier: 'DEV-3596' };

  it('keeps the ticket the PR is already attached to', () => {
    assert.deepEqual(resolveSyncTarget(prTicket, [issueTicket]), {
      kind: 'already-synced',
      ticket: prTicket,
    });
  });

  it('attaches the PR to the tickets of the issues it closes instead of creating one', () => {
    assert.deepEqual(resolveSyncTarget(undefined, [issueTicket]), {
      kind: 'attach-to-existing',
      tickets: [issueTicket],
    });
  });

  it('attaches once per ticket when several closed issues share a ticket', () => {
    assert.deepEqual(resolveSyncTarget(undefined, [issueTicket, issueTicket]), {
      kind: 'attach-to-existing',
      tickets: [issueTicket],
    });
  });

  it('creates a ticket when neither the PR nor its closed issues are tracked', () => {
    assert.deepEqual(resolveSyncTarget(undefined, []), { kind: 'create' });
  });
});
