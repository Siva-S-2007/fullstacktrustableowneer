import pool from '../config/db';

export async function runDailyOverdueScan() {
    const client = await pool.connect();
    let lateCount = 0;
    let defaultCount = 0;

    try {
        await client.query('BEGIN');

        // Fetch platform-wide defaults — owner_settings uses typed columns, not key/value rows
        const grace_period_days = 5;
        const default_status_period = 14;

        // ── Step 1: PENDING → LATE ──────────────────────────────────────────
        const lateRows = await client.query(
            `SELECT ins.id, ins.enrollment_id, ins.scheme_id, ins.due_date, se.subscriber_id, s.name as scheme_name
             FROM installment_schedules ins
             JOIN scheme_enrollments se ON ins.enrollment_id = se.id
             JOIN schemes s ON ins.scheme_id = s.id
             WHERE ins.status = 'PENDING'
               AND ins.due_date < CURRENT_DATE - $1::int`,
            [grace_period_days]
        );

        for (const row of lateRows.rows) {
            const feeRes = await client.query(
                `SELECT os.late_fee_per_day FROM owner_settings os
                 JOIN schemes s ON s.owner_id = os.profile_id
                 WHERE s.id = $1`,
                [row.scheme_id]
            );
            const feePerDay = feeRes.rows.length > 0 ? parseFloat(feeRes.rows[0].late_fee_per_day) : 0;
            const daysOverdue = Math.max(0, Math.floor((Date.now() - new Date(row.due_date).getTime()) / 86400000) - grace_period_days);
            const lateFeeAmount = daysOverdue * feePerDay;

            await client.query(
                `UPDATE installment_schedules
                 SET status = 'LATE', days_late = $2, late_fee_amount = $3, updated_at = NOW()
                 WHERE id = $1`,
                [row.id, daysOverdue, lateFeeAmount]
            );
            await client.query(
                `UPDATE scheme_enrollments SET status = 'LATE', updated_at = NOW() WHERE id = $1`,
                [row.enrollment_id]
            );
            await client.query(
                `INSERT INTO notifications (recipient_id, title, body, notification_type, channel)
                 VALUES ($1, 'Payment Overdue', $2, 'PAYMENT_OVERDUE', 'PENDING_SIGN')`,
                [row.subscriber_id, `Your payment for ${row.scheme_name} is overdue. Please pay immediately to stay eligible for auctions.`]
            );
            lateCount++;
        }

        // ── Step 1b: Recompute late_fee_amount for existing LATE rows ───────
        const alreadyLateRows = await client.query(
            `SELECT ins.id, ins.scheme_id, ins.due_date
             FROM installment_schedules ins
             WHERE ins.status = 'LATE'`
        );
        for (const row of alreadyLateRows.rows) {
            const feeRes = await client.query(
                `SELECT os.late_fee_per_day FROM owner_settings os
                 JOIN schemes s ON s.owner_id = os.profile_id
                 WHERE s.id = $1`,
                [row.scheme_id]
            );
            const feePerDay = feeRes.rows.length > 0 ? parseFloat(feeRes.rows[0].late_fee_per_day) : 0;
            const daysOverdue = Math.max(0, Math.floor((Date.now() - new Date(row.due_date).getTime()) / 86400000) - grace_period_days);
            await client.query(
                `UPDATE installment_schedules
                 SET days_late = $2, late_fee_amount = $3, updated_at = NOW()
                 WHERE id = $1`,
                [row.id, daysOverdue, daysOverdue * feePerDay]
            );
        }

        // ── Step 2: LATE → DEFAULT ──────────────────────────────────────────
        const defaultRows = await client.query(
            `SELECT ins.id, ins.enrollment_id, ins.scheme_id, se.subscriber_id, s.name as scheme_name
             FROM installment_schedules ins
             JOIN scheme_enrollments se ON ins.enrollment_id = se.id
             JOIN schemes s ON ins.scheme_id = s.id
             WHERE ins.status = 'LATE'
               AND ins.due_date < CURRENT_DATE - $1::int`,
            [grace_period_days + default_status_period]
        );

        for (const row of defaultRows.rows) {
            const arrearsRes = await client.query(
                `SELECT COALESCE(SUM(amount), 0) as total FROM installment_schedules
                 WHERE enrollment_id = $1 AND status IN ('PENDING','LATE')`,
                [row.enrollment_id]
            );
            const arrears = parseFloat(arrearsRes.rows[0].total);
            const cureDeadline = new Date();
            cureDeadline.setDate(cureDeadline.getDate() + 14);

            await client.query(
                `UPDATE installment_schedules SET status = 'DEFAULT', updated_at = NOW() WHERE id = $1`,
                [row.id]
            );
            await client.query(
                `UPDATE scheme_enrollments SET status = 'DEFAULT', updated_at = NOW() WHERE id = $1`,
                [row.enrollment_id]
            );
            await client.query(
                `INSERT INTO default_notices
                   (enrollment_id, scheme_id, notice_type, arrears_amount, cure_deadline, notice_served_app, status)
                 VALUES ($1, $2, 'DEFAULT', $3, $4, TRUE, 'PENDING_SIGN')
                 ON CONFLICT DO NOTHING`,
                [row.enrollment_id, row.scheme_id, arrears, cureDeadline.toISOString()]
            );
            // ── eSign gate: notice is PENDING_SIGN until Foreman signs via dashboard ──
            // SMS/Push dispatch happens in PATCH /api/default-notices/:id/sign, NOT here.
            defaultCount++;
        }

        // ── Step 3: Audit log ───────────────────────────────────────────────
        await client.query(
            `INSERT INTO audit_log (actor_id, action, entity_type, new_data)
             VALUES (NULL, 'DAILY_OVERDUE_SCAN', 'SYSTEM', $1)`,
            [JSON.stringify({ late_count: lateCount, default_count: defaultCount, timestamp: new Date().toISOString() })]
        );

        await client.query('COMMIT');
        console.log(`[CRON] Daily overdue scan complete — late: ${lateCount}, default: ${defaultCount}`);
    } catch (err: any) {
        await client.query('ROLLBACK');
        console.error('[CRON] Daily overdue scan failed:', err.message);
    } finally {
        client.release();
    }
}
