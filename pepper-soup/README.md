# Pepper-Soup

Writes user and developer guides from Jira epics, Confluence specifications, Excel workbooks, webinar notes and the Mifos Web App source code.

Every statement in the guides cites a fact, and every fact cites the passage or table row it came from. The output is Markdown for GitBook and storage format for Confluence.

## Run it

You need [Bun](https://bun.sh) 1.4 or newer, and the source documents, which are not in this repository (see [Inputs](#inputs)).

```bash
bun install
cp .env.example .env   # then add an API key
bun run start
```

| Command                                    | What it does                                                      |
| :----------------------------------------- | :---------------------------------------------------------------- |
| `bun run start`                            | Runs the pipeline with `config/sources.json`                      |
| `bun run start path/to/sources.json`       | Uses another config file                                          |
| `bun run start --only recovery/charge-off` | Test run for some pages. Output goes to `docs/pepper-soup-smoke/` |
| `bun run screenshots`                      | Adds Web App screenshots to the finished guides                   |

A full run makes many LLM calls. Each answer is cached, so a stopped run continues where it left off, and later runs only pay for what changed. The run ends with a table of calls, tokens and estimated cost.

## How it works

```text
Jira, Confluence, Excel, webinar, Web App code
        │
1 Sources   split everything into units and link them to guide sections
2 Extract   LLM turns each unit into facts that quote their source
3 Plan      LLM sorts facts into sections; code checks nothing is lost
4 Write     LLM writes each section and cites the facts it used
5 Review    code checks every topic; LLM fixes only the ones with problems
6 Publish   final checks, then GitBook and Confluence output
```

**Sources.** Epics, tickets, sheets and Confluence sections become units with stable ids. Sections are linked to epics through `sidebar-map.json`, and to Web App screens through `ui-map.json`. The stage stops if a link in `sidebar-map.json` is missing or outdated.

**Extract.** A fact is dropped if its quote or table row can't be found in the source.

**Plan.** Each fact is written in one section per audience, and other sections link to it. Incomplete facts are left out with a reason, and API details are kept out of the user guide. Changes from earlier behaviour go to a What's New page.

**Write.** The model returns blocks (paragraphs, steps, tables, diagrams), not Markdown. Diagrams are nodes and edges, so the Mermaid code is always valid.

**Review.** Checks include numbers that no source contains, uncited or repeated facts, internal names and ticket numbers. A fix is kept only if it leaves fewer problems.

**Publish.** Everything is published. Problems that need a person are listed in `needs-review.md`, with the page and the source passages.

The specifications describe features that are already built, so "should" and "will" are written as current behaviour.

## Inputs

`config/sources.json` points to all inputs. Paths are relative to that file.

| Field             | What it is                                                                | In the repository |
| :---------------- | :------------------------------------------------------------------------ | :---------------- |
| `sidebar`         | Guide structure: pages and sections for each audience                     | no                |
| `featureMap`      | Jira export with epics, tickets and their attachment paths                | no                |
| `attachmentsRoot` | Confluence pages (HTML) and Excel files                                   | no                |
| `webinar`         | Slide notes and transcripts. Optional                                     | no                |
| `codebase`        | Checkout of the [Mifos Web App](https://github.com/openMF/web-app)        | no                |
| `sidebarMap`      | Which epic each section is written from                                   | no                |
| `uiMap`           | Which Web App screens belong to each section                              | yes               |
| `superseded`      | Sources to skip because they describe old or rejected behaviour. Optional | yes               |
| `internalNames`   | Names that must never appear in the guides. Optional                      | yes               |

Apart from `sidebar-map.json`, the files that are not in the repository belong in `attachments/`, which Git ignores.

`sidebar-map.json` names private tickets and files, so git ignores it. If it doesn't exist, the pipeline drafts it from matching titles. Fill in every `"epicId": null` by hand, or list the epic under `excludedEpics` with a reason.

A screen in `ui-map.json` needs two quotes as evidence: a phrase from the section and a label from the screen. If either isn't found, the screen is skipped and reported in `needs-review.md`.

## Output

| Path                                          | Content                                         |
| :-------------------------------------------- | :---------------------------------------------- |
| `docs/<feature>/gitbook/{user,developer}/`    | Markdown with a `SUMMARY.md`                    |
| `docs/<feature>/confluence/{user,developer}/` | Confluence storage format (`.xml`) and Markdown |
| `docs/<feature>/evidence-map.json`            | The facts and source quotes behind each block   |
| `knowledge-base/<feature>/needs-review.md`    | Problems for a person to solve                  |
| `knowledge-base/<feature>/`                   | Results of each stage, and the LLM caches       |

A new run deletes only files that the pipeline wrote itself.

## Screenshots

`bun run screenshots` follows the steps in the finished guides on a Mifos server, takes screenshots and adds them to the pages. It creates demo loans, so don't point it at a production server.

It uses the public demo server by default. Set `MIFOS_URL`, `MIFOS_USER`, `MIFOS_PASSWORD`, `MIFOS_TENANT` or `MIFOS_CLIENT` to change that. Install the browser once with `bunx playwright install chromium`.

## Project structure

```text
config/               # sources.json, ui-map.json and your own sidebar-map.json
scripts/              # screenshots
src/
├── index.ts          # command line
├── pipeline.ts       # runs the stages in order
├── stages/           # one file or folder for each stage
│   ├── sources/
│   ├── extract.ts
│   ├── plan/
│   ├── write.ts
│   ├── review.ts
│   └── publish/
├── sources/          # readers for Confluence, Excel, the webinar and the Web App
├── llm/              # model calls, prompts, schemas and usage
├── config/           # environment and output paths
├── types/
└── utils/
```
