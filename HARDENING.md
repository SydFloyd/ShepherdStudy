# Hardening, Cleanup, and Optimization Catalog

## Public service controls

1. **Runtime and dependencies.** CI uses Node.js 24 and pinned actions.
   Review production dependency advisories alongside the test and build checks.
2. **Bounded every API request body (high).** JSON routes now stream through a
   shared 256 KiB ceiling and reject oversized, malformed, invalid UTF-8, or
   dishonest `Content-Length` requests.
3. **Shared Scripture limits.** Expiring PostgreSQL buckets protect DBS
   reads per IP and globally. Crossway requests use shared minute, hour,
   and day limits. Both use serializable transactions.
4. **Made quota enforcement concurrency-safe and privacy-preserving (high).**
   Quota decisions run at serializable isolation with bounded conflict retries.
   IP addresses are digested with a configured key or hashed if no key is set.
   Changing the browser user agent leaves the quota unchanged.
5. **Protected operational endpoints.** Metrics and cleanup use separate
   bearer keys and constant-time digest comparison. Their responses and the
   database health check disable caching.
6. **Stateless Study.** The client sends bounded conversation context with
   each request. The server streams results without storing the conversation.
   Recent jumps exclude Study destinations.
7. **Anonymous metrics.** The usage endpoint groups anonymous events by
   feature and action and omits individual event records.
8. **Reduced sensitive telemetry (medium).** Logger redaction covers prompts,
   queries, answers, replies, context, email, and user text. Usage tracking stores
   referrer paths without query strings.
9. **Improved hot-path and reporting efficiency (medium).** Multi-passage study
   lookups run concurrently. The metrics endpoint performs counts and
   grouping in PostgreSQL.
10. **Repository hygiene.** Generated SQLite, test, and build artifacts are
    ignored. The Vitest config uses ESM and TypeScript checks test globals.
11. **Expanded browser hardening headers (medium).** Added cross-origin isolation,
    DNS prefetch, and legacy cross-domain policy protections to the existing frame,
    MIME sniffing, referrer, permissions, and HSTS headers.
12. **Report-only CSP.** The policy permits configured analytics and Sentry
    origins. The bounded report endpoint removes URL queries, fragments, data
    payloads, and excess batch entries.
13. **PostgreSQL contention.** CI checks that concurrent Study requests respect
    the burst limit.
14. **Scheduled cleanup.** The Cloudflare Worker removes expired Word Lens and
    ESV cache rows and rate-limit buckets daily when configured.
15. **Bounded licensed ESV access (high).** Added one server-side Crossway API
    identity with conservative global request budgets, a 450-slot expiring cache,
    per-book and aggregate per-page ceilings below one half of a book, exact
    display attribution, and ESV-specific retry guidance. Compare, multi-passage
    study, and previews share display budgets. Earlier turns hide quotations.
    Word Lens stores derived results and rehydrates ESV text on demand.
16. **Resilient translation defaults.** English pickers prioritize NASB,
    ESV, KJV, and WEB. The picker falls back to local WEB if the remote
    catalog cannot supply the default.

## Ranked next improvements

1. **Enforce CSP after observation (high value).** Review production violation
   telemetry, remove avoidable inline allowances, then graduate the report-only
   policy to a nonce- or hash-based enforced policy without forcing static pages
   into unnecessary dynamic rendering.
2. **Major-version modernization (medium value).** Plan Prisma 7, OpenAI
   SDK 7, Zod 4, and TypeScript 7 as separate reviewed upgrades with
   behavior and migration tests. They were intentionally excluded from this
   security pass to avoid bundling unrelated breaking changes.
3. **Cache effectiveness metrics (medium value).** Track word-lens hit/miss/age
   without recording study text so prompt-version churn and avoidable AI cost are
   visible.
