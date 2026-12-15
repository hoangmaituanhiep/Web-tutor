# Web-tutor

Web-tutor is an interactive assessment, Writing evaluation, and IELTS practice platform built with React, Vite, Express, TypeScript, Tailwind CSS, and Firebase.

## Features

- **IELTS & Academic Assessment Engine**: Supports MCQ, Cloze MCQ, Reading (`True/False/Not Given`, `Yes/No/Not Given`, clickable Matching Headings, Gap-Fill), Listening (strict single-pass or practice mode with Form/Table Completion and Map/Diagram Labeling), Sentence Rewrite, and Writing tasks with `[min; max]` word-limit indicators and `**bold + underline**` inline formatting.
- **Zero-Quota Local `.md` Parser**: Deterministically parses structured Markdown exam files in the browser without consuming AI API quota, with optional server-side Gemini parsing for `.pdf`, `.docx`, and `.txt` files.
- **AI Writing Grading (OpenRouter)**: Teachers can run one-click **AI Grade** (or **AI All**) inside the Writing Grading view using a strict points-only master prompt powered by OpenRouter (`openrouter/free` by default). For IELTS tests, scores populate the four IELTS criteria (`Task Achievement / Response`, `Coherence & Cohesion`, `Lexical Resource`, `Grammatical Range & Accuracy`); for other tests, scores populate the task and overall score directly alongside inline highlights, comments, and tracked revisions.
- **Auto-Grading & Student Grade Analytics**: Automatic grading for objective questions with configurable score scales, optional IELTS `0.5` band rounding, CSV export, and a per-category grade chart on the Student Dashboard.
- **Screen Monitor Proctoring**: Teacher-configurable anti-cheat monitoring tracking tab switches, window focus loss, fullscreen exits, and copy/paste/right-click events with violation caps.
- **Student Local Study Tools**: Floating **Highlight / Note** toolbar inside the test view with passage highlighting and a scratchpad note persisted strictly on the student's device (`localStorage`).
- **PWA & Notifications**: Installable Progressive Web App (`vite-plugin-pwa`) with offline status indicator, in-app notification center, and optional browser push/device alerts.
- **Auth, Teacher Verification & Demo Fallback**: Firebase Authentication paired with server-signed HS256 JWT `HttpOnly` cookie sessions, admin teacher verification and pending-teacher removal (`teacher_accounts` + Firestore rules), and automatic Local Demo Mode fallback (`localStorage` + IndexedDB) when Firebase credentials are omitted.

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, `vite-plugin-pwa`, `mammoth`
- **Backend / Serverless API**: Express (`api/index.ts` for Vercel serverless functions, `server.ts` for local dev and Node server hosting)
- **Database & Auth**: Firebase Authentication, Cloud Firestore (including Firestore-backed `media_assets`), and Local Demo Mode fallback
- **AI Integrations** (server-side via `/api/ai/*`):
  - **OpenRouter Chat Completions API**: Writing grading (`/api/ai/grade-writing`) via `OPEN_ROUTER_API`
  - **`@google/genai`**: Exam document parsing (`/api/ai/parse-exam`), audio transcription/timestamps (`/api/ai/audio-helper`), and sentence rewrite verification (`/api/ai/verify-rewrite`) via `GEMINI_API_KEY`

## Project Structure

```text
├── .github/workflows/ci-cd.yml   # GitHub Actions CI/CD pipeline (lint, build, Vercel deploy)
├── api/index.ts                  # Express API & Vercel serverless entry point
├── server.ts                     # Local dev / Node production server entry point
├── src/
│   ├── components/               # Auth, Dashboards, Grade Chart, Test Engine, Writing Grader, Admin Panel
│   ├── services/                 # API client, Firestore/Demo dataStore, IndexedDB media store
│   ├── types/                    # Shared TypeScript interfaces
│   ├── utils/                    # Local .md parser, grading, inline formatting, writing diff, notifications
│   ├── firebaseConfig.ts         # Firebase client initialization (uses FIREBASE_* prefix)
│   ├── App.tsx                   # Viewport-locked app shell & routing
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
| `FIREBASE_API_KEY` | Yes (for live Firebase) | Firebase Web API key (omit placeholders to use Local Demo Mode) |
| `FIREBASE_AUTH_DOMAIN` | Yes (for live Firebase) | Firebase Auth domain |
| `FIREBASE_PROJECT_ID` | Yes (for live Firebase) | Firebase project ID |
| `FIREBASE_STORAGE_BUCKET` | Yes (for live Firebase) | Firebase Storage bucket |
| `FIREBASE_MESSAGING_SENDER_ID` | Yes (for live Firebase) | Firebase messaging sender ID |
| `FIREBASE_APP_ID` | Yes (for live Firebase) | Firebase app ID |
| `FIREBASE_DATABASE_ID` | Optional | Firestore database ID (defaults to `(default)`) |
| `JWT_SECRET` | Recommended | Secret key for signing `HttpOnly` HS256 session cookies |
| `OPEN_ROUTER_API` | Optional | Server-side OpenRouter API key for AI writing grading |
| `OPEN_ROUTER_MODEL` | Optional | OpenRouter model ID for writing grading (defaults to `openrouter/free`) |
| `GEMINI_API_KEY` | Optional | Server-side Gemini API key for document parsing, audio helper, and rewrite verification |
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

Also ensure your `FIREBASE_*` variables, `JWT_SECRET`, `OPEN_ROUTER_API`, and any optional server secrets are configured in your Vercel project's **Environment Variables**, and publish `firestore.rules` to your Firebase Console when deploying security rule updates.
