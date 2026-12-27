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
- **Pradhan** has read access to financial summaries and reports by default. **Members** are committee users: they can view monthly family collections and the all-month Payment history page. The Member navigation omits Overview and Families, and payment history hides collector details and family contact information.
- Every protected API uses bearer-token authentication and role permission checks. Admins can configure dashboard sections and per-action role permissions under Settings. A permission set to `false` explicitly denies that action; a missing setting uses the role’s built-in defaults.
- To let a Granthi record and view their own expenses, an Admin can select **Ledger Expense Only** under Settings → Granthi, then save. The Granthi must sign out and back in to refresh permissions. This permission exposes only expenses entered by that Granthi and does not grant income entry. In a handover, selected expenses are deducted from selected collected payments and shown separately for Treasurer review.
- Default dashboards show collection totals, balances, rates, handover status, ledger totals, activity, Treasurer cash/bank balances, Granthi family balances, or the linked Member family status according to role. The Admin can select visible sections for each role in Settings. Collection pages and CSV downloads support month, family, status, collector, and payment-method filters where those fields apply. Member family-directory responses show family names but mask other families’ contact and ugrahi details.
- Accepted/submitted records are not edited in place. Payments can only be reversed before handover, with a reason and audit entry. Ledger records use a reversal marker and retain the original row.

Defaults where the brief left room for choice: one period is keyed to each calendar month, with a configurable Sangrand day (default day 1); currency is INR; timestamps are stored as PostgreSQL `timestamptz` and shown in the browser’s local timezone. The Member role is a committee account and is not linked to an individual family. An Admin can specify explicit Sangrand, start, and end dates when generating a period through the API. A handover dispute leaves its payments associated with that handover and marked handed over for review.

## API outline

All endpoints use the `/api` prefix. Login returns a bearer token; send it as `Authorization: Bearer <token>` thereafter.

| Area | Endpoints |
| --- | --- |
| Session | `POST /auth/login`, `GET /auth/me`, `POST /auth/password` |
| Dashboard | `GET /dashboard?month=YYYY-MM-01` |
| Families | `GET/POST /families`, `PUT /families/:id`, `POST /families/:id/merge` |
| Periods and collections | `GET /periods`, `POST /periods/generate`, `GET /collections`, `PATCH /collections/:id` |
| Payments | `GET/POST /payments`, `GET /payment-history`, `POST /payments/:id/reverse` |
| Handovers | `GET/POST /handovers`, `GET /handovers/:id/payments`, `POST /handovers/:id/review` |
| Other ledger | `GET/POST /ledger`, `POST /ledger/:id/reverse` |
| Administration | `GET/POST /admin/users`, `PATCH /admin/users/:id`, `GET /admin/settings`, `PUT /admin/settings/:key`, `PUT /admin/settings/roles/:role`, `GET /admin/audit` |
| CSV reports | `GET /reports/{collections,outstanding,handovers,income,expenses}.csv?month=YYYY-MM` |

Amounts are decimal currency values with at most two fractional digits. The server uses parameterized SQL, validates write payloads, hashes passwords with bcrypt, and records important changes and login attempts in `audit_logs`. The schema is in `server/migrations/001_initial.sql`; startup applies the idempotent migration automatically, and `npm run migrate -w server` can also apply it manually.

## Hostinger deployment: gurudwara.weebalinfotech.com

This app needs a Node.js runtime and PostgreSQL. The deployment pipeline below assumes a **Hostinger VPS** with SSH access. A DNS screen or shared web hosting plan alone is not enough to run the Express API and PostgreSQL. If this account is shared hosting, use a VPS or another host that supports a persistent Node service and PostgreSQL before continuing.

### One-time VPS setup

1. In Hostinger, get the VPS public IPv4 address. In the domain’s DNS zone, add an **A** record with name `gurudwara` and value equal to that VPS address. Leave existing root-domain, `www`, and mail records alone. Wait until `gurudwara.weebalinfotech.com` resolves to the VPS.
2. Install Node.js 20 or newer, npm, PostgreSQL, Nginx, and rsync on the VPS. Keep PostgreSQL bound to localhost unless a managed database requires otherwise. Create a dedicated deployment account and directories:

   ```sh
   sudo useradd --create-home --shell /bin/bash deploy
   sudo install -d -o deploy -g deploy -m 755 /var/www/gurudwara-erp/releases
   sudo install -d -o deploy -g deploy -m 755 /var/www/gurudwara-erp/shared
   ```

3. Create an application database and login in PostgreSQL. Use a unique strong password, and URL-encode special characters if used in `DATABASE_URL`:

   ```sql
   CREATE ROLE gurudwara_app LOGIN PASSWORD 'replace-with-a-strong-password';
   CREATE DATABASE gurudwara_funds OWNER gurudwara_app;
   ```

4. Create `/var/www/gurudwara-erp/shared/.env`, owned by `deploy` with mode `600`. Set these production values and replace all example secrets:

   ```dotenv
   NODE_ENV=production
   PORT=4000
   CLIENT_ORIGIN=https://gurudwara.weebalinfotech.com
   DATABASE_URL=postgres://gurudwara_app:URL_ENCODED_PASSWORD@127.0.0.1:5432/gurudwara_funds
   DB_AUTO_CREATE=false
   SEED_DEMO=false
   JWT_SECRET=use-a-new-random-secret-at-least-32-bytes
   JWT_EXPIRES_IN=8h
   APP_TIMEZONE=Asia/Kolkata
   BOOTSTRAP_ADMIN_EMAIL=your-admin-email@example.com
   BOOTSTRAP_ADMIN_PASSWORD=use-a-unique-password-at-least-12-characters
   BOOTSTRAP_ADMIN_NAME=Administrator
   ```

   Generate `JWT_SECRET` with `openssl rand -hex 32`. `DATABASE_ADMIN_URL` is not needed because the database and login already exist. Startup applies the database migration. Production does not seed demo users.

5. Install the provided systemd service. First run `command -v npm` and change `ExecStart` in the unit if npm is not at `/usr/bin/npm`:

   ```sh
   sudo cp deploy/gurudwara-erp.service /etc/systemd/system/gurudwara-erp.service
   sudo systemctl daemon-reload
   sudo systemctl enable gurudwara-erp.service
   ```

   The service runs as `deploy`, reads the private shared `.env`, and uses `/var/www/gurudwara-erp/current` as its working directory. The workflow creates this `current` release link on the first deployment.

6. Allow the deployment account to restart only this service without a password. Run `sudo visudo -f /etc/sudoers.d/gurudwara-deploy` and add:

   ```sudoers
   deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart gurudwara-erp.service
   ```

   Verify the path to `systemctl` with `command -v systemctl` and adjust it if needed.

7. Install the Nginx site:

   ```sh
   sudo cp deploy/nginx-gurudwara.conf /etc/nginx/sites-available/gurudwara-erp
   sudo ln -s /etc/nginx/sites-available/gurudwara-erp /etc/nginx/sites-enabled/gurudwara-erp
   sudo nginx -t
   sudo systemctl reload nginx
   ```

   The Nginx root points at the active release and proxies `/api/` to the local API. Keep port `4000` closed to the public internet.

### GitHub Actions CI/CD setup

The workflow at `.github/workflows/deploy.yml` builds the React frontend on GitHub Actions and deploys each push to `main` as a versioned release over SSH. It installs production dependencies, atomically switches the `current` release, restarts systemd, checks `/api/health`, and switches back to the previous release if the restart or health check fails.

1. Create an SSH key pair dedicated to CI, for example with `ssh-keygen -t ed25519 -C gurudwara-github-deploy`. On the VPS, create `/home/deploy/.ssh/authorized_keys`, set its owner to `deploy:deploy`, and permissions to `700` for `.ssh` and `600` for `authorized_keys`. Add the **public** key there. Keep the private key for GitHub only.
2. Collect the VPS SSH host key with `ssh-keyscan -H VPS_IP`, then verify its fingerprint against the VPS console before trusting it.
3. In GitHub, open the repository’s **Settings → Environments**, create an environment named `production`, then add these environment secrets:

   | Secret | Value |
   | --- | --- |
   | `DEPLOY_HOST` | VPS IP address or SSH hostname |
   | `DEPLOY_USER` | `deploy` |
   | `DEPLOY_PATH` | `/var/www/gurudwara-erp` |
   | `DEPLOY_SSH_KEY` | Contents of the CI private SSH key |
   | `DEPLOY_KNOWN_HOSTS` | Verified `ssh-keyscan -H VPS_IP` output |

   Application credentials stay in the VPS `.env`; do not put database or JWT secrets in the workflow or commit `.env`.
4. Open a pull request to `main` to run the build job. After review, merge or push to `main`; GitHub Actions will build and deploy it. You can also run **Actions → Build and deploy Gurudwara ERP → Run workflow** from `main` for a manual deployment. Watch both the `build` and `deploy` jobs for completion.
5. Add HTTPS after DNS points to the VPS. For example, install Certbot’s Nginx plugin and run `sudo certbot --nginx -d gurudwara.weebalinfotech.com`. Check that `CLIENT_ORIGIN` remains the HTTPS origin, then sign in with the bootstrap Admin account. Remove `BOOTSTRAP_ADMIN_PASSWORD` from `.env` once that account is created and restart the service.
6. Before public use, change the initial Admin password, create named committee accounts, review permissions, and arrange automated encrypted PostgreSQL backups.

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
deploy/                 systemd and Nginx deployment templates
.github/workflows/      GitHub Actions build and deploy pipeline
.env.example            Local and production configuration template
```
