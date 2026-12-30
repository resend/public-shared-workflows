import * as core from '@actions/core';
import * as github from '@actions/github';
import {
  hasWriteAccess,
  isInternalAuthor,
  isKnownInternal,
  resolveSyncTarget,
  type LinearTicket,
  type PrAuthor,
} from './rules';

const LINEAR_API_URL = 'https://api.linear.app/graphql';
const LABEL = 'linear-synced';
const LINEAR_GITHUB_PR_LABEL = 'GitHub PR';
const LINEAR_PRIORITY_LOW = 4;
// Linear's own SLA rule covers synced GitHub issues, but not the tickets this action creates.
const SLA_DAYS = 20;
const DAY_IN_MS = 24 * 60 * 60 * 1000;

const linearApiKey = process.env.LINEAR_API_KEY!;
const linearTeamId = process.env.LINEAR_TEAM_ID!;
const token = process.env.GITHUB_TOKEN!;
const dryRun = process.env.DRY_RUN === 'true';

interface FindAttachmentData {
  attachments: {
    nodes: Array<{ id: string; issue: LinearTicket }>;
  };
}

interface FindIssueLabelData {
  teamLabels: {
    nodes: Array<{ id: string; isGroup: boolean }>;
  };
  workspaceLabels: {
    nodes: Array<{ id: string; isGroup: boolean }>;
  };
}

interface CreateIssueData {
  issueCreate: {
    success: boolean;
    issue: LinearTicket;
  };
}

interface LinkPrData {
  attachmentLinkGitHubPR: {
    success: boolean;
    attachment: { sourceType: string | null };
  };
}

const FIND_ATTACHMENT_QUERY = `query FindAttachment($url: String!) {
  attachments(filter: { url: { eq: $url } }) {
    nodes { id issue { id identifier } }
  }
}`;

const FIND_ISSUE_LABEL_QUERY = `query FindIssueLabel($teamId: ID!, $labelName: String!) {
  teamLabels: issueLabels(
    first: 10
    filter: { name: { eq: $labelName }, team: { id: { eq: $teamId } } }
  ) {
    nodes { id isGroup }
  }
  workspaceLabels: issueLabels(
    first: 10
    filter: { name: { eq: $labelName }, team: { null: true } }
  ) {
    nodes { id isGroup }
  }
}`;

const CREATE_ISSUE_MUTATION = `mutation CreateIssue($input: IssueCreateInput!) {
  issueCreate(input: $input) {
    success
    issue { id identifier }
  }
}`;

// Other link kinds run the team's PR status automations, which move the ticket out of Triage.
const LINK_PR_MUTATION = `mutation LinkPr($issueId: String!, $url: String!, $title: String!) {
  attachmentLinkGitHubPR(
    issueId: $issueId
    url: $url
    title: $title
    linkKind: links
    skipLinkback: true
  ) {
    success
    attachment { sourceType }
  }
}`;

// A failed lookup must stop the run: treating it as "no ticket found" is what creates duplicates.
const linearFetch = async <T>(query: string, variables: Record<string, unknown>): Promise<T> => {
  const res = await fetch(LINEAR_API_URL, {
    method: 'POST',
    headers: {
      Authorization: linearApiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await res.json()) as { data?: T; errors?: Array<{ message: string }> };
  if (!res.ok || body.errors?.length || !body.data) {
    const messages = body.errors?.map(e => e.message).join('; ') ?? `HTTP ${res.status}`;
    throw new Error(`Linear API request failed: ${messages}`);
  }
  return body.data;
};

const findTicketByAttachmentUrl = async (url: string): Promise<LinearTicket | undefined> => {
  const data = await linearFetch<FindAttachmentData>(FIND_ATTACHMENT_QUERY, { url });
  return data.attachments.nodes[0]?.issue;
};

const run = async () => {
  const octokit = github.getOctokit(token);
  const { owner, repo } = github.context.repo;
  let githubPrLabelId: string | undefined;

  const loadRepoWriters = async (logins: string[]): Promise<Set<string>> => {
    const permissions = await Promise.all(
      [...new Set(logins)].map(async username => {
        try {
          const { data } = await octokit.rest.repos.getCollaboratorPermissionLevel({ owner, repo, username });
          return { username, permission: data.permission };
        } catch (e: unknown) {
          throw new Error(
            `Failed to read the permission of ${username} on ${owner}/${repo}: ${(e as Error).message}`,
            { cause: e },
          );
        }
      }),
    );
    return new Set(permissions.filter(p => hasWriteAccess(p.permission)).map(p => p.username));
  };

  const getGitHubPrLabelId = async (): Promise<string> => {
    if (githubPrLabelId) return githubPrLabelId;

    const labelData = await linearFetch<FindIssueLabelData>(FIND_ISSUE_LABEL_QUERY, {
      teamId: linearTeamId,
      labelName: LINEAR_GITHUB_PR_LABEL,
    });
    const label = [...labelData.teamLabels.nodes, ...labelData.workspaceLabels.nodes].find(
      node => !node.isGroup,
    );

    if (!label) {
      throw new Error(
        `Linear label "${LINEAR_GITHUB_PR_LABEL}" was not found for team ${linearTeamId}`,
      );
    }

    githubPrLabelId = label.id;
    return githubPrLabelId;
  };

  const getClosingIssueUrls = async (prNumber: number): Promise<string[]> => {
    const data = await octokit.graphql<{
      repository: {
        pullRequest: { closingIssuesReferences: { nodes: Array<{ url: string }> } };
      };
    }>(
      `query($owner: String!, $repo: String!, $number: Int!) {
        repository(owner: $owner, name: $repo) {
          pullRequest(number: $number) {
            closingIssuesReferences(first: 20) { nodes { url } }
          }
        }
      }`,
      { owner, repo, number: prNumber },
    );
    return data.repository.pullRequest.closingIssuesReferences.nodes.map(n => n.url);
  };

  const attachPr = async (ticket: LinearTicket, pr: { number: number; html_url: string }) => {
    const { attachmentLinkGitHubPR: link } = await linearFetch<LinkPrData>(LINK_PR_MUTATION, {
      issueId: ticket.id,
      url: pr.html_url,
      title: `GitHub PR #${pr.number}`,
    });
    if (!link.success) {
      throw new Error(`Failed to attach PR #${pr.number} to ${ticket.identifier}`);
    }
    if (link.attachment.sourceType !== 'github') {
      core.warning(`PR #${pr.number} is a plain link on ${ticket.identifier}, so Linear will not show its state`);
    }
  };

  const markSynced = (prNumber: number) =>
    octokit.rest.issues.addLabels({ owner, repo, issue_number: prNumber, labels: [LABEL] });

  if (dryRun) core.info('Dry run: nothing will be written to GitHub or Linear');

  try {
    if (!dryRun) await octokit.rest.issues.createLabel({
      owner,
      repo,
      name: LABEL,
      color: '5E6AD2',
      description: 'PR has been synced to Linear',
    });
  } catch (e: unknown) {
    if ((e as { status?: number }).status !== 422) throw e;
  }

  const allPrs = await octokit.paginate(octokit.rest.pulls.list, {
    owner,
    repo,
    state: 'open',
    per_page: 100,
  });

  const unsynced = allPrs.filter(pr => !pr.draft && !pr.labels.some(l => l.name === LABEL));
  const authorOf = (pr: (typeof allPrs)[number]): PrAuthor | null =>
    pr.user && { login: pr.user.login, type: pr.user.type, association: pr.author_association };
  const repoWriters = await loadRepoWriters(
    unsynced.flatMap(pr => {
      const author = authorOf(pr);
      return author && !isKnownInternal(author) ? [author.login] : [];
    }),
  );
  const isInternalPr = (pr: (typeof allPrs)[number]) => {
    const author = authorOf(pr);
    return author === null || isInternalAuthor(author, repoWriters);
  };
  const untracked = unsynced.filter(pr => !isInternalPr(pr));

  if (dryRun) {
    for (const pr of unsynced.filter(isInternalPr)) {
      core.info(`[dry run] Skipping PR #${pr.number}: internal author`);
    }
  }

  core.info(`${untracked.length} external PR(s) without the label — checking Linear for existing tickets`);

  for (const pr of untracked) {
    core.info(`Processing PR #${pr.number}`);

    const closingIssueUrls = await getClosingIssueUrls(pr.number);
    const closedIssueTickets = (
      await Promise.all(closingIssueUrls.map(findTicketByAttachmentUrl))
    ).filter(ticket => ticket !== undefined);
    const target = resolveSyncTarget(
      await findTicketByAttachmentUrl(pr.html_url),
      closedIssueTickets,
    );

    switch (target.kind) {
      case 'already-synced':
        core.info(`PR #${pr.number} is already attached to ${target.ticket.identifier}`);
        break;

      case 'attach-to-existing':
        if (dryRun) {
          const identifiers = target.tickets.map(t => t.identifier).join(', ');
          core.info(`[dry run] Would attach PR #${pr.number} to existing ticket(s) ${identifiers}`);
          break;
        }
        for (const ticket of target.tickets) {
          await attachPr(ticket, pr);
          core.info(`Attached PR #${pr.number} to existing ticket ${ticket.identifier}`);
        }
        break;

      case 'create': {
        const linearLabelId = await getGitHubPrLabelId();
        if (dryRun) {
          core.info(`[dry run] Would create a Linear ticket for PR #${pr.number}`);
          break;
        }
        const created = await linearFetch<CreateIssueData>(CREATE_ISSUE_MUTATION, {
          input: {
            teamId: linearTeamId,
            title: `#${pr.number} ${pr.title}`,
            description: `GitHub PR by @${pr.user?.login}: ${pr.html_url}\n\n${pr.body ?? ''}`,
            priority: LINEAR_PRIORITY_LOW,
            slaBreachesAt: new Date(Date.now() + SLA_DAYS * DAY_IN_MS).toISOString(),
            labelIds: [linearLabelId],
          },
        });
        if (!created.issueCreate.success) {
          throw new Error(`Failed to create Linear ticket for PR #${pr.number}`);
        }
        try {
          await attachPr(created.issueCreate.issue, pr);
        } catch (e: unknown) {
          // Without the attachment, only the label stops the next run from creating a second ticket.
          await markSynced(pr.number);
          throw e;
        }
        core.info(`Created Linear ticket ${created.issueCreate.issue.identifier} for PR #${pr.number}`);
        break;
      }
    }

    if (!dryRun) await markSynced(pr.number);
  }
};

run().catch(e => {
  core.setFailed((e as Error).message);
  process.exit(1);
});
