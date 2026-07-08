-- ============================================================
-- TRUSTABLE: Full PostgreSQL Schema v2
-- Multi-tenant chit fund marketplace platform
-- Chit Funds Act 1982 | TN Chit Funds Rules 1984 | DPDP Act 2023
-- Run: psql -U postgres -d trustable -f schema.sql
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================
-- 1. PROFILES (Users — Owners, Subscribers, Admins)
-- Sec 6 CFA (Foreman liability) | UIDAI eKYC | DPDP Act 2023
-- ============================================================
CREATE TABLE IF NOT EXISTS profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE,
    password_hash VARCHAR(255),
    full_name VARCHAR(255),
    phone VARCHAR(20) UNIQUE,
    role VARCHAR(20) NOT NULL DEFAULT 'SUBSCRIBER' CHECK (role IN ('OWNER', 'SUBSCRIBER', 'ADMIN')),
    verification_status VARCHAR(30) DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING', 'SUBMITTED', 'APPROVED', 'REJECTED', 'KYC_PENDING_VERIFICATION')),
    is_proxy BOOLEAN DEFAULT FALSE,
    company_id UUID,
    username VARCHAR(100),
    signup_context VARCHAR(50),

    -- Personal (Sec 6 — Foreman personal KYC)
    gender VARCHAR(10),
    dob DATE,
    marital_status VARCHAR(20),
    nationality VARCHAR(50) DEFAULT 'Indian',

    -- Sensitive fields — stored encrypted (DPDP Act 2023)
    -- Application layer must encrypt before INSERT, decrypt after SELECT
    pan_number_encrypted VARCHAR(500),         -- Encrypted PAN
    aadhaar_number_masked VARCHAR(20),          -- Only last 4 digits stored: XXXX-XXXX-1234
    aadhaar_reference_id VARCHAR(255),          -- UIDAI eKYC reference (NOT the Aadhaar number)
    bank_account_encrypted VARCHAR(500),        -- Encrypted bank account number
    ifsc_code VARCHAR(20),
    bank_name VARCHAR(255),
    account_type VARCHAR(20),
    bank_verified BOOLEAN DEFAULT FALSE,
    bank_penny_drop_ref VARCHAR(100),

    -- Permanent Address
    perm_address_line1 VARCHAR(255),
    perm_address_line2 VARCHAR(255),
    perm_city VARCHAR(100),
    perm_district VARCHAR(100),
    perm_state VARCHAR(100),
    perm_pincode VARCHAR(10),

    -- Present Address
    pres_address_line1 VARCHAR(255),
    pres_address_line2 VARCHAR(255),
    pres_city VARCHAR(100),
    pres_district VARCHAR(100),
    pres_state VARCHAR(100),
    pres_pincode VARCHAR(10),

    -- Employment / Professional (Subscriber workbook Step 1b)
    occupation_type VARCHAR(30) CHECK (occupation_type IN ('SALARIED', 'BUSINESS_OWNER', 'FREELANCER', 'HOMEMAKER', 'RETIRED')),
    employment_status VARCHAR(50),
    employer_name VARCHAR(255),
    designation VARCHAR(100),
    years_experience INTEGER,
    monthly_income NUMERIC(12,2) DEFAULT 0,
    business_name VARCHAR(255),
    business_industry VARCHAR(100),
    gig_platform_profile VARCHAR(500),
    pension_type VARCHAR(50),

    -- KYC
    kyc_status VARCHAR(30) DEFAULT 'PENDING' CHECK (kyc_status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'EXPIRED')),
    kyc_completed_at TIMESTAMPTZ,
    kyc_method VARCHAR(30),                    -- 'AADHAAR_OTP', 'OFFLINE_XML', 'VIDEO_KYC', 'MANUAL'
    ekyc_provider_ref VARCHAR(255),            -- DigiLocker/CAMS/IDfy reference

    -- Platform metadata
    language_preference VARCHAR(10) DEFAULT 'en',
    city VARCHAR(100),
    entered_by UUID,                            -- For offline onboarding: owner_id who entered data
    entered_at TIMESTAMPTZ,
    entered_ip INET,

    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 2. COMPANIES (Chit Fund Companies)
-- Sec 3-6 CFA | Companies Act 2013
-- ============================================================
CREATE TABLE IF NOT EXISTS companies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    name VARCHAR(255),
    company_name VARCHAR(255),
    cin VARCHAR(50),                            -- MCA21 CIN
    cin_verified BOOLEAN DEFAULT FALSE,
    cin_verification_result JSONB,              -- MCA21 API response
    name_contains_chit BOOLEAN DEFAULT FALSE,   -- Sec 3 CFA: name must contain chit/chitty/kuri
    moa_chit_object BOOLEAN DEFAULT FALSE,      -- MOA object clause check

    pan_number_encrypted VARCHAR(500),
    gst_number VARCHAR(30),
    gst_verified BOOLEAN DEFAULT FALSE,
    gst_verification_result JSONB,

    -- PSO Registration (Sec 4 CFA)
    pso_registration_number VARCHAR(100),
    pso_registration_date DATE,
    pso_expiry_date DATE,
    pso_status VARCHAR(20) DEFAULT 'PENDING' CHECK (pso_status IN ('PENDING', 'ACTIVE', 'EXPIRED', 'RENEWAL_PENDING')),

    -- Banking (must be Current account — RBI guidelines)
    bank_name VARCHAR(255),
    bank_account_encrypted VARCHAR(500),
    ifsc_code VARCHAR(20),
    branch_name VARCHAR(255),
    account_type VARCHAR(20) DEFAULT 'CURRENT',
    bank_verified BOOLEAN DEFAULT FALSE,
    bank_penny_drop_ref VARCHAR(100),

    status VARCHAR(30) DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'SUSPENDED')),
    approved_by UUID,                           -- Admin who approved
    approved_at TIMESTAMPTZ,

    -- Logo
    logo_path VARCHAR(500),

    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE profiles DROP CONSTRAINT IF EXISTS fk_profiles_company;
ALTER TABLE profiles ADD CONSTRAINT fk_profiles_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE SET NULL;

-- ============================================================
-- 3. CONSENT RECORDS (DPDP Act 2023 | UIDAI Policy)
-- Every consent event stored with timestamp + IP
-- ============================================================
CREATE TABLE IF NOT EXISTS consent_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    consent_type VARCHAR(50) NOT NULL,          -- 'AADHAAR_EKYC', 'KYC_DATA_SHARING', 'TERMS_AND_CONDITIONS', 'PRIVACY_POLICY', 'DPDP_OFFLINE_ONBOARD'
    consent_given BOOLEAN NOT NULL DEFAULT TRUE,
    consent_text TEXT,                          -- What exactly was consented to
    related_entity_type VARCHAR(30),            -- 'SCHEME', 'COMPANY', 'PLATFORM'
    related_entity_id UUID,                     -- scheme_id, company_id, etc.
    ip_address INET,
    user_agent TEXT,
    device_fingerprint VARCHAR(255),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 4. SCHEMES (Chit Schemes)
-- Sec 4-12 CFA | TN Chit Funds Rules 1984
-- ============================================================
CREATE TABLE IF NOT EXISTS schemes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    company_id UUID REFERENCES companies(id),
    name VARCHAR(255) NOT NULL,
    chit_id VARCHAR(50),                        -- Chit Group ID
    pso_number VARCHAR(50),                     -- Registrar-issued PSO number

    -- Financial params (Sec 11, Sec 17 CFA)
    chit_value NUMERIC(14,2) NOT NULL,
    members_count INTEGER NOT NULL,
    duration_months INTEGER NOT NULL,           -- Must equal members_count (Sec 2(b))
    monthly_due NUMERIC(12,2) NOT NULL,
    foreman_commission NUMERIC(5,2) DEFAULT 5.0 CHECK (foreman_commission <= 7.0),  -- Sec 17: HARD CAP 5% (7% if TN notified)

    start_date DATE,
    status VARCHAR(30) DEFAULT 'DRAFT' CHECK (status IN (
        'DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REGISTRAR_FILING',
        'ENROLLMENT_OPEN', 'COMMENCEMENT_PENDING', 'ACTIVE', 'COMPLETED', 'CLOSED'
    )),

    -- Auction rules (Part of Chit Agreement — Sec 27-28)
    auction_day INTEGER,                        -- Fixed monthly date
    due_day INTEGER,
    auction_freq VARCHAR(20) DEFAULT 'Monthly',
    auction_duration_mins INTEGER DEFAULT 20,
    discount_min NUMERIC(5,2) DEFAULT 0,        -- Min bid range
    discount_max NUMERIC(5,2) DEFAULT 30.0,     -- Max discount (TN: typically 30%)

    -- Default & Late rules
    grace_period_days INTEGER DEFAULT 5,
    late_fee NUMERIC(10,2) DEFAULT 0,           -- Per day late fee
    default_status_period INTEGER DEFAULT 45,   -- Days after which Late → DEFAULT (triggers 14-day notice)
    default_notice_period INTEGER DEFAULT 14,

    -- Security requirement (Sec 30 — NON-WAIVABLE)
    security_type VARCHAR(50) DEFAULT 'GUARANTOR' CHECK (security_type IN ('GUARANTOR', 'FD', 'PROPERTY', 'PLATFORM_BACKED')),

    -- Scheme Readiness Gates (7 gates per KT doc)
    gate_form1_uploaded BOOLEAN DEFAULT FALSE,           -- Form I (Prior Sanction)
    gate_fd_receipt_uploaded BOOLEAN DEFAULT FALSE,       -- FD Receipt
    gate_chit_agreement_signed BOOLEAN DEFAULT FALSE,     -- Chit Agreement eSigned
    gate_registration_cert_uploaded BOOLEAN DEFAULT FALSE, -- Scheme Registration Certificate
    gate_commencement_cert_uploaded BOOLEAN DEFAULT FALSE, -- Certificate of Commencement (HARD gate for auction)
    gate_pso_valid BOOLEAN DEFAULT FALSE,                 -- PSO Registration active
    gate_all_subscribers_signed BOOLEAN DEFAULT FALSE,    -- All subscribers eSigned agreements

    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 5. SCHEME ENROLLMENTS
-- Sec 16 CFA
-- ============================================================
CREATE TABLE IF NOT EXISTS scheme_enrollments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scheme_id UUID NOT NULL REFERENCES schemes(id) ON DELETE CASCADE,
    subscriber_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    ticket_number INTEGER,
    enrollment_type VARCHAR(20) DEFAULT 'ONLINE' CHECK (enrollment_type IN ('ONLINE', 'OFFLINE', 'HYBRID')),
    status VARCHAR(20) DEFAULT 'ACTIVE' CHECK (status IN ('PENDING_AGREEMENT', 'ACTIVE', 'PRIZED', 'DEFAULTED', 'COMPLETED', 'TRANSFERRED', 'SUBSTITUTED', 'LATE', 'DEFAULT')),

    -- Agreement tracking
    agreement_signed_by_subscriber BOOLEAN DEFAULT FALSE,
    agreement_signed_at TIMESTAMPTZ,
    agreement_signed_by_foreman BOOLEAN DEFAULT FALSE,
    foreman_signed_at TIMESTAMPTZ,
    agreement_document_id UUID,                 -- FK to documents table
    membership_certificate_id UUID,             -- FK to documents table

    -- NACH/UPI mandate
    payment_mandate_type VARCHAR(20),           -- 'NACH', 'UPI_AUTOPAY', 'MANUAL'
    payment_mandate_id VARCHAR(100),            -- External mandate reference
    payment_mandate_active BOOLEAN DEFAULT FALSE,

    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 6. SCHEME JOIN REQUESTS
-- ============================================================
CREATE TABLE IF NOT EXISTS scheme_join_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scheme_id UUID NOT NULL REFERENCES schemes(id) ON DELETE CASCADE,
    subscriber_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    status VARCHAR(20) DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'WAITLISTED', 'WITHDRAWN')),
    owner_notes TEXT,
    requested_at TIMESTAMPTZ DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ,
    reviewed_by UUID,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(scheme_id, subscriber_id)
);

-- ============================================================
-- 7. SCHEME NOMINEES (Mandatory per CFA)
-- ============================================================
CREATE TABLE IF NOT EXISTS scheme_nominees (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    enrollment_id UUID NOT NULL REFERENCES scheme_enrollments(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    relationship VARCHAR(100),
    dob DATE,
    gender VARCHAR(10),
    phone VARCHAR(20),
    email VARCHAR(255),
    aadhaar_number_masked VARCHAR(20),
    pan_number_encrypted VARCHAR(500),
    address TEXT,
    is_minor BOOLEAN DEFAULT FALSE,
    guardian_name VARCHAR(255),                  -- If minor nominee
    guardian_relationship VARCHAR(100),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 8. AUCTIONS
-- Sec 24-29 CFA | TN Rules (7-day notice)
-- ============================================================
CREATE TABLE IF NOT EXISTS auctions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scheme_id UUID NOT NULL REFERENCES schemes(id) ON DELETE CASCADE,
    auction_number INTEGER NOT NULL,
    auction_date TIMESTAMPTZ,
    status VARCHAR(20) DEFAULT 'UPCOMING' CHECK (status IN ('UPCOMING', 'NOTICE_SENT', 'LIVE', 'COMPLETED', 'CANCELLED', 'RESCHEDULED')),

    -- Auction mode
    auction_mode VARCHAR(20) DEFAULT 'SEALED_BID' CHECK (auction_mode IN ('SEALED_BID', 'OPEN_BID', 'DRAW_OF_LOTS')),
    eligible_count INTEGER DEFAULT 0,

    -- Result
    winner_enrollment_id UUID REFERENCES scheme_enrollments(id),
    winning_bid NUMERIC(14,2),
    foreman_commission_amount NUMERIC(14,2),
    dividend_amount NUMERIC(14,2),              -- Per non-prized subscriber
    net_prize NUMERIC(14,2),                    -- Chit Value - Discount - Commission
    payout_status VARCHAR(20),
    draw_of_lots BOOLEAN DEFAULT FALSE,         -- Sec 28: was draw used?
    tie_resolution_method VARCHAR(30),          -- 'FIRST_COME', 'DRAW_OF_LOTS'

    -- Auction Minutes (Sec 20 — STATUTORY)
    minutes_generated BOOLEAN DEFAULT FALSE,
    minutes_document_id UUID,                   -- FK to documents
    minutes_signed BOOLEAN DEFAULT FALSE,
    minutes_signed_at TIMESTAMPTZ,
    minutes_esign_ref VARCHAR(255),

    -- Notice tracking
    notice_sent_at TIMESTAMPTZ,
    notice_document_id UUID,

    -- Audit hash (tamper-proof)
    audit_hash VARCHAR(128),

    auction_history JSONB,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 9. BIDS
-- ============================================================
CREATE TABLE IF NOT EXISTS bids (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auction_id UUID NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
    enrollment_id UUID NOT NULL REFERENCES scheme_enrollments(id) ON DELETE CASCADE,
    amount NUMERIC(14,2) NOT NULL,              -- The prize amount subscriber is willing to accept
    bid_type VARCHAR(20) DEFAULT 'ONLINE' CHECK (bid_type IN ('ONLINE', 'OFFLINE', 'PROXY')),
    entered_by UUID,                            -- For PROXY: the owner_id who entered it
    proxy_bid_slip_document_id UUID,            -- Physical bid slip scan for proxy
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 10. PROXY BIDS (Auto-bidding config)
-- ============================================================
CREATE TABLE IF NOT EXISTS proxy_bids (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auction_id UUID NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
    enrollment_id UUID NOT NULL REFERENCES scheme_enrollments(id) ON DELETE CASCADE,
    max_amount NUMERIC(14,2) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(auction_id, enrollment_id)
);

-- ============================================================
-- 11. PAYOUTS
-- Sec 29-31 CFA | Sec 30 Security (NON-WAIVABLE)
-- ============================================================
CREATE TABLE IF NOT EXISTS payouts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auction_id UUID NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
    enrollment_id UUID NOT NULL REFERENCES scheme_enrollments(id) ON DELETE CASCADE,
    scheme_id UUID REFERENCES schemes(id),

    -- Financial
    gross_prize NUMERIC(14,2) NOT NULL,         -- Winning bid amount (prize)
    foreman_commission NUMERIC(14,2) DEFAULT 0,
    gst_on_commission NUMERIC(14,2) DEFAULT 0,  -- 18% GST on commission
    tds_amount NUMERIC(14,2) DEFAULT 0,         -- TDS under Sec 194 IT Act (if applicable)
    net_prize NUMERIC(14,2) NOT NULL,           -- What winner actually receives

    -- 4-Step Payout Flow
    status VARCHAR(30) DEFAULT 'PENDING' CHECK (status IN (
        'PENDING', 'STEP1_REVIEWED', 'STEP2_SECURITY_VERIFIED',
        'STEP3_DEED_SIGNED', 'STEP4_TRANSFER_INITIATED',
        'COMPLETED', 'CANCELLED'
    )),
    current_step INTEGER DEFAULT 0,
    due_date TIMESTAMPTZ,

    -- Step 2: Sec 30 Security (NON-WAIVABLE GATE)
    security_type VARCHAR(30),                   -- 'GUARANTOR', 'FD', 'PROPERTY', 'PLATFORM_BACKED'
    security_verified BOOLEAN DEFAULT FALSE,
    security_verified_at TIMESTAMPTZ,

    -- Guarantor details
    guarantor_name VARCHAR(255),
    guarantor_phone VARCHAR(20),
    guarantor_email VARCHAR(255),
    guarantor_aadhaar_masked VARCHAR(20),
    guarantor_income NUMERIC(12,2),
    guarantor_address TEXT,
    guarantor_ekyc_ref VARCHAR(255),
    guarantor_esign_ref VARCHAR(255),
    guarantor_surety_document_id UUID,          -- FK to documents

    -- FD Security (alternative)
    fd_receipt_document_id UUID,
    fd_bank_name VARCHAR(255),
    fd_number VARCHAR(100),
    fd_lien_letter_document_id UUID,

    -- Step 3: Transfer Deed / Declaration
    payout_mode VARCHAR(20),
    declaration_document_id UUID,               -- Subscriber Declaration Form
    foreman_esign_ref VARCHAR(255),
    declaration_stamp_duty_paid BOOLEAN DEFAULT FALSE,

    -- Step 4: Bank Transfer
    prize_utr VARCHAR(100),                     -- UTR for prize transfer
    dividend_batch_id VARCHAR(100),             -- Batch reference for dividend transfers
    processed_at TIMESTAMPTZ,

    -- GST Invoice
    gst_invoice_document_id UUID,

    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 12. DIVIDEND TRANSFERS (Per non-prized subscriber per auction)
-- ============================================================
CREATE TABLE IF NOT EXISTS dividend_transfers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payout_id UUID NOT NULL REFERENCES payouts(id) ON DELETE CASCADE,
    enrollment_id UUID NOT NULL REFERENCES scheme_enrollments(id),
    amount NUMERIC(14,2) NOT NULL,
    utr VARCHAR(100),
    status VARCHAR(20) DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED')),
    transferred_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 13. TRANSACTIONS (Day Book / Financial Ledger)
-- Sec 23 CFA | PMLA 2002 (8-year retention)
-- ============================================================
CREATE TABLE IF NOT EXISTS transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scheme_id UUID REFERENCES schemes(id),
    enrollment_id UUID REFERENCES scheme_enrollments(id),
    amount NUMERIC(14,2) NOT NULL,
    payment_date DATE DEFAULT CURRENT_DATE,
    due_date DATE,
    mode VARCHAR(30),                           -- 'UPI', 'NACH', 'NET_BANKING', 'DEBIT_CARD', 'CASH', 'CHEQUE'
    type VARCHAR(30) DEFAULT 'COLLECTION' CHECK (type IN (
        'COLLECTION', 'LATE_FEE', 'PRIZE_PAYOUT', 'DIVIDEND', 'REFUND',
        'COMMISSION', 'GST', 'SECURITY_DEPOSIT', 'ARREARS'
    )),
    status VARCHAR(20) DEFAULT 'POSTED' CHECK (status IN ('PENDING', 'POSTED', 'FAILED', 'REVERSED')),
    utr VARCHAR(100),
    payment_gateway_ref VARCHAR(255),
    gateway_order_id VARCHAR(255),
    gateway_payment_id VARCHAR(255),
    ledger_posted BOOLEAN DEFAULT TRUE,

    -- Late tracking
    days_late INTEGER DEFAULT 0,
    late_fee_amount NUMERIC(10,2) DEFAULT 0,

    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 14. DOCUMENTS (All uploaded/generated docs)
-- IT Act 2000 Sec 65B | PMLA 2002 (8-year retention)
-- ============================================================
CREATE TABLE IF NOT EXISTS documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES profiles(id),
    enrollment_id UUID REFERENCES scheme_enrollments(id),
    scheme_id UUID REFERENCES schemes(id),
    auction_id UUID,
    payout_id UUID,

    document_type VARCHAR(80) NOT NULL,         -- See Master Document Registry categories
    document_category VARCHAR(30),              -- 'REGISTRATION', 'SCHEME_FILING', 'SUBSCRIBER_KYC', 'AUCTION', 'PAYOUT', 'COMPLIANCE', 'CLOSURE'
    file_path VARCHAR(500) NOT NULL,
    file_name VARCHAR(255),
    file_size INTEGER,
    mime_type VARCHAR(100),

    status VARCHAR(30) DEFAULT 'UPLOADED' CHECK (status IN (
        'UPLOADED', 'SUBMITTED', 'VERIFIED', 'APPROVED', 'REJECTED',
        'PENDING_SIGN', 'SIGNED', 'FILED', 'ACKNOWLEDGED'
    )),

    -- eSign tracking
    esign_required BOOLEAN DEFAULT FALSE,
    esign_completed BOOLEAN DEFAULT FALSE,
    esign_ref VARCHAR(255),
    esign_provider VARCHAR(50),                 -- 'DIGIO', 'EMUDHRA', 'NSDL'
    esigned_by UUID,
    esigned_at TIMESTAMPTZ,

    -- Tamper-proof hash (Sec 65B Evidence Act)
    content_hash VARCHAR(128),                  -- SHA-256 hash of file

    -- Retention
    retention_years INTEGER DEFAULT 8,          -- PMLA 2002: 8 years
    retention_expiry DATE,

    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 15. COMPLIANCE ITEMS (PSO, FD, Filings tracking)
-- TN Rules 1984 | Sec 35 CFA
-- ============================================================
CREATE TABLE IF NOT EXISTS compliance_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID REFERENCES companies(id),
    scheme_id UUID REFERENCES schemes(id),
    item_type VARCHAR(50) NOT NULL,             -- 'PSO_REGISTRATION', 'FD_RECEIPT', 'FORM_III', 'ANNUAL_RETURN', 'COMMENCEMENT_CERT', etc.
    description TEXT,
    due_date DATE,
    filed_date DATE,
    status VARCHAR(30) DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'FILED', 'ACKNOWLEDGED', 'OVERDUE', 'EXPIRED', 'RENEWED', 'ACTIVE')),
    document_id UUID REFERENCES documents(id),
    alert_60_day_sent BOOLEAN DEFAULT FALSE,
    alert_30_day_sent BOOLEAN DEFAULT FALSE,
    alert_7_day_sent BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 16. DEFAULT NOTICES (Sec 32 CFA — 14-day mandatory notice)
-- ============================================================
CREATE TABLE IF NOT EXISTS default_notices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    enrollment_id UUID NOT NULL REFERENCES scheme_enrollments(id) ON DELETE CASCADE,
    scheme_id UUID NOT NULL REFERENCES schemes(id),
    notice_type VARCHAR(30) DEFAULT 'DEFAULT' CHECK (notice_type IN ('DEFAULT', 'SUBSTITUTION')),
    arrears_amount NUMERIC(14,2),
    penalty_amount NUMERIC(14,2),
    notice_date TIMESTAMPTZ DEFAULT NOW(),
    cure_deadline TIMESTAMPTZ,                  -- notice_date + 14 days
    notice_served_sms BOOLEAN DEFAULT FALSE,
    notice_served_email BOOLEAN DEFAULT FALSE,
    notice_served_app BOOLEAN DEFAULT FALSE,
    subscriber_id UUID REFERENCES profiles(id),
    notice_document_id UUID REFERENCES documents(id),
    foreman_esign_ref VARCHAR(255),
    status VARCHAR(30) DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'PENDING_SIGN', 'CURED', 'EXPIRED', 'SUBSTITUTION_INITIATED')),
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 17. SUBSCRIBER TRANSFERS (Sec 24 CFA — Voluntary)
-- ============================================================
CREATE TABLE IF NOT EXISTS subscriber_transfers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scheme_id UUID NOT NULL REFERENCES schemes(id),
    enrollment_id UUID NOT NULL REFERENCES scheme_enrollments(id),
    transferor_id UUID NOT NULL REFERENCES profiles(id),       -- Original subscriber
    transferee_id UUID NOT NULL REFERENCES profiles(id),       -- New subscriber
    status VARCHAR(30) DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'KYC_PENDING', 'DEED_PENDING', 'DEED_SIGNED', 'FILED_WITH_REGISTRAR', 'COMPLETED', 'REJECTED')),

    -- Transfer Deed (3-party eSign: Transferor + Transferee + Foreman)
    transfer_deed_document_id UUID REFERENCES documents(id),
    transferor_esign_ref VARCHAR(255),
    transferee_esign_ref VARCHAR(255),
    foreman_esign_ref VARCHAR(255),

    -- Registrar filing
    registrar_filing_date DATE,
    registrar_acknowledgement_document_id UUID,
    stamp_duty_paid BOOLEAN DEFAULT FALSE,

    requested_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 18. SUBSCRIBER SUBSTITUTIONS (Sec 32 CFA — Owner-initiated)
-- ============================================================
CREATE TABLE IF NOT EXISTS subscriber_substitutions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scheme_id UUID NOT NULL REFERENCES schemes(id),
    default_notice_id UUID NOT NULL REFERENCES default_notices(id),
    original_enrollment_id UUID NOT NULL REFERENCES scheme_enrollments(id),
    original_subscriber_id UUID NOT NULL REFERENCES profiles(id),
    new_subscriber_id UUID REFERENCES profiles(id),
    new_enrollment_id UUID REFERENCES scheme_enrollments(id),
    status VARCHAR(30) DEFAULT 'NOTICE_PERIOD' CHECK (status IN ('NOTICE_PERIOD', 'NEW_KYC_PENDING', 'ARREARS_PENDING', 'DEED_SIGNED', 'FILED_WITH_REGISTRAR', 'COMPLETED', 'CANCELLED')),

    arrears_amount NUMERIC(14,2),
    penalty_amount NUMERIC(14,2),
    refund_to_original NUMERIC(14,2),
    refund_utr VARCHAR(100),

    substitution_order_document_id UUID REFERENCES documents(id),
    foreman_esign_ref VARCHAR(255),
    registrar_filing_date DATE,

    notice_period_ends_at TIMESTAMPTZ,         -- 14 days after default notice
    created_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

-- ============================================================
-- 19. REMINDERS (Dashboard alerts)
-- ============================================================
CREATE TABLE IF NOT EXISTS reminders (
    id SERIAL PRIMARY KEY,
    owner_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    scheme_id UUID REFERENCES schemes(id),
    title VARCHAR(255) NOT NULL,
    description TEXT,
    priority VARCHAR(10) DEFAULT 'High' CHECK (priority IN ('High', 'Medium', 'Low')),
    reminder_type VARCHAR(50),                  -- 'AUCTION_DUE', 'MINUTES_UNSIGNED', 'PAYOUT_PENDING', 'PSO_RENEWAL', 'FORM_III_DUE', 'COMMENCEMENT_PENDING', 'FD_EXPIRY', 'CUSTOM'
    date DATE,
    time VARCHAR(10),
    completed BOOLEAN DEFAULT FALSE,
    auto_generated BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 20. AUDIT LOG (PMLA 2002 | Sec 65B Evidence Act)
-- Immutable append-only log
-- ============================================================
CREATE TABLE IF NOT EXISTS audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID,                              -- Who performed the action
    user_id UUID,                               -- Alias for actor_id (used by documents.ts esign)
    actor_role VARCHAR(20),
    action VARCHAR(100) NOT NULL,               -- 'LOGIN', 'SCHEME_CREATED', 'BID_PLACED', 'PAYOUT_INITIATED', etc.
    entity_type VARCHAR(50),                    -- 'PROFILE', 'SCHEME', 'AUCTION', 'BID', 'PAYOUT', etc.
    entity_id UUID,
    old_data JSONB,
    new_data JSONB,
    ip_address INET,
    user_agent TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 21. NOTIFICATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    title VARCHAR(255) NOT NULL,
    body TEXT,
    channel VARCHAR(20) DEFAULT 'IN_APP' CHECK (channel IN ('IN_APP', 'PUSH', 'SMS', 'EMAIL')),
    notification_type VARCHAR(50),              -- Maps to notification framework in subscriber workbook
    related_entity_type VARCHAR(30),
    related_entity_id UUID,
    read BOOLEAN DEFAULT FALSE,
    sent_at TIMESTAMPTZ DEFAULT NOW(),
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 22. MESSAGES (In-App Chat — Subscriber <-> Owner)
-- ============================================================
CREATE TABLE IF NOT EXISTS messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_id UUID NOT NULL REFERENCES profiles(id),
    receiver_id UUID NOT NULL REFERENCES profiles(id),
    scheme_id UUID REFERENCES schemes(id),
    content TEXT NOT NULL,
    message_type VARCHAR(20) DEFAULT 'TEXT' CHECK (message_type IN ('TEXT', 'FILE', 'SYSTEM')),
    file_path VARCHAR(500),
    read BOOLEAN DEFAULT FALSE,
    flagged BOOLEAN DEFAULT FALSE,
    flagged_reason TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 23. GST INVOICES (Auto-generated per auction on foreman commission)
-- ============================================================
CREATE TABLE IF NOT EXISTS gst_invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id),
    scheme_id UUID NOT NULL REFERENCES schemes(id),
    auction_id UUID NOT NULL REFERENCES auctions(id),
    invoice_number VARCHAR(50) NOT NULL,
    invoice_date DATE DEFAULT CURRENT_DATE,
    commission_amount NUMERIC(14,2) NOT NULL,
    gst_rate NUMERIC(5,2) DEFAULT 18.0,
    cgst NUMERIC(14,2),
    sgst NUMERIC(14,2),
    igst NUMERIC(14,2),
    total_tax NUMERIC(14,2),
    total_amount NUMERIC(14,2),
    document_id UUID REFERENCES documents(id),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- STORED PROCEDURES
-- ============================================================

-- FINALIZE AUCTION (Lowest bid / highest discount wins — Sec 27)
DROP FUNCTION IF EXISTS finalize_auction(UUID);
CREATE OR REPLACE FUNCTION finalize_auction(p_scheme_id UUID)
RETURNS TABLE (
    winner_id UUID,
    ticket_id INT,
    winning_amount NUMERIC
) AS $$
DECLARE
    v_auction_id UUID;
    v_winner_id UUID;
    v_winning_amount NUMERIC;
    v_ticket_id INT;
    v_dividend_amount NUMERIC;
    v_chit_value NUMERIC;
    v_commission_percent NUMERIC;
    v_commission_amount NUMERIC;
    v_actual_discount NUMERIC;
    v_net_prize NUMERIC;
    v_members_count INT;
    v_auction_number INT;
    v_duration_months INT;
    v_auction_day INT;
    v_current_auction_date TIMESTAMPTZ;
    v_next_auction_date TIMESTAMPTZ;
    v_draw_used BOOLEAN := FALSE;
BEGIN
    -- Find current LIVE/UPCOMING auction
    SELECT a.id, a.auction_number, a.auction_date, s.chit_value, s.foreman_commission, s.members_count, s.duration_months, s.auction_day
    INTO v_auction_id, v_auction_number, v_current_auction_date, v_chit_value, v_commission_percent, v_members_count, v_duration_months, v_auction_day
    FROM auctions a JOIN schemes s ON a.scheme_id = s.id
    WHERE a.scheme_id = p_scheme_id AND a.status IN ('LIVE', 'UPCOMING')
    ORDER BY a.auction_number ASC LIMIT 1;

    IF v_auction_id IS NULL THEN RETURN; END IF;

    -- Determine Winner: LOWEST bid wins (Sec 27)
    SELECT enrollment_id, amount
    INTO v_winner_id, v_winning_amount
    FROM bids WHERE auction_id = v_auction_id
    ORDER BY amount ASC, created_at ASC  -- Tie: first bid wins
    LIMIT 1;

    -- No bids: Draw of lots among non-prized eligible (Sec 28)
    IF v_winner_id IS NULL THEN
        SELECT id INTO v_winner_id
        FROM scheme_enrollments
        WHERE scheme_id = p_scheme_id AND status = 'ACTIVE'
        ORDER BY random() LIMIT 1;
        v_winning_amount := v_chit_value;
        v_draw_used := TRUE;
    END IF;

    -- Financial calculations
    v_commission_amount := (v_chit_value * v_commission_percent) / 100;
    v_actual_discount := v_chit_value - v_winning_amount;
    v_net_prize := v_winning_amount - v_commission_amount;
    v_dividend_amount := GREATEST(0, (v_actual_discount - v_commission_amount) / NULLIF(v_members_count, 0));

    SELECT ticket_number INTO v_ticket_id FROM scheme_enrollments WHERE id = v_winner_id;

    -- Update auction
    UPDATE auctions SET
        status = 'COMPLETED',
        winner_enrollment_id = v_winner_id,
        winning_bid = v_winning_amount,
        foreman_commission_amount = v_commission_amount,
        dividend_amount = v_dividend_amount,
        net_prize = v_net_prize,
        payout_status = 'PENDING',
        draw_of_lots = v_draw_used,
        eligible_count = (SELECT COUNT(*) FROM scheme_enrollments WHERE scheme_id = p_scheme_id AND status = 'ACTIVE')
    WHERE id = v_auction_id;

    -- Mark winner as PRIZED
    UPDATE scheme_enrollments SET status = 'PRIZED' WHERE id = v_winner_id;

    -- Create payout record
    INSERT INTO payouts (auction_id, enrollment_id, scheme_id, gross_prize, foreman_commission, gst_on_commission, net_prize, status, due_date, security_type)
    SELECT v_auction_id, v_winner_id, p_scheme_id, v_winning_amount, v_commission_amount,
           v_commission_amount * 0.18, v_net_prize, 'PENDING', NOW() + interval '7 days', s.security_type
    FROM schemes s WHERE s.id = p_scheme_id;

    -- Auto-schedule next auction
    IF v_auction_number < v_duration_months THEN
        v_next_auction_date := v_current_auction_date + interval '1 month';
        BEGIN
            v_next_auction_date := make_date(
                EXTRACT(YEAR FROM v_next_auction_date)::integer,
                EXTRACT(MONTH FROM v_next_auction_date)::integer,
                v_auction_day
            ) + (v_current_auction_date::time);
        EXCEPTION WHEN OTHERS THEN
            v_next_auction_date := date(v_next_auction_date) + (v_current_auction_date::time);
        END;
        INSERT INTO auctions (scheme_id, auction_number, auction_date, status)
        VALUES (p_scheme_id, v_auction_number + 1, v_next_auction_date, 'UPCOMING');
    END IF;

    RETURN QUERY SELECT v_winner_id, v_ticket_id, v_winning_amount;
END;
$$ LANGUAGE plpgsql;

-- FINALIZE PAYOUT
DROP FUNCTION IF EXISTS finalize_payout(UUID, VARCHAR);
CREATE OR REPLACE FUNCTION finalize_payout(p_payout_id UUID, p_txn_ref VARCHAR DEFAULT 'AUTO_REF')
RETURNS VOID AS $$
BEGIN
    UPDATE payouts SET
        status = 'COMPLETED',
        prize_utr = p_txn_ref,
        processed_at = NOW()
    WHERE id = p_payout_id;
END;
$$ LANGUAGE plpgsql;

-- ============================================================
-- INDEXES
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_profiles_email ON profiles(email);
CREATE INDEX IF NOT EXISTS idx_profiles_phone ON profiles(phone);
CREATE INDEX IF NOT EXISTS idx_profiles_role ON profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_company ON profiles(company_id);

CREATE INDEX IF NOT EXISTS idx_companies_owner ON companies(owner_id);
CREATE INDEX IF NOT EXISTS idx_companies_pso_expiry ON companies(pso_expiry_date);

CREATE INDEX IF NOT EXISTS idx_schemes_owner ON schemes(owner_id);
CREATE INDEX IF NOT EXISTS idx_schemes_company ON schemes(company_id);
CREATE INDEX IF NOT EXISTS idx_schemes_status ON schemes(status);

CREATE INDEX IF NOT EXISTS idx_enrollments_scheme ON scheme_enrollments(scheme_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_subscriber ON scheme_enrollments(subscriber_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_status ON scheme_enrollments(status);

CREATE INDEX IF NOT EXISTS idx_join_requests_scheme ON scheme_join_requests(scheme_id);
CREATE INDEX IF NOT EXISTS idx_join_requests_subscriber ON scheme_join_requests(subscriber_id);

CREATE INDEX IF NOT EXISTS idx_auctions_scheme ON auctions(scheme_id);
CREATE INDEX IF NOT EXISTS idx_auctions_status ON auctions(status);

CREATE INDEX IF NOT EXISTS idx_bids_auction ON bids(auction_id);

CREATE INDEX IF NOT EXISTS idx_proxy_bids_auction ON proxy_bids(auction_id);

CREATE INDEX IF NOT EXISTS idx_payouts_auction ON payouts(auction_id);
CREATE INDEX IF NOT EXISTS idx_payouts_scheme ON payouts(scheme_id);
CREATE INDEX IF NOT EXISTS idx_payouts_status ON payouts(status);

CREATE INDEX IF NOT EXISTS idx_transactions_enrollment ON transactions(enrollment_id);
CREATE INDEX IF NOT EXISTS idx_transactions_scheme ON transactions(scheme_id);
CREATE INDEX IF NOT EXISTS idx_transactions_type ON transactions(type);

CREATE INDEX IF NOT EXISTS idx_documents_owner ON documents(owner_id);
CREATE INDEX IF NOT EXISTS idx_documents_scheme ON documents(scheme_id);
CREATE INDEX IF NOT EXISTS idx_documents_type ON documents(document_type);

CREATE INDEX IF NOT EXISTS idx_compliance_company ON compliance_items(company_id);
CREATE INDEX IF NOT EXISTS idx_compliance_scheme ON compliance_items(scheme_id);
CREATE INDEX IF NOT EXISTS idx_compliance_due ON compliance_items(due_date);

CREATE INDEX IF NOT EXISTS idx_default_notices_enrollment ON default_notices(enrollment_id);

CREATE INDEX IF NOT EXISTS idx_reminders_owner ON reminders(owner_id);

CREATE INDEX IF NOT EXISTS idx_audit_log_actor ON audit_log(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON audit_log(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_id);
CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(recipient_id, read);

CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id);
CREATE INDEX IF NOT EXISTS idx_messages_receiver ON messages(receiver_id);
CREATE INDEX IF NOT EXISTS idx_messages_scheme ON messages(scheme_id);


-- Migrations section
CREATE TABLE IF NOT EXISTS _migrations (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL UNIQUE,
    applied_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- SUPPLEMENTAL TABLES (required by routes)
-- ============================================================

-- password_resets (used by auth.ts forgot/reset password)
CREATE TABLE IF NOT EXISTS password_resets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    token VARCHAR(255) UNIQUE NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- installment_schedules (used by collections.ts, installments.ts, auctions.ts)
CREATE TABLE IF NOT EXISTS installment_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    enrollment_id UUID NOT NULL REFERENCES scheme_enrollments(id) ON DELETE CASCADE,
    scheme_id UUID NOT NULL REFERENCES schemes(id),
    installment_number INTEGER NOT NULL,
    due_date DATE NOT NULL,
    amount NUMERIC(12,2) NOT NULL,
    installment_status VARCHAR(20) DEFAULT 'PENDING' CHECK (installment_status IN (
        'PENDING', 'PAID', 'LATE', 'DEFAULTED', 'WAIVED'
    )),
    paid_at TIMESTAMPTZ,
    days_late INTEGER DEFAULT 0,
    late_fee_amount NUMERIC(10,2) DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(enrollment_id, installment_number)
);
CREATE INDEX IF NOT EXISTS idx_installments_enrollment ON installment_schedules(enrollment_id);
CREATE INDEX IF NOT EXISTS idx_installments_due_date    ON installment_schedules(due_date);
CREATE INDEX IF NOT EXISTS idx_installments_status      ON installment_schedules(installment_status);

-- owner_settings (used by installments.ts, settings.ts)
CREATE TABLE IF NOT EXISTS owner_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    auction_frequency VARCHAR(20) DEFAULT 'MONTHLY',
    discount_min NUMERIC(5,2) DEFAULT 0,
    discount_max NUMERIC(5,2) DEFAULT 30,
    late_fee NUMERIC(10,2) DEFAULT 2,
    grace_period INTEGER DEFAULT 7,
    security_req BOOLEAN DEFAULT TRUE,
    guarantor_req BOOLEAN DEFAULT FALSE,
    default_status_period INTEGER DEFAULT 90,
    monthly_auction_date INTEGER DEFAULT 1,
    late_fee_per_day NUMERIC(10,2) DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(profile_id)
);
CREATE INDEX IF NOT EXISTS idx_owner_settings_profile ON owner_settings(profile_id);

-- owner_billing (used by settings.ts billing router)
CREATE TABLE IF NOT EXISTS owner_billing (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    plan VARCHAR(50) DEFAULT 'FREE',
    status VARCHAR(30) DEFAULT 'ACTIVE',
    price NUMERIC(10,2) DEFAULT 0,
    billing_cycle VARCHAR(20) DEFAULT 'MONTHLY',
    started_at TIMESTAMPTZ DEFAULT NOW(),
    next_billing_date DATE,
    payment_method_type VARCHAR(50),
    payment_method_last4 VARCHAR(4),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(profile_id)
);

-- integrations (used by settings.ts)
CREATE TABLE IF NOT EXISTS integrations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    razorpay_key_id VARCHAR(100),
    razorpay_status VARCHAR(30) DEFAULT 'NOT_CONNECTED',
    bank_account_name VARCHAR(255),
    bank_ifsc VARCHAR(20),
    bank_status VARCHAR(30) DEFAULT 'NOT_CONNECTED',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(profile_id)
);

-- Add missing columns to profiles used by settings.ts
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS two_fa_enabled BOOLEAN DEFAULT FALSE;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS linked_devices JSONB DEFAULT '[]'::jsonb;

-- Add signed_at alias for esigned_at in documents (used by documents.ts esign route)
ALTER TABLE documents ADD COLUMN IF NOT EXISTS signed_at TIMESTAMPTZ;

-- Add gateway columns to transactions (used by payments.ts, webhooks.ts)
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS gateway_order_id VARCHAR(255);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS gateway_payment_id VARCHAR(255);

-- Add document_id to payouts (used by documents.ts esign SURETY_BOND handler)
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS document_id UUID REFERENCES documents(id);

-- Add subscriber_id to default_notices (used by collections.ts mark-default)
ALTER TABLE default_notices ADD COLUMN IF NOT EXISTS subscriber_id UUID REFERENCES profiles(id);

-- Expand default_notices.status to include PENDING_SIGN (used by dailyOverdueScan.ts foreman gate)
ALTER TABLE default_notices DROP CONSTRAINT IF EXISTS default_notices_status_check;
ALTER TABLE default_notices ADD CONSTRAINT default_notices_status_check
    CHECK (status IN ('ISSUED', 'PENDING_SIGN', 'CURED', 'EXPIRED', 'SUBSTITUTION_INITIATED'));

-- Add user_id alias to audit_log (used by documents.ts esign audit insert)
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS user_id UUID;

-- master_occupations (used by masterData.ts MST-01)
CREATE TABLE IF NOT EXISTS master_occupations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    occupation_code VARCHAR(50) NOT NULL UNIQUE,
    display_name VARCHAR(100) NOT NULL,
    is_active BOOLEAN DEFAULT TRUE
);

-- master_relationships (used by masterData.ts MST-02)
CREATE TABLE IF NOT EXISTS master_relationships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    relationship_code VARCHAR(50) NOT NULL UNIQUE,
    display_name VARCHAR(100) NOT NULL,
    is_active BOOLEAN DEFAULT TRUE
);

-- master_states (used by masterData.ts MST-03)
CREATE TABLE IF NOT EXISTS master_states (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    state_code VARCHAR(10) NOT NULL UNIQUE,
    state_name VARCHAR(100) NOT NULL,
    is_active BOOLEAN DEFAULT TRUE
);

-- payout_security_verifications (Sec 30 CFA — security verification audit trail)
CREATE TABLE IF NOT EXISTS payout_security_verifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payout_id UUID NOT NULL REFERENCES payouts(id) ON DELETE CASCADE,
    security_type VARCHAR(30),
    verification_status VARCHAR(30) DEFAULT 'PENDING',
    notes TEXT,
    verified_by UUID REFERENCES profiles(id),
    security_verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE payout_security_verifications ADD COLUMN IF NOT EXISTS verified_by UUID REFERENCES profiles(id);
ALTER TABLE payout_security_verifications ADD COLUMN IF NOT EXISTS security_verified_at TIMESTAMPTZ;