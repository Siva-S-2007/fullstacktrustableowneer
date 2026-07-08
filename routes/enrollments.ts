import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/enrollments?schemeId=&subscriberId=&type=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { schemeId, type } = req.query;

        let query = `
            SELECT 
                se.*,
                row_to_json(p) as profiles,
                row_to_json(s) as schemes,
                COALESCE(
                    (SELECT json_agg(t) 
                     FROM transactions t 
                     WHERE t.enrollment_id = se.id), 
                    '[]'
                ) as transactions
            FROM scheme_enrollments se
            LEFT JOIN profiles p ON se.subscriber_id = p.id
            LEFT JOIN schemes s ON se.scheme_id = s.id
            WHERE se.subscriber_id = $1
            AND se.status = 'ACTIVE'
        `;

        const params: any[] = [req.user!.id];
        let idx = 2;

        if (schemeId) {
            query += ` AND se.scheme_id = $${idx++}`;
            params.push(schemeId);
        }

        if (type) {
            query += ` AND se.enrollment_type = $${idx++}`;
            params.push(type);
        }

        const result = await pool.query(query, params);
        res.json(result.rows);

    } catch (err: any) {
        console.error("ENROLLMENT ERROR:", err); 
        res.status(500).json({ error: 'Failed to fetch enrollments' });
    }
});

// GET /api/enrollments/tickets/all — returns tickets scoped to the caller's owned schemes
router.get('/tickets/all', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(`
            SELECT
                se.id as enrollment_id,
                p.full_name as subscriber,
                s.name as scheme,
                se.ticket_number,
                se.status
            FROM scheme_enrollments se
            JOIN profiles p ON se.subscriber_id = p.id
            JOIN schemes s ON se.scheme_id = s.id
            WHERE s.owner_id = $1
            ORDER BY se.ticket_number ASC
        `, [req.user!.id]);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch tickets' });
    }
});

// GET /api/enrollments/:id/details
router.get('/:id/details', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT se.*,
                    row_to_json(p) as profiles,
                    row_to_json(s) as schemes,
                    (SELECT json_agg(t) FROM transactions t WHERE t.enrollment_id = se.id) as transactions,
                    (SELECT json_agg(n) FROM scheme_nominees n WHERE n.enrollment_id = se.id) as scheme_nominees
             FROM scheme_enrollments se
             LEFT JOIN profiles p ON se.subscriber_id = p.id
             LEFT JOIN schemes s ON se.scheme_id = s.id
             WHERE se.id = $1`,
            [req.params.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Enrollment not found' }); return; }
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch enrollment details' });
    }
});

// POST /api/enrollments/onboard-offline
router.post('/onboard-offline',requireAuth, async (req: AuthRequest, res: Response) => {
  const client = await pool.connect();

  try {
        const { formData, schemeId } = req.body;
    const ownerId = req.user!.id;

    await client.query(
    `SELECT id FROM schemes WHERE id = $1 FOR UPDATE`,
    [schemeId]
    );

    // Validate scheme belongs to owner
    const schemeCheck = await client.query(
      `SELECT id FROM schemes WHERE id = $1 AND owner_id = $2`,
      [schemeId, ownerId]
    );

    if (schemeCheck.rows.length === 0) {
      throw new Error('Unauthorized scheme access');
    }

    // Create shadow profile
    const profileResult = await client.query(
      `INSERT INTO profiles (
        full_name, phone, email,
        role, is_proxy, verification_status,
        entered_by, entered_at
      )
      VALUES ($1, $2, $3, 'SUBSCRIBER', TRUE, 'APPROVED', $4, NOW())
      RETURNING *`,
      [
        formData.name,
        formData.phone,
        formData.email || null,
        ownerId
      ]
    );

    const profile = profileResult.rows[0];

    // Safe ticket number generation
    const ticketResult = await client.query(
    `SELECT COALESCE(MAX(ticket_number), 0) + 1 AS next_ticket
    FROM scheme_enrollments
    WHERE scheme_id = $1`,
    [schemeId]
    );
    const ticketNumber = ticketResult.rows[0].next_ticket;

    // Create enrollment
    const enrollResult = await client.query(
      `INSERT INTO scheme_enrollments (
        scheme_id,
        subscriber_id,
        ticket_number,
        enrollment_type,
        status
      )
      VALUES ($1, $2, $3, 'OFFLINE', 'ACTIVE')
      RETURNING *`,
      [schemeId, profile.id, ticketNumber]
    );

    await client.query('COMMIT');

    res.status(201).json({
      profile,
      enrollment: enrollResult.rows[0]
    });

  } catch (err: any) {
    await client.query('ROLLBACK');
    console.error('[Onboard Offline Error]', err.message);
    res.status(500).json({ error: 'Failed to onboard subscriber' });
  } finally {
    client.release();
  }
});

// GET /api/enrollments/collection-data?ownerId=&schemeId=
router.get('/collection-data', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { ownerId, schemeId } = req.query;
        let query = `
            SELECT se.id, se.status, se.created_at,
                   row_to_json(p) as profiles,
                   (SELECT json_agg(t) FROM transactions t WHERE t.enrollment_id = se.id) as transactions,
                   row_to_json(s) as schemes
            FROM scheme_enrollments se
            LEFT JOIN profiles p ON se.subscriber_id = p.id
            INNER JOIN schemes s ON se.scheme_id = s.id
            WHERE 1=1
        `;
        const params: any[] = [];
        let idx = 1;

        if (schemeId) { query += ` AND se.scheme_id = $${idx++}`; params.push(schemeId); }
        else if (ownerId) { query += ` AND s.owner_id = $${idx++}`; params.push(ownerId); }

        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch collection data' });
    }
});

// GET /api/enrollments/:id/installments (INS-01)
router.get('/:id/installments', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const enrollment = await pool.query(
            'SELECT subscriber_id, scheme_id FROM scheme_enrollments WHERE id = $1',
            [req.params.id]
        );
        if (enrollment.rows.length === 0) { res.status(404).json({ error: 'Enrollment not found' }); return; }

        const { subscriber_id } = enrollment.rows[0];
        const isOwner = req.user!.role === 'OWNER';
        if (!isOwner && req.user!.id !== subscriber_id) {
            res.status(403).json({ error: 'Access denied' }); return;
        }

        const result = await pool.query(
            `SELECT * FROM installment_schedules WHERE enrollment_id = $1 ORDER BY installment_number ASC`,
            [req.params.id]
        );

        const installments = result.rows;
        const summary = {
            total:            installments.length,
            paid:             installments.filter((i: any) => i.status === 'PAID').length,
            pending:          installments.filter((i: any) => i.status === 'PENDING').length,
            late:             installments.filter((i: any) => i.status === 'LATE').length,
            total_amount_due: installments.reduce((s: number, i: any) => s + parseFloat(i.amount || 0), 0),
            total_paid:       installments.filter((i: any) => i.status === 'PAID')
                                          .reduce((s: number, i: any) => s + parseFloat(i.amount || 0), 0),
        };

        res.json({ summary, installments });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch installments' });
    }
});

export default router;