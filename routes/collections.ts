import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/collections — COL-01: list collection transactions
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { schemeId, enrollmentId, status, limit = '100', offset = '0' } = req.query as Record<string, string>;
        const role = req.user!.role;
        const userId = req.user!.id;

        let query = `
            SELECT t.*,
                   json_build_object('full_name', p.full_name, 'phone', p.phone) as subscriber,
                   json_build_object('name', s.name) as scheme,
                   se.ticket_number
            FROM transactions t
            LEFT JOIN scheme_enrollments se ON t.enrollment_id = se.id
            LEFT JOIN profiles p ON se.subscriber_id = p.id
            LEFT JOIN schemes s ON t.scheme_id = s.id
            WHERE t.type = 'COLLECTION'
        `;
        const params: any[] = [];
        let idx = 1;

        // Role-based scoping
        if (role === 'SUBSCRIBER') {
            query += ` AND se.subscriber_id = $${idx++}`;
            params.push(userId);
        } else if (role === 'OWNER') {
            query += ` AND s.owner_id = $${idx++}`;
            params.push(userId);
        }

        if (schemeId)    { query += ` AND t.scheme_id = $${idx++}`;    params.push(schemeId); }
        if (enrollmentId){ query += ` AND t.enrollment_id = $${idx++}`; params.push(enrollmentId); }
        if (status)      { query += ` AND t.status = $${idx++}`;        params.push(status); }

        query += ` ORDER BY t.created_at DESC LIMIT $${idx++} OFFSET $${idx++}`;
        params.push(Math.min(parseInt(limit) || 100, 500), parseInt(offset) || 0);

        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch collections' });
    }
});

// POST /api/collections — COL-02: owner records a cash/cheque collection
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { enrollment_id, amount, payment_mode } = req.body;
        const ownerId = req.user!.id;
        if (!enrollment_id || !amount || !payment_mode) {
            return res.status(400).json({ error: 'enrollment_id, amount, and payment_mode are required' });
        }
        if (!['CASH', 'CHEQUE'].includes(payment_mode)) {
            return res.status(400).json({ error: 'payment_mode must be CASH or CHEQUE' });
        }
        const check = await pool.query(
            `SELECT se.id, se.scheme_id FROM scheme_enrollments se
             JOIN schemes s ON se.scheme_id = s.id
             WHERE se.id = $1 AND s.owner_id = $2`,
            [enrollment_id, ownerId]
        );
        if (check.rows.length === 0) {
            return res.status(403).json({ error: 'Unauthorized access' });
        }
        const result = await pool.query(
            `INSERT INTO transactions (scheme_id, enrollment_id, amount, mode, type, status)
             VALUES ($1, $2, $3, $4, 'COLLECTION', 'POSTED') RETURNING *`,
            [check.rows[0].scheme_id, enrollment_id, amount, payment_mode]
        );
        res.status(201).json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to record collection' });
    }
});

// POST /api/collections/record — owner records a cash/cheque collection
router.post('/record', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { enrollment_id, amount, payment_mode } = req.body;
    const ownerId = req.user!.id;

    if (!enrollment_id || !amount || !payment_mode) {
      return res.status(400).json({ error: 'enrollment_id, amount, and payment_mode are required' });
    }
    if (!['CASH', 'CHEQUE'].includes(payment_mode)) {
      return res.status(400).json({ error: 'payment_mode must be CASH or CHEQUE' });
    }

    // Validate ownership — enrollment must belong to a scheme the caller owns
    const check = await pool.query(
      `SELECT se.id, se.scheme_id
       FROM scheme_enrollments se
       JOIN schemes s ON se.scheme_id = s.id
       WHERE se.id = $1 AND s.owner_id = $2`,
      [enrollment_id, ownerId]
    );
    if (check.rows.length === 0) {
      return res.status(403).json({ error: 'Unauthorized access' });
    }

    const result = await pool.query(
      `INSERT INTO transactions (scheme_id, enrollment_id, amount, mode, type, status)
       VALUES ($1, $2, $3, $4, 'COLLECTION', 'POSTED')
       RETURNING *`,
      [check.rows[0].scheme_id, enrollment_id, amount, payment_mode]
    );

    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    console.error('[Collection Error]', err.message);
    res.status(500).json({ error: 'Failed to record collection' });
  }
});

// POST /api/collections/mock-pay — dev/test only simulated payment
router.post('/mock-pay', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { enrollmentId, amount } = req.body as { enrollmentId: string; amount: number };

        if (!enrollmentId || !amount) {
            res.status(400).json({ success: false, error: 'enrollmentId and amount are required' });
            return;
        }

        // Verify enrollment belongs to caller and get scheme_id
        const enrollCheck = await pool.query(
            'SELECT id, scheme_id FROM scheme_enrollments WHERE id = $1 AND subscriber_id = $2',
            [enrollmentId, req.user!.id]
        );
        if (enrollCheck.rows.length === 0) {
            res.status(403).json({ success: false, error: 'Enrollment not found or unauthorized' }); return;
        }
        const schemeId = enrollCheck.rows[0].scheme_id;

        const mockUtr = Math.floor(100000000000 + Math.random() * 900000000000).toString();

        const result = await pool.query(
            `INSERT INTO transactions (scheme_id, enrollment_id, amount, mode, type, status, ledger_posted, utr)
             VALUES ($1, $2, $3, 'ONLINE', 'COLLECTION', 'POSTED', TRUE, $4)
             RETURNING *`,
            [schemeId, enrollmentId, amount, mockUtr]
        );

        res.status(200).json({ success: true, utr: mockUtr, data: result.rows[0] });
    } catch (err: any) {
        console.error('[mock-pay]', err.message);
        res.status(500).json({ success: false, error: 'Failed to record payment' });
    }
});

// GET /api/collections/overdue-scan (COL-04)
router.get('/overdue-scan', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { schemeId, status } = req.query;
        const params: any[] = [req.user!.id];
        let idx = 2;

        let query = `
            SELECT ins.*,
                   p.full_name, p.phone,
                   se.ticket_number, se.id as enrollment_id,
                   s.name as scheme_name,
                   (CURRENT_DATE - ins.due_date::date) as days_overdue
            FROM installment_schedules ins
            JOIN scheme_enrollments se ON ins.enrollment_id = se.id
            JOIN profiles p ON se.subscriber_id = p.id
            JOIN schemes s ON ins.scheme_id = s.id
            WHERE ins.status = 'PENDING'
              AND ins.due_date < CURRENT_DATE
              AND s.owner_id = $1
        `;

        if (schemeId) { query += ` AND ins.scheme_id = $${idx++}`; params.push(schemeId); }
        if (status)   { query += ` AND ins.status = $${idx++}`;    params.push(status); }

        query += ' ORDER BY ins.due_date ASC';
        const result = await pool.query(query, params);

        // Group by enrollment_id for arrears summary
        const grouped: Record<string, any> = {};
        for (const row of result.rows) {
            const key = row.enrollment_id;
            if (!grouped[key]) {
                grouped[key] = {
                    enrollment_id: key,
                    full_name:     row.full_name,
                    phone:         row.phone,
                    ticket_number: row.ticket_number,
                    scheme_name:   row.scheme_name,
                    total_arrears: 0,
                    installments:  [],
                };
            }
            grouped[key].total_arrears += parseFloat(row.amount || 0);
            grouped[key].installments.push(row);
        }

        res.json(Object.values(grouped));
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to run overdue scan' });
    }
});

// PATCH /api/collections/:id/mark-late (COL-05)
router.patch('/:id/mark-late', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        // Owner check via scheme
        const check = await pool.query(
            `SELECT ins.enrollment_id, s.owner_id, se.subscriber_id, s.name as scheme_name
             FROM installment_schedules ins
             JOIN schemes s ON ins.scheme_id = s.id
             JOIN scheme_enrollments se ON ins.enrollment_id = se.id
             WHERE ins.id = $1`,
            [req.params.id]
        );
        if (check.rows.length === 0) { res.status(404).json({ error: 'Installment not found' }); return; }
        if (check.rows[0].owner_id !== req.user!.id) { res.status(403).json({ error: 'Access denied' }); return; }

        const { enrollment_id, subscriber_id, scheme_name } = check.rows[0];

        await pool.query(
            `UPDATE installment_schedules SET status = 'LATE', updated_at = NOW() WHERE id = $1`,
            [req.params.id]
        );
        await pool.query(
            `UPDATE scheme_enrollments SET status = 'LATE', updated_at = NOW() WHERE id = $1`,
            [enrollment_id]
        );
        await pool.query(
            `INSERT INTO notifications (recipient_id, title, body, notification_type, channel)
             VALUES ($1, 'Payment Overdue', $2, 'PAYMENT_OVERDUE', 'PENDING_SIGN')`,
            [subscriber_id, `Your payment for ${scheme_name} is overdue. Please pay immediately to stay eligible for auctions.`]
        );

        res.json({ message: 'Marked as LATE' });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to mark late' });
    }
});

// PATCH /api/collections/:id/mark-default (COL-06)
router.patch('/:id/mark-default', requireAuth, async (req: AuthRequest, res: Response) => {
    const client = await pool.connect();
    try {
        const check = await pool.query(
            `SELECT ins.enrollment_id, ins.scheme_id, s.owner_id, se.subscriber_id, s.name as scheme_name
             FROM installment_schedules ins
             JOIN schemes s ON ins.scheme_id = s.id
             JOIN scheme_enrollments se ON ins.enrollment_id = se.id
             WHERE ins.id = $1`,
            [req.params.id]
        );
        if (check.rows.length === 0) { res.status(404).json({ error: 'Installment not found' }); return; }
        if (check.rows[0].owner_id !== req.user!.id) { res.status(403).json({ error: 'Access denied' }); return; }

        const { enrollment_id, scheme_id, subscriber_id, scheme_name } = check.rows[0];

        // Total outstanding arrears
        const arrearsRes = await pool.query(
            `SELECT COALESCE(SUM(amount), 0) as total
             FROM installment_schedules
             WHERE enrollment_id = $1 AND status IN ('PENDING','LATE')`,
            [enrollment_id]
        );
        const arrears = parseFloat(arrearsRes.rows[0].total);
        const cureDeadline = new Date();
        cureDeadline.setDate(cureDeadline.getDate() + 14);

        await client.query('BEGIN');

        await client.query(
            `UPDATE installment_schedules SET status = 'DEFAULT', updated_at = NOW() WHERE id = $1`,
            [req.params.id]
        );
        await client.query(
            `UPDATE scheme_enrollments SET status = 'DEFAULT', updated_at = NOW() WHERE id = $1`,
            [enrollment_id]
        );
        await client.query(
            `INSERT INTO default_notices
               (enrollment_id, scheme_id, subscriber_id, notice_type, arrears_amount,
                cure_deadline, notice_served_app, status)
             VALUES ($1, $2, $3, 'DEFAULT', $4, $5, TRUE, 'PENDING_SIGN')`,
            [enrollment_id, scheme_id, subscriber_id, arrears, cureDeadline.toISOString()]
        );
        await client.query(
            `INSERT INTO notifications (recipient_id, title, body, notification_type, channel)
             VALUES ($1, 'Legal Default Notice', $2, 'DEFAULT_NOTICE', 'PENDING_SIGN')`,
            [subscriber_id, `LEGAL NOTICE: Your chit payment for ${scheme_name} is in default. You have 14 days to cure the arrears or face substitution per Sec 32 of the Chit Funds Act.`]
        );

        await client.query('COMMIT');
        res.json({ message: 'Marked as DEFAULT', arrears_amount: arrears, cure_deadline: cureDeadline });
    } catch (err: any) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Failed to mark default' });
    } finally {
        client.release();
    }
});

export default router;
