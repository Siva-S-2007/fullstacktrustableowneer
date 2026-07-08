-- =========================================
-- TRUSTABLE DB CONSTRAINT TEST SUITE
-- =========================================

-- NOTE:
-- Expected failures are intentional
-- Run using: psql -U postgres -d trustable -f scripts/db-test.sql

-- =========================================
-- SETUP VALID DATA (REQUIRED FOR FK TESTS)
-- =========================================
-- =========================================
-- TRUSTABLE DB CONSTRAINT TEST SUITE
-- =========================================

-- Reset database (safe re-run)
TRUNCATE 
    proxy_bids,
    bids,
    auctions,
    scheme_enrollments,
    scheme_join_requests,
    schemes,
    companies,
    profiles
CASCADE;

-- =========================================
-- VALID BASE DATA
-- =========================================

-- Profiles
INSERT INTO profiles (id, email, password_hash, role)
VALUES 
('11111111-1111-1111-1111-111111111111', 'owner@test.com', 'hash', 'OWNER'),
('22222222-2222-2222-2222-222222222222', 'sub@test.com', 'hash', 'SUBSCRIBER');

-- Company (requires owner_id)
INSERT INTO companies (id, owner_id, name)
VALUES (
    '33333333-3333-3333-3333-333333333333',
    '11111111-1111-1111-1111-111111111111',
    'Test Company'
);

-- Scheme (requires owner + company + required fields)
INSERT INTO schemes (
    id, owner_id, company_id, name,
    chit_value, members_count, duration_months, monthly_due
)
VALUES (
    '44444444-4444-4444-4444-444444444444',
    '11111111-1111-1111-1111-111111111111',
    '33333333-3333-3333-3333-333333333333',
    'Valid Scheme',
    100000, 20, 20, 5000
);

-- Enrollment (valid)
INSERT INTO scheme_enrollments (id, scheme_id, subscriber_id, ticket_number)
VALUES (
    '66666666-6666-6666-6666-666666666666',
    '44444444-4444-4444-4444-444444444444',
    '22222222-2222-2222-2222-222222222222',
    1
);

-- Auction (valid minimal)
INSERT INTO auctions (id, scheme_id, auction_number)
VALUES (
    '55555555-5555-5555-5555-555555555555',
    '44444444-4444-4444-4444-444444444444',
    1
);

-- =========================================
-- CONSTRAINT TESTS (EXPECTED FAILURES)
-- =========================================

-- TEST 1: Invalid role (CHECK)
INSERT INTO profiles (email, password_hash, role)
VALUES ('bad@test.com', 'hash', 'INVALID_ROLE');
-- EXPECT: ERROR

-- TEST 2: Duplicate email (UNIQUE)
INSERT INTO profiles (email, password_hash, role)
VALUES ('owner@test.com', 'hash', 'OWNER');
-- EXPECT: ERROR

-- TEST 3: Duplicate phone (if phone exists)
-- (only if your schema has phone column with UNIQUE)
INSERT INTO profiles (email, password_hash, role, phone)
VALUES ('test2@test.com', 'hash', 'OWNER', '9999999999');
-- EXPECT: ERROR

-- TEST 4: Commission > 7 (CHECK)
INSERT INTO schemes (
    owner_id, company_id, name,
    chit_value, members_count, duration_months, monthly_due, foreman_commission
)
VALUES (
    '11111111-1111-1111-1111-111111111111',
    '33333333-3333-3333-3333-333333333333',
    'Bad Scheme',
    100000, 20, 20, 5000, 8.0
);
-- EXPECT: ERROR

-- TEST 5: Invalid scheme status
INSERT INTO schemes (
    owner_id, company_id, name,
    chit_value, members_count, duration_months, monthly_due, status
)
VALUES (
    '11111111-1111-1111-1111-111111111111',
    '33333333-3333-3333-3333-333333333333',
    'Bad Status Scheme',
    100000, 20, 20, 5000, 'INVALID_STATUS'
);
-- EXPECT: ERROR

-- TEST 6: Duplicate join request (UNIQUE)
INSERT INTO scheme_join_requests (scheme_id, subscriber_id)
VALUES ('44444444-4444-4444-4444-444444444444', '22222222-2222-2222-2222-222222222222');

INSERT INTO scheme_join_requests (scheme_id, subscriber_id)
VALUES ('44444444-4444-4444-4444-444444444444', '22222222-2222-2222-2222-222222222222');
-- EXPECT: ERROR

-- TEST 7: FK violation (fake scheme)
INSERT INTO scheme_enrollments (scheme_id, subscriber_id, ticket_number)
VALUES (
    '00000000-0000-0000-0000-999999999999',
    '22222222-2222-2222-2222-222222222222',
    99
);
-- EXPECT: ERROR

-- TEST 8: FK violation (fake auction)
INSERT INTO bids (auction_id, enrollment_id, amount)
VALUES (
    '00000000-0000-0000-0000-888888888888',
    '66666666-6666-6666-6666-666666666666',
    5000
);
-- EXPECT: ERROR

-- TEST 9: Proxy bid UNIQUE
INSERT INTO proxy_bids (auction_id, enrollment_id, max_amount)
VALUES ('55555555-5555-5555-5555-555555555555', '66666666-6666-6666-6666-666666666666', 10000);

INSERT INTO proxy_bids (auction_id, enrollment_id, max_amount)
VALUES ('55555555-5555-5555-5555-555555555555', '66666666-6666-6666-6666-666666666666', 15000);
-- EXPECT: ERROR

-- TEST 10: Invalid auction status
INSERT INTO auctions (scheme_id, auction_number, status)
VALUES (
    '44444444-4444-4444-4444-444444444444',
    2,
    'INVALID_STATUS'
);
-- EXPECT: ERROR

-- =========================================
-- CASCADE DELETE TEST
-- =========================================

-- Delete scheme → should delete dependent records
DELETE FROM schemes
WHERE id = '44444444-4444-4444-4444-444444444444';

-- Verify cascade
SELECT * FROM scheme_enrollments;
SELECT * FROM auctions;
-- EXPECT: no rows