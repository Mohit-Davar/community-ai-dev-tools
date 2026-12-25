# Documentation interface

Web portal for Mifos documentation. It shows pages from Confluence, GitBook and ReadMe in one layout, grouped by product and audience, with search across all of them.

The content comes from the [documentation ingestion](../documentation-ingestion/) server.

![Searching the portal for "loan officer"](../images/portal-search.png)

## Run it

You need [Bun](https://bun.sh) 1.4 or newer.

```bash
# In documentation-ingestion/
bun install && bun run dev

# In documentation-interface/
bun install && bun run dev
```

Open <http://localhost:3000>. If the ingestion server isn't on `http://localhost:3001`, copy `.env.example` to `.env` and set `DOCS_API_URL`.

## Pages

| Path            | Shows                                                          |
| :-------------- | :------------------------------------------------------------- |
| `/`             | Home                                                           |
| `/docs`         | All products                                                   |
| `/docs/users`   | Products for one audience. Also `implementers`, `contributors` |
| `/product/<id>` | The page tree of a product, with an audience filter            |
| `/doc/<id>`     | A documentation page                                           |

Press <kbd>Ctrl</kbd>+<kbd>K</kbd> to search from anywhere.

## Project structure

```text
app/
├── api/search/       # passes browser searches on to the ingestion server
├── components/       # home page sections
├── doc/  docs/  product/
components/           # layout, search and shared components
hooks/
lib/                  # API client, types, audiences and product styles
```

Products come from `sources.json` in the ingestion project. To give a new one its own icon and colour, add it to `lib/product-styles.ts`.
