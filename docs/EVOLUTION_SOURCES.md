# Household learning and candidate evaluation

The application constructs `Evolution(store)` with the transactional store. Each request supplies the authenticated principal's scope and member. Households can record a correction, see its source and effective dates, undo it, respond to a reminder, and review which observations informed a release. Candidate publication and export belong to an authorized operator. The learning modules have no Home Assistant client or device credentials.

## Memory and reminders

`remember(scope, member, key, value, source, valid_from=None, valid_until=None, expected_revision=0, mode=None)` records each assertion with a UTC timestamp, an evidence reference, and its predecessor. `recall(..., at=...)` uses half-open effective intervals. A finite end defaults to a temporary override. On expiry the underlying preference resumes. Use `mode="supersede"` to issue a correction that invalidates the earlier preference even when the correction later expires. `undo(..., expected_revision)` retracts the latest unretracted version. `memories(scope, member, at=None)` returns active records with their versions. Use `history(scope,member,key)` for retracted or expired keys. Concurrent editors receive a conflict on a stale revision.

`recommend(scope, member, context, actions)` accepts named scalar observations and 1–32 available actions. Include a defer action such as `quiet` if silence is an option. The service records the actual exposure, action, probability, selection method, active candidate version and context. With `engine=bandit`, a measured policy contributes two pseudo-observations to a discounted contextual estimate, and the bandit explores on 10% of decisions. With `engine=code` or `engine=prompt`, the published candidate selects the action and the server records that selection with probability 1 conditional on the candidate output. The stored scores for these engines indicate the selected action with 1 and the other offered actions with 0. Feedback updates the action actually served. An eight-outcome window detects a change of at least three successes between two four-outcome windows, then refits the arm on the recent half. These defaults suit short histories and need evaluation on real households.

`feedback(scope, member, id, outcome)` uses the exposure the member actually saw. Accepted/rejected feedback updates the estimate. Ignoring or interrupting creates a recorded event with no reward. Undoing a previous acceptance records the reversal and negative evidence. Repeating the same feedback returns the original outcome. Outcomes, estimates and ACE bullets use one revision-checked write. The member retains their latest 4,096 exposures for replay. Stored arm and bullet summaries also retain older experience.

The ACE playbook first adds or increments the bullet for an action in its observed context. Consolidation groups independent bullets that agree on a field and action. A lesson based on at least two distinct context bullets contributes one observation of prior evidence when a new context has no observed arm. The review response includes the contributing bullet IDs, counts and conditions. No model provider receives this playbook by default.

## Run an experiment

Each evaluation row has an ID, source group, context and independently supplied expected action. Assign groups from actual household/session/date or task-template provenance. The evaluator rejects repeated IDs, source groups and identical input contexts across partitions. The trusted operator controls labels and group assignment. Similar inputs can evade a simple duplicate check, so real studies require appropriate sampling and sequestered holdouts. Generative providers receive training examples for reflection and validation scores for model selection. Final evaluation passes context to the predictor and keeps the expected action with the scorer.

This runnable example creates three small, distinct sessions, measures a candidate and publishes it only when it improves held-out accuracy. It demonstrates API usage and does not estimate fleet performance.

```python
from core.platform.store import Store
from core.evolution import Evolution
from core.evolution.providers import CodeLab, PromptLab

ev = Evolution(Store(":memory:"))
scope = "household/demo/member/owner"

def observations(session):
    return [
        {"id": f"{session}-{room}", "group": session,
         "context": {"room": room, "session": session}, "expected": action}
        for room, action in [("bed", "quiet"), ("desk", "chime")]
    ]

train, val, sealed = map(observations, ["week-a", "week-b", "week-c"])
gepa = PromptLab.local(ev.registry)
report = gepa.optimize(scope, "quiet", train, val, sealed, budget=20)
if report["eligible"]:
    release = ev.publish(scope, "reminder-prompt", report["id"], 0)
    action = gepa.decide(scope, {"room": "desk"}, ["quiet", "chime"])
    ev.rollback(scope, "reminder-prompt", release["revision"])

code = CodeLab(ev.registry)
source = '"quiet" if ctx["room"] == "bed" else "chime"'
trial = code.evaluate(scope, source, '"quiet"', val, sealed)
```

For low-risk contextual policy search use `ev.optimize_reminders(scope, train, validation, holdout, generations=2, budget=4)`. The inner learner fits categorical rules. Each outer strategy specifies feature order, minimum support and whether to propose interactions. Each generation compares the inherited strategy with a mutation using the same number of fits and validation task evaluations. Measured outcomes select the parent. After the complete search freezes, the scorer evaluates archived generation winners on the sealed tasks. The artifact contains lineage, tried strategies, evaluation counts, per-group accuracy, the incumbent comparison and release eligibility.

`ev.improve_from_feedback(scope, member, validation, holdout)` builds the training set from up to 512 accepted exposures and stores their IDs with the experiment. A rejected reminder alone cannot supply the correct alternative action. On publication under `reminder-policy`, fresh recommendations use the candidate as a weak prior, retain the available action list, and record its ID with subsequent feedback. `ev.candidates(scope, kind=None)` exposes the review archive. `ev.active(scope, kind)` returns the current pointer and revision. Publication checks the immutable measured candidate, capability, prior active candidate, strict held-out improvement and the submitted revision. Rollback restores the previous pointer. Scores establish improvement on the supplied partitions only. Reusing a previously disclosed holdout for repeated release decisions requires a fresh independent acceptance set for a new performance claim.

For free-text optimization supply `PromptLab(registry, answer, provider_version, reflection_lm=...)`. The application-owned `answer(instruction, context)` calls the configured task model. The reflection model uses GEPA's supported language-model interface. Supply a versioned local runtime or an authorized external provider with bounded request timeouts. An injected proposal function can also consume GEPA's training traces. The default local adapter searches structured reminder instructions and needs no LM credentials. Both routes use the installed GEPA search engine.

## Evaluate code safely

`CodeLab.evaluate(scope, source, seed, development, heldout)` stages an isolated candidate, returns measured validation and held-out behavior, and records the source under `reminder-code`. The default runtime parses a restricted expression into a maximum of 96 AST nodes and interprets it in a fresh workspace. A program can select a named reminder through constants, context lookups, comparisons and conditionals. Its instruction set has no filesystem, imports, process creation, recursion, iteration, networking or tool calls. Each returned action must be available when serving a published candidate.

For OS isolation, supply `CodeLab(ev.registry, DockerRunner(image=approved_image))` using `DockerRunner` from `core.evolution.providers`. Supply a trusted local Python image with `timeout`, preferably an administrator-pinned digest. Image acquisition is an operator step. Container runs forbid pulling and networking, set a read-only root, drop capabilities, enforce a non-root user, set PID/CPU/memory limits, mount only the fresh trial workspace read-only and enforce host and in-container deadlines. Only the source, worker and observable inputs enter the container. Scoring and publication stay on the host. A deployment must use the same runner identity at serving time. This capability accepts bounded reminder expressions. It grants no runtime editing authority over the application.

## Export and train with Agent Lightning v1

`Lightning.export(ev, scope, member)` returns observed accepted/rejected labels with the exposure ID, UTC date group, observation JSON and shown-at time. Transfer only records authorized for the training environment. A row has the following shape.

```json
{"id":"exposure-id","group":"2026-11-29","observation":"{\"action\":\"quiet\",\"context\":{\"room\":\"bed\"}}","label":"accepted","shown_at":"2026-11-29T19:00:00+00:00"}
```

On a configured Linux trainer with the pinned Agent Lightning v1 checkout, VERL, CUDA, Ray, model and inference gateway, compose the upstream Hydra config and site-specific training overrides. Include model path, working run directory, GPU count, credentials and a finite training budget from the trainer's operator configuration. Configure local rollout mode. Install HomeMind on the controller worker's Python path. Then call `Lightning.train(config, train_rows, validation_rows)` with disjoint dates, observations and exposure IDs. The method configures `core.evolution.lightning:FeedbackRollout`, sets the two environment mappings and calls `agentlightning.verl.entrypoint.run_ppo(config, train_dataset=..., val_dataset=...)`. The rollout sends the observation to the trainer-provided chat gateway, receives an actual prediction, compares it to the withheld response label, and posts the measured reward through the Agent Lightning event API. The receipt means the upstream trainer returned. It makes no quality claim or release. Decision-model calibration and its separate release path belong to the intelligence service.

## Upstream sources and adaptation

| Component | Provenance, use and boundary |
| --- | --- |
| ACE | `ace-agent/ace` commit `82709de050e1db6e6ef2f07bcb0393560b94992a`, Apache-2.0. Vendored playbook parsing, additive curator operations and helpful/harmful counters. HomeMind supplies the reminder section, deterministic feedback reflection and cross-context consolidation. License ships beside the adaptation. [Original playbook implementation](https://github.com/ace-agent/ace/blob/82709de050e1db6e6ef2f07bcb0393560b94992a/playbook_utils.py) |
| GEPA | Tested installed package `gepa==0.1.4`, MIT. Uses the actual optimizer, adapter, evaluation batches and result. Reference source inspected at `ce5b0d6e3d6af6c6dbec6de2c54536bbb961d309`. Both controlled provider and built-in CPU experiments selected a better held-out reminder instruction. [Optimizer API](https://github.com/gepa-ai/gepa/blob/ce5b0d6e3d6af6c6dbec6de2c54536bbb961d309/src/gepa/api.py) |
| Agent Lightning | `microsoft/agent-lightning` commit `6d7f272806d0f210f6c98b32081adeccdeb343f7`, MIT. Uses v1 VERL training, the local rollout class, OpenAI-compatible proxy and reward event API. Training hardware is external. [Trainer](https://github.com/microsoft/agent-lightning/blob/6d7f272806d0f210f6c98b32081adeccdeb343f7/agentlightning/verl/entrypoint.py) · [Rollout example](https://github.com/microsoft/agent-lightning/blob/6d7f272806d0f210f6c98b32081adeccdeb343f7/examples/search_r1/agents/search_r1_agent.py) |
| DGM / SICA | DGM `a565fd2d1dca504ef5104a7cc0f3bdc4ab9b4fd2` (Apache-2.0) and SICA `ed8275dca4d3c5dbf77229964351fe9b424797dc` (MIT) inform the candidate archive, evaluation of descendants and isolation of the improver from the judge. HomeMind implements a smaller search space suitable for reminder actions. Neither research framework runs inside the application. [DGM outer search](https://github.com/jennyzzt/dgm/blob/a565fd2d1dca504ef5104a7cc0f3bdc4ab9b4fd2/DGM_outer.py) · [SICA meta-improvement](https://github.com/Rekhii/Self-Improving-Coding-SICA/blob/ed8275dca4d3c5dbf77229964351fe9b424797dc/base_agent/src/tools/reasoning_structures/meta_improvement.py) |
| River / DIN | Reviewed River's binary DDM detector at `69be33e6bca476d89b61f8eeb8fc99469f727b99` (BSD-3-Clause), and the requested recommendation repository's DIN code. DDM expects classifier-error bits and a warm-up history. DIN uses interaction histories and learned embeddings. HomeMind receives sparse, selected-action household feedback over a small supplied action set, so it uses a local contextual bandit and a short two-window detector. No DIN/River model or dataset is bundled. [River DDM](https://github.com/online-ml/river/blob/69be33e6bca476d89b61f8eeb8fc99469f727b99/river/drift/binary/ddm.py) · [DIN implementation](https://github.com/zhongqiangwu960812/AI-RecommenderSystem/blob/master/Rank/DIN/DeepCTRStyle/DIN.py) |

## Verified behavior and deployment limits

Focused tests live under `tests/evolution`. Before implementation the temporal request returned no value, the reminder returned no selection, the search produced no measured candidate, and the training export had no observations. The resulting tests cover dated supersession, override expiry and undo, revision conflicts, member boundaries, repeated and reversed feedback, drift, ACE evidence consolidation, independent groups, measured release, a real post-release exposure, bounded expression decisions and rollback.

In the eight-case-per-split synthetic study, the first outer winner solved 5/8 previously unseen tasks and its descendant solved 8/8 with the same per-improver fit budget. The second-generation assertion first failed with no sealed evidence. In the two-case GEPA study the fixed candidate scored 1/2 and the locally learned instruction scored 2/2. The actual GEPA search initially retained the seed when a provider adapter omitted an upstream protocol field; the corrected adapter passed the measured release and serving test. These are small deterministic fixtures. No household-wide improvement rate has been measured.

The restricted expression interpreter ran the code trial successfully. A real Docker trial was also attempted. This Windows host returned `Docker Desktop is unable to start` after the native start bridge ran. Docker's backend recorded WSL VM creation error `HCS/0x800705aa` (insufficient resources). Container behavior is pending verification on a working engine. Agent Lightning export and split rejection were verified locally. No VERL/CUDA training run or new model checkpoint was recorded on this host.

## Security control mapping

The applicable local A2ABreak baseline is v1.0. Each linked design note's sections **工程解决方案** and **验收办法** supply the proposed controls. These receive local behavioral evidence only where indicated below.

| Reference | Enforcement and evidence |
| --- | --- |
| [A2AB-01 技能声明验证与委派准入](memory://main/engineering/security/a2abreak/solutions/a2-ab-01-技能声明验证与委派准入) | The registry compares measured held-out actions and capability before publication. CodeLab and PromptLab recheck provider identity and allowed actions. The provider tests exercise serving and rejected output. |
| [A2AB-03 上下文归属与跨租户隔离](memory://main/engineering/security/a2abreak/solutions/a2-ab-03-上下文归属与跨租户隔离) | Temporal observations, reminders, feedback exports, experiments and releases use the authenticated scope; memory and playbook also require the member key. Other-member and other-scope reads, updates and exports are covered. |
| [A2AB-06 并发状态版本与审批绑定](memory://main/engineering/security/a2abreak/solutions/a2-ab-06-并发状态版本与审批绑定) | SQLite CAS binds changes to document revisions. Duplicate feedback has one learning effect; publish checks both the reviewed candidate and incumbent. Stale undo/publication and idempotent feedback are covered. |
| [A2AB-08 结构化授权请求与权限不放大](memory://main/engineering/security/a2abreak/solutions/a2-ab-08-结构化授权请求与权限不放大) | Upstream feedback cannot add device capabilities. Supplied actions constrain recommendations and served expression/prompt outputs. Returning an unavailable action is rejected in the code trial. |
| [A2AB-10 委派环路检测与全链预算](memory://main/engineering/security/a2abreak/solutions/a2-ab-10-委派环路检测与全链预算) | The scheduler bounds splits, generations and fits. GEPA receives a search metric budget and wall-clock stopping callback. Code admission bounds AST size and omits loops. Matching per-strategy budgets are checked in the measured descendants study. |
| [A2AB-11 中断任务租约与有界资源回收](memory://main/engineering/security/a2abreak/solutions/a2-ab-11-中断任务租约与有界资源回收) | Temporary workspace cleanup, container auto-removal, inner deadline and host timeout bound each Docker worker. The Docker startup failure leaves actual container resource reclamation unverified on this host. |

A2AB-02 and A2AB-09 concern remote Agent Card trust and forwarded credentials. This lane uses local provider configuration and does not forward device credentials. A2AB-04 belongs to the authenticated event transport. A2AB-05 concerns chunked artifact streaming, while candidate data here is a single SQLite document. A2AB-07 concerns user-supplied webhooks; the Lightning rollout uses its controller-provided event gateway.

