import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { sendNotification } from '../services/notification';
import { MSG91_CONFIG } from '../config/communications';

const router = Router();

// GET /api/default-notices?schemeId=&status=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { schemeId, status, limit = '100', offset = '0' } = req.query as Record<string, string>;
        const role = req.user!.role;
        const userId = req.user!.id;

        let query = `
            SELECT dn.*, p.full_name as subscriber_name, se.ticket_number
            FROM default_notices dn
            LEFT JOIN scheme_enrollments se ON dn.enrollment_id = se.id
            LEFT JOIN profiles p ON se.subscriber_id = p.id
            LEFT JOIN schemes s ON dn.scheme_id = s.id
            WHERE 1=1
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

        if (schemeId) { query += ` AND dn.scheme_id = $${idx++}`; params.push(schemeId); }
        if (status)   { query += ` AND dn.status = $${idx++}`;   params.push(status); }

        query += ` ORDER BY dn.notice_date DESC LIMIT $${idx++} OFFSET $${idx++}`;
        params.push(Math.min(parseInt(limit) || 100, 500), parseInt(offset) || 0);

        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch default notices' });
    }
});

// POST /api/default-notices — Issue a 14-day default notice (Sec 32 CFA) — OWNER/ADMIN only
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (req.user!.role !== 'OWNER' && req.user!.role !== 'ADMIN') {
            res.status(403).json({ error: 'Owner access required' }); return;
        }

        const { enrollment_id, scheme_id, arrears_amount, penalty_amount } = req.body;
        if (!enrollment_id || !scheme_id) {
            res.status(400).json({ error: 'enrollment_id and scheme_id are required' }); return;
        }

        // Ownership gate: OWNER must own the scheme
        if (req.user!.role === 'OWNER') {
            const ownerCheck = await pool.query(
                'SELECT 1 FROM schemes WHERE id = $1 AND owner_id = $2',
                [scheme_id, req.user!.id]
            );
            if (ownerCheck.rows.length === 0) {
                res.status(403).json({ error: 'Unauthorized' }); return;
            }
        }

        const cureDeadline = new Date();
        cureDeadline.setDate(cureDeadline.getDate() + 14);

        const result = await pool.query(
            `INSERT INTO default_notices (enrollment_id, scheme_id, arrears_amount, penalty_amount, cure_deadline)
             VALUES ($1,$2,$3,$4,$5) RETURNING *`,
            [enrollment_id, scheme_id, arrears_amount || 0, penalty_amount || 0, cureDeadline.toISOString()]
        );

        await pool.query('UPDATE scheme_enrollments SET status = $1 WHERE id = $2', ['DEFAULTED', enrollment_id]);

        const io = req.app.get('io');
        if (io) {
            const enrollResult = await pool.query('SELECT subscriber_id FROM scheme_enrollments WHERE id = $1', [enrollment_id]);
            if (enrollResult.rows[0]) {
                io.to(`notifications:${enrollResult.rows[0].subscriber_id}`).emit('notification', {
                    type: 'DEFAULT_NOTICE',
                    data: result.rows[0]
                });
            }
        }

        res.status(201).json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to issue default notice' });
    }
});

// PUT /api/default-notices/:id — OWNER/ADMIN only
const NOTICE_UPDATABLE = new Set(['status', 'notice_date', 'cure_deadline', 'arrears_amount', 'penalty_amount']);
router.put('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (req.user!.role !== 'OWNER' && req.user!.role !== 'ADMIN') {
            res.status(403).json({ error: 'Owner access required' }); return;
        }

        if (req.user!.role === 'OWNER') {
            const ownerCheck = await pool.query(
                `SELECT 1 FROM default_notices dn
                 JOIN schemes s ON dn.scheme_id = s.id
                 WHERE dn.id = $1 AND s.owner_id = $2`,
                [req.params.id, req.user!.id]
            );
            if (ownerCheck.rows.length === 0) { res.status(403).json({ error: 'Unauthorized' }); return; }
        }

        const fields = { ...req.body };

        if (fields?.status === 'DEFAULT') {
            const dispatchDate = new Date();
            const cureEnd = new Date(dispatchDate);
            cureEnd.setDate(cureEnd.getDate() + 14);
            fields.notice_date = dispatchDate;
            fields.cure_deadline = cureEnd;
        }

        const keys = Object.keys(fields).filter(k => NOTICE_UPDATABLE.has(k));
        if (keys.length === 0) { res.status(400).json({ error: 'No valid fields to update' }); return; }

        const sets = keys.map((k, i) => `${k} = $${i + 2}`);
        const values = keys.map(k => fields[k]);

        const result = await pool.query(
            `UPDATE default_notices SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`,
            [req.params.id, ...values]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Notice not found' }); return; }

        if (fields.status === 'CURED') {
            await pool.query('UPDATE scheme_enrollments SET status = $1 WHERE id = $2', ['ACTIVE', result.rows[0].enrollment_id]);
        }

        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to update default notice' });
    }
});

// GET /api/default-notices/:id (DN-04)
router.get('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT dn.*,
                    p.full_name, p.phone,
                    s.name as scheme_name,
                    se.ticket_number
             FROM default_notices dn
             JOIN scheme_enrollments se ON dn.enrollment_id = se.id
             JOIN profiles p ON se.subscriber_id = p.id
             JOIN schemes s ON dn.scheme_id = s.id
             WHERE dn.id = $1`,
            [req.params.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Notice not found' }); return; }

        const notice = result.rows[0];
        const schemeRes = await pool.query('SELECT owner_id FROM schemes WHERE id = $1', [notice.scheme_id]);
        if (schemeRes.rows[0]?.owner_id !== req.user!.id) {
            res.status(403).json({ error: 'Access denied' }); return;
        }

        res.json(notice);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch default notice' });
    }
});

// PATCH /api/default-notices/:id/resolve — DN-03: OWNER/ADMIN only
router.patch('/:id/resolve', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (req.user!.role !== 'OWNER' && req.user!.role !== 'ADMIN') {
            res.status(403).json({ error: 'Owner access required' }); return;
        }

        if (req.user!.role === 'OWNER') {
            const ownerCheck = await pool.query(
                `SELECT 1 FROM default_notices dn
                 JOIN schemes s ON dn.scheme_id = s.id
                 WHERE dn.id = $1 AND s.owner_id = $2`,
                [req.params.id, req.user!.id]
            );
            if (ownerCheck.rows.length === 0) { res.status(403).json({ error: 'Unauthorized' }); return; }
        }

        const result = await pool.query(
            `UPDATE default_notices SET status = 'RESOLVED', updated_at = NOW() WHERE id = $1 RETURNING *`,
            [req.params.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Notice not found' }); return; }

        await pool.query(
            'UPDATE scheme_enrollments SET status = $1 WHERE id = $2',
            ['ACTIVE', result.rows[0].enrollment_id]
        );
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to resolve default notice' });
    }
});

// PATCH /api/default-notices/:id/sign — Foreman eSign gate (Aadhaar DSC)
// Once signed, dispatches the Sec 32 notice via SMS + Push to subscriber.
router.patch('/:id/sign', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (req.user!.role !== 'OWNER' && req.user!.role !== 'ADMIN') {
            res.status(403).json({ error: 'Owner access required' }); return;
        }

        const { esign_reference } = req.body;   // eSign provider's transaction ref
        if (!esign_reference) {
            res.status(400).json({ error: 'esign_reference is required' }); return;
        }

        if (req.user!.role === 'OWNER') {
            const ownerCheck = await pool.query(
                `SELECT 1 FROM default_notices dn
                 JOIN schemes s ON dn.scheme_id = s.id
                 WHERE dn.id = $1 AND s.owner_id = $2`,
                [req.params.id, req.user!.id]
            );
            if (ownerCheck.rows.length === 0) { res.status(403).json({ error: 'Unauthorized' }); return; }
        }

        const result = await pool.query(
            `UPDATE default_notices
             SET status = 'NOTICE_SENT', notice_served_app = TRUE,
                 notice_date = NOW(), updated_at = NOW()
             WHERE id = $1 AND status = 'PENDING_SIGN'
             RETURNING *, (SELECT subscriber_id FROM scheme_enrollments WHERE id = enrollment_id) AS subscriber_id,
                           (SELECT name FROM schemes WHERE id = scheme_id) AS scheme_name`,
            [req.params.id]
        );
        if (result.rows.length === 0) {
            res.status(404).json({ error: 'Notice not found or already signed' }); return;
        }

        const notice = result.rows[0];

        // Audit: record the eSign action
        await pool.query(
            `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, new_data)
             VALUES ($1, $2, 'DEFAULT_NOTICE_SIGNED', 'default_notices', $3, $4)`,
            [req.user!.id, req.user!.role, notice.id, JSON.stringify({ esign_reference })]
        );

        // Dispatch statutory Sec 32 notice via SMS + Push now that Foreman has signed
        const msg = `LEGAL NOTICE: Your chit payment for ${notice.scheme_name} is in default. You have 14 days to cure the arrears or face substitution per Sec 32 of the Chit Funds Act.`;
        await sendNotification(notice.subscriber_id, 'DEFAULT_NOTICE', msg, {
            templateId: MSG91_CONFIG.templates.defaultNotice,
            channels:   ['IN_APP', 'SMS', 'PUSH'],
        });

        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to sign default notice' });
    }
});

// GET /api/default-notices/:id/can-substitute — Check if 14-day period has lapsed
router.get('/:id/can-substitute', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query('SELECT * FROM default_notices WHERE id = $1', [req.params.id]);
        if (result.rows.length === 0) { res.status(404).json({ error: 'Notice not found' }); return; }
        const notice = result.rows[0];
        const now = new Date();
        const deadline = new Date(notice.cure_deadline);
        const canSubstitute = now > deadline && notice.status !== 'CURED';
        const daysRemaining = Math.max(0, Math.ceil((deadline.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
        res.json({ can_substitute: canSubstitute, days_remaining: daysRemaining, notice });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to check substitution eligibility' });
    }
});

export default router;
