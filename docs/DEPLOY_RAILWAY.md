# Public demo on Railway

A shared demo with fictional data that resets every 6 hours. For a real clinic on one server, see [DEPLOYMENT.md](DEPLOYMENT.md).

**Status:** rehearsed locally with the same images, two API copies behind one name and Railway's PostgreSQL image. It has not been deployed to Railway yet, so do every check in step 6. Railway facts and prices are from its documentation, read on 31 December 2026.

## What runs
```
visitor ── https ──> Railway edge ──> web (nginx) ──private──> api, 2 copies ──private──> Postgres
                                                               reset, every 6 hours ──────┘
```

| Service | What it does | Public |
| --- | --- | --- |
| `web` | Serves the pages, and passes `/api` and WebSockets on | Yes, the only one |
| `api` | Two copies. Migrations run once per deploy, before either starts | No |
| `reset` | Runs for a few seconds at 3 am, 9 am, 3 pm and 9 pm India time, then exits | No |
| `Postgres` | The database, with a volume | No |

All of it is in Singapore and described in [`.railway/railway.ts`](../.railway/railway.ts). Railway's older `railway.json` and `railway.toml` files stop working on 1 January 2027.

## 1. Accounts and spending limit
1. Create a Railway account and choose the **Hobby** plan ($5 a month, which includes $5 of usage). The free plan allows one copy per service, and this needs two.
2. In Railway, connect your GitHub account and allow access to the `QueueLess` repository.
3. Open [Workspace Usage](https://railway.com/workspace/usage), choose **Set Usage Limits**, and set the compute email alert to **$5** and the hard limit to **$10**, the lowest allowed. At the hard limit Railway switches everything off, so the demo goes down instead of costing more.

## 2. Command line
```bash
brew install railway
```

```bash
railway login
```

From the project folder, add the package that reads the setup file. `--no-save` keeps it out of the project's dependencies.

```bash
npm install --no-save railway@3.26.0
```

Create the project. Name it `queueless`.

```bash
railway init
```

## 3. Create the services
Preview first. It should add `Postgres`, `api`, `web` and `reset`, and destroy nothing.

```bash
railway config plan
```

```bash
railway config apply
```

The first `api` deploy fails with an invalid `PUBLIC_URL`. That is expected, because the public address does not exist yet.

## 4. Create the public address
```bash
railway domain --service web --port 8080
```

Give no other service a domain, and leave public access to Postgres off.

## 5. Deploy the API
```bash
railway redeploy --service api
```

If there is nothing to redeploy, open `api` in the dashboard and choose **Deploy**. The deploy log should list the migrations and then `Added demo data`.

## 6. Check it
Put your address in place of `YOUR-ADDRESS`.

The whole path works, from the public address to the database. Expect `{"status":"ok"}`:

```bash
curl https://YOUR-ADDRESS/health/ready
```

Both API copies answer. Expect two different values:

```bash
for i in $(seq 10); do curl -si https://YOUR-ADDRESS/api/clinic | grep -i x-instance; done | sort | uniq -c
```

**A visitor cannot fake their address.** This sends 11 wrong passwords, each claiming a different address. Expect `401` ten times and then `429`:

```bash
for i in $(seq 11); do curl -s -o /dev/null -w '%{http_code} ' -H "X-Real-IP: 203.0.113.$i" -H "X-Forwarded-For: 203.0.113.$i" -H 'Content-Type: application/json' -d '{"email":"khan@demo.test","password":"wrong"}' https://YOUR-ADDRESS/api/auth/login; done
```

If the last one is `401`, Railway passed on the faked address and the rate limits can be avoided. Take the public address away until that is fixed.

The reset works. Change the clinic's name as admin, run this, and the old name comes back:

```bash
railway cron run --service reset
```

Then, in the browser: the notice shows, each one-click login works, and a walk-in added at reception appears on the home page without reloading. In the dashboard, check that every service, including `Postgres`, is in Singapore.

## Variables
The setup file sets all of these. There is nothing to type in.

| Service | Variable | Value | Why |
| --- | --- | --- | --- |
| `api` | `APP_ENV` | `demo` | Adds demo data. `production` refuses it |
| `api` | `PUBLIC_URL` | `https://${{web.RAILWAY_PUBLIC_DOMAIN}}` | Secure cookies, links, and the public demo's protections |
| `api` | `APP_SECRET` | Made by Railway, sealed | The app refuses to start on any `https` address with the default secret |
| `api` | `DATABASE_URL` | From `Postgres`, private address | |
| `api` | `PORT` | `4000` | The port `web` calls |
| `web` | `PORT` | `8080` | |
| `web` | `API_SERVERS` | `api.railway.internal:4000` | One name that returns both copies |
| `web` | `REAL_IP_RULES` | Trust `X-Real-IP` | See below |
| `web` | `NGINX_ENTRYPOINT_WORKER_PROCESSES_AUTOTUNE` | `1` | Sizes nginx to its limit, not to the whole machine |
| `reset` | `APP_ENV`, `DATABASE_URL` | As for `api` | |

**Visitor addresses.** Railway staff say the edge [replaces any `X-Real-IP` a visitor sends](https://station.railway.com/questions/which-client-address-headers-does-the-ra-fb9e36d7), and that its own address range may change, so nginx trusts that one header and ignores `X-Forwarded-For`. This is safe only while `web` has no TCP proxy.

## What visitors cannot do
While the app runs with demo data on an `https` address, the server refuses password changes, reset links and switching off accounts. Ten wrong passwords lock out only the visitor who typed them. Visitors can still change names, bookings, hours and clinic settings, so others may see rude text until the next reset.

A reset also deletes sign-ups and logs everyone out.

## Cost
Idle use over 60 seconds, after the services had handled requests. Measured in Docker on an Apple M5 Mac with other programs running, so Railway's own figures will differ.

| Service | Memory | CPU |
| --- | --- | --- |
| `api`, each copy | 66 MB | 0.007 vCPU |
| `Postgres` | 126 MB, of which 103 MB is file cache | 0.021 vCPU |
| `web` | 5 MB | 0.001 vCPU |
| **Total, with two API copies** | **263 MB** | **0.036 vCPU** |

| Item | Price | Estimate a month |
| --- | --- | --- |
| Memory | $10 per GB | $2.60 |
| CPU | $20 per vCPU | $0.70 |
| Volume, 0.07 GB used | $0.15 per GB | $0.01 |
| Traffic, 1 GB | $0.05 per GB | $0.05 |
| **Usage** | | **about $3.40** |

That is inside the $5 the plan includes, so **expect a bill of $5 a month, plus any tax**. If memory were double, usage would be about $6 and so would the bill. Check the Usage page after two days and trust it over this table.

## Updates
Pushing `main` deploys it once CI passes. Changes to `.railway/railway.ts` need `railway config plan` and `railway config apply` again. New API copies overlap with the old ones for 15 seconds, so visitors should notice nothing.

## Roll back
1. In the dashboard, open the service, then **Deployments**.
2. On the last good deployment, open the three-dot menu and choose **Rollback**. It restores the image and variables. Do the same for `web`, `api` and `reset` if all three changed.
3. Undo the change in Git as well, or the next push brings it back: `git revert <commit>`, then push.

Hobby keeps old images for 72 hours. After that, use step 3 alone. Migrations only go forward, so an old version must still work with the newer database. If it does not, fix forward. The data is only demo data, so nothing is lost by deleting the database and starting again.

## Uptime check
In a free monitor such as UptimeRobot, add an HTTPS keyword check:
- **Address:** `https://YOUR-ADDRESS/health/ready`
- **Keyword that must exist:** `"status":"ok"`
- **Every:** 5 minutes, with an email alert

This tests nginx, the API and the database together. It also alerts you if the spending limit switches the demo off.

## Take it offline
Delete the project in its settings, then cancel the plan. Removing only the domain hides the demo but keeps costing money.
