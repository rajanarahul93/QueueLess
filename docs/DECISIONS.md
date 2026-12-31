# Decisions

Each entry gives the choice, the reason and what was rejected.

## Architecture

### Modular monolith with two identical API instances
One Node.js codebase split by feature under `server/src/modules`. Each module separates HTTP routes, business rules (`service.ts`) and SQL. Two copies run behind nginx.
- **Why:** booking, queue, notifications and audit must change in one database transaction. A monolith makes that a normal transaction.
- **Rejected:** microservices. One clinic has no team or scaling boundary that would repay network calls and distributed transactions.

### Fastify
- **Why:** schema validation, structured logs and OpenAPI generation share one definition per endpoint.
- **Rejected:** Express, which needs a separate library for each of those.

### Kysely and plain SQL migrations
- **Why:** queries are type-checked, while locks, exclusion constraints and partial indexes stay visible as SQL.
- **Rejected:** Prisma, because it cannot express exclusion constraints in its schema and hides row locking behind raw queries.

### Node 24 runs the TypeScript directly
Node strips types at load time, so the server has no build step. `tsc` still checks types in CI.
- **Rejected:** a compiled `dist` folder, which adds a step and source maps for no gain here.

### Our own small migration runner
About 50 lines: ordered SQL files, one transaction each, a checksum to catch edited files, and an advisory lock so instances cannot race.
- **Rejected:** a migration library, as each would be another dependency for the same behaviour.

## Accounts and security

### Server-side sessions, not JWTs
A random 256-bit token sits in an HttpOnly, SameSite=Lax cookie. PostgreSQL stores only its SHA-256 hash.
- **Why:** logging out, resetting a password or deactivating staff ends access immediately.
- **Trade-off:** one indexed lookup per request.
- **Rejected:** JWTs, which stay valid until they expire unless you add the same lookup back.

### Argon2id from Node's own crypto module
19 MiB, 2 passes, 1 lane, which is the OWASP minimum. The parameters are stored with each hash so they can be raised later.
- **Rejected:** a native add-on package, because Node 24 includes Argon2.

### CSRF: SameSite=Lax plus an Origin check
Every write and WebSocket upgrade must come from the same host.
- **Rejected:** CSRF tokens, which protect against the same attack with more moving parts.

### Rate limits in two layers
Login, sign-up and reset attempts use counters in PostgreSQL, so both instances share them. nginx adds a high per-address ceiling.
- **Why:** everyone on the clinic Wi-Fi shares one address, so strict per-address limits would lock out real patients. The strict login limit is per account.
- **Rejected:** in-memory counters, which would double the limit with two instances.

### Password reset without email
An admin issues a one-time link that lasts 24 hours. The token is in the URL fragment, which is never sent to servers or written to access logs.
- **Trade-off:** patients must contact the clinic. Email would need a paid or external service.

### Idempotent writes
The client sends one `Idempotency-Key` per user action and reuses it on retries. The key, the change and the stored response commit in the same transaction.
- **Why:** if the network drops after a booking commits, the retry returns that booking.
- **Rejected:** storing the key separately, which leaves a gap where a crash loses either the key or the change. Responses containing one-time links are not stored.

### Append-only audit log
Entries are written in the same transaction as the change. A database trigger rejects updates and deletes.

## Booking

### Double booking is stopped by the database
A PostgreSQL exclusion constraint refuses any two active appointments for one doctor whose times overlap. A second one stops a patient being in two places at once, and a partial unique index limits a patient to one visit per doctor per day.
- **Why:** application checks can race, but a constraint cannot.
- **Rejected:** a unique index on `(doctor_id, start_at)`. It misses partial overlaps, for example after a doctor changes slot length.

### Bookings also lock the doctor row
Each booking locks the patient, then the doctor, always in that order.
- **Why:** racing inserts against an exclusion constraint can deadlock and return an unhelpful error. Taking turns gives every loser a clear "slot taken" message, and stops a break being added while a slot under it is booked.
- **Trade-off:** bookings for one doctor run one at a time. Each takes milliseconds.
- **Rejected:** serializable isolation, which would need retry logic around every transaction.

### Slots are calculated, not stored
Free slots come from weekly hours, one-off changes and existing bookings.
- **Rejected:** a table of pre-generated slots, which must be rebuilt whenever hours change.

### Weekly hours use wall-clock time, everything else uses UTC
"Every Monday at 9 am" is stored as minutes after midnight and converted using the clinic's timezone. Tests cover a daylight-saving change even though India has none.

### Schedule changes never cancel a visit silently
A break over existing bookings is refused with a list of affected patients. If the doctor confirms, those visits stay booked, are flagged for reception, and the patient can move them even after the usual cutoff.

## Queue

### One ordered list, one sort key
Emergencies come first, then everyone else by effective time. A booked patient who checks in within the grace period keeps their slot time. Later arrivals and walk-ins use their arrival time. The rule lives in one pure function used by the API, the tests, the demo data and the simulator.
- **Only checked-in patients can be called.** Checking in is what creates a queue entry, so there is nothing else to call.
- **A booked patient who arrives early can be called before their slot** if nobody with an earlier effective time is waiting, so the doctor is not left idle.

### Moving a patient reuses the existing times
A manual move hands the same set of times out again in the new order.
- **Why:** later arrivals still merge correctly, and there is no second "rank" to keep in step.
- **Rejected:** integer positions, which need every row renumbered and do not mix with arrival times. Midpoints between neighbours run out of precision.

### One lock per doctor per day
Every queue change locks that day's row first, then increases its version.
- **Why:** double clicks, two receptionists or a call during a reorder all take turns. The same row hands out token numbers without gaps.
- A partial unique index also allows only one called or in-room patient per doctor.

### Two linked state machines
Appointments and queue entries have separate explicit transition tables, and one function per table is allowed to change a status. Both change in one transaction, together with the audit entry.
- **Rejected:** a single status field. Walk-ins have no appointment, and a booking has no queue state until check-in.

### QR check-in uses a signed, rotating code
The code is an HMAC of the current five-minute window, so it needs no storage and works across instances. The current and previous codes are accepted.
- **Limitation:** someone in the clinic could send the code to a friend, who would have five to ten minutes to use it.

### Walk-ins track their place through a signed link
The link contains the entry ID and an HMAC signature, so it cannot be guessed and nothing extra is stored.

## Live updates

### PostgreSQL LISTEN/NOTIFY, not Redis
Each API instance holds one listening connection. A notification sent inside a transaction is delivered to every instance only if it commits.
- **Why:** it solves the cross-instance problem with no extra service, and a rolled-back change can never be announced. A Redis publish after commit can be lost if the process stops in between.
- **When I would add Redis:** many clinics producing thousands of events a second, because NOTIFY takes a global lock at commit; a transaction-pooling proxy such as PgBouncer, which breaks LISTEN; or session lookups becoming a measured share of database load.

### Messages say "this changed", never what it changed to
Browsers reload through the normal API after a message.
- **Why:** permissions are checked in one place, no patient data travels over the socket, and recovering from a missed message is the same as handling a normal one.
- **Trade-off:** more requests than pushing data. A random delay of up to 200 ms spreads them out.

### Recovering from missed messages
NOTIFY keeps no history. After a browser reconnects it reloads everything on screen. If an instance loses its listening connection, it tells all its browsers to resync. Screens also poll every 30 seconds, or every 10 while disconnected.

## Wait-time estimates

### Plain statistics over a doctor's recent consultations
The engine takes a doctor's last 40 consultations, caps extreme ones at three times the median, and halves their influence every 15 consultations. With little data it leans on the clinic average, and with none on the doctor's slot length. It then walks the queue in order, adding the rest of the running consultation, changeover time, breaks, and booked patients who are due first, weighted by the chance they arrive.
- **Why:** every number can be explained to a patient or a doctor, and it works from the first day.
- **Rejected:** a trained model, which needs far more data than one clinic has. "People ahead times slot length", which is the baseline below.

### Shown as a range
Patients see "20-30 min", widening further down the queue, because a single number promises more than the data supports.

### Measured error
From `npm run eval:waits`, on simulated clinic days with a fixed random seed. The engine sees only what the clinic would know at check-in.

| Scenario | Predictions | Mean error | Rule of thumb | Bias | Within 10 min | Inside shown range |
| --- | --- | --- | --- | --- | --- | --- |
| Typical day | 1699 | 6.2 min | 9.5 min | -0.8 min | 82% | 79% |
| Busy, many walk-ins | 2901 | 8.0 min | 10.9 min | -2.0 min | 74% | 77% |
| Slow doctor, overruns every slot | 2017 | 11.1 min | 14.4 min | -3.4 min | 61% | 73% |
| Very variable consultations | 1670 | 9.0 min | 11.2 min | -2.3 min | 71% | 75% |
| Many no-shows | 1362 | 5.9 min | 9.1 min | -0.7 min | 82% | 81% |
| New doctor, no history | 1728 | 6.5 min | 9.1 min | 0.2 min | 80% | 81% |

- **Limitations:** these are simulated days, not real patients, and I chose both the simulator's assumptions and the engine's constants. The engine is slightly optimistic (negative bias), most of all for doctors who overrun, because it does not predict future walk-ins or emergencies. The displayed range was designed for 80% and holds 73% to 81%.

## Notifications

### Sent inside the queue change that causes them
Each queue change recalculates estimates and saves any notifications in the same transaction. A unique key per event makes repeats harmless.
- **Why:** a patient cannot be told about a change that was rolled back, and two instances cannot tell them twice.

### Background work uses a timer and PostgreSQL locks
Once a minute an instance rechecks estimates, closes visits left open on earlier days and deletes expired rows.
- **Rejected:** a job queue. Every task is safe to repeat and nothing needs retry history.

## Chatbot

### Rules and word scores, no AI service
Each message is corrected for typos, scored against word lists for every intent, and searched for doctors, dates and times.
- **Why:** it is free, private, instant and predictable, and any wrong answer can be traced to a rule and fixed with a test.
- **Trade-off:** it only understands its own subject and phrasings close to the ones it knows. When unsure it offers buttons instead of guessing.
- **Typo correction is cautious.** The first letter must match, short words need an exact match, and a list of real words is never corrected, so "I want" does not become "I wait".

### The next step is calculated, not stored
The conversation keeps only what is known (flow, visit, doctor, day, time). One pure function works out what to ask next, so the step cannot disagree with the data, and patients can give details in any order or all at once.

### Changes go through the same services as the website
The chatbot has no booking logic of its own, so permissions, limits and the double-booking constraint all apply. Every change needs a yes to a question showing the full date. A row lock on the conversation makes a repeated "yes" harmless, and a savepoint lets the conversation continue after a failed change.

### Urgent symptoms are checked first
Before anything else, a message that may describe an emergency gets the emergency number, and any pending change is dropped. The word list prefers false alarms to missed ones, but it is a word list and cannot recognise every emergency.

### Suicide and self-harm get their own reply
A short, calm message gives the emergency number for immediate danger and Tele-MANAS (14416), India's free mental health line. Both numbers are clinic settings, and only phone numbers are accepted.
- **Why:** the general emergency reply is cold and offers nobody to talk to. This one is not shown in the red alarm style.
- **Limit:** like the emergency check, it is a word list and will miss some messages.

### What is kept
Only the conversation's current details, for 30 minutes. Typed text is never stored or logged.

## Analytics and waiting-room display

### Figures are calculated on request
The overview runs five indexed queries over the chosen period.
- **Rejected:** summary tables and nightly jobs. They add a second copy of the truth, and one clinic's data does not need them. Several clinics or years of history would.
- **Definitions:** a wait runs from check-in to being called. The no-show rate counts only visits with a known outcome. Visits closed by the system overnight are left out of every duration.

### The display shows tokens only
Names never leave the server for this page, so no change to the screen can reveal them.

### The check-in code needs the clinic's own link
Anyone can open the board, but the check-in code is included only when the page sends the display key. The key sits after the `#` in the link, so it does not appear in server logs. An admin can replace it.
- **Rejected:** a login on the television, which would leave a staff session open in a public room.

## Scaling choices

### No cache
Pages read from PostgreSQL every time.
- **Why:** the load test handled mixed traffic far beyond one clinic's needs with no failures (figures in the README). A stale queue is worse than a slightly slower one.
- **When I would add one:** if the public board were read by thousands of screens. It is the same for everyone, so a one-second cache in nginx would be enough.

### Connection pool of 10 per API server
Each server also holds one extra connection for live updates. That leaves room for several more servers under PostgreSQL's default limit of 100.

### Two API servers behind nginx
One would handle the load. Two show that nothing depends on a single server's memory, and let one stop or update without failed requests. New connections go to the server with the fewest, because WebSockets stay open for a long time.

### Production adds HTTPS in front
Caddy handles certificates. nginx accepts the visitor's address from the proxy only in the production configuration. Otherwise a visitor could fake their address and avoid the rate limits.

## Testing

### Browser and load tests have their own stack
`scripts/test-stack.ts` starts a separate Compose project with its own ports, volume and a database named `queueless_test`. The app reports that mark on `/health/ready`, and the tests stop if it is missing.
- **Why:** they once shared the demo database, so a test run ended demo sessions and left test records on the waiting-room screen.
- **Rejected:** cleaning up after each test, which still disturbs the demo while tests run and fails if a run is interrupted.

## Backend review

The findings and evidence are in [BACKEND_REVIEW.md](BACKEND_REVIEW.md). These are the choices that had a real alternative.

### A form sends once per attempt
The shared form hook refuses a repeat before React redraws, and keeps one Idempotency-Key until the form succeeds or its contents change.
- **Why:** a disabled button arrives too late for clicks in the same instant, and a retry after a lost answer must not add a second patient.
- **Rejected:** a guard on each button, which is easy to forget on the next form.

### A doctor with waiting patients cannot be switched off
- **Rejected:** moving the patients to another doctor automatically. Reception should decide that with the patient.

### The timezone cannot change while visits are open
- **Why:** each visit is stored under its clinic date, and the working hours it was booked in would move too.
- **Rejected:** recalculating the dates. Two visits could land on the same day and break the one-visit rule.

### Database outages answer 503, not 500
- **Why:** the web app retries 503 with the same Idempotency-Key, so a short restart is usually invisible. If the answer to a saved change was lost, the retry returns the saved result.

### The listener asks for an answer every 15 seconds
It repeats `LISTEN`, which changes nothing if all is well.
- **Rejected:** TCP keepalive alone. Its default first check is after two hours, and shorter values depend on the operating system.

### Notifications are kept for 90 days, the audit log for ever
- **Why:** notifications describe visits and the app shows only the latest 30. The audit log is the clinic's record of who did what.
- **Rejected:** partitioning the audit log by month. At 1 million rows its page still loads through the primary key in under 1 ms. Consider it at tens of millions of rows, or when a retention rule requires deleting old months.

### PostgreSQL's trigram index for patient search
- **Rejected:** a search engine, which would be another service holding patient names.

## User interface

### The queue is drawn as a line
Every screen shows the same picture: the doctor's door at the front, and a stop for each person waiting. The home page and reception show it sideways, and the ticket, reception and doctor's lists show it top to bottom.
- **Why:** length and place are clear before anyone reads a number, and movement has a meaning, because people move toward the door.
- **Rejected:** a paper-token design, which showed the patient's number but not how long the queue was, and its red looked like an alarm. A timetable design, where a time next to each person looked more certain than the estimates are. Its keyboard shortcuts and patient search were kept for reception.

### One colour per doctor, always with their letter
Five colours, all readable with white text. A sixth doctor reuses the first colour, so the letter carries the meaning. Amber, red and green are kept for states and always come with words.

### Strangers on the ticket are tokens or "Waiting"
The public board names only the next four tokens. The ticket uses them only while the board and the patient's own answer describe the same queue.
- **Rejected:** a larger API answer, because patients gain nothing from more of other people's tokens.

### Booking starts from a free time
The doctor list shows each doctor's next free times, and choosing one opens the booking with it selected. The confirmation is part of My visits and disappears if the visit is moved or cancelled.
- **Cost:** one extra request per doctor on that page.

### Reception's single-letter shortcuts can be switched off
`M`, `E`, `N` and `L` act only on the patient who has the focus. `/`, `W` and `B` work anywhere outside a form, and one checkbox turns every letter off.
- **Why:** WCAG 2.1.4. Speech input can trigger single letters by accident.

### "Needs attention" compares doctors with this clinic only
A doctor is listed when their average wait is at least 25% and 5 minutes above the clinic's, or their no-show rate is at least 25% and 3 percentage points above it.
- **Why:** both limits together ignore small differences and tiny averages.
- **Rejected:** fixed targets, because the app does not know what this clinic considers acceptable.

### Overpass, with its height corrected
A free road-sign typeface, served by the app itself. Its own metrics place capitals above the middle of a button, so the font definition corrects them once instead of each component adding padding.
- **Cost:** 39.9 KB for the main file, against 29.2 KB for the previous typeface.

### Motion uses only the browser
Movement uses CSS and the Web Animations API, and changes only position, scale, opacity and clipping.
- **Rejected:** an animation library, which would add download size for four effects.

### What the redesign cost
Measured with Lighthouse 13 and the production build on one Mac, with other programs running. Home is the median of three runs, and the other pages are one run each. Staff pages use the desktop preset.

| Page | Performance before | After | Layout shift before | After |
| --- | --- | --- | --- | --- |
| Home | 100 | 100 | 0.008 | 0.004 |
| Doctors | 99 | 98 | 0.029 | 0 |
| My visits | 98 | 98 | 0.019 | 0 |
| Reception | 100 | 100 | 0 | 0 |
| Overview | 100 | 100 | 0.005 | 0 |

Accessibility and best practices stayed at 100, and SEO at 92, on all five.

| Download (gzip, fonts as served) | Before | After |
| --- | --- | --- |
| Main script | 111.47 KB | 112.94 KB |
| Styles | 8.49 KB | 9.68 KB |
| Main font file | 29.24 KB | 39.91 KB |
| Reception page | 5.08 KB | 7.14 KB |
| Overview page | 3.11 KB | 4.06 KB |

The growth is the typeface, reception's search and shortcuts, and the overview's comparison of doctors.

### The public demo runs on Railway as four small services
nginx is the only public one, in front of two API copies, a private database and a scheduled reset. Everything is in one setup file.
- **Why:** one address keeps the same-origin check and cookies unchanged, and the Compose images are reused as they are. Three nginx settings became variables whose defaults are the Compose values.
- **Rejected:** a public API service, which would need cross-site cookies and CORS. `railway.json`, because Railway stops reading it on 1 January 2027. Dashboard steps only, because they are easy to get wrong and leave no record.

### Demo data on an https address means a public demo
There is no separate switch. In that case the server refuses password changes, reset links and switching off accounts, for every account, and counts failed logins per visitor.
- **Why:** nobody can forget to turn it on, and the local demo keeps every feature. Refusing for every account is simpler than keeping a list, and also protects visitors' own sign-ups from the shared admin.
- **Rejected:** making the demo read-only, because trying the app is the point.
- **Cost:** visitors can still change names and settings that others see, until the next reset.

### Resets reuse the existing command on a schedule
- **Why:** it needs no new code in the API and costs a few seconds of computing a day. In the rehearsal a reset took 1.3 seconds, and no request failed.
- **Rejected:** a timer inside the API, which would need to remember the last reset across two copies and restarts.

### Browser tests run in a clinic where it is midday
A queue belongs to one calendar day. The tests book visits for today, so in a clinic fixed to India time three of them failed late in the evening. The test clinic now uses a timezone where it is between 12:00 and 13:00 when the run starts.
- **Why:** it removes the cause without skipping tests or adding a fake clock to the app. CI also moves the whole machine's clock to three times of day to prove it.
- **Rejected:** a fake clock, because the browser, two API copies and the database would all have to agree on it.
- **Cost:** browser tests no longer use a half-hour timezone. The integration tests still do.
