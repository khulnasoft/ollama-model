# Repository Analysis & Improvement / Latest-Features Plan

Generated: 2026-12-11 · Target: `khulnasoft/ollama-model` (branch `main`, `a86467b`)

## 1. What the project is

A single-process Node.js/Express 5 web UI for managing one *active* Ollama endpoint out of a
comma-separated `OLLAMA_ENDPOINTS` list. Backend is one 1,094-line `server.js`; frontend is one
1,224-line `public/index.html` with all JS inline. Ships via Dockerfile / docker-compose,
GHCR workflow, and Swagger docs.

Current capabilities: list/show models, delete (single + bulk), pull with streaming progress,
"update model" (re-pull), `/api/ps` running models, endpoint switching, light/dark theme,
filter/sort/grid-list views, health endpoint.

## 2. Findings (evidence)

### P0 — correctness / would break at runtime
1. **Missing dependency:** `server.js:27` configures pino transport `target: 'pino-pretty'`, but
   `pino-pretty` is absent from `package.json` *and* `package-lock.json`. With pino v8 the
   worker thread fails to start and the process errors on startup. Fix: add `pino-pretty` as a
   dependency, or remove the transport and use `pino.destination` in dev only.
2. **Duplicated routes/middleware:** `server.js` defines `/health` (220, 941),
   `DELETE /api/models` (462, 987), `POST /api/pull` (541, 1076), a 404 handler (351, 796) and
   an error handler (328, 801). Express uses the first match, so later copies are dead code and
   the two error handlers return *different* error shapes (`error:` vs `message:`).
3. **Error handler registered before routes:** the error handler at `server.js:328` and the 404
   at `:351` sit *before* the `/api/models`, `/api/pull`, `/api/ps`, etc. routes (371+). Route
   errors skip them; only the trailing handler at `:801` runs. Error/validation responses are
   therefore inconsistent with `docs/api.md`.
4. **Frontend source-of-truth confusion:** `public/app.js` (902 lines) and `public/script.js`
   (132 lines) are **never loaded** by `index.html` (only an inline `<script>` at line 652).
   `app.js` also calls non-existent routes (`/api/health`, `/api/version`, `/api/run`,
   `/api/stop`, `/api/delete/:name`). These two files are dead/misleading code.

### P1 — security / robustness
5. GitHub reports **73 vulnerabilities** on main (1 critical, 33 high, 35 moderate, 4 low).
6. `corsOptions` uses `credentials: true` with `origin: '*'` (invalid per CORS spec; browsers
   reject it). `app.options('*', ...)` is removed-style behavior in Express 5.
7. API key check (`server.js:169`) uses plain string comparison (timing side channel).
8. **SSRF:** `POST /api/set-endpoint` accepts any URL and probes it server-side; no allowlist,
   scheme check, or private-network guard.
9. **CSP blocks the UI's own script:** `scriptSrc: ['self']` (`:56`) blocks the Bootstrap bundle
   loaded from `cdn.jsdelivr.net` in `index.html:651`. Either self-host Bootstrap or allow the
   CDN origin explicitly.
10. Streaming handlers (`/api/pull`, `update-model`) never cancel upstream requests on client
    disconnect; `timeout: 0` on axios can leave orphaned downloads.
11. `npm test` is configured (Jest + supertest) but there are **zero test files**; CI does not
    run lint, tests, or audit.

### P2 — accuracy / maintainability
12. `README.md` says Node ≥20 while `package.json` engines says ≥18 (Docker uses node:20-slim).
13. `public/swagger.json` is a stale static copy of the generated spec; docs and Swagger UI can
    drift. `docs/api.md` documents a different error schema than the code actually returns.
14. `/api/set-endpoint` mutates a module-level variable shared by all users (no per-session
    state); concurrent users fight over the active endpoint.
15. Multi-endpoint is advertised but only one endpoint is active at a time.

## 3. Latest Ollama features to add (grounded in current Ollama API, 2026)

Verified against docs.ollama.com: `/api/chat` with `think`, images, `tools`; `/api/generate`;
`/api/embed`; `/api/show` (modelfile, template, params, `thinking.values`); `/api/create`;
`/api/push`; `/api/blobs`; OpenAI-compatible `/v1/*` (`/v1/chat/completions`,
`/v1/responses` added in v0.13.3, `/v1/embeddings`, experimental `/v1/images/generations`);
built-in `/api/web_search` and `/api/web_fetch` (cloud, key-authenticated).

Proposed new capabilities, highest value first:

| # | Feature | Backend route | Frontend | Priority |
|---|---------|---------------|----------|----------|
| F1 | **Chat Playground** — streaming chat, markdown, multi-turn, thinking trace toggle | `POST /api/chat` proxy (NDJSON stream, `think` control) | New Chat tab | P1 |
| F2 | **Model inspector** — full `/api/show` (modelfile, template, params, families, thinking values) | enrich `GET /api/models/:name` | Detail drawer/modal | P1 |
| F3 | **Run / stop / keep-alive controls** — load & unload models with `keep_alive` | `POST /api/run`, `/api/stop`, `DELETE /api/ps` | Run/Stop buttons (inline `app.js` already expects these) | P1 |
| F4 | **Create/copy model** from modelfile or base + parameters | `POST /api/create` | Create dialog | P2 |
| F5 | **Embeddings tester** | `POST /api/embed` | Playground tool | P2 |
| F6 | **OpenAI-compatible pass-through** toggle (`/v1/*`) with docs | proxy `/v1/*` | API info panel | P2 |
| F7 | **Web search / fetch** integration (requires `OLLAMA_API_KEY`) | `POST /api/web_search`, `/api/web_fetch` | Chat "search" mode | P3 |
| F8 | **Push model to registry** + blob upload | `POST /api/push`, `/api/blobs` | Action menu | P3 |
| F9 | **Multi-endpoint aggregation** — list models from *all* endpoints, per-endpoint health/status | `GET /api/models?all=true`, `GET /api/health` with per-endpoint status | Endpoint badges, federated list | P1/P2 |
| F10 | **Live dashboard** — aggregate stats, request metrics, endpoint uptime | `GET /api/stats` | Dashboard cards | P3 |
| F11 | **Notifications/settings** — configurable timeouts, poll interval, toast preferences | `GET/PUT /api/settings` | Settings modal | P3 |
| F12 | **Auth hardening** — constant-time key compare, per-endpoint basic auth, optional JWT | middleware | Login view (optional) | P2 |

## 4. Phased roadmap

**Phase 0 — Stabilize — COMPLETE (2026-12-11)**
- [x] Added `pino-pretty@^11.3.0`; logger transport is dev-only; `node --check` and boot verified.
- [x] Rewrote `server.js` as one file with a single `/health`, `DELETE /api/models`,
      `/api/pull`, `/api/update-model`, one 404 and one error handler at the end, and one
      consistent error shape (`success`, `message`, optional `errors`/`failed`).
- [x] Deleted dead `public/app.js`, `public/script.js`, and stale `public/swagger.json`.
      Inline JS in `index.html` is the single source of truth; extraction to ES modules is
      deferred to Phase 1.
- [x] CSP now allows the Bootstrap/jsdelivr + unpkg script/style origins used by both UI pages;
      CORS uses `credentials: false` with `*` and `true` only with an explicit allowlist.
      Removed invalid Express 5 `app.options('*', ...)`.
- [x] `engines` aligned to Node ≥20; `/swagger.json` now serves the generated spec dynamically
      so the docs page can no longer drift.
- [x] Extra hardening: axios abort on client disconnect for streams, header redaction for
      `authorization`/`x-api-key`/`cookie`, named `rateLimit` import, and exported `app` for
      future tests.
- [ ] Follow-up still pending: constant-time API key comparison + SSRF guard (Phase 2), and
      actual test suite in CI (Phase 1).

**Phase 1 — Foundation + top features — COMPLETE (2026-12-11)**
- [x] Split into `src/config.js`, `src/ollama.js`, `src/app.js` (app factory),
      `src/routes/{system,endpoints,models,chat}.js`, and
      `src/middleware/{auth,errors}.js`. Root `server.js` is a thin entry point.
- [x] 24 Jest + supertest tests (70% statement coverage) covering health, endpoints,
      health probes, models/aggregation/inspector, delete (200/207/400), streaming routes,
      chat validation, upstream failures, 404 shape and API-key auth.
      `verify` CI job now runs `npm ci`, lint, test and `npm audit --audit-level=high`.
- [x] F1 Chat Playground (streaming, thinking toggle), F2 model inspector modal,
      F3 run/stop with `keep_alive`, F9 `?all=true` aggregation + endpoint badges.
- [x] Also fixed the UI's endpoint rendering bug (server returns `{url, active}` objects,
      not strings) and added HTML escaping for model/endpoint names.
- [ ] Next: Phase 2 (create/copy, embeddings, `/v1` pass-through, SSRF guard, auth hardening).

**Phase 2 — Depth — COMPLETE (2026-12-11)**
- [x] F4 `POST /api/create` (copy from base or full Modelfile, NDJSON stream),
      F5 `POST /api/embed`, F6 OpenAI-compatible `/v1/*` pass-through (SSE streaming,
      header/query forwarding, same API-key protection).
- [x] F12 auth hardening: constant-time API-key comparison and `/v1/*` protection.
- [x] SSRF guard in `src/security.js`: HTTP(S) only, no embedded credentials, private/
      loopback/link-local IPv4 and IPv6 literals denied, DNS results checked, configured
      endpoints remain selectable.
- [x] UI: Create Model modal and Embeddings Tester in the Chat card.
- [ ] Next: Phase 3 (web search/fetch, push/blobs, stats/dashboard, settings).

**Phase 3 — Ecosystem — COMPLETE (2026-12-11)**
- [x] F7 `/api/web_search` and `/api/web_fetch` (cloud API key, local URL safety check),
      F8 `POST /api/push` and `POST /api/blobs/:digest` (raw binary upload),
      F10 `GET /api/stats`, F11 `GET/PUT /api/settings` (process-local preferences).
- [x] UI: overview stat cards, web-search toggle in Chat, Push action, Settings modal
      with configurable poll interval and default thinking.
- [x] `docs/api.md`, README features and generated Swagger updated for all new routes.
- [ ] Future work: persist settings to disk/DB, add cURL examples, and add a real cloud
      integration test with a mocked `OLLAMA_API_KEY` response.

## 5. Definition of done
- `npm ci && npm start` boots with no missing-dependency error; `/health` returns `{status:'ok'}`.
- `npm run lint`, `npm test` (coverage > 70% for routes), and `npm audit --audit-level=high`
  pass in CI on every PR.
- Each new feature has a route test, Swagger annotation, updated `docs/api.md`, and a UI path.
- No duplicate route registrations; one error-response shape everywhere (`success`, `message`,
  optional `error`/`errors`).
- Streaming requests are aborted when the client disconnects; no `timeout: 0` without an abort
  controller.
- Frontend has a single source of truth (no orphaned JS files); CSP does not block its scripts.

## 6. Out of scope / open questions
- Persistent storage (DB) is referenced in `.env.example` but not implemented — decide whether
  to add a settings store or remove the dead env vars.
- Whether to keep vanilla JS or adopt a light framework (e.g. HTMX/Alpine) for the new tabs.
- Whether authentication should be mandatory by default (currently optional via `API_KEY`).
- Node 18 vs 20 support policy (engines vs README vs Docker).
