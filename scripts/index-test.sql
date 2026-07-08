-- =========================================
-- INDEX PERFORMANCE TEST
-- =========================================

-- NOTE:
-- Small datasets may still show Seq Scan (normal)
-- Focus: check indexes exist + query plan structure

-- =========================================
-- VERIFY INDEXES EXIST
-- =========================================
\di

-- =========================================
-- TEST 1: schemes by owner
-- =========================================
EXPLAIN ANALYZE
SELECT * FROM schemes
WHERE owner_id = '11111111-1111-1111-1111-111111111111';

-- EXPECT: Index Scan using idx_schemes_owner


-- =========================================
-- TEST 2: enrollments by scheme
-- =========================================
EXPLAIN ANALYZE
SELECT * FROM scheme_enrollments
WHERE scheme_id = 'bbbbbbb1-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

-- EXPECT: Index Scan using idx_enrollments_scheme


-- =========================================
-- TEST 3: bids by auction (sorted)
-- =========================================
EXPLAIN ANALYZE
SELECT * FROM bids
WHERE auction_id = 'ccccccc2-cccc-cccc-cccc-ccccccccccc2'
ORDER BY amount ASC;

-- EXPECT: Index Scan using idx_bids_auction


-- =========================================
-- TEST 4: profile by email (login)
-- =========================================
EXPLAIN ANALYZE
SELECT * FROM profiles
WHERE email = 'owner@test.com';

-- EXPECT: Index Scan using idx_profiles_email


-- =========================================
-- TEST 5: transactions by enrollment
EXPLAIN ANALYZE
SELECT * FROM transactions
WHERE enrollment_id = 'eeeeeee1-eeee-eeee-eeee-eeeeeeeeeee1'; 

-- EXPECT: Index Scan using idx_transactions_enrollment