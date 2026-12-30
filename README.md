# public-shared-workflows

Reusable GitHub Actions for Resend repos.

## Actions

### `sync_prs_to_linear`

Syncs open, non-draft PRs by external authors to Linear. Idempotent: it uses a `linear-synced` label and Linear attachments to avoid duplicates across runs.

- A PR by a bot, a public org member, a repo collaborator or anyone with write access to the repo is skipped. A private org member without write access is treated as external.
- A PR that closes a GitHub issue already tracked in Linear is attached to that ticket. No new ticket is created.
- Any other PR gets a new low-priority ticket with the `GitHub PR` label and a 20-day SLA.
- The ticket shows the state of the PR. The link does not change the ticket's status and posts no comment on the PR.

**Required permissions:**
```yaml
permissions:
  pull-requests: write
  issues: write
```

**Usage:**
```yaml
steps:
  - uses: resend/public-shared-workflows/.github/actions/sync_prs_to_linear@<commit-sha>
    with:
      linear-api-key: ${{ secrets.LINEAR_API_KEY }}
      linear-team-id: ${{ secrets.LINEAR_TEAM_ID }}
      github-token: ${{ github.token }}
```

| Input | Description |
|-------|-------------|
| `linear-api-key` | Linear API key |
| `linear-team-id` | Linear team ID to create issues in |
| `github-token` | GitHub token with `pull-requests:read` and `issues:write` |
| `dry-run` | `true` to log what would happen to each PR (skip, attach to an existing ticket, or create one) without writing to GitHub or Linear. Default `false`. |
