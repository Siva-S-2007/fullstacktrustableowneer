import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// POST /api/auctions — create a new upcoming auction for a scheme
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { scheme_id, auction_number, auction_date, auction_mode } = req.body;
        if (!scheme_id) { res.status(400).json({ error: 'scheme_id is required' }); return; }

        const scheme = await pool.query(
            'SELECT id, status FROM schemes WHERE id = $1 AND (owner_id = $2 OR $3 = $4)',
            [scheme_id, req.user!.id, req.user!.role, 'ADMIN']
        );
        if (scheme.rows.length === 0) { res.status(404).json({ error: 'Scheme not found or unauthorized' }); return; }
        if (!['ACTIVE', 'ENROLLMENT_OPEN', 'COMMENCEMENT_PENDING'].includes(scheme.rows[0].status)) {
            res.status(400).json({ error: 'Auctions can only be created for ACTIVE schemes' }); return;
        }

        // PSO gate — JOB-03: block if PSO is missing or expired
        const psoRes = await pool.query(
            `SELECT due_date FROM compliance_items WHERE scheme_id = $1 AND item_type = 'PSO_REGISTRATION' AND status != 'EXPIRED' ORDER BY due_date DESC LIMIT 1`,
            [scheme_id]
        );
        if (psoRes.rows.length === 0) {
            res.status(403).json({ error: 'PSO_NOT_REGISTERED', message: 'No PSO registration on file. Upload your PSO certificate in the compliance section.' }); return;
        }
        const psoExpiry = new Date(psoRes.rows[0].due_date);
        const nowDate = new Date();
        if (psoExpiry < nowDate) {
            res.status(403).json({ error: 'PSO_EXPIRED', message: 'Your PSO registration has expired. Renew it and upload the certificate before creating auctions.' }); return;
        }
        const daysUntilExpiry = Math.ceil((psoExpiry.getTime() - nowDate.getTime()) / (1000 * 60 * 60 * 24));
        const psoWarning = daysUntilExpiry <= 30 ? `PSO expires in ${daysUntilExpiry} days. Renew soon to avoid auction block.` : null;

        // Auto-calculate auction_number if not supplied
        let nextNumber = auction_number;
        if (!nextNumber) {
            const maxRes = await pool.query(
                'SELECT COALESCE(MAX(auction_number), 0) + 1 as next FROM auctions WHERE scheme_id = $1',
                [scheme_id]
            );
            nextNumber = maxRes.rows[0].next;
        }

        const result = await pool.query(
            `INSERT INTO auctions (scheme_id, auction_number, auction_date, auction_mode, status)
             VALUES ($1, $2, $3, $4, 'UPCOMING') RETURNING *`,
            [scheme_id, nextNumber, auction_date || null, auction_mode || 'SEALED_BID']
        );

        const response: any = result.rows[0];
        if (psoWarning) response.warning = psoWarning;
        res.status(201).json(response);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to create auction' });
    }
});

// GET /api/auctions?ownerId=&schemeId=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { ownerId, schemeId } = req.query;
        let query = `
            SELECT a.*,
                   row_to_json(s) as schemes
            FROM auctions a
            LEFT JOIN schemes s ON a.scheme_id = s.id
            WHERE 1=1
        `;
        const params: any[] = [];
        let idx = 1;

        if (schemeId) { query += ` AND a.scheme_id = $${idx++}`; params.push(schemeId); }
        else if (ownerId) { query += ` AND s.owner_id = $${idx++}`; params.push(ownerId); }

        query += ' ORDER BY a.auction_date ASC';
        const result = await pool.query(query, params);

        // Filter out auctions where scheme is null (orphaned)
        const validData = result.rows.filter((a: any) => a.schemes);
        res.json(validData);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch auctions' });
    }
});

// GET /api/auctions/:id
router.get('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query('SELECT * FROM auctions WHERE id = $1', [req.params.id]);
        if (result.rows.length === 0) { res.status(404).json({ error: 'Auction not found' }); return; }
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch auction' });
    }
});

// GET /api/auctions/:id/result — AUC-06
router.get('/:id/result', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT a.id, a.auction_number, a.status, a.winning_bid, a.dividend_amount,
                    a.winner_enrollment_id,
                    json_build_object(
                        'id', se.id,
                        'ticket_number', se.ticket_number,
                        'subscriber_id', se.subscriber_id,
                        'profiles', json_build_object('full_name', p.full_name)
                    ) as winner
             FROM auctions a
             LEFT JOIN scheme_enrollments se ON a.winner_enrollment_id = se.id
             LEFT JOIN profiles p ON se.subscriber_id = p.id
             WHERE a.id = $1`,
            [req.params.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Auction not found' }); return; }

        const row = result.rows[0];
        if (!row.winner_enrollment_id) {
            res.status(400).json({ error: 'Auction result not yet available' }); return;
        }

        res.json({
            auction_id:      row.id,
            auction_number:  row.auction_number,
            winning_bid:     row.winning_bid,
            dividend_amount: row.dividend_amount,
            winner:          row.winner,
        });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch auction result' });
    }
});

// GET /api/auctions/:id/eligible — AUC-07
router.get('/:id/eligible', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const auctionRes = await pool.query(
            'SELECT scheme_id, status FROM auctions WHERE id = $1',
            [req.params.id]
        );
        if (auctionRes.rows.length === 0) { res.status(404).json({ error: 'Auction not found' }); return; }

        const auction = auctionRes.rows[0];
        if (!['UPCOMING', 'LIVE'].includes(auction.status)) {
            res.status(400).json({ error: 'Auction is not open for bidding' }); return;
        }

        const result = await pool.query(
            `SELECT se.id, se.ticket_number, se.subscriber_id, se.status,
                    json_build_object('full_name', p.full_name) as profiles
             FROM scheme_enrollments se
             INNER JOIN profiles p ON se.subscriber_id = p.id
             WHERE se.scheme_id = $1
               AND se.status = 'ACTIVE'
               AND EXISTS (
                   SELECT 1 FROM installment_schedules ins
                   WHERE ins.enrollment_id = se.id
                     AND ins.status = 'PAID'
                     AND ins.due_date <= CURRENT_DATE
               )
             ORDER BY se.ticket_number ASC`,
            [auction.scheme_id]
        );

        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch eligible enrollments' });
    }
});

// PUT /api/auctions/:id — OWNER/ADMIN only
const AUCTION_UPDATABLE = new Set([
    'auction_date', 'auction_mode', 'status', 'winner_enrollment_id',
    'winning_bid', 'dividend_amount', 'payout_status', 'minutes_signed',
]);
router.put('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (req.user!.role !== 'OWNER' && req.user!.role !== 'ADMIN') {
            res.status(403).json({ error: 'Owner access required' }); return;
        }
        if (req.user!.role === 'OWNER') {
            const ownerCheck = await pool.query(
                `SELECT 1 FROM auctions a JOIN schemes s ON a.scheme_id = s.id WHERE a.id = $1 AND s.owner_id = $2`,
                [req.params.id, req.user!.id]
            );
            if (ownerCheck.rows.length === 0) { res.status(403).json({ error: 'Unauthorized' }); return; }
        }
        const fields = req.body;
        const keys = Object.keys(fields).filter(k => AUCTION_UPDATABLE.has(k));
        if (keys.length === 0) { res.status(400).json({ error: 'No valid fields to update' }); return; }

        const sets = keys.map((k, i) => `${k} = $${i + 2}`);
        const values = keys.map(k => fields[k]);

        const result = await pool.query(
            `UPDATE auctions SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`,
            [req.params.id, ...values]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Auction not found' }); return; }
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to update auction' });
    }
});

// POST /api/auctions/:id/start — OWNER/ADMIN only
router.post('/:id/start', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
    if (req.user!.role !== 'OWNER' && req.user!.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Owner access required' });
    }
    // 1. Fetch auction
    const auctionRes = await pool.query(
        `SELECT * FROM auctions WHERE id = $1`,
        [req.params.id]
    );

    if (auctionRes.rows.length === 0) {
        return res.status(404).json({ error: 'Auction not found' });
    }

    const auction = auctionRes.rows[0];

    // 2. Ownership check
    if (req.user!.role !== 'ADMIN') {
        const ownerCheck = await pool.query(
            'SELECT 1 FROM schemes WHERE id = $1 AND owner_id = $2',
            [auction.scheme_id, req.user!.id]
        );
        if (ownerCheck.rows.length === 0) return res.status(403).json({ error: 'Unauthorized' });
    }

    // 3. Validate state
    if (auction.status !== 'UPCOMING') {
        return res.status(400).json({
            error: `Cannot start auction in ${auction.status} state`
        });
    }

    // 4. Validate auction date
    if (!auction.auction_date) {
        return res.status(400).json({
            error: 'Auction date must be set before starting'
        });
    }

    // 5. PSO gate — block start if PSO expired or missing
    const psoStart = await pool.query(
        `SELECT due_date FROM compliance_items WHERE scheme_id = $1 AND item_type = 'PSO_REGISTRATION' AND status != 'EXPIRED' ORDER BY due_date DESC LIMIT 1`,
        [auction.scheme_id]
    );
    if (psoStart.rows.length === 0) {
        return res.status(403).json({ error: 'PSO_NOT_REGISTERED', message: 'No PSO registration on file. Upload your PSO certificate before starting auctions.' });
    }
    if (new Date(psoStart.rows[0].due_date) < new Date()) {
        return res.status(403).json({ error: 'PSO_EXPIRED', message: 'Your PSO registration has expired. Renew it before starting auctions.' });
    }

    // 6. Start auction
    const result = await pool.query(
        `UPDATE auctions
         SET status = 'LIVE', updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [req.params.id]
    );

    const updatedAuction = result.rows[0];

    // 7. Emit via socket
    const io = req.app.get('io');
    if (io) {
        io.to(`auction:${req.params.id}`).emit('auction_update', updatedAuction);
    }

    res.json(updatedAuction);

} catch (err: any) {
    console.error('[START ERROR]:', err);
    res.status(500).json({ error: err.message });
}
});

// POST /api/auctions/:id/finalize
router.post('/:id/finalize', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { schemeId } = req.body;
        const result = await pool.query('SELECT * FROM finalize_auction($1)', [schemeId]);

        const io = req.app.get('io');
        if (io) {
            // Fetch the updated auction to broadcast
            const auctionResult = await pool.query('SELECT * FROM auctions WHERE id = $1', [req.params.id]);
            if (auctionResult.rows.length > 0) {
                io.to(`auction:${req.params.id}`).emit('auction_update', auctionResult.rows[0]);
            }
        }

        res.json(result.rows[0] || { message: 'Auction finalized' });
    } catch (err: any) {
        console.error('[Auctions] Finalize error:', err.message);
        res.status(500).json({ error: 'Failed to finalize auction' });
    }
});

// POST /api/auctions/:id/cancel — OWNER/ADMIN only
router.post('/:id/cancel', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (req.user!.role !== 'OWNER' && req.user!.role !== 'ADMIN') {
            res.status(403).json({ error: 'Owner access required' }); return;
        }
        const { reason } = req.body;
        const current = await pool.query(
            `SELECT a.status, s.owner_id FROM auctions a JOIN schemes s ON a.scheme_id = s.id WHERE a.id = $1`,
            [req.params.id]
        );
        if (current.rows.length === 0) { res.status(404).json({ error: 'Auction not found' }); return; }
        if (req.user!.role === 'OWNER' && current.rows[0].owner_id !== req.user!.id) {
            res.status(403).json({ error: 'Unauthorized' }); return;
        }

        const cancellable = ['UPCOMING', 'NOTICE_SENT', 'LIVE'];
        if (!cancellable.includes(current.rows[0].status)) {
            res.status(400).json({ error: `Cannot cancel auction in '${current.rows[0].status}' status` });
            return;
        }

        const result = await pool.query(
            `UPDATE auctions SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1 RETURNING *`,
            [req.params.id]
        );

        const io = req.app.get('io');
        if (io) io.to(`auction:${req.params.id}`).emit('auction_update', result.rows[0]);

        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to cancel auction' });
    }
});

// POST /api/auctions/:id/reset
router.post('/:id/reset', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { originalAuctionDate } = req.body;
        const result = await pool.query(
            `UPDATE auctions SET status = 'UPCOMING', auction_date = $2,
                winner_enrollment_id = NULL, winning_bid = NULL, dividend_amount = NULL, payout_status = NULL,
                updated_at = NOW()
             WHERE id = $1 RETURNING *`,
            [req.params.id, originalAuctionDate || new Date().toISOString()]
        );

        const io = req.app.get('io');
        if (io) {
            io.to(`auction:${req.params.id}`).emit('auction_update', result.rows[0]);
        }

        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to reset auction' });
    }
});

export default router;
