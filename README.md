# Gurudwara Sahib Funds Management

A responsive React and Express application for monthly ugrahi collections, Granthi payment records and Treasurer handovers, other income and expenses, role dashboards, and audit history. PostgreSQL is the system of record. The repository started empty, so this project uses a simple npm workspace layout.

## Run locally

Requirements: Node.js 20+, npm 10+, and PostgreSQL 14+. Run the commands below from the repository root.

### 1. Configure PostgreSQL startup access

Install PostgreSQL and keep the administrator credentials you chose during setup. On first startup, the app uses `DATABASE_ADMIN_URL` to create the app login role and database automatically. That PostgreSQL administrator account needs permission to create roles (`CREATEROLE`) and databases (`CREATEDB`).

### 2. Configure the environment

Copy the template and edit `.env`:

```sh
cp .env.example .env
```

Set `DATABASE_URL` to your PostgreSQL connection string and `DATABASE_ADMIN_URL` to the local PostgreSQL administrator connection string. Replace `replace-with-postgres-password` with the administrator password you chose when installing PostgreSQL. The app role password in `DATABASE_URL` can remain `replace-this-password` for local development. Replace `JWT_SECRET` with a new secret. You can generate one with `openssl rand -hex 32`. Example:

```dotenv
DATABASE_URL=postgres://gurudwara:replace-this-password@localhost:5432/gurudwara_funds
DATABASE_ADMIN_URL=postgres://postgres:your-postgres-admin-password@localhost:5432/postgres
JWT_SECRET=paste-a-new-random-secret-here
```

Keep `.env` private and do not commit it.

### 3. Install dependencies

```sh
npm install
```

You do not need to run the migration or seed commands for normal startup. In development, the API automatically creates the database if it is missing, applies the schema migration, and seeds demo families and sample role accounts. Set `DB_AUTO_CREATE=false` to skip database creation, or `SEED_DEMO=false` to skip demo data. Demo seeding is disabled automatically when `NODE_ENV=production`.

### 4. Start the app

```sh
npm run dev
```

Keep this terminal running. On first start, the API creates and initializes the database before listening. Open the frontend at **http://localhost:5173**. The Express API runs at **http://localhost:4000**; its health check is **http://localhost:4000/api/health**. Stop both development servers with `Ctrl+C`.

Sign in with one of the demo accounts below. All demo accounts use the password `Gurudwara123!`:

| Role | Email |
| --- | --- |
| Admin | `admin@gurudwara.local` |
| Pradhan | `pradhan@gurudwara.local` |
| Treasurer | `treasurer@gurudwara.local` |
| Granthi | `granthi@gurudwara.local` |
| Member | `member@gurudwara.local` |

Change every demo password before exposing the service publicly.

## Workflow and access

- **Admin** maintains users, role dashboard settings, families, collection periods, monthly amounts, reports, and audit history. A family edit changes the base amount used for future periods; it does not rewrite existing obligations. The Admin can adjust a generated month’s base amount and add a positive or negative adjustment with a reason.
- **Granthi** records payments against a family’s current monthly obligation and can record expenses if granted the expense-only permission. Family received and balance totals include all payments, while payment and expense details show only records they entered. A handover can include their collected payments and recorded expenses; the net amount is collections minus expenses. The Granthi can submit a handover but cannot verify it.
- **Treasurer** reviews a submitted handover and accepts it or disputes it with a reason. Accepting marks its payments verified. Other income and expenses stay in a separate ledger.
- **Pradhan** has read access to financial summaries and reports by default. **Members** can see the family directory and their linked family’s current and historical ugrahi records.
- Every protected API uses bearer-token authentication and role permission checks. Admins can configure dashboard sections and per-action role permissions under Settings. A permission set to `false` explicitly denies that action; a missing setting uses the role’s built-in defaults.
- To let a Granthi record and view their own expenses, an Admin can select **Ledger Expense Only** under Settings → Granthi, then save. The Granthi must sign out and back in to refresh permissions. This permission exposes only expenses entered by that Granthi and does not grant income entry. In a handover, selected expenses are deducted from selected collected payments and shown separately for Treasurer review.
- Default dashboards show collection totals, balances, rates, handover status, ledger totals, activity, Treasurer cash/bank balances, Granthi family balances, or the linked Member family status according to role. The Admin can select visible sections for each role in Settings. Collection pages and CSV downloads support month, family, status, collector, and payment-method filters where those fields apply. Member family-directory responses show family names but mask other families’ contact and ugrahi details.
- Accepted/submitted records are not edited in place. Payments can only be reversed before handover, with a reason and audit entry. Ledger records use a reversal marker and retain the original row.

Defaults where the brief left room for choice: one period is keyed to each calendar month, with a configurable Sangrand day (default day 1); currency is INR; timestamps are stored as PostgreSQL `timestamptz` and shown in the browser’s local timezone; each member login is linked to one family. An Admin can specify explicit Sangrand, start, and end dates when generating a period through the API. A handover dispute leaves its payments associated with that handover and marked handed over for review.

## API outline

All endpoints use the `/api` prefix. Login returns a bearer token; send it as `Authorization: Bearer <token>` thereafter.

| Area | Endpoints |
| --- | --- |
| Session | `POST /auth/login`, `GET /auth/me`, `POST /auth/password` |
| Dashboard | `GET /dashboard?month=YYYY-MM-01` |
| Families | `GET/POST /families`, `PUT /families/:id`, `POST /families/:id/merge` |
| Periods and collections | `GET /periods`, `POST /periods/generate`, `GET /collections`, `PATCH /collections/:id` |
| Payments | `GET/POST /payments`, `POST /payments/:id/reverse` |
| Handovers | `GET/POST /handovers`, `GET /handovers/:id/payments`, `POST /handovers/:id/review` |
| Other ledger | `GET/POST /ledger`, `POST /ledger/:id/reverse` |
| Administration | `GET/POST /admin/users`, `PATCH /admin/users/:id`, `GET /admin/settings`, `PUT /admin/settings/:key`, `PUT /admin/settings/roles/:role`, `GET /admin/audit` |
| CSV reports | `GET /reports/{collections,outstanding,handovers,income,expenses}.csv?month=YYYY-MM` |

Amounts are decimal currency values with at most two fractional digits. The server uses parameterized SQL, validates write payloads, hashes passwords with bcrypt, and records important changes and login attempts in `audit_logs`. The schema is in `server/migrations/001_initial.sql`; startup applies the idempotent migration automatically, and `npm run migrate -w server` can also apply it manually.

## Hostinger VPS deployment

1. Install Node.js 20+, PostgreSQL, and Nginx on the VPS. Create a least-privilege PostgreSQL database/user and allow database access only from the application host. If you want the app to create a missing database, set `DB_AUTO_CREATE=true` and provide an account with `CREATEDB` through `DATABASE_URL` or `DATABASE_ADMIN_URL`. Otherwise, create the database in Hostinger and set `DB_AUTO_CREATE=false`.
2. Deploy the repository, create the root `.env`, set `NODE_ENV=production`, `DB_AUTO_CREATE=false` for a pre-created Hostinger database, `SEED_DEMO=false`, `PORT=4000`, `CLIENT_ORIGIN=https://funds.example.org`, `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN=8h`, and `APP_TIMEZONE=Asia/Kolkata`. Do not commit secrets. If PostgreSQL requires TLS, set `DATABASE_SSL=true`.
3. Run `npm ci` when a lockfile is present (or `npm install` for the first deployment) and `npm run build`. The API automatically applies migrations on startup; you do not need to run `npm run migrate` manually.
4. For the first startup only, set `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` (at least 12 characters), and optionally `BOOTSTRAP_ADMIN_NAME` in `.env`. The first API startup creates that Admin account if no active Admin exists. Remove `BOOTSTRAP_ADMIN_PASSWORD` from `.env` after the account is created. Demo users are never created automatically in production.
5. Configure the API under systemd or another process manager, then start it. Example systemd `ExecStart` is `/usr/bin/npm start --workspace=server`; use the repository directory as `WorkingDirectory`, set `EnvironmentFile` to the private `.env`, and restart on failure. The API creates the schema before it begins listening.
6. Serve `client/dist` as the Nginx document root and proxy `/api/` to `http://127.0.0.1:4000`. Example server block:

   ```nginx
   server {
       listen 80;
       server_name funds.example.org;
       root /var/www/gurudwara-erp/client/dist;
       index index.html;
       location /api/ {
           proxy_pass http://127.0.0.1:4000/api/;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
       }
       location / { try_files $uri $uri/ /index.html; }
   }
   ```

7. Enable HTTPS for the domain (for example with Certbot), redirect HTTP to HTTPS, and keep port 4000 private to localhost. Set `CLIENT_ORIGIN` to the HTTPS site origin. Create named user accounts for committee members and confirm role permissions.

### Backups

Take encrypted, off-server PostgreSQL backups and retain a tested restore procedure. Example daily dump (run with credentials supplied via a protected `.pgpass`):

```sh
pg_dump --format=custom --no-owner --file="/var/backups/gurudwara/$(date +%F).dump" "$DATABASE_URL"
```

Restrict backup directory permissions, rotate old files, and copy backups off the VPS. Restore with `pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" backup.dump` during a maintenance window. Also back up the application `.env` securely; it contains secrets and should never be placed in the public web root.

## Project layout

```text
client/                 React/Vite frontend
server/src/             Express API, auth, DB and seed logic
server/migrations/      PostgreSQL schema migrations
.env.example            Local and production configuration template
```
