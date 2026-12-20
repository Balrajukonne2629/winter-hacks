# Andaaz Se

> Turning Dadi's spoken Hinglish cooking wisdom into structured heirloom recipes **without erasing the magic** — built for **WeMakeDevs × AWS Winter Hacks**.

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
| **Amazon S3** | `andaaz-se-audio-843968570548` | Private audio storage (Block Public Access ON, CORS for `http://localhost:5173`) | Provisioned & verified live |
| **Amazon DynamoDB** | `AndaazSeRecipes` (`recipeId` String PK, `PAY_PER_REQUEST`) | Persists structured recipes, vague flags, visual cues, and confirmed quantities | Provisioned (`ACTIVE`) & CRUD verified live |
| **Amazon Bedrock** | `apac.amazon.nova-lite-v1:0` (APAC cross-region inference profile) | Structured Hinglish extraction & sensory-cue preservation via `Converse` | Model `ACTIVE` in `ap-south-1` — `get-foundation-model-availability` reports `authorizationStatus: NOT_AUTHORIZED` (`ValidationException: Operation not allowed`) |
| **Strands Agents** | `strands-agents` (`Agent` + `BedrockModel`) | Agent loop orchestrating strict JSON extraction with retry-on-malformed | Wired live in `backend/app.py` (zero mocks) |
| **Amazon Transcribe** | Multi-language (`hi-IN`, `en-IN`), fallback `hi-IN` | Converts recorded/uploaded Hinglish speech from S3 to text | Wired live in `backend/app.py` — requires Paid Plan in the new AWS experience (`AWS Settings > Billing`) |
| **AWS STS / CLI Login** | Profile `winter-hacks` (`botocore[crt]`) | Short-lived session credentials via `aws login` (no IAM users or static keys) | Verified live |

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
