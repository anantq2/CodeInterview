# CodeInterview — Real-Time Coding Interview Platform

CodeInterview is a full-stack app for mock technical interviews, pair programming, and solo data structures and algorithms (DSA) practice. Two people can edit the same code, run it in a hosted sandbox, and talk over video or chat from one workspace.

[Hosted demo](https://codeinterview-anant.vercel.app) · [GitHub repository](https://github.com/anantq2/CodeInterview)

![CodeInterview home page](frontend/public/codeintervie.png)

## What you can do

- **Host or join an interview.** Open a public room from the dashboard or share an invite code for a private room. Each room has a host and one participant.
- **Code together.** Monaco and Yjs synchronize the editor and collaborator cursors over WebSockets. MongoDB stores the collaborative document.
- **Talk while you code.** Stream provides video, chat, screen sharing, microphone and camera controls, and reactions.
- **Practice solo.** Pick a problem by difficulty, read its examples and constraints, and edit language-specific starter code. The practice page compares program output with the expected output and displays feedback.
- **Review a past session.** Open a completed interview from the dashboard to inspect saved code snapshots and execution history. Session heartbeats track activity, and inactive rooms are completed automatically.

## Architecture and stack

```mermaid
flowchart LR
    Browser["React + Vite · Monaco Editor"]
    API["Node.js · Express REST API"]
    Collab["Yjs WebSocket server"]
    DB[("MongoDB")]
    Browser -->|REST requests| API
    Browser <-->|Shared code and cursors| Collab
    Browser <-->|Sign-in| Clerk
    Browser <-->|Video and chat| Stream
    API -->|Session and user data| DB
    Collab -->|Editor state| DB
    API -->|Sandboxed execution| OnlineCompiler["OnlineCompiler.io"]
    Inngest -->|Background functions| API
```

| Area | Tools |
| --- | --- |
| Frontend | React 19, Vite, Tailwind CSS, daisyUI, TanStack Query, Axios |
| Backend | Node.js, Express 5, MongoDB, Mongoose |
| Editing and collaboration | Monaco Editor, Yjs, y-monaco, WebSockets |
| External services | Clerk, Stream Video and Chat, OnlineCompiler.io, Inngest |

The REST API and collaboration server run in the same Node process. Inngest handles Clerk user lifecycle events and periodic session cleanup.

## Run locally

Use Node.js 22.12 or newer, npm, and a local or hosted MongoDB instance. Set up Clerk for sign-in, Stream for video and chat, an OnlineCompiler.io REST API key for code execution, and Inngest for background jobs.

```sh
git clone https://github.com/anantq2/CodeInterview.git
cd CodeInterview
npm ci --prefix backend
npm ci --prefix frontend
```

For a fresh checkout, copy [backend/.env.example](backend/.env.example) to `backend/.env` and [frontend/.env.example](frontend/.env.example) to `frontend/.env`. Fill in the values for your accounts.

| File | What to configure |
| --- | --- |
| `backend/.env` | `DB_URL`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `STREAM_API_KEY`, `STREAM_API_SECRET`, and `ONLINECOMPILER_API_KEY`. Configure `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` for hosted Inngest. Use `PORT=3000` and `CLIENT_URL=http://localhost:5173` locally. |
| `frontend/.env` | `VITE_CLERK_PUBLISHABLE_KEY`, `VITE_STREAM_API_KEY`, and `VITE_API_URL=http://localhost:3000/api`. Use the same Clerk and Stream apps as the backend. |

Keep secrets in the backend environment. Vite exposes `VITE_*` variables to the browser.

From the repository root, run each command in a separate terminal.

```sh
npm run dev --prefix backend
npm run dev --prefix frontend
```

Open [the app](http://localhost:5173) and sign in. Check [the backend health endpoint](http://localhost:3000/health) to confirm the API is running. To test collaborative editing, join the same interview from two signed-in accounts in separate browser profiles.

## Code execution

The Express API sends code to an isolated OnlineCompiler.io sandbox. The browser displays stdout or execution diagnostics in the output panel.

| Language | Compiler ID | Available in |
| --- | --- | --- |
| JavaScript | `nodejs-24` | Editor and API |
| Python | `python-3.14` | Editor and API |
| Java | `openjdk-25` | Editor and API |
| C++ | `g++-15` | API |

### Run code with the API

```http
POST /api/code/execute
Authorization: Bearer <clerk_session_token>
Content-Type: application/json
```

```json
{
  "language": "python",
  "code": "print(input().upper())",
  "stdin": "hello\n"
}
```

Standard input is optional. This program returns `HELLO\n` in `output`. A completed program run returns HTTP 200 with `success`, `output`, optional `error`, and execution metadata. Check `success` to distinguish a successful run from a compile error, runtime failure, or sandbox timeout. Request validation, service failures, and throttling use HTTP error responses.

| Default limit | Value |
| --- | --- |
| Starts per user | 20 per minute |
| Concurrent executions per user | 2 |
| Starts across one backend process | 45 per minute |
| Concurrent executions across one backend process | 3 |
| Sandbox execution time | 10 seconds |
| Source size | 100,000 UTF-8 bytes |
| Standard input size | 5,242,880 UTF-8 bytes |

The execution route allows up to 32,058,304 bytes of encoded JSON to accommodate escaping. Application counters reset on backend restart and apply per process. OnlineCompiler.io enforces account-wide rate, concurrency, and monthly usage limits. Coordinate the application budget across replicas before scaling out.

`GET /api/code/usage` returns provider quota and account limits to Clerk user IDs listed in `EXECUTION_USAGE_ADMIN_IDS`. The value is a comma-separated list and defaults to empty, which denies access to every caller. The endpoint uses `Cache-Control: no-store` and allows three requests per operator per minute, six per backend process per minute, and one lookup in flight.

### DSA judging status

The current practice UI uses the bundled [problem catalog](frontend/src/data/problems.js) and compares stdout. Backend support for public and hidden testcase judging exists in the [execution provider](backend/src/lib/execution/OnlineCompilerProvider.js), alongside the `Problem`, `Submission`, and `UserProgress` models. Wiring submission judging and saved progress into the practice UI is Phase 2 work.

<details>
<summary>Phase 2 submission counting design</summary>

Persist one submission per user and client idempotency key using the existing unique index. Return the recorded attempt for an identical retry and reject key reuse with a different payload. Use a stable provider idempotency key derived from the submission ID when retrying within the provider replay window.

Keep the provider call outside the MongoDB transaction. Finalize the submission and increment `UserProgress` in one transaction, with the increment gated on a successful transition from processing to a countable terminal result. A repeated finalization matches zero rows. Retry the whole transaction on retryable conflicts, including a first concurrent progress upsert that aborts the transaction. Budget judging calls by testcases started as well as requests.

</details>

## Project layout

```text
backend/src/controllers/    Session, chat, and execution handlers
backend/src/lib/execution/  Execution provider and result normalization
backend/src/models/         MongoDB schemas
backend/tests/             Backend tests
frontend/src/pages/        Dashboard, practice, and interview pages
frontend/src/components/   Editor, output panel, and shared UI
frontend/src/data/         Bundled practice problems
```

## Checks

Run from the repository root.

```sh
npm test --prefix backend
npm run build --prefix frontend
npm run lint --prefix frontend
```

Backend tests use mocked provider responses to cover execution contracts, error handling, rate limits, access control, hidden testcase masking, and schema validation. To include the concurrent progress test, set `PHASE1_TEST_MONGO_PORT` to a disposable MongoDB listener on localhost. The test creates and drops its own temporary database.

## Deployment

Build the frontend on Vercel using `frontend` as the project root, `npm run build` as the build command, and `dist` as the output directory. The [Vercel configuration](frontend/vercel.json) routes frontend URLs to the React app.

Run the backend as a persistent Node web service, such as Render, with `npm ci --prefix backend` and `npm start` from the repository root. The service must accept WebSocket upgrades on `/yjs` as well as HTTP requests. Set `VITE_API_URL` to the backend HTTPS URL ending in `/api`, and set backend `CLIENT_URL` to the frontend origin. Use `CLIENT_URLS` for additional origins. For hosted background jobs, register the backend’s `/api/inngest` endpoint with Inngest.

## Author

Anant Kumar Jha · [GitHub](https://github.com/anantq2)
