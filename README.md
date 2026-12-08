# ShepherdStudy

Bible study web application with Scripture-first, assistive AI recommendations
through configurable OpenAI-compatible inference providers.

## Mission Guardrails

Before any feature work, read `MISSION.md`.  
Its mission principles and non-negotiables are intended to remain unchanged.

## Stack

- Next.js (App Router, TypeScript)
- NextAuth (credentials auth)
- Prisma + PostgreSQL (Neon in production)
- OpenAI-compatible Node SDK transport (OpenRouter ZDR, self-hosted, or other providers)

## Features

- Register/login with verified email + password
- One-time email verification and password recovery through Postmark
- Submit a passage and optional context
- Study mode accepts passage-only, prompt-only, or both
- AI-generated related references + practical applications
- Clickable references that open chapter view with highlighted verses
- Fuzzy/alias book matching (e.g. `corinthians`, `corinthans`)
- Searchable multilingual translation selector across reading and study tools
- Dynamically loaded Digital Bible Society editions with source attribution
- On-demand ESV access through Crossway's official API with bounded caching
- Optional original-language versions: UHB (Hebrew OT), UGNT (Greek NT)
- Save study sessions for authenticated users
- Dashboard showing recent sessions
- Save a verse, contiguous range, or whole chapter for memorization practice
- Word-level recall scoring, reverse-address flashcards, and cached next-passage suggestions

## Local setup

1. Install dependencies:

```bash
npm install
```

2. Configure environment:

```bash
cp .env.example .env
```

Set `NEXTAUTH_SECRET`, the `AI_*` configuration described below, `TURNSTILE_SECRET`,
`TURNSTILE_HOSTNAMES` (or an exact `NEXTAUTH_URL` fallback), `CRON_SECRET`, `POSTMARK_API_KEY`, and
`POSTMARK_FROM_EMAIL`. Set `STRIPE_SECRET_KEY` to accept optional contributions
through hosted Stripe Checkout; the publishable key is not used by this flow.
The Postmark sender must be a confirmed sender signature or use a verified
domain. Use `localhost,127.0.0.1` only for local development; production must
list only its public registration hostnames.

Set `ESV_API_KEY` to offer the English Standard Version. ESV text is fetched
server-side; never expose this token through a `NEXT_PUBLIC_` variable.

Direct Vercel deployments use Vercel's authenticated forwarded-IP header for
anonymous quotas and rate limits. If Cloudflare proxies the site, set a random
32+ character `CLOUDFLARE_PROXY_SECRET` in the app and configure Cloudflare to
overwrite `x-shepherdstudy-cloudflare-proxy-secret` with the same value. Keep
the direct Vercel origin restricted; never accept that header from visitors.

3. Generate Prisma client and migrate DB:

```bash
npx prisma generate
npm run db:migrate:deploy
npm run import:bibles
npm run import:usfm
npm run import:original
npm run import:lexicon
```

4. Run the app:

```bash
npm run dev
```

Open `http://localhost:3000`.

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
AI_PAID_MODEL=""
AI_ZDR_REQUIRED="true"
AI_JSON_MODE="auto"
AI_TIMEOUT_MS="25000"
```

Every completion includes `provider: { data_collection: "deny", zdr: true }`,
`HTTP-Referer: https://shepstudy.com`, and `X-Title: ShepherdStudy`. These constraints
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
AI_PAID_MODEL=""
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
AI_PAID_MODEL=""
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
| `AI_MODEL` | Standard model for anonymous/free traffic and paid traffic without an override |
| `AI_PAID_MODEL` | Optional evaluated paid-tier model; otherwise uses the standard model |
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
`OPENAI_MODEL`, `OPENAI_PAID_MODEL`, `OPENAI_ORGANIZATION`, and `OPENAI_PROJECT`
configuration. The legacy default remains `gpt-4.1-mini`. Legacy keys, organization,
project and models are ignored when `AI_*` is configured. Provider defaults are
`openai/gpt-4.1-mini` for OpenRouter, `local-model` for local inference, and `default`
for generic APIs; set `AI_MODEL` to the actual served model for local/generic
endpoints. Paid tiers retain the standard model unless explicitly overridden.

`getAiPrivacyPosture()` exposes only the provider label and boolean ZDR,
no-training and self-hosted metadata. It reports declared/enforced configuration,
not an audit of the provider. Local/generic configurations report ZDR/no-training
only when attested with `AI_ZDR_REQUIRED=true`; legacy OpenAI does not claim ZDR.

Study inference receives prompts, relevant conversation text and selected
references. Word Lens receives verse text and language tokens. Memorization
inference receives saved references and the selected translation. Account IDs,
names and emails are not attached; written recall answers are scored without AI
and never sent for inference. Users can still include personal details in their
own study prompts. Saved study history remains in ShepherdStudy independently
of provider retention. See `/privacy` for disclosures.

`npm run prewarm:word-lens` calls the application's Word Lens routes, which select
`getAiModelForTier` using the **running server's** environment. Set
`PREWARM_BASE_URL` to that app's origin; it is not the inference base URL. No AI
credentials or provider overrides are passed by the prewarming script.

## API endpoints

- `POST /api/register` (requires a `turnstileToken` from the registration widget)
- `POST /api/study`
- `POST /api/donations/checkout` (creates a hosted, one-time Stripe Checkout session)
- `GET /api/memorize` and authenticated memorization passage/attempt/recommendation routes
- `GET|POST /api/auth/[...nextauth]`

## Bible data architecture

- WEB, KJV, and ASV chapter text is loaded from PostgreSQL (`BibleVerse` table)
  to keep common English reading fast and independent.
- Additional translated editions are requested on demand from the Digital
  Bible Society and cached without bulk-ingesting their library. The catalog is
  cached for 24 hours and chapter responses for 7 days to minimize upstream
  traffic. Edition copyright and source metadata travel with displayed and
  saved Scripture snapshots.
- ESV text is requested on demand from Crossway under one application identity.
  A shared expiring cache is hard-capped at 450 verse slots and below 45% of any
  book. Aggregate response/page budgets also cover comparisons, multi-passage
  studies, recommendation previews, long study threads, and saved memorization
  sets. Study history, memorization records, and Word Lens caches retain ESV
  references and derived work without duplicating raw ESV text. Cache hits
  update recency, least-recently-used verses are evicted first, and the default
  seven-day expiry periodically refreshes popular text from Crossway.
- English translation lists begin with NASB (the default), ESV, KJV, and WEB;
  remaining editions retain their catalog order. If the remote catalog is
  temporarily unavailable, a new NASB selection falls back to local WEB.
- The public-domain import command downloads texts from eBible and loads:
  - `WEB` (default)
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

- If not logged in, study responses are returned but not saved.
- Configure the AI provider and standard model with `AI_PROVIDER` / `AI_MODEL`.
- Anonymous, free, and paid quota policies are separate. `AI_PAID_MODEL`
  opts paid accounts into an evaluated higher-quality model; if omitted, paid
  accounts safely retain the standard model.
- `/study` modes:
  - `passage_only`: "Passage Companion" with default behavior "Context & Companion"
  - `prompt_only`: "Topical Discovery" with default behavior "Topical Scout" and optional anchor passage from recommendations
  - `passage_and_prompt`: "Passage-Anchored Inquiry" with default behavior "Triangulated Guidance"
