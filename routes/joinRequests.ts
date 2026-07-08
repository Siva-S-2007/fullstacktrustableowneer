import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/join-requests — pending requests for owner's schemes
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;

        const schemesResult = await pool.query('SELECT id FROM schemes WHERE owner_id = $1', [userId]);
        if (schemesResult.rows.length === 0) { res.json([]); return; }

        const schemeIds = schemesResult.rows.map(s => s.id);

        const result = await pool.query(
            `SELECT sjr.*,
                    row_to_json(p) as user_info,
                    json_build_object('id', s.id, 'name', s.name, 'chit_id', s.chit_id) as scheme_info
             FROM scheme_join_requests sjr
             LEFT JOIN profiles p ON sjr.subscriber_id = p.id
             LEFT JOIN schemes s ON sjr.scheme_id = s.id
             WHERE sjr.scheme_id = ANY($1) AND sjr.status = 'PENDING'`,
            [schemeIds]
        );
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch join requests' });
    }
});

// GET /api/join-requests/my — subscriber's own requests
router.get('/my', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const subscriberId = req.user!.id;
        const { status } = req.query;

        let query = `
            SELECT sjr.*,
                   json_build_object('name', s.name, 'chit_value', s.chit_value, 'duration_months', s.duration_months, 'id', s.id) as scheme_info
            FROM scheme_join_requests sjr
            LEFT JOIN schemes s ON sjr.scheme_id = s.id
            WHERE sjr.subscriber_id = $1
        `;
        const params: any[] = [subscriberId];
        let idx = 2;

        if (status) { query += ` AND sjr.status = $${idx++}`; params.push(status); }

        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch requests' });
    }
});

// GET /api/join-requests/count?status=
router.get('/count', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const subscriberId = req.user!.id;
        const status = req.query.status || 'ACCEPTED';
        const result = await pool.query(
            'SELECT COUNT(*) as count FROM scheme_join_requests WHERE subscriber_id = $1 AND status = $2',
            [subscriberId, status]
        );
        res.json({ count: parseInt(result.rows[0].count) });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to count requests' });
    }
});

// POST /api/join-requests/:id/process — owner accepts or denies a request
router.post('/:id/process', requireAuth, async (req: AuthRequest, res: Response) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { action } = req.body;

        if (action === 'ACCEPT') {
            const reqResult = await client.query('SELECT * FROM scheme_join_requests WHERE id = $1', [req.params.id]);
            if (reqResult.rows.length === 0) {
                await client.query('ROLLBACK');
                res.status(404).json({ error: 'Join request not found' });
                return;
            }
            const joinReq = reqResult.rows[0];

            const countResult = await client.query(
                `SELECT COUNT(*) as count FROM scheme_enrollments WHERE scheme_id = $1 AND status = 'ACTIVE'`,
                [joinReq.scheme_id]
            );
            const schemeRes = await client.query(
                'SELECT members_count, monthly_due, duration_months, start_date FROM schemes WHERE id = $1',
                [joinReq.scheme_id]
            );
            if (!schemeRes.rows.length) {
                await client.query('ROLLBACK');
                res.status(404).json({ error: 'Scheme not found' });
                return;
            }
            const scheme = schemeRes.rows[0];

            if (parseInt(countResult.rows[0].count) >= scheme.members_count) {
                await client.query('ROLLBACK');
                res.status(400).json({ error: 'Scheme is full' });
                return;
            }

            const ticketRes = await client.query(
                'SELECT COALESCE(MAX(ticket_number), 0) as max_ticket FROM scheme_enrollments WHERE scheme_id = $1',
                [joinReq.scheme_id]
            );
            const nextTicket = parseInt(ticketRes.rows[0].max_ticket) + 1;

            const enrollResult = await client.query(
                `INSERT INTO scheme_enrollments (scheme_id, subscriber_id, ticket_number, enrollment_type, status)
                 VALUES ($1, $2, $3, 'ONLINE', 'ACTIVE') RETURNING id`,
                [joinReq.scheme_id, joinReq.subscriber_id, nextTicket]
            );
            const enrollmentId = enrollResult.rows[0].id;

            // Auto-generate installment schedules
            const startDate = scheme.start_date ? new Date(scheme.start_date) : new Date();
            for (let i = 1; i <= scheme.duration_months; i++) {
                const dueDate = new Date(startDate);
                dueDate.setMonth(dueDate.getMonth() + (i - 1));
                await client.query(
                    `INSERT INTO installment_schedules
                     (enrollment_id, scheme_id, installment_number, due_date, amount, status)
                     VALUES ($1, $2, $3, $4, $5, 'PENDING')`,
                    [enrollmentId, joinReq.scheme_id, i, dueDate.toISOString().split('T')[0], scheme.monthly_due]
                );
            }
        }

        const newStatus = action === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED';
        await client.query(
            'UPDATE scheme_join_requests SET status = $1 WHERE id = $2',
            [newStatus, req.params.id]
        );

        await client.query('COMMIT');
        res.json({ message: `Request ${newStatus.toLowerCase()}` });
    } catch (err: any) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Failed to process request' });
    } finally {
        client.release();
    }
});

// POST /api/join-requests/check
router.post('/check', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { scheme_id, subscriber_id } = req.body;
        const result = await pool.query(
            'SELECT status FROM scheme_join_requests WHERE scheme_id = $1 AND subscriber_id = $2',
            [scheme_id, subscriber_id || req.user!.id]
        );
        res.json({ hasRequested: result.rows.length > 0, status: result.rows[0]?.status });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to check request status' });
    }
});

// POST /api/join-requests — subscriber applies to join a scheme
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { scheme_id } = req.body;
        if (!scheme_id) {
            res.status(400).json({ success: false, error: 'scheme_id is required' });
            return;
        }

        const userId = req.user!.id;
        const userIp = req.ip || req.socket?.remoteAddress;

        // KYC check via profiles table
        const kycResult = await pool.query(
            `SELECT kyc_status FROM profiles WHERE id = $1 AND kyc_status = 'COMPLETED' LIMIT 1`,
            [userId]
        );
        if (!kycResult.rows.length) {
            res.status(403).json({ success: false, error: 'KYC must be completed before joining a scheme' });
            return;
        }

        // Scheme existence + capacity check
        const scheme = await pool.query(
            `SELECT s.members_count,
                    (SELECT COUNT(*) FROM scheme_enrollments WHERE scheme_id = s.id AND status = 'ACTIVE') as active_count
             FROM schemes s WHERE s.id = $1 AND s.status IN ('ACTIVE', 'ENROLLMENT_OPEN')`,
            [scheme_id]
        );
        if (!scheme.rows.length) {
            res.status(404).json({ success: false, error: 'Scheme not found or not accepting enrollments' });
            return;
        }
        if (parseInt(scheme.rows[0].active_count) >= scheme.rows[0].members_count) {
            res.status(400).json({ success: false, error: 'Scheme is full' });
            return;
        }

        // Duplicate check
        const existing = await pool.query(
            'SELECT status FROM scheme_join_requests WHERE scheme_id = $1 AND subscriber_id = $2',
            [scheme_id, userId]
        );
        if (existing.rows.length) {
            res.status(409).json({ success: false, error: `Already applied — current status: ${existing.rows[0].status}` });
            return;
        }

        const result = await pool.query(
            `INSERT INTO scheme_join_requests (scheme_id, subscriber_id, ip_address)
             VALUES ($1, $2, $3) RETURNING *`,
            [scheme_id, userId, userIp]
        );

        res.status(201).json({ success: true, data: result.rows[0] });
    } catch (err: any) {
        res.status(500).json({ success: false, error: 'Failed to submit join request' });
    }
});

export default router;
