# Walkthrough for the take-home

Keep the finished recording under three minutes. Record a new run on Compose after the kill and restart behavior has been tested. The local proof below does not establish worker recovery.

- **0:00–0:30** — Open the solution diagram. Show the core journal and its outbox, the independent queues, and the separate results read database.
- **0:30–1:20** — Run the seeded journey on a clean stack. Follow demo-a through a pending gateway response and repeated success, seat allocation and admit card, the resumed scan upload, and the final key. Show the timed result and its key/version fields.
- **1:20–2:35** — Pause live scoring or card generation after some jobs finish. Kill that worker, start another, show retry or stalled-job recovery, then run the invariant and replay checks. If recovery fails, state the failure accurately.
- **2:35–2:55** — Show the measured lookup table and explain what the benchmark covers. Mention the single JSON state row and the SMS delivery math.
