import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server as SocketServer } from 'socket.io';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '.env') });

import pool from './config/db';
import { AuctionEngine } from './services/auctionEngine';
import cron from 'node-cron';
import { runComplianceReminders } from './jobs/complianceReminders';
import { runOverdueCollections } from './jobs/overdueCollections';

// Import routes
import authRoutes from './routes/auth';
import profileRoutes from './routes/profiles';
import companyRoutes from './routes/companies';
import schemeRoutes from './routes/schemes';
import enrollmentRoutes from './routes/enrollments';
import auctionRoutes from './routes/auctions';
import bidRoutes from './routes/bids';
import proxyBidRoutes from './routes/proxyBids';
import payoutRoutes from './routes/payouts';
import documentRoutes from './routes/documents';
import reminderRoutes from './routes/reminders';
import joinRequestRoutes from './routes/joinRequests';
import adminRoutes from './routes/admin';
import collectionRoutes from './routes/collections';
import subscriberRoutes from './routes/subscribers';
import complianceRoutes from './routes/compliance';
import defaultNoticeRoutes from './routes/defaultNotices';
import transferRoutes from './routes/transfers';
import substitutionRoutes from './routes/substitutions';
import notificationRoutes from './routes/notifications';
import chatMessageRoutes from './routes/chatMessages';
import consentRoutes from './routes/consent';
import auditLogRoutes from './routes/auditLog';
import gstInvoiceRoutes from './routes/gstInvoices';
import userRoutes from './routes/user';
import subscriptionRoutes from './routes/subscriptions';
import installmentRoutes from './routes/installments';
import { runDailyOverdueScan } from './jobs/dailyOverdueScan';
import paymentsRouter from './routes/payments';
import webhooksRouter from './routes/webhooks';
import masterDataRouter from './routes/masterData';
import settingsRouter, { billingRouter } from './routes/settings';
import analyticsRouter from './routes/analytics';

// -- Configuration --
const app = express();
const httpServer = createServer(app);
const PORT = 3000;

const allowedOrigins = process.env.CORS_ORIGINS?.split(',') || ['http://localhost:3000', 'http://localhost:5173', 'http://localhost:8081'];

const isOriginAllowed = (origin: string | undefined): boolean => {
    if (!origin || origin === 'null') return true;
    if (allowedOrigins.includes(origin)) return true;
    if (origin.endsWith('.run.app') || origin.endsWith('.google.com')) return true;
    return false;
};

// Socket.io setup
const io = new SocketServer(httpServer, {
    cors: {
        origin: (origin, cb) => {
            if (isOriginAllowed(origin)) {
                cb(null, origin);
            } else {
                cb(new Error(`CORS: origin '${origin}' not allowed`));
            }
        },
        methods: ['GET', 'POST'],
        credentials: true
    }
});

// Make io accessible to routes
app.set('io', io);

// Middleware
app.use(cors({
    origin: (origin, cb) => {
        if (isOriginAllowed(origin)) {
            cb(null, origin);
        } else {
            cb(new Error(`CORS: origin '${origin}' not allowed`));
        }
    },
    credentials: true
}));

app.use('/api/webhooks/razorpay',
        express.raw({ type: 'application/json' }),
        webhooksRouter);

app.use(express.json());

// Serve uploaded files
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Serve static frontend files
app.use(express.static(path.join(__dirname, 'TRUSTABLE-OWNER-WEBSITE-main', 'dist')));

// -- ROUTES --
app.use('/api/auth', authRoutes);
app.use('/api/profiles', profileRoutes);
app.use('/api/companies', companyRoutes);
app.use('/api/schemes', schemeRoutes);
app.use('/api/enrollments', enrollmentRoutes);
app.use('/api/auctions', auctionRoutes);
app.use('/api/bids', bidRoutes);
app.use('/api/proxy-bids', proxyBidRoutes);
app.use('/api/payouts', payoutRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/reminders', reminderRoutes);
app.use('/api/join-requests', joinRequestRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/collections', collectionRoutes);
app.use('/api/subscribers', subscriberRoutes);
app.use('/api/compliance', complianceRoutes);
app.use('/api/default-notices', defaultNoticeRoutes);
app.use('/api/transfers', transferRoutes);
app.use('/api/substitutions', substitutionRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/messages', chatMessageRoutes);
app.use('/api/consent', consentRoutes);
app.use('/api/audit-log', auditLogRoutes);
app.use('/api/gst-invoices', gstInvoiceRoutes);
app.use('/api/user', userRoutes);
app.use('/api/subscriptions', subscriptionRoutes);
app.use('/api/installments', installmentRoutes);
app.use('/api/payments', paymentsRouter);
app.use('/api/master', masterDataRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/billing', billingRouter);
app.use('/api/analytics', analyticsRouter);

// Health check
app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Serve SPA index.html for non-API, non-static requests
app.get('*all', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
        return next();
    }
    res.sendFile(path.join(__dirname, 'TRUSTABLE-OWNER-WEBSITE-main', 'dist', 'index.html'));
});

// Manual overdue scan trigger (admin only — for testing without waiting for 1 AM)
app.get('/api/admin/run-overdue-scan', async (req: any, res: any) => {
    if (req.user?.role !== 'ADMIN') { res.status(403).json({ error: 'Admin only' }); return; }
    await runDailyOverdueScan();
    res.json({ message: 'Overdue scan complete' });
});

// Schedule daily overdue scan at 1:00 AM every day (JOB-01)
cron.schedule('0 1 * * *', runDailyOverdueScan);

// Global error handler — catches any unhandled errors thrown in route handlers
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[Unhandled Error]', err?.message || err);
    const status = err?.status || err?.statusCode || 500;
    res.status(status).json({ error: err?.message || 'Internal server error' });
});

// -- Socket.io Connection Handling --
io.on('connection', (socket) => {
    console.log(`[Socket] Client connected: ${socket.id}`);

    // Join auction room
    socket.on('join_auction', (auctionId: string) => {
        socket.join(`auction:${auctionId}`);
        console.log(`[Socket] ${socket.id} joined auction:${auctionId}`);
    });

    socket.on('leave_auction', (auctionId: string) => {
        socket.leave(`auction:${auctionId}`);
    });

    // Join reminders room
    socket.on('join_reminders', (userId: string) => {
        socket.join(`reminders:${userId}`);
    });

    // Join schemes room
    socket.on('join_schemes', (userId: string) => {
        socket.join(`schemes:${userId}`);
        console.log(`[Socket] ${socket.id} joined schemes:${userId}`);
    });

    // Join notifications room
    socket.on('join_notifications', (userId: string) => {
        socket.join(`notifications:${userId}`);
    });

    // Join chat room
    socket.on('join_chat', (userId: string) => {
        socket.join(`chat:${userId}`);
    });

    socket.on('disconnect', () => {
        console.log(`[Socket] Client disconnected: ${socket.id}`);
    });
});

// Initialize Auction Engine
const auctionEngine = new AuctionEngine(pool, io);
app.set('auctionEngine', auctionEngine);

// -- Cron Jobs --
// JOB-01: Overdue collections — runs at 9:00 AM IST every day
cron.schedule('0 9 * * *', () => { runOverdueCollections(); });
// JOB-02: Compliance reminders — runs at 2:00 AM IST every day (TZ=Asia/Kolkata set in .env)
cron.schedule('0 2 * * *', () => { runComplianceReminders(); });

// -- Start Server --
const HOST = '0.0.0.0';
httpServer.listen(Number(PORT), HOST, () => {
    console.log(`TRUSTABLE Backend running on http://${HOST}:${PORT}`);
    console.log(`[System] Socket.IO enabled for real-time auction and reminder updates.`);
});
