# QueueLess

A live queue and appointment system for clinics. Patients book a visit, check in with their phone and see their real place in the queue with an honest waiting time.

![Reception: queues for five doctors, waiting patients and expected arrivals](docs/screenshots/reception.png)

## The problem

An appointment time says when to arrive, not when you will be seen. Walk-ins, emergencies, late patients and long consultations change the order all day, and the people waiting are the last to know. QueueLess keeps one live queue per doctor and shows it to everyone who needs it: patients, reception, doctors and the waiting-room screen.

## Features

- **Patients:** find a doctor, book, move and cancel visits, check in with a QR code, follow a live ticket, and get in-app alerts when their turn is near or the wait changes by 10 minutes or more.
- **Reception:** walk-ins with a private tracking link, check-in, emergencies, reordering with a reason, no-shows, and visits to move when a doctor's hours change.
- **Doctors:** call, start and finish consultations, and manage weekly hours, breaks and leave.
- **Admins:** average waits, no-show rate, peak hours, doctors, staff, clinic settings and an audit log.
- **Waiting-room display:** current and upcoming tokens, never names, with an optional chime.
- **Assistant:** books, moves and cancels visits and answers clinic questions. It is rule-based, uses no AI service, handles typos and phrases like "day after tomorrow at half past 4", and always asks before changing anything.

| Patient ticket | Assistant | Waiting-room display |
| --- | --- | --- |
| <img src="docs/screenshots/ticket.png" width="220" alt="Live ticket with place in the queue and estimated wait"> | <img src="docs/screenshots/assistant.png" width="220" alt="Assistant offering appointment times"> | <img src="docs/screenshots/display.png" width="420" alt="Waiting-room screen with tokens and a check-in code"> |

| Doctor | Admin overview |
| --- | --- |
| <img src="docs/screenshots/consulting.png" width="420" alt="Doctor's screen with the current patient and waiting list"> | <img src="docs/screenshots/overview.png" width="420" alt="Average waits by day and peak hours"> |

All people and history in the screenshots are fictional. The demo day is built around the current time, so clinic hours follow whenever you start it.

## Run it

You need [Docker](https://docs.docker.com/get-docker/).

```bash
docker compose up -d --build --wait
```

Open http://localhost:8088. The first start adds a demo clinic with 60 days of fictional history. The API documentation is at http://localhost:8088/api/docs.

Every demo account uses the password `queueless-demo`:

| Role | Email |
| --- | --- |
| Patient | `patient@demo.test` |
| Reception | `reception@demo.test` |
| Doctor | `doctor@demo.test` |
| Admin | `admin@demo.test` |

Other doctors: `khan@demo.test`, `thomas@demo.test`, `desai@demo.test`, `fernandes@demo.test`. To open the display with its check-in code, log in as admin and go to **Clinic settings**.

```bash
npm run demo:reset
```

This starts a fresh demo day. To stop everything and delete its data:

```bash
docker compose down -v
```

To change the ports, copy `.env.example` to `.env`.

## Architecture

```mermaid
flowchart LR
  P[Patient phones] & S[Staff browsers] & D[Waiting-room display] -->|HTTPS and WebSocket| N[nginx]
  N --> A1[API 1]
  N --> A2[API 2]
  A1 & A2 -->|SQL transactions| DB[(PostgreSQL)]
  DB -.->|NOTIFY: queue changed| A1 & A2
```

- **One codebase, two identical API servers.** `server/src/modules` is split by feature, each with routes, business rules and SQL.
- **The database enforces the important rules:** no overlapping visits for a doctor, one patient in the room, unique tokens, and an audit log that cannot be edited.
- **Live updates cross servers through PostgreSQL.** Messages only say what changed. Browsers reload through the API, so permissions are checked in one place.

Built with React, TypeScript, Tailwind, Fastify, PostgreSQL and Docker. [docs/DECISIONS.md](docs/DECISIONS.md) explains each choice and what was rejected, including Redis, caching and microservices.

## Measured results

### Load

`npm run test:load` goes through nginx to both API servers and the real database.

Machine: Apple M5, 10 cores, 16 GB, macOS. Load generator and servers on the same machine, with two unrelated containers also running.

| API traffic, with 200 live connections open | Throughput | Median | 97.5% | 99% | Failed |
| --- | --- | --- | --- | --- | --- |
| Steady, 150 requests/s offered | 150 requests/s | 8 ms | 34 ms | 41 ms | 0 of 3000 |
| Full speed, 40 connections | 2298 requests/s | 13 ms | 40 ms | 44 ms | 0 of 34465 |

| Live updates | Result |
| --- | --- |
| Deliveries measured | 3000 (missed: 0) |
| Save to message received, median | 23 ms |
| Save to message received, 99% | 113 ms |
| Connections still open at the end | 200 of 200 (dropped: 0) |

100 simultaneous booking requests for one slot: 1 booked, 99 refused, 0 other.

Stopping one API server during steady reads and writes caused 0 failed requests out of 2,442.

### Waiting-time accuracy

`npm run eval:waits` replays simulated clinic days and shows the engine only what a clinic would know at check-in. The rule of thumb is people ahead times slot length. These are simulated days, not real patients.

| Scenario | Predictions | Mean error | Rule of thumb | Within 10 min | Inside shown range |
| --- | --- | --- | --- | --- | --- |
| Typical day | 1699 | 6.2 min | 9.5 min | 82% | 79% |
| Busy, many walk-ins | 2901 | 8.0 min | 10.9 min | 74% | 77% |
| Slow doctor, overruns every slot | 2017 | 11.1 min | 14.4 min | 61% | 73% |
| Very variable consultations | 1670 | 9.0 min | 11.2 min | 71% | 75% |
| Many no-shows | 1362 | 5.9 min | 9.1 min | 82% | 81% |
| New doctor, no history | 1728 | 6.5 min | 9.1 min | 80% | 81% |

## Development and tests

You need Node 24 (`nvm use`) and the running Docker stack, because the tests use its real PostgreSQL. Each integration test file gets its own temporary database.

```bash
npm ci
```

```bash
npm run check
```

That runs lint, type checks, the build, and 341 unit and integration tests. The browser tests cover every role, live updates across separate sessions, and accessibility on every page:

```bash
npm run test:e2e:install
```

```bash
npm run test:e2e
```

The browser and load tests start their own copy of the app, with its own database, on ports 8089 and 5435. They never touch the demo data, and refuse to run against a database that is not marked for testing. Browser tests need at least an hour left in the clinic's day (India time), because they book visits for today.

```bash
npm run test:load
```

The test copy is stopped afterwards but kept, so its logs can be read. To delete it:

```bash
docker compose -p queueless-test down -v
```

For development with live reload, stop the Docker app but keep the database, then open http://localhost:5173:

```bash
docker compose stop web api1 api2 && npm run dev
```

## More

- [Decisions](docs/DECISIONS.md)
- [Deployment](docs/DEPLOYMENT.md)
- [Interview guide](docs/INTERVIEW_GUIDE.md)
- [Progress and known issues](docs/PROGRESS.md)

[MIT licence](LICENSE)
