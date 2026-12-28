export interface PrAuthor {
  login: string;
  type: string;
  association: string;
}

export interface LinearTicket {
  id: string;
  identifier: string;
}

export type SyncTarget =
  | { kind: 'already-synced'; ticket: LinearTicket }
  | { kind: 'attach-to-existing'; tickets: LinearTicket[] }
  | { kind: 'create' };

const INTERNAL_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR', 'MANNEQUIN']);

const isBot = ({ login, type }: PrAuthor) =>
  type === 'Bot' || login.endsWith('[bot]') || login.endsWith('-bot');

export const isKnownInternal = (author: PrAuthor): boolean =>
  isBot(author) || INTERNAL_ASSOCIATIONS.has(author.association);

// GitHub reports private org members as CONTRIBUTOR and github.token cannot list them, so repo permission decides.
export const hasWriteAccess = (permission: string) => permission === 'admin' || permission === 'write';

export const isInternalAuthor = (author: PrAuthor, repoWriters: ReadonlySet<string>): boolean =>
  isKnownInternal(author) || repoWriters.has(author.login);

export const resolveSyncTarget = (
  prTicket: LinearTicket | undefined,
  closedIssueTickets: LinearTicket[],
): SyncTarget => {
  if (prTicket) return { kind: 'already-synced', ticket: prTicket };

  const uniqueTickets = [...new Map(closedIssueTickets.map(t => [t.id, t])).values()];
  if (uniqueTickets.length > 0) return { kind: 'attach-to-existing', tickets: uniqueTickets };

  return { kind: 'create' };
};
