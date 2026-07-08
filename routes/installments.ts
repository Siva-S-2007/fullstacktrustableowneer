import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// PATCH /api/installments/:id/status (INS-02)
router.patch('/:id/status', requireAuth, async (req: AuthRequest, res: Response) => {
    const client = await pool.connect();
    try {
        const { status, payment_reference, paid_at } = req.body;

        if (!['PAID', 'WAIVED'].includes(status)) {
            res.status(400).json({ error: 'status must be PAID or WAIVED' }); return;
        }

        // Fetch installment + scheme owner check
        const instRes = await client.query(
            `SELECT ins.*, s.owner_id, s.id as scheme_id
             FROM installment_schedules ins
             JOIN schemes s ON ins.scheme_id = s.id
             WHERE ins.id = $1`,
            [req.params.id]
        );
        if (instRes.rows.length === 0) { res.status(404).json({ error: 'Installment not found' }); return; }

        const inst = instRes.rows[0];
        if (inst.owner_id !== req.user!.id) {
            res.status(403).json({ error: 'Only the scheme owner can update installment status' }); return;
        }

        const resolvedPaidAt = paid_at || new Date().toISOString();
        let daysLate = 0;
        let lateFeeAmount = 0;

        if (status === 'PAID' && inst.status === 'LATE') {
            const due = new Date(inst.due_date);
            const paid = new Date(resolvedPaidAt);
            daysLate = Math.max(0, Math.floor((paid.getTime() - due.getTime()) / 86400000));

            // Fetch late_fee_per_day from owner settings (default 0 if not set)
            const settingRes = await client.query(
                `SELECT late_fee_per_day as value FROM owner_settings WHERE profile_id = $1`,
                [inst.owner_id]
            );
            const feePerDay = settingRes.rows.length > 0 ? parseFloat(settingRes.rows[0].value) : 0;
            lateFeeAmount = daysLate * feePerDay;
        }

        await client.query('BEGIN');

        const updated = await client.query(
            `UPDATE installment_schedules
             SET status = $1, paid_at = $2, days_late = $3, late_fee_amount = $4, updated_at = NOW()
             WHERE id = $5 RETURNING *`,
            [status, status === 'PAID' ? resolvedPaidAt : null, daysLate, lateFeeAmount, req.params.id]
        );

        // Update linked transaction if reference provided
        if (payment_reference) {
            await client.query(
                `UPDATE transactions SET utr = $1, status = 'POSTED', updated_at = NOW()
                 WHERE enrollment_id = $2 AND status = 'PENDING'
                 ORDER BY created_at ASC LIMIT 1`,
                [payment_reference, inst.enrollment_id]
            );
        }

        // Check if all installments for this enrollment are PAID — mark COMPLETED
        const remaining = await client.query(
            `SELECT COUNT(*) as cnt FROM installment_schedules
             WHERE enrollment_id = $1 AND status NOT IN ('PAID','WAIVED')`,
            [inst.enrollment_id]
        );
        if (parseInt(remaining.rows[0].cnt) === 0) {
            await client.query(
                `UPDATE scheme_enrollments SET status = 'COMPLETED', updated_at = NOW() WHERE id = $1`,
                [inst.enrollment_id]
            );
        }

        await client.query('COMMIT');
        res.json(updated.rows[0]);
    } catch (err: any) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Failed to update installment status' });
    } finally {
        client.release();
    }
});

export default router;
