# Office Network Access Control (DEP-01C)

**Created:** 2026-12-26
**Implementation:** `src/lib/security/network-access.ts`
**Enforced at:** `src/lib/auth.ts`, `src/lib/api-auth.ts`, `src/lib/page-auth.ts`, `src/app/(app)/layout.tsx`, `src/proxy.ts`, `src/app/api/activate/route.ts`

---

## 1. Approved Access Policy

| Role | Office Network | Remote Network |
| --- | --- | --- |
| `SUPER_ADMIN` | Permitted (MFA enforced once enrolled) | **Permitted with MFA required** (fails closed if MFA is not enrolled) |
| `COMPANY_ADMIN` | Permitted | **Denied** (no emergency remote bypass) |
| `HR` | Permitted | **Denied** (no emergency remote bypass) |
| `EMPLOYEE` | Permitted (including personal mobile via authorized office Wi-Fi) | **Denied** (no emergency remote bypass) |

- **Current Airtel connection:** Behind CGNAT. Dedicated Static Public IPv4 confirmation is **pending**.
- **Security invariant:** No observed CGNAT or public IP is hardcoded anywhere in source code or configuration.

---

## 2. Environment Variables & Fail-Closed Behaviour

| Variable | Non-Production (Dev / Test / Local Demo) | Production (`NODE_ENV=production`, `APP_ENV!=local-demo`) |
| --- | --- | --- |
| `NETWORK_ACCESS_POLICY` | Defaults to `DISABLED`. Set `ENFORCE` to test enforcement locally. | **Always enforced** — ignores `DISABLED` so production cannot silently inherit a dev bypass. |
| `APP_ENV` | `local-demo` is permitted **only** with loopback HTTP `NEXTAUTH_URL` (`http://localhost:...` or `http://127.0.0.1:...`). | `docker-compose.yml` forces `APP_ENV=production`; `network-access.ts` **rejects** accidental `APP_ENV=local-demo` on non-loopback or HTTPS deployments (`CONFIG_ERROR`, fail closed). |
| `OFFICE_ALLOWED_CIDRS` | Unused unless `NETWORK_ACCESS_POLICY=ENFORCE`. | **Required.** Comma-separated IPv4/IPv6 addresses or CIDR blocks (e.g. `203.0.113.10/32`). Missing or **any** invalid entry **fails closed**. |
| `TRUSTED_PROXY_MODE` | Defaults to `X_FORWARDED_FOR_FIRST`. | Must match your reverse proxy header policy: `X_REAL_IP`, `X_FORWARDED_FOR_FIRST`, `X_FORWARDED_FOR_LAST`, `CF_CONNECTING_IP`, or `DIRECT`. Also governs `src/lib/rate-limit.ts` `getClientIp()` when explicitly configured. |

### IP Normalization & Edge Cases
- **IPv4-mapped IPv6** (e.g. `::ffff:203.0.113.10`) is normalized to IPv4 before CIDR matching.
- Strict octet validation rejects leading zeros (`01.02.03.04`) and out-of-range values.
- Missing or malformed trusted client IP headers **fail closed** in enforced mode (no fallback to loopback or untrusted headers).

---

## 3. Trusted Proxy & Direct-Origin Bypass Prevention

1. Bind the Node.js app (`app` container port `3000`) to `127.0.0.1:3000` (enforced in `docker-compose.yml`: `"127.0.0.1:${APP_PORT:-3000}:3000"`).
2. Configure the host firewall (`ufw`) to allow inbound TCP `80` and `443` **only** (plus restricted SSH). Block direct access to port `3000` and `5432`.
3. Configure Caddy (`deploy/Caddyfile`) or Nginx to **overwrite** both `X-Real-IP` and `X-Forwarded-For` from the actual TCP socket peer (validated via `caddy:2-alpine` `caddy validate` + `caddy adapt`):
   ```caddyfile
   reverse_proxy 127.0.0.1:3000 {
     header_up X-Real-IP {remote_host}
     header_up X-Forwarded-For {remote_host}
   }
   ```
   With that Caddy config, set `TRUSTED_PROXY_MODE=X_REAL_IP` (`docker-compose.yml` requires `OFFICE_ALLOWED_CIDRS`, `TRUSTED_PROXY_MODE`, and `MFA_ENCRYPTION_KEY` fail-closed at startup).
4. Never trust client-supplied forwarding headers on an internet-exposed origin. Both `network-access.ts` and `rate-limit.ts` read the authoritative header when `TRUSTED_PROXY_MODE` is configured.

---

## 4. Route Classification

| Path / Method | Policy | Independent Control |
| --- | --- | --- |
| `/api/health` (`GET`) | Exempt | Liveness only (`SELECT 1`, `no-store`, no PII) |
| `/api/attendance/sync` (`POST`) | Exempt | Timing-safe `x-api-key` (`BIOMETRIC_API_KEY`) |
| `/api/attendance/sync` (`GET`) | **Enforced** | `ADMIN_ROLES` + office network (for non-owner) |
| `/api/internal/jobs/*` | Exempt | Timing-safe `Bearer SALARY_JOB_SECRET` (≥32 chars) |
| `/api/auth/forgot-password`, `/api/auth/reset-password` | Exempt | Generic non-enumerating responses; DB rate-limited; strictly restricted to `SUPER_ADMIN` accounts |
| `/api/activate` (`GET`, `POST`) | **Enforced** | Employee onboarding activation requires authorized office network |
| `/api/company-mail/callback` | **Enforced** | User-authenticated OAuth callback; subject to user's role & office network |
| `/api/auth/mfa`, `/api/auth/mfa/*`, `/api/auth/change-password` | **Enforced** | Authenticated live session + MFA/network rules |
| All other `/api/*`, exports, downloads, RSC pages | **Enforced** | Live `requireAuth()` / `requirePageAuth()` / `AppLayout` / `proxy.ts` |

- **Existing sessions leaving office:** Every request re-evaluates the client IP against `OFFICE_ALLOWED_CIDRS`.
  - Non-owner API requests return `403 { code: 'OFFICE_NETWORK_REQUIRED' }` (`no-store`); page requests redirect to `/api/auth/clear-session?reason=network`.
  - **Office-authenticated `SUPER_ADMIN` sessions without MFA (`mfaVerified !== true` or MFA not enabled in live DB):** Denied remotely (`403 { code: 'MFA_REQUIRED' }` on APIs; redirect to `/api/auth/clear-session?reason=network` on pages). Only an Owner session that completed MFA may operate outside the authorized office network.
- **Login error anti-enumeration:** Invalid credentials, inactive accounts, non-owner remote logins, and remote owner logins without MFA all return the same generic error message (`Invalid email or password, or sign-in is not permitted from this network.`).

---

## 5. Guest Wi-Fi, LAN & Airtel CGNAT Limitations

- **Shared public IP:** When guest Wi-Fi and staff LAN exit through the **same** router/static public IP, IP allowlisting **cannot distinguish** a guest device from an authorized staff device. Mitigations:
  1. Put guest Wi-Fi on a separate VLAN/ISP or captive portal with blocked access to `hrms.leanqualitysolutions.com`, OR
  2. Enforce a separate VPN/Zero-Trust gateway for authorized devices only.
- **If Airtel CANNOT provide a Dedicated Static Public IPv4:**
  - **Do NOT** allowlist a shared CGNAT IP range (other Airtel subscribers share that IP and could reach the HRMS).
  - **Recommended alternative:** Deploy **WireGuard VPN** (or Tailscale / Cloudflare Access) on the VPS or an office router gateway, bind a dedicated private subnet (`10.8.0.0/24`), and set `OFFICE_ALLOWED_CIDRS=10.8.0.0/24`. Non-owner devices must connect via the authorized office gateway/VPN to reach the HRMS.
