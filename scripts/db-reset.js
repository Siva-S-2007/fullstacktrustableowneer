import fs from 'fs';
import pg from 'pg';
import dotenv from 'dotenv';
import readline from 'readline';

dotenv.config();

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

console.log("WARNING: This will DELETE ALL DATA in the trustable database!");
rl.question("Are you sure? (y/n) ", async (answer) => {
  if (answer.toLowerCase() === 'y') {
    const defaultUrl = process.env.DATABASE_URL 
      ? process.env.DATABASE_URL.replace(/\/trustable$/, '/postgres') 
      : 'postgresql://postgres:postgres@localhost:5432/postgres';
    
    const adminClient = new pg.Client({ connectionString: defaultUrl });
    try {
      await adminClient.connect();
      console.log("Dropping database...");
      
      // Close all other connections to the database so we can drop it safely
      await adminClient.query(`
        SELECT pg_terminate_backend(pg_stat_activity.pid)
        FROM pg_stat_activity
        WHERE pg_stat_activity.datname = 'trustable'
          AND pid <> pg_backend_pid();
      `);
      
      await adminClient.query('DROP DATABASE IF EXISTS trustable;');

      console.log("Creating fresh database...");
      await adminClient.query('CREATE DATABASE trustable;');
    } catch (err) {
      console.error("Error recreating database:", err.message);
      process.exit(1);
    } finally {
      await adminClient.end();
    }

    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    try {
      await client.connect();
      console.log("Running schema...");
      const schemaSql = fs.readFileSync('schema.sql', 'utf8');
      await client.query(schemaSql);

      console.log("Running seed data...");
      const seedSql = fs.readFileSync('seed.sql', 'utf8');
      await client.query(seedSql);

      console.log("Done! Database has been reset.");
    } catch (err) {
      console.error("Error during reset:", err.message);
    } finally {
      await client.end();
    }
  } else {
    console.log("Reset cancelled.");
  }
  rl.close();
});
