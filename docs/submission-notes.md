# Algohire form preparation

The candidate details supported by the resume are saved in the Google Form. The first page still requires expected annual CTC in INR, the earliest date you can join, and whether you can work in Hyderabad five days a week. Current CTC was entered as 0 using the form’s fresher instruction. Verify the contact city and experience bracket before sending.

## Links and attachments

- Repository: the local Git project can be published after it is ready for review. The form requires a public GitHub URL.
- Deployment: enter **Not deployed** if a value is required. Algohire’s newer email waived deployment.
- Video: use a Google Drive or Loom viewing link. The local walkthrough uses actual test output and synthetic narration.
- Resume: upload the candidate’s current PDF to the form only. Keep it out of the public repository.

## Draft answers about the design

**What did you build first?** I implemented the spine of the exam process first: payment evidence, seat allocation, versioned admit cards, resumable scan ingestion, scoring and timed publication. These steps establish the facts that later stages depend on. I used a synthetic candidate journey to verify how the stages work together.

**How do retries stay safe?** The core validates commands and writes the journal entry and its outbox jobs in one PostgreSQL transaction. Stable job IDs deduplicate relay. Each admit-card task targets a specific candidate and issue number, so replaying a completed issue is a no-op. Signed verification rejects superseded issues. The local recovery test killed a worker after a PDF commit but before acknowledgement. Its replacement completed all eight cards with one ready issue per candidate.

**What are the limits and next priorities?** I verified the core locally. I would next run the recovery scenario with Redis and the S3-compatible service active, then replace the single locked JSON snapshot and benchmark the resulting storage layout. In local testing, 1,000 result requests at 20 concurrent clients completed without error. At 250 concurrent clients, 463 of 4,000 requests failed, so the reported prototype cannot claim result-day capacity.

**How was AI used?** Codex helped draft the implementation, tests, and documentation. Verification included the TypeScript check, Vite build, randomized tests, an HTTP workflow, worker recovery, and a result lookup benchmark. The solution document identifies incomplete and unverified scenarios.
