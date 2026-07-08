import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/reminders
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            'SELECT * FROM reminders WHERE owner_id = $1 ORDER BY created_at DESC',
            [req.user!.id]
        );
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch reminders' });
    }
});

// POST /api/reminders
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { title, priority, date, time } = req.body;
        const result = await pool.query(
            `INSERT INTO reminders (owner_id, title, priority, date, time)
             VALUES ($1, $2, $3, $4, $5) RETURNING *`,
            [req.user!.id, title, priority || 'High', date || null, time || null]
        );

        const io = req.app.get('io');
        if (io) {
            io.to(`reminders:${req.user!.id}`).emit('reminder_change', { type: 'INSERT', data: result.rows[0] });
        }

        res.status(201).json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to create reminder' });
    }
});

// PUT /api/reminders/:id
const REMINDER_UPDATABLE = new Set(['title', 'priority', 'date', 'time', 'completed']);
router.put('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const fields = req.body;
        const keys = Object.keys(fields).filter(k => REMINDER_UPDATABLE.has(k));
        if (keys.length === 0) { res.status(400).json({ error: 'No valid fields to update' }); return; }

        const sets = keys.map((k, i) => `${k} = $${i + 3}`);
        const values = keys.map(k => fields[k]);

        const result = await pool.query(
            `UPDATE reminders SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 AND owner_id = $2 RETURNING *`,
            [req.params.id, req.user!.id, ...values]
        );

        const io = req.app.get('io');
        if (io) {
            io.to(`reminders:${req.user!.id}`).emit('reminder_change', { type: 'UPDATE', data: result.rows[0] });
        }

        if (result.rows.length === 0) { res.status(404).json({ error: 'Reminder not found or not owned by you' }); return; }
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to update reminder' });
    }
});

// DELETE /api/reminders/:id
router.delete('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query('DELETE FROM reminders WHERE id = $1 AND owner_id = $2 RETURNING id', [req.params.id, req.user!.id]);
        if (result.rows.length === 0) { res.status(404).json({ error: 'Reminder not found or not owned by you' }); return; }

        const io = req.app.get('io');
        if (io) {
            io.to(`reminders:${req.user!.id}`).emit('reminder_change', { type: 'DELETE', id: req.params.id });
        }

        res.json({ message: 'Reminder deleted' });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to delete reminder' });
    }
});

export default router;
