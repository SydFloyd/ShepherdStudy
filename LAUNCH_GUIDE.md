# Launch guide for shepstudy.org

## Worker and routing

1. Review the [Worker configuration](RUNBOOK.md#configuration). Supply public
   browser settings at build time and private bindings at runtime.
2. Use `npm run build:production` for the Cloudflare production environment.
   Check the generated Worker config for the `shepstudy.org` custom domain,
   the `ASSETS` binding, and the daily cleanup trigger.
3. Route `www.shepstudy.org` to the Worker for the HTTPS 308 redirect to
   `shepstudy.org`. Check that paths and query strings survive the redirect.
4. Confirm that `contact@shepstudy.org` receives mail and that `/info`,
   `/privacy`, and `/terms` describe the deployed services.

## Smoke checks

- `GET /api/health` should return `ok: true` and `checks.db: "ok"`.
- Open a chapter from the homepage, change the translation and language
  filter, and return to it from a bookmark. Check search, parallel comparison,
  cross-references, the Knowledge Tree, and the semantic map.
- Open Study from a verse. Confirm that the answer streams and that a
  follow-up uses the previous turn. Reload and check that the conversation
  clears. Try a topical question and open a related neighborhood.
- Check Interlinear, lexical fallback, and Word Analytics.
- Check that `/api/metrics/usage` rejects unauthenticated requests and returns
  aggregate usage with the metrics bearer token. Check the cleanup event in
  Worker logs after its scheduled run.
