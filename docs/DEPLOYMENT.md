# Deployment

QueueLess runs on one Linux server with Docker. [Caddy](https://caddyserver.com) gets and renews the HTTPS certificate. I tested this configuration locally with a self-signed certificate, but have not deployed it to a public server.

## What you need

- A server with Docker Engine and the Compose plugin. 2 GB of memory is a sensible starting point.
- A domain name pointing at the server, with ports 80 and 443 open.

## First installation

1. Clone the repository on the server and create `.env`:

   ```bash
   printf 'DOMAIN=clinic.example.com\nAPP_SECRET=%s\nDB_PASSWORD=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 16)" > .env && chmod 600 .env
   ```

2. Start everything. It refuses to start if a required value is missing, and adds no demo data:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build --wait
   ```

3. Create the first admin. This prints a one-time link for setting the password:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml run --rm migrate node server/src/db/create-admin-cli.ts "Full Name" you@example.com "+91 98450 12345"
   ```

4. Log in, check **Clinic settings**, then add doctors, their hours and staff. The settings start with example clinic details, so replace them before patients use the site.

## Updates

```bash
git pull && docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build --wait
```

Migrations run before the new version starts. They only move forward, so take a backup first.

## Backups

```bash
docker compose exec -T db pg_dump -U queueless -Fc queueless > backup.dump
```

Copy backups to another machine. To restore into an empty database:

```bash
docker compose exec -T db pg_restore -U queueless -d queueless --clean --if-exists < backup.dump
```

## Monitoring

- `/health/live` answers when the process is running. `/health/ready` also checks the database.
- Each container keeps at most 50 MB of logs.
- Notifications are deleted after 90 days. The audit log is kept, at about 300 MB per million rows.
- Logs are one JSON object per line, with a request ID that is also returned in the `X-Request-Id` header: `docker compose logs api1 api2`.

## Before real patients use it

This is a portfolio project. A real clinic would also need a review of health-data law (in India, the Digital Personal Data Protection Act), a data retention policy, tested backups, alerts, and an outside security review.
