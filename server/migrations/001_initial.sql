CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE IF NOT EXISTS users (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin','pradhan','treasurer','granthi','member')),
 family_id UUID, active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS families (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT NOT NULL, contact_name TEXT, phone TEXT, email TEXT,
 monthly_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK(monthly_amount >= 0), ugrahi_start_month DATE NOT NULL DEFAULT DATE '2026-11-01', active BOOLEAN NOT NULL DEFAULT TRUE,
 notes TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE families ADD COLUMN IF NOT EXISTS ugrahi_start_month DATE NOT NULL DEFAULT DATE '2026-11-01';
ALTER TABLE families ALTER COLUMN ugrahi_start_month SET DEFAULT DATE '2026-11-01';
UPDATE families SET ugrahi_start_month=DATE '2026-11-01' WHERE ugrahi_start_month=DATE '1900-01-01';
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_family_id_fkey;
ALTER TABLE users ADD CONSTRAINT users_family_id_fkey FOREIGN KEY(family_id) REFERENCES families(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS collection_periods (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), month DATE NOT NULL UNIQUE, label TEXT NOT NULL,
 sangrand_date DATE NOT NULL, starts_on DATE NOT NULL, ends_on DATE NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS obligations (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), period_id UUID NOT NULL REFERENCES collection_periods(id), family_id UUID NOT NULL REFERENCES families(id),
 expected_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK(expected_amount >= 0), adjustment NUMERIC(12,2) NOT NULL DEFAULT 0,
 adjustment_reason TEXT, active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(period_id,family_id)
);
CREATE TABLE IF NOT EXISTS payments (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), obligation_id UUID NOT NULL REFERENCES obligations(id), amount NUMERIC(12,2) NOT NULL CHECK(amount > 0),
 paid_at TIMESTAMPTZ NOT NULL DEFAULT now(), method TEXT NOT NULL DEFAULT 'cash', note TEXT, reference TEXT,
 collected_by UUID NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'collected' CHECK(status IN ('collected','handed_over','verified','reversed')),
 reversed_at TIMESTAMPTZ, reversal_reason TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS payment_allocations (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
 obligation_id UUID NOT NULL REFERENCES obligations(id), amount NUMERIC(12,2) NOT NULL CHECK(amount > 0),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(payment_id,obligation_id)
);
CREATE INDEX IF NOT EXISTS payment_allocations_obligation_idx ON payment_allocations(obligation_id);
CREATE TABLE IF NOT EXISTS handovers (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), reference TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','accepted','disputed')),
 total_amount NUMERIC(12,2) NOT NULL, payment_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK(payment_amount >= 0), expense_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK(expense_amount >= 0), note TEXT, discrepancy_reason TEXT,
 created_by UUID NOT NULL REFERENCES users(id), reviewed_by UUID REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), reviewed_at TIMESTAMPTZ
);
ALTER TABLE handovers DROP CONSTRAINT IF EXISTS handovers_total_amount_check;
ALTER TABLE handovers ADD COLUMN IF NOT EXISTS payment_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK(payment_amount >= 0);
ALTER TABLE handovers ADD COLUMN IF NOT EXISTS expense_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK(expense_amount >= 0);
CREATE TABLE IF NOT EXISTS handover_payments (
 handover_id UUID NOT NULL REFERENCES handovers(id), payment_id UUID NOT NULL UNIQUE REFERENCES payments(id), PRIMARY KEY(handover_id,payment_id)
);
UPDATE handovers h SET payment_amount=COALESCE((SELECT sum(p.amount) FROM handover_payments hp JOIN payments p ON p.id=hp.payment_id WHERE hp.handover_id=h.id),0) WHERE payment_amount=0 AND EXISTS(SELECT 1 FROM handover_payments hp WHERE hp.handover_id=h.id);
CREATE TABLE IF NOT EXISTS ledger_entries (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), kind TEXT NOT NULL CHECK(kind IN ('income','expense')), category TEXT NOT NULL,
 amount NUMERIC(12,2) NOT NULL CHECK(amount > 0), entry_date DATE NOT NULL, method TEXT NOT NULL DEFAULT 'cash',
 description TEXT NOT NULL, reference TEXT, entered_by UUID NOT NULL REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 reversed_at TIMESTAMPTZ, reversal_reason TEXT
);
CREATE TABLE IF NOT EXISTS handover_expenses (
 handover_id UUID NOT NULL REFERENCES handovers(id), ledger_entry_id UUID NOT NULL UNIQUE REFERENCES ledger_entries(id), PRIMARY KEY(handover_id,ledger_entry_id)
);
CREATE TABLE IF NOT EXISTS role_settings (
 role TEXT PRIMARY KEY CHECK(role IN ('admin','pradhan','treasurer','granthi','member')),
 dashboard JSONB NOT NULL DEFAULT '{}', permissions JSONB NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value JSONB NOT NULL);
CREATE TABLE IF NOT EXISTS audit_logs (
 id BIGSERIAL PRIMARY KEY, actor_id UUID REFERENCES users(id) ON DELETE SET NULL, action TEXT NOT NULL,
 entity_type TEXT NOT NULL, entity_id TEXT, details JSONB NOT NULL DEFAULT '{}', ip TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_obligation_idx ON payments(obligation_id);
CREATE INDEX IF NOT EXISTS payments_status_idx ON payments(status);
CREATE INDEX IF NOT EXISTS audit_created_idx ON audit_logs(created_at DESC);
