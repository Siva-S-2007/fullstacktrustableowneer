import pool from '../config/db';
import { sendNotification } from '../services/notification';

export async function runComplianceReminders(): Promise<void> {
    console.log('[JOB-02] Running compliance reminders...');
    let reminderCount = 0;

    try {
        // Check 1 — Unsigned auction minutes (completed auctions with minutes_signed falsy)
        const unsignedAuctions = await pool.query(`
            SELECT a.id, a.auction_number, s.owner_id, s.name as scheme_name
            FROM auctions a
            JOIN schemes s ON a.scheme_id = s.id
            WHERE a.status NOT IN ('UPCOMING', 'LIVE', 'CANCELLED')
              AND (a.minutes_signed IS NULL OR a.minutes_signed = false)
              AND a.updated_at < NOW() - INTERVAL '24 hours'
        `);
        await Promise.all(unsignedAuctions.rows.map(a =>
            sendNotification(
                a.owner_id,
                'MINUTES_UNSIGNED',
                `Auction #${a.auction_number} for scheme "${a.scheme_name}" has unsigned minutes. Please sign and file.`
            )
        ));
        reminderCount += unsignedAuctions.rows.length;

        // Check 2 — PSO expiry: tiered alerts (30-day, 7-day) + hard-block on expiry
        const psoRows = await pool.query(`
            SELECT ci.id, ci.due_date, s.owner_id, s.id as scheme_id, s.name as scheme_name
            FROM compliance_items ci
            JOIN schemes s ON ci.scheme_id = s.id
            WHERE ci.item_type = 'PSO_REGISTRATION' AND ci.status != 'EXPIRED'
              AND ci.due_date <= NOW() + INTERVAL '30 days'
        `);

        for (const ci of psoRows.rows) {
            const daysLeft = Math.ceil((new Date(ci.due_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24));

            if (daysLeft <= 0) {
                // Hard-block: mark PSO expired and block schemes from conducting auctions
                await pool.query(
                    `UPDATE compliance_items SET status = 'EXPIRED', updated_at = NOW() WHERE id = $1`,
                    [ci.id]
                );
                await pool.query(
                    `UPDATE schemes SET status = 'HARD_BLOCKED', updated_at = NOW()
                     WHERE id = $1 AND status NOT IN ('CLOSED','HARD_BLOCKED')`,
                    [ci.scheme_id]
                );
                await sendNotification(ci.owner_id, 'PSO_EXPIRED',
                    `URGENT: PSO for scheme "${ci.scheme_name}" has EXPIRED. All auctions are now BLOCKED until renewal is filed.`,
                    { channels: ['IN_APP', 'SMS', 'PUSH'] }
                );
            } else if (daysLeft <= 7 || daysLeft <= 30) {
                await sendNotification(ci.owner_id, 'PSO_RENEWAL',
                    `PSO for scheme "${ci.scheme_name}" expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}. Renew immediately to avoid auction block.`,
                    { channels: ['IN_APP', 'SMS'] }
                );
            }
            reminderCount++;
        }

        // Check 3 — FD expiry within 60 days
        const fdExpiring = await pool.query(`
            SELECT ci.due_date, s.owner_id, s.name as scheme_name
            FROM compliance_items ci
            JOIN schemes s ON ci.scheme_id = s.id
            WHERE ci.item_type = 'FD_RECEIPT' AND ci.status != 'EXPIRED'
              AND ci.due_date BETWEEN NOW() AND NOW() + INTERVAL '60 days'
        `);
        await Promise.all(fdExpiring.rows.map(ci => {
            const daysLeft = Math.ceil((new Date(ci.due_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
            return sendNotification(
                ci.owner_id,
                'FD_RENEWAL',
                `FD for scheme "${ci.scheme_name}" expires in ${daysLeft} days.`
            );
        }));
        reminderCount += fdExpiring.rows.length;

        // Check 4 — Form III due (every 6 months from scheme start date, warn in last 30 days of cycle)
        const formIIIDue = await pool.query(`
            SELECT s.id, s.name, s.owner_id
            FROM schemes s
            WHERE s.status = 'ACTIVE'
              AND s.start_date IS NOT NULL
              AND (EXTRACT(DAY FROM NOW() - s.start_date)::int % 180) BETWEEN 150 AND 179
        `);
        await Promise.all(formIIIDue.rows.map(s =>
            sendNotification(
                s.owner_id,
                'FORM_III_DUE',
                `Form III (half-yearly return) is due soon for scheme "${s.name}". File with the Registrar of Chit Funds.`
            )
        ));
        reminderCount += formIIIDue.rows.length;

        await pool.query(
            `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, new_data)
             VALUES (NULL, 'ADMIN', 'DAILY_COMPLIANCE_REMINDERS', 'SYSTEM', $1)`,
            [JSON.stringify({ reminder_count: reminderCount, timestamp: new Date().toISOString() })]
        );

        console.log(`[JOB-02] Done — ${reminderCount} reminders sent.`);
    } catch (err: any) {
        console.error('[JOB-02] Compliance reminders failed:', err?.message || err);
    }
}
