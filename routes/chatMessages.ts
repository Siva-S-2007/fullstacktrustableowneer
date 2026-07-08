import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/messages?partnerId=&schemeId=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { partnerId, schemeId } = req.query;
        let query = `
            SELECT m.*, ps.full_name as sender_name, pr.full_name as receiver_name
            FROM messages m
            LEFT JOIN profiles ps ON m.sender_id = ps.id
            LEFT JOIN profiles pr ON m.receiver_id = pr.id
            WHERE (m.sender_id = $1 OR m.receiver_id = $1)
        `;
        const params: any[] = [req.user!.id];
        let idx = 2;
        if (partnerId) {
            query += ` AND (m.sender_id = $${idx} OR m.receiver_id = $${idx})`;
            params.push(partnerId); idx++;
        }
        if (schemeId) { query += ` AND m.scheme_id = $${idx++}`; params.push(schemeId); }
        query += ' ORDER BY m.created_at ASC';
        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch messages' });
    }
});

// GET /api/messages/conversations — List unique chat partners
router.get('/conversations', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(`
            SELECT DISTINCT ON (partner_id) partner_id, partner_name, last_message, last_at, unread_count FROM (
                SELECT
                    CASE WHEN m.sender_id = $1 THEN m.receiver_id ELSE m.sender_id END as partner_id,
                    CASE WHEN m.sender_id = $1 THEN pr.full_name ELSE ps.full_name END as partner_name,
                    m.content as last_message,
                    m.created_at as last_at,
                    CASE WHEN m.receiver_id = $1 AND m.read = FALSE THEN 1 ELSE 0 END as unread_count
                FROM messages m
                LEFT JOIN profiles ps ON m.sender_id = ps.id
                LEFT JOIN profiles pr ON m.receiver_id = pr.id
                WHERE m.sender_id = $1 OR m.receiver_id = $1
                ORDER BY m.created_at DESC
            ) sub ORDER BY partner_id, last_at DESC
        `, [req.user!.id]);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch conversations' });
    }
});

// POST /api/messages
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { receiver_id, scheme_id, content, message_type, file_path } = req.body;
        const result = await pool.query(
            `INSERT INTO messages (sender_id, receiver_id, scheme_id, content, message_type, file_path)
             VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
            [req.user!.id, receiver_id, scheme_id || null, content, message_type || 'TEXT', file_path || null]
        );

        const io = req.app.get('io');
        if (io) {
            io.to(`chat:${receiver_id}`).emit('new_message', result.rows[0]);
        }

        res.status(201).json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to send message' });
    }
});

// PUT /api/messages/:id/read
router.put('/:id/read', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            'UPDATE messages SET read = TRUE WHERE id = $1 AND receiver_id = $2 RETURNING id',
            [req.params.id, req.user!.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Message not found' }); return; }
        res.json({ message: 'Read' });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to mark message as read' });
    }
});

// POST /api/messages/:id/flag
router.post('/:id/flag', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { reason } = req.body;
        await pool.query('UPDATE messages SET flagged = TRUE, flagged_reason = $2 WHERE id = $1', [req.params.id, reason]);
        res.json({ message: 'Flagged' });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed' });
    }
});

// MSG-05  POST /api/messages/group — broadcast to all active members of a scheme
router.post('/group', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { scheme_id, content, message_type } = req.body;
        if (!scheme_id || !content) { res.status(400).json({ error: 'scheme_id and content are required' }); return; }

        // Verify sender belongs to (or owns) this scheme
        const access = await pool.query(
            `SELECT 1 FROM schemes WHERE id = $1 AND owner_id = $2
             UNION
             SELECT 1 FROM scheme_enrollments WHERE scheme_id = $1 AND subscriber_id = $2 AND status = 'ACTIVE'`,
            [scheme_id, req.user!.id]
        );
        if (access.rows.length === 0) { res.status(403).json({ error: 'Not a member of this scheme' }); return; }

        // Insert group message (receiver_id NULL, is_group TRUE)
        const result = await pool.query(
            `INSERT INTO messages (sender_id, scheme_id, content, message_type, is_group)
             VALUES ($1, $2, $3, $4, TRUE)
             RETURNING *`,
            [req.user!.id, scheme_id, content, message_type || 'TEXT']
        );

        const io = req.app.get('io');
        if (io) {
            io.to(`auction:${scheme_id}`).emit('group_message', result.rows[0]);
        }

        res.status(201).json(result.rows[0]);
    } catch (err: any) {
        console.error('[MSG-05 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to send group message' });
    }
});

// GET /api/messages/scheme/:schemeId — fetch group messages for a scheme
router.get('/scheme/:schemeId', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT m.*, p.full_name AS sender_name
               FROM messages m
               JOIN profiles p ON m.sender_id = p.id
              WHERE m.scheme_id = $1 AND m.is_group = TRUE
              ORDER BY m.created_at ASC`,
            [req.params.schemeId]
        );
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch group messages' });
    }
});

export default router;
