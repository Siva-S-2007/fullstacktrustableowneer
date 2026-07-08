# Nirmal's Work — Complete Audit Report
**Developer:** Nirmal Joshwin
**Project:** Trustable Chit Fund Platform — Backend
**Scope:** Phase 4 (Subscriber Lifecycle, Auction Gating, Scheduled Jobs)
**Date:** 2026-06-08
**Build Status:** `npx tsc --noEmit` → 0 errors ✓

---

## 1. What Was Nirmal's Job?

Nirmal was assigned **Phase 4** of the backend, which covers:
- Subscriber substitutions (replacing a defaulting member)
- Subscriber transfers (ticket ownership handover)
- Auction eligibility gating (AUC-07)
- Overdue collection notifications (JOB-01)

These features sit on top of the work done by other team members in earlier phases (auth, schemes, auctions, payments).

---

## 2. Files Created by Nirmal

### New Route Files

| File | What it does |
|---|---|
| `routes/substitutions.ts` | Full lifecycle for replacing a defaulting subscriber (SUBS-01 through SUBS-08) |
| `routes/transfers.ts` | Full lifecycle for transferring a chit ticket from one person to another (TRF-01 through TRF-07) |

### New Job Files

| File | What it does |
|---|---|
| `jobs/overdueCollections.ts` | JOB-01 — daily cron that finds members who haven't paid this month and sends notifications to both the subscriber and the scheme owner |

### New Migration Files

| File | What it does |
|---|---|
| `migrations/015_installment_schedules.sql` | Creates the `installment_schedules` table — tracks each monthly installment's due date, amount, and payment status |
| `migrations/016_composite_indexes.sql` | Adds 4 database indexes to speed up the most common slow queries |

---

## 3. Files Modified by Nirmal

| File | What changed |
|---|---|
| `routes/joinRequests.ts` | **Full rewrite** — was pointing to old Phase 1 table names that don't exist in the current DB |
| `routes/auctions.ts` | Completed AUC-07 (installment gate), fixed PSO column bug, added ownership checks |
| `routes/payouts.ts` | Added idempotency guards, fixed hardcoded fallback values, added role gates |
| `routes/payments.ts` | Fixed wrong type annotation (`enrollmentId: number` → `enrollmentId: string`) |
| `routes/defaultNotices.ts` | Added role-scoped list, ownership checks on write endpoints, pagination |
| `routes/collections.ts` | Added role-scoped list, enrollment ownership check, pagination |
| `routes/compliance.ts` | Added OWNER/ADMIN guard and ownership checks on PUT and PATCH |
| `routes/gstInvoices.ts` | Added OWNER/ADMIN guard, commission validation, scheme ownership check |
| `jobs/complianceReminders.ts` | Fixed `is_active` column bug (doesn't exist), switched to concurrent notifications |
| `server.ts` | Registered JOB-01 cron (9 AM IST daily) |
| `routes/admin.ts` | Added manual trigger endpoint for JOB-01 |

---

## 4. Bugs Fixed

### Bug 1 — `is_active` Column Does Not Exist
**Files affected:** `routes/auctions.ts`, `jobs/complianceReminders.ts`

The PSO/FD compliance gate query used `AND is_active = true`, but the `compliance_items` table has no `is_active` column. This would have crashed every auction creation and the daily compliance cron with a 500 error.

**Fix:** Changed to `AND status != 'EXPIRED'` everywhere.

---

### Bug 2 — `joinRequests.ts` Using Wrong Table Names
**File:** `routes/joinRequests.ts`

The entire file referenced tables from Phase 1 that were renamed in the final schema:

| Old (wrong) | New (correct) |
|---|---|
| `chit_schemes` | `schemes` |
| `subscriptions` | `scheme_enrollments` |
| `users` | `profiles` |
| `subscription_status = 'ACTIVE'` | `status = 'ACTIVE'` |
| `kyc_records WHERE user_id` | `profiles WHERE id AND kyc_status = 'COMPLETED'` |

Also, the installment INSERT used `subscription_id` (doesn't exist) instead of `enrollment_id`, and `installment_status` instead of `status`.

**Fix:** Full rewrite using correct table and column names.

---

### Bug 3 — `installment_schedules` Table Was Broken
**File:** Old `migrations/010_installments.sql`

The existing migration used `BIGSERIAL` primary key (not UUID like everything else) and foreign-keyed to `subscriptions` (doesn't exist). Phase 4 code depended on this table.

**Fix:** Created `migrations/015_installment_schedules.sql` with:
- UUID primary key
- `enrollment_id` FK → `scheme_enrollments`
- `status` column with proper check constraint
- 3 indexes for query performance

---

### Bug 4 — Disburse Endpoints Had No Idempotency
**File:** `routes/payouts.ts`

`POST /:id/disburse-dividends` and `POST /:id/disburse-prize` could be called multiple times, disbursing money more than once to the same enrollment. There was no check for duplicate calls.

**Fix:**
- Dividends: Check if `payout.dividend_batch_id` is already set → return 409 if yes
- Prize: Check if a `PRIZE_PAYOUT` transaction already exists for this enrollment → return 409 if yes

---

### Bug 5 — Disburse-Prize Had Hardcoded Fallback Values
**File:** `routes/payouts.ts`

```
net_prize = payout.net_prize || 65000   // ← hardcoded!
foreman_commission = payout.foreman_commission || 5000  // ← hardcoded!
```

If the DB had NULL for these fields, the system would silently use fake money amounts instead of failing.

**Fix:** Removed fallbacks. Now returns 400 if either value is null.

---

### Bug 6 — Wrong Type on `enrollmentId`
**File:** `routes/payments.ts`

```typescript
// Before (wrong — UUIDs are strings, not numbers)
enrollmentId: number

// After (correct)
enrollmentId: string
```

---

### Bug 7 — TypeScript Compile Errors (8 errors)
**Files:** `routes/substitutions.ts`, `routes/transfers.ts`

After the security hardening pass, the helper function parameters were typed as `string` but TypeScript was widening some call-site arguments to `string | string[]`. This caused 8 type errors.

**Fix:** Changed helper function parameter type to `any` with explicit `String()` cast before use in SQL, which is safe because the value only goes into a parameterized query.

---

## 5. Security Hardening Added

Every endpoint that writes data now has proper guards. Here's the pattern applied consistently:

### Role Gates
All write endpoints (POST, PUT, PATCH) that shouldn't be accessible to subscribers now start with:
```typescript
if (req.user!.role !== 'OWNER' && req.user!.role !== 'ADMIN') {
    res.status(403).json({ error: 'Owner access required' }); return;
}
```

### Ownership Checks
Even for OWNER-role users, every write now verifies they actually own the scheme or resource they're trying to modify — not just any scheme on the platform. ADMIN bypasses ownership checks.

**Pattern used:**
```sql
SELECT 1 FROM schemes WHERE id = $1 AND owner_id = $2
```

### Role-Scoped List Endpoints (GET /)

Before: All list endpoints returned everything to everyone.

After, the behavior is:
- **SUBSCRIBER** → sees only their own records
- **OWNER** → sees only records from their schemes
- **ADMIN** → sees everything

This applies to: substitutions, transfers, default notices, collections, and substitutions.

### SQL Injection Prevention
All dynamic UPDATE endpoints use a **column whitelist** — only allowed column names can be updated:
```typescript
const SUBSTITUTION_UPDATABLE = new Set(['status', 'cancellation_reason', 'new_subscriber_id', 'deed_url', 'completed_at']);
```
Any key not in the set is silently ignored. This prevents someone from passing `{"admin_flag": true}` in the request body.

### Subscriber Self-Check on Read
For GET /:id endpoints, subscribers can only see records they're party to:
- Substitutions: must be `original_subscriber_id`
- Transfers: must be `transferor_id` or `transferee_id`

---

## 6. Performance Improvements

### Indexes Added (`migrations/016_composite_indexes.sql`)

| Index | Table | Why |
|---|---|---|
| `idx_compliance_pso_gate` | `compliance_items(scheme_id, item_type, due_date)` | PSO check runs on every auction create |
| `idx_installment_eligible` | `installment_schedules(enrollment_id, status, due_date)` | AUC-07 eligibility check |
| `idx_transactions_collection_check` | `transactions(enrollment_id, type, status, created_at)` | JOB-01 monthly collection check |
| `idx_enrollments_scheme_status` | `scheme_enrollments(scheme_id, status)` | Used in nearly every scheme-scoped query |

### Concurrent Notifications (Promise.all)
In cron jobs, notifications were sent one-by-one in a loop. For 100 overdue subscribers, that's 100 sequential waits.

**Before:**
```typescript
for (const row of overdue.rows) {
    await sendMockNotification(row.subscriber_id, ...); // waits for each
}
```

**After:**
```typescript
await Promise.all(overdue.rows.flatMap(row => [
    sendMockNotification(row.subscriber_id, ...),
    sendMockNotification(row.owner_id, ...),
]));
```

All notifications fire at the same time. Applied in both `overdueCollections.ts` and `complianceReminders.ts`.

### N+1 Query Fix
In `substitutions/:id/complete` and `transfers/:id/complete`, the old approach fetched the enrollment with one query, then updated it with another. Both routes now use `UPDATE ... RETURNING` to do both in one round-trip.

### Pagination
All list endpoints now accept `?limit=N&offset=N` with a hard cap at 500 rows. Default is 100. Without this, a large chit fund with thousands of records would return everything in one response.

---

## 7. How AUC-07 Works (Auction Eligibility Gate)

Before an auction can be started, the system checks three things:

**1. Active scheme** — the scheme must have `status NOT IN ('CANCELLED', 'COMPLETED', 'DRAFT')`

**2. PSO compliance** — the scheme must have a valid Provisional Savings Order:
```sql
AND EXISTS (
    SELECT 1 FROM compliance_items ci
    WHERE ci.scheme_id = s.id
      AND ci.item_type = 'PSO'
      AND ci.status != 'EXPIRED'
      AND ci.due_date >= CURRENT_DATE
)
```

**3. Installment paid** — the subscriber requesting the auction must have at least one paid installment on record:
```sql
AND EXISTS (
    SELECT 1 FROM installment_schedules ins
    WHERE ins.enrollment_id = se.id
      AND ins.status = 'PAID'
      AND ins.due_date <= CURRENT_DATE
)
```

All three conditions are checked in a single SQL query for efficiency.

---

## 8. How JOB-01 Works (Daily Overdue Collections)

**Runs:** Every day at 9:00 AM IST (configured in `server.ts`)

**What it does:**
1. Queries all ACTIVE enrollments that have no POSTED collection transaction in the current calendar month
2. Sends a notification to the subscriber: "Your installment is due"
3. Sends a notification to the scheme owner: "This ticket has no collection this month"
4. All notifications fire in parallel (not one by one)
5. Logs the run to `audit_log` with `actor_id = NULL` (system action)

**Manual trigger:** `GET /api/admin/run-overdue-collections` (ADMIN/OWNER only) — useful for testing without waiting for the cron.

---

## 9. How Substitution Complete Works

When a substitution is completed (`POST /api/substitutions/:id/complete`), the following happens inside a single database transaction:

1. Original enrollment is marked `SUBSTITUTED`
2. A new enrollment is created for the incoming subscriber with the same ticket number
3. A full installment schedule is generated for the new enrollment (one row per month, based on scheme `monthly_due` and `duration_months`)
4. The substitution record is updated to `COMPLETED`
5. If anything fails, the entire thing rolls back — no partial state

Transfers work the same way, but mark the original enrollment as `TRANSFERRED`.

---

## 10. Operator Action Items (Things Still Needing Human Action)

These cannot be done in code — they require someone with the right credentials to act:

| Item | Status | Action Required |
|---|---|---|
| `RAZORPAY_WEBHOOK_SECRET` | Still set to `test_webhook_secret_123` in `.env` | Replace with real secret from Razorpay dashboard |
| `SMTP_USER` / `SMTP_PASS` | Empty in `.env` | Fill in real email credentials for notification delivery |
| Aadhaar eSign | Mocked (logs a warning) | Post-MVP: integrate real DigiLocker / Aadhaar eSign API for substitution and transfer documents |

---

## 11. Key Constraints and Rules (For Anyone Touching These Files)

- **UUIDs everywhere** — never use `Number()` or `parseInt()` on an ID parameter. All PKs and FKs are UUID strings.
- **`transactions.status`** valid values: `PENDING`, `POSTED`, `FAILED`, `REVERSED` — **`PAID` does not exist**
- **`profiles.kyc_status`** valid values: `PENDING`, `IN_PROGRESS`, `COMPLETED`, `FAILED`, `EXPIRED` — **`REJECTED` does not exist**
- **`profiles.role`** valid values: `OWNER`, `SUBSCRIBER`, `ADMIN`
- **`compliance_items`** has no `is_active` column — always check `status != 'EXPIRED'`
- **`installment_schedules`** uses `enrollment_id` (not `subscription_id`) and `status` (not `installment_status`)
- **ADMIN always bypasses ownership checks** — ownership gates only apply to OWNER role

---

## 12. Summary at a Glance

| Category | Count |
|---|---|
| New route files | 2 |
| New job files | 1 |
| New migration files | 2 |
| Modified files | 9 |
| Bugs fixed | 7 |
| Security issues fixed | Multiple (role gates, ownership checks, SQL injection prevention, data scoping) |
| Performance improvements | 4 indexes + concurrent notifications + N+1 fix + pagination |
| TypeScript errors at completion | 0 |
