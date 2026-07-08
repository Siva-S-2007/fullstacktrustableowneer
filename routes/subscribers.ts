import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/subscribers?schemeId=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { schemeId } = req.query;
        let query = `
            SELECT se.*,
                   json_build_object(
                       'full_name', p.full_name, 'phone', p.phone, 'email', p.email,
                       'employment_status', p.employment_status, 'city', p.city,
                       'verification_status', p.verification_status
                   ) as profiles,
                   (SELECT COALESCE(json_agg(json_build_object('amount', t.amount)), '[]'::json)
                    FROM transactions t WHERE t.enrollment_id = se.id) as transactions
            FROM scheme_enrollments se
            LEFT JOIN profiles p ON se.subscriber_id = p.id
            WHERE 1=1
        `;
        const params: any[] = [];
        let idx = 1;

        if (schemeId) { query += ` AND se.scheme_id = $${idx++}`; params.push(schemeId); }

        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch subscribers' });
    }
});

// GET /api/subscribers/:enrollmentId
router.get('/:enrollmentId', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT se.*,
                    row_to_json(p) as profiles,
                    row_to_json(s) as schemes,
                    (SELECT json_agg(n) FROM scheme_nominees n WHERE n.enrollment_id = se.id) as scheme_nominees,
                    (SELECT COALESCE(json_agg(t), '[]'::json) FROM transactions t WHERE t.enrollment_id = se.id) as transactions
             FROM scheme_enrollments se
             LEFT JOIN profiles p ON se.subscriber_id = p.id
             LEFT JOIN schemes s ON se.scheme_id = s.id
             WHERE se.id = $1`,
            [req.params.enrollmentId]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Subscriber not found' }); return; }
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch subscriber details' });
    }
});

export default router;
