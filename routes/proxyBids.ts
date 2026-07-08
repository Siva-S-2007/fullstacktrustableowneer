import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/proxy-bids?auctionId=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { auctionId } = req.query;
        if (!auctionId) { res.status(400).json({ error: 'auctionId is required' }); return; }

        const result = await pool.query(
            `SELECT pb.*, p.full_name
             FROM proxy_bids pb
             LEFT JOIN scheme_enrollments se ON pb.enrollment_id = se.id
             LEFT JOIN profiles p ON se.subscriber_id = p.id
             WHERE pb.auction_id = $1`,
            [auctionId]
        );
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch proxy bids' });
    }
});

// POST /api/proxy-bids (upsert)
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { auction_id, enrollment_id, max_amount } = req.body;

        const result = await pool.query(
            `INSERT INTO proxy_bids (auction_id, enrollment_id, max_amount)
             VALUES ($1, $2, $3)
             ON CONFLICT (auction_id, enrollment_id) DO UPDATE SET max_amount = $3, updated_at = NOW()
             RETURNING *`,
            [auction_id, enrollment_id, max_amount]
        );
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to set proxy bid' });
    }
});

// GET /api/proxy-bids/offline-subscribers?schemeId=
router.get('/offline-subscribers', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { schemeId } = req.query;
        if (!schemeId) { res.status(400).json({ error: 'schemeId is required' }); return; }

        const result = await pool.query(
            `SELECT se.id, p.full_name
             FROM scheme_enrollments se
             LEFT JOIN profiles p ON se.subscriber_id = p.id
             WHERE se.scheme_id = $1 AND se.enrollment_type = 'OFFLINE' AND se.status = 'ACTIVE'`,
            [schemeId]
        );
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch offline subscribers' });
    }
});

export default router;
