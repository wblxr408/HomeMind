# HomeMind implementation ledger

User objective: implement the accepted F01–F14 / R1–R7 plan, integrate reusable upstream implementations, verify actual behavior, and push the result. This ledger records incomplete work explicitly; adapters, research references, and live deployment evidence are separate.

## Shared contracts and ownership

- Root owns `core/platform/`, `web/api_v2.py`, entrypoint integration, real device execution, UI integration, packaging, and final review.
- Decision/perception lane owns `core/intelligence/`, `tests/intelligence/`, and its source provenance note.
- Evolution lane owns `core/evolution/`, `tests/evolution/`, and its source provenance note.
- Household lane owns `core/household/`, `tests/household/`, and its source provenance note.
- No agent edits another lane's files, shared requirements, existing server, or git state without coordination. Agents report required dependencies to root. No agent commits or pushes.

All domain services are ordinary Python classes with dependency injection, no module-level threads, model downloads, credentials, or training. External model adapters must call real upstream APIs when configured and report unavailable/error explicitly. They may not claim simulated outputs are model results. Default execution uses CPU-compatible explicit local algorithms; configured heavy backends preserve provider/version metadata.

Root supplies `core.platform.store.Store(path)`:

```python
store.get(scope: str, collection: str, key: str) -> dict | None
store.put(scope, collection, key, value: dict, expected_revision: int | None = None) -> dict
store.list(scope, collection, limit: int = 1000) -> list[dict]
store.delete(scope, collection, key, expected_revision: int | None = None) -> bool
store.append_event(scope, kind: str, payload: dict) -> dict
store.events(scope, since: int = 0, limit: int = 100) -> list[dict]
```

Document envelopes are `{id, revision, value, updated_at}`. `expected_revision=0` means create only; a positive revision performs compare-and-swap. Stale writes raise `core.platform.store.ConflictError`. Event envelopes are `{id, kind, payload, created_at}`. Timestamps are UTC ISO8601. Scope is opaque and must be supplied by authenticated application context, never inferred from model text. SQLite persists state and serializes writes. Domain modules must validate their own payloads and use revision comparisons for mutable workflows. No external package is required by Store.

Application API namespace is `/api/v2`. JSON responses use `{data: ...}` and errors `{error: {code, message}}`. Mutation conflicts return 409; invalid input 400; access denied 403; missing records 404; unavailable provider 503. Root will publish exact endpoint contracts from service APIs, then bind frontend and command entrypoints to the same services.

## Complete requirements

| ID | Required capability | Owner | Status |
|---|---|---|---|
| Base | Real HA discovery/control/readback, idempotent effects, identities, scoped events, task recovery | Root | Implemented; real HTTP wire exercised, no live household gateway |
| F01 | Sensor-fused household activity and uncertainty | Household | Implemented; labeled sensor and stale-evidence behavior verified |
| F02 | Contextual online reminder selection, feedback and interruption handling | Evolution + root | Implemented; outcomes remain separate, explicit code/prompt selection uses exact candidate |
| F03 | Learn parameterized skills from demonstrations, compose, execute, cancel/resume | Root + evolution | Implemented; snapshot, lease recovery and concurrent retry cases verified |
| F04 | Multi-member preference negotiation with OR-Tools constraints | Household | Implemented; real CP-SAT feasible and conflicting constraints verified |
| F05 | Thermal/energy forecasts and comparative action previews | Household | Implemented; actual NumPy and do-mpc calculations verified |
| F06 | Evidence-based causal diagnosis with DoWhy integration | Household | Implemented; actual DoWhy adjustment and overlap refusal verified |
| F07 | Local audio events using CLAP and contextual event handling | Intelligence | Implemented; real local CLAP recorded-speech classification and low-confidence review |
| F08 | Qwen visual grounding, last-seen object records, spatial device resolution | Intelligence + root | Implemented; real offline image grounding, scoped camera-view binding |
| F09 | Local speech, interruption, named entities and multi-room session continuation | Intelligence + root | Implemented; actual Sherpa ASR/TTS round trip; physical audio unverified |
| F10/R1 | Scoped temporal memory, supersession, expiry, provenance and undo | Evolution | Implemented; expiry restores temporary overrides; historical correction and undo verified |
| F11 | Constrained energy scheduling and rolling forecast integration | Household | Implemented; CP-SAT, actual CityLearn, EMHASS HTTP wire verified |
| F12 | Online calendar/weather ingestion, provenance, expiry and replanning | Household | Implemented; online HTTP fixtures, dependency invalidation and replanning verified |
| F13 | Typed local/cloud/clarify routing and network/latency/privacy budgets | Intelligence | Implemented; real offline Laya, Jev HTTP contract; authenticated Jev unverified |
| F14 | User-visible evidence, alternatives, actual effects and correction timeline | Root | Implemented; scoped recent timeline and atomic effect/feedback events; browser verified |
| R2 | Persistent contextual learning and drift adaptation | Evolution | Implemented; selected-action outcomes, drift and subsequent decisions verified |
| R3 | ACE experience curation and consolidation | Evolution | Implemented; attributed licensed code adaptation with evidence-based counters |
| R4 | GEPA prompt/skill candidate optimization, independent evaluation and rollback | Evolution | Real GEPA structured reminder-instruction search and release lifecycle; skill execution uses snapshots |
| R5 | Real decision-model fitting/calibration, agent training integration, versioned activation | Intelligence + evolution | CPU fitting and actual Laya distillation ran; weak student results retained; Lightning GPU run unverified |
| R6 | Bounded code candidates, isolated behavior evaluation and controlled activation | Evolution | Restricted expression VM verified; Docker transport wired, actual container blocked by host WSL resources |
| R7 | Multi-generation improver policy search under matched budgets and held-out tasks | Evolution | Implemented; measured two-generation synthetic study with matched budgets; no fleet improvement claim |
| Reuse | Download approved sources, pin revisions/licenses, integrate maintained APIs, unified feature/source index | All + root | Complete; sources and licenses in domain notes and FEATURE_SOURCES.md; packages/weights excluded from Git |
| Delivery | Working product UI, runnable setup, feature-specific RED/GREEN evidence, coherent docs, git push | Root | Product, setup and checks complete; delivery branch `codex/homemind-intelligence-rsi` |

## Integrated acceptance, 2026-12-01

The final core command `.venv/Scripts/python.exe -m pytest tests/platform tests/intelligence tests/evolution tests/household -q` returned **106 passed, 6 skipped in 11.45 seconds**. The six opt-in cases require the browser or research-provider environment; they were exercised separately, rather than counted as core passes. Three Edge journeys verified private memory correction/undo/recreation, device→room→demonstration→paused/resumed skill, and typed interruptibility decisions. The device journey also passed against the actual `main.py` / Waitress process with the lifecycle-owned automation runner (5.76 seconds). Desktop 1365×900 and mobile 390×844 screenshots were inspected.

Optional household calculations used `.venv-household` with the documented provider/data configuration. They verified real OR-Tools, do-mpc, DoWhy and CityLearn computations. Four local inference paths used downloaded pinned weights: Sherpa, CLAP, Laya and Qwen3-VL. See the domain source notes for actual inputs, versions, outputs and limitations; the model evaluator is `tests/intelligence/verify_models.py`. A real Laya-teacher student fit completed and then abstained on both new commands; its two-example calibration accuracy was 1/2. It is a training-lifecycle result, not evidence of deployment-grade prediction quality.

Final integration added a backend identity binding to each database, separate default stores for simulation and physical mode, whole-house limits on member delegation and shared layout replacement, rejection of mixed external-feed selectors, recovering chat effect IDs, an atomic receipt/event write, frozen nested skills and fenced task claims. Home Assistant cover movement is not confused with a settled open state. Old protocol users also receive failures when a gateway cannot confirm the desired effect. A local operator can rotate an owner token for LAN access.

The original TAP matcher and Chinese schedule parser are reused through durable, authenticated tasks, including multi-target conflict resolution, sensor freshness/absence, once/recurring semantics, membership generation and restart recovery. Optional OpenAI-compatible chat planning handles local or consented remote free dialogue and structured device/skill proposals; the same executor still checks actual authority and effects.

The prior global-session Web server, old RAG/DQN research files and historical paper benchmarks remain archived source, outside the new serving path. No historical benchmark is promoted to current product evidence. The old broad suite contains dependency-heavy research and prohibited startup/file probes and was not used as acceptance. Ruff checks cover the current application/domain files and new tests. No repository CI configuration existed to add another prescribed check.

## Deployment-dependent evidence

The actual HA installation, authenticated Jev, commercial chat model, physical camera/microphone/speaker, whole-house long-running behavior, and GPU Agent Lightning training need their corresponding configured resources. Docker's attempted native start reported WSL `HCS/0x800705aa` resource failure; the expression VM and controlled Docker interface have evidence, the actual container run does not. No result here claims household accuracy, energy savings or unrestricted self-improvement. Research-only references such as Graphiti, Voyager, DGM/SICA and River are distinguished from runtime API/code reuse in FEATURE_SOURCES.md.

## Evidence policy

Follow the supplied user AGENTS contract and dev skill. Write focused behavior tests before implementations, capture intended assertion failures and GREEN. No smoke/import/startup/file-presence/checksum/wording probes. Never count missing imports as behavioral RED. Existing regression suites are not an automatic substitute for current feature evidence. No reported third-party benchmark becomes a HomeMind performance claim. Live HA, authenticated cloud APIs and hardware behavior require actual configured resources before being marked verified.

## Security references

Apply A2ABreak local baseline v1.0 to skill admission (01), scoped context (03), event egress (04), state revisions (06), narrow authorization (08), bounded compositions (10), and interruption leases (11). Read the complete solution notes before implementing each boundary. Assess the other four against the actual deployed topology. These are project controls derived from experimental notes, not claims of official protocol fixes.
