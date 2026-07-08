import fs from 'fs';
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

// Default postgres connection string just to create the DB
// If DATABASE_URL ends in /trustable, we replace it with /postgres
const defaultUrl = process.env.DATABASE_URL 
  ? process.env.DATABASE_URL.replace(/\/trustable$/, '/postgres') 
  : 'postgresql://postgres:postgres@localhost:5432/postgres';

async function setup() {
  const adminClient = new pg.Client({ connectionString: defaultUrl });
  
  try {
    await adminClient.connect();
    console.log("Creating database trustable...");
    await adminClient.query('CREATE DATABASE trustable;');
  } catch (err) {
    if (err.code === '42P04') { // duplicate_database Postgres error code
      console.log("Database already exists");
    } else {
      console.error("Error creating database:", err.message);
    }
  } finally {
    await adminClient.end();
  }

  // Now connect to the new 'trustable' database to run schema and seed
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    
    console.log("Running schema...");
    const schemaSql = fs.readFileSync('schema.sql', 'utf8');
    await client.query(schemaSql);

    console.log("Running seed data...");
    const seedSql = fs.readFileSync('seed.sql', 'utf8');
    await client.query(seedSql);

    console.log("Done! Database is ready.");
    
    // Check tables
    const res = await client.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
      ORDER BY table_name;
    `);
    console.log("Tables created:");
    res.rows.forEach(row => console.log(` - ${row.table_name}`));
    
  } catch (err) {
    console.error("Error during setup:", err.message);
  } finally {
    await client.end();
  }
}

setup();
