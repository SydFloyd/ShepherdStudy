# ShepherdStudy Runbook

## Purpose
Quick operational reference for local development, deploys, and production checks.

## Configuration

- The Worker uses `DATABASE_URL` for Neon. Keep `DIRECT_URL` for separate
  database administration.
- Configure a stable `RATE_LIMIT_SECRET` for pseudonymous IP identifiers.
  `QUOTA_ACTOR_SECRET` is the fallback key.
- For Study and AI Interlinear, see the [inference settings](README.md#privacy-first-ai-configuration).
  The same model serves every visitor.
- Public daily and burst allowances use the [anonymous limits](README.md#public-usage-limits).
  DBS uses `DBS_READS_PER_10_MINUTES` and `DBS_GLOBAL_READS_PER_10_MINUTES`.
- `ESV_API_KEY` enables Crossway access. `ESV_REQUESTS_PER_MINUTE`,
  `ESV_REQUESTS_PER_HOUR`, and `ESV_REQUESTS_PER_DAY` can lower shared ceilings.
- `WORD_LENS_CACHE_TTL_HOURS` defaults to 168. `NEXT_PUBLIC_STUDY_HISTORY_RECENT_TURNS`
  controls in-page conversation context.
- Set separate `ADMIN_METRICS_KEY` and `CRON_SECRET` bindings of at least 16
  random characters each. The corresponding endpoints reject requests when
  their keys are missing.
- `SENTRY_DSN` enables error reporting. Optional browser analytics requires
  `NEXT_PUBLIC_ANALYTICS_SCRIPT_SRC` and `NEXT_PUBLIC_ANALYTICS_DOMAIN`.

## Local Commands
- Install deps: `npm install`
- Start dev server: `npm run dev`
- Worker build check: `npm run build:vinext`
- Unit + integration tests: `npm test`
- E2E tests: `npm run test:e2e`
- Import lexicon dictionaries: `npm run import:lexicon`

## Database Operations
- Generate client: `npm run db:generate`
- Apply migrations (prod-style): `npm run db:migrate:deploy`
- Create local migration: `npm run prisma:migrate`
- RBAC apply/check:
  - `npm run db:rbac`
  - `npm run db:rbac:defaults`
  - `npm run db:rbac:check`

## Worker checks

1. Follow the [launch checklist](LAUNCH_GUIDE.md) for `shepstudy.org`.
2. Check `GET /api/health`. A database failure returns HTTP 503.
3. Review Worker logs for `csp.violation` and `maintenance.cleanup_ok`.
   The scheduled Worker calls `GET /api/maintenance/cleanup` at 03:17 UTC
   with `CRON_SECRET` as its bearer token. It deletes expired rows from
   `WordLensCache`, `EsvVerseCache`, and `RateLimitBucket`.
4. Use `GET /api/metrics/usage` with `ADMIN_METRICS_KEY` as the bearer token.
   The summary counts anonymous events overall, in the last 24 hours, and
   in the last seven days. Feature and action counts cover the last seven days.
5. For HTTP 429 responses, check `Retry-After`. Readers on the same public IP
   share quotas. Compare provider limits separately from the Study and AI
   Interlinear allowances.

## Reader behavior

- A Study follow-up includes context from the open page. Reloading clears it.
- Interlinear focuses on the first verse of a multi-verse selection.
- Lexical fallback uses `BibleLexicon` data from `npm run import:lexicon`.
