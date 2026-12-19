import os
import sys
import tempfile
from pathlib import Path
from fastapi import FastAPI, File, Form, UploadFile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from detector import CivicVisionDetector

app = FastAPI(title="Urban Sync Computer Vision Service", version="1.0.0")
detector = CivicVisionDetector()


@app.get("/health")
def health():
    return {
        "status": "ok",
        "roadWeightsPresent": detector.road_weights.exists(),
        "trashWeightsPresent": detector.trash_weights.exists(),
        "fallbackModel": detector.fallback_model,
    }


@app.post("/detect")
async def detect_endpoint(
    file: UploadFile = File(...),
    target: str = Form(default="all"),
):
    suffix = Path(file.filename or "upload.jpg").suffix or ".jpg"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(await file.read())
        tmp_path = tmp.name

    try:
        return detector.detect(tmp_path, target=target)
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
