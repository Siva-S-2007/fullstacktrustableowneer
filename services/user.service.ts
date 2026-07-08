import * as userRepo from '../repositories/user.repository';
import { AppError } from '../utils/errors';
import pool from '../config/db';

export async function getProfile(userId: string) {
    const profile = await userRepo.getProfile(userId);
    if (!profile) throw new AppError('PROFILE_NOT_FOUND', 'Profile not found', 404);
    const { password_hash, ...safe } = profile;
    return safe;
}

export async function updateProfile(userId: string, data: Record<string, any>) {
    const updated = await userRepo.updateProfile(userId, data);
    if (!updated) throw new AppError('PROFILE_NOT_FOUND', 'Profile not found', 404);
    const { password_hash, ...safe } = updated;
    return safe;
}

export async function getPortfolioSummary(userId: string) {
    const result = await pool.query(
        `SELECT se.id AS enrollment_id,
                se.ticket_number,
                se.status AS enrollment_status,
                se.created_at AS enrolled_at,
                s.id AS scheme_id,
                s.name AS scheme_name,
                s.chit_value,
                s.monthly_due,
                s.duration_months,
                s.foreman_commission,
                s.start_date,
                s.status AS scheme_status,
                COALESCE((
                    SELECT SUM(t.amount) FROM transactions t
                     WHERE t.enrollment_id = se.id
                       AND t.type = 'COLLECTION' AND t.status = 'POSTED'
                ), 0) AS amount_paid,
                COALESCE((
                    SELECT COUNT(DISTINCT date_trunc('month', t.created_at)) FROM transactions t
                     WHERE t.enrollment_id = se.id
                       AND t.type = 'COLLECTION' AND t.status = 'POSTED'
                ), 0) AS months_paid,
                COALESCE((
                    SELECT p.net_prize FROM payouts p
                     WHERE p.enrollment_id = se.id AND p.status = 'COMPLETED'
                     LIMIT 1
                ), 0) AS prize_received,
                (SELECT a.auction_date FROM auctions a
                  WHERE a.scheme_id = s.id AND a.status = 'UPCOMING'
                  ORDER BY a.auction_date ASC LIMIT 1) AS next_auction_date
           FROM scheme_enrollments se
           JOIN schemes s ON s.id = se.scheme_id
          WHERE se.subscriber_id = $1
          ORDER BY se.created_at DESC`,
        [userId]
    );
    return result.rows;
}

export async function getKpis(userId: string) {
    const [enrollStats, txStats, prizeStats] = await Promise.all([
        pool.query(
            `SELECT
                COUNT(*) FILTER (WHERE status = 'ACTIVE')                                   AS active_enrollments,
                COUNT(*) FILTER (WHERE status IN ('COMPLETED', 'PRIZED'))                   AS completed_schemes,
                COUNT(*) FILTER (WHERE status = 'DEFAULTED')                                AS defaulted_schemes,
                COUNT(*)                                                                     AS total_enrollments
               FROM scheme_enrollments WHERE subscriber_id = $1`,
            [userId]
        ),
        pool.query(
            `SELECT
                COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'COLLECTION' AND t.status = 'POSTED'), 0)    AS total_paid,
                COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'LATE_FEE'   AND t.status = 'POSTED'), 0)    AS total_late_fees,
                COALESCE(SUM(t.amount) FILTER (
                    WHERE t.type = 'COLLECTION' AND t.status = 'PENDING'
                ), 0)                                                                                        AS pending_amount
               FROM transactions t
               JOIN scheme_enrollments se ON se.id = t.enrollment_id
              WHERE se.subscriber_id = $1`,
            [userId]
        ),
        pool.query(
            `SELECT COALESCE(SUM(p.net_prize), 0) AS total_prize_received
               FROM payouts p
               JOIN scheme_enrollments se ON se.id = p.enrollment_id
              WHERE se.subscriber_id = $1 AND p.status = 'COMPLETED'`,
            [userId]
        ),
    ]);

    const e = enrollStats.rows[0];
    const t = txStats.rows[0];
    const p = prizeStats.rows[0];

    return {
        active_enrollments: Number(e.active_enrollments),
        completed_schemes: Number(e.completed_schemes),
        defaulted_schemes: Number(e.defaulted_schemes),
        total_enrollments: Number(e.total_enrollments),
        total_paid: Number(t.total_paid),
        total_late_fees: Number(t.total_late_fees),
        pending_amount: Number(t.pending_amount),
        total_prize_received: Number(p.total_prize_received),
        net_position: Number(p.total_prize_received) - Number(t.total_paid),
    };
}
