# Domain Checklist — TRUSTABLE DB Architecture

## ⚠️ Single Source of Truth

**`/schema.sql` is the ONLY file used to provision the database.**

- `migrations/phase1/000_run_all.sql` → runs `\i schema.sql` (correct, leave as-is)
- All files in `migrations/archive/` → ARCHIVED, DO NOT RUN
- All files in `migrations/phase1/archive/` → ARCHIVED, DO NOT RUN

To set up the database:
```
psql -U postgres -d trustable -f schema.sql
```

---

## Domain Status (all defined in schema.sql)

| # | Domain | Tables in schema.sql | Status |
|---|---|---|---|
| 1 | Authentication | profiles, otp_verifications, password_resets | ✅ Live |
| 2 | Roles & Permissions | role column on profiles | ✅ Live |
| 3 | User Profiles | profiles (unified table) | ✅ Live |
| 4 | KYC | KYC columns on profiles, consent_records | ✅ Live |
| 5 | Owner & Company | companies (owner_id → profiles) | ✅ Live |
| 6 | Chit Schemes | schemes (FK → companies, profiles) | ✅ Live |
| 7 | Subscribers / Enrollments | scheme_enrollments (FK → schemes, profiles) | ✅ Live |
| 8 | Installments | installment_schedules (FK → scheme_enrollments) | ✅ Live |
| 9 | Payments | transactions (UUID, FK → schemes, scheme_enrollments) | ✅ Live |
| 10 | Auctions | auctions, bids, proxy_bids (UUID PKs) | ✅ Live |
| 11 | Payouts | payouts, dividend_transfers (UUID PKs) | ✅ Live |
| 12 | Transfers & Substitutions | subscriber_transfers, subscriber_substitutions | ✅ Live |
| 13 | Documents | documents | ✅ Live |
| 14 | Compliance | compliance_items, default_notices | ✅ Live |
| 15 | Notifications | notifications | ✅ Live |
| 16 | Messaging | messages | ✅ Live |
| 17 | Reminders | reminders | ✅ Live |
| 18 | Settings | settings | ✅ Live |
| 19 | Audit & Logging | audit_log | ✅ Live |
| 20 | Master Data | master_states, master_occupations, etc. | ✅ Live |
| 21 | Join Requests | join_requests (FK → schemes, profiles) | ✅ Live |

---

## Why Phase1 Individual Files Are Archived

The phase1 draft files (001–014) used an earlier data model:
- `users` table (BIGSERIAL PK) — replaced by `profiles` (UUID PK)
- `chit_schemes` table — replaced by `schemes`
- `subscriptions` table — replaced by `scheme_enrollments`
- `roles` / `user_roles` tables — replaced by a single `role` column on `profiles`

Running any archived file would crash with FK violations or create duplicate conflicting tables.

---

## Naming Conventions (Agreed)

- Table names: `snake_case`, plural (`profiles`, `schemes`, `companies`)
- Column names: `snake_case`
- FK: `{table_singular}_id` (e.g. `profile_id`, `scheme_id`, `company_id`)
- Timestamps: `created_at`, `updated_at`, `deleted_at`
- Status fields: `{entity}_status` (e.g. `enrollment_status`, `kyc_status`)

## Standard Audit Columns (Every Mutable Table)

```sql
id         UUID PRIMARY KEY DEFAULT gen_random_uuid()
created_at TIMESTAMPTZ DEFAULT NOW()
updated_at TIMESTAMPTZ DEFAULT NOW()
deleted_at TIMESTAMPTZ        -- NULL = active (soft delete)
is_active  BOOLEAN DEFAULT TRUE
created_by UUID
updated_by UUID
```

---

## FK Dependency Graph (schema.sql)

```
profiles
├── consent_records
├── otp_verifications
├── password_resets
├── companies
│   └── schemes
│       ├── scheme_enrollments
│       │   └── installment_schedules
│       ├── auctions
│       │   ├── bids → scheme_enrollments
│       │   └── payouts → scheme_enrollments
│       └── join_requests
├── transactions → schemes + scheme_enrollments
├── documents
├── notifications
├── messages
├── reminders
├── audit_log
└── settings
```
