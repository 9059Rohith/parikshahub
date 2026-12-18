# Events and queues

The core stores one journal row per command (id, kind, version, trace, UTC milliseconds, and validated JSON data). The command also writes any jobs to the outbox. No job is relayed until its transaction commits. The Redis job ID equals outbox ID, making re-relay safe while BullMQ retains job history. Failed jobs stay in BullMQ's failed set for inspection. The local runner drains the same outbox directly.

| Queue | Job ID pattern | Version 1 payload in addition to version and trace | Producer → consumer |
| --- | --- | --- | --- |
| cards | card-{candidate}-{cardVersion} | candidate, cardVersion, seat, photo | Core → card worker → core PDF writer |
| score | score-{candidate}-{key}-{attendanceSeq} | candidate, key | Core → scoring worker → core scoring handler |
| projection | publish-{revision} | revision, at, reason, results | Core → projection worker → read API |
| notifications | result-{revision}-{candidate} | type=result, candidate, revision, notBefore | Core → delivery worker → simulator |
| notifications | department-{revision} | type=department, revision, reason, changes, notBefore | Core → delivery worker → simulator |
| notifications | move-{candidate}-{version} | type=rerouted, candidate | Core → delivery worker → simulator |
| notifications | corrupt-{candidate} | type=operator-alert, candidate | Core → delivery worker → operator logs |

Card generation has priority 1 for reissues and priority 10 for normal jobs. The projection priority is 1. Notification work has a 100 jobs/second BullMQ limiter. Ordinary job exceptions retry up to eight attempts with exponential backoff. Notification retry is every 15 minutes for up to 120 attempts. Failed jobs remain inspectable. Provider requests use stable correlation IDs and must be idempotent on the receiver. The demo receiver remembers them for the life of its process.

Use distinct envelopeVersion and domainVersion in production. This prototype uses the common version field for the envelope and a card issue number that travels in the card job. The worker reads the issue number from cardVersion. A projection v2 is accepted with the same release structure nested in release. Notification requests use the documented simulator payload.

The simulator verifies x-signature as hex HMAC-SHA256 of the exact UTF-8 JSON body using the shared key. A real department should verify the bytes before decoding, compare signatures in constant time, scope keys per receiver, reject stale/replayed request IDs and return success only after writing an idempotency receipt.
