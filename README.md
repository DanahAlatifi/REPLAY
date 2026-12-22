# REPLAY — Containerized Incident Reproduction Engine

REPLAY reproduces software failures on demand inside an isolated Docker environment, and records exactly what happened: the exception, the server traceback, the database-level cause, a timestamped execution log and a downloadable report.

**Odoo 17** (on **PostgreSQL 15**) is the first supported target system. A **FastAPI** backend runs the replay engine. A **React + Vite** dashboard is used to launch replays and inspect results.

```
 ┌──────────────────────┐   /api    ┌───────────────────────┐  JSON-RPC  ┌──────────────────────────┐
 │  frontend (nginx)    │ ────────▶ │  backend (FastAPI)    │ ─────────▶ │  odoo (Odoo 17)          │
 │  React dashboard     │           │  replay engine        │            │  addon: replay_lab       │
 │  :5173               │           │  :8000                │            │  :8069                   │
 └──────────────────────┘           └──────────┬────────────┘            └────────────┬─────────────┘
                                               │ run history, logs                    │ ORM
                                               ▼                                      ▼
                                    ┌──────────────────────────────────────────────────────────────┐
                                    │  db (PostgreSQL 15)   databases: replay  ·  replay_lab       │
                                    └──────────────────────────────────────────────────────────────┘
                     all services on the private compose network "replay-net"
```

![REPLAY dashboard overview](docs/screenshots/overview.png)

More screens: [run detail](docs/screenshots/run-detail.png) · [scenarios](docs/screenshots/scenarios.png) · [quick-run panel](docs/screenshots/scenario-drawer.png) · [history](docs/screenshots/history.png) · [reports](docs/screenshots/reports.png) · [scenario builder](docs/screenshots/builder.png) · [root cause analysis](docs/screenshots/analysis.png) · Arabic: [overview](docs/screenshots/overview-ar.png) · [builder](docs/screenshots/builder-ar.png) · [analysis](docs/screenshots/analysis-ar.png) · [run detail](docs/screenshots/run-detail-ar.png) · [scenarios](docs/screenshots/scenarios-ar.png)

---

## Contents

- [Quick start (Windows PowerShell)](#quick-start-windows-powershell)
- [How a replay works](#how-a-replay-works)
- [Failure scenarios](#failure-scenarios)
- [Scenario Builder (custom scenarios)](#scenario-builder-custom-scenarios)
- [Root Cause & Fix Assistant](#root-cause--fix-assistant)
- [Run statuses](#run-statuses)
- [REST API](#rest-api)
- [Dashboard](#dashboard)
- [Arabic and English](#arabic-and-english)
- [Running the tests](#running-the-tests)
- [Local development](#local-development)
- [Configuration](#configuration)
- [Project structure](#project-structure)
- [Security model](#security-model)
- [Adding a scenario](#adding-a-scenario)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)

---

## Quick start (Windows PowerShell)

### Prerequisites

| Tool | Version | Needed for |
|---|---|---|
| [Docker Desktop for Windows](https://www.docker.com/products/docker-desktop/) (WSL 2 backend) | recent, with `docker compose` v2 | running the stack |
| [Python](https://www.python.org/downloads/windows/) | 3.11 (3.10–3.12) | running the backend tests / dev mode only |
| [Node.js](https://nodejs.org/) | 20 or 22 LTS | running the frontend tests / dev mode only |

Docker alone is enough to **run** REPLAY. Python and Node are needed only to run the tests or work on the code outside Docker.

### Start everything

```powershell
cd C:\Users\Danah\Downloads\project\REPLAY

# Allow local scripts for this window only (does not change system policy)
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass

.\scripts\setup.ps1
```

`setup.ps1`:

1. checks that Docker Desktop is running,
2. creates `.env` from `.env.example` (only if `.env` does not exist yet),
3. runs `docker compose up -d --build`,
4. waits until the API reports that Odoo is reachable and `replay_lab` is installed.

The first run downloads the `odoo:17.0`, `postgres:15`, `python:3.11-slim`, `node:22-alpine` and `nginx:1.27-alpine` images and initialises the Odoo database. Expect a few minutes.

When it finishes:

| | URL |
|---|---|
| Dashboard | http://localhost:5173 |
| API (Swagger UI) | http://localhost:8000/docs |
| Odoo | http://localhost:8069 — login `admin` / `admin` (menu **REPLAY Lab**) |

### Stop / reset

```powershell
.\scripts\stop.ps1          # stop containers, keep data
.\scripts\reset.ps1         # stop and DELETE volumes (Odoo DB + run history); asks for confirmation
docker compose logs -f backend odoo   # follow logs
docker compose ps                      # container health
```

### Without the scripts

```powershell
Copy-Item .env.example .env
docker compose up -d --build
docker compose restart odoo            # load the current addon code (needed after an update)
# wait for: docker compose ps  ->  odoo "healthy", odoo-init "exited (0)"
```

---

## How a replay works

1. **Launch.** The dashboard (or any HTTP client) sends `POST /api/runs` with `{"scenario_key": "...", "params": {...}}`.
2. **Validate.** The backend accepts only keys from its allowlist (`backend/app/scenarios.py`). Every parameter is type-checked and range-checked, and unknown parameters are rejected (HTTP 422). The run is stored as `queued` and returned immediately (HTTP 202).
3. **Prepare.** The engine (`backend/app/engine/executor.py`) marks the run `running` and checks the environment. It confirms that Odoo answers, that authentication works, and that the `replay_lab` addon is in state `installed`. A failure here is recorded as `infra_error`: an environment problem, not a verdict on the incident.
4. **Execute.** It calls `replay.lab.engine.run_scenario(code, params, correlation_id)` over Odoo JSON-RPC. Inside Odoo, the addon runs a **real** failure path, such as a constraint, an ACL check, a unique index, unguarded division or a missing config key. The exception propagates exactly as it would in production, and the failing transaction is rolled back.
5. **Capture.** JSON-RPC returns the fully qualified exception name, the message and the server traceback. Before re-raising, the addon also writes a `replay.execution` row through an **independent database cursor**. That evidence survives the rollback, and it can include the raw database error, for example `psycopg2.errors.UniqueViolation` when the client only sees `ValidationError`.
6. **Verdict.** The engine compares what it observed with the scenario's expectation (exception class, plus a message substring where defined). It then sets the final status, duration and reason. Each step is written to the run log as it happens, so the dashboard can stream it.
7. **Report.** `GET /api/runs/{id}/report` returns a structured JSON report, or Markdown with `?format=markdown`. The report includes environment, parameters, expected vs observed, both tracebacks, the timeline and copy-paste reproduction steps.

The backend limits concurrent replays (`MAX_CONCURRENT_RUNS`, default 2). On startup it closes any run left `queued` or `running` by a previous process, marking it `infra_error` with the reason "Interrupted".

---

## Failure scenarios

All scenarios live in two places that must agree. They are enforced twice: by the backend (`SCENARIOS` in `backend/app/scenarios.py`) and by the addon (`_handlers()` in `odoo/addons/replay_lab/models/replay_engine.py`). A test (`test_allowlist_matches_addon_handlers`) checks that the two lists match.

| Key | Category | What happens inside Odoo | Expected (client side) | Parameters |
|---|---|---|---|---|
| `baseline_healthcheck` | Control | create → confirm → compute → unlink a record | **no error** (`passed`) | — |
| `validation_error` | Data integrity | `@api.constrains` rejects a negative quantity | `ValidationError` ("Quantity must be zero or positive") | `quantity` int −1000…−1 |
| `unique_constraint` | Data integrity | two INSERTs with the same reference → PostgreSQL `UniqueViolation`, converted by Odoo's RPC layer | `ValidationError` ("must be unique"); server evidence shows `psycopg2.errors.UniqueViolation` | `reference` `[A-Z0-9-]{3,20}` |
| `access_error` | Security | restricted user `replay_restricted` searches admin-only `replay.secret` | `AccessError` | — |
| `missing_record` | Data integrity | field access on a non-existent id | `MissingError` | `record_id` int 1 000 000…2 000 000 000 |
| `user_error` | Workflow | `action_confirm()` called twice | `UserError` ("already confirmed") | — |
| `zero_division` | Code defect | `average_unit_price()` divides by quantity 0 | `ZeroDivisionError` | — |
| `key_error` | Configuration | FX lookup in `ir.config_parameter` (`USD`, `EUR` only) | `KeyError` for SAR/JPY; **not reproduced** for USD/EUR | `currency` SAR·JPY·USD·EUR |
| `slow_operation` | Performance | server sleeps `sleep_seconds` (capped at 30) | `replay.ClientTimeout` when sleep > `client_timeout` | `sleep_seconds` 1…30, `client_timeout` 1…20 |

`key_error` with USD/EUR, and `slow_operation` with a short sleep, deliberately show what a **not reproduced** verdict looks like. That is the outcome you would see after a bug fix.

## Scenario Builder (custom scenarios)

**Scenario Builder** (`/builder`, Arabic: إنشاء سيناريو) lets you define your own controlled scenarios in the UI: name, description, category, severity, purpose, an operation type, its inputs, and the expected result. You can save, edit, run and delete them, and each one has its own execution history.

**Declarative only.** A custom scenario has no field for code. It names one registered operation and gives typed inputs. The API rejects unknown operations, unknown inputs and any extra field (such as `code` or `sql`) with HTTP 422. The `replay_lab` addon then validates the same inputs again inside Odoo (`run_operation`), so nothing a user writes is ever evaluated.

| Operation | What runs inside Odoo | Possible results |
|---|---|---|
| `required_field` | create a record with a mandatory field empty (PostgreSQL NOT NULL) | success, `ValidationError` |
| `record_exists` | read a stored field of `replay.record` / `res.partner` / `res.users` by id | success, `MissingError` |
| `unique_constraint` | insert one or two records with the same reference | success, `ValidationError` |
| `access_check` | `check_access_rights` on a model, as the restricted user or the admin | success, `AccessError` |
| `confirm_document` | confirm a document 1–3 times | success, `UserError` |
| `quantity_constraint` | save a quantity (−1000…1000), checked by `@api.constrains` | success, `ValidationError` |
| `unit_price_calculation` | `amount / quantity` through the unguarded `average_unit_price()` | success, `ZeroDivisionError` |
| `config_lookup` | read an FX rate (USD, EUR configured; SAR, JPY not) | success, `KeyError` |
| `slow_operation` | server works 1–30 s while REPLAY waits up to its client timeout | success, `replay.ClientTimeout` |

The result names above were recorded from real Odoo 17 responses. Each operation is defined in two places that must agree: `backend/app/operations.py` (schema, outcomes) and `odoo/addons/replay_lab/models/replay_operations.py` (handler and second validation).

Custom scenarios are stored in the backend database (table `custom_scenarios`), separately from the built-in allowlist. They run through the **same replay engine**, with the same verdicts, logs, server evidence and reports, under the key `custom:<id>`. Every run stores a frozen copy of the scenario definition (`scenario_snapshot`), so editing or deleting a scenario never rewrites its past runs or reports.

## Root Cause & Fix Assistant

Every run detail page has a **Root cause analysis** panel. On request it analyses the recorded evidence (scenario, expected vs actual result, error message, RPC and server tracebacks, server record, log, earlier runs) and shows six sections: **Incident summary, Root cause, Supporting evidence, Suggested fix** (with *where to look*), **Verification steps** and **Confidence level**.

Rules the assistant follows, enforced in code (`backend/app/analysis/`):

- **No invented causes.** If the evidence does not explain a failure, the root cause is reported as *unknown* with low confidence.
- **Confirmed vs hypothesis.** Every finding is labelled. In AI mode, an item is accepted as *confirmed* only if its quote actually appears in the recorded evidence; otherwise it is downgraded to *hypothesis*. A confirmed root cause without verified evidence is downgraded too, and confidence is capped.
- **Nothing is applied.** Fixes are suggestions and always show *Not applied*. REPLAY never modifies source code, configuration or production systems.
- **Resolved only after verification.** "Verified" appears only when a later **verification replay** of the run (the replay chain from *Run again* or *Run verification replay*) ends as *Not reproduced*. For a run that ended as *Unexpected error*, it appears only when the replay gives the expected result. A replay that still fails the same way shows *Still failing*; an environment error shows *Inconclusive*.

**Modes**

| Mode | When | What it is |
|---|---|---|
| Limited diagnostic mode | default (`ANALYSIS_PROVIDER=none`), or when the AI provider fails | Deterministic rules over the evidence: traceback frames, the project code line, database constraint names, ACL messages, missing keys, timeouts and environment errors. Clearly labelled "No AI model was used". Nothing leaves your machine. |
| AI-assisted | `ANALYSIS_PROVIDER=anthropic` (+ `ANALYSIS_API_KEY`) or `openai_compatible` (+ `ANALYSIS_BASE_URL`, `ANALYSIS_MODEL`; works with local servers such as Ollama or vLLM) | The provider receives the evidence and the rule-based findings and must reply in a fixed JSON schema; the guardrails above are then applied. The panel shows provider and model. |

Keys are read only from the environment (`.env`, passed to the backend by Docker Compose). They are never returned by the API or written to logs. If the provider times out, errors or returns invalid output, the analysis falls back to limited mode and says so (for example "The AI provider was unavailable (anthropic: HTTP 503)"). `GET /api/analysis/provider` shows the active mode and any configuration problem.

Analyses are stored per run and language (table `replay_run_analyses`), and the latest one is included in the downloadable report.

## Run statuses

| Status | Meaning |
|---|---|
| `queued` / `running` | in progress |
| `reproduced` | the expected failure was observed |
| `passed` | the control scenario succeeded |
| `not_reproduced` | the call succeeded although a failure was expected (for example, the bug is fixed) |
| `unexpected_error` | a different exception (or message) than expected was observed |
| `infra_error` | the target could not be reached or prepared; says nothing about the incident |

---

## REST API

Interactive documentation is at http://localhost:8000/docs.

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | API and database health |
| GET | `/api/target` | Odoo reachability, version, authentication, addon state, latency |
| GET | `/api/environment` | Live health of each service: Replay API, its database (PostgreSQL, or SQLite in dev mode) and Odoo (+ addon) — `up` / `degraded` / `down` |
| GET | `/api/scenarios` | Allowlisted scenarios with parameter schemas |
| GET | `/api/scenarios/{key}` | One scenario |
| POST | `/api/runs` | Queue a replay: `{"scenario_key": "zero_division", "params": {}}` → 202 |
| GET | `/api/runs` | History: `?status=&scenario_key=&limit=1..200&offset=` |
| GET | `/api/runs/{id}` | Run detail: error type, message, traceback, result, server evidence |
| GET | `/api/runs/{id}/logs` | Execution log: `?after_id=` for incremental polling |
| GET | `/api/runs/{id}/report` | Execution report: `?format=json` (default) or `markdown` (download) |
| POST | `/api/runs/{id}/replay` | Re-run with identical parameters (linked through `replay_of`) |
| DELETE | `/api/runs/{id}` | Delete a finished run and its logs (409 if still active) |
| GET | `/api/stats` | Totals by status and scenario, reproduction rate, average duration |
| GET | `/api/operations` | Registered operation types for custom scenarios (input schema, possible outcomes, handler) |
| GET / POST | `/api/custom-scenarios` | List / create custom scenarios (validation errors are returned as `{field, code, params}`) |
| GET / PUT / DELETE | `/api/custom-scenarios/{id}` | Read / edit / delete one (delete keeps past runs; 409 while a run is active) |
| POST | `/api/runs` with `scenario_key: "custom:<id>"` | Run a custom scenario (optional `params` override, validated against the operation schema) |
| GET | `/api/analysis/provider` | Active analysis mode (`ai` / `rules`), provider, model, configuration problem; never the key |
| POST | `/api/runs/{id}/analysis` | Analyse a finished run: `{"lang": "en" \| "ar"}` (409 while the run is active) |
| GET | `/api/runs/{id}/analysis` | Latest analysis, `?lang=` preferred |
| GET | `/api/runs/{id}/verification` | Fix verification state: unverified / in_progress / still_failing / verified / inconclusive / not_applicable |

PowerShell example:

```powershell
$run = Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/runs `
  -ContentType "application/json" `
  -Body '{"scenario_key":"key_error","params":{"currency":"JPY"}}'
Start-Sleep 2
Invoke-RestMethod "http://localhost:8000/api/runs/$($run.id)" | Select-Object status, error_type, verdict_reason
Invoke-WebRequest "http://localhost:8000/api/runs/$($run.id)/report?format=markdown" -OutFile report.md
```

---

## Dashboard

A compact desktop workspace with a sidebar (navigation, live environment status, language switcher):

- **Overview:** a statistics strip (total executions, reproduced failures, successful control runs, failed or environment-error runs, reproduction rate, outcome distribution, average duration), **today's replay activity** as a timeline, live **environment status**, runs per scenario, the most-used scenarios with a one-click **Run** (quick-run panel), and recent activity.
- **Scenarios:** a master–detail library. The list is grouped by category and searchable in both languages. The detail pane explains what the scenario simulates and the expected behavior in plain language. It also shows the technical expectation (exception class, message), severity, the last result with a link to its runs, and the validated parameter form with **Run replay**.
- **Replay history:** every run, with status and scenario filters kept in the URL (`/runs?status=reproduced&scenario=key_error`) and pagination.
- **Reports:** every run with one-click Markdown and JSON report downloads.
- **Scenario Builder:** a configuration workspace for custom scenarios. On the left is your list with each scenario's last result. The centre has a numbered editor (definition, operation, inputs, expected result) with client-side checks and translated server validation. On the right is the read-only **execution plan** (exactly what will be sent to Odoo) and the scenario's execution history.
- **Run detail (investigation workspace):** a plain-language verdict and expected-vs-actual comparison at the top, then error details. **Technical evidence** is kept separate, in tabs: RPC traceback, server traceback, the `replay.execution` server record, and the raw execution log. A side panel holds execution facts (run ID with copy, scenario, start/finish, duration, Odoo version, database, replay link), parameters and the engine's raw verdict. Actions: **Run again**, report (.md), JSON, delete. Between the summary and the evidence is the **Root cause analysis** panel, an investigation report with six numbered sections rather than a chat (see below).

Environment status never shows a service as ready unless the live check in `GET /api/environment` just confirmed it. If the API cannot be reached, all three services show as unavailable. If the backend runs on SQLite (dev mode), PostgreSQL is shown as "needs attention", never ready.

The design uses only the REPLAY palette:

| Wild Rice | Awakening | Ash Pink | Barn Door | Gunsmoke |
|---|---|---|---|---|
| `#D6BEB5` | `#BA9D9B` | `#9A8E92` | `#8E5D59` | `#7B7A76` |

Off-whites, lines and text colours are mixed from these five (CSS `color-mix`). Statuses differ by shape and label as well as colour (tinted, outlined, hatched or dashed badges), and severity is a 4-step meter plus a word. Fonts are **IBM Plex Sans**, **IBM Plex Sans Arabic** and **IBM Plex Mono**. They are bundled with the app (`@fontsource`), so no font CDN is needed.

## Arabic and English

- The switcher sits at the bottom of the sidebar (top bar on small screens). The choice is stored in `localStorage` (`replay.language`) and restored after a refresh.
- Arabic switches the whole document to `dir="rtl"`. The layout uses CSS logical properties, so the sidebar, tables, timeline, drawer and arrows mirror without separate RTL styles.
- Localization uses **i18next** and **react-i18next**, with translations in `frontend/src/i18n/en.ts` and `ar.ts`. These cover navigation, buttons, statuses, severities, categories, notifications, empty states, errors, validation messages and every scenario explanation. Arabic uses full plural forms (zero/one/two/few/many/other). A test fails if any English key is missing in Arabic.
- Technical content stays unchanged and left-to-right in both languages: exception names, raw error messages, tracebacks, the execution log, run IDs, parameters and durations.
- Dates use `Intl` with the selected language. Arabic keeps Latin digits so run IDs, timestamps and durations stay consistent with the logs.

To add a language, copy `en.ts`, translate it, and register it in `frontend/src/i18n/index.ts` (`resources` and `LANGUAGES`).

---

## Running the tests

```powershell
.\scripts\test.ps1                          # backend unit tests + frontend tests
.\scripts\test.ps1 -Build                   # + frontend type-check and production build
.\scripts\test.ps1 -Odoo                    # + replay_lab tests inside the Odoo 17 container
.\scripts\test.ps1 -Integration             # + live backend tests against the running stack (run setup.ps1 first)
```

| Suite | Location | What it covers |
|---|---|---|
| Backend unit (pytest, 129 tests) | `backend/tests/` | parameter validation, allowlist, JSON-RPC client error mapping, every verdict path, infra failures, all API endpoints including `/api/environment`, reports, stats, crash recovery, CORS; custom scenario create / edit / delete, rejection of unsupported operations and code fields, parameter validation, execution of every operation, history and snapshots; analysis in rule mode for every outcome, AI mode with guardrails (mocked provider), provider failures and fallback, Arabic output, verification states; migration of a v1.0 database |
| Backend integration (pytest, 22 tests) | `backend/tests/test_integration.py` | the real API against a real Odoo 17: every built-in scenario, every custom operation type, analysis of real tracebacks, timeout, not-reproduced |
| Odoo addon (Odoo test runner, 18 tests) | `odoo/addons/replay_lab/tests/` | each built-in handler and each operation raises the genuine exception; unknown operations and inputs refused inside Odoo; non-admin refusal |
| Frontend (vitest + Testing Library, 43 tests) | `frontend/src/test/` | API client, formatting, parameter validation, launch flow, run detail (explanation, evidence tabs, re-run, not-found), history and URL filters, report links, environment status honesty (down / SQLite / API unreachable), overview statistics, translation completeness, Arabic plurals, RTL/LTR switching and persistence; Scenario Builder create / validate (client and translated server errors) / edit / run / delete; analysis panel sections, confirmed vs hypothesis, AI vs limited mode labels, provider fallback, verification replay, Arabic rendering |

Manual equivalents:

```powershell
cd backend;  py -3.11 -m venv .venv; .\.venv\Scripts\pip install -r requirements-dev.txt; .\.venv\Scripts\python -m pytest
cd frontend; npm ci; npm test; npm run build
```

The backend unit tests use an in-process stand-in for Odoo's `/jsonrpc` endpoint (`backend/tests/fake_odoo.py`). It speaks the real wire format, so the real client and engine code is exercised. The integration and addon suites run against genuine Odoo.

---

## Local development

```powershell
.\scripts\dev.ps1
```

This runs PostgreSQL and Odoo in Docker, and opens two windows: FastAPI with `--reload` on :8000 (SQLite file `backend\replay.db`) and Vite on :5173. Vite proxies `/api` to :8000. Changes to the addon need `docker compose run --rm odoo-init` (it runs `-u replay_lab`) and then `docker compose restart odoo`.

---

## Configuration

`.env` (copied from `.env.example`) is read by Docker Compose:

| Variable | Default | Purpose |
|---|---|---|
| `POSTGRES_USER` / `POSTGRES_PASSWORD` | `odoo` / `odoo` | PostgreSQL role used by Odoo and the backend |
| `ODOO_DB` | `replay_lab` | Odoo database (also fixed by `dbfilter` in `odoo/config/odoo.conf`) |
| `ODOO_USER` / `ODOO_PASSWORD` | `admin` / `admin` | account the engine uses for JSON-RPC (must be a Settings administrator) |
| `ODOO_PORT` / `BACKEND_PORT` / `FRONTEND_PORT` | 8069 / 8000 / 5173 | host ports |
| `CORS_ORIGINS` | `http://localhost:5173,...` | allowed browser origins for direct API calls |
| `LOG_LEVEL` | `INFO` | backend log level |
| `ANALYSIS_PROVIDER` | `none` | `none`, `anthropic` or `openai_compatible` (see Root Cause & Fix Assistant) |
| `ANALYSIS_API_KEY` / `ANALYSIS_MODEL` / `ANALYSIS_BASE_URL` / `ANALYSIS_TIMEOUT` | empty / provider default / empty / 60 | AI provider settings; the key is never exposed by the API |

Backend-only variables: `DATABASE_URL` (default `sqlite:///./replay.db`; Compose uses PostgreSQL database `replay`), `ODOO_URL`, `ODOO_TIMEOUT` (30 s), `MAX_CONCURRENT_RUNS` (2).

If you change `ODOO_DB`, update `dbfilter` in `odoo/config/odoo.conf` to match.

---

## Project structure

```
REPLAY/
├─ docker-compose.yml            db · odoo-init · odoo · backend · frontend
├─ .env.example
├─ docker/postgres/init/         creates the backend database "replay"
├─ odoo/
│  ├─ config/odoo.conf
│  └─ addons/replay_lab/         custom Odoo 17 addon
│     ├─ models/                 replay.record, replay.secret, replay.execution, replay.lab.engine (+ run_operation)
│     ├─ security/               ACLs + restricted user
│     ├─ data/                   FX rate config, demo secret
│     ├─ views/                  "REPLAY Lab" menu (executions, records)
│     └─ tests/                  Odoo TransactionCase tests
├─ backend/
│  ├─ app/
│  │  ├─ main.py                 app factory, startup recovery
│  │  ├─ scenarios.py            built-in allowlist + parameter schemas
│  │  ├─ operations.py           registered operation types for custom scenarios
│  │  ├─ custom_scenarios.py     validation of user-defined scenarios
│  │  ├─ analysis/               evidence, rule-based diagnosis, AI providers, guardrails, verification
│  │  ├─ models.py / schemas.py  SQLAlchemy + Pydantic
│  │  ├─ api/routes.py           REST endpoints
│  │  └─ engine/                 odoo_client.py · executor.py · reports.py
│  ├─ tests/
│  └─ Dockerfile
├─ frontend/
│  ├─ src/                       pages/, components/, lib/, api.ts, styles.css, test/
│  ├─ nginx.conf                 SPA + /api reverse proxy
│  └─ Dockerfile
└─ scripts/                      setup.ps1 · stop.ps1 · reset.ps1 · test.ps1 · dev.ps1
```

---

## Security model

- **No arbitrary execution.** Only scenario keys in the backend allowlist are accepted, and the addon refuses any code that is not in its own handler table. No shell, SQL, Python source or file paths are ever passed through.
- **Validated, bounded parameters** at the API (types, ranges, choices, regex, unknown keys rejected). They are validated **again** and clamped inside Odoo, and server sleep is capped at 30 s.
- **Administrator-only.** `run_scenario` refuses callers outside `base.group_system`. The restricted user `replay_restricted` has no password and cannot log in.
- **Isolation.** All services share a private Docker network. Odoo runs a dedicated database (`replay_lab`) with `dbfilter` and `list_db = False`. Failing scenarios roll back their own transaction. Only the evidence row is committed, through a separate cursor.
- **Local credentials.** The defaults (`admin`/`admin`, `odoo`/`odoo`, the master password in `odoo.conf`) are for local use. Change them before exposing any port beyond your machine.

---

## Adding a scenario

1. Add a handler method in `replay_engine.py` and register it in `_handlers()`.
2. Add a test for it in `odoo/addons/replay_lab/tests/test_scenarios.py`.
3. Add a `Scenario(...)` entry in `backend/app/scenarios.py`, with the expected client-side exception and its parameters.
4. Add the key to `ADDON_CODES` in `backend/tests/test_scenarios.py` and, if useful, to `backend/tests/fake_odoo.py`.
5. Run `docker compose run --rm odoo-init`, then `docker compose restart odoo`, then `.\scripts\test.ps1 -Odoo -Integration`.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `setup.ps1` cannot be loaded ("running scripts is disabled") | `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` in the same window |
| "Docker is installed but the engine is not running" | start Docker Desktop and wait for "Engine running" |
| Port 8069 / 8000 / 5173 already in use | change `ODOO_PORT` / `BACKEND_PORT` / `FRONTEND_PORT` in `.env`, then rerun `setup.ps1` |
| Dashboard shows "Target not ready" | `docker compose logs odoo-init odoo`; on first start Odoo needs a minute or two |
| Every run ends in `infra_error: Addon replay_lab not installed` | `docker compose run --rm odoo-init`, then `docker compose restart odoo` |
| `Authentication failed for user 'admin'` | the admin password was changed in Odoo: update `ODOO_PASSWORD` in `.env`, then `docker compose up -d backend` |
| Want a clean slate | `.\scripts\reset.ps1`, then `.\scripts\setup.ps1` |

---

## Known limitations

- Odoo 17 is the only target so far. The client and engine are generic JSON-RPC, but scenarios are Odoo-specific.
- Replays share one Odoo database rather than a fresh container per run. Isolation relies on transaction rollback and correlation ids, not on per-run containers.
- Database tables are created with `create_all`; columns added in v1.1 are applied by a small built-in migration at startup (no Alembic).
- There are no user accounts: any user of the dashboard can edit or delete any custom scenario.
- The AI-assisted mode was tested against a mocked provider, not a live Anthropic or OpenAI-compatible endpoint.
- The `slow_operation` server call keeps running after the client gives up, up to the 30 s cap. Its evidence row appears later.
- There is no authentication on the REPLAY API itself. It is intended for local or trusted-network use.
#   R E P L A Y  
 #   R E P L A Y  
 