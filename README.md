# Andaaz Se

> Turning Dadi's spoken Hinglish cooking wisdom into structured heirloom recipes **without erasing the magic** — built for **WeMakeDevs × AWS Winter Hacks**.

## Live Deployment

- **Frontend (AWS Amplify Hosting):** https://andaaz-se-r16b6t.amplify.app/
- **Backend (AWS Lambda Web Functions, `python3.15` ARM64, `ap-south-1`):** https://0wj36wlm4bqjysv9.ldc.lambda-web.ap-south-1.on.aws
- **Health Check:** https://0wj36wlm4bqjysv9.ldc.lambda-web.ap-south-1.on.aws/api/health

## The Problem

Indian family recipes rarely live on measuring spoons. They live in voice notes and evening kitchen commentary filled with phrases like *"thoda sa ghee"*, *"ek mutthi kaaju"*, *"andaaz se cheeni"*, *"chutki bhar elaichi"*, and *"jab tak gaajar naram ho ke khushboo na chhode"*.

Most AI recipe extractors silently invent fake precision (turning *"thoda sa"* into *"1 tsp"*), losing the sensory cues that actually make the dish taste like home.

**Andaaz Se** preserves the exact Hinglish phrase, flags every vague measurement with a **realistic range + visual/sensory cue**, and lets family members lock in their own confirmed measurements to DynamoDB over time.

## Winter & Festive Fit

Built around winter comfort cooking — starting with **Dadi's Gajar ka Halwa**, where carrot sweetness, winter milk richness, and ghee aroma matter more than rigid numbers. Every heirloom card keeps the warmth of a handwritten family diary inside a dark espresso & warm-amber kitchen UI.

## Architecture

```text
+-----------------------------------------------------------------------+
|  React + Vite + Tailwind Frontend (http://localhost:5173)             |
|  - Mic Recorder (MediaRecorder .webm)   - Audio File Upload           |
|  - "Try Gajar ka Halwa Demo" CTA        - Direct Hinglish / Dictate   |
|  - Live 4-Stage AWS Pipeline Stepper    - Andaaz Se Confirm Cards     |
+----------------------------------+------------------------------------+
                                   |  /api/* (Vite dev proxy)
                                   v
+-----------------------------------------------------------------------+
|  Python Flask Backend (http://127.0.0.1:5000)                         |
|  boto3 Session (profile: winter-hacks, region: ap-south-1, CRT auth)  |
|                                                                       |
|  POST /api/upload        --> S3 upload + Amazon Transcribe polling    |
|  POST /api/extract       --> Strands Agent (BedrockModel) + DynamoDB  |
|  POST /api/demo-extract  --> Real Strands + Bedrock + DynamoDB (demo) |
|  GET  /api/recipes       --> DynamoDB Scan (sorted newest first)      |
|  GET  /api/recipes/:id   --> DynamoDB GetItem                         |
|  PATCH /api/recipes/:id/confirm --> Update quantity & confirmed=true  |
|  GET  /api/health        --> STS identity + S3 + DynamoDB checks      |
+----------------------------------+------------------------------------+
                                   |
        +--------------------------+--------------------------+
        v                          v                          v
+------------------+    +--------------------+    +---------------------+
| Amazon S3        |    | Amazon Transcribe  |    | Strands Agents +    |
| andaaz-se-audio- |    | hi-IN / en-IN      |    | Amazon Bedrock      |
| 843968570548     |    | multi-language     |    | apac.amazon.        |
| (Block Public ON)|    | (hi-IN fallback)   |    | nova-lite-v1:0      |
+------------------+    +--------------------+    +----------+----------+
                                                             |
                                                             v
                                                  +---------------------+
                                                  | Amazon DynamoDB     |
                                                  | AndaazSeRecipes     |
                                                  | PK: recipeId (S)    |
                                                  | Billing: ON-DEMAND  |
                                                  +---------------------+
```

## AWS Services Used (`ap-south-1`)

| Service | Resource / Identifier | Purpose | Status in Project `843968570548` |
| --- | --- | --- | --- |
| **AWS Amplify Hosting** | `https://andaaz-se-r16b6t.amplify.app/` | Hosts the React + Vite + Tailwind frontend (`amplify.yml`, `appRoot: frontend`) | Deployed live |
| **AWS Lambda Web Functions** | `andaaz-se-backend` (`python3.15` ARM64, `wsgi:app:app`) | Runs the Flask API with least-privilege IAM role `andaaz-se-lambda-web-role` (`ap-south-1`) | Deployed live (`200 OK` on `/api/health`) |
| **Amazon S3** | `andaaz-se-audio-843968570548` | Private audio & versioned deployment artifact storage (Block Public Access ON, CORS for localhost + Amplify) | Provisioned & verified live |
| **Amazon DynamoDB** | `AndaazSeRecipes` (`recipeId` String PK, `PAY_PER_REQUEST`) | Persists structured recipes, vague flags, visual cues, and confirmed quantities | Provisioned (`ACTIVE`) & CRUD verified live |
| **Strands Agents + Model** | `strands-agents` (`Agent`) — active: `gemini` (`gemini-3.5-flash-lite`) | Agent loop orchestrating strict JSON extraction with retry-on-malformed (`MODEL_PROVIDER=bedrock|gemini`) | **LIVE** in `andaaz-se-backend` (`rev-6p23c`, zero mocks) |
| **Amazon Bedrock** | `apac.amazon.nova-lite-v1:0` (APAC cross-region inference profile) | Primary AWS LLM provider (swappable with one env var `MODEL_PROVIDER=bedrock`) | Model `ACTIVE` in `ap-south-1` — currently blocked by project `authorizationStatus: NOT_AUTHORIZED` (`ValidationException: Operation not allowed`) |
| **Amazon Transcribe** | Multi-language (`hi-IN`, `en-IN`), fallback `hi-IN` | Converts recorded/uploaded Hinglish speech from S3 to text | Wired live — requires Paid Plan in the new AWS experience (Free Tier SCP `p-u6toidkl` denies `transcribe:*`) |
| **AWS STS / IAM** | `aws login` locally (`winter-hacks`); IAM role on Lambda | Short-lived credentials locally, execution role on AWS (no IAM users or static keys) | Verified live |

> **Honest note on mocks:** There are **zero fake/mock AI responses** in `backend/app.py`. If Bedrock is still completing account verification (`503 BEDROCK_ACCOUNT_VERIFICATION_PENDING`) or Transcribe is gated by the Free Tier SCP (`403 TRANSCRIBE_ACCESS_DENIED`), the backend reports the exact AWS error code and preserves any uploaded S3 object key.

## Local Setup & Run

### Prerequisites
- AWS CLI v2 signed in via `aws login --region ap-south-1 --profile winter-hacks`
- `uv` (Python venv manager)
- Node.js 18+ and `npm`

### 1. Backend (`backend/`)

```powershell
cd backend
Copy-Item .env.example .env   # then set S3_BUCKET=andaaz-se-audio-<your-account-id>
uv venv venv
uv pip install --python venv\Scripts\python.exe -r requirements.txt
venv\Scripts\python.exe app.py
```

### 2. Frontend (`frontend/`)

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. See [RUNBOOK.md](RUNBOOK.md) for the exact 2-terminal startup and 2.5-minute demo script.

### 3. Smoke Test

```powershell
cd backend
venv\Scripts\python.exe smoke_test.py
```

## Repository Hygiene

- `.env`, `venv/`, `node_modules/`, `__pycache__/`, `dist/`, and local audio files are excluded in `.gitignore`.
- No IAM users or static AWS access keys were created; credentials come from `aws login` via `botocore[crt]`.

## AI Coding Tools Disclosure

- Built with **Antigravity** (Google DeepMind) using the **`impeccable`** UI skill (`.agent/skills/impeccable/`), **`ponytail`**, AWS Agent Toolkit skills (`aws-sdk-python-usage`, `amazon-bedrock`, `aws-storage`, `aws-database`), and project starter rules in [AGENTS.md](AGENTS.md).
- All AWS resources, boto3 calls, Strands Agent wiring, smoke tests, and frontend Vite production build were executed directly in this workspace against AWS project `843968570548` (`ap-south-1`).
