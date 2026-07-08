export class AppError extends Error {
    status: number;
    code: string;

    constructor(code: string, message: string, status: number = 400) {
        super(message);
        this.code = code;
        this.status = status;
        this.name = 'AppError';
    }
}

export const sendError = (res: any, err: any) => {
    if (err instanceof AppError) {
        return res.status(err.status).json({ success: false, error: { code: err.code, message: err.message } });
    }
    console.error(err);
    return res.status(500).json({ success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: 'Something went wrong' } });
};

export const sendSuccess = (res: any, data: any, status: number = 200) => {
    return res.status(status).json({ success: true, data });
};
