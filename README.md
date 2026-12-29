# ShepherdStudy

[ShepherdStudy](https://shepstudy.org) offers free public Scripture tools and
optional AI assistance without accounts or payments. Contact
[contact@shepstudy.org](mailto:contact@shepstudy.org).

## Mission Guardrails

Before any feature work, read `MISSION.md`.  
Its mission principles and non-negotiables are intended to remain unchanged.

## Stack

- Next.js (App Router, TypeScript)
- Cloudflare Workers with vinext and a static asset binding
- Prisma + PostgreSQL (Neon in production)
- OpenAI-compatible Node SDK transport (OpenRouter ZDR, self-hosted, or other providers)

## Features

- **Scripture-first home (`/`) and reading directory (`/read`)**: begin with a
  passage, browse all 66 books, or enter a word, Strong's code, or study question.
  Book aliases such as `1 Cor 10:13` open the canonical chapter. Keyword searches
  from remote editions use local WEB text.
- **Chapter reading (`/passage/[book]/[chapter]`)**: Scripture stays primary, with
  verse highlighting, paragraph structure, footnotes, and a Verse Study Drawer
  for comparison, original-language study, and related verses.
- **Explore Scripture by Meaning (`/explore`)**: a Knowledge Tree with 14 regions,
  70 neighborhoods, and 279 leaf clusters covers all **31,098 indexed verses**.
  Follow EmbeddingGemma 2 semantic neighbors, browse every member of a leaf, or
  switch from Tree to the interactive Constellation Map. Bundled measurements
  power discovery without live embeddings or AI calls. Similarity is an
  exploratory aid, never doctrinal authority.
- **Scripture search (`/search`)**: keyword and quoted-phrase search with
  highlighted matches, testament/book filters, direct-reference cards, and
  Strong's cards. Full-text and concordance searches use local public-domain
  English editions, with a notice when a remote selection falls back to WEB.
- **Parallel comparison (`/compare`)**: compare 2–6 translations with linked
  word differences in two-column Diff mode or verse-by-verse Parallel mode.
  Shareable URLs preserve references, translation selections, and view. Each
  edition retains its attribution and licensing limits.
- **Dynamic Interlinear (`/word-lens`)**: a single full request populates both
  full and map caches. Explore Hebrew/Greek tokens aligned to a selected
  multilingual translation, with keyboard navigation, RTL support, Strong's
  links, and labeled AI-aligned, lexicon-fallback, or unmapped glosses.
  Alignment coverage remains visible for human review.
- **BLB-style Strong's Lexicon & Concordance (`/word-analytics`)**: search English
  meanings, transliterations such as `chesed`, original words, or Strong's codes.
  Read definitions, pronunciation, clickable derivation roots, book distribution,
  morphology statistics, and English verse previews without AI quota use.
- **Study (`/study`)** streams answers for questions, passages, or both.
  Topical prompts use grounded Knowledge Tree candidates. React keeps the
  conversation in the open page and sends recent turns and condensed earlier
  context for follow-ups. Reload or start a new study to clear the conversation.
  The server does not store conversations.
- Reader preferences, language filters, bookmarks, last passage, and recent
  jumps use browser storage. Translation selections travel in links.
- Searchable multilingual translation pickers, Digital Bible Society editions,
  bounded on-demand ESV access, UHB/UGNT originals, and source attribution.
- Server-configured OpenRouter ZDR and local OpenAI-compatible inference,
  including vLLM/Ollama on DGX Spark or 2×3090 hosts; resumable Interlinear cache
  prewarming uses the same server-side configuration.

## Local setup

Use Node.js 24 or newer (or prefix commands with `mise exec --` when using mise).

1. Install dependencies:

```bash
npm install
```

2. Configure the server environment.

Use `DATABASE_URL` for runtime PostgreSQL access. Reserve `DIRECT_URL` for
database administration. Set `RATE_LIMIT_SECRET` for stable pseudonymous IP
identifiers. The fallback key is `QUOTA_ACTOR_SECRET`. Configure inference
with the `AI_*` settings below. Use separate random values of at least 16
characters for `ADMIN_METRICS_KEY` and `CRON_SECRET` to enable the protected
operations. Keep server credentials out of client code and version control.

Set `ESV_API_KEY` to offer the English Standard Version. ESV text is fetched
server-side; never expose this token through a `NEXT_PUBLIC_` variable.

The Cloudflare Worker uses the edge-provided `cf-connecting-ip` for anonymous
quotas and rate limits. On a separate Node origin, that header requires an
authenticated proxy with a shared `CLOUDFLARE_PROXY_SECRET`.

3. Generate the Prisma client with `npx prisma generate`.

An existing populated Neon database needs no schema changes. Legacy models
remain in Prisma for compatibility. For a new database, see [Neon setup](NEON_SETUP.md)
and the import commands under Bible data architecture.

4. Run the app:

```bash
npm run dev
```

Open `http://localhost:3000`.

## Cloudflare Workers

`npm run build:vinext` builds the Worker in `dist/server` and static assets in
`dist/client`. The six discovery files under `_shepherd-data` are accessed
through the Worker’s `ASSETS` binding. Keep the matching `run_worker_first`
rule so direct requests receive a 404.

`npm run build:production` selects the `shepstudy.org` custom domain. The
`www` redirect also requires routing that hostname to this Worker. Provide
public `NEXT_PUBLIC_*` settings at build time and configure server credentials
as Worker secrets. Prisma uses a Neon `DATABASE_URL` at runtime. Migrations
use `DIRECT_URL` separately. The daily cleanup runs at 03:17 UTC when
`CRON_SECRET` is configured. Use at least 16 characters for that binding.
`SENTRY_DSN` enables server error envelopes. Optional browser analytics uses
`NEXT_PUBLIC_ANALYTICS_SCRIPT_SRC` and `NEXT_PUBLIC_ANALYTICS_DOMAIN`. Set the
latter to `shepstudy.org` when enabling analytics on the production domain.

## Public usage limits

| Tool | Per IP per UTC day | Per IP per minute |
| --- | --- | --- |
| Study | `ANONYMOUS_STUDY_DAILY_LIMIT` (5) | `ANONYMOUS_STUDY_BURST_PER_MINUTE` (3) |
| AI Interlinear and map combined | `ANONYMOUS_INTERLINEAR_DAILY_LIMIT` (20) | `ANONYMOUS_INTERLINEAR_BURST_PER_MINUTE` (8) |

Lexical lookups and local Scripture browsing use no AI quota. The DBS read
limiter defaults to 120 requests per IP and 5,000 overall per ten minutes.
Crossway requests share minute, hour, and day limits. Rate-limited clients
should respect `Retry-After`. Quota and usage rows have a null `userId`.


## Privacy-first AI configuration

All inference goes through `lib/ai-provider.ts`. Configure these variables only
on the server; never prefix them with `NEXT_PUBLIC_`. Keys, inference URLs, and
provider settings are not returned to the browser. AI is a fallible assistant,
never an authority or replacement for Scripture, prayer, pastors, or local church
life. Provider changes do not change application quotas or Scripture licensing.

Choose one of these blocks and replace the key/model placeholders. Restart the
application after changing its environment. No database migration is needed.

### OpenRouter ZDR

```dotenv
AI_PROVIDER="openrouter-zdr"
AI_BASE_URL="https://openrouter.ai/api/v1"
AI_API_KEY="replace-with-openrouter-key"
AI_MODEL="openai/gpt-4.1-mini"
AI_ZDR_REQUIRED="true"
AI_JSON_MODE="auto"
AI_TIMEOUT_MS="25000"
```

Every completion includes `provider: { data_collection: "deny", zdr: true }`,
`HTTP-Referer: https://shepstudy.org`, and `X-Title: ShepherdStudy`. These constraints
remain on retries. No eligible endpoint means a failure; the app never retries
with a weaker privacy policy or a different provider. Review OpenRouter's
[ZDR policies and account settings](https://openrouter.ai/docs/guides/features/zdr),
including retention exceptions and any Safety Retention opt-in, and select a
model with eligible endpoints. `AI_ZDR_REQUIRED=false` cannot disable the
constraints in `openrouter-zdr` mode. Models use OpenRouter's `publisher/model`
identifiers; the example preserves the existing baseline model through routing.

### Local / homelab inference (vLLM or Ollama)

```dotenv
AI_PROVIDER="local"
AI_BASE_URL="http://192.168.1.50:8000/v1"
AI_API_KEY=""
AI_MODEL="local-model"
AI_ZDR_REQUIRED="true"
AI_ALLOW_PRIVATE_HTTP="true"
AI_JSON_MODE="auto"
AI_TIMEOUT_MS="25000"
```

For vLLM, set `AI_MODEL` to its served model ID (for example, start the server
with `--served-model-name local-model`). For Ollama, use its installed model tag
and an endpoint such as `http://127.0.0.1:11434/v1`. A DGX Spark or 2×3090 host
works through the same interface. The Next.js server must be able to reach the
inference host; `localhost` refers to that server/container. A remote hosted app
needs a private network connection to a LAN/Tailscale server.

Local keys are optional; the transport uses `local-no-key` when omitted. Disable
prompt/output logging, training pipelines, and external telemetry on the
inference server before declaring `AI_ZDR_REQUIRED=true`. Self-hosting alone
does not establish zero retention. `AI_ALLOW_PRIVATE_HTTP=true` explicitly permits
unencrypted non-loopback connections in production; use it only for trusted
private connections. Otherwise production requires HTTPS outside loopback.

### Generic OpenAI-compatible ZDR / no-training API

```dotenv
AI_PROVIDER="openai-compatible"
AI_BASE_URL="https://inference.example.com/v1"
AI_API_KEY="replace-with-provider-key"
AI_MODEL="provider-model-id"
AI_ZDR_REQUIRED="true"
AI_JSON_MODE="auto"
AI_TIMEOUT_MS="25000"
```

Replace the example endpoint/model with the provider's actual chat-completions
API settings (for example, an eligible Venice or Fireworks deployment). Verify
its no-training and ZDR agreement and enable any required account settings first.
Outside OpenRouter, `AI_ZDR_REQUIRED=true` records the operator's attestation;
the compatible API cannot negotiate or verify retention. The app does not send
OpenRouter-specific routing fields to other services. For explicit OpenAI use,
set `AI_PROVIDER="openai"` and `AI_API_KEY`; ZDR requires an eligible agreement
and settings there too.

### Resolution, JSON compatibility, and legacy setups

| Variable | Behavior |
| --- | --- |
| `AI_PROVIDER` | `openrouter-zdr`, `local`, `openai-compatible`, or `openai` |
| `AI_BASE_URL` | OpenRouter defaults to `https://openrouter.ai/api/v1`; local defaults to `http://localhost:11434/v1`; explicit OpenAI defaults to its official HTTPS API; generic requires a URL |
| `AI_API_KEY` | Required except for `local` |
| `AI_MODEL` | Model for Study and Interlinear |
| `AI_ZDR_REQUIRED` | OpenRouter routing constraint, or operator privacy-policy attestation elsewhere; unset/false does not attest ZDR elsewhere |
| `AI_JSON_MODE` | `auto` (default), `json_object`, or `prompt_only` |
| `AI_ALLOW_PRIVATE_HTTP` | Only literal `true` allows production HTTP outside loopback |
| `AI_TIMEOUT_MS` | Positive integer per-attempt timeout, default `25000`; SDK transient retries remain enabled |

Without `AI_PROVIDER`, an OpenRouter host infers `openrouter-zdr`; loopback and
RFC1918 IPv4 hosts infer `local`; other explicit URLs infer `openai-compatible`.
Without an explicit provider or URL, the default is `openai`. Set the provider
explicitly for private DNS/Tailscale hosts. Invalid settings fail without echoing
their values. URLs cannot contain credentials, query parameters, or fragments.

`auto` requests JSON-object mode and retries once without `response_format` only
after an HTTP 400 explicitly rejecting that parameter. `json_object` never relaxes
the format; `prompt_only` omits it from the first request. All modes require a
JSON-only prompt, extract fenced/prose-wrapped JSON, and validate the result with
Zod. Authentication, rate-limit, privacy-routing and connection errors receive
provider-neutral messages without raw upstream details.

Unset **all** the supported `AI_*` variables to retain the legacy `OPENAI_API_KEY`,
`OPENAI_MODEL`, `OPENAI_ORGANIZATION`, and `OPENAI_PROJECT`
configuration. The legacy default remains `gpt-4.1-mini`. Legacy keys, organization,
project and models are ignored when `AI_*` is configured. Provider defaults are
`openai/gpt-4.1-mini` for OpenRouter, `local-model` for local inference, and `default`
for generic APIs; set `AI_MODEL` to the actual served model for local/generic
endpoints.

`getAiPrivacyPosture()` exposes only the provider label and boolean ZDR,
no-training and self-hosted metadata. It reports declared/enforced configuration,
not an audit of the provider. Local/generic configurations report ZDR/no-training
only when attested with `AI_ZDR_REQUIRED=true`; legacy OpenAI does not claim ZDR.

Study inference receives prompts, relevant conversation text, selected
references, and any grounded candidates. Word Lens receives verse text and
language tokens. Provider retention depends on the deployment. See
`/privacy` for details. `NEXT_PUBLIC_STUDY_HISTORY_RECENT_TURNS` sets the
number of full turns sent for follow-ups (default 8, range 2–24).

## Resumable Interlinear prewarming

Run the app with its Bible/original-language/lexicon data imported and its
server-side `AI_*` configuration set. The zero-extra-dependency Node.js script
calls **only `POST /api/word-lens`**: a successful full request already populates
both full and map caches. Its HTTP body contains only `reference` and
`translation`; it never sends AI keys, inference URLs, or provider/model overrides.
`--base-url` names the ShepherdStudy app, not the GPU inference endpoint.

Preview the popular chapter batch offline, without a running server or file writes:

```bash
node scripts/prewarm-word-lens-cache.mjs --dry-run --preset popular
```

The popular preset expands Genesis 1, Psalm 23, John 1, and Romans 8 into 127
verses (381 targets with the default three translations). Chapter expansion uses
standard English verse boundaries from bundled metadata and works offline for
all 1,189 chapters. Use full book names; `Psalm` and `Psalms` are both accepted.

Start gently on a local GPU, then increase concurrency to 2–4 after measuring
capacity on the running inference server. The CLI uses anonymous app routes;
for a private local batch, configure the running server's existing
`ANONYMOUS_INTERLINEAR_DAILY_LIMIT` and
`ANONYMOUS_INTERLINEAR_BURST_PER_MINUTE` to accommodate the planned target count
and measured GPU throughput. The usual defaults are 20/day and 8/minute, so the
popular preset needs a larger local allowance or several resumed runs. The
script does not bypass quotas. Then run:

```bash
npm run prewarm:word-lens -- --preset popular \
  --translations web,kjv,asv --concurrency 1 --delay-ms 150 \
  --checkpoint .cache/interlinear-popular.json \
  --report .cache/interlinear-quality.json --min-match-ratio 0.8
```

Rerun the same command to resume. Every successful `reference|translation` pair
is saved with an atomic checkpoint replacement; failed or interrupted pairs are
retried on the next run. Ctrl+C stops scheduling work and saves a report when
requested. A 429 response is retried once using bounded `Retry-After` backoff.
Failed requests do not stop the remaining batch; a run with failures exits 1.
Use one process per checkpoint, and a fresh checkpoint when changing the app,
model, or deliberately rebuilding expired/cleared caches.

Choose specific verses, whole chapters, or combine them with the preset;
overlapping targets are deduplicated:

```bash
node scripts/prewarm-word-lens-cache.mjs \
  --base-url http://localhost:3000 \
  --references "John 1:1,John 3:16" --chapters "Psalm 23,Romans 8" \
  --translations web,kjv --checkpoint .cache/interlinear-selected.json
```

| Flag | Default / behavior |
| --- | --- |
| `--base-url <url>` | `PREWARM_BASE_URL` or `http://localhost:3000` |
| `--translations <csv>` | `PREWARM_TRANSLATIONS` or `web,kjv,asv` |
| `--references <csv>` | Original 20 starter verses when no targeting flags are supplied |
| `--chapters <csv>` | Expand full chapters into individual verse requests |
| `--preset popular` | Genesis 1, Psalm 23, John 1, Romans 8 |
| `--concurrency <n>` | 1; integer from 1 to 4 |
| `--delay-ms <n>` | 150; pause between requests per worker |
| `--checkpoint <file>` | Optional JSON file recording successful pairs and quality measurements |
| `--report <file>` | Optional JSON summary and failure details |
| `--min-match-ratio <n>` | 0.8; flag successful verses below this 0–1 threshold for spot-checking |
| `--dry-run` | Print pending targets, skip completed pairs, and exit without requests or writes |
| `--help` | Print usage |

Reports include total/cached/generated/failed/pending counts, resumed (`skipped`)
pairs, average `alignmentSummary.targetMatchRatio`, measured/missing quality
counts, and low-coverage reference/translation pairs. Successful checkpoint
measurements are included on resume. Cached/generated describe the original
successful response; skipped is a separate resume count. Missing measurements
are excluded from the average. Low coverage invites human review and does not
by itself fail the batch. Existing server quotas and cache TTLs still apply.

## Testing

```bash
npm run lint
npx tsc --noEmit
npm run test:unit
npm run test:integration
node scripts/prewarm-word-lens-cache.mjs --dry-run --preset popular
npx playwright test --list
```

Run the browser suite with Chromium installed:

```bash
npx playwright install chromium
npm run test:e2e
```

Playwright starts the local Next.js server automatically (or reuses one on port
3000). The new `tests/e2e/shepherd-flows.spec.ts` covers homepage routing,
66-book navigation, keyword/Strong's/reference search, Diff and Parallel
comparison, the real Knowledge Tree and Constellation Map, leaf pagination,
lexicon/concordance study, related neighborhoods, and 390×844 mobile navigation
and overflow. Other suites cover Study streaming, reader settings, and Interlinear.

Browser fixtures intercept DB/AI API routes with `page.route(...)`; no live
database or AI API key is required. Knowledge Tree responses remain real because
they use static bundled assets. The homepage reference test stubs its
server-rendered chapter destination to isolate navigation from database access;
chapter rendering also has separate integration coverage. Unit tests cover
prewarmer parsing, dry-run behavior, resume, concurrency, retries, and alignment
reports. Database concurrency integration tests are opt-in via
`RUN_POSTGRES_INTEGRATION=1` and require a configured PostgreSQL instance.

## API endpoints

- `POST /api/study` accepts a prompt or passage and optional in-page `history`.
  Send `stream: true` for SSE events (`meta`, `delta`, `done` or `error`).
- `GET|POST /api/bible/search` supports keyword, reference, and Strong's lookup.
- `GET /api/bible/translations`, `POST /api/passage-preview`
- `GET /api/bible/crossrefs` for classic cross-references
- `GET /api/knowledge-tree` (regions, node details, filtering, or `map=1`)
- `GET /api/bible/related` (semantic neighbors by `ref`, or paginated members by `leaf`)
- `POST /api/verse-compare` (2–6 translation columns)
- `POST /api/word-lens` (full Interlinear; fills full + map caches)
- `POST /api/word-lens/map` (compact alignment reads)
- `GET /api/word-analytics?mode=lexicon` and `POST /api/word-analytics`
- `GET /api/health` checks database availability.
- `POST /api/csp-report` accepts bounded browser security reports.
- `GET /api/metrics/usage` requires `Authorization: Bearer <ADMIN_METRICS_KEY>`.
  It returns anonymous totals and seven-day breakdowns by feature and action.
- `GET /api/maintenance/cleanup` requires `Authorization: Bearer <CRON_SECRET>`.
  It removes expired Word Lens cache rows, ESV cache rows, and rate-limit buckets.

## Bible data architecture

- WEB, KJV, and ASV chapter text is loaded from PostgreSQL (`BibleVerse` table)
  to keep common English reading fast and independent.
- Additional translated editions are requested on demand from the Digital
  Bible Society and cached without bulk-ingesting their library. The catalog is
  cached for 24 hours and chapter responses for 7 days to minimize upstream
  traffic. Edition copyright and source metadata travel with displayed Scripture.
- ESV text is requested on demand from Crossway under one application identity.
  A shared expiring cache is hard-capped at 450 verse slots and below 45% of any
  book. Aggregate response/page budgets also cover comparisons, multi-passage
  studies, and recommendation previews. Earlier turns hide ESV quotations.
  Word Lens caches omit raw ESV text and rehydrate it on demand. Cache hits
  update recency, least-recently-used verses are evicted first, and the default
  seven-day expiry periodically refreshes popular text from Crossway.
- English translation lists begin with NASB (the default), ESV, KJV, and WEB;
  remaining editions retain their catalog order. If the remote catalog is
  temporarily unavailable, a new NASB selection falls back to local WEB.
- The public-domain import command downloads texts from eBible and loads:
  - `WEB` (local fallback)
  - `KJV`
  - `ASV`
- `npm run import:original` downloads and imports:
  - `UHB` (Hebrew Old Testament)
  - `UGNT` (Greek New Testament)
- `npm run import:lexicon` downloads and imports:
  - OpenScriptures Strong's Hebrew dictionary
  - OpenScriptures Strong's Greek dictionary
- `npm run import:usfm` upgrades WEB/KJV/ASV imports to USFM-backed structure:
  - paragraph grouping
  - verse-level footnotes and cross-references
- Recommendation links open the app route: `/passage/[book]/[chapter]?ref=...`
- Translation is preserved in links via `&translation=...`.
- Approximate or ambiguous book names are resolved using aliases/fuzzy matching.
- Testament compatibility is enforced for original-language versions:
  - `UHB` supports Old Testament books
  - `UGNT` supports New Testament books
- UHB/UGNT source attribution: unfoldingWord resources (CC BY-SA 4.0).
- Digital Bible Society source and edition copyright details are shown with
  remotely provided Scripture. See `/info` for the full attribution.
- ESV quotations are marked at each display point; the complete Crossway
  copyright and user-copying notice is on `/info`.

## Notes

- `/study` modes:
  - `passage_only`: "Passage Companion" with default behavior "Context & Companion"
  - `prompt_only`: "Topical Discovery" with default behavior "Topical Scout" and optional anchor passage from recommendations
  - `passage_and_prompt`: "Passage-Anchored Inquiry" with default behavior "Triangulated Guidance"
