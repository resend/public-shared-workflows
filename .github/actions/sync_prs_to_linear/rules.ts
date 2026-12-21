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

// author_association alone is not enough: private org members show up as CONTRIBUTOR or
// FIRST_TIME_CONTRIBUTOR, so org membership has to be checked against the real member list.
const INTERNAL_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR', 'MANNEQUIN']);

const isBot = ({ login, type }: PrAuthor) =>
  type === 'Bot' || login.endsWith('[bot]') || login.endsWith('-bot');

export const isInternalAuthor = (author: PrAuthor, orgMembers: ReadonlySet<string>): boolean =>
  isBot(author) ||
  INTERNAL_ASSOCIATIONS.has(author.association) ||
  orgMembers.has(author.login.toLowerCase());

export const resolveSyncTarget = (
  prTicket: LinearTicket | undefined,
  closedIssueTickets: LinearTicket[],
): SyncTarget => {
  if (prTicket) return { kind: 'already-synced', ticket: prTicket };

  const uniqueTickets = [...new Map(closedIssueTickets.map(t => [t.id, t])).values()];
  if (uniqueTickets.length > 0) return { kind: 'attach-to-existing', tickets: uniqueTickets };

  return { kind: 'create' };
};
