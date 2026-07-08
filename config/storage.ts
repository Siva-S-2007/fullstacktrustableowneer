// config/storage.ts
// Document storage configuration — AWS S3 (production) with local disk fallback (dev).
// The master document registry (schema.sql documents table) stores file_path which is
// either an S3 object key (production) or a relative local path (development).
// Used by: routes/documents.ts

import { S3Client } from '@aws-sdk/client-s3';

// Storage mode: 'S3' when AWS credentials present, 'LOCAL' otherwise
export const STORAGE_MODE: 'S3' | 'LOCAL' =
    (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY && process.env.S3_BUCKET_NAME)
        ? 'S3'
        : 'LOCAL';

if (STORAGE_MODE === 'LOCAL') {
    console.warn('[Storage] AWS S3 credentials not set — using local disk storage. Set AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, S3_BUCKET_NAME for production.');
}

// ── AWS S3 Config ─────────────────────────────────────────────────────────────
export const S3_CONFIG = {
    bucketName:  process.env.S3_BUCKET_NAME   || '',
    region:      process.env.AWS_REGION       || 'ap-south-1',       // Mumbai — lowest latency for India
    // Document subfolder layout matches documents.document_category
    prefixes: {
        kyc:         'kyc/',
        scheme:      'scheme/',
        auction:     'auction/',
        payout:      'payout/',
        compliance:  'compliance/',
        general:     'general/',
    },
    // PMLA 2002: 8-year retention — set via S3 Lifecycle rule on the bucket, not here
    retentionYears: 8,
} as const;

// S3 client — only instantiated when credentials are present
export const s3Client: S3Client | null = STORAGE_MODE === 'S3'
    ? new S3Client({
        region: S3_CONFIG.region,
        credentials: {
            accessKeyId:     process.env.AWS_ACCESS_KEY_ID!,
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
        },
    })
    : null;
