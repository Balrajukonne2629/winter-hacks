# Andaaz Se — Hackathon Submission Draft

## Tagline
**Turn Dadi's spoken Hinglish cooking commentary into structured heirloom recipes — without erasing the magic of *"andaaz se"*.**

## The Problem
Across South Asian households, family recipes are passed down orally in Hinglish — rarely written down, and almost never measured in grams. Phrases like *"thoda sa ghee"*, *"ek mutthi kaaju"*, *"andaaz se cheeni"*, *"chutki bhar elaichi"*, and *"jab tak gaajar naram ho ke khushboo na chhode"* carry decades of kitchen intuition. When generic recipe apps or AI parsers force these into a single invented number, they erase the sensory wisdom that makes a winter **Gajar ka Halwa** taste like home.

## What We Built
**Andaaz Se** is a warm, kitchen-heirloom web app (React + Vite + Tailwind + Flask) with a real AWS serverless AI pipeline:

1. **Capture naturally:** Record Hinglish commentary right in the browser (`MediaRecorder` -> `.webm`), upload audio (`mp3`, `wav`, `m4a`, `ogg`, `mp4`, `flac`, `webm`), paste/dictate Hinglish text, or click **"Try Gajar ka Halwa Demo"** for an instant live run on a built-in winter Gajar ka Halwa voice transcript.
2. **Preserve intuition instead of fabricating numbers:** A **Strands Agent** powered by **Amazon Bedrock (`apac.amazon.nova-lite-v1:0`)** extracts strict JSON where every vague Hinglish phrase is flagged `isVague: true` alongside:
   - Dadi's exact `originalPhrase` (e.g., `"ek mutthi kaaju"`)
   - A realistic `suggestedRange` (never a single fake measurement)
   - A clear `visualCue` (look, smell, texture before moving to the next step)
3. **Lock in family quantities over time:** Flagged ingredients appear as warm amber **Andaaz Se** cards with an inline quick-edit input and **"Confirm Quantity"** button that persists straight to **Amazon DynamoDB** (`PATCH /api/recipes/<id>/confirm`) and flips the badge to green **Confirmed**.
4. **Heirloom transparency:** Every recipe displays a collapsible raw Hinglish transcript plus live AWS metadata chips (`DynamoDB recipeId`, `Bedrock modelId`, `S3 key`, `Transcribe jobName`).

## Live Links
- **Frontend (AWS Amplify):** https://andaaz-se-r16b6t.amplify.app/
- **Backend API (AWS Lambda Web Functions, `ap-south-1`):** https://0wj36wlm4bqjysv9.ldc.lambda-web.ap-south-1.on.aws
- **Health Check:** https://0wj36wlm4bqjysv9.ldc.lambda-web.ap-south-1.on.aws/api/health

## Where AWS Fits (`ap-south-1`)
- **AWS Amplify Hosting:** Serves the React + Vite + Tailwind Heirloom Winter Kitchen frontend from `amplify.yml` (`appRoot: frontend`).
- **AWS Lambda Web Functions (`andaaz-se-backend`, `python3.15` ARM64):** Runs the Flask WSGI API directly behind HTTPS with least-privilege IAM role `andaaz-se-lambda-web-role` (zero API Gateway boilerplate, zero static keys).
- **Amazon S3 (`andaaz-se-audio-843968570548`):** Private versioned bucket (Block Public Access ON, CORS configured for localhost + Amplify) storing spoken recipe recordings and the scoped `/deploy/*` backend artifact.
- **Amazon Transcribe:** Multi-language speech-to-text (`IdentifyMultipleLanguages=True`, `["hi-IN", "en-IN"]`) with automatic single-language `hi-IN` fallback for Hinglish audio.
- **Strands Agents + Amazon Bedrock (`apac.amazon.nova-lite-v1:0`):** Agent-orchestrated structured extraction using `BedrockModel` (plus pluggable `GeminiModel` via `MODEL_PROVIDER=gemini` inside the same Strands `Agent`), explicit `max_tokens`, markdown-fence stripping, and single corrective JSON retry.
- **Amazon DynamoDB (`AndaazSeRecipes`):** On-demand (`PAY_PER_REQUEST`) NoSQL persistence for heirloom recipes, saved sidebar history, and per-ingredient quantity confirmations.
- **Security & Auth:** Built on the new AWS experience using short-lived `aws login` credentials locally (`profile: winter-hacks`, `botocore[crt]`) and an execution role on Lambda — zero IAM users, zero hardcoded keys.

## Live Verification Status
- `GET /api/health` -> `200 OK` (STS `843968570548`, S3 `ok`, DynamoDB `ACTIVE`).
- `POST /api/upload` -> S3 upload verified live (`uploads/<uuid>.wav`); Amazon Transcribe is wired live and returns an honest `403 TRANSCRIBE_ACCESS_DENIED` while the project remains on Free Tier (Transcribe is included on the Paid Plan in `AWS Settings > Billing`).
- `POST /api/demo-extract` & `POST /api/extract` -> Wired directly to real Strands + Bedrock (`apac.amazon.nova-lite-v1:0`); AWS currently returns `ValidationException: Operation not allowed` in both `ap-south-1` and `us-east-1`, and `get-foundation-model-availability` reports `authorizationStatus: NOT_AUTHORIZED`.
- DynamoDB `PUT` -> `PATCH /api/recipes/<id>/confirm` -> `GET /api/recipes/<id>` -> **verified live** against `AndaazSeRecipes`.

*(Before recording the final demo video, re-run `POST /api/demo-extract` once AWS project verification completes, and upgrade the project plan in AWS Settings > Billing using available credits if showcasing live Amazon Transcribe.)*

## AI Coding Tools Used
- **Antigravity** (Google DeepMind) for architecture scaffolding, boto3/Strands/Flask implementation, React + Tailwind UI, AWS CLI provisioning, SEO, verification, and documentation.
- **`impeccable`** (UI audit, typography, color, layout, hardening, and polish) + **`ponytail`** (minimalism).
- **AWS Agent Toolkit** skills (`aws-sdk-python-usage`, `amazon-bedrock`, `aws-storage`, `aws-database`) installed locally via `aws configure agent-toolkit`.
