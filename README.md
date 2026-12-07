# Web-tutor

Web-tutor is an interactive assessment and IELTS practice platform built with React, Vite, Express, TypeScript, Tailwind CSS, and Firebase.

## Features

- **IELTS & Academic Assessment Engine**: Supports Reading, Listening (strict single-pass or practice mode), Cloze, Matching Headings, Map/Diagram Labeling, Form/Table Completion, and Sentence Rewrite questions.
- **Zero-Quota Local `.md` Parser**: Parse structured Markdown exam files locally on the client without consuming AI API quota, with optional server-side Gemini parsing support.
- **Auto-Grading & Band Scaling**: Automatic grading for objective items with configurable max scale and IELTS half-band rounding.
- **Screen Monitor Proctoring**: Tracks tab switches, window focus loss, fullscreen exits, and copy/paste/right-click events with configurable violation limits.
- **Student Local Study Tools**: Minimalist iOS-style fixed toolbar (`12px` height) with text highlighting and a floating scratchpad note overlay persisted strictly on the student's device (`localStorage`) without writing to the database.
- **Authentication, Teacher Verification & Notifications**: Firebase Authentication paired with server-signed HS256 JWT `HttpOnly` cookie sessions, admin approval notifications for new teacher accounts (`verified` gate), and role-scoped Firestore security rules.

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
- **Backend / Serverless API**: Express (`api/index.ts` for Vercel serverless functions, `server.ts` for local development and Node server hosting)
- **Database & Auth**: Firebase Authentication, Cloud Firestore, Firebase Storage
- **AI SDK**: `@google/genai` (server-side via `/api/*`)

## Project Structure

```text
├── .github/workflows/ci-cd.yml   # GitHub Actions CI/CD pipeline (lint, build, Vercel deploy)
├── api/index.ts                  # Express API & Vercel serverless entry point
├── server.ts                     # Local dev / Node production server entry point
├── src/
│   ├── components/               # UI screens (Auth, Teacher/Student dashboards, Test Engine, Results)
│   ├── services/                 # API client, Firestore store, media store, local .md parser
│   ├── types/                    # Shared TypeScript interfaces
│   ├── utils/                    # Grading, formatting, and helper utilities
│   ├── firebaseConfig.ts         # Firebase client initialization (uses FIREBASE_* prefix)
│   ├── App.tsx                   # Main application shell & routing
│   └── index.css                 # Tailwind v4 theme & base styles
├── firestore.rules               # Firestore security rules
├── firestore.indexes.json        # Firestore composite indexes
├── firebase-blueprint.json       # Firestore schema blueprint
└── vercel.json                   # Vercel build and rewrite configuration
```

## Local Development

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` and fill in your credentials:

```bash
cp .env.example .env
```

> **Note:** Client Firebase variables use the `FIREBASE_` prefix (configured via `envPrefix: 'FIREBASE_'` in `vite.config.ts`) rather than `VITE_`.

Key environment variables:

| Variable | Required | Description |
| --- | --- | --- |
| `FIREBASE_API_KEY` | Yes | Firebase Web API key |
| `FIREBASE_AUTH_DOMAIN` | Yes | Firebase Auth domain |
| `FIREBASE_PROJECT_ID` | Yes | Firebase project ID |
| `FIREBASE_STORAGE_BUCKET` | Yes | Firebase Storage bucket |
| `FIREBASE_MESSAGING_SENDER_ID` | Yes | Firebase messaging sender ID |
| `FIREBASE_APP_ID` | Yes | Firebase app ID |
| `FIREBASE_DATABASE_ID` | Optional | Firestore database ID (defaults to `(default)`) |
| `JWT_SECRET` | Recommended | Secret key for signing `HttpOnly` HS256 session cookies |
| `GEMINI_API_KEY` | Optional | Server-side Gemini API key for AI-assisted routes |
| `APP_URL` | Optional | Public URL of the deployed application |
| `RESEND_API_KEY` | Optional | Resend API key for teacher verification emails |
| `RESEND_FROM_EMAIL` | Optional | Sender address for notification emails |
| `NOTIFICATION_WEBHOOK_URL` | Optional | Webhook URL for teacher verification notifications |

### 3. Run Locally

Start the Express + Vite development server on port `3000`:

```bash
npm run dev
```

### 4. Typecheck & Production Build

```bash
npm run lint     # Runs tsc --noEmit
npm run build    # Builds Vite frontend into dist/ and copies src/assets
npm run start    # Runs production Express server via server.ts
```

## CI/CD & Vercel Deployment

This repository includes a GitHub Actions workflow at `.github/workflows/ci-cd.yml`:

- **Continuous Integration (`ci`)**: Runs on every push to `main`/`master` and on pull requests. Installs dependencies, runs TypeScript typechecking (`npm run lint`), executes the production build (`npm run build`), and verifies output artifacts.
- **Continuous Deployment (`deploy-preview` / `deploy-production`)**:
  - Deploys a Vercel preview environment on pull requests when Vercel secrets are present.
  - Deploys to Vercel production on pushes to `main` or `master` after `ci` passes.

### Required GitHub Repository Secrets for Automatic Vercel Deployments

Add these secrets under **Settings → Secrets and variables → Actions** in GitHub:

- `VERCEL_TOKEN` — Vercel personal/team access token
- `VERCEL_ORG_ID` — Vercel organization or personal account ID
- `VERCEL_PROJECT_ID` — Vercel project ID

Also ensure your `FIREBASE_*` variables, `JWT_SECRET`, and any optional server secrets are configured in your Vercel project's **Environment Variables**.
