# FindOne

> **Somewhere, someone shares your dream.**

FindOne is an AI-powered human connection platform that connects people who share similar ambitions, dreams, goals, interests, and passions.

## Architecture Overview

- **Frontend (`frontend/`)**: React 18, TypeScript, Vite, Tailwind CSS, Framer Motion, Firebase Auth & Firestore.
- **Backend (`backend/`)**: Node.js, Express, TypeScript, PostgreSQL + `pgvector`, Firebase Admin SDK, AWS S3 presigned URLs, configurable AI providers (OpenAI, Gemini, or local semantic fallback).
- **Database (`database/`)**: PostgreSQL + `pgvector` schema (`schema.sql`) and development-only sample profiles (`seed.dev.sql`).
- **Firebase (`firebase/`)**: Strict participant-only Firestore security rules (`firestore.rules`) and composite indexes (`firestore.indexes.json`).
- **Deployment (`amplify.yml`, `docs/`)**: AWS Amplify frontend hosting + backend/database/S3 setup guide.

## Quick Start

1. Copy `.env.example` values into `backend/.env` and `frontend/.env`.
2. Install dependencies:
   ```bash
   npm --prefix backend install
   npm --prefix frontend install
   ```
3. Run development servers:
   ```bash
   npm run dev
   ```
4. Run tests & builds:
   ```bash
   npm test
   npm run build
   ```

See [docs/SETUP.md](docs/SETUP.md) and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for full configuration instructions.
