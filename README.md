# bitbucket-pr-status

Shows the open Bitbucket pull request of the branch you have checked out, in a band above the prompt in Claude Code: PR number and title, approvals, changes requested, and CI status. It refreshes every minute and shows a toast when a build turns failed.

Claude Code's own pull request tracking only supports GitHub, GitLab and Gerrit today (anthropics/claude-code#38179), so in a Bitbucket checkout this band is the way to keep the pull request in view.

## Install

At the prompt of a terminal session:

```
/plugin install bitbucket-pr-status --marketplace felipecrs/bitbucket-pr-status
```

From a shell:

```
claude plugin install bitbucket-pr-status --marketplace felipecrs/bitbucket-pr-status
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `felipecrs/bitbucket-pr-status`, then Add plugin.

## Setup

Open a session in a Bitbucket checkout. If a pull request is open for the current branch, the band appears above the prompt; nothing shows otherwise.

The plugin reads the Bitbucket Cloud REST API, authorized in this order:

1. **Plugin options**: set `bitbucket_username` and `bitbucket_token` (`/plugin` or `/config`). With the username set, the pair is sent as Basic auth; an access token with the username empty is sent as a Bearer header. An app password goes through these options.
2. **Git credential helper** (zero setup): with both options empty, the plugin runs `git credential fill` for the HTTPS credential of bitbucket.org and sends it as a Bearer token. Prompts are disabled, so with nothing stored the band just does not appear. A Git Credential Manager OAuth token works here; an app password does not, since it needs Basic auth, so use the options for one.

## How it works

- Reads `origin` and the current branch, then picks the newest open pull request whose source branch matches; merged, declined and superseded ones are ignored.
- Pulls approvals and changes-requested from the pull request participants, and the build statuses of the head commit.
- Calls only `api.bitbucket.org`, never writes: the token is used to read pull request and build data.

## Limitations

- Bitbucket Cloud only: Server and Data Center are not supported yet.
- Display only: it does not comment, merge, or drive review. The desktop app's native pull request features (auto-fix, auto-merge, review comments) still do not work for Bitbucket pull requests.

## Development

`claude plugin validate` and `claude plugin test` run against the repository root.

MIT licensed, see LICENSE.