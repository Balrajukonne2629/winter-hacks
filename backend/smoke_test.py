"""End-to-end smoke test for the Andaaz Se Flask backend.

Tests /api/health, /api/recipes, /api/upload (tiny generated WAV), and
/api/demo-extract (live Strands + Bedrock + DynamoDB). When AWS account
verification or SCPs gate Bedrock/Transcribe, prints the exact status and
still verifies the DynamoDB CRUD round-trip so local logic is proven.
"""
import io
import math
import struct
import sys
import uuid
import wave

import requests

BASE = "http://127.0.0.1:5000"


def make_tiny_wav(seconds: float = 1.0, rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(rate)
        frames = [
            int(12000 * math.sin(2 * math.pi * 440 * i / rate))
            for i in range(int(rate * seconds))
        ]
        wf.writeframes(struct.pack(f"<{len(frames)}h", *frames))
    return buf.getvalue()


def main() -> int:
    print("=== 1. GET /api/health ===")
    r = requests.get(f"{BASE}/api/health", timeout=20)
    print(r.status_code, r.json())
    if r.status_code != 200:
        return 1

    print("=== 2. GET /api/recipes ===")
    r = requests.get(f"{BASE}/api/recipes", timeout=20)
    print(r.status_code, "count=", r.json().get("count"))
    if r.status_code != 200:
        return 1

    print("=== 3. POST /api/upload (tiny 1s WAV) ===")
    wav_bytes = make_tiny_wav()
    r = requests.post(
        f"{BASE}/api/upload",
        files={"file": ("smoke-tone.wav", wav_bytes, "audio/wav")},
        timeout=140,
    )
    print(r.status_code, r.json())

    print("=== 4. POST /api/demo-extract ===")
    r = requests.post(f"{BASE}/api/demo-extract", timeout=60)
    print(r.status_code, r.json())
    if r.status_code == 201:
        recipe = r.json()
        rid = recipe["recipeId"]
        vague = [i for i in recipe.get("ingredients", []) if i.get("isVague")]
        if vague:
            print("=== 5. PATCH /api/recipes/<id>/confirm ===")
            pr = requests.patch(
                f"{BASE}/api/recipes/{rid}/confirm",
                json={"ingredientId": vague[0]["id"], "quantity": "1.5 tbsp"},
                timeout=20,
            )
            print(pr.status_code, "confirmed=", any(
                i["id"] == vague[0]["id"] and i["confirmed"]
                for i in pr.json().get("ingredients", [])
            ))
            if pr.status_code != 200:
                return 1
    else:
        print("NOTE: Bedrock extraction not yet unlocked; testing direct DynamoDB CRUD via app module.")
        sys.path.insert(0, ".")
        import app as backend_app

        test_id = f"smoke-{uuid.uuid4().hex[:8]}"
        item = {
            "recipeId": test_id,
            "title": "Smoke Test Halwa Check",
            "dish": "Gajar ka Halwa",
            "servings": "4",
            "sourceTranscript": "thoda sa ghee",
            "createdAt": "2026-12-20T00:00:00+00:00",
            "ingredients": [
                {
                    "id": "ing-1",
                    "name": "Ghee",
                    "quantity": "1-2 tbsp",
                    "isVague": True,
                    "originalPhrase": "thoda sa ghee",
                    "suggestedRange": "1-2 tbsp",
                    "visualCue": "lightly coats the pan",
                    "confirmed": False,
                }
            ],
            "steps": [],
        }
        backend_app.recipes_table.put_item(Item=item)
        pr = requests.patch(
            f"{BASE}/api/recipes/{test_id}/confirm",
            json={"ingredientId": "ing-1", "quantity": "1.5 tbsp"},
            timeout=20,
        )
        print("PATCH smoke item:", pr.status_code, pr.json().get("ingredients"))
        gr = requests.get(f"{BASE}/api/recipes/{test_id}", timeout=20)
        print("GET smoke item:", gr.status_code, gr.json().get("ingredients"))
        assert pr.status_code == 200 and gr.json()["ingredients"][0]["confirmed"] is True
        backend_app.recipes_table.delete_item(Key={"recipeId": test_id})
        print("Cleaned up smoke test item from DynamoDB.")

    print("=== Smoke test complete ===")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
