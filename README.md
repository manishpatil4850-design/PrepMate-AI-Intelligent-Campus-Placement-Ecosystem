<<<<<<< HEAD
# PrepMate AI — Your Personal AI Placement Coach

## Project Overview

**PrepMate AI** is a full-stack, AI-powered campus placement and internship preparation platform built for college students. It unifies resume auditing, interactive mock interviews, weighted placement readiness analytics, personalized learning roadmaps, DSA practice, timed aptitude drills, and verified student career portals inside one cohesive SaaS workspace.

---

## Problem Statement

College students preparing for campus placements and internships face fragmented tooling and blind spots:

- Resumes are frequently rejected by Applicant Tracking Systems (ATS) due to missing role keywords and unquantified project bullets.
- Students rarely get realistic, structured mock interview feedback across Technical, HR, DSA, and Role-Based rounds before actual hiring drives.
- Preparation across DSA, aptitude, resume building, and interview communication is scattered across unrelated sites with no honest unified measure of readiness.

---

## Solution

PrepMate AI brings every stage of placement preparation into one Firebase-backed workspace powered by a secure server-side Google Gemini API layer:

- Extracts text from uploaded PDF/TXT resumes on the backend and generates structured ATS + section-by-section evaluations.
- Runs one-question-at-a-time AI mock interviews with calibrated rubric scoring and comprehensive final reports.
- Calculates Placement Readiness strictly from completed assessments with user-configurable weights (showing incomplete modules accurately instead of guessing scores).
- Generates tailored 6-phase weekly career roadmaps synced to Cloud Firestore.

---

## Features

1. **Authentication & Protected Routes** — Google Sign-In, Email/Password registration & login, password reset, logout, and interactive demo preview mode.
2. **Student Dashboard** — Live KPI tiles, Recharts readiness radar and score distribution charts, recent activity feed, and prioritized next actions.
3. **AI Resume Analyzer** — Backend PDF/TXT text extraction (`unpdf`), target role selection, Gemini structured scoring (Overall + ATS), missing keywords, section audits, and saved analysis history.
4. **AI Mock Interviewer** — Technical, HR, DSA, and Role-Based rounds across Easy/Medium/Hard difficulty, per-question AI grading, model answer outlines, final reports, and Firestore history.
5. **Placement Improvement Engine (Enhanced Readiness)** — Configurable weighted scoring across DSA, Aptitude, Technical Depth, Communication & Interview, and Resume Quality, with an explainable contribution breakdown, milestone snapshot comparison (previous vs. current deltas), trajectory charts, and Gemini improvement plans.
6. **AI Placement Gap Predictor** — Compares verified student skills and actual assessment results against configurable job-role requirements, identifies missing skills, prioritizes weaknesses (`Critical`/`High`/`Moderate`), and generates Gemini explanations detailing why each skill matters plus specific training activities.
7. **AI Adaptive Learning** — Dynamically generates difficulty-calibrated practice questions (`Easy`/`Medium`/`Hard`) via Gemini, adapts difficulty on streaks/misses, explains incorrect answers with remediation tips, flags repeatedly misunderstood topics, and charts accuracy growth over time.
8. **TPO Campus Analytics Dashboard (RBAC & Privacy-Preserving)** — Separate authorized faculty/placement officer portal displaying aggregate campus readiness, department-wise benchmarks, common skill gaps, and anonymized identification of students needing additional training without exposing student PII.
9. **Personalized Career Roadmap** — Gemini-generated 6-phase roadmap (Beginner, Intermediate, Advanced, Projects, Interview Prep, Placement Prep) with weekly targets, task checkboxes, and regeneration.
10. **Coding & DSA Practice** — 20 curated problems across all 10 core DSA topics (`Arrays`, `Strings`, `Linked Lists`, `Stacks`, `Queues`, `Trees`, `Graphs`, `Sorting`, `Searching`, `Dynamic Programming`) with AI hints, intuition explanations, solution discussions, and progress sync.
11. **Aptitude Preparation** — Timed MCQ assessments for Quantitative Aptitude, Logical Reasoning, and Verbal Ability with automated grading, explanations, Gemini shortcuts, and history charts.
12. **Internship & Placement Portal** — Searchable, role/skill-filtered directory of verified official university career portals alongside clearly labeled sample campus listings.
13. **Profile & Settings** — Editable academic profile, skill inventory, daily study targets, Light/Dark theme switcher, and explicit privacy opt-in/out controls for anonymized TPO cohort sharing.

---

## Technology Stack

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Recharts, Lucide React
- **Backend:** Express.js (`server.ts`) with Vite middleware in dev and static serving in production
- **AI Engine:** `@google/genai` SDK (`gemini-4-hydrogen` with automatic fallback) running strictly on the server with structured JSON schemas (`responseSchema`)
- **PDF Parsing:** `multer` + `unpdf` on the server
- **Database & Auth:** Firebase Authentication, Cloud Firestore, hardened `firestore.rules`

---

## Firebase Configuration

1. Firebase Authentication and Cloud Firestore are configured via `firebase-applet-config.json`.
2. **Google Sign-In** works out of the box once provisioned.
3. **Enabling Email/Password Auth (Optional):** If you want students to register and sign in with email and password in addition to Google Sign-In, open the [Firebase Console](https://console.firebase.google.com/) -> **Authentication** -> **Sign-in method** -> enable **Email/Password**.
4. **Authorizing TPO / Faculty Accounts:** Add the verified user's Firebase UID as a document ID under `/tpo_officers/{uid}` (or `/admins/{uid}`) in Firestore to grant RBAC read access to `/placement_cohort_metrics`.
5. **Firestore Collections:**
   - `users`, `resumes`, `resume_analyses`, `mock_interviews`, `interview_feedback`, `career_roadmaps`, `coding_progress`, `aptitude_results`, `placement_scores`, `internships`
   - `gap_analyses`, `adaptive_sessions`, `readiness_snapshots` (owner-only student records)
   - `placement_cohort_metrics` (zero-PII anonymized student metrics; owner writes own doc, only authorized TPO/Admin officers can list cohort)
   - `admins`, `tpo_officers` (RBAC registries)
6. Security rules in `firestore.rules` enforce strict owner-only isolation, zero-PII enforcement on cohort analytics, email verification for writes, referential integrity, terminal state locking on completed interviews, server timestamps, and payload size bounds.

---

## Gemini API Configuration

All Gemini requests run exclusively through `/api/ai/*` routes in `server.ts`. Never expose API keys in frontend bundles.

Set the server environment variable (see `.env.example`):

```bash
GEMINI_API_KEY="your_gemini_api_key"
```

---

## Installation Instructions

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env
# Add your GEMINI_API_KEY to .env

# 3. Start the full-stack development server (port 3000)
npm run dev

# 4. Run unit tests & security rule audits
npx --yes tsx --test src/utils/scoring.test.ts src/utils/improvement.test.ts firestore.rules.test.ts
npx eslint firestore.rules
```

---

## Deployment Instructions

1. Build the production frontend bundle:
   ```bash
   npm run build
   ```
2. Start the production Express server serving both `/api/*` routes and `dist/`:
   ```bash
   NODE_ENV=production npm start
   ```
3. Deploy Firestore security rules whenever `firestore.rules` changes (via Firebase CLI `firebase deploy --only firestore:rules` or AI Studio Firebase deploy).
4. Compatible with **Google Cloud Run**, **Render**, **Railway**, or **Firebase App Hosting** (requires Node.js 22+ to run `server.ts`).

---

## Assumptions and Limitations

- **No Remote Code Execution Sandbox:** The Coding & DSA module provides a drafting scratchpad, progress tracking, and static Gemini code review. It intentionally does **not** claim code has passed automated hidden test cases without an isolated sandboxed code execution service.
- **Verified Career Portals vs. Live Scraping:** The Internship & Placement Portal links to verified official university career pages (`Google`, `Microsoft`, `Amazon`, `Atlassian`, `Stripe`, `NVIDIA`, `GitHub`) plus clearly labeled sample development listings rather than fabricating job openings or unverified URLs.
- **Email Verification:** Firestore write rules enforce verified accounts (`email_verified == true`). Google Sign-In accounts are verified automatically; Email/Password registrants receive a verification email before cloud writes are enabled.
- **Security Rules Review:** Always review and further tailor `firestore.rules` to your institution's production policies before launching broadly.
=======
<div align="center">

<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />

  <h1>Built with AI Studio</h2>

  <p>The fastest path from prompt to production with Gemini.</p>

  <a href="https://aistudio.google.com/apps">Start building</a>

</div>
>>>>>>> a26931c755cf5e9b7799bbf022cd45c6931e1189
