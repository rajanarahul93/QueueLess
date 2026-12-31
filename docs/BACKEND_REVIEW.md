# Backend review

I read every backend file, migration, query and config, then tried to make each suspected fault happen. "Evidence" says what I saw. Faults I could not trigger are marked as read in the code only. Line numbers refer to commit `d3a6e7a`, before any fix.

Test data for the timings: 124,396 appointments, 100,909 queue entries, 1,000,000 audit rows, 300,000 notifications, 30,188 users (`scripts/seed-volume.sql`). Outcomes are in [the table at the end](#outcomes).

## High

### H1. Every request fails after an update replaces the API containers
- **Where:** `web/nginx.conf:2-7`
- **How it fails:** nginx looks up `api1` and `api2` once, when it starts. `docker compose up -d --build`, the documented update command, replaces the API containers. If the web image did not change, nginx keeps the old addresses.
- **Evidence:** replaced both API containers so their addresses moved from `.3` and `.4` to `.6` and `.7`. The next four requests all returned 502, although both servers were healthy.
- **Fix:** let nginx look the names up again (`resolve`, built into nginx since 1.27.3).

### H2. A schedule change that affects about 200 patients can never be saved
- **Where:** `server/src/modules/notifications/service.ts:37`, `server/src/core/events.ts:15`
- **How it fails:** all affected user IDs go into one `NOTIFY` message. PostgreSQL limits a message to 8,000 bytes, about 200 IDs. The whole change rolls back.
- **Evidence:** a doctor with 220 future bookings removed their weekly hours and confirmed. Result: 500 every time.
- **Fix:** split the IDs over several messages.

### H3. On a busy day, some booked patients disappear from reception
- **Where:** `server/src/modules/appointments/repo.ts:50`, used by `queue/service.ts:390`
- **How it fails:** every appointment list stops at 200 rows, including the clinic-wide list of patients expected today. Later patients cannot be found or checked in, and wait estimates ignore them.
- **Evidence:** 8 doctors with 240 bookings showed 200. The day list has the same limit.
- **Fix:** a day is already limited by doctors and slots, so give day lists a far higher ceiling.

### H4. Deactivating a doctor hides patients who are already waiting
- **Where:** `server/src/modules/accounts/service.ts:63-76`
- **How it fails:** the check covers future bookings only, not today's queue. Queue screens list active doctors, so waiting patients vanish and nobody can call them or move them.
- **Evidence:** added a walk-in, deactivated the doctor (200). The patient no longer appeared at reception.
- **Fix:** refuse while the doctor has an open queue, and refuse to add anyone to an inactive doctor's queue.

### H5. Queue reads sort the clinic's whole history
- **Where:** `server/src/modules/estimates/service.ts:24-29`
- **How it fails:** if any doctor has fewer than 40 consultations, each queue read averages the clinic's latest 200, and no index supports that order. One new doctor slows every queue screen. For that doctor it also runs inside the queue lock.
- **Evidence:** `EXPLAIN`: parallel scan of 100,696 rows and 2,880 buffers, 18-34 ms alone and 85 ms under load. It was the most expensive query overall. `GET /api/queues`: p50 381 ms, 23 requests/s.
- **Fix:** a partial index on `finished_at`.

### H6. The public doctor list and the chatbot block the server for 250 ms
- **Where:** `server/src/modules/doctors/slots.ts:55-70`, `doctors/service.ts:33-49`
- **How it fails:** each slot is compared with every booking in the next 30 days. The work is JavaScript, so it holds up all other requests on that server. Anyone can call it without logging in.
- **Evidence:** `GET /api/doctors`: p50 251 ms at 37 requests/s, with 6 ms in the database. A chat message calls the same code: 329 ms.
- **Fix:** compare each slot only with that day's bookings.

## Medium

### M1. Input the database cannot store returns 500
- **Where:** `server/src/core/errors.ts:32`
- **Evidence:** all six returned 500: a NUL character in a name, the same in a patient search, booking in year 9999 or year 0, a day list for year 0, and slots from 9999-12-31.
- **Fix:** answer 400 for PostgreSQL's "bad data" codes in the one place that translates database errors.

### M2. A database outage is reported as a fault in the request
- **Where:** `server/src/app.ts:135-138`
- **How it fails:** requests get 500 while PostgreSQL is down. The web app retries 502, 503 and 504 with the same Idempotency-Key, but not 500, so a short restart reaches the user as an error.
- **Evidence:** stopped PostgreSQL. `/health/ready` correctly gave 503, other requests gave 500.
- **Fix:** 503 for lost connections.

### M3. A silently dead listening connection is never noticed
- **Where:** `server/src/realtime/bus.ts:20-47`
- **How it fails:** the listener only waits. If the network drops the connection without closing it, live updates from that server stop until the system's own check, typically two hours.
- **Evidence:** cut the connection in the middle without closing it. No reconnection and no resync.
- **Fix:** ask the connection for an answer regularly, and reconnect if none comes.

### M4. Personal data and private links can reach the logs
- **Where:** `server/src/app.ts:60-64`, `web/nginx.conf:35`
- **How it fails:** patient searches are in the address (`?q=name`), which the API logs. When an API is unreachable nginx logs the full address, including walk-in tracking links, which work like passwords. PostgreSQL errors can also carry the failing row.
- **Evidence:** found the search text in the API log, and a tracking token and search text in the nginx error log.
- **Fix:** hide the search text and row details, and keep those addresses out of nginx's error log.

### M5. No limit on guessing the current password
- **Where:** `server/src/modules/auth/routes.ts:83-106`
- **How it fails:** someone at an unlocked staff computer can keep trying passwords through the change-password form. The login limit does not apply.
- **Evidence:** 30 wrong attempts in a row, none refused.
- **Fix:** the same limit as login, per account.

### M6. A login can survive a password change
- **Where:** `server/src/modules/auth/service.ts:59-75`
- **How it fails:** login checks the password, then saves the session. If the password changes in between, all sessions are deleted and then this one is added with the old password.
- **Evidence:** logins timed to overlap a password change left a working session in 5 of 10 rounds.
- **Fix:** save the session only if the password is still the one that was checked.

### M7. The overnight job can overwrite a visit finished at that moment
- **Where:** `server/src/modules/queue/service.ts:366-377`
- **How it fails:** it reads the visit, then waits for the queue lock, then writes using what it read before waiting.
- **Evidence:** finished a visit at 18:20 while the job waited. It was rewritten as closed automatically with a different time, which also removes it from the statistics.
- **Fix:** take the lock, then read.

### M8. Changing the clinic's timezone breaks existing bookings
- **Where:** `server/src/modules/settings/service.ts:32`
- **How it fails:** each booking stores its clinic date. After a timezone change that date can be wrong, so the patient is refused at check-in or marked as missed a day early.
- **Evidence:** moved from Kolkata to New York. A booking kept 6 January although it was now on 5 January.
- **Fix:** refuse the change while there are open visits.

### M9. Two admin edits of the same doctor can deadlock
- **Where:** `server/src/modules/accounts/service.ts:65-66`, `doctors/service.ts:116-117`
- **How it fails:** one path locks the account then the doctor, the other the reverse.
- **Evidence:** sent both at once. The first round returned a 500.
- **Fix:** one order everywhere.

### M10. Repeating a successful check-in can say it failed
- **Where:** `server/src/modules/queue/routes.ts:72`
- **How it fails:** the QR code is checked before the Idempotency-Key. If the answer was lost and the code has since expired, the retry says "expired" to a patient who is already in the queue.
- **Evidence:** 200, then 422 `code_expired` for the same key 11 minutes later.
- **Fix:** check the code inside the idempotent operation.

### M11. One chat question runs 150 queries
- **Where:** `server/src/modules/chat/service.ts` (`answerDoctors`)
- **How it fails:** it loads the calendar separately for every doctor, inside one transaction that holds a connection.
- **Evidence:** "Which doctors are free tomorrow?" with 25 doctors: 150 queries, 29 requests/s.
- **Fix:** load all calendars at once.

### M12. Logs and notifications grow without limit
- **Where:** `docker-compose.yml`, `server/src/jobs/maintenance.ts:61-69`
- **How it fails:** Docker keeps every log line until the disk is full. Notifications, which describe visits, are never deleted. Sessions, idempotency keys, chat state and rate limits are cleaned every minute. The audit log must grow: 1 million rows take 298 MB.
- **Evidence:** the containers have no log limit. 300,000 notifications take 96 MB.
- **Fix:** limit log size, delete old notifications.

### M13. Patient search reads every account
- **Where:** `server/src/modules/accounts/service.ts:11-16`
- **Evidence:** sequential scan of 30,188 users, 22-40 ms, 227 requests/s. It runs as reception types.
- **Fix:** a trigram index.

## Low

| # | Where | Finding and evidence | Proposed fix |
| --- | --- | --- | --- |
| L1 | `queue/routes.ts:106` | A tracking link is issued for a queue entry that does not exist (200). | 404 |
| L2 | `doctors/service.ts:277` | One-off hours inside the hour skipped by daylight saving return 500. Not possible in India. | Clear message |
| L3 | `jobs/maintenance.ts:45` | Looking for visits left open scans all queue history every minute, on both servers (102,057 rows, 7 ms). | Partial index |
| L4 | `appointments/repo.ts:55` | "Needs rescheduling" reads all 17,559 future bookings to find none (16 ms cold). | Partial index |
| L5 | `queue/service.ts:390` | One doctor's queue loads every doctor's expected patients. | Filter by doctor |
| L6 | `db/pool.ts` | If a server freezes inside a transaction, its locks stay. Read in the code. | Idle-in-transaction timeout |
| L7 | `main.ts:16` | Shutdown waits for background work before it stops taking requests, inside the same 10 seconds. Read in the code. | Do both together |
| L8 | `realtime/bus.ts:51` | Stopping during a reconnect leaves the new connection open. Read in the code. | Close it |
| L9 | `web/nginx.conf` | nginx's own errors (413, 429, 502, 504) are HTML, not the API's JSON format. Seen while the API was down. | JSON error pages |
| L10 | `001_accounts.sql:84` | `audit_entity_idx` has never been used by the app and is 84 of the audit log's 106 MB of indexes. | Measure without it |
| L11 | `001_accounts.sql:67` | `idempotency_keys.status_code` is written but never read. | Leave |

## Checked and sound

- **Transactions and locks:** double booking is refused by the database itself. Queue changes take one lock per doctor per day and read again under it. Booking always locks patient, then doctor.
- **Permissions:** a test calls every route as a guest. Records belonging to someone else look the same as missing ones. Doctors can change only their own queue and schedule.
- **Sessions and CSRF:** random 256-bit tokens, stored as hashes, in HttpOnly SameSite cookies. Writes and WebSocket upgrades from another origin are refused. Logout and deactivation end sessions at once.
- **Rate limits behind the proxy:** nginx overwrites `X-Forwarded-For`, and trusts Caddy's only in the production setup.
- **Pool size:** two servers use at most 22 of PostgreSQL's 100 connections, which leaves room for a second pair during an update.
- **Background jobs on two servers:** cleanup takes an advisory lock. The estimate check can run on both, but the queue lock and unique notification keys make that harmless.
- **WebSockets:** checked every 25 seconds, dropped when dead or too slow. Messages contain no patient data, so an open socket after logout reveals nothing.
- **Session, notification, visit and audit page queries:** all use an index, 0.3 to 0.7 ms at this volume.

## Outcomes

| Finding | Outcome |
| --- | --- |
| H1 to H6 | Fixed. H1 is checked by `npm run test:failure`, which replaces both servers and gives their old addresses to something else. |
| M1 to M13 | Fixed. M2 is checked by restarting PostgreSQL under load. |
| L1 to L9 | Fixed. L6, L7 and L8 were found by reading and have no test that fails without them. |
| L10 | Deferred. The index costs 84 MB per million rows and slows nothing measured, and it is what a "history of this visit" page would need. I did not measure the app without it. |
| L11 | Rejected. Removing an unused column gains nothing worth a migration. |

`server/test/integration/reliability.test.ts` has 16 tests for these faults. 15 fail on the old code. The other checks that the faster doctor list still finds a free slot after a full first week.

### Before and after

Two runs before and two after, 10 connections, on an Apple M5 (10 cores, 16 GB) that also ran the servers and other programs. The second "after" run was on a visibly busier machine: even unchanged endpoints ran at about half speed, so its figures understate the gain.

| Endpoint | Median before | Median after | 95% before | 95% after | Requests/s before | Requests/s after |
| --- | --- | --- | --- | --- | --- | --- |
| Reception queues, all doctors | 381 to 428 ms | 51 to 97 ms | 696 to 897 ms | 80 to 166 ms | 20 to 23 | 94 to 182 |
| Waiting-room display | 320 to 360 ms | 38 to 58 ms | 484 to 542 ms | 55 to 94 ms | 25 to 29 | 160 to 251 |
| Queue of a new doctor | 141 to 161 ms | 6 to 11 ms | 309 to 337 ms | 9 to 20 ms | 56 to 60 | 775 to 1522 |
| Doctor list with next free slot | 251 to 255 ms | 52 to 79 ms | 422 to 497 ms | 82 to 126 ms | 35 to 37 | 115 to 185 |
| Chatbot, "who is free tomorrow" | 329 to 353 ms | 86 to 124 ms | 527 to 570 ms | 125 to 183 ms | 27 to 29 | 77 to 107 |
| Patient search | 41 ms | 4 to 5 ms | 63 to 66 ms | 7 to 12 ms | 227 | 1616 to 2740 |
| Slots, 14 days | 49 to 52 ms | 17 to 32 ms | 66 to 73 ms | 23 to 62 ms | 188 to 198 | 258 to 563 |
| All reads mixed | 55 to 65 ms | 35 to 38 ms | 306 to 331 ms | 123 to 124 ms | 102 to 106 | 212 to 221 |

No other endpoint changed clearly. The day list (`GET /api/appointments?date`) is slower, 16 ms to 27-48 ms, because it now returns the whole day instead of stopping at 200 patients. Analytics for 30 days still takes 98-194 ms, which is fine for a page only an admin opens. Booking and walk-ins are unchanged within noise.

The load test at full speed, old and new code in turn three times on the busy machine: 374-696 against 441-678 requests/s, so no difference.

**Memory over 10 minutes at 50 requests/s:** flat. Before: 344-374 MiB per server. After: at most 337 MiB, 0 of 28,181 requests failed. One server's reading fell to about 75 MiB once before and twice after. In the later run its log shows one start, no errors and no restart, so it did not crash. The likely cause is Node returning unused memory.

### Failures under load

| Failure, while people were booking | Requests | Retried by the app | Error shown to a user |
| --- | --- | --- | --- |
| One API server killed | 778 | 16 | 0 |
| Killed server started again | 832 | 0 | 0 |
| PostgreSQL restarted | 653 | 15 | 0 |
| Every live connection dropped | 762 | 14 | 0 |
| Both API servers replaced, with new addresses | 792 | 0 | 0 |

631 bookings and 252 walk-ins were confirmed. None were lost, saved twice or double booked. 100 of 100 live connections reconnected and heard the next change. In an earlier run on an overloaded machine, 16 requests failed all three quick retries and needed a second press. Nothing was lost then either.

When a server is killed, requests waiting for it at that moment can get a 504. The web app repeats them with the same Idempotency-Key. Other clients must do the same.

### Considered and rejected

- **`npm audit` warnings about `glob`** (through `@fastify/static` and the API documentation page): not reachable. The package calls it once at startup with a fixed pattern on a fixed folder, never with user input. The suggested fix downgrades the documentation package, and the newest `@fastify/static` still uses this version.
- **Locking an account after wrong passwords from an attacker:** the login limit can lock out a real user for 15 minutes. Without it, guessing is unlimited.
- **Two admins switching each other off at the same instant:** needs both to act together, and `create-admin-cli.ts` recovers it.
- **A consultation that crosses midnight:** closed by the overnight job. The clinic would have to be open at midnight.
- **Last save wins on the settings page:** one or two admins, and every change is in the audit log.
- **A limit on live connections per address:** the whole clinic shares one address. nginx allows about 500 open screens (1,024 connections, two per screen). Raise `worker_connections` beyond that.
- **Public API documentation:** it lists routes, not data, and every route checks permissions.
- **`TRUNCATE` is not blocked on the audit log:** the demo reset uses it. The app never does.
- **Redis, queues or another service:** nothing measured needs one.
