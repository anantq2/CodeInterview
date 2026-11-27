# ✨ CodeInterview — Full-Stack Coding Interview Platform ✨

![CodeInterview screenshot](frontend/public/codeintervie.png)

A full-stack, real-time coding interview platform built for mock interviews, pair programming, and DSA practice.

---

## 🚀 Features

- 🧑‍💻 **VSCode-Powered Code Editor**
- 🔐 **Clerk Authentication**
- 🎥 **1-on-1 Video Interview Rooms**
- 🧭 **Dashboard with Live Statistics**
- 🔊 **Mic & Camera Toggle, Screen Sharing & Recording**
- 💬 **Real-Time Chat Messaging**
- ⚙️ **Secure Code Execution (Isolated Sandbox)**
- 🎯 **Auto Feedback — Testcase Based Success / Fail**
- 🎉 **Confetti on Success & Error Notifications**
- 🧩 **Practice Problems (Solo Coding Mode)**
- 🔒 **Room Locking — Allows Only 2 Participants**
- 🧠 **Background Jobs via Inngest**
- 🧰 **Node.js + Express REST API**
- ⚡ **TanStack Query for Optimized Data Fetching**
- 🤖 **CodeRabbit for PR Analysis**
- 🧑‍💻 **Git & GitHub Workflow (Branches, PRs, Merges)**
- 🚀 **Deployable on Sevalla (Free-Tier Friendly)**

---

## 🧪 Environment Setup

### ✅ Backend (`/backend/.env`)
```bash
PORT=3000
NODE_ENV=development

DB_URL=your_mongodb_connection_url

INNGEST_EVENT_KEY=your_inngest_event_key
INNGEST_SIGNING_KEY=your_inngest_signing_key

STREAM_API_KEY=your_stream_api_key
STREAM_API_SECRET=your_stream_api_secret

CLERK_PUBLISHABLE_KEY=your_clerk_publishable_key
CLERK_SECRET_KEY=your_clerk_secret_key

CLIENT_URL=http://localhost:5173

# Code Execution (OnlineCompiler.io)
EXECUTION_PROVIDER=onlinecompiler
ONLINECOMPILER_API_KEY=your_onlinecompiler_api_key
ONLINECOMPILER_BASE_URL=https://api.onlinecompiler.io
EXECUTION_TIMEOUT_MS=20000
EXECUTION_TESTS_TIMEOUT_MS=45000
EXECUTION_SANDBOX_TIME_LIMIT_SEC=10
EXECUTION_RATE_LIMIT_WINDOW_MS=60000
EXECUTION_RATE_LIMIT_MAX=20
EXECUTION_MAX_CONCURRENT_PER_USER=2
EXECUTION_GLOBAL_REQUESTS_PER_MINUTE=45
EXECUTION_MAX_CONCURRENT_GLOBAL=3
EXECUTION_USAGE_ADMIN_IDS=
```

#### Render Deployment Notes (Backend)
Set the following environment variables in your Render Web Service dashboard:
- `ONLINECOMPILER_API_KEY` (required — keep server-side only; never expose via `VITE_*`)
- `EXECUTION_PROVIDER=onlinecompiler`
- Optional tuning uses the execution limits shown above. Set `EXECUTION_USAGE_ADMIN_IDS` to a comma-separated list of Clerk user IDs to enable operator access to provider usage.
- Retain `JDOODLE_CLIENT_ID` / `JDOODLE_CLIENT_SECRET` only until live OnlineCompiler.io execution is verified, then delete them from Render.

#### Execution limits and account usage

- `POST /api/code/execute` accepts up to 100,000 UTF-8 bytes of source and 5,242,880 UTF-8 bytes of stdin. Its authenticated JSON parser allows up to 32,058,304 bytes of encoded body to accommodate JSON escapes. Other routes use the default 100 KiB Express parser limit.
- The default execution limits are 20 starts per user per minute and two in flight per user, with 45 starts per minute and three in flight across users of a single backend process. Idle rate records expire and a disconnected client holds its slot until the provider request settles.
- These counters reset with the backend process. OnlineCompiler.io enforces the real account-wide rate, concurrency and monthly allowance across replicas and keys. Before scaling the execution route to multiple replicas, coordinate the application budget across replicas. A dedicated provider key with its own monthly ceiling can reserve account capacity for other clients.
- `GET /api/code/usage` requires an allowlisted Clerk ID and sends `Cache-Control: no-store`. Its independent budget is three requests per operator per minute, six per process per minute, and one lookup in flight per process. An empty allowlist denies account usage access to all callers.

#### Phase 2 submission counting design

Persist one submission per user and client idempotency key using the existing unique index. Return the existing attempt for an identical retry and reject reuse with a different submission payload. Use a stable provider idempotency key derived from the saved submission ID for judging retries within the provider's replay window.

Finalize the submission and increment `UserProgress` in the same MongoDB transaction. Increment only if a conditional update successfully transitions the submission from processing to a countable terminal result. A repeated finalization then matches zero rows and leaves the count unchanged. Retry the entire transaction on retryable conflicts, including a first concurrent progress upsert that aborts the transaction, and keep the provider call outside the transaction. A judging batch consumes provider credits per testcase started, so admission for judging must account for test count as well as request count.

---

### ✅ Frontend (`/frontend/.env`)
```bash
VITE_CLERK_PUBLISHABLE_KEY=your_clerk_publishable_key

VITE_API_URL=http://localhost:3000/api

VITE_STREAM_API_KEY=your_stream_api_key
```

---

## 🔧 How to Run the Project

### ✅ Start Backend
```bash
cd backend
npm install
npm run dev
```

### ✅ Start Frontend
```bash
cd frontend
npm install
npm run dev
```

➡️ Frontend: **http://localhost:5173**  
➡️ Backend: **http://localhost:3000**

---

## 📁 Folder Structure

```
CodeInterview/
 ├── backend/
 │   ├── src/
 │   ├── package.json
 │   └── .env
 ├── frontend/
 │   ├── src/
 │   ├── public/
 │   └── .env
 └── README.md
```

---

## 📜 License
This project is open-source and free to use for learning and portfolio purposes.

---
