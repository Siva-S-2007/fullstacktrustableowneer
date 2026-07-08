import { Router, Request, Response } from 'express';
import pool from '../config/db';

const router = Router();

// MST-01  GET /api/master/occupations
router.get('/occupations', async (_req: Request, res: Response): Promise<void> => {
    try {
        const result = await pool.query(
            `SELECT id, occupation_code, display_name
               FROM master_occupations
              WHERE is_active = TRUE
              ORDER BY display_name`
        );
        res.json({ data: result.rows });
    } catch (err: any) {
        console.error('[MST-01 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to fetch occupations' });
    }
});

// MST-02  GET /api/master/relationships
router.get('/relationships', async (_req: Request, res: Response): Promise<void> => {
    try {
        const result = await pool.query(
            `SELECT id, relationship_code, display_name
               FROM master_relationships
              WHERE is_active = TRUE
              ORDER BY display_name`
        );
        res.json({ data: result.rows });
    } catch (err: any) {
        console.error('[MST-02 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to fetch relationships' });
    }
});

// MST-03  GET /api/master/states
router.get('/states', async (_req: Request, res: Response): Promise<void> => {
    try {
        const result = await pool.query(
            `SELECT id, state_code, state_name
               FROM master_states
              WHERE is_active = TRUE
              ORDER BY state_name`
        );
        res.json({ data: result.rows });
    } catch (err: any) {
        console.error('[MST-03 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to fetch states' });
    }
});

export default router;
