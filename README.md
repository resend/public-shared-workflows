# public-shared-workflows

Reusable GitHub Actions for Resend repos.

## Actions

### `sync_prs_to_linear`

Syncs open, non-draft PRs by external authors to Linear. Idempotent: it uses a `linear-synced` label and Linear attachments to avoid duplicates across runs.

- A PR by an org member, a repo collaborator or a bot is skipped. Org membership is read with `github-org-token`, because `github.token` cannot see private memberships.
- A PR that closes a GitHub issue already tracked in Linear is attached to that ticket. No new ticket is created.
- Any other PR gets a new low-priority ticket with the `GitHub PR` label.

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
      github-org-token: ${{ secrets.GITHUB_ORG_MEMBERS_TOKEN }}
```

| Input | Description |
|-------|-------------|
| `linear-api-key` | Linear API key |
| `linear-team-id` | Linear team ID to create issues in |
| `github-token` | GitHub token with `pull-requests:read` and `issues:write` |
| `github-org-token` | GitHub token with org `Members: read` (a GitHub App installation token or a fine-grained PAT) |
| `dry-run` | `true` to log what would happen to each PR (skip, attach to an existing ticket, or create one) without writing to GitHub or Linear. Default `false`. |
