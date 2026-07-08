-- db/test-flows.sql
-- Full flow: Registration → KYC → Join Chit → Payment → Auction → Win → Payout

-- 1. Register subscriber
INSERT INTO profiles (email, password_hash, full_name, role, verification_status)
VALUES ('sub@example.com', '$2a$10$xVqYLGUjGo6R8vkZDQCQeemcqL7pkKv8HRfKJqHfGJmRXn4FkEzSi', 'Test Subscriber', 'SUBSCRIBER', 'APPROVED')
RETURNING id;

-- 2. Complete KYC
UPDATE profiles SET kyc_status = 'COMPLETED', aadhaar_number_masked = 'XXXX-XXXX-1234',
bank_name = 'HDFC', ifsc_code = 'HDFC0000001', occupation_type = 'SALARIED',
employment_status = 'Employed', monthly_income = 50000
WHERE email = 'sub@example.com';

-- 3. Apply to join scheme (Gold Plan 1 Lakh)
INSERT INTO scheme_join_requests (scheme_id, subscriber_id, status)
VALUES (
  '00000000-0000-0000-0000-000000000004',
  (SELECT id FROM profiles WHERE email = 'sub@example.com'),
  'PENDING'
) RETURNING id;

-- 4. Owner accepts application → create enrollment
INSERT INTO scheme_enrollments (scheme_id, subscriber_id, ticket_number, enrollment_type, status)
VALUES (
  '00000000-0000-0000-0000-000000000004',
  (SELECT id FROM profiles WHERE email = 'sub@example.com'),
  21,
  'ONLINE',
  'ACTIVE'
) RETURNING id;

-- Update application status
UPDATE scheme_join_requests SET status = 'ACCEPTED', reviewed_at = NOW()
WHERE subscriber_id = (SELECT id FROM profiles WHERE email = 'sub@example.com')
  AND scheme_id = '00000000-0000-0000-0000-000000000004';

-- 5. Record payment (month 1 due)
INSERT INTO transactions (scheme_id, enrollment_id, amount, payment_date, status, type)
VALUES (
  '00000000-0000-0000-0000-000000000004',
  (SELECT id FROM scheme_enrollments WHERE subscriber_id = (SELECT id FROM profiles WHERE email = 'sub@example.com')),
  5000,
  CURRENT_DATE,
  'POSTED',
  'COLLECTION'
);

-- 6. Submit bid for Auction #2
INSERT INTO bids (auction_id, enrollment_id, amount)
VALUES (
  '00000000-0000-0000-0003-000000000002',
  (SELECT id FROM scheme_enrollments WHERE subscriber_id = (SELECT id FROM profiles WHERE email = 'sub@example.com')),
  60000
);

-- 7. Verify all rows
SELECT 'profiles' as table_name, COUNT(*) FROM profiles WHERE role = 'SUBSCRIBER'
UNION ALL SELECT 'scheme_enrollments', COUNT(*) FROM scheme_enrollments
UNION ALL SELECT 'scheme_join_requests', COUNT(*) FROM scheme_join_requests
UNION ALL SELECT 'auctions', COUNT(*) FROM auctions
UNION ALL SELECT 'bids', COUNT(*) FROM bids
UNION ALL SELECT 'payouts', COUNT(*) FROM payouts
UNION ALL SELECT 'transactions', COUNT(*) FROM transactions
UNION ALL SELECT 'reminders', COUNT(*) FROM reminders
UNION ALL SELECT 'compliance_items', COUNT(*) FROM compliance_items;
