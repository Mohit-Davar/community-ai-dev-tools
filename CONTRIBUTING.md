# Contributing

## Setup

You need [Bun](https://bun.sh) 1.4 or newer.

```bash
git clone https://github.com/Mohit-Davar/community-ai-dev-tools.git
cd community-ai-dev-tools
bun install
```

The repository root is the Mifos Hawk action. The other projects have their own dependencies, so run `bun install` in the folder you work on too.

## Checks

CI runs these on every pull request. Run them in the project you changed:

| Project                    | Commands                                                             |
| :------------------------- | :------------------------------------------------------------------- |
| Mifos Hawk (root)          | `bun run typecheck`, `bun run lint`, `bun run test`, `bun run build` |
| `documentation-ingestion/` | `bun run typecheck`, `bun run lint`, `bun run test`                  |
| `documentation-interface/` | `bun run typecheck`, `bun run lint`, `bun run build`                 |
| `pepper-soup/`             | `bun run typecheck`                                                  |

In the root, use `bun run test`. Plain `bun test` starts Bun's own test runner instead of Vitest.

`bun run fix` fixes lint and formatting problems. Pepper-Soup only has `bun run format`.

## Branches and commits

- Start from `dev` and open your pull request against `dev`.
- Use one branch per ticket and delete it after the merge.
- Commit messages and pull request titles need a Jira key: `feat(MIFOS-123): add search filters`.

## Releases

Merging into `main` releases Mifos Hawk when the action itself changed. The first release is `v1.0.0`. After that, `feat` commits bump the minor version, breaking changes (`feat(KEY-1)!:`) the major version, and everything else the patch version.

`dist/` is built during the release and committed to the release tag only.
