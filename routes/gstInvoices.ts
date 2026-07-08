import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/gst-invoices?companyId=&schemeId=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { companyId, schemeId } = req.query;
        let query = `
            SELECT gi.*, s.name as scheme_name, a.auction_number
            FROM gst_invoices gi
            LEFT JOIN schemes s ON gi.scheme_id = s.id
            LEFT JOIN auctions a ON gi.auction_id = a.id
            WHERE 1=1
        `;
        const params: any[] = [];
        let idx = 1;
        if (companyId) { query += ` AND gi.company_id = $${idx++}`; params.push(companyId); }
        if (schemeId) { query += ` AND gi.scheme_id = $${idx++}`; params.push(schemeId); }
        query += ' ORDER BY gi.invoice_date DESC';
        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch GST invoices' });
    }
});

// POST /api/gst-invoices — OWNER/ADMIN only
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (req.user!.role !== 'OWNER' && req.user!.role !== 'ADMIN') {
            res.status(403).json({ error: 'Owner access required' }); return;
        }
        const { company_id, scheme_id, auction_id, commission_amount } = req.body;
        if (!commission_amount || commission_amount <= 0) {
            res.status(400).json({ error: 'commission_amount must be a positive number' }); return;
        }
        if (req.user!.role === 'OWNER') {
            const ownerCheck = await pool.query(
                'SELECT 1 FROM schemes WHERE id = $1 AND owner_id = $2',
                [scheme_id, req.user!.id]
            );
            if (ownerCheck.rows.length === 0) { res.status(403).json({ error: 'Unauthorized' }); return; }
        }
        const gstRate = 18.0;
        const halfTax = (commission_amount * gstRate / 100) / 2;
        const totalTax = halfTax * 2;

        // Generate invoice number: GST/COMPANY/YYYY-MM/NNN
        const countResult = await pool.query(
            'SELECT COUNT(*) as count FROM gst_invoices WHERE company_id = $1',
            [company_id]
        );
        const invoiceNum = `GST/${new Date().getFullYear()}/${String(parseInt(countResult.rows[0].count) + 1).padStart(4, '0')}`;

        const result = await pool.query(
            `INSERT INTO gst_invoices (company_id, scheme_id, auction_id, invoice_number, commission_amount, gst_rate, cgst, sgst, igst, total_tax, total_amount)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
            [company_id, scheme_id, auction_id, invoiceNum, commission_amount, gstRate, halfTax, halfTax, 0, totalTax, commission_amount + totalTax]
        );
        res.status(201).json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to generate GST invoice' });
    }
});

export default router;
