import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth, requireRole, requireApprovedOwner } from '../middleware/auth';

const router = Router();

// GET /api/schemes?ownerId=&search=&chitValue=&duration=
router.get('/', async (req: AuthRequest, res: Response) => {
    try {
        const { ownerId, search, chitValue, duration } = req.query;
        let query = `
            SELECT s.*,
                   (SELECT COUNT(*) FROM scheme_enrollments se WHERE se.scheme_id = s.id) as enrollment_count
            FROM schemes s WHERE 1=1
        `;
        const params: any[] = [];
        let idx = 1;

        if (ownerId) { query += ` AND s.owner_id = $${idx++}`; params.push(ownerId); }
        if (search) { query += ` AND s.name ILIKE $${idx++}`; params.push(`%${search}%`); }
        if (chitValue) { query += ` AND s.chit_value = $${idx++}`; params.push(chitValue); }
        if (duration) { query += ` AND s.duration_months = $${idx++}`; params.push(duration); }

        query += ' ORDER BY s.created_at DESC';

        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch schemes' });
    }
});

// GET /api/schemes/public — unauthenticated list of active schemes
router.get('/public', async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(`
            SELECT s.id, s.name, s.chit_value, s.duration_months,
                   c.company_name, c.pso_registration_number as pso_number
            FROM schemes s
            JOIN companies c ON s.owner_id = c.owner_id
            WHERE s.status = 'ACTIVE'
        `);
        res.json({ success: true, data: result.rows });
    } catch (err: any) {
        res.status(500).json({ success: false, error: 'Failed to fetch schemes' });
    }
});

// GET /api/schemes/:id/stats — aggregate stats for a scheme
router.get('/:id/stats', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const schemeId = req.params.id;
        const [scheme, enrollments, auctions, collections] = await Promise.all([
            pool.query('SELECT id, name, chit_value, members_count, duration_months, status, start_date FROM schemes WHERE id = $1', [schemeId]),
            pool.query(
                `SELECT
                    COUNT(*) FILTER (WHERE status = 'ACTIVE') as active,
                    COUNT(*) FILTER (WHERE status = 'PENDING') as pending,
                    COUNT(*) FILTER (WHERE status = 'COMPLETED') as completed,
                    COUNT(*) FILTER (WHERE status = 'WITHDRAWN') as withdrawn,
                    COUNT(*) as total
                 FROM scheme_enrollments WHERE scheme_id = $1`,
                [schemeId]
            ),
            pool.query(
                `SELECT
                    COUNT(*) FILTER (WHERE status = 'COMPLETED') as completed,
                    COUNT(*) as total,
                    SUM(CASE WHEN status = 'COMPLETED' THEN dividend_amount ELSE 0 END) as total_dividend
                 FROM auctions WHERE scheme_id = $1`,
                [schemeId]
            ),
            pool.query(
                `SELECT
                    COALESCE(SUM(amount) FILTER (WHERE type = 'COLLECTION' AND status = 'POSTED'), 0) as total_collected,
                    COALESCE(SUM(amount) FILTER (WHERE type = 'PRIZE_PAYOUT' AND status = 'POSTED'), 0) as total_prizes_paid,
                    COALESCE(SUM(amount) FILTER (WHERE type = 'COMMISSION' AND status = 'POSTED'), 0) as total_commission
                 FROM transactions WHERE scheme_id = $1`,
                [schemeId]
            ),
        ]);

        if (scheme.rows.length === 0) { res.status(404).json({ error: 'Scheme not found' }); return; }

        res.json({
            scheme: scheme.rows[0],
            enrollments: enrollments.rows[0],
            auctions: auctions.rows[0],
            financials: collections.rows[0],
        });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch scheme stats' });
    }
});

// PATCH /api/schemes/:id/status — transition scheme status
router.patch('/:id/status', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { status } = req.body;
        const validStatuses = [
            'DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REGISTRAR_FILING',
            'ENROLLMENT_OPEN', 'COMMENCEMENT_PENDING', 'ACTIVE', 'COMPLETED', 'CLOSED',
        ];
        if (!validStatuses.includes(status)) {
            res.status(400).json({ error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` });
            return;
        }

        const result = await pool.query(
            `UPDATE schemes SET status = $1, updated_at = NOW()
              WHERE id = $2 AND owner_id = $3
              RETURNING id, name, status`,
            [status, req.params.id, req.user!.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Scheme not found or not owned by you' }); return; }
        
        // Emit real-time schemes update
        const io = req.app.get('io');
        if (io) {
            io.to(`schemes:${req.user!.id}`).emit('schemes_change');
        }

        res.json({ data: result.rows[0] });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to update scheme status' });
    }
});

// GET /api/schemes/:id
router.get('/:id', async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query('SELECT * FROM schemes WHERE id = $1', [req.params.id]);
        if (result.rows.length === 0) { res.status(404).json({ error: 'Scheme not found' }); return; }

        const countResult = await pool.query(
            'SELECT COUNT(*) as count FROM scheme_enrollments WHERE scheme_id = $1',
            [req.params.id]
        );

        const scheme = result.rows[0];
        scheme.enrollment_count = parseInt(countResult.rows[0].count);
        res.json(scheme);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch scheme' });
    }
});

const mapSecurityType = (val: string): string => {
    if (!val) return 'GUARANTOR';
    const s = val.toUpperCase();
    if (s.includes('GUARANTOR')) return 'GUARANTOR';
    if (s.includes('FD') || s.includes('DEPOSIT')) return 'FD';
    if (s.includes('PROPERTY') || s.includes('DOCUMENT')) return 'PROPERTY';
    return 'PLATFORM_BACKED';
};

// POST /api/schemes — OWNER only, account must be APPROVED
router.post('/', requireAuth, requireRole(['OWNER']), requireApprovedOwner, async (req: AuthRequest, res: Response) => {
    try {
        const d = req.body;

        // HARD GATE 1: Members = Duration
        if (d.members_count !== d.duration_months) {
            return res.status(400).json({
                success: false,
                error: "Members must equal duration."
            });
        }

        // HARD GATE 2: Commission <= 7%
        if ((d.foreman_commission || 0) > 7) {
            return res.status(400).json({
                success: false,
                error: "Commission cannot exceed 7%."
            });
        }

        const mappedSecurityType = mapSecurityType(d.security_type);

        const result = await pool.query(
            `INSERT INTO schemes (
                owner_id, name, chit_id, pso_number, chit_value, members_count, duration_months,
                monthly_due, foreman_commission, start_date, status, auction_day, due_day, auction_freq,
                discount_min, discount_max, grace_period_days, late_fee, default_status_period,
                security_type, auction_duration_mins
            )
            VALUES (
                $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21
            )
            RETURNING *`,
            [
                req.user!.id,
                d.name,
                d.chit_id,
                d.pso_number,
                d.chit_value,
                d.members_count,
                d.duration_months,
                d.monthly_due,
                d.foreman_commission || 0,
                d.start_date,
                'DRAFT', // FIXED
                d.auction_day,
                d.due_day,
                d.auction_freq || 'Monthly',
                d.discount_min || 0,
                d.discount_max || 0,
                d.grace_period_days || 0,
                d.late_fee || 0,
                d.default_status_period || 0,
                mappedSecurityType,
                d.auction_duration_mins || 20
            ]
        );

        // Emit real-time schemes update
        const io = req.app.get('io');
        if (io) {
            io.to(`schemes:${req.user!.id}`).emit('schemes_change');
        }

        res.status(201).json(result.rows[0]);

    } catch (err: any) {
        console.error('[Schemes] Create error:', err.message);
        res.status(500).json({ error: 'Failed to create scheme' });
    }
});

// PUT /api/schemes/:id
const SCHEME_UPDATABLE = new Set([
    'name', 'chit_id', 'pso_number', 'chit_value', 'members_count', 'duration_months',
    'monthly_due', 'foreman_commission', 'start_date', 'auction_day', 'due_day',
    'auction_freq', 'discount_min', 'discount_max', 'grace_period_days', 'late_fee',
    'default_status_period', 'security_type', 'auction_duration_mins',
]);
// PUT /api/schemes/:id — OWNER only, account must be APPROVED
router.put('/:id', requireAuth, requireRole(['OWNER']), requireApprovedOwner, async (req: AuthRequest, res: Response) => {
    try {
        const fields = req.body;
        if (fields.security_type !== undefined) {
            fields.security_type = mapSecurityType(fields.security_type);
        }
        const keys = Object.keys(fields).filter(k => SCHEME_UPDATABLE.has(k));
        if (keys.length === 0) { res.status(400).json({ error: 'No valid fields to update' }); return; }

        const sets = keys.map((k, i) => `${k} = $${i + 2}`);
        const values = keys.map(k => fields[k]);

        const result = await pool.query(
            `UPDATE schemes SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 AND owner_id = $${keys.length + 2} RETURNING *`,
            [req.params.id, ...values, req.user!.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Scheme not found or not owned by you' }); return; }

        // Emit real-time schemes update
        const io = req.app.get('io');
        if (io) {
            io.to(`schemes:${req.user!.id}`).emit('schemes_change');
        }

        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to update scheme' });
    }
});

// DELETE /api/schemes/:id — delete a DRAFT scheme (no rollback once active)
router.delete('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const scheme = await pool.query(
            'SELECT id, status, owner_id FROM schemes WHERE id = $1',
            [req.params.id]
        );
        if (scheme.rows.length === 0) { res.status(404).json({ error: 'Scheme not found' }); return; }

        if (scheme.rows[0].owner_id !== req.user!.id) {
            res.status(403).json({ error: 'You do not own this scheme' }); return;
        }
        if (scheme.rows[0].status !== 'DRAFT') {
            res.status(400).json({ error: `Only DRAFT schemes can be deleted. Current status: ${scheme.rows[0].status}` });
            return;
        }

        await pool.query('DELETE FROM schemes WHERE id = $1', [req.params.id]);

        // Emit real-time schemes update
        const io = req.app.get('io');
        if (io) {
            io.to(`schemes:${req.user!.id}`).emit('schemes_change');
        }

        res.json({ message: 'Scheme deleted' });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to delete scheme' });
    }
});

export default router;
