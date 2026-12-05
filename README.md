# FindOne

> **Somewhere, someone shares your dream.**

FindOne is an AI-powered human connection platform that connects people who share similar ambitions, dreams, goals, interests, and passions.

## Architecture Overview

- **Frontend (`frontend/`)**: React 18, TypeScript, Vite, Tailwind CSS, Framer Motion, Firebase Auth & Firestore.
- **Backend (`backend/`)**: Node.js, Express, TypeScript, PostgreSQL + `pgvector`, Firebase Admin SDK, Google Cloud Storage (`@google-cloud/storage`), configurable AI providers (Google Gemini, OpenAI, or local semantic fallback).
- **Database (`database/`)**: PostgreSQL + `pgvector` schema (`schema.sql`) and development-only sample profiles (`seed.dev.sql`).
- **Firebase (`firebase/`)**: Strict participant-only Firestore security rules (`firestore.rules`) and composite indexes (`firestore.indexes.json`).
- **Deployment (`docs/`)**: Google Cloud Run, Cloud SQL for PostgreSQL + `pgvector`, and Google Cloud Storage setup guide.

## Quick Start

1. Copy `.env.example` values into your environment.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run development server:
   ```bash
   npm run dev
   ```
4. Run tests & builds:
   ```bash
   npm test
   npm run build
   ```

See [docs/SETUP.md](docs/SETUP.md) and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for full configuration instructions.
