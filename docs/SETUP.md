# FindOne Setup Guide

## 1. Prerequisites

- Node.js 20+
- PostgreSQL 15+ with the `pgvector` extension
- A Firebase project (Authentication + Firestore)
- An AWS S3 bucket (for profile photos & chat image sharing)
- An OpenAI or Google Gemini API key for production semantic embeddings & explanations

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
3. Generate a Firebase Admin service account key and set `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` in `backend/.env`.
4. Copy your web app Firebase config into `frontend/.env` (`VITE_FIREBASE_*`).

## 4. AWS S3 Setup

1. Create a private or CloudFront-backed S3 bucket.
2. Configure CORS on the bucket to allow `PUT` requests from your frontend origin (`http://localhost:5173` in dev, your Amplify domain in prod).
3. Set `AWS_REGION`, `AWS_S3_BUCKET`, `AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY` in `backend/.env`.

## 5. AI Provider Configuration

Set `AI_EMBEDDING_PROVIDER` and `AI_EXPLANATION_PROVIDER` in `backend/.env` to `openai` or `gemini` and provide the corresponding API key. For offline local development/testing without external keys, both default to `local`.
