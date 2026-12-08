# Contributing to Nyra

Start with the [local setup](README.md#quick-start). Use demo mode for layout changes and point database work at a disposable Postgres database. Use fictional records and your own test provider accounts when checking an integration.

## Check your change

Run the production build and the checks for the area you touched.

```sh
npm ci
npm run build
npm run db:selftest
npm run auth:selftest
npm run mcp:smoke
npm run outreach:smoke
npm run webhooks:outbound-smoke
```

Keep SQL migrations with schema changes. Check that a fresh database can migrate and that an existing database can upgrade before merging. When changing a route, preserve its established authentication behavior and update its request, response and error documentation. If adding an optional provider, include setup, a test workflow, permission requirements and the behavior when the provider is disabled.

## Update the documentation

Edit the HTML chapters in `sites/nyra-docs/content` and the OpenAPI definitions in `sites/nyra-docs/openapi.mjs`. Build the documentation with Node.js 24 and Python 3.

```sh
python3 sites/nyra-docs/build.py
```

The published documentation is available at [nyracrm.github.io/docs](https://nyracrm.github.io/docs/). Include regenerated output and note which features, providers and deployment paths you verified when submitting a change. The published site reflects the separate documentation repository; it does not automatically update from this repository.
