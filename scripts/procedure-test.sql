-- =========================================
-- STORED PROCEDURE TEST SUITE (FINAL)
-- =========================================

-- Reset DB (safe rerun)
TRUNCATE 
    bids,
    payouts,
    auctions,
    scheme_enrollments,
    schemes,
    companies,
    profiles
CASCADE;

-- =========================================
-- SETUP DATA
-- =========================================

-- Profiles
INSERT INTO profiles (id, email, password_hash, role) VALUES
('11111111-1111-1111-1111-111111111111', 'owner@test.com', 'hash', 'OWNER'),
('22222222-2222-2222-2222-222222222222', 'sub1@test.com', 'hash', 'SUBSCRIBER'),
('33333333-3333-3333-3333-333333333333', 'sub2@test.com', 'hash', 'SUBSCRIBER'),
('44444444-4444-4444-4444-444444444444', 'sub3@test.com', 'hash', 'SUBSCRIBER');

-- Company
INSERT INTO companies (id, owner_id, name)
VALUES (
    'aaaaaaa1-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    '11111111-1111-1111-1111-111111111111',
    'Test Company'
);

-- Scheme
INSERT INTO schemes (
    id, owner_id, company_id, name,
    chit_value, members_count, duration_months, monthly_due
)
VALUES (
    'bbbbbbb1-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    '11111111-1111-1111-1111-111111111111',
    'aaaaaaa1-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'Test Scheme',
    100000, 3, 3, 5000
);

-- Enrollments (3 users → needed for randomness)
INSERT INTO scheme_enrollments (id, scheme_id, subscriber_id, ticket_number)
VALUES
('eeeeeee1-eeee-eeee-eeee-eeeeeeeeeee1', 'bbbbbbb1-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '22222222-2222-2222-2222-222222222222', 1),
('eeeeeee2-eeee-eeee-eeee-eeeeeeeeeee2', 'bbbbbbb1-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '33333333-3333-3333-3333-333333333333', 2),
('eeeeeee3-eeee-eeee-eeee-eeeeeeeeeee3', 'bbbbbbb1-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '44444444-4444-4444-4444-444444444444', 3);

-- Auction #2 (LIVE)
INSERT INTO auctions (id, scheme_id, auction_number, status)
VALUES (
    'ccccccc2-cccc-cccc-cccc-ccccccccccc2',
    'bbbbbbb1-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    2,
    'LIVE'
);

-- =========================================
-- TEST 1: WITH BIDS
-- =========================================

INSERT INTO bids (auction_id, enrollment_id, amount, bid_type) VALUES
('ccccccc2-cccc-cccc-cccc-ccccccccccc2', 'eeeeeee1-eeee-eeee-eeee-eeeeeeeeeee1', 72000, 'ONLINE'),
('ccccccc2-cccc-cccc-cccc-ccccccccccc2', 'eeeeeee2-eeee-eeee-eeee-eeeeeeeeeee2', 68000, 'ONLINE'),
('ccccccc2-cccc-cccc-cccc-ccccccccccc2', 'eeeeeee3-eeee-eeee-eeee-eeeeeeeeeee3', 65000, 'ONLINE');

-- Finalize
SELECT * FROM finalize_auction('bbbbbbb1-bbbb-bbbb-bbbb-bbbbbbbbbbbb');

-- Verify
SELECT auction_number, status, winner_enrollment_id, winning_bid
FROM auctions WHERE auction_number = 2;

SELECT id, status, gross_prize, net_prize FROM payouts;

SELECT auction_number, status FROM auctions WHERE auction_number = 3;

-- =========================================
-- TEST 2: NO BIDS (RANDOM WINNER)
-- =========================================

UPDATE auctions SET status = 'LIVE'
WHERE auction_number = 3;

SELECT * FROM finalize_auction('bbbbbbb1-bbbb-bbbb-bbbb-bbbbbbbbbbbb');

-- Run multiple times to observe randomness
SELECT auction_number, winner_enrollment_id, winning_bid
FROM auctions WHERE auction_number = 3;

-- =========================================
-- TEST 3: FINALIZE PAYOUT (DYNAMIC)
-- =========================================

-- Pick latest payout automatically
WITH latest_payout AS (
    SELECT id FROM payouts ORDER BY created_at DESC LIMIT 1
)
SELECT finalize_payout(id, 'UTR123456') FROM latest_payout;

-- Verify payout updated
SELECT id, status, prize_utr, processed_at FROM payouts;