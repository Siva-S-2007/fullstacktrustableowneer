// PR TEST CHANGE - DO NOT REMOVE
// PR FIX - final submission
import { Router, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads');

// Ensure upload dir exists
if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
        cb(null, UPLOAD_DIR);
    },
    filename: (_req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const ext = path.extname(file.originalname);
        cb(null, uniqueSuffix + ext);
    }
});

const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } }); // 10MB limit

const router = Router();

// POST /api/documents/upload
router.post('/upload', requireAuth, upload.single('file'), async (req: any, res: Response) => {
    try {
        if (!req.file) { res.status(400).json({ error: 'No file uploaded' }); return; }

        const { document_type, owner_id, enrollment_id, subfolder } = req.body;

        // Move file to organized subfolder
        const subDir = subfolder || 'general';
        const destDir = path.join(UPLOAD_DIR, subDir);
        if (!fs.existsSync(destDir)) {
            fs.mkdirSync(destDir, { recursive: true });
        }

        const newPath = path.join(subDir, req.file.filename);
        const fullNewPath = path.join(UPLOAD_DIR, newPath);
        fs.renameSync(req.file.path, fullNewPath);

        const result = await pool.query(
            `INSERT INTO documents (owner_id, enrollment_id, document_type, file_path, status)
             VALUES ($1, $2, $3, $4, $5) RETURNING *`,
            [owner_id || null, enrollment_id || null, document_type || 'general', newPath, req.body.status || 'UPLOADED']
        );

        res.status(201).json({
            success: true,
            filePath: fullNewPath, // Physical local path
            document: result.rows[0]
        });
    } catch (err: any) {
        console.error('[Documents] Upload error:', err);
        res.status(500).json({ error: 'Failed to upload document' });
    }
});

// GET /api/documents?schemeId=&ownerId=&status=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { schemeId, ownerId, status } = req.query;
        let query = `
            SELECT d.*,
                   json_build_object('id', se.id, 'profiles', json_build_object('full_name', p.full_name, 'id', p.id)) as scheme_enrollments
            FROM documents d
            LEFT JOIN scheme_enrollments se ON d.enrollment_id = se.id
            LEFT JOIN profiles p ON se.subscriber_id = p.id
            WHERE 1=1
        `;
        const params: any[] = [];
        let idx = 1;

        if (status) { query += ` AND d.status = $${idx++}`; params.push(status); }
        if (ownerId) { query += ` AND d.owner_id = $${idx++}`; params.push(ownerId); }

        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch documents' });
    }
});

// GET /api/documents/download/:id
router.get('/download/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query('SELECT * FROM documents WHERE id = $1', [req.params.id]);
        if (result.rows.length === 0) { res.status(404).json({ error: 'Document not found' }); return; }

        const filePath = path.join(UPLOAD_DIR, result.rows[0].file_path);
        if (!fs.existsSync(filePath)) { res.status(404).json({ error: 'File not found on disk' }); return; }

        res.download(filePath);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to download document' });
    }
});

// GET /api/documents/preview/:id
router.get('/preview/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query('SELECT * FROM documents WHERE id = $1', [req.params.id]);
        if (result.rows.length === 0) { res.status(404).json({ error: 'Document not found' }); return; }

        const filePath = path.join(UPLOAD_DIR, result.rows[0].file_path);
        if (!fs.existsSync(filePath)) { res.status(404).json({ error: 'File not found on disk' }); return; }

        res.sendFile(filePath);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to preview document' });
    }
});

// GET /api/documents/by-path?filePath= (for compatibility with old storage URL patterns)
router.get('/by-path', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { filePath } = req.query;
        if (!filePath) { res.status(400).json({ error: 'filePath required' }); return; }

        const fullPath = path.resolve(UPLOAD_DIR, filePath as string);
        if (!fullPath.startsWith(path.resolve(UPLOAD_DIR))) {
            res.status(400).json({ error: 'Invalid file path' }); return;
        }
        if (!fs.existsSync(fullPath)) { res.status(404).json({ error: 'File not found' }); return; }

        res.sendFile(fullPath);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to serve file' });
    }
});
// DOC-07  GET /api/documents/report — summary report by type and status
router.get('/report', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { ownerId, startDate, endDate } = req.query;
        const params: any[] = [];
        let idx = 1;
        let dateFilter = '';
        let ownerFilter = '';

        if (ownerId) { ownerFilter = ` AND d.owner_id = $${idx++}`; params.push(ownerId); }
        if (startDate) { dateFilter += ` AND d.created_at >= $${idx++}`; params.push(startDate); }
        if (endDate) { dateFilter += ` AND d.created_at <= $${idx++}`; params.push(endDate); }

        const [byType, byStatus, total] = await Promise.all([
            pool.query(
                `SELECT document_type, COUNT(*) as count
                   FROM documents d WHERE 1=1${ownerFilter}${dateFilter}
                   GROUP BY document_type ORDER BY count DESC`,
                params
            ),
            pool.query(
                `SELECT status, COUNT(*) as count
                   FROM documents d WHERE 1=1${ownerFilter}${dateFilter}
                   GROUP BY status ORDER BY count DESC`,
                params
            ),
            pool.query(
                `SELECT COUNT(*) as total FROM documents d WHERE 1=1${ownerFilter}${dateFilter}`,
                params
            ),
        ]);

        res.json({
            total: parseInt(total.rows[0].total),
            by_type: byType.rows,
            by_status: byStatus.rows,
        });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to generate document report' });
    }
});

router.put('/:id/esign', requireAuth, async(req: AuthRequest,res: Response)=>{
    try{
        const docId=req.params.id;
        const result = await pool.query('SELECT * FROM documents WHERE id = $1', [docId]);
        if (result.rows.length === 0) { res.status(404).json({ error: 'Document not found' }); return; }
        const data=result.rows[0]
        if(data.status==='SIGNED'){res.status(400).json({error:"Attempting to sign an already signed document"});return;}
        if(data.status!=="UPLOADED"&&data.status!=="PENDING_SIGN"){res.status(400).json({error: "Document not eligible for signing"});return;}
        const filePath= path.join(UPLOAD_DIR,data.file_path);
        if(!fs.existsSync(filePath)){res.status(404).json({error:"File not found"});return;}
        const fileBuffer=fs.readFileSync(filePath);
        const contentHash=crypto
            .createHash('sha256')
            .update(fileBuffer)
            .digest('hex');
        const userId=req.user!.id
        const timestamp=Date.now()
        const userIp=req.ip;
        const signString=`${contentHash}|${userId}|${timestamp}|${userIp}`;
        const esignRef=crypto
            .createHash('sha256')
            .update(signString)
            .digest('hex');
        const updateresult= await pool.query(
            `UPDATE documents
            SET status='SIGNED',
            content_hash=$1,
            esign_ref=$2,
            esigned_by=$3,
            signed_at=NOW()
            WHERE id=$4`,
            [contentHash,esignRef,userId,docId]);
switch (data.document_type) {

  case 'SURETY_BOND':
    const payoutResult = await pool.query(`
      UPDATE payouts
      SET status = 'STEP3_DEED_SIGNED'
      WHERE document_id = $1
    `, [docId]);

    if (payoutResult.rowCount === 0) {
      await pool.query(`
        INSERT INTO payouts (document_id, status)
        VALUES ($1, 'STEP3_DEED_SIGNED')
      `, [docId]);
    }
    break;

  case 'CHIT_AGREEMENT':
    // Optional (only if schema exists)
    await pool.query(`
      UPDATE scheme_enrollments
      SET status = 'ACTIVE'
      WHERE id = $1
    `, [data.enrollment_id]);
    break;

  case 'AUCTION_MINUTES':
    await pool.query(`
      UPDATE auctions
      SET minutes_signed = true
      WHERE id = $1
    `, [data.auction_id]);
    break;

  default:
    // do nothing
    break;
}
        const auditresult= await pool.query(
            `INSERT INTO audit_log
            (user_id,action,entity_type,entity_id,ip_address,created_at)
            VALUES(
            $1,$2,$3,$4,$5,NOW())`,[userId,'DOCUMENT_ESIGNED','DOCUMENT',docId,userIp]);
        res.json({message:"Document signed successfully",esign_ref:esignRef});return;
     }catch(err){
            console.log(err);
            res.status(500).json({error:"Failed to sign document"})
        } 
    });   
        

export default router;
 