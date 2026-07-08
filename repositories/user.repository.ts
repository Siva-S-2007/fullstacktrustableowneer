import pool from '../config/db';

export async function findByEmail(email: string) {
    const result = await pool.query(
        'SELECT * FROM profiles WHERE email = $1',
        [email]
    );
    return result.rows[0] || null;
}

export async function findById(id: string) {
    const result = await pool.query(
        'SELECT * FROM profiles WHERE id = $1',
        [id]
    );
    return result.rows[0] || null;
}

// Owner signup: email + password required
export async function createOwner(data: { email: string; password_hash: string }) {
    const result = await pool.query(
        `INSERT INTO profiles (email, password_hash, role, verification_status)
         VALUES ($1, $2, 'OWNER', 'PENDING') RETURNING id, email, role, full_name, verification_status`,
        [data.email, data.password_hash]
    );
    return result.rows[0];
}

// Subscriber signup: phone only, no email or password
export async function createSubscriber(phone: string) {
    const result = await pool.query(
        `INSERT INTO profiles (phone, role, verification_status)
         VALUES ($1, 'SUBSCRIBER', 'PENDING')
         ON CONFLICT (phone) DO UPDATE SET updated_at = NOW()
         RETURNING id, phone, role, full_name, verification_status`,
        [phone]
    );
    return result.rows[0];
}

export async function updateLastLogin(id: string) {
    await pool.query('UPDATE profiles SET updated_at = NOW() WHERE id = $1', [id]);
}

export async function getProfile(id: string) {
    const result = await pool.query(
        `SELECT p.*, c.company_name, c.name as company_display_name
         FROM profiles p
         LEFT JOIN companies c ON p.company_id = c.id
         WHERE p.id = $1`,
        [id]
    );
    return result.rows[0] || null;
}

export async function updateProfile(id: string, data: Record<string, any>) {
    const keys = Object.keys(data).filter(k => !['id', 'created_at', 'password_hash'].includes(k));
    if (keys.length === 0) return null;
    const sets = keys.map((k, i) => `${k} = $${i + 2}`);
    const values = keys.map(k => data[k]);
    const result = await pool.query(
        `UPDATE profiles SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id, ...values]
    );
    return result.rows[0];
}
