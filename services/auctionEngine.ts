import { Pool } from 'pg';
import { Server as SocketServer } from 'socket.io';
import { placeBid } from '../services/bidService';

export class AuctionEngine {
    private pool: Pool;
    private io: SocketServer;

    constructor(pool: Pool, io: SocketServer) {
        this.pool = pool;
        this.io = io;
        this.setupListeners();
    }

    private setupListeners() {
        console.log("[Engine] Initializing Proxy Bot Listener via Socket.io...");

        this.io.on('connection', (socket) => {
            socket.on('bid_placed', (data: {
                auctionId: string;
                amount: number;
                enrollmentId: string;
                bidType: string;
            }) => {
                if (data.bidType === 'ONLINE') {
                    console.log(`[Engine] New Bid Detected: ₹${data.amount} by ${data.enrollmentId}. Checking proxies...`);
                    this.runProxyBot(data.auctionId, data.amount, data.enrollmentId);
                }
            });
        });
    }

    // Called from bids.ts after a successful bid
    public onNewBid(
        auctionId: string,
        amount: number,
        enrollmentId: string,
        bidType: string
    ) {
        if (bidType === 'ONLINE') {
            console.log(`[Engine] New Bid Detected: ₹${amount} by ${enrollmentId}. Checking proxies...`);
            this.runProxyBot(auctionId, amount, enrollmentId);
        }
    }

    private async runProxyBot(
        auctionId: string,
        currentBid: number,
        currentBidderId: string
    ) {
        try {
            // Find eligible proxy bidders (reverse auction → lower max_amount)
            const { rows: proxies } = await this.pool.query(
                `SELECT * FROM proxy_bids 
                 WHERE auction_id = $1 AND max_amount < $2`,
                [auctionId, currentBid]
            );

            if (!proxies || proxies.length === 0) return;

            // Sort ascending → most aggressive proxy first
            proxies.sort((a, b) => a.max_amount - b.max_amount);
            const bestProxy = proxies[0];

            // Prevent self-bidding
            if (bestProxy.enrollment_id === currentBidderId) return;

            const step = 100;
            const newBid = currentBid - step;

            // Respect proxy limit
            if (newBid < bestProxy.max_amount) return;

            // Delay to simulate human reaction
            setTimeout(async () => {
                try {
                    console.log(`[Engine] Placing Proxy Bid: ₹${newBid} for ${bestProxy.enrollment_id}`);

                    // 🔐 Safe validated insert
                    const newBidResult = await placeBid({
                        auction_id: auctionId,
                        enrollment_id: bestProxy.enrollment_id,
                        amount: newBid,
                        bid_type: 'PROXY'
                    });

                    // Fetch enrollment info for UI
                    const enrollResult = await this.pool.query(
                        `SELECT se.id, se.subscriber_id, se.ticket_number, p.full_name
                         FROM scheme_enrollments se
                         LEFT JOIN profiles p ON se.subscriber_id = p.id
                         WHERE se.id = $1`,
                        [bestProxy.enrollment_id]
                    );

                    // Broadcast proxy bid
                    this.io.to(`auction:${auctionId}`).emit('new_bid', {
                        ...newBidResult,
                        enrollment: enrollResult.rows[0]
                    });

                    // ❌ NO recursive call (prevents loop)

                } catch (err: any) {
                    console.error("[Engine] Proxy Bid Failed:", err.message);
                }
            }, 1500);

        } catch (err: any) {
            console.error("[Engine] runProxyBot error:", err.message);
        }
    }
}