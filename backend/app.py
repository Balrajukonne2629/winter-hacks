import json
import logging
import mimetypes
import os
import re
import time
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

import boto3
import requests
from botocore.config import Config
from botocore.exceptions import ClientError, NoCredentialsError, ProfileNotFound
from dotenv import load_dotenv
from flask import Flask, jsonify, request
from flask_cors import CORS
from strands import Agent
from strands.models import BedrockModel

load_dotenv(Path(__file__).with_name(".env"))

AWS_PROFILE = os.getenv("AWS_PROFILE", "").strip()
AWS_REGION = os.getenv("AWS_REGION", "ap-south-1").strip()
S3_BUCKET = os.getenv("S3_BUCKET", "andaaz-se-audio-843968570548").strip()
DDB_TABLE = os.getenv("DDB_TABLE", "AndaazSeRecipes").strip()
MODEL_PROVIDER = os.getenv("MODEL_PROVIDER", "bedrock").strip().lower()
BEDROCK_MODEL_ID = os.getenv("BEDROCK_MODEL_ID", "apac.amazon.nova-lite-v1:0").strip()
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL_ID = os.getenv("GEMINI_MODEL_ID", "gemini-2.5-flash").strip()
ACTIVE_MODEL_ID = GEMINI_MODEL_ID if MODEL_PROVIDER == "gemini" else BEDROCK_MODEL_ID
FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://localhost:5173").strip()
_raw_origins = os.getenv("ALLOWED_ORIGINS", "").strip()
ALLOWED_ORIGINS = [
    o.strip().rstrip("/")
    for o in (_raw_origins.split(",") if _raw_origins else [FRONTEND_ORIGIN, "http://127.0.0.1:5173"])
    if o.strip()
]
ALLOWED_ORIGINS = list(dict.fromkeys(ALLOWED_ORIGINS))
FLASK_PORT = int(os.getenv("FLASK_PORT", "5000"))

MAX_UPLOAD_BYTES = 25 * 1024 * 1024
ALLOWED_MEDIA_FORMATS = {
    "webm": "webm",
    "mp3": "mp3",
    "wav": "wav",
    "m4a": "m4a",
    "ogg": "ogg",
    "mp4": "mp4",
    "flac": "flac",
}
TRANSCRIBE_POLL_INTERVAL_SECONDS = 3
TRANSCRIBE_TIMEOUT_SECONDS = 120

DEMO_TRANSCRIPT = (
    "Sardi ki shaam hai, aaj hum ghar par Dadi wala Gajar ka Halwa bana rahe hain. "
    "Ek kilo laal gaajar ko achhe se cheel ke kaddookas kar lo. "
    "Ab bhaari kadhai mein thoda sa ghee daalo aur dheemi aanch par garam karo. "
    "Ismein grated gaajar daal kar bhuno, jab tak gaajar naram ho ke khushboo na chhode "
    "aur halka orange-red rang na aa jaaye. "
    "Phir ismein kareeb aadha litre full cream doodh daal do aur beech-beech mein chalate raho, "
    "jab tak doodh poora soekh kar gaadha na ho jaaye. "
    "Ab andaaz se cheeni daalo, yaad rakho gaajar sardiyon mein pehle se meethi hoti hai. "
    "Ek alag chhoti kadhai mein thoda sa ghee garam karke ek mutthi kaaju aur kuch badam "
    "halke sunehre hone tak bhuno aur halwa mein mila do. "
    "Aakhir mein chutki bhar elaichi powder aur swaad anusaar kishmish daal kar "
    "2 minute aur chalao jab tak kinaron se ghee na dikhne lage. Garam garam paroso."
)

SYSTEM_PROMPT = """You are Andaaz Se, a warm culinary archivist that converts spoken Hinglish family recipe commentary into structured heirloom JSON.

CRITICAL RULES:
1. Return ONLY valid JSON matching the exact schema below. No markdown fences, no commentary, no extra text.
2. NEVER fabricate a single exact numeric measurement for vague Hinglish quantities or timing phrases.
   Phrases such as "thoda sa", "ek mutthi", "chutki bhar", "swaad anusaar", "andaaz se", "kuch", "halka sa", or "jab tak..." MUST have:
   - "isVague": true
   - "originalPhrase": the exact Hinglish phrase from the transcript (e.g., "thoda sa ghee", "ek mutthi kaaju", "andaaz se cheeni", "chutki bhar elaichi")
   - "suggestedRange": a realistic culinary range (e.g., "1-2 tbsp", "25-35 g (about 1/4 cup)", "1/2 - 3/4 cup depending on carrot sweetness")
   - "visualCue": clear sensory clue of how it should look, smell, or coat
   - "quantity": same as suggestedRange initially (user will confirm later)
   - "confirmed": false
3. Ingredients with explicit measurements (e.g., "ek kilo laal gaajar", "aadha litre full cream doodh") have "isVague": false, "originalPhrase": exact phrase, "suggestedRange": "", "visualCue": "", "confirmed": true.
4. Every cooking step MUST include a vivid "visualCue" describing how it should look, smell, or sound before moving on, and "vagueRef" (the related Hinglish cue phrase, or null).

Required JSON schema:
{
  "title": "string",
  "dish": "string",
  "servings": "string (e.g., 4-6)",
  "ingredients": [
    {
      "id": "ing-1",
      "name": "string",
      "quantity": "string",
      "isVague": true,
      "originalPhrase": "string",
      "suggestedRange": "string",
      "visualCue": "string",
      "confirmed": false
    }
  ],
  "steps": [
    {
      "stepNumber": 1,
      "instruction": "string",
      "visualCue": "string",
      "vagueRef": "string or null"
    }
  ]
}"""

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger("andaaz-se")


def _build_session() -> boto3.Session:
    """Use AWS_PROFILE locally when set; otherwise use IAM execution role / default chain."""
    on_aws_runtime = bool(os.getenv("AWS_EXECUTION_ENV") or os.getenv("AWS_LAMBDA_FUNCTION_NAME"))
    if AWS_PROFILE and not on_aws_runtime and not os.getenv("AWS_ACCESS_KEY_ID"):
        try:
            return boto3.Session(profile_name=AWS_PROFILE, region_name=AWS_REGION)
        except ProfileNotFound:
            logger.warning("AWS profile %s not found; falling back to default chain", AWS_PROFILE)
    return boto3.Session(region_name=AWS_REGION)


BOTO_CONFIG = Config(
    retries={"total_max_attempts": 3, "mode": "adaptive"},
    connect_timeout=10,
    read_timeout=60,
)
session = _build_session()
s3_client = session.client("s3", config=BOTO_CONFIG)
transcribe_client = session.client("transcribe", config=BOTO_CONFIG)
sts_client = session.client("sts", config=BOTO_CONFIG)
ddb_resource = session.resource("dynamodb", config=BOTO_CONFIG)
recipes_table = ddb_resource.Table(DDB_TABLE)

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_BYTES
CORS(app, resources={r"/api/*": {"origins": ALLOWED_ORIGINS}})


@app.errorhandler(413)
def handle_file_too_large(_err):
    return (
        jsonify(
            {
                "code": "FILE_TOO_LARGE",
                "error": f"Audio file exceeds maximum size of {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.",
            }
        ),
        413,
    )


@app.errorhandler(404)
def handle_not_found(_err):
    return jsonify({"code": "NOT_FOUND", "error": "Endpoint not found."}), 404


def _json_safe(value):
    """Convert DynamoDB Decimal values into native Python numbers for JSON responses."""
    if isinstance(value, Decimal):
        return int(value) if value % 1 == 0 else float(value)
    if isinstance(value, list):
        return [_json_safe(v) for v in value]
    if isinstance(value, dict):
        return {k: _json_safe(v) for k, v in value.items()}
    return value


def _strip_markdown_fences(text: str) -> str:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return cleaned.strip()


def _parse_recipe_json(raw_text: str) -> dict:
    cleaned = _strip_markdown_fences(raw_text)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        match = re.search(r"\{[\s\S]*\}", cleaned)
        if not match:
            raise
        return json.loads(match.group(0))


def _normalize_recipe(
    parsed: dict,
    transcript: str,
    s3_key: str | None = None,
    transcribe_job: str | None = None,
) -> dict:
    now_iso = datetime.now(timezone.utc).isoformat()
    ingredients = []
    for idx, ing in enumerate(parsed.get("ingredients") or [], start=1):
        is_vague = bool(ing.get("isVague", False))
        suggested = str(ing.get("suggestedRange") or "").strip()
        qty = str(ing.get("quantity") or suggested or "").strip()
        ingredients.append(
            {
                "id": str(ing.get("id") or f"ing-{idx}"),
                "name": str(ing.get("name") or f"Ingredient {idx}").strip(),
                "quantity": qty,
                "isVague": is_vague,
                "originalPhrase": str(ing.get("originalPhrase") or "").strip(),
                "suggestedRange": suggested,
                "visualCue": str(ing.get("visualCue") or "").strip(),
                "confirmed": False if is_vague else bool(ing.get("confirmed", True)),
            }
        )

    steps = []
    for idx, step in enumerate(parsed.get("steps") or [], start=1):
        vague_ref = step.get("vagueRef")
        steps.append(
            {
                "stepNumber": int(step.get("stepNumber") or idx),
                "instruction": str(step.get("instruction") or "").strip(),
                "visualCue": str(step.get("visualCue") or "").strip(),
                "vagueRef": str(vague_ref).strip() if vague_ref else None,
            }
        )

    return {
        "recipeId": str(uuid.uuid4()),
        "title": str(parsed.get("title") or "Untitled Family Recipe").strip(),
        "dish": str(parsed.get("dish") or "Home Recipe").strip(),
        "servings": str(parsed.get("servings") or "4").strip(),
        "sourceTranscript": transcript,
        "s3Key": s3_key,
        "transcribeJob": transcribe_job,
        "modelProvider": MODEL_PROVIDER,
        "modelId": ACTIVE_MODEL_ID,
        "bedrockModel": ACTIVE_MODEL_ID,
        "createdAt": now_iso,
        "ingredients": ingredients,
        "steps": steps,
    }


def _classify_aws_error(err: Exception) -> tuple[int, dict]:
    """Return an honest HTTP status and structured error payload for AWS failures."""
    if isinstance(err, (NoCredentialsError, ProfileNotFound)):
        return 401, {
            "code": "AWS_AUTH_REQUIRED",
            "error": str(err),
            "hint": f"Run `aws login --region {AWS_REGION} --profile {AWS_PROFILE}` and retry.",
        }
    if isinstance(err, ClientError):
        code = err.response.get("Error", {}).get("Code", "ClientError")
        msg = err.response.get("Error", {}).get("Message", str(err))
        lowered = msg.lower()
        if "currently being verified" in lowered or (
            code == "ValidationException" and "operation not allowed" in lowered
        ):
            return 503, {
                "code": "BEDROCK_ACCOUNT_VERIFICATION_PENDING",
                "error": f"{code}: {msg}",
                "hint": (
                    "Amazon Bedrock model invocation is currently unauthorized/pending verification "
                    "on this project (get-foundation-model-availability reports NOT_AUTHORIZED). "
                    "Check AWS Bedrock Model Access / verification status and AWS Settings > Billing."
                ),
            }
        if "service control policy" in lowered or code == "AccessDeniedException":
            return 403, {
                "code": "AWS_SCP_DENIED",
                "error": f"{code}: {msg}",
                "hint": (
                    "Blocked by the new AWS experience managed SCP or permissions. Check whether "
                    "the service requires the Paid Plan in AWS Settings > Billing."
                ),
            }
        return 502, {"code": code, "error": f"{code}: {msg}"}
    if isinstance(err, PermissionError):
        return 503, {"code": "GEMINI_API_KEY_MISSING", "error": str(err)}
    return 500, {"code": "INTERNAL_ERROR", "error": str(err)}


def _build_model():
    """Return the configured Strands model (bedrock or gemini)."""
    if MODEL_PROVIDER == "gemini":
        if not GEMINI_API_KEY:
            raise PermissionError(
                "GEMINI_API_KEY is not set. Add it to backend/.env or Lambda environment variables."
            )
        from strands.models.gemini import GeminiModel

        return GeminiModel(
            client_args={"api_key": GEMINI_API_KEY},
            model_id=GEMINI_MODEL_ID,
            params={"max_output_tokens": 2048, "temperature": 0.2},
        )
    if MODEL_PROVIDER == "bedrock":
        return BedrockModel(
            boto_session=session,
            boto_client_config=BOTO_CONFIG,
            model_id=BEDROCK_MODEL_ID,
            max_tokens=2048,
            temperature=0.2,
        )
    raise ValueError(f"Unsupported MODEL_PROVIDER '{MODEL_PROVIDER}'. Use 'bedrock' or 'gemini'.")


def extract_recipe_with_agent(
    transcript: str,
    s3_key: str | None = None,
    transcribe_job: str | None = None,
    dish_hint: str | None = None,
) -> dict:
    """Invoke a Strands Agent (Bedrock or Gemini) and persist the recipe in DynamoDB."""
    agent = Agent(
        model=_build_model(),
        system_prompt=SYSTEM_PROMPT,
        callback_handler=None,
    )

    hint_line = f"Dish hint: {dish_hint}\n" if dish_hint else ""
    prompt = f"{hint_line}Hinglish transcript:\n{transcript}\n\nReturn ONLY the JSON object."

    last_error = None
    parsed = None
    for attempt in range(2):
        response = agent(prompt)
        raw_text = str(response)
        try:
            parsed = _parse_recipe_json(raw_text)
            break
        except (json.JSONDecodeError, ValueError) as exc:
            last_error = exc
            logger.warning("Attempt %d returned malformed JSON: %s", attempt + 1, exc)
            prompt = (
                f"Your previous response was not valid JSON ({exc}). "
                "Output ONLY a single valid JSON object matching the exact schema, "
                "with no markdown fences or extra text.\n\n"
                f"Hinglish transcript:\n{transcript}"
            )

    if parsed is None:
        raise ValueError(f"Model did not return valid JSON after retry: {last_error}")

    recipe = _normalize_recipe(
        parsed=parsed,
        transcript=transcript,
        s3_key=s3_key,
        transcribe_job=transcribe_job,
    )
    recipes_table.put_item(Item=recipe)
    return recipe


def _start_and_poll_transcription(s3_key: str, media_format: str) -> tuple[str, str, str]:
    """Start Amazon Transcribe job (multi-language hi-IN/en-IN, fallback hi-IN) and poll."""
    job_name = f"andaaz-se-{uuid.uuid4().hex[:12]}"
    media_uri = f"s3://{S3_BUCKET}/{s3_key}"
    common_kwargs = {
        "TranscriptionJobName": job_name,
        "Media": {"MediaFileUri": media_uri},
        "MediaFormat": media_format,
    }

    language_mode = "multi:hi-IN,en-IN"
    try:
        transcribe_client.start_transcription_job(
            **common_kwargs,
            IdentifyMultipleLanguages=True,
            LanguageOptions=["hi-IN", "en-IN"],
        )
    except transcribe_client.exceptions.BadRequestException as exc:
        logger.warning("Multi-language Transcribe rejected (%s); falling back to hi-IN", exc)
        job_name = f"andaaz-se-{uuid.uuid4().hex[:12]}"
        common_kwargs["TranscriptionJobName"] = job_name
        language_mode = "single:hi-IN"
        transcribe_client.start_transcription_job(
            **common_kwargs,
            LanguageCode="hi-IN",
        )

    deadline = time.monotonic() + TRANSCRIBE_TIMEOUT_SECONDS
    while time.monotonic() < deadline:
        resp = transcribe_client.get_transcription_job(TranscriptionJobName=job_name)
        job = resp["TranscriptionJob"]
        status = job["TranscriptionJobStatus"]
        if status == "COMPLETED":
            transcript_uri = job["Transcript"]["TranscriptFileUri"]
            t_resp = requests.get(transcript_uri, timeout=20)
            t_resp.raise_for_status()
            transcripts = t_resp.json().get("results", {}).get("transcripts", [])
            transcript_text = transcripts[0].get("transcript", "").strip() if transcripts else ""
            detected = job.get("LanguageCode") or language_mode
            return job_name, transcript_text, detected
        if status == "FAILED":
            reason = job.get("FailureReason", "Unknown Transcribe failure")
            try:
                transcribe_client.delete_transcription_job(TranscriptionJobName=job_name)
            except ClientError:
                pass
            raise RuntimeError(f"Transcription job {job_name} failed: {reason}")
        time.sleep(TRANSCRIBE_POLL_INTERVAL_SECONDS)

    try:
        transcribe_client.delete_transcription_job(TranscriptionJobName=job_name)
    except ClientError:
        pass
    raise TimeoutError(f"Transcription job {job_name} timed out after {TRANSCRIBE_TIMEOUT_SECONDS}s")


@app.get("/api/health")
def health():
    checks = {
        "status": "ok",
        "region": AWS_REGION,
        "profile": AWS_PROFILE or "iam-role",
        "modelProvider": MODEL_PROVIDER,
        "modelId": ACTIVE_MODEL_ID,
        "model": ACTIVE_MODEL_ID,
        "bucket": S3_BUCKET,
        "table": DDB_TABLE,
    }
    try:
        ident = sts_client.get_caller_identity()
        checks["account"] = ident["Account"]
        checks["arn"] = ident["Arn"]
    except Exception as exc:
        status_code, payload = _classify_aws_error(exc)
        checks["status"] = "degraded"
        checks["identityError"] = payload
        return jsonify(checks), status_code

    try:
        s3_client.head_bucket(Bucket=S3_BUCKET)
        checks["s3"] = "ok"
    except ClientError as exc:
        checks["s3"] = exc.response.get("Error", {}).get("Code", "error")

    try:
        desc = recipes_table.meta.client.describe_table(TableName=DDB_TABLE)
        checks["dynamodb"] = desc["Table"]["TableStatus"]
    except ClientError as exc:
        checks["dynamodb"] = exc.response.get("Error", {}).get("Code", "error")

    return jsonify(checks)


@app.post("/api/upload")
def upload_audio():
    uploaded = request.files.get("file") or request.files.get("audio")
    if not uploaded or not uploaded.filename:
        return jsonify({"code": "INVALID_REQUEST", "error": "Missing audio file field 'file'."}), 400

    ext = Path(uploaded.filename).suffix.lstrip(".").lower()
    if ext not in ALLOWED_MEDIA_FORMATS:
        return (
            jsonify(
                {
                    "code": "UNSUPPORTED_FORMAT",
                    "error": f"Unsupported format '.{ext}'. Allowed: {', '.join(ALLOWED_MEDIA_FORMATS)}",
                }
            ),
            400,
        )

    s3_key = f"uploads/{uuid.uuid4().hex}.{ext}"
    content_type = uploaded.mimetype or mimetypes.guess_type(uploaded.filename)[0] or "application/octet-stream"
    try:
        s3_client.upload_fileobj(
            uploaded.stream,
            S3_BUCKET,
            s3_key,
            ExtraArgs={"ContentType": content_type},
        )
    except Exception as exc:
        status_code, payload = _classify_aws_error(exc)
        return jsonify(payload), status_code

    try:
        job_name, transcript, language_code = _start_and_poll_transcription(
            s3_key=s3_key,
            media_format=ALLOWED_MEDIA_FORMATS[ext],
        )
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "ClientError")
        msg = exc.response.get("Error", {}).get("Message", str(exc))
        if code == "AccessDeniedException" or "service control policy" in msg.lower():
            return (
                jsonify(
                    {
                        "code": "TRANSCRIBE_ACCESS_DENIED",
                        "error": f"{code}: {msg}",
                        "s3Key": s3_key,
                        "bucket": S3_BUCKET,
                        "hint": (
                            "Audio uploaded to S3 successfully. Amazon Transcribe requires the Paid Plan "
                            "in the new AWS experience (AWS Settings > Billing). You can paste or dictate "
                            "the Hinglish transcript directly meanwhile."
                        ),
                    }
                ),
                403,
            )
        status_code, payload = _classify_aws_error(exc)
        payload["s3Key"] = s3_key
        return jsonify(payload), status_code
    except TimeoutError as exc:
        return jsonify({"code": "TRANSCRIBE_TIMEOUT", "error": str(exc), "s3Key": s3_key}), 504
    except Exception as exc:
        return jsonify({"code": "TRANSCRIBE_FAILED", "error": str(exc), "s3Key": s3_key}), 502

    return jsonify(
        {
            "jobName": job_name,
            "s3Key": s3_key,
            "transcript": transcript,
            "languageCode": language_code,
        }
    )


@app.post("/api/extract")
def extract_recipe():
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        body = {}
    transcript = str(body.get("transcript") or "").strip()
    if not transcript:
        return jsonify({"code": "INVALID_REQUEST", "error": "Field 'transcript' is required."}), 400

    try:
        recipe = extract_recipe_with_agent(
            transcript=transcript,
            s3_key=body.get("s3Key") or None,
            transcribe_job=body.get("transcribeJob") or None,
            dish_hint=str(body.get("dishHint") or "").strip() or None,
        )
        return jsonify(_json_safe(recipe)), 201
    except Exception as exc:
        status_code, payload = _classify_aws_error(exc)
        return jsonify(payload), status_code


@app.post("/api/demo-extract")
def demo_extract():
    try:
        recipe = extract_recipe_with_agent(
            transcript=DEMO_TRANSCRIPT,
            s3_key=None,
            transcribe_job=None,
            dish_hint="Winter Gajar ka Halwa",
        )
        return jsonify(_json_safe(recipe)), 201
    except Exception as exc:
        status_code, payload = _classify_aws_error(exc)
        return jsonify(payload), status_code


@app.get("/api/recipes")
def list_recipes():
    try:
        items = []
        scan_kwargs = {}
        while True:
            resp = recipes_table.scan(**scan_kwargs)
            items.extend(resp.get("Items", []))
            last_key = resp.get("LastEvaluatedKey")
            if not last_key:
                break
            scan_kwargs["ExclusiveStartKey"] = last_key
        items.sort(key=lambda r: r.get("createdAt", ""), reverse=True)
        return jsonify({"recipes": _json_safe(items), "count": len(items)})
    except Exception as exc:
        status_code, payload = _classify_aws_error(exc)
        return jsonify(payload), status_code


@app.get("/api/recipes/<recipe_id>")
def get_recipe(recipe_id: str):
    try:
        item = recipes_table.get_item(Key={"recipeId": recipe_id}).get("Item")
        if not item:
            return jsonify({"code": "NOT_FOUND", "error": f"Recipe '{recipe_id}' not found."}), 404
        return jsonify(_json_safe(item))
    except Exception as exc:
        status_code, payload = _classify_aws_error(exc)
        return jsonify(payload), status_code


@app.patch("/api/recipes/<recipe_id>/confirm")
def confirm_ingredient(recipe_id: str):
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        body = {}
    ingredient_id = str(body.get("ingredientId") or "").strip()
    quantity = str(body.get("quantity") or "").strip()
    if not ingredient_id or not quantity:
        return (
            jsonify(
                {
                    "code": "INVALID_REQUEST",
                    "error": "Both 'ingredientId' and 'quantity' are required.",
                }
            ),
            400,
        )

    try:
        item = recipes_table.get_item(Key={"recipeId": recipe_id}).get("Item")
        if not item:
            return jsonify({"code": "NOT_FOUND", "error": f"Recipe '{recipe_id}' not found."}), 404

        ingredients = item.get("ingredients", [])
        found = False
        for ing in ingredients:
            if ing.get("id") == ingredient_id:
                ing["quantity"] = quantity
                ing["confirmed"] = True
                found = True
                break
        if not found:
            return (
                jsonify(
                    {
                        "code": "NOT_FOUND",
                        "error": f"Ingredient '{ingredient_id}' not found in recipe.",
                    }
                ),
                404,
            )

        updated_at = datetime.now(timezone.utc).isoformat()
        resp = recipes_table.update_item(
            Key={"recipeId": recipe_id},
            UpdateExpression="SET ingredients = :ings, updatedAt = :ts",
            ExpressionAttributeValues={":ings": ingredients, ":ts": updated_at},
            ReturnValues="ALL_NEW",
        )
        return jsonify(_json_safe(resp["Attributes"]))
    except Exception as exc:
        status_code, payload = _classify_aws_error(exc)
        return jsonify(payload), status_code


def main() -> int:
    app.run(host="127.0.0.1", port=FLASK_PORT, debug=False)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
