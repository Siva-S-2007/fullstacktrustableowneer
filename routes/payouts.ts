import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/payouts?ownerId=&schemeId=&status=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { ownerId, schemeId, status } = req.query;
        let query = `
            SELECT pay.*,
                   json_build_object('auction_number', a.auction_number, 'scheme_id', a.scheme_id) as auctions,
                   json_build_object('id', se.id, 'profiles', json_build_object('full_name', p.full_name)) as scheme_enrollments
            FROM payouts pay
            INNER JOIN auctions a ON pay.auction_id = a.id
            INNER JOIN schemes s ON a.scheme_id = s.id
            INNER JOIN scheme_enrollments se ON pay.enrollment_id = se.id
            INNER JOIN profiles p ON se.subscriber_id = p.id
            WHERE 1=1
        `;
        const params: any[] = [];
        let idx = 1;

        if (status) { query += ` AND pay.status = $${idx++}`; params.push(status); }
        if (schemeId) { query += ` AND a.scheme_id = $${idx++}`; params.push(schemeId); }
        else if (ownerId) { query += ` AND s.owner_id = $${idx++}`; params.push(ownerId); }

        query += ' ORDER BY pay.due_date ASC';
        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch payouts' });
    }
});

// GET /api/payouts/pending — WD-01: subscriber's own pending payouts (must be before /:id routes)
router.get('/pending', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT pay.*,
                    json_build_object('auction_number', a.auction_number, 'scheme_id', a.scheme_id) as auctions,
                    json_build_object('id', se.id, 'ticket_number', se.ticket_number) as scheme_enrollments
             FROM payouts pay
             INNER JOIN scheme_enrollments se ON pay.enrollment_id = se.id
             INNER JOIN auctions a ON pay.auction_id = a.id
             WHERE se.subscriber_id = $1 AND pay.status != 'COMPLETED'
             ORDER BY pay.due_date ASC`,
            [req.user!.id]
        );
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch pending payouts' });
    }
});

// GET /api/payouts/:id/context
router.get('/:id/context', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT pay.*,
                    row_to_json(a) as auctions,
                    row_to_json(se) as scheme_enrollments,
                    row_to_json(s) as schemes
             FROM payouts pay
             LEFT JOIN auctions a ON pay.auction_id = a.id
             LEFT JOIN scheme_enrollments se ON pay.enrollment_id = se.id
             LEFT JOIN schemes s ON a.scheme_id = s.id
             WHERE pay.id = $1`,
            [req.params.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Payout not found' }); return; }

        const row = result.rows[0];
        res.json({
            payout: row,
            auction: row.auctions,
            enrollment: row.scheme_enrollments,
            scheme: row.schemes
        });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch payout context' });
    }
});

// PUT /api/payouts/:id
router.put('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const payoutId = req.params.id;
    const { status, prize_utr } = req.body;

    const result = await pool.query(
      'SELECT * FROM payouts WHERE id = $1',
      [payoutId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Payout not found' });
    }

    const payout = result.rows[0];

    const validStatuses = [
      'PENDING',
      'STEP1_REVIEWED',
      'STEP2_SECURITY_VERIFIED',
      'STEP3_DEED_SIGNED',
      'COMPLETED'
    ];

    const currentIndex = validStatuses.indexOf(payout.status);
    const targetIndex = validStatuses.indexOf(status);

    if (targetIndex === -1) {
      return res.status(400).json({ error: 'Invalid status' });
    }

    if (targetIndex > currentIndex + 1) {
      return res.status(400).json({ error: 'Cannot skip steps' });
    }

    if (status === 'COMPLETED' && !prize_utr) {
      return res.status(400).json({ error: 'prize_utr required to complete payout' });
    }

    const updated = await pool.query(
      `UPDATE payouts
       SET status = $1,
           prize_utr = COALESCE($2, prize_utr)
       WHERE id = $3
       RETURNING *`,
      [status, prize_utr || null, payoutId]
    );

    res.json(updated.rows[0]);

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update payout' });
  }
});

// POST /api/payouts/:id/finalize
router.post('/:id/finalize', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { transactionRef } = req.body;
        await pool.query(
            `UPDATE payouts 
             SET status = 'COMPLETED', processed_at = NOW() 
             WHERE id = $1`,
            [req.params.id]
        );

        res.json({ message: 'Payout finalized' });

    } catch (err: any) {
        console.error(err);
        res.status(500).json({ error: 'Failed to finalize payout' });
    }
});

router.post('/:id/disburse-dividends', requireAuth, async (req: AuthRequest, res: Response) => {
    if (req.user!.role !== 'OWNER' && req.user!.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Owner access required' });
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const payoutId = req.params.id;

        const payoutRes = await client.query('SELECT * FROM payouts WHERE id = $1', [payoutId]);
        const payout = payoutRes.rows[0];
        if (!payout) { await client.query('ROLLBACK'); client.release(); return res.status(404).json({ error: 'Payout not found' }); }

        if (payout.dividend_batch_id) {
            await client.query('ROLLBACK');
            client.release();
            return res.status(409).json({ error: 'Dividends already disbursed', batch_id: payout.dividend_batch_id });
        }

        const auctionRes = await client.query('SELECT dividend_amount FROM auctions WHERE id = $1', [payout.auction_id]);
        if (!auctionRes.rows.length) { await client.query('ROLLBACK'); client.release(); return res.status(400).json({ error: 'Auction not found' }); }

        const dividend = auctionRes.rows[0]?.dividend_amount;
        if (dividend == null || dividend <= 0) { await client.query('ROLLBACK'); client.release(); return res.status(400).json({ error: 'Invalid dividend amount' }); }

        const enrollments = await client.query('SELECT * FROM scheme_enrollments WHERE scheme_id = $1', [payout.scheme_id]);
        if (!enrollments.rows.length) { await client.query('ROLLBACK'); client.release(); return res.status(400).json({ error: 'No enrollments found' }); }

        const batchId = 'BATCH_' + Date.now();
        await client.query('UPDATE payouts SET dividend_batch_id = $1 WHERE id = $2', [batchId, payoutId]);

        for (const row of enrollments.rows) {
            if (!row.id) continue;
            const utr = 'DIV' + Math.floor(Math.random() * 1000000000);
            await client.query(
                `INSERT INTO dividend_transfers (payout_id, enrollment_id, amount, utr, status, transferred_at)
                 VALUES ($1, $2, $3, $4, 'COMPLETED', NOW())`,
                [payoutId, row.id, dividend, utr]
            );
            await client.query(
                `INSERT INTO transactions (scheme_id, enrollment_id, amount, type, status, utr, payment_date)
                 VALUES ($1, $2, $3, 'DIVIDEND', 'POSTED', $4, CURRENT_DATE)`,
                [payout.scheme_id, row.id, dividend, utr]
            );
        }

        await client.query('COMMIT');
        res.json({ message: 'Dividends distributed successfully', batch_id: batchId });
    } catch (err: any) {
        await client.query('ROLLBACK');
        console.error('[disburse-dividends]', err?.message || err);
        res.status(500).json({ error: 'Failed to distribute dividends' });
    } finally {
        client.release();
    }
});

router.post('/:id/disburse-prize', requireAuth, async (req: AuthRequest, res: Response) => {
    if (req.user!.role !== 'OWNER' && req.user!.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Owner access required' });
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const payoutId = req.params.id;

        const payoutRes = await client.query('SELECT * FROM payouts WHERE id = $1', [payoutId]);
        const payout = payoutRes.rows[0];
        if (!payout) { await client.query('ROLLBACK'); client.release(); return res.status(404).json({ error: 'Payout not found' }); }

        // Idempotency: check if prize already disbursed for this enrollment
        const existingPrize = await client.query(
            `SELECT 1 FROM transactions WHERE enrollment_id = $1 AND type = 'PRIZE_PAYOUT' LIMIT 1`,
            [payout.enrollment_id]
        );
        if (existingPrize.rows.length > 0) {
            await client.query('ROLLBACK');
            client.release();
            return res.status(409).json({ error: 'Prize already disbursed for this enrollment' });
        }

        const prize = payout.net_prize;
        const commission = payout.foreman_commission;
        if (prize == null || prize <= 0) {
            await client.query('ROLLBACK');
            client.release();
            return res.status(400).json({ error: 'net_prize is not set on this payout. Update the payout record before disbursing.' });
        }
        if (commission == null || commission < 0) {
            await client.query('ROLLBACK');
            client.release();
            return res.status(400).json({ error: 'foreman_commission is not set on this payout. Update the payout record before disbursing.' });
        }
        const gst = Number((commission * 0.18).toFixed(2));
        const utr = 'IMPS' + Math.floor(Math.random() * 1000000000);

        await client.query(
            `INSERT INTO transactions (scheme_id, enrollment_id, amount, type, status, utr, payment_date)
             VALUES ($1, $2, $3, 'PRIZE_PAYOUT', 'POSTED', $4, CURRENT_DATE)`,
            [payout.scheme_id, payout.enrollment_id, prize, utr]
        );
        await client.query(
            `INSERT INTO transactions (scheme_id, enrollment_id, amount, type, status, utr, payment_date)
             VALUES ($1, $2, $3, 'COMMISSION', 'POSTED', $4, CURRENT_DATE)`,
            [payout.scheme_id, payout.enrollment_id, commission, utr]
        );
        await client.query(
            `INSERT INTO transactions (scheme_id, enrollment_id, amount, type, status, utr, payment_date)
             VALUES ($1, $2, $3, 'GST', 'POSTED', $4, CURRENT_DATE)`,
            [payout.scheme_id, payout.enrollment_id, gst, utr]
        );

        await client.query('COMMIT');
        res.json({ message: 'Prize disbursed successfully', utr });
    } catch (err: any) {
        await client.query('ROLLBACK');
        console.error('[disburse-prize]', err?.message || err);
        res.status(500).json({ error: 'Failed to disburse prize' });
    } finally {
        client.release();
    }
});

// WD-03  POST /api/payouts/:id/documents — link an uploaded document to a payout
router.post('/:id/documents', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { document_id, document_type } = req.body;
        if (!document_id) { res.status(400).json({ error: 'document_id is required' }); return; }

        // Verify payout exists
        const payout = await pool.query('SELECT id FROM payouts WHERE id = $1', [req.params.id]);
        if (payout.rows.length === 0) { res.status(404).json({ error: 'Payout not found' }); return; }

        // Link document to payout
        const result = await pool.query(
            `UPDATE documents SET payout_id = $1, document_type = COALESCE($2, document_type), updated_at = NOW()
              WHERE id = $3
              RETURNING id, document_type, status, payout_id`,
            [req.params.id, document_type || null, document_id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Document not found' }); return; }

        res.json({ data: result.rows[0] });
    } catch (err: any) {
        console.error('[WD-03 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to attach document to payout' });
    }
});

// WD-04  PATCH /api/payouts/:id/guarantor — submit/update guarantor details
router.patch('/:id/guarantor', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const {
            guarantor_name,
            guarantor_phone,
            guarantor_email,
            guarantor_aadhaar_masked,
            guarantor_income,
            guarantor_address,
        } = req.body;

        const result = await pool.query(
            `UPDATE payouts
                SET guarantor_name           = COALESCE($1, guarantor_name),
                    guarantor_phone          = COALESCE($2, guarantor_phone),
                    guarantor_email          = COALESCE($3, guarantor_email),
                    guarantor_aadhaar_masked = COALESCE($4, guarantor_aadhaar_masked),
                    guarantor_income         = COALESCE($5, guarantor_income),
                    guarantor_address        = COALESCE($6, guarantor_address)
              WHERE id = $7
              RETURNING id, guarantor_name, guarantor_phone, guarantor_email,
                        guarantor_aadhaar_masked, guarantor_income, guarantor_address`,
            [
                guarantor_name   ?? null,
                guarantor_phone  ?? null,
                guarantor_email  ?? null,
                guarantor_aadhaar_masked ?? null,
                guarantor_income ?? null,
                guarantor_address ?? null,
                req.params.id,
            ]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Payout not found' }); return; }

        res.json({ data: result.rows[0] });
    } catch (err: any) {
        console.error('[WD-04 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to update guarantor details' });
    }
});

export default router;
