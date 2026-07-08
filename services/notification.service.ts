import pool from '../config/db';

export async function createNotification(recipientId: string, title: string, body: string, type?: string) {
    const result = await pool.query(
        `INSERT INTO notifications (recipient_id, title, body, notification_type)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [recipientId, title, body, type || null]
    );
    return result.rows[0];
}

export async function pushToSocket(io: any, recipientId: string, notification: any) {
    if (io) {
        io.to(`notifications:${recipientId}`).emit('notification', notification);
    }
}
