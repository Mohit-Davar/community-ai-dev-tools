# Community AI Dev Tools

Tools that help [Mifos](https://mifos.org) projects review code and keep their documentation up to date.

This is a community project for the Mifos Initiative. It is not an official openMF release yet.

| Project                                             | What it does                                                                                  |
| :-------------------------------------------------- | :-------------------------------------------------------------------------------------------- |
| [Mifos Hawk](#mifos-hawk) (`src/`)                  | GitHub Action that reviews pull requests for security issues and updates docs after a merge   |
| [Documentation ingestion](documentation-ingestion/) | Server that collects docs from Confluence and GitHub into one searchable database             |
| [Documentation interface](documentation-interface/) | Web portal for reading and searching those docs                                               |
| [Pepper-Soup](pepper-soup/)                         | Pipeline that writes user and developer guides from Jira, Confluence and Excel specifications |

Each project has its own dependencies and README. See [CONTRIBUTING.md](CONTRIBUTING.md) to work on any of them.

## Mifos Hawk

![Pull request review: the diff is filtered, checked against OSV and regex rules, then reviewed by an LLM](images/architecture.png)

**On every pull request** it:

1. Skips tests, docs, lock files and binaries.
2. Checks added dependencies in `package.json`, `requirements.txt` and Gradle files against [OSV](https://osv.dev/).
3. Looks for exposed secrets and unsafe calls with regex rules, including your own.
4. Has an LLM confirm those findings and review the diff.
5. Posts a summary and inline comments. Later commits update the same summary, only new issues get a comment, and fixed ones are resolved.

**When a pull request is merged** it:

1. Picks the documents the change affects, or decides a new page is needed.
2. Drafts edits for each document from the part of the diff that matters to it.
3. Checks the edits and publishes them. GitBook and ReadMe docs get a pull request in the docs repository, and new pages are added to `SUMMARY.md` or `_order.yaml`. Confluence changes are posted as a comment on the merged pull request, for someone to apply.

If some documents fail, the job fails. Re-running it retries only those documents.

### Setup

Add `.github/workflows/mifos-hawk.yml` to your repository:

```yaml
name: Mifos Hawk

on:
  pull_request:
    types: [opened, synchronize, reopened, closed]

permissions:
  contents: read
  issues: write
  pull-requests: write

jobs:
  mifos-hawk:
    runs-on: ubuntu-latest
    steps:
      # The action reads .mifoshawk.yml from the checked out files
      - uses: actions/checkout@v7

      # Remembers which documents failed, so a re-run can retry them
      - uses: actions/cache/restore@v6
        with:
          path: .mifoshawk
          key: mifos-hawk-${{ github.run_id }}-${{ github.run_attempt }}
          restore-keys: mifos-hawk-${{ github.run_id }}-

      - uses: Mohit-Davar/community-ai-dev-tools@v1
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          openai-api-key: ${{ secrets.OPENAI_API_KEY }}
          docs-token: ${{ secrets.DOCS_TOKEN }}

      - uses: actions/cache/save@v6
        if: always() && github.event.pull_request.merged && hashFiles('.mifoshawk/**') != ''
        with:
          path: .mifoshawk
          key: mifos-hawk-${{ github.run_id }}-${{ github.run_attempt }}
```

`v1` exists once the first release has been published (see [Releases](CONTRIBUTING.md#releases)).

GitHub does not give secrets to workflows started from a fork, so pull requests from forks cannot be reviewed with this setup.

### Inputs

| Input                                                                   | Needed for                                                                                        |
| :---------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------ |
| `github-token`                                                          | Always                                                                                            |
| `openai-api-key`, `anthropic-api-key`, `gemini-api-key`, `groq-api-key` | One of them, for the provider you use                                                             |
| `docs-token`                                                            | GitBook and ReadMe docs. A token that can push to, and open pull requests in, the docs repository |
| `confluence-base-url`, `confluence-username`, `confluence-api-token`    | Confluence docs                                                                                   |
| `rerun-failed`                                                          | Set to `true` to retry only failed documents. Re-running a job does this for you                  |

### Configuration

Create `.mifoshawk.yml` in the root of your repository. Every section is optional.

```yaml
llm:
  provider: openai # openai, anthropic, gemini or groq
  model: gpt-6.1-terra # optional, each provider has a default

review:
  files:
    include: ["src/**"]
    exclude: ["src/generated/**"]
  security:
    # Extra manifests to check against OSV
    dependencyFiles: []
    rules:
      - id: slack-webhook
        description: Slack webhook URL detected.
        # Single quotes keep the backslashes
        pattern: 'https://hooks\.slack\.com/services/\S+'
        severity: high # high, medium or low
        fileExtensions: [".ts", ".js"] # optional

documentation:
  enabled: true
  documents:
    - platform: gitbook # or readme
      repo: your-org/docs
      branch: main
      path: guides # a folder or a single file
      audience: user # user, implementor or developer
      purpose: How-to guides for loan officers.

    - platform: confluence
      spaceKey: DEV # or pageId: "123456789"
      audience: developer
      purpose: Architecture and API notes.
```

`purpose` tells the LLM what a source is for, so be specific. Without `llm.provider`, the provider is taken from the model name, or else from the API key you set.

| Provider  | Default model         |
| :-------- | :-------------------- |
| OpenAI    | `gpt-6.1-terra`       |
| Anthropic | `claude-sonnet-5-6`   |
| Gemini    | `gemini-3.8-flash`    |
| Groq      | `openai/gpt-oss-120b` |

### Source layout

```text
src/
├── index.ts            # picks the workflow for the event
├── features/
│   ├── pr/             # pull request review
│   └── push/           # documentation updates after a merge
└── shared/             # config, LLM providers, GitHub and diff helpers
```

## License

[Mozilla Public License 2.0](LICENSE)
