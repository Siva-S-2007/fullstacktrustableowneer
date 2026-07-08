import fs from 'fs';
import pg from 'pg';
import dotenv from 'dotenv';
dotenv.config();

const { Client } = pg;
const BASE_URL = 'http://localhost:3000/api';

async function runTests() {
  console.log('--- Starting Verifications ---');

  // 1. Test Database connection and seed.sql
  console.log('\n[Task 3.1] Testing seed.sql execution...');
  const client = new Client({
    connectionString: process.env.DATABASE_URL
  });
  
  try {
    await client.connect();
    const seedSql = fs.readFileSync('seed.sql', 'utf8');
    await client.query('BEGIN');
    await client.query(seedSql);
    await client.query('ROLLBACK');
    console.log('✅ seed.sql executed successfully without errors (rolled back to preserve data).');
  } catch (err) {
    console.error('❌ Error executing seed.sql:', err.message);
    process.exit(1);
  } finally {
    await client.end();
  }

  // 2. Test Auth Endpoints
  console.log('\n[Task 2.2] Testing Auth Endpoints...');
  
  // Clean up any existing user for test
  const cleanClient = new Client({ connectionString: process.env.DATABASE_URL });
  await cleanClient.connect();
  await cleanClient.query("DELETE FROM profiles WHERE email LIKE 'testuser%@example.com'");
  await cleanClient.end();

  const ownerEmail = `testuser_owner_${Date.now()}@example.com`;
  const subEmail = `testuser_sub_${Date.now()}@example.com`;
  let accessToken = '';

  try {
    // 1. Signup owner
    console.log('-> 1. Signup Owner');
    let res = await fetch(`${BASE_URL}/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ownerEmail, password: 'Test@1234', role: 'OWNER' })
    });
    let data = await res.json();
    if (res.status === 201 && data.user) console.log('✅ Owner signup successful');
    else throw new Error(`Owner signup failed: ${JSON.stringify(data)}`);

    // 2. Signup subscriber
    console.log('-> 2. Signup Subscriber');
    res = await fetch(`${BASE_URL}/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: subEmail, password: 'Test@1234', role: 'SUBSCRIBER' })
    });
    data = await res.json();
    if (res.status === 201 && data.user) console.log('✅ Subscriber signup successful');
    else throw new Error(`Subscriber signup failed: ${JSON.stringify(data)}`);

    // 3. Login Owner
    console.log('-> 3. Login as Owner');
    res = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ownerEmail, password: 'Test@1234' })
    });
    data = await res.json();
    if (res.status === 200 && data.session && data.session.access_token) {
      console.log('✅ Login successful, access token received');
      accessToken = data.session.access_token;
    } else throw new Error(`Login failed: ${JSON.stringify(data)}`);

    // 4. Test Auth Session
    console.log('-> 4. Test Auth Session');
    res = await fetch(`${BASE_URL}/auth/session`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${accessToken}` }
    });
    data = await res.json();
    if (res.status === 200 && data.user) console.log('✅ Session endpoint working correctly');
    else throw new Error(`Session test failed: ${JSON.stringify(data)}`);

    // 5. Test Duplicate Signup
    console.log('-> 5. Test Duplicate Signup');
    res = await fetch(`${BASE_URL}/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ownerEmail, password: 'Test@1234', role: 'OWNER' })
    });
    data = await res.json();
    if (res.status === 409 || res.status === 400 || data.error) console.log('✅ Duplicate signup correctly rejected');
    else throw new Error(`Duplicate signup test failed, expected failure but got: ${res.status}`);

    console.log('\n✅ ALL TASKS VERIFIED SUCCESSFULLY!');

  } catch (err) {
    console.error('❌ Auth Endpoint Test Failed:', err.message);
  }
}

runTests();
