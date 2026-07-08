import { Router, Response } from 'express';
import { AuthRequest, requireAuth } from '../middleware/auth';
import * as userService from '../services/user.service';
import * as kycService from '../services/kyc.service';
import { sendError, sendSuccess } from '../utils/errors';

const router = Router();

// GET /api/user/profile
router.get('/profile', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await userService.getProfile(req.user!.id);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// PUT /api/user/profile
router.put('/profile', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await userService.updateProfile(req.user!.id, req.body);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// USR-03  GET /api/user/portfolio
router.get('/portfolio', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await userService.getPortfolioSummary(req.user!.id);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// USR-04  GET /api/user/kpis
router.get('/kpis', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await userService.getKpis(req.user!.id);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// GET /api/user/kyc
router.get('/kyc', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await kycService.getKycStatus(req.user!.id);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// POST /api/user/kyc/identity
router.post('/kyc/identity', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { aadhaar_number } = req.body;
        if (!aadhaar_number) { res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'aadhaar_number required' } }); return; }
        const data = await kycService.submitIdentity(req.user!.id, aadhaar_number);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// POST /api/user/kyc/banking
router.post('/kyc/banking', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await kycService.submitBanking(req.user!.id, req.body);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// POST /api/user/kyc/professional
router.post('/kyc/professional', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await kycService.submitProfessional(req.user!.id, req.body);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// POST /api/user/kyc/complete
router.post('/kyc/complete', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await kycService.completeKyc(req.user!.id);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// KYC-03  POST /api/user/kyc/banking/verify — mock penny-drop bank verification
router.post('/kyc/banking/verify', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await kycService.verifyBanking(req.user!.id);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// KYC-07  POST /api/user/kyc/resubmit — subscriber requests re-review after correction
router.post('/kyc/resubmit', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await kycService.resubmitKyc(req.user!.id);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

export default router;
