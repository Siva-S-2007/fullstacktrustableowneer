import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/bids?auctionId=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { auctionId } = req.query;
        if (!auctionId) { res.status(400).json({ error: 'auctionId is required' }); return; }

        const result = await pool.query(
            `SELECT b.*,
                    json_build_object(
                        'id', se.id,
                        'subscriber_id', se.subscriber_id,
                        'ticket_number', se.ticket_number,
                        'profiles', json_build_object('full_name', p.full_name)
                    ) as scheme_enrollments
             FROM bids b
             LEFT JOIN scheme_enrollments se ON b.enrollment_id = se.id
             LEFT JOIN profiles p ON se.subscriber_id = p.id
             WHERE b.auction_id = $1
             ORDER BY b.amount ASC`,
            [auctionId]
        );
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch bids' });
    }
});

// POST /api/bids
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    const client = await pool.connect();

    try {
        const { auction_id, enrollment_id, amount, bid_type } = req.body;

        if (!auction_id || !enrollment_id || !amount) {
            res.status(400).json({ error: 'Missing required fields' });
            return;
        }

        await client.query('BEGIN');

        // Lock auction row
        const auctionRes = await client.query(
            `SELECT * FROM auctions WHERE id = $1 FOR UPDATE`,
            [auction_id]
        );

        if (auctionRes.rows.length === 0) {
            throw new Error('Auction not found');
        }

        const auction = auctionRes.rows[0];

        // Validate auction status
        if (auction.status !== 'LIVE') {
            throw new Error('Auction is not live');
        }

        // Validate enrollment
        const enrollRes = await client.query(
            `SELECT * FROM scheme_enrollments
             WHERE id = $1 AND status = 'ACTIVE'`,
            [enrollment_id]
        );

        if (enrollRes.rows.length === 0) {
            throw new Error('Invalid or inactive enrollment');
        }

        // Get current lowest bid
        const bidRes = await client.query(
            `SELECT MIN(amount) as current_bid
             FROM bids
             WHERE auction_id = $1`,
            [auction_id]
        );

        const currentBid =
            bidRes.rows[0].current_bid ?? Number.MAX_SAFE_INTEGER;

        // Enforce reverse auction rule
        if (amount >= currentBid) {
            throw new Error('Bid must be lower than current best bid');
        }

        // Prevent same bidder re-bidding
        const bestBidRes = await client.query(
            `SELECT enrollment_id
             FROM bids
             WHERE auction_id = $1
             ORDER BY amount ASC
             LIMIT 1`,
            [auction_id]
        );

        if (
            bestBidRes.rows.length > 0 &&
            bestBidRes.rows[0].enrollment_id === enrollment_id
        ) {
            throw new Error('You already hold the best bid');
        }

        // Insert bid
        const insertRes = await client.query(
            `INSERT INTO bids (auction_id, enrollment_id, amount, bid_type)
             VALUES ($1, $2, $3, $4)
             RETURNING *`,
            [auction_id, enrollment_id, amount, bid_type || 'ONLINE']
        );

        const newBid = insertRes.rows[0];

        await client.query('COMMIT');

        res.status(201).json(newBid);

    } catch (err: any) {
        await client.query('ROLLBACK');
        res.status(400).json({ error: err.message });
    } finally {
        client.release();
    }
});

export default router;
