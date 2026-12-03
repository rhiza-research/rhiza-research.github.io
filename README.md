# rhiza-research.github.io
Website repository for Rhiza Reserach

## Notion pages

Every Notion page shared with the site's Notion integration is published, with its subpages, at
`rhizaresearch.org/<page title>/<subpage title>/`. To publish a page, open it in Notion, choose
**•••** → **Connections**, and add the integration; remove it to unpublish. The site rebuilds every
hour, or on demand from **Actions** → **Deploy GitHub Pages** → **Run workflow**.

The integration's token is the `NOTION_TOKEN` repository secret. To preview locally, run
`NOTION_TOKEN=... npm start`.
