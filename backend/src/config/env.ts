import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  FRONTEND_ORIGIN: z.string().optional().default(''),
  DATABASE_URL: z.string().optional().default(''),

  AI_EMBEDDING_PROVIDER: z.enum(['openai', 'gemini', 'local']).default('local'),
  AI_EXPLANATION_PROVIDER: z.enum(['openai', 'gemini', 'local']).default('local'),

  OPENAI_API_KEY: z.string().optional().default(''),
  OPENAI_API_KEYS: z.string().optional().default(''),
  CHATGPT_API_KEY: z.string().optional().default(''),
  OPENAI_EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  OPENAI_CHAT_MODEL: z.string().default('gpt-4o-mini'),

  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_API_KEYS: z.string().optional().default(''),
  GEMINI_EMBEDDING_MODEL: z.string().default('gemini-embedding-001'),
  GEMINI_CHAT_MODEL: z.string().default('gemini-4-hydrogen'),

  MATCH_WEIGHT_GOAL: z.coerce.number().min(0).max(1).default(0.50),
  MATCH_WEIGHT_INTERESTS: z.coerce.number().min(0).max(1).default(0.20),
  MATCH_WEIGHT_COMMITMENT: z.coerce.number().min(0).max(1).default(0.15),
  MATCH_WEIGHT_EXPERIENCE: z.coerce.number().min(0).max(1).default(0.10),
  MATCH_WEIGHT_AVAILABILITY: z.coerce.number().min(0).max(1).default(0.05),

  FIREBASE_PROJECT_ID: z.string().optional().default(''),
  FIREBASE_CLIENT_EMAIL: z.string().optional().default(''),
  FIREBASE_PRIVATE_KEY: z.string().optional().default(''),
  FIREBASE_STORAGE_BUCKET: z.string().optional().default(''),

  GCS_BUCKET: z.string().optional().default(''),
  GCS_PUBLIC_BASE_URL: z.string().optional().default(''),

  AWS_ACCESS_KEY_ID: z.string().optional().default(''),
  AWS_SECRET_ACCESS_KEY: z.string().optional().default(''),
  AWS_REGION: z.string().optional().default(''),
  AWS_S3_BUCKET: z.string().optional().default(''),
  AWS_S3_ENDPOINT: z.string().optional().default(''),
  AWS_S3_PUBLIC_BASE_URL: z.string().optional().default(''),

  RAZORPAY_KEY_ID: z.string().optional().default(''),
  RAZORPAY_KEY_SECRET: z.string().optional().default(''),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(''),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(900000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().default(120),
});

export const env = envSchema.parse(process.env);

export const matchingWeights = {
  goal: env.MATCH_WEIGHT_GOAL,
  interests: env.MATCH_WEIGHT_INTERESTS,
  commitment: env.MATCH_WEIGHT_COMMITMENT,
  experience: env.MATCH_WEIGHT_EXPERIENCE,
  availability: env.MATCH_WEIGHT_AVAILABILITY,
};
