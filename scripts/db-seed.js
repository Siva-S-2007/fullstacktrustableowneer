import fs from 'fs';
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

async function seed() {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    console.log("Running seed data...");
    const seedSql = fs.readFileSync('seed.sql', 'utf8');
    await client.query(seedSql);
    console.log("Done! Database seeded.");
  } catch(err) {
    console.error("Error during seed:", err.message);
  } finally {
    await client.end();
  }
}

seed();
