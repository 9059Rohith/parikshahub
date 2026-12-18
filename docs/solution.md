# Solution and scenario coverage

## What I built first

I prioritised decisions that are expensive to reverse: accepting fee evidence, holding one seat, issuing a revocable credential, preserving each scan, scoring against a versioned key, and releasing a fixed revision. The implementation uses synthetic data and provider simulators. It does not make real admissions, payments, or candidate decisions.

~~~mermaid
flowchart LR
  H[Payment and delivery simulator] --> E[Core exam API]
  B[Scanning hub runner] --> E
  E --> P[(Core PostgreSQL journal)]
  E --> S[(S3 objects)]
  P --> O[Outbox relay]
  O --> Q[(Redis BullMQ)]
  Q --> C[Card and scoring workers]
  C --> E
  Q --> N[Delivery worker]
  N --> E
  E --> H
  Q --> R[Projection worker]
  R --> L[Result API]
  L --> D[(Read PostgreSQL)]
  U[React candidate portal] --> L
  L --> E
~~~

## Decisions and open questions

| Decision | Reason and consequence |
| --- | --- |
| Transaction per command | Serialize writes with one locked state row. Append the validated command and outbox entries in the same transaction. Replaying the journal rebuilds authoritative state. This keeps a small prototype auditable but will bottleneck and the JSON snapshots cannot support the requested volume. |
| Redis BullMQ with transactional outbox | Independent queues, retry, rate limiting, priority and job inspection are available without a bespoke broker. Stable job IDs and command IDs close the relay crash window. Redis AOF and retained completed jobs are required in the demo. PostgreSQL remains the authority. |
| Fee handling | A pending or disputed charge is not counted. In this simulator, authenticated success is final and duplicates are idempotent. A real provider needs a single checkout intent, a signed settlement query, provider idempotency, and compensation for contradictory settled status. |
| Seats | Process preference rounds globally, then order by submission time and candidate ID. Reserve accessibility and scribe capacity. A cancellation transaction keeps the other assignments and fails atomically if replacement capacity is insufficient. The algorithm reserves each resource independently, treating centre capacity totals as the only known constraints. |
| Evidence and late attendance | An object hash identifies immutable synthetic input. Different objects for one candidate raise a conflict. Attendance sequence numbers from the centre determine authority. Absent or unconfirmed sheets do not score. Present sheets pending review or missing final marks block release. |
| Scoring math | Integer quarter marks avoid float error in raw scores. Normalisation uses population variance, then rounds to two decimals. A zero-variance shift gets the overall mean, and candidate ID is the final tie-break. A changed key schedules new scoring for every eligible sheet and revision records keep the previous rounded score and a reason. |
| Results | Result payloads are copied into an independent indexed read database and become visible at the stored release time. A scheduled release needs projection completion before the announced time in production. Old revisions remain available. Atomic row admission prevents a partial snapshot within the read database, but split clocks or a delayed projection can still delay publication. |
| Notification deadline | At 100 SMS/s, 900,000 sends require 150 minutes. A 30-minute target needs 500 successful deliveries/s across channels before accounting for retries. Use another vendor/channel and measure verified receipt, or renegotiate the deadline. This demo routes missing SMS receipt to WhatsApp using stable IDs. |
| Read-model boundaries | Result lookup continues without the core once projected. Admit-card status and QR verification still query the core. The local mode shares a process for repeatable demonstrations. |
| Recruitment conflicts | Later email supersedes public deployment and the dates in the attachment. The email subject and body differ on submission time. The safer working deadline is the body’s 20 December, 5 PM IST. |

## Scenario matrix

“Local HTTP” means the seeded runner verifies assertions against the local server. “Automated unit” means the invariant or partial case was exercised in the test suite. Docker recovery runs and large workloads require further validation.

| # | Evidence | Remaining work |
| --- | --- | --- |
| 1 | Local HTTP injects timeout/pending and concurrent repeated success. Database test serializes 12 callbacks. | Real charge creation, reconciled gateway query, and hour-delayed injection. |
| 2 | Local HTTP rerun with identical output. Randomized automated capacity and accessibility checks. | 900,000 applicants and measured allocation throughput. |
| 3 | Automated unit checks only affected seats move and old cards revoke. | Live 900-candidate cancellation, end-to-end notification confirmation. |
| 4 | Local recovery test kills a separate card worker after the first PDF commit but before acknowledgement. A replacement drains eight jobs. It verifies one ready PDF version per candidate. | Repeat with Redis/BullMQ and at scale. |
| 5 | Local HTTP replaces a photo reference, invalidates the old QR, and leaves the second card untouched. Unit test checks urgent priority. | Profile photo storage and queue overtaking under bulk pressure need integration tests. |
| 6 | Candidate portal supports pending, ready and unallocated statuses. | Release load test with in-flight creation. |
| 7 | Local HTTP uploads part 0, rejects incomplete completion, resumes, then retries the same and a second hub manifest. | Real file transfer faults, real OMR and long-running ingestion. |
| 8 | Automated unit checks manual review gates release and later admits scoring. | Reviewer UI, 3,000-sheet exercise and review queue scaling. |
| 9 | Local HTTP repeats an upheld objection and checks one refund ledger state. | Integrate idempotent provider refunds and exercise 12,000 objections. |
| 10 | Local HTTP changes three answers, drops one question, re-scores and publishes the revised marks. | Candidate-facing per-question diff and explicit separately versioned shift statistics. |
| 11 | Scoring event IDs and key-specific result identity support retry. | Live kill/restart during 300,000-sheet rescoring. |
| 12 | The HTTP journey checks the publication gate and SQL tests check its exact boundary. Compose served 1,000 authenticated lookups with zero errors while both core and scoring were stopped. | Longer, mixed-candidate load at the production peak. |
| 13 | Vendor model has 100/s queue limit, 2% deterministic missing-receipt simulation and fallback. | Large run, delivery reconciliation and durable simulator receipts. |
| 14 | SQL tests preserve revisions and tolerate reordered releases. Signed department notifications queue selection changes. | Correction of specific shift statistics, late-department proof and a delivery ledger that survives simulator restart. |
| 15 | Local HTTP checks stale attendance; unit test checks absent candidates cannot score. | Offline batch ingestion with centre signature and clock skew. |
| 16 | Ingestion stores a corrupt status, sends an operator alert event and skips scoring. | Image decoder failure injection and a failing worker integration test. |
| 17 | Projection consumer accepts envelopes v1 and v2. | Mixed-worker-version test and unknown events quarantine. |
| 18 | Local HTTP compares read results after rebuild and verifies replay digests. | At-scale restore and live rebuild without downtime or event-race gaps. |

## Known limitations

One serialised state row is intentional for the prototype. Journaling every command and storing full revisions in one outbox payload increases memory and write amplification. A production build should normalise tables, use shard-aware locks, stream revision objects, and benchmark changes under serialisable retries. The demo login only authenticates two synthetic users. Access codes and signing keys are local defaults. Replace them with identity provider sessions and rotation before other users are given access. The candidate portal supports reading the current card and result, not completing all the operator workflows visually. The simulated sheet image is a content-addressed PNG and its answer choices come from a manifest. There is no image recognition model. Signed department delivery currently represents one generic department, rather than mapping candidates to forty distinct role-specific audiences.

## AI assistance

Codex drafted the implementation, tests and documentation. Verification includes TypeScript checks, a Vite build, deterministic randomized actions, Postgres-compatible local tests, the HTTP scenario runner and a separate local worker kill-and-restart test. The status matrix distinguishes locally executed checks from unverified container and scale behavior.
