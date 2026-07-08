/**
 * PMLA 2002 — 8-year retention archiving script
 * Marks completed chit groups as cold-archived when closure_date + 8 years < TODAY.
 * Schedule: daily via cron (e.g. "0 2 * * *")
 */

'use strict';

const { Pool } = require('pg');
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function runPmlaArchive() {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // Archive schemes closed more than 8 years ago
        const result = await client.query(`
            UPDATE schemes
            SET status = 'CLOSED', updated_at = NOW()
            WHERE status = 'COMPLETED'
              AND updated_at < CURRENT_DATE - INTERVAL '8 years'
            RETURNING id
        `);

        const archivedCount = result.rowCount ?? 0;

        if (archivedCount > 0) {
            await client.query(
                `INSERT INTO audit_log (actor_id, action, entity_type, new_data)
                 VALUES (NULL, 'PMLA_ARCHIVE_RUN', 'SYSTEM', $1)`,
                [JSON.stringify({ archived_count: archivedCount, timestamp: new Date().toISOString() })]
            );
        }

        await client.query('COMMIT');
        console.log(`[PMLA Archive] Done — ${archivedCount} scheme(s) cold-archived.`);
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('[PMLA Archive] Failed:', err.message);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
}

runPmlaArchive();
