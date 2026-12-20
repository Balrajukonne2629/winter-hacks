# Andaaz Se — Local Runbook & 2.5-Minute Demo Script

## Quick Start (2 Terminals — Windows PowerShell)

### Terminal 1: Backend (Flask + Strands + AWS)

```powershell
# Refresh AWS login only if your 12-hour session expired:
# aws login --region ap-south-1 --profile winter-hacks

cd C:\winter-hacks\backend
.\venv\Scripts\python.exe app.py
```

Verify health in a browser or curl: `http://127.0.0.1:5000/api/health`

### Terminal 2: Frontend (React + Vite + Tailwind)

```powershell
cd C:\winter-hacks\frontend
npm run dev
```

Open: `http://localhost:5173`

## Pre-Recording Checklist

1. Ensure the header badge shows **`AWS Live · ap-south-1`** and **`apac.amazon.nova-lite-v1:0`**.
2. Confirm AWS's initial project verification has cleared by clicking **Try Gajar ka Halwa Demo** once (if it returns `BEDROCK_ACCOUNT_VERIFICATION_PENDING`, wait briefly or check `AWS Settings > Billing`).
3. *(Optional for live mic/audio transcription)* Confirm **Paid Plan** is enabled in `AWS Settings > Billing` (Amazon Transcribe is gated by the Free Tier SCP; your project credits cover demo usage).

---

## 2.5-Minute Demo Recording Script

### `0:00 – 0:25` | Hook & Problem
- Show the **Andaaz Se** landing screen (warm espresso + amber winter heirloom theme).
- Say: *"Every Indian winter, my Dadi makes Gajar ka Halwa — never with measuring spoons, always with 'thoda sa ghee', 'ek mutthi kaaju', 'andaaz se cheeni'. Most AI recipe tools silently invent fake numbers and ruin what actually matters: the sensory cues. Andaaz Se preserves Hinglish intuition using AWS."*

### `0:25 – 0:50` | Architecture & Live AWS Config
- Point to the top-right status pill (`AWS Live · ap-south-1`, `apac.amazon.nova-lite-v1:0`) and left **Saved Recipes** sidebar (live DynamoDB scan).
- Mention: *"No IAM users or static keys — authenticated via short-lived `aws login` credentials on profile `winter-hacks` in Mumbai (`ap-south-1`)."*

### `0:50 – 1:35` | Live Extraction (`Try Gajar ka Halwa Demo`)
- Click **"Try Gajar ka Halwa Demo"**.
- Narrate the 4-stage live AWS pipeline stepper as it runs:
  - *"This calls our Flask backend, which runs a real Strands Agent on Amazon Bedrock Nova Lite (`apac.amazon.nova-lite-v1:0`) and saves the structured heirloom JSON straight into DynamoDB table `AndaazSeRecipes`."*
- Scroll through the generated recipe:
  - Point to **AWS Metadata Chips** (`DDB: <recipeId>`, `Model: apac.amazon.nova-lite-v1:0`).
  - Highlight the **warm amber Andaaz Se cards**: exact Hinglish `originalPhrase`, realistic `suggestedRange` (no fake single number), and `visualCue`.
  - Scroll to **Method & Sensory Cues** showing the amber-accented **Visual Cue** on each step.

### `1:35 – 2:05` | Interactive Confirmation -> DynamoDB Persistence
- Edit one flagged card (e.g., `thoda sa ghee` -> `2 tbsp`), click **"Confirm Quantity"**.
- Show the card flip from **amber `Andaaz Se`** to **emerald green `Confirmed`**, and the sidebar badge update.
- Hit **browser refresh** (`F5`) — click the recipe in **Saved Recipes** to prove the confirmation persisted in DynamoDB.

### `2:05 – 2:30` | Audio Pipeline, Raw Transcript & Close
- Expand **Raw Hinglish Source Transcript** to show source fidelity.
- Point to **Record Mic (.webm)** and **Upload Audio** (wired to private S3 bucket `andaaz-se-audio-843968570548` + Amazon Transcribe multi-language `hi-IN` / `en-IN`).
- Close: *"Andaaz Se — turning spoken family recipes into living heirlooms on Amazon S3, Transcribe, Strands Agents, Bedrock, and DynamoDB."*
