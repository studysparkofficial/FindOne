# FindOne Deployment Guide

## 1. Frontend Hosting (AWS Amplify)

`amplify.yml` is configured at the repository root to build `frontend/` (`npm --prefix frontend ci && npm --prefix frontend run build`) and publish `frontend/dist` with security headers.

1. In **AWS Amplify Console**, click **Create new app** → connect `studysparkofficial/FindOne` (`main` branch).
2. Add these **Environment variables** in **App settings → Environment variables**:
   - `VITE_API_BASE_URL` = your deployed backend URL (e.g. `https://your-api-domain.com/api`)
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_STORAGE_BUCKET`
   - `VITE_FIREBASE_MESSAGING_SENDER_ID`
   - `VITE_FIREBASE_APP_ID`
3. **Add SPA Rewrite Rule** (required so refreshing `/discover`, `/messages`, etc. does not 404):
   - Go to **Hosting → Rewrites and redirects** → **Manage redirects** → **Add rule**:
     - Source address: `</^[^.]+$|\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json|webp)$)([^.]+$)/>`
     - Target address: `/index.html`
     - Type: `200 (Rewrite)`
4. **Authorize your Amplify domain in Firebase**:
   - In **Firebase Console → Authentication → Settings → Authorized domains**, add your Amplify domain (e.g. `main.xxxxxxxx.amplifyapp.com`) so Google Sign-In works.

## 2. Backend API (`backend/`)

AWS Amplify hosts the static React frontend. Deploy `backend/` (`npm run build && npm start`, port `4000` or `PORT`) to a Node.js host such as **AWS App Runner**, **ECS Fargate**, **Render**, or **Railway** behind HTTPS.

Set these environment variables on your backend host:
- `NODE_ENV=production`
- `FRONTEND_ORIGIN=https://main.xxxxxxxx.amplifyapp.com` (your Amplify URL)
- `DATABASE_URL` (your Supabase Session Pooler or Amazon RDS PostgreSQL + `pgvector` URL)
- `AI_EMBEDDING_PROVIDER=gemini` & `AI_EXPLANATION_PROVIDER=gemini`
- `GEMINI_API_KEY`, `GEMINI_EMBEDDING_MODEL=gemini-embedding-001`, `GEMINI_CHAT_MODEL=gemini-3.5-flash-lite`
- `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`
- `AWS_REGION`, `AWS_S3_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (for S3 photo/chat uploads)
