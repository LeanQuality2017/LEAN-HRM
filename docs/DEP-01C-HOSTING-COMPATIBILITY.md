# DEP-01C — Hosting Compatibility Audit

**Created:** 2026-12-26  
**Scope:** Evaluate existing GoDaddy Web Hosting Deluxe (cPanel + managed Node.js) vs affordable Linux VPS for **LEAN CUBE HRMS** (10–15 current users, max ~30; LQS, LKE, YBW sharing one Pune office; domain `leanqualitysolutions.com`; proposed hostname `hrms.leanqualitysolutions.com`; Zoho Mail active; AWS excluded by owner preference).

---

## 1. Verdict Summary

| Option | Verdict | Reason |
| --- | --- | --- |
| **A. Existing GoDaddy Web Hosting Deluxe (cPanel) + External PostgreSQL** | **NOT RECOMMENDED (High Risk / Likely Incompatible)** | Shared CloudLinux LVE limits (1 GB RAM, 1 shared CPU core, 30 entry processes, 250,000 inodes), Passenger process management, **no native PostgreSQL**, unverified Node.js 24 support, and external DB latency make Next.js 16 standalone SSR + Prisma unreliable for production HRMS. |
| **B. Affordable Linux VPS (Docker Compose + PostgreSQL 16 + Caddy 2)** | **RECOMMENDED** | Full compatibility with existing repository artifacts (`Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile`), local PostgreSQL 16 (zero external DB latency/egress), guaranteed Node 24 runtime, deterministic `X-Forwarded-For` overwriting, firewall control to block direct-origin bypass, automated backups, and predictable low recurring cost. |

---

## 2. Actual Project Runtime Requirements (Verified from Source)

| Requirement | Source Evidence | Value |
| --- | --- | --- |
| Node.js version | `package.json`, `.nvmrc`, `Dockerfile` | `>= 24.0.0` (`node:24-slim`) |
| Framework & output | `next.config.ts`, `package.json` | Next.js `^16.4.5`, `output: "standalone"`, React `^19.0.0` |
| Database | `prisma/schema.prisma`, `docker-compose.yml` | PostgreSQL `16` + Prisma `6.11.1` / `6.19.3` (56 migrations including DEP-01C) |
| Background work | `src/instrumentation.ts` | Optional 5-min Zoho Company Mail sync when `ENABLE_COMPANY_MAIL=true` |
| Process startup | `Dockerfile` | `node server.js` (note: `package.json` `start` uses `bun`, unrelated to Docker) |
| TLS & proxy | `deploy/Caddyfile`, `src/lib/auth.ts`, `src/lib/security/network-access.ts` | Canonical `https://` `NEXTAUTH_URL`, trusted proxy overwriting client IP header |
| Memory footprint | Next.js 16 standalone + Prisma query engine | ~200–450 MB idle; spikes during SSR/exports/PDF/DOCX generation (`docx`, `sharp`) |

---

## 3. Shared cPanel Limits vs Managed Node.js Runtime Limits (GoDaddy Deluxe)

GoDaddy shared cPanel plans run **CloudLinux LVE (Lightweight Virtual Environment)** where limits apply to the **entire hosting account** (all websites, emails, cron jobs, AND all Node.js app slots combined — NOT per slot):

| Dimension | GoDaddy Deluxe Shared cPanel Limit (Published) | Managed Node.js App Reality | Impact on LEAN CUBE HRMS |
| --- | --- | --- | --- |
| CPU | 1 shared core | Throttled under burst | Slow SSR / 504 timeouts on concurrent exports/reports |
| Physical RAM (PMEM) | **1 GB total** across account | Killed by OOM on spike → **503** | **CRITICAL RISK** with Next.js 16 + Prisma + `sharp` + `docx` |
| Entry Processes (EP) | **30 concurrent** | Excess requests → **508 Resource Limit** | Risky at peak punch-in / payroll view windows |
| Disk I/O | 10,240 KB/s | Shared I/O pool | Slow cold starts & package reads |
| Inodes | **250,000 total** | `node_modules` consumes tens of thousands | High risk of quota exhaustion across multiple sites/mail |
| Node.js versions | Typically 16/18/20/22 via cPanel Selector | **Node 24 availability unverified** | **BLOCKER** if Node 24 is unavailable (`engines.node >= 24.0.0`) |
| PostgreSQL | **None natively** (MySQL/MariaDB only) | Must buy/manage external PostgreSQL | Extra cost, TLS cert setup, pooling, and cross-DC latency |
| Reverse proxy & client IP | Apache + Phusion Passenger | Cannot configure direct-origin firewall or header overwrite | Weakens office-IP enforcement & rate limiting |
| Background jobs / persistent daemons | No systemd/Docker; Passenger may idle-kill apps | `instrumentation.ts` timers unreliable | Breaks optional Company Mail background sync |
| Backups & secrets | cPanel UI env vars (shared account access) | No dedicated secret store | Lower isolation for `NEXTAUTH_SECRET` / `MFA_ENCRYPTION_KEY` |

---

## 4. Comparison: Option A vs Option B

| Criterion | Option A: GoDaddy Deluxe + External Postgres | Option B: Linux VPS (Docker Compose) |
| --- | --- | --- |
| Next.js 16 standalone + Node 24 | Unverified / high risk | **Native (`Dockerfile` already built & smoke-tested)** |
| Prisma + PostgreSQL 16 | External DB required (TLS, pooler, latency) | **Local `postgres:16-alpine` container (loopback-only)** |
| Automatic HTTPS & DNS | GoDaddy AutoSSL (cPanel) | **Caddy 2 + Let's Encrypt automatic HTTPS** (only DNS `A` record changed for `hrms.leanqualitysolutions.com`) |
| Trusted proxy & direct-origin protection | Limited (shared Apache/Passenger) | **Full control** (`ufw` allows only 80/443 + SSH; Caddy overwrites `X-Forwarded-For` / `X-Real-IP`) |
| Background jobs & cron | Fragile (Passenger idle sleep) | **Reliable** (`restart: always` + host cron/systemd timer) |
| Persistent storage & backups | Shared disk, manual | **Dedicated NVMe + encrypted `pg_dump` off-host backups** |
| Estimated recurring cost (India) | Existing GoDaddy plan + External Postgres: **$0–$25/mo** (Neon Launch pay-as-you-go ~$5–15/mo or Supabase Pro **$25/mo**) | **Hostinger KVM 1 (1 vCPU, 4 GB RAM, 50 GB NVMe, India DC):** ~**₹599/mo** intro (~₹999/mo renewal) + 18% GST<br>**Hostinger KVM 2 (2 vCPU, 8 GB RAM, 100 GB NVMe):** ~**₹799/mo** intro (~₹1,199–1,299/mo renewal) + 18% GST<br>**DigitalOcean Basic (2 GB / 4 GB RAM):** **$12–$24/mo** (~₹1,000–₹2,100/mo) |

*Note: All pricing reflects publicly available 2026 vendor listings and excludes taxes/exchange-rate fluctuations. No hosting was purchased or modified.*

---

## 5. Recommended Production Configuration (Option B)

- **Server:** Linux VPS (Ubuntu 24.04 LTS), minimum **2 vCPU / 4 GB RAM / 50 GB NVMe** (e.g., Hostinger KVM 2 or DigitalOcean 4 GB Droplet; AWS excluded per owner preference).
- **DNS:** Add a single `A` record for `hrms.leanqualitysolutions.com` pointing to the VPS IPv4. Keep `leanqualitysolutions.com` website and Zoho Mail `MX`/`TXT` records **completely untouched**.
- **Stack:** Existing repository `Dockerfile` + `docker-compose.yml` + `deploy/Caddyfile` (port `3000` bound to `127.0.0.1` only; never expose `5432` or `3000` publicly).
- **Firewall:** Allow inbound TCP `80`, `443`, and key-only SSH (restricted to Owner/office IPs). Block everything else.
- **Backups:** Daily encrypted `pg_dump` copied off-host (e.g., S3-compatible / encrypted cloud storage) with periodic restore testing.

---

## 6. Verification Questions for GoDaddy Support (If Owner Still Wishes to Confirm Option A)

1. Is **Node.js 24.x** available in cPanel **Setup Node.js App** on our Deluxe account?
2. What exact CloudLinux **LVE limits** (`PMEM`, `CPU`, `EP`, `NPROC`, `IO`, `inodes`) apply to our account, and are they **shared across all 10 Node.js slots**?
3. Does the server allow **outbound TCP port 5432** (or TLS pooler port 6543) to an external PostgreSQL host?
4. Does Phusion Passenger idle-terminate Node.js apps, and what is the maximum process uptime / restart policy?
5. Can we guarantee the proxy **overwrites** (never trusts client-supplied) `X-Forwarded-For` / `X-Real-IP`, and is direct access to the Node port blocked?
6. Is shell access (`SSH` / cPanel Terminal) enabled with enough memory to run `prisma` client binaries?
