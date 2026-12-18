# ParikshaHub

A runnable take-home prototype for the fictional Saptagiri State Recruitment Board. It demonstrates the path from an eligible application through a published, versioned result. All seeded records, payments, and vendor deliveries are simulated.

## Run with Docker

~~~sh
docker compose up --build
~~~

Open [Candidate portal](http://localhost:8080). If a host port is in use, set READ_PORT, CORE_PORT or SIMULATOR_PORT before starting Compose. Their defaults are 8080, 8081 and 8082. The seed container waits for the services and creates two candidates with admit cards and a published result.

| Role | Local access |
| --- | --- |
| Candidate | demo-a / demo-a-access or demo-b / demo-b-access |
| Operator | Bearer demo-ops for /ops routes on port 8081. The read service has its own /ops routes on port 8080. |
| Simulator operator | Bearer demo-ops on port 8082. |
| Department delivery receiver | Simulator port 8082, signed request body. |

Use the stock values only on your local machine. Compose binds exposed ports to the loopback interface. There is no public deployment, per the newer invitation.

~~~sh
docker compose --profile tools run --rm suite
docker compose --profile tools run --rm suite npm run load -- 1000 20
docker compose up -d --scale cards=2 --scale scoring=2
~~~

To reproduce the HTTP journey, start a new Compose project with its own volumes and ports available. Start the stack without the default seed, then run the journey service command.

~~~sh
docker compose up -d --build core read simulator cards scoring projection notifications
docker compose run --rm seed npm run scenario -- journey demo
~~~

Use a fresh database for the same fixture. The journey exercises retry, callback deduplication, provisional and revised scoring, part upload and replay through documented interfaces. It does not exercise every fault in the brief. The solution document lists the evidence and gaps by scenario.

## Local development without Docker

Requires Node 22 or newer. From the repository root:

~~~sh
npm ci
npm run build
npm start
~~~

In a second shell:

~~~sh
npm run scenario -- journey
npm test
npm run check
npm run load -- 1000 20
node --import tsx src/restart.ts
~~~

The fallback stores its two PostgreSQL databases in PGlite and stores content-addressed files on disk. It uses an explicit local drain command to process the persisted outbox. This is a functional test path. The distributed journey was also verified with PostgreSQL, BullMQ and S3Mock. The worker kill-before-acknowledgement test runs separately in local mode. See the operations document for the read-service outage experiment.

## Documentation

- [Solution and coverage](docs/solution.md)
- [OpenAPI](docs/openapi.yaml)
- [Event and queue catalogue](docs/events.md)
- [Operations and measurements](docs/operations.md)
- [Walkthrough on Google Drive](https://drive.google.com/open?id=1GuEjbYKsEh47jyVA4IPqSjbEn59KfEIe)
- [Local walkthrough recording](docs/local-walkthrough.mp4)
- [Verified failure experiments](docs/operations.md#distributed-verification)
