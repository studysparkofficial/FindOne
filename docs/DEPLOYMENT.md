# FindOne Deployment Guide (Google Cloud)

## 1. Google Cloud Run (Unified App + API)

FindOne builds the React SPA (`frontend/dist`) and serves it together with the Express API (`/api/*`) on a single Node.js server (`PORT=3000` or Cloud Run's injected `PORT`).

1. Build and run:
   ```bash
   npm install
   npm run build
   npm start
   ```
2. Deploy to **Google Cloud Run** from source or container:
   - Set **Cloud SQL** connection to your PostgreSQL instance with `pgvector` enabled.
   - Set environment variables in Cloud Run:
     - `NODE_ENV=production`
     - `DATABASE_URL` (PostgreSQL + `pgvector` connection string)
     - `AI_EMBEDDING_PROVIDER=gemini` & `AI_EXPLANATION_PROVIDER=gemini`
     - `GEMINI_API_KEY`, `GEMINI_EMBEDDING_MODEL=gemini-embedding-001`, `GEMINI_CHAT_MODEL=gemini-2.5-flash`
     - `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`
     - `GCS_BUCKET` (optional if using `${FIREBASE_PROJECT_ID}.firebasestorage.app`)
     - `VITE_FIREBASE_*` build-time variables

3. **Authorize your Cloud Run domain in Firebase**:
   - In **Firebase Console → Authentication → Settings → Authorized domains**, add your Cloud Run domain (`*.run.app` or custom domain) so Google Sign-In works.
