# Trustable Backend

> Backend service for **Trustable** — a chit fund management platform built with **Node.js (Express)** and **PostgreSQL**.

---

## 📋 Table of Contents

- [Prerequisites](#prerequisites)
- [Quick Start](#quick-start)
- [Environment Variables](#environment-variables)
- [Database Setup](#database-setup)
- [Migration System](#migration-system)
- [Project Structure](#project-structure)
- [API Documentation](#api-documentation)
- [Testing Strategy](#testing-strategy)
- [Migration Guide for Developers](#migration-guide-for-developers)

---

## 🚀 Prerequisites

Make sure you have the following installed:

| Tool | Version |
|------|---------|
| Node.js | v20+ |
| npm | latest |
| PostgreSQL | v16+ |
| psql CLI | — |

---

## ⚡ Quick Start

```bash
# 1. Clone the repo
git clone <repo-url>
cd backend

# 2. Install dependencies
npm install

# 3. Setup database (schema + seed)
npm run db:setup

# 4. Start server
npm run dev
```

---

## 🔧 Environment Variables

Create a `.env` file in `/backend` with the following:

| Variable | Description | Example |
|----------|-------------|---------|
| `DATABASE_URL` | PostgreSQL connection string | `postgres://user:pass@localhost:5432/trustable` |
| `PORT` | Server port | `5000` |
| `JWT_SECRET` | Secret for authentication | `your-secret-key` |

---

## 🗄️ Database Setup

### 1. Initial Setup

```bash
psql -U postgres -d trustable -f schema.sql
psql -U postgres -d trustable -f seed.sql
```

### 2. Reset Database

```sql
TRUNCATE 
    bids,
    payouts,
    auctions,
    scheme_enrollments,
    schemes,
    companies,
    profiles
CASCADE;
```

### 3. Run Constraint Tests

```bash
psql -U postgres -d trustable -f scripts/db-test.sql
```

### 4. Run Stored Procedure Tests

```bash
psql -U postgres -d trustable -f scripts/procedure-test.sql
```

---

## 🔄 Migration System

We use a simple SQL-based migration system.

### Migration Table

```sql
CREATE TABLE IF NOT EXISTS _migrations (
    id         SERIAL PRIMARY KEY,
    name       VARCHAR(255) NOT NULL UNIQUE,
    applied_at TIMESTAMPTZ DEFAULT NOW()
);
```

### How It Works

```
migrations/
├── 001_initial.sql      ← Full schema (initial state)
├── 002_add_column.sql   ← Incremental changes
└── 003_update_table.sql
```

### Creating a New Migration

```sql
-- migrations/002_add_fcm_token.sql

ALTER TABLE profiles 
ADD COLUMN IF NOT EXISTS fcm_token VARCHAR(500);

INSERT INTO _migrations (name) 
VALUES ('002_add_fcm_token');
```

### Applying Migrations

Run manually via psql:

```bash
psql -U postgres -d trustable -f migrations/002_add_fcm_token.sql
```

### Index Performance Verification

```sql
EXPLAIN ANALYZE SELECT * FROM schemes WHERE owner_id = 'uuid';
```

**Expected Behavior:**
- ✅ Uses **Index Scan** for large datasets
- ℹ️ May use **Seq Scan** for small datasets *(normal)*

---

## 📁 Project Structure

```
backend/
│
├── config/         # DB and app configuration
├── middleware/     # Express middlewares (auth, validation)
├── routes/         # API route definitions
├── services/       # Business logic layer
├── migrations/     # SQL migration files
├── scripts/        # Testing SQL scripts (constraints, procedures)
│
├── schema.sql      # Full DB schema
├── seed.sql        # Seed data
└── server.ts       # Entry point
```

---

## 📖 API Documentation

> *(Link to API docs or Postman collection here)*

---

## 🧪 Testing Strategy

### Constraint Testing
Validates `CHECK`, `UNIQUE`, and `FK` constraints.

```bash
psql -U postgres -d trustable -f scripts/db-test.sql
```

### Procedure Testing

Tests:
- Auction finalization (with bids & no bids)
- Financial calculations
- Payout generation

```bash
psql -U postgres -d trustable -f scripts/procedure-test.sql
```

### Index Testing

Uses `EXPLAIN ANALYZE` to ensure queries use indexes at production-scale data volumes.

---

## 🛠️ Migration Guide for Developers

When making database changes, follow this workflow:

> ⚠️ **DO NOT edit `schema.sql` directly.**

**Step 1** — Create a new file in `/migrations`:

```
migrations/003_add_new_feature.sql
```

**Step 2** — Add your SQL changes and register the migration:

```sql
ALTER TABLE some_table ADD COLUMN new_column VARCHAR(255);

INSERT INTO _migrations (name) VALUES ('003_add_new_feature');
```

**Step 3** — Apply it manually:

```bash
psql -U postgres -d trustable -f migrations/003_add_new_feature.sql
```
