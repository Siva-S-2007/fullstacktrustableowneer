import pool from '../config/db';

export async function createApplication(userId: string, schemeId: string) {
    const result = await pool.query(
        `INSERT INTO scheme_join_requests (scheme_id, subscriber_id, status)
         VALUES ($1, $2, 'PENDING') RETURNING *`,
        [schemeId, userId]
    );
    return result.rows[0];
}

export async function getApplicationsByUser(userId: string) {
    const result = await pool.query(
        `SELECT sjr.*, json_build_object('name', s.name, 'chit_value', s.chit_value,
         'duration_months', s.duration_months, 'id', s.id) as scheme
         FROM scheme_join_requests sjr
         LEFT JOIN schemes s ON sjr.scheme_id = s.id
         WHERE sjr.subscriber_id = $1 ORDER BY sjr.requested_at DESC`,
        [userId]
    );
    return result.rows;
}

export async function getApplicationsByScheme(schemeId: string) {
    const result = await pool.query(
        `SELECT sjr.*, row_to_json(p) as profile
         FROM scheme_join_requests sjr
         LEFT JOIN profiles p ON sjr.subscriber_id = p.id
         WHERE sjr.scheme_id = $1 AND sjr.status = 'PENDING'`,
        [schemeId]
    );
    return result.rows;
}

export async function getApplicationById(id: string) {
    const result = await pool.query(
        'SELECT * FROM scheme_join_requests WHERE id = $1',
        [id]
    );
    return result.rows[0] || null;
}

export async function updateApplicationStatus(id: string, status: string, reviewedBy: string) {
    const result = await pool.query(
        `UPDATE scheme_join_requests SET status = $1, reviewed_at = NOW(), reviewed_by = $2
         WHERE id = $3 RETURNING *`,
        [status, reviewedBy, id]
    );
    return result.rows[0];
}

export async function createEnrollment(schemeId: string, subscriberId: string) {
    const ticketRes = await pool.query(
        'SELECT COALESCE(MAX(ticket_number), 0) + 1 as next_ticket FROM scheme_enrollments WHERE scheme_id = $1',
        [schemeId]
    );
    const ticketNumber = ticketRes.rows[0].next_ticket;
    const result = await pool.query(
        // Status starts PENDING_AGREEMENT — moves to ACTIVE only after both parties eSign the Chit Agreement
        `INSERT INTO scheme_enrollments (scheme_id, subscriber_id, ticket_number, enrollment_type, status)
         VALUES ($1, $2, $3, 'ONLINE', 'PENDING_AGREEMENT') RETURNING *`,
        [schemeId, subscriberId, ticketNumber]
    );
    return result.rows[0];
}

// Called by the eSign webhook once both subscriber and Foreman have signed the Chit Agreement
export async function activateEnrollment(enrollmentId: string, agreementDocumentId?: string) {
    const result = await pool.query(
        `UPDATE scheme_enrollments
         SET status = 'ACTIVE',
             agreement_document_id = COALESCE($2, agreement_document_id),
             updated_at = NOW()
         WHERE id = $1 AND status = 'PENDING_AGREEMENT'
         RETURNING *`,
        [enrollmentId, agreementDocumentId || null]
    );
    return result.rows[0] || null;
}

export async function getEnrollmentsByUser(userId: string) {
    const result = await pool.query(
        `SELECT se.*, row_to_json(s) as scheme,
         (SELECT COALESCE(json_agg(t), '[]'::json) FROM transactions t WHERE t.enrollment_id = se.id) as transactions
         FROM scheme_enrollments se
         LEFT JOIN schemes s ON se.scheme_id = s.id
         WHERE se.subscriber_id = $1`,
        [userId]
    );
    return result.rows;
}

export async function getEnrollmentById(id: string) {
    const result = await pool.query(
        `SELECT se.*, row_to_json(p) as profile, row_to_json(s) as scheme,
         (SELECT COALESCE(json_agg(t), '[]'::json) FROM transactions t WHERE t.enrollment_id = se.id) as transactions
         FROM scheme_enrollments se
         LEFT JOIN profiles p ON se.subscriber_id = p.id
         LEFT JOIN schemes s ON se.scheme_id = s.id
         WHERE se.id = $1`,
        [id]
    );
    return result.rows[0] || null;
}

export async function checkExistingApplication(userId: string, schemeId: string) {
    const result = await pool.query(
        `SELECT status FROM scheme_join_requests WHERE subscriber_id = $1 AND scheme_id = $2`,
        [userId, schemeId]
    );
    return result.rows[0] || null;
}

export async function checkExistingEnrollment(userId: string, schemeId: string) {
    const result = await pool.query(
        `SELECT id FROM scheme_enrollments WHERE subscriber_id = $1 AND scheme_id = $2`,
        [userId, schemeId]
    );
    return result.rows[0] || null;
}
