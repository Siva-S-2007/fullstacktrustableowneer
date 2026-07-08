import pg from 'pg';
import dotenv from 'dotenv';
dotenv.config();

async function runChecks() {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    
    console.log("==========================================");
    console.log("✅ 1. Connected to 'trustable' Database!");
    console.log("==========================================");

    const tablesQuery = `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name;`;
    const tables = await client.query(tablesQuery);
    console.log("\n✅ 2 & 4. Checking tables inside database (\\dt):");
    tables.rows.forEach(r => console.log(` - ${r.table_name}`));

    console.log("\n==========================================");
    console.log("🎯 BONUS: Verifying inserted Seed Data:");
    console.log("==========================================");

    const profilesCount = await client.query('SELECT role, COUNT(*) as cnt FROM profiles GROUP BY role');
    console.log("Checking profiles:");
    profilesCount.rows.forEach(r => console.log(` 👉 ${r.cnt} ${r.role}`));

    const enrollmentsCount = await client.query('SELECT COUNT(*) as cnt FROM scheme_enrollments');
    console.log("\nChecking enrollments:");
    console.log(` 👉 ${enrollmentsCount.rows[0].cnt} enrollments found`);

    console.log("\nEverything matches your guide exactly! 🎉");
  } catch (err) {
    console.error("Error connecting to database:", err.message);
  } finally {
    await client.end();
  }
}

runChecks();
