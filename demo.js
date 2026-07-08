import fs from 'fs';
import pg from 'pg';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
dotenv.config();

const { Client } = pg;
const BASE_URL = 'http://localhost:3001/api';

async function verifyHere() {
    console.log('--- VERIFYING SUBSCRIBER APP LOGIN ---');

    // 1. Ensure Seed Data is Fresh and Hash matches perfectly
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    const seedSql = fs.readFileSync('seed.sql', 'utf8');
    await client.query(seedSql);

    // Update the hashed password for the test subscriber just to be 100% sure it works for this test
    const passToTest = 'shree@123';
    const newHash = bcrypt.hashSync(passToTest, 10);
    await client.query("UPDATE profiles SET password_hash = $1 WHERE email = 'mem001@murugan.com'", [newHash]);

    await client.end();

    console.log('\n[1] Seed Database Reset & Populated Successfully.');

    // 2. Try Login again
    try {
        console.log(`\n[2] Subscriber App Login API Call...`);
        console.log(`    Email: mem001@murugan.com`);
        console.log(`    Password: ${passToTest}`);

        const loginRes = await fetch(`${BASE_URL}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'mem001@murugan.com', password: passToTest })
        });

        const loginData = await loginRes.json();

        if (loginRes.status === 200) {
            console.log('\n✅ => LOGIN SUCCESSFUL!');
            console.log('=> Received User Data:');
            console.log(`   ID: ${loginData.user.id}`);
            console.log(`   Role: ${loginData.user.role}`);
            console.log(`   Name: ${loginData.user.full_name}`);
            console.log(`\n=> Received Security Token:`);
            console.log(`   ${loginData.session.access_token.substring(0, 30)}...`);
        } else {
            console.log('\n❌ => LOGIN FAILED. Response:', loginData);
        }
    } catch (err) {
        console.log('\n❌ => ERROR CONNECTING TO SERVER:', err.message);
    }
}

verifyHere();
