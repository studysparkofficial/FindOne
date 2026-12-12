# FindOne

> **Somewhere, someone shares your dream.**

FindOne is an AI-powered human connection platform that connects people who share similar ambitions, dreams, goals, interests, and passions.

## Try the offline preview

Run these commands from the repository root with Node.js 20 or newer.

```sh
npm install
npm --prefix frontend run build:preview
```

Open `FindOne-Preview.html` in a browser. Choose a goal, complete the three setup steps, and open a practice chat to set a weekly goal and post a check-in. Profiles in this preview are fictional. Practice messages stay in the browser.

For local UI development, run `npm --prefix frontend run dev`. Vite uses sample profiles when both Firebase and the API URL are unconfigured. The standard production build uses the backend. This version keeps the Plus checkout and billing routes disabled.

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
4. Make sure `ffmpeg` and `ffprobe` are on your PATH for video processing and the media tests. Use an FFmpeg build with libx264 and libx265. Then run the tests and builds.
   ```bash
   npm test
   npm run build
   ```

See [docs/SETUP.md](docs/SETUP.md) and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for full configuration instructions.
