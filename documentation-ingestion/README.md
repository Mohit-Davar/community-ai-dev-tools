# Documentation ingestion

Server that collects Mifos documentation from Confluence, GitBook and ReadMe into one SQLite database, and serves it to the [documentation interface](../documentation-interface/) with full-text search.

## Run it

You need [Bun](https://bun.sh) 1.4 or newer.

```bash
bun install
bun run dev
```

The server starts on <http://localhost:3001> and syncs the sources in `sources.json`. They are all public, so no keys are needed. The first sync takes under a minute.

To change settings, copy `.env.example` to `.env`. Every variable is explained there.

## Sources

`sources.json` lists the products and where their docs live. The server reads it on startup. Removing a source from the file also deletes its pages.

```json
{
  "id": "mifos-gazelle-docs",
  "name": "Mifos Gazelle repository docs",
  "product": "mifos-gazelle",
  "audience": "implementer",
  "provider": "readme",
  "config": { "owner": "openMF", "repo": "mifos-gazelle", "basePath": "docs" }
}
```

`audience` is `user`, `implementer` or `developer`. `config` depends on the provider:

| Provider     | Config                                          | Reads                                                                   |
| :----------- | :---------------------------------------------- | :---------------------------------------------------------------------- |
| `confluence` | `spaceKey` or `pageId`                          | A whole space, or a page and everything below it                        |
| `gitbook`    | `owner`, `repo`, and optional `basePath`, `ref` | The pages listed in `SUMMARY.md`                                        |
| `readme`     | same as `gitbook`                               | Every Markdown file, sorted by `_order.yaml`. Works for any docs folder |

## Keeping docs fresh

Sources are synced again every `SYNC_INTERVAL_HOURS`. Webhooks make changes show up sooner:

- **GitHub:** add a `push` webhook for `https://<server>/webhooks/github` with content type `application/json` and the secret from `GITHUB_WEBHOOK_SECRET`.
- **Confluence:** add an automation rule that sends a `POST` web request to `https://<server>/webhooks/confluence/<source id>` with the header `Authorization: Bearer <SYNC_TOKEN>`.

If a file can't be downloaded during a sync, the previous copy is kept.

## API

| Endpoint                     | Returns                                                                            |
| :--------------------------- | :--------------------------------------------------------------------------------- |
| `GET /api/products`          | Products with page counts per audience                                             |
| `GET /api/pages`             | Page list. Filters: `product`, `source`, `provider`, `audience`                    |
| `GET /api/pages/:id`         | A page as sanitised HTML, with headings and links to the pages around it           |
| `GET /api/search?q=`         | Search results from all sources. Takes the same filters, and `limit` (at most 100) |
| `GET /api/sources`           | Sources with the result of their last sync                                         |
| `POST /api/sources/:id/sync` | Starts a sync. Needs `Authorization: Bearer <SYNC_TOKEN>`                          |
| `GET /health`                | `{"status":"ok"}`                                                                  |

## Project structure

```text
schema.sql            # database schema, applied on startup
sources.json          # products and documentation sources
src/
├── index.ts          # starts the server
├── app.ts            # Express app
├── routes/           # URLs
├── middleware/       # webhook signature and token checks
├── controllers/      # request handling, one file per resource
├── models/           # database queries and their types
├── indexer/          # syncing and scheduling
├── providers/        # Confluence, GitBook and ReadMe
├── helpers/          # Markdown and HTML processing
└── lib/              # database, environment and sources.json
```
