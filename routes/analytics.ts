import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// ── ANL-01  GET /api/analytics/overview ──────────────────────────────────────
// All KPIs for the authenticated owner, scoped to their schemes.
router.get('/overview', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const ownerId = req.user!.id;

        const [
            schemeStats,
            subscriberStats,
            auctionStats,
            collectionStats,
            overdueStats,
            defaulterStats,
            payoutStats,
            commissionStats,
        ] = await Promise.all([
            // Schemes
            pool.query(
                `SELECT COUNT(*) AS total_schemes,
                        COUNT(*) FILTER (WHERE status = 'ACTIVE') AS active_schemes
                   FROM schemes WHERE owner_id = $1`,
                [ownerId]
            ),
            // Subscribers (distinct across enrollments)
            pool.query(
                `SELECT COUNT(DISTINCT se.subscriber_id) AS total_subscribers
                   FROM scheme_enrollments se
                   JOIN schemes s ON s.id = se.scheme_id
                  WHERE s.owner_id = $1 AND se.status != 'DEFAULTED'`,
                [ownerId]
            ),
            // Auctions
            pool.query(
                `SELECT COUNT(*) AS auctions_conducted,
                        COUNT(DISTINCT b.id) AS total_bids
                   FROM auctions a
                   LEFT JOIN bids b ON b.auction_id = a.id
                   JOIN schemes s ON s.id = a.scheme_id
                  WHERE s.owner_id = $1 AND a.status = 'COMPLETED'`,
                [ownerId]
            ),
            // Monthly collection (current calendar month, POSTED only)
            pool.query(
                `SELECT COALESCE(SUM(t.amount), 0) AS monthly_collection
                   FROM transactions t
                   JOIN schemes s ON s.id = t.scheme_id
                  WHERE s.owner_id = $1
                    AND t.type = 'COLLECTION'
                    AND t.status = 'POSTED'
                    AND date_trunc('month', t.created_at) = date_trunc('month', NOW())`,
                [ownerId]
            ),
            // Overdue (PENDING collections older than 30 days)
            pool.query(
                `SELECT COALESCE(SUM(t.amount), 0) AS overdue
                   FROM transactions t
                   JOIN schemes s ON s.id = t.scheme_id
                  WHERE s.owner_id = $1
                    AND t.type = 'COLLECTION'
                    AND t.status = 'PENDING'
                    AND t.created_at < NOW() - INTERVAL '30 days'`,
                [ownerId]
            ),
            // Defaulters
            pool.query(
                `SELECT COUNT(DISTINCT se.subscriber_id) AS defaulters
                   FROM scheme_enrollments se
                   JOIN schemes s ON s.id = se.scheme_id
                  WHERE s.owner_id = $1 AND se.status = 'DEFAULTED'`,
                [ownerId]
            ),
            // Total payouts (COMPLETED)
            pool.query(
                `SELECT COALESCE(SUM(p.net_prize), 0) AS total_payouts
                   FROM payouts p
                   JOIN schemes s ON s.id = p.scheme_id
                  WHERE s.owner_id = $1 AND p.status = 'COMPLETED'`,
                [ownerId]
            ),
            // Commission earned (POSTED COMMISSION transactions)
            pool.query(
                `SELECT COALESCE(SUM(t.amount), 0) AS commission_earned
                   FROM transactions t
                   JOIN schemes s ON s.id = t.scheme_id
                  WHERE s.owner_id = $1
                    AND t.type = 'COMMISSION'
                    AND t.status = 'POSTED'`,
                [ownerId]
            ),
        ]);

        const commission = Number(commissionStats.rows[0].commission_earned);
        const payouts = Number(payoutStats.rows[0].total_payouts);

        res.json({
            data: {
                total_schemes: Number(schemeStats.rows[0].total_schemes),
                active_schemes: Number(schemeStats.rows[0].active_schemes),
                total_subscribers: Number(subscriberStats.rows[0].total_subscribers),
                auctions_conducted: Number(auctionStats.rows[0].auctions_conducted),
                total_bids: Number(auctionStats.rows[0].total_bids),
                monthly_collection: Number(collectionStats.rows[0].monthly_collection),
                overdue: Number(overdueStats.rows[0].overdue),
                defaulters: Number(defaulterStats.rows[0].defaulters),
                total_payouts: payouts,
                commission_earned: commission,
                total_profits: commission - payouts < 0 ? 0 : commission - payouts,
            },
        });
    } catch (err: any) {
        console.error('[ANL-01 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to fetch analytics overview' });
    }
});

// ── ANL-02  GET /api/analytics/sales ─────────────────────────────────────────
// Time-series of collections. Query params: from, to, granularity (monthly|weekly|daily)
router.get('/sales', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const ownerId = req.user!.id;
        const { from, to, granularity = 'monthly' } = req.query as {
            from?: string;
            to?: string;
            granularity?: string;
        };

        const validGranularities = ['daily', 'weekly', 'monthly'];
        if (!validGranularities.includes(granularity)) {
            res.status(400).json({ error: 'granularity must be daily, weekly, or monthly' });
            return;
        }

        const truncUnit = granularity === 'daily' ? 'day' : granularity === 'weekly' ? 'week' : 'month';

        const params: any[] = [ownerId];
        const dateFilters: string[] = [];
        if (from) { params.push(from); dateFilters.push(`t.created_at >= $${params.length}::date`); }
        if (to)   { params.push(to);   dateFilters.push(`t.created_at <  ($${params.length}::date + INTERVAL '1 day')`); }
        const dateWhere = dateFilters.length ? 'AND ' + dateFilters.join(' AND ') : '';

        const result = await pool.query(
            `SELECT date_trunc('${truncUnit}', t.created_at) AS period,
                    COALESCE(SUM(t.amount), 0)               AS collection,
                    COUNT(*)                                  AS transaction_count
               FROM transactions t
               JOIN schemes s ON s.id = t.scheme_id
              WHERE s.owner_id = $1
                AND t.type = 'COLLECTION'
                AND t.status = 'POSTED'
                ${dateWhere}
              GROUP BY 1
              ORDER BY 1`,
            params
        );

        res.json({
            data: result.rows.map(r => ({
                period: r.period,
                collection: Number(r.collection),
                transaction_count: Number(r.transaction_count),
            })),
        });
    } catch (err: any) {
        console.error('[ANL-02 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to fetch sales analytics' });
    }
});

// ── ANL-03  GET /api/analytics/cashflow ──────────────────────────────────────
// Commission, payouts, and profit aggregated by period.
router.get('/cashflow', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const ownerId = req.user!.id;
        const { from, to, granularity = 'monthly' } = req.query as {
            from?: string;
            to?: string;
            granularity?: string;
        };

        const validGranularities = ['daily', 'weekly', 'monthly'];
        if (!validGranularities.includes(granularity)) {
            res.status(400).json({ error: 'granularity must be daily, weekly, or monthly' });
            return;
        }

        const truncUnit = granularity === 'daily' ? 'day' : granularity === 'weekly' ? 'week' : 'month';

        const params: any[] = [ownerId];
        const dateFilters: string[] = [];
        if (from) { params.push(from); dateFilters.push(`t.created_at >= $${params.length}::date`); }
        if (to)   { params.push(to);   dateFilters.push(`t.created_at <  ($${params.length}::date + INTERVAL '1 day')`); }
        const dateWhere = dateFilters.length ? 'AND ' + dateFilters.join(' AND ') : '';

        // Commission from COMMISSION transactions
        const commissionResult = await pool.query(
            `SELECT date_trunc('${truncUnit}', t.created_at) AS period,
                    COALESCE(SUM(t.amount), 0)               AS commission
               FROM transactions t
               JOIN schemes s ON s.id = t.scheme_id
              WHERE s.owner_id = $1
                AND t.type = 'COMMISSION'
                AND t.status = 'POSTED'
                ${dateWhere}
              GROUP BY 1
              ORDER BY 1`,
            params
        );

        // Payouts per period
        const payoutResult = await pool.query(
            `SELECT date_trunc('${truncUnit}', p.created_at) AS period,
                    COALESCE(SUM(p.net_prize), 0)            AS payouts
               FROM payouts p
               JOIN schemes s ON s.id = p.scheme_id
              WHERE s.owner_id = $1
                AND p.status = 'COMPLETED'
                ${dateWhere.replace(/t\./g, 'p.')}
              GROUP BY 1
              ORDER BY 1`,
            params
        );

        // Merge by period
        const commMap = new Map<string, number>();
        for (const row of commissionResult.rows) {
            commMap.set(row.period.toISOString(), Number(row.commission));
        }
        const payMap = new Map<string, number>();
        for (const row of payoutResult.rows) {
            payMap.set(row.period.toISOString(), Number(row.payouts));
        }

        const allPeriods = [...new Set([...commMap.keys(), ...payMap.keys()])].sort();
        const merged = allPeriods.map(p => {
            const commission = commMap.get(p) ?? 0;
            const payouts = payMap.get(p) ?? 0;
            return { period: p, commission, payouts, profit: commission - payouts };
        });

        res.json({ data: merged });
    } catch (err: any) {
        console.error('[ANL-03 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to fetch cashflow analytics' });
    }
});

export default router;
