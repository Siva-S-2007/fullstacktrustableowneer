import pool from '../config/db';
import { sendNotification } from '../services/notification';

export async function runOverdueCollections(): Promise<void> {
    console.log('[JOB-01] Running overdue collections check...');

    try {
        const overdue = await pool.query(`
            SELECT se.id AS enrollment_id,
                   se.subscriber_id,
                   se.ticket_number,
                   s.name AS scheme_name,
                   s.monthly_due,
                   s.owner_id
            FROM scheme_enrollments se
            JOIN schemes s ON s.id = se.scheme_id
            WHERE se.status = 'ACTIVE'
              AND NOT EXISTS (
                  SELECT 1 FROM transactions t
                  WHERE t.enrollment_id = se.id
                    AND t.type = 'COLLECTION'
                    AND t.status = 'POSTED'
                    AND date_trunc('month', t.created_at) = date_trunc('month', NOW())
              )
        `);

        // Notify all overdue subscribers and their owners concurrently
        await Promise.all(overdue.rows.flatMap(row => [
            sendNotification(
                row.subscriber_id,
                'COLLECTION_OVERDUE',
                `Your monthly installment of ₹${row.monthly_due ?? '—'} for scheme "${row.scheme_name}" (Ticket #${row.ticket_number}) is due this month. Please pay to avoid default.`,
                { channels: ['IN_APP', 'SMS'] }
            ),
            sendNotification(
                row.owner_id,
                'SUBSCRIBER_OVERDUE',
                `Ticket #${row.ticket_number} in scheme "${row.scheme_name}" has no collection recorded this month.`
            ),
        ]));

        await pool.query(
            `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, new_data)
             VALUES (NULL, 'ADMIN', 'DAILY_OVERDUE_COLLECTIONS', 'SYSTEM', $1)`,
            [JSON.stringify({ overdue_count: overdue.rows.length, timestamp: new Date().toISOString() })]
        );

        console.log(`[JOB-01] Done — ${overdue.rows.length} overdue enrollments notified.`);
    } catch (err: any) {
        console.error('[JOB-01] Overdue collections check failed:', err?.message || err);
    }
}
