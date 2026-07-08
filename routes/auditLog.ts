import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

function requireAdminOrOwner(req: AuthRequest, res: Response): boolean {
    if (req.user?.role !== 'ADMIN' && req.user?.role !== 'OWNER') {
        res.status(403).json({ error: 'Admin or Owner access required' });
        return false;
    }
    return true;
}

// GET /api/audit-log?entityType=&entityId=&actorId=&limit=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    if (!requireAdminOrOwner(req, res)) return;
    try {
        const { entityType, entityId, actorId, limit } = req.query;
        let query = `
            SELECT al.*, p.full_name as actor_name
            FROM audit_log al
            LEFT JOIN profiles p ON al.actor_id = p.id
            WHERE 1=1
        `;
        const params: any[] = [];
        let idx = 1;
        if (entityType) { query += ` AND al.entity_type = $${idx++}`; params.push(entityType); }
        if (entityId) { query += ` AND al.entity_id = $${idx++}`; params.push(entityId); }
        if (actorId) { query += ` AND al.actor_id = $${idx++}`; params.push(actorId); }
        query += ` ORDER BY al.created_at DESC LIMIT $${idx++}`;
        params.push(parseInt(limit as string) || 100);
        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch audit log' });
    }
});

// POST /api/audit-log — Log an event (called internally by other routes)
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { action, entity_type, entity_id, old_data, new_data, ip_address, user_agent } = req.body;
        const result = await pool.query(
            `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, old_data, new_data, ip_address, user_agent)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
            [req.user!.id, req.user!.role, action, entity_type, entity_id,
             old_data ? JSON.stringify(old_data) : null, new_data ? JSON.stringify(new_data) : null,
             ip_address || null, user_agent || null]
        );
        res.status(201).json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to log audit event' });
    }
});

export default router;
