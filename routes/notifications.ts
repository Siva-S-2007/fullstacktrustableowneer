import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/notifications?unreadOnly=true
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { unreadOnly } = req.query;
        let query = 'SELECT * FROM notifications WHERE recipient_id = $1';
        const params: any[] = [req.user!.id];
        if (unreadOnly === 'true') { query += ' AND read = FALSE'; }
        query += ' ORDER BY created_at DESC';
        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch notifications' });
    }
});

// GET /api/notifications/count
router.get('/count', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            'SELECT COUNT(*) as count FROM notifications WHERE recipient_id = $1 AND read = FALSE',
            [req.user!.id]
        );
        res.json({ unread_count: parseInt(result.rows[0].count) });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to count notifications' });
    }
});

// POST /api/notifications — Create + push
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { recipient_id, title, body, channel, notification_type, related_entity_type, related_entity_id } = req.body;
        const result = await pool.query(
            `INSERT INTO notifications (recipient_id, title, body, channel, notification_type, related_entity_type, related_entity_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
            [recipient_id, title, body, channel || 'IN_APP', notification_type, related_entity_type, related_entity_id]
        );

        const io = req.app.get('io');
        if (io) {
            io.to(`notifications:${recipient_id}`).emit('notification', result.rows[0]);
        }

        res.status(201).json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to create notification' });
    }
});

// NOTIF-03  PATCH /api/notifications/:id/read  (also accepts PUT for backward compat)
const markOneRead = async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            `UPDATE notifications SET read = TRUE, read_at = NOW()
              WHERE id = $1 AND recipient_id = $2
              RETURNING id`,
            [req.params.id, req.user!.id]
        );
        if (result.rows.length === 0) {
            res.status(404).json({ error: 'Notification not found' });
            return;
        }
        res.json({ success: true });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to mark notification as read' });
    }
};
router.patch('/:id/read', requireAuth, markOneRead);
router.put('/:id/read', requireAuth, markOneRead);

// NOTIF-04  POST /api/notifications/mark-all-read  (also accepts PUT /read-all)
const markAllRead = async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            `UPDATE notifications SET read = TRUE, read_at = NOW()
              WHERE recipient_id = $1 AND read = FALSE`,
            [req.user!.id]
        );
        res.json({ success: true, updated: result.rowCount });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to mark all notifications as read' });
    }
};
router.post('/mark-all-read', requireAuth, markAllRead);
router.put('/read-all', requireAuth, markAllRead);

export default router;
