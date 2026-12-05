# FindOne Setup Guide

## 1. Prerequisites

- Node.js 20+
- PostgreSQL 15+ with the `pgvector` extension (e.g. Google Cloud SQL for PostgreSQL)
- A Firebase / Google Cloud project (Authentication, Firestore, and Cloud Storage)
- A Google Gemini (or OpenAI) API key for production semantic embeddings & explanations

## 2. Database Setup (PostgreSQL + pgvector)

1. Create a database:
   ```sql
   CREATE DATABASE findone;
   ```
2. Apply the schema:
   ```bash
   psql "$DATABASE_URL" -f database/schema.sql
   ```
3. *(Development only)* Optionally load synthetic sample profiles:
   ```bash
   psql "$DATABASE_URL" -f database/seed.dev.sql
   ```
   > **Note:** Never run `seed.dev.sql` in production.

## 3. Firebase Setup

1. Enable **Google** and **Email/Password** providers in Firebase Authentication.
2. Create a Firestore database and deploy security rules & indexes:
   ```bash
   firebase deploy --only firestore:rules,firestore:indexes
   ```
3. Generate a Firebase Admin service account key and set `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`.
4. Copy your web app Firebase config into `VITE_FIREBASE_*` environment variables.

## 4. Google Cloud Storage Setup

1. Enable **Firebase Storage** / **Google Cloud Storage** in your Google Cloud project (`findone-6ee60.firebasestorage.app` or a dedicated GCS bucket).
2. Ensure the service account (`FIREBASE_CLIENT_EMAIL`) has the **Storage Object Admin** (`roles/storage.objectAdmin`) role on the bucket.
3. Optionally set `GCS_BUCKET` (defaults to `FIREBASE_STORAGE_BUCKET` / `${FIREBASE_PROJECT_ID}.firebasestorage.app`) and `GCS_PUBLIC_BASE_URL` if using Cloud CDN.

## 5. AI Provider Configuration

Set `AI_EMBEDDING_PROVIDER=gemini` and `AI_EXPLANATION_PROVIDER=gemini` with `GEMINI_API_KEY` (or `openai` with `OPENAI_API_KEY`). For offline local development/testing without external keys, both default to `local`.
