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
