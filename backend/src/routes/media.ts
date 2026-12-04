import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { createPresignedImageUpload } from '../services/s3.js';

export const mediaRouter = Router();

mediaRouter.use(requireAuth);

const chatUploadSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  contentLength: z.number().int().positive().max(5 * 1024 * 1024),
});

mediaRouter.post('/chat-upload-url', async (req: AuthenticatedRequest, res) => {
  const parsed = chatUploadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid media metadata', details: parsed.error.flatten() });
    return;
  }

  try {
    const signed = await createPresignedImageUpload({
      userId: req.authUser!.id,
      folder: 'chat',
      contentType: parsed.data.contentType,
      contentLength: parsed.data.contentLength,
    });
    if (!signed) {
      res.status(503).json({
        error: 'S3 media storage is not configured on the server.',
      });
      return;
    }
    res.json(signed);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed' });
  }
});
