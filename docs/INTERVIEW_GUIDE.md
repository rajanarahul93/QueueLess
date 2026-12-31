# Interview guide

## Three-minute demo

Before you start, run `npm run demo:reset`. Open three windows: **A** reception (`reception@demo.test`), **B** Dr Kavita Iyer (`doctor@demo.test`), **C** a phone-sized window as Arjun Menon (`patient@demo.test`). Open the waiting-room display from **Admin > Clinic settings** as a fourth if you have room. The password is always `queueless-demo`.

| Time | Do | Say |
| --- | --- | --- |
| 0:00 | Show the display | "Clinics give you an appointment time, then you sit for an hour. QueueLess shows patients their real place and a realistic wait." |
| 0:20 | A: select Dr Kavita Iyer, check in Arjun | "Three separate browsers. The patient's ticket and the doctor's list update without a refresh, even though they may be connected to different servers." |
| 0:50 | C: point at the range | "The wait is a range, from this doctor's recent consultations. I measured its error on simulated days: about 6 minutes on a typical one." |
| 1:10 | A: add a walk-in and mark it as an emergency | "Emergencies go next but never interrupt. The reason is recorded in an audit log that the database will not let anyone edit." |
| 1:35 | B: finish and call next | "The display changes, the chime can sound, and patients nearby are told they are close." |
| 2:00 | C: assistant, type `bok dr khan tomorow morning`, pick a time | "No AI service. It corrects typos, finds the doctor and day, and changes nothing until I say yes." |
| 2:30 | Stop one server: `docker compose stop api1`, then keep clicking | "One of two servers is gone and nothing was lost." Then run `docker compose start api1`. |
| 2:50 | Admin overview | "Waits, no-shows and peak hours, calculated from the same data." |

## Decisions worth explaining

1. **The database prevents double booking, not the code.** An exclusion constraint rejects overlapping visits for one doctor. Application checks only give a friendlier message. 100 simultaneous requests for one slot gave exactly 1 booking and 99 refusals.
2. **One lock per doctor per day.** Every queue change locks one row, so two receptionists and a doctor clicking together take turns. The cost is that changes to one doctor's queue cannot run in parallel, which one doctor never needs.
3. **One sort key for a mixed queue.** Booked patients use their slot time, walk-ins and late arrivals use their arrival time. A manual move swaps those times instead of adding a second ranking.
4. **PostgreSQL carries live updates between servers.** NOTIFY is sent inside the transaction, so a rolled-back change is never announced. Redis would be another service to run for no gain at this size.
5. **Live messages carry no data.** They say "this queue changed" and the browser reloads through the normal API. Permissions stay in one place, and catching up after a lost connection is the same as normal operation.
6. **The chatbot uses the same services as the website.** It cannot skip a rule, because it has no booking code.
7. **Plain statistics for waits.** Every estimate can be explained, and it works on a doctor's first day.

The full list, with rejected alternatives, is in [DECISIONS.md](DECISIONS.md).

## Likely questions

**What happens if a phone loses signal while booking?**
The browser retries with the same idempotency key. The key, the booking and the stored response commit together, so a retry returns the first result and never books twice.

**Why not lock the slot row?**
There is no slot row. Slots are calculated from working hours, so changing hours needs no regeneration. The constraint protects time ranges, which also covers doctors whose slot length changes.

**Could it deadlock?**
It could once. Two admin screens locked the same doctor's two rows in opposite order, and sending both at once gave an error on the first try. Each kind of change now takes its locks in one fixed order, and a test repeats that case.

**How do you know the estimates are any good?**
`npm run eval:waits` replays simulated clinic days, showing the engine only what the clinic would know at check-in. It beats "people ahead times slot length" in all six scenarios. These are simulated days, and I wrote the simulator, so real clinics could differ.

**When does the estimate do badly?**
With a doctor who overruns every slot, the average error is about 11 minutes. It also leans optimistic, because it does not predict emergencies or walk-ins who have not arrived.

**When would you add Redis?**
If NOTIFY became a bottleneck across many clinics, if PgBouncer in transaction mode were needed (it breaks LISTEN), or if session lookups became a measured share of database load.

**How would you support many clinics?**
Add a clinic ID to every table and every unique constraint, enforce it with row-level security, and scope live events to a clinic. The current design is for one clinic on purpose.

**Why sessions instead of JWTs?**
Switching off an account or resetting a password must take effect at once. That is one deleted row.

**How is patient privacy handled?**
The public display endpoint never returns names. Another patient's visit looks the same as one that does not exist. Chat messages are neither stored nor logged, and tracking links are removed from logs.

**How did you find the slow parts?**
I filled a test database with 124,000 appointments and 1 million audit rows and measured 20 endpoints. The reception screen took about 400 ms. `EXPLAIN` showed one query sorting the clinic's whole history to average the latest 200 visits. A partial index took that query from 34 ms to under 3 ms. A profile then showed JavaScript comparing every slot with a month of bookings. Together the changes brought the screen to 51-97 ms. I did not add a cache.

**What happens when a server or the database restarts?**
I test it. While people book, a script kills one server, restarts PostgreSQL, drops every live connection and replaces both servers. In the published run, 631 bookings were confirmed, none were lost or doubled, and no user saw an error. The app retries with the same idempotency key.

**What did reviewing your own code find?**
A schedule change affecting about 200 patients could never be saved, because PostgreSQL limits one NOTIFY message to 8,000 bytes. My tests used a few patients, so they missed it. The review also found patients hidden after the first 200 of a day. The full list is in [BACKEND_REVIEW.md](BACKEND_REVIEW.md).

**What was the hardest bug?**
Graceful shutdown hung because a refused WebSocket left its socket open. Node hands the socket over on an upgrade request, so nothing closed it. I closed it in the error handler and added a test.

**What would you do next?**
SMS or WhatsApp messages, because in-app notifications only work while the page is open. Then a pilot with real timings, to check the estimates against reality.

## Honest limitations

- Never used by a real clinic. The demo patients, history and accuracy figures are all fictional or simulated.
- Notifications appear only while the app is open. There is no SMS, email or push.
- One clinic per installation, English only, and no online payment.
- The database is a single point of failure. There are two API servers but one PostgreSQL.
- Someone at the clinic could send the check-in code to a friend, who would have 5 to 10 minutes to use it.
- The chatbot's emergency check is a word list and will miss some descriptions.
- The load test ran on one laptop that also ran the servers, so it shows behaviour under load, not the capacity of a real server.
- The production configuration was tested locally, not on a public server.
