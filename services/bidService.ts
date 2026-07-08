import pool from '../config/db';

export async function placeBid({
  auction_id,
  enrollment_id,
  amount,
  bid_type = 'ONLINE'
}: {
  auction_id: string;
  enrollment_id: string;
  amount: number;
  bid_type?: string;
}) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Lock auction
    const auctionRes = await client.query(
      `SELECT * FROM auctions WHERE id = $1 FOR UPDATE`,
      [auction_id]
    );

    if (auctionRes.rows.length === 0) {
      throw new Error('Auction not found');
    }

    const auction = auctionRes.rows[0];

    if (auction.status !== 'LIVE') {
      throw new Error('Auction is not live');
    }

    // Validate enrollment
    const enrollRes = await client.query(
      `SELECT * FROM scheme_enrollments
       WHERE id = $1 AND status = 'ACTIVE'`,
      [enrollment_id]
    );

    if (enrollRes.rows.length === 0) {
      throw new Error('Invalid enrollment');
    }

    // Current best bid
    const bidRes = await client.query(
      `SELECT MIN(amount) as current_bid FROM bids WHERE auction_id = $1`,
      [auction_id]
    );

    const currentBid =
      bidRes.rows[0].current_bid ?? Number.MAX_SAFE_INTEGER;

    if (amount >= currentBid) {
      throw new Error('Bid must be lower than current best bid');
    }

    // Prevent same bidder
    const bestBidRes = await client.query(
      `SELECT enrollment_id
       FROM bids
       WHERE auction_id = $1
       ORDER BY amount ASC
       LIMIT 1`,
      [auction_id]
    );

    if (
      bestBidRes.rows.length > 0 &&
      bestBidRes.rows[0].enrollment_id === enrollment_id
    ) {
      throw new Error('Already best bidder');
    }

    // Insert
    const insertRes = await client.query(
      `INSERT INTO bids (auction_id, enrollment_id, amount, bid_type)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [auction_id, enrollment_id, amount, bid_type]
    );

    await client.query('COMMIT');

    return insertRes.rows[0];

  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}