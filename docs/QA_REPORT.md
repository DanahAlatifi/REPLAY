# REPLAY: End-to-End QA Report

**Date:** 22 December 2026. Round 1: 20:58-21:05 local time. Round 2, after the fixes were loaded: 21:13-21:20
**Tested:** the running application at `http://localhost:5173`, API v1.0.0, Odoo 17.0-20260908
**Method:** Chrome browser session plus live API calls from the same browser

## Summary

**Assessment: WORKING CORRECTLY in everything tested live, with one open bug (BUG-6).**

- **Round 1** found five bugs. The critical one stopped every custom scenario from running.
- **Round 2** retested the rebuilt application. All five are fixed live. "Custom Required Field Validation Test" now ends as **Reproduced** with a **ValidationError**, and all nine custom operations work.
- **BUG-6** was found in Round 2: after an update, the browser can keep showing the old version of the app. A fix is in the project but is not loaded or tested yet.

The tables show the Round 2 result where a check was repeated. Everything else is from Round 1.

### Still unverified

| Item | Why |
|---|---|
| BUG-6 fix | Needs a frontend rebuild (section G) |
| Changed `setup.ps1` and `dev.ps1` | Not run; Odoo was restarted by hand |
| Service outage reporting | Would require stopping containers |
| Real AI provider | None is configured |
| Odoo addon tests and 22 live integration tests | Not run |
| Docker container state, container logs, direct database queries | Docker could not be accessed |
| Markdown file as saved on disk | The download was clicked, but the file was not inspected |

### Method notes

- Some buttons were pressed by script in the page (the app's own click handlers) instead of by mouse. Checks marked "API" did not use the interface.
- Eight of the nine custom operations were tested live only through the API, by temporarily changing the tester's own scenario "QA temp B config". It was then restored.

## A. Environment Status

| Item | Result | Actual evidence |
|---|---|---|
| Docker Desktop | BLOCKED | Not inspected. The services respond, so their processes are running |
| Required containers | BLOCKED | Not inspected |
| PostgreSQL | PASS | API reports `up`, version 15.20, database `replay` |
| Odoo 17 | PASS | Login page opens at `localhost:8069`; API reports version 17.0-20260908, authenticated |
| Backend | PASS | `/api/health` returns `status: ok`, `database: ok` |
| Frontend | PASS | Loads at `localhost:5173` |
| `replay_lab` addon | PASS | Reported `installed`, version 17.0.1.1.0. Current code confirmed loaded in Round 2 |
| Database connections | PASS | Runs and scenarios were written and read back; database `replay_lab` authenticated |

## B. Test Results

### Phase 2: Built-in scenarios

Verdicts were read from the stored run records, not from HTTP status codes. All runs appear in Replay History.

| Scenario | Expected | Observed | Verdict | Run ID | Result |
|---|---|---|---|---|---|
| Baseline health check | No error | No error | passed | 70997009 | PASS |
| Constraint validation failure | ValidationError | ValidationError | reproduced | 5dc5c37d | PASS |
| Duplicate key | ValidationError | ValidationError | reproduced | 21093c08 | PASS |
| Missing record | MissingError | MissingError | reproduced | 4447cf1d | PASS |
| Access rights denial | AccessError | AccessError | reproduced | 9a919a5a | PASS |
| Business rule violation | UserError | UserError | reproduced | 97faed0b | PASS |
| Unhandled server exception | ZeroDivisionError | ZeroDivisionError | reproduced | 0e688720 | PASS |
| Missing configuration key (SAR) | KeyError | KeyError | reproduced | 02ffb790 | PASS |
| Slow operation / timeout | replay.ClientTimeout | replay.ClientTimeout | reproduced | 5937c3a0 | PASS |
| Negative control: configuration key with USD (API) | not reproduced | not reproduced | not_reproduced | 2f87a318 | PASS |

**Round 2 repeat (API, except the baseline): all 9 PASS** with the same results. Runs ba4bd2c9, 5d7c249f, 26561691, 4b8b1d2d, 9696e5d5, 4779caec, 2a62375d, 8c016622 and 02f1ce26, in table order.

In Round 1, the seven Odoo exceptions each stored a traceback. The timeout and the baseline stored none.

### Phase 3: Custom Scenario Builder

| Step | Result |
|---|---|
| Open builder, New Scenario, empty form rejected | PASS |
| Fill in details, configure, save | PASS |
| Appears in custom list | PASS |
| Still present after refresh, configuration preserved | PASS |
| Execute | PASS (the run started and finished) |
| **Intended error reproduced** | **PASS in Round 2** (run 8bc9cde0). FAIL in Round 1 (BUG-1) |
| Replay report generated | PASS |
| Run appears in Replay History | PASS |

**All custom operations, Round 2 (API)**

| Operation | Observed | Verdict | Run ID | Result |
|---|---|---|---|---|
| `required_field` | ValidationError | reproduced | 23566998 | PASS |
| `record_exists` | MissingError | reproduced | 17b9da9d | PASS |
| `unique_constraint` | ValidationError | reproduced | 5b5258a7 | PASS |
| `access_check` | AccessError | reproduced | ef289ceb | PASS |
| `confirm_document` | UserError | reproduced | b8fa871d | PASS |
| `quantity_constraint` | ValidationError | reproduced | b7de1c25 | PASS |
| `unit_price_calculation` | ZeroDivisionError | reproduced | 595ea047 | PASS |
| `config_lookup` (missing key) | KeyError | reproduced | 20f63230 | PASS |
| `config_lookup` (expects success) | No error | passed | 130ff3c8 | PASS |
| `slow_operation` | replay.ClientTimeout | reproduced | c51ffbe0 | PASS |

### Phase 4: Scenario management

| Test | Result | Notes |
|---|---|---|
| Edit and save | PASS | Name and severity changed |
| Edit persists after reload | PASS | |
| Execute edited scenario | PASS in Round 2 | Run 8bc9cde0. Round 1 run e93cf379 failed (BUG-1) |
| Delete a custom scenario | PASS in Round 1 | See the note below. Not repeated in Round 2, as requested |
| Cancel keeps the scenario | PASS | The "Cancel" answer was given by script, with delete requests blocked as a safeguard. No delete request was sent |
| History kept after deletion | PASS | Run 8afc3412 and its JSON report still open |
| Built-in scenarios protected | PASS (API) | Delete returned 404 and 405; update returned 404 |

**Deletion note:** Delete on the temporary scenario "QA temp A quantity" opened the browser's confirmation box. The tester did not answer it and navigated away, and the scenario was then found deleted. The source code deletes only after OK is chosen, so OK was most likely pressed at the browser.

### Phase 5: Root Cause & Fix Assistant

| Test | Result | Notes |
|---|---|---|
| Reads scenario, exception and traceback | PASS | Quotes match the run |
| Plausible root cause | PASS | Correct for the required-field failure (Round 2), ZeroDivisionError, duplicate key and AccessError. The other failures were not analysed |
| Separates confirmed from unknown | PASS | The custom failure is labelled "Unknown", confidence "Low" |
| Relevant fix suggested | PASS in Round 2 | BUG-3 fixed |
| Analyses the new run, not the previous one | PASS in Round 2 | BUG-2 fixed |
| Explains verification | PASS in Round 2 | BUG-3 fixed |
| Does not claim a fix was applied | PASS | Fixes carry `applied: false` |
| Marks as resolved only after verification | PASS | `false` before the successful replay, `true` after it |
| Explains that no AI provider is configured | PASS | Shows "Limited diagnostic mode" and names the settings to add |
| Real AI integration | NOT TESTED | No provider is configured |

### Phase 6: Verification replay

| Test | Result | Notes |
|---|---|---|
| Replay without a fix, custom scenario | PASS | Reported "Inconclusive" (run bb07d186) |
| Replay without a fix, ZeroDivisionError (API) | PASS | Reported `still_failing` (run 475f4673) |
| Apply a fix, replay and compare | PASS in Round 2 | Original 7e4b8503: AttributeError. After the Odoo restart, 052b079a: ValidationError. The original run now shows "Verified" |

### Phase 7: Reports and history

| Test | Result | Notes |
|---|---|---|
| History contains all runs | PASS | 3 existing + 46 from this test = 49 |
| Detail pages open | PASS | For the runs opened |
| Markdown report | PASS, saved file not confirmed | Button clicked; the file on disk could not be inspected. Endpoint content matches the run |
| JSON report | PASS (API) | Content and traceback match. The button is set to open a new tab, not to save a file |
| Filters | PASS | Passed (5 of 5) and unexpected error (5 of 5) in the UI; scenario filter by API |
| Pagination | PASS | 1-20 of 23, then 21-23 of 23 |
| Run again | PASS in Round 2 | BUG-2 fixed |
| Reports after editing or deleting a scenario | PASS | |

### Phase 8: Arabic and English

| Test | Result | Notes |
|---|---|---|
| Arabic RTL layout and labels | PASS | Overview, Scenarios, Builder, History, Reports and run detail |
| Arabic Scenario Builder and validation messages | PASS | Editing form and empty-name error |
| Arabic action errors | PASS in Round 2 | Checked for a deleted scenario (BUG-5 fixed) |
| English LTR layout and labels | PASS | Overview, Scenarios, Builder, History, Reports and run detail |
| Language kept after refresh | PASS | Arabic by reload; English setting retained across page loads |
| Technical text intact | PASS on the new build | BUG-4 fixed; an old cached page is still translated (BUG-6) |

### Phase 9: Security and reliability

All rejection checks were made through the API.

| Test | Result | Evidence |
|---|---|---|
| Python execution blocked | PASS | `python_exec`, `__import__` and extra `code`/`python` fields: 422 |
| SQL blocked | PASS | Injection text in `field` and `reference`, and an extra `sql` parameter: 422 |
| Shell commands blocked | PASS | `os.system('id')` as operation and `shell_exec` as scenario: 422 |
| Unknown handlers rejected | PASS | 422 `unknown_operation` |
| Invalid parameters rejected | PASS | Wrong type, out of range, bad severity, bad outcome, blank name: 422 |
| Secrets in API responses | PASS | 12 responses scanned for password, key, token and connection-string patterns; none found |
| Failed runs do not corrupt history | PASS | All earlier runs still present in Round 2; totals agree with statistics |
| Outages reported accurately | BLOCKED | Requires stopping containers |
| Database consistency | PARTIAL | API counts agree; direct queries BLOCKED |

## C. Custom Scenario

| Field | Value |
|---|---|
| Name | Custom Required Field Validation Test (now ends with "(edited)") |
| Scenario ID | `0ed27fccd742` |
| Category / severity | Data integrity / Medium (High after the edit test) |
| Operation | `required_field` |
| Configuration | `{"field": "name", "provide_value": false}` |
| Expected result | ValidationError |
| **Execution ID** | `8bc9cde0714b4abb859bf29e05954cc9` |
| **Actual verdict** | **reproduced** |
| Observed | `odoo.exceptions.ValidationError` |
| Message | "The operation cannot be completed", a mandatory field is not set, field Name (`name`) |
| Original server error | `psycopg2.errors.NotNullViolation` on column `name` of `replay_record` |
| Raised at | `replay_lab/models/replay_operations.py:116` in `_op_required_field` |
| Evidence saved | Client and server tracebacks, server record and 11 log entries; Markdown and JSON reports match the run |

Repeat runs 5049fe7b, 052b079a and 8619ce4a gave the same result. The Round 1 run, `7e4b8503`, had ended as `unexpected_error` with an AttributeError.

## D. Root Cause Analysis

**Assistant result for run 8bc9cde0** (rule-based, no AI model)

- **Root cause (Confirmed):** a mandatory field (`name`) was saved empty, and PostgreSQL's NOT NULL constraint rejected it.
- **Suggested fix (Not applied):** provide the value, give the field a default, or validate the input earlier.
- **Confidence:** High. The page had no analysis before it was requested, and the result quotes this run's own evidence.

**Why custom scenarios failed in Round 1**

- The running Odoo still had older addon code in memory, without `run_operation`. The code on disk was correct.
- `scripts/setup.ps1` updated the addon in the database but did not restart an Odoo that was already running.
- After Odoo was restarted, with no change to the addon code, the same scenario passed. This supports the diagnosis.

## E. Bugs Found

### BUG-1 (Critical): Custom scenarios cannot execute
- **Steps:** create a scenario with `required_field`, save, run.
- **Expected:** ValidationError, verdict "Reproduced".
- **Actual:** AttributeError, verdict "Unexpected error". Seen in 5 of 5 custom runs, across 3 operations. The environment panel still shows every service as ready.
- **Fix applied:** `scripts/setup.ps1` and `scripts/dev.ps1` now restart Odoo after starting the containers; README updated. The addon code itself needed no change.
- **Retest:** PASS live. Runs 8bc9cde0, 5049fe7b, 052b079a and 8619ce4a; all nine operations work. The changed scripts themselves were NOT TESTED.

### BUG-2 (Medium): A new run shows the previous run's analysis
- **Steps:** open a run that has an analysis, press "Run again" or "Run verification replay".
- **Expected:** the new run's page has no analysis yet.
- **Actual:** the old analysis is displayed under the new run ID, while the API returns 404 for the new run's analysis. For the custom run it disappeared after a reload. Seen on bb07d186 and 103d4e28.
- **Fix applied:** the analysis panel now resets for each run (`RunDetail.tsx`).
- **Retest:** PASS live. New runs 052b079a and 8619ce4a opened without the old analysis, and 8619ce4a then got its own.

### BUG-3 (Medium): Misleading advice for unexplained failures
- **Steps:** analyse run 7e4b8503.
- **Expected:** the assistant says that no fix could be determined.
- **Actual:** it says "No fix is needed" for a real, unexplained failure. It calls Odoo's own `model.py` a "project frame". It also says the fix is verified only on "Not reproduced", although a working scenario here would end as "Reproduced".
- **Also found in the code:** once such a scenario worked again, the app would have reported the replay as "Still failing" instead of "Verified". A custom scenario that expects success would have shown "No verification needed".
- **Fix applied:** the assistant now says that no fix could be determined, labels frames outside the project correctly, and treats the expected result as proof of the fix (`rules.py`, `service.py`, `AnalysisPanel.tsx`, translations).
- **Retest:** PASS live. Run 7e4b8503 shows "No fix could be determined", and its state changed from "Still failing" to "Verified" after the successful replay.

### BUG-4 (Medium): Chrome translation corrupts the English interface
- **Steps:** use the app in English in Chrome with automatic translation to Arabic, then run the baseline scenario.
- **Expected:** correct status; technical names unchanged.
- **Actual:** the badge stays on "Running" after the run has passed. Error names and the database name are translated. Seen in runs 70997009 and b38e4996.
- **Fix applied:** the page now opts out of browser translation (`index.html`), since the app has its own Arabic.
- **Workaround:** turn off Chrome translation for `localhost`.
- **Retest:** PASS live on the new build. Chrome did not translate the page, and run ba4bd2c9 changed to "Passed". Pages cached before the update are still translated (BUG-6).

### BUG-5 (Low): Unclear error when re-running a deleted scenario
- **Steps:** delete a custom scenario, open one of its old runs, press "Run again".
- **Expected:** the button is disabled, or a clear message says the scenario was deleted.
- **Actual:** "Scenario 'custom:f0a831221297' is not allowlisted", in English inside the Arabic interface.
- **Fix applied:** the API returns 410 and the app shows a clear message in English and Arabic (`routes.py`, `text.ts`, translations).
- **Retest:** PASS live in English and Arabic. No run was created.

### BUG-6 (Medium): The browser keeps the old app after an update. OPEN
- **Steps:** use the app, rebuild it, then open an address visited before, such as `/reports`.
- **Expected:** the new version loads.
- **Actual:** the old page and script load from the browser cache with nothing downloaded. A new address loads the new version. A refresh of run 7e4b8503 loaded the new version, but opening that address again later showed the old one.
- **Cause:** `frontend/nginx.conf` sends no caching rule for the page.
- **Fix applied:** the page is now sent with `Cache-Control: no-cache` (`nginx.conf`).
- **Workaround:** clear cached files for `localhost:5173`.
- **Retest:** NOT DONE. Needs a frontend rebuild. The configuration was not checked with nginx either.

## F. Final Assessment

**REPLAY is WORKING CORRECTLY in everything tested live.** The full chain now works: create a scenario, run it, collect evidence, diagnose it and verify a fix.

**Before acceptance:**
1. Load and retest the BUG-6 fix.
2. Decide whether the items under "Still unverified" are required.

## G. Fix Verification

| Check, run in a separate copy with the fixes | Result |
|---|---|
| Backend tests | PASS: 132 passed, 22 live integration tests skipped |
| Frontend tests | PASS: 45 of 45 |
| Frontend type-check and production build | PASS |
| New regression test cases against the original code | All 5 fail there, as they should |
| Odoo addon tests | NOT TESTED (need Docker) |

The fixes for BUG-1 to BUG-5 are loaded and were retested live (section E).

**To load the BUG-6 fix,** run in the project folder:

```powershell
docker compose up -d --build frontend
```

Then clear the cached images and files for `localhost:5173` once, because pages cached earlier do not have the new rule.

### Data left by this test

- 46 new runs in Replay History (23 in Round 1, 23 in Round 2). No runs were deleted.
- 2 custom scenarios: the one in section C and "QA temp B config" (`6b3caf07b7fa`). Nothing was deleted in Round 2.
- Up to one Markdown report in the browser's download folder.
