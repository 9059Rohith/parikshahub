# Operations

## Verified local benchmark

Three sequential runs used the local PGlite runtime over HTTP on this Windows host. Each request fetched one synthetic candidate’s actual published result with a bearer token. This is a single-host baseline and does not estimate production capacity. At 100 concurrent requests the p95 latency exceeds two seconds. At 250 concurrent requests the 5-second client timeout produced failures.

| Requests | Concurrency | Successful req/s | p50 | p95 | p99 | Errors |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 20 | 198.7 | 78.71 ms | 248.94 ms | 539.26 ms | 0 |
| 2,500 | 100 | 105.3 | 635.92 ms | 2,136.65 ms | 2,627.21 ms | 0 |
| 4,000 | 250 | 103.8 | 1,410.99 ms | 5,927.95 ms | 6,450.30 ms | 463 |

Latency includes failed requests. The load script logged 117.4 attempted req/s during the failing run. Successful throughput is (4,000 − 463) / 34.08 seconds.

## Capacity planning

- **Admit cards:** 900,000 downloads in 48 hours averages 5.2/s. Measure the first-hour burst and PDF size before setting capacity. Put private objects behind short-lived scoped URLs and make QR verification a separate cacheable lookup with fast invalidation. Separate urgent reissue workers from batch generation when load warrants it.
- **Results:** 2 million lookups in an hour averages 556/s, before peak-minute headroom. For a planning assumption of 3× average, validate at approximately 1,667 requests/s. Load an immutable revision into isolated read replicas before committing its publication pointer at the effective time. Authenticated results must stay private at the cache. Apply public caching only to content safe for anonymous viewing.
- **Notifications:** 900,000 ÷ 100/s = 150 minutes at perfect steady throughput. A 30-minute target needs at least 500 successful deliveries/s. A 2% missing receipt rate adds about 18,000 follow-ups. Queue and throttle each provider separately, dedupe requests by logical notification ID and channel, reconcile delivery receipts, and use a separate fallback channel for unresolved deliveries.
- **Storage:** The current bottleneck is the synchronously locked JSON snapshot. A production schema should use durable rows for identities, payments, seats, batches, scoring outputs and immutable revisions. One revision job per partition avoids a single large broker payload.
- **Money and marks:** Keep provider intent, settled transaction and refund references in separately constrained tables. Audit by durable external reference. Never mutate a published score record. Project a numbered revision and record the reason.
- **Alerts:** Monitor outbox age, oldest queued job by priority, projection lag versus release time, duplicate provider event rate, card generation backlog, scan review count, result p95/p99, 5xx and request timeouts, and provider retries. Health endpoints in the prototype only indicate process readiness.

## Recovery and costs

Compose includes versioned services and local containers for PostgreSQL, Redis and object storage. PostgreSQL is canonical. Keep Redis write-ahead persistence enabled and preserve job IDs for the recovery horizon. Restore the database and object store together. Before releasing results, compare counts and replay digests, confirm the projector is current, and test reader availability with the core stopped.

The local recovery test kept the core running and killed a separate card worker after a PDF commit and before acknowledgement. A replacement completed all eight cards with one ready issue per candidate.

## Distributed verification

A fresh Compose project ran PostgreSQL 16, Redis 7 with BullMQ, the S3-compatible Adobe S3Mock 3.12.0, separate core/read/simulator processes and the four worker pools. The HTTP journey ended with two applicants, two seats, two sheets and one published revision. It exercised an interrupted two-part scan, duplicate submissions from two hubs, card reissue, revised scores and rebuilding the result projection. The demo S3 store keeps its files in a named volume across restarts.

With the published fixture in place, I stopped the core and scoring processes together and drove 1,000 authenticated result lookups from the read container at concurrency 20. All 1,000 returned a published result. Measured throughput was 415.7 requests/s, p50 was 41.07 ms, p95 was 84.22 ms and p99 was 174.42 ms. This short single-host run uses one synthetic candidate and a warmed read database. It does not establish production, cold-cache or multi-candidate performance.

Reproduce on a fresh Compose project in which the demo fixture has finished seeding:

```sh
docker compose stop core scoring
docker compose exec -T read npm run load -- 1000 20 demo-a
docker compose start core scoring
```

The benchmark exits nonzero for a request error or a missing result. This is a read-availability check. The separate card recovery experiment tests the narrower commit-before-acknowledgement failure window.

For planning only, budget for one primary PostgreSQL instance, two read replicas, durable Redis, at least two API replicas, independently scaled workers and object storage plus egress. Messaging cost is driven separately by measured volume and vendor contracts. No billable infrastructure is configured for this submission.
