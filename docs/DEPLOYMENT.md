# FindOne Deployment Guide

## Frontend Hosting (AWS Amplify)

The repository includes `amplify.yml` configured for the `frontend/` monorepo root, with security headers (`X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`).

1. Connect your repository in the AWS Amplify Console.
2. Set `VITE_API_BASE_URL` and all `VITE_FIREBASE_*` environment variables in Amplify App Settings.
3. Deploy — Amplify will run `npm ci && npm run build` inside `frontend/` and publish `dist/`.

## Backend & Database

- **PostgreSQL + pgvector**: Amazon RDS for PostgreSQL (with `pgvector` extension enabled) or Supabase/Neon.
- **Backend API**: Deploy `backend/` (`npm run build && npm start`) to AWS App Runner, ECS Fargate, or Elastic Beanstalk behind HTTPS.
- Set `NODE_ENV=production`, `FRONTEND_ORIGIN` (your Amplify URL), `DATABASE_URL`, `FIREBASE_*`, `AWS_*`, and `OPENAI_API_KEY` / `GEMINI_API_KEY`.
