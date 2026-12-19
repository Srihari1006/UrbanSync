# Urban Sync — Computer Vision Module & Dataset Report

This document covers the computer vision module implemented in `C:\Users\SRIHARI\UrbanSync2\src\cv\`, including selective Hugging Face dataset inspection, model selection, inference pipeline, backend integration contract, and test results.

---

## 1. Dataset Inspection Results

Both planned vision datasets were inspected directly on Hugging Face (`huggingface_hub`), and metadata/samples were downloaded **selectively** into `src/cv/datasets/` (excluded from Git via `.gitignore`).

### A. RDD2022 YOLO (`ashmeera/rdd2022-yolo`)
- **Total Files in Repo:** `67,180` files across 6 country folders: `China_Drone`, `China_MotorBike`, `Czech`, `India`, `Japan`, `Norway`.
- **Format:** Ultralytics YOLO object detection (`<Region>/data.yaml`, `<Region>/images/{train,val,test}`, `<Region>/labels/{train,val}`).
- **Verified `India/data.yaml` Classes (10):**
  - `0: D00` (Longitudinal crack), `1: D01` (Longitudinal crack - construction joint), `2: D0w0`, `3: D10` (Transverse crack), `4: D11`, `5: D20` (Alligator crack), `6: D40` (Pothole / rutting / bump), `7: D43` (Crosswalk blur), `8: D44` (White line blur), `9: D50` (Manhole / surface defect).
- **Pretrained Weights:** None included in the dataset repo; requires training YOLOv8 on the YOLO labels.
- **Suitability for YOLOv8:** **Directly suitable** for road damage & pothole detection (`India/` split contains 3,187 `D40` pothole boxes, 2,021 `D20` alligator cracks, 1,555 `D00` longitudinal cracks).

### B. CLICK Trash (`manjt/click_trash_dataset`)
- **Repo Contents:** `.gitattributes`, `README.md` (`11,513 B`), and `data.zip` (**`5,313.78 MB` / 5.31 GB**). *Note: Full `data.zip` was intentionally not downloaded due to its 5.3 GB size; metadata and schema were verified from `README.md`.*
- **Format & Structure (per `README.md`):** 1,126 outdoor photos (predominantly `3072x3072 px`; 901 train / 113 val / 112 test) with 2,213 SAM 3 + Label Studio verified annotations in **both YOLO boxes and COCO polygons**:
  - `single class/` — 1 class (`0: trash`), `data.yaml` with `train: ../images/train`.
  - `multi class/` — 13 material classes (`Bottle Cap`, `Cardboard`, `Crumbled Paper`, `Match Box`, `Metal Can`, `Others`, `Paper Cup`, `Paper Pack`, `Plastic Bag`, `Plastic Bottle`, `Plastic Packet`, `Silver Foil`, `Slippers`).
- **Pretrained Weights:** None included.
- **Suitability for YOLOv8:** **Directly suitable** (prefer `single class/` `trash` for Urban Sync's `Garbage & Sanitation` category, avoiding the long-tail imbalance of the 13-class split).

### C. LeakDB (`KIOSCoE/LeakDB`)
- Confirmed not an image dataset (hydraulic pipe flow/pressure time-series). Excluded from computer vision.

---

## 2. Dataset Licenses & Limitations

| Dataset | License | Key Limitations |
|---|---|---|
| `ashmeera/rdd2022-yolo` | `cc-by-sa-4.0` | ShareAlike license requires attribution & derivative sharing if redistributed. Dashcam/UAV viewpoints may differ from close-up citizen phone photos; `D43`/`D44` (line blur) are less urgent than `D40` potholes. |
| `manjt/click_trash_dataset` | `mit` | `data.zip` is 5.31 GB; multi-class split has severe class imbalance (`Plastic Packet`: 1,112 vs `Match Box`: 1). Outdoor litter on soil/grass may differ from overflowing municipal bins. |

---

## 3. Model Selection & Reasoning

- **Architecture:** **Ultralytics YOLOv8** (`yolov8n.pt` base for fast CPU/GPU training and low-latency inference).
- **Separate Models vs. Single Unified Model:** **Two separate domain models (`rdd2022_road_yolov8.pt` and `click_trash_yolov8.pt`)** are recommended over one merged model because:
  1. RDD2022 and CLICK Trash have disjoint backgrounds and label spaces (car-mounted road scenes vs. close-up ground litter).
  2. Separate weights allow independent retraining/swapping without label-collision or catastrophic forgetting.
  3. `CivicVisionDetector` in `detector.py` runs whichever custom weights exist (`target="all" | "road" | "trash"`) and falls back to `yolov8n.pt` with `needsHumanReview: true` when custom weights are absent.

---

## 4. Training Approach & Status

- **Training Status:** **Pipeline implemented, model training NOT yet executed.** No custom `.pt` weights (`rdd2022_road_yolov8.pt` or `click_trash_yolov8.pt`) have been trained yet because full dataset downloads (67k RDD2022 files / 5.3 GB CLICK Trash zip) and multi-epoch training were outside this turn's scope.
- **Reproducible Pipeline (`src/cv/train.py`):**
  - `train_yolo_model()` trains YOLOv8 from `yolov8n.pt` on a target `data.yaml` and exports `best.pt` to `src/cv/weights/`.

---

## 5. Folder Structure

```text
src/cv/
├── config.py               # Paths, thresholds, RDD2022 & CLICK Trash -> Urban Sync category maps
├── preprocessing.py        # Image validation, EXIF transpose, RGB conversion, max-side resize
├── detector.py             # CivicVisionDetector (multi-object, bbox, confidence, fallback handling)
├── dataset_utils.py        # Selective HF download & YOLO dataset validation
├── train.py                # Reproducible YOLOv8 training CLI
├── cli.py                  # CLI inference entrypoint
├── server.py               # FastAPI microservice (/health, /detect)
├── requirements.txt        # Python dependencies
├── datasets/               # Git-ignored selective dataset samples
├── weights/                # Git-ignored trained .pt weights
└── tests/
    └── test_cv.py          # 8 pytest tests (unit, mocked civic detections, real YOLOv8n inference)
```

`.gitignore` was updated to exclude `src/cv/datasets/`, `src/cv/weights/`, `src/cv/runs/`, `*.pt`, `*.onnx`, `*.zip`, `__pycache__/`, and `.venv/`.

---

## 6. Installation Instructions

```powershell
cd C:\Users\SRIHARI\UrbanSync2\src\cv
pip install -r requirements.txt
```

---

## 7. Inference Instructions

### CLI Inference
```powershell
cd C:\Users\SRIHARI\UrbanSync2\src\cv
python cli.py --image datasets/rdd2022_sample/India/images/train/India_000000.jpg --target all --conf 0.25
```

### FastAPI Microservice
```powershell
cd C:\Users\SRIHARI\UrbanSync2\src\cv
uvicorn server:app --host 0.0.0.0 --port 8000
```

### Training (Once Full Region/Dataset is Downloaded)
```powershell
python train.py --task road --data datasets/rdd2022_sample/India/data.yaml --epochs 25 --device cpu
python train.py --task trash --data "datasets/click_trash/single class/data.yaml" --epochs 25 --device cpu
```

---

## 8. Sample Outputs

Actual CLI output captured from running `python cli.py --image datasets/rdd2022_sample/India/images/train/India_000000.jpg` using `fallback:yolov8n.pt`:

```json
{
  "success": true,
  "imageSize": { "width": 720, "height": 720 },
  "predictedCategory": "Other",
  "confidence": 0.818,
  "needsHumanReview": true,
  "isCustomCivicModel": false,
  "modelsUsed": ["fallback:yolov8n.pt"],
  "detectionCount": 3,
  "detections": [
    {
      "label": "motorcycle",
      "displayLabel": "motorcycle",
      "civicCategory": "Other",
      "confidence": 0.818,
      "bbox": [552.01, 415.7, 667.26, 587.42],
      "modelSource": "fallback:yolov8n.pt",
      "domain": "fallback"
    }
  ]
}
```

---

## 9. Backend Integration Interface

- **HTTP Endpoint (`POST /detect` on `src/cv/server.py`):** Accepts `multipart/form-data` (`file`, optional `target=all|road|trash`) and returns the JSON object above (`predictedCategory`, `confidence`, `needsHumanReview`, `isCustomCivicModel`, `detectionCount`, `detections[]`).
- **Integration with Node.js Backend (`complaintService.js` + `geminiService.js`):**
  - When a citizen submits photos, the Express backend can optionally POST the primary photo to `http://localhost:8000/detect` and pass `predictedCategory` / `detections` as a hint to `classifyComplaint()` in `geminiService.js`.
  - If the CV service is offline or `isCustomCivicModel` is `false`, `classifyComplaint()` continues working independently with zero disruption.

---

## 10. Known Limitations & Next Steps

1. **Custom Weights Not Yet Trained:** Inference currently uses COCO `yolov8n.pt` fallback (`needsHumanReview: true`). Train `rdd2022_road_yolov8.pt` (e.g. on `India/` split) and `click_trash_yolov8.pt` (on `single class/`) on a GPU machine and place them in `src/cv/weights/`.
2. **Coverage:** RDD2022 and CLICK Trash cover `Road Damage` and `Garbage & Sanitation`. Other categories (`Water Leakage`, `Streetlight & Electrical`, etc.) should continue relying on `geminiService.js` multimodal classification.
3. **Test Verification:** `pytest -v tests/test_cv.py` passed **8/8 tests** (`74.59s`), clearly separating mocked multi-object civic detections from real `yolov8n.pt` inference on `India_000000.jpg`.


---

## 11. Gemini Vision Prototype (Agent 5.2)

To provide an immediate, dataset-free hackathon vision prototype across all civic categories (potholes, garbage/overflowing bins, water leakage, blocked drains, damaged infrastructure) **without** training custom YOLO weights, Gemini multimodal vision has been integrated into the Express backend.

### Prototype Architecture

```mermaid
flowchart LR
    UI["Frontend (Submit.jsx)"] -->|"multipart/form-data (image)"| Endpoint["POST /ai/analyze-image<br/>(Multer memoryStorage, 5 MB limit)"]
    Endpoint --> Validate["validateImageBuffer()<br/>(MIME + Magic-Byte Check)"]
    Validate --> Gemini["analyzeCivicImage()<br/>(@google/genai inlineData, no PII)"]
    Gemini -->|"Structured JSON"| UI
    YOLO["Optional: src/cv/ YOLOv8n<br/>(Generic COCO Object Detector)"] -.->|"Supplementary only"| Endpoint
```

### Detection Tiers (Clearly Distinguished)
1. **Generic Object Detection (`src/cv/` with `yolov8n.pt`):** Detects 80 COCO classes (`motorcycle`, `person`, `truck`, etc.). **Does not** detect potholes or municipal garbage specifically; always sets `isCustomCivicModel: false` and `needsHumanReview: true`.
2. **Gemini Vision Civic Classification (`POST /ai/analyze-image`):** Primary hackathon vision analyzer. Evaluates whether a photo shows a real civic issue, extracts `visualEvidence`, maps to Urban Sync controlled categories/departments, and sets `needsHumanReview: true` whenever `confidence < 0.60` or the image is ambiguous.
3. **Custom-Trained Civic Detection (`src/cv/train.py`):** Future production path using `rdd2022_road_yolov8.pt` and `click_trash_yolov8.pt` for local bounding-box detection.

### API Documentation (`POST /ai/analyze-image`)
- **URL:** `POST /ai/analyze-image` (Express backend `:5000`)
- **Request:** `multipart/form-data` with field `image` (`image/jpeg`, `image/png`, or `image/webp`, max `5 MB`, stored in RAM only — never saved to disk). Also accepts JSON `{ "imageBase64": "data:image/jpeg;base64,..." }`.
- **Privacy:** Only the image bytes and municipal inspection prompt are sent to Gemini (zero citizen PII). `GEMINI_API_KEY` stays strictly server-side.

#### Sample Response (Civic Issue — Mocked Pothole)
```json
{
  "isCivicIssue": true,
  "issueDetected": "Road Pothole",
  "category": "Road Damage",
  "description": "Deep pothole in asphalt road posing hazard to two-wheelers.",
  "recommendedDepartment": "Roads & Infrastructure Dept",
  "priority": "high",
  "confidence": 0.93,
  "visualEvidence": ["Cracked asphalt", "Deep depression in carriageway"],
  "needsHumanReview": false,
  "source": "gemini_vision"
}
```

#### Sample Live Response (Verified with `gemini-3.5-flash-lite` on `India_000000.jpg`)
```json
{
  "isCivicIssue": false,
  "issueDetected": "Normal Road",
  "category": "Other",
  "description": "The image shows a standard asphalt road with normal traffic and utility poles, showing no visible civic infrastructure problems.",
  "recommendedDepartment": "General Public Services Dept",
  "priority": "low",
  "confidence": 0.95,
  "visualEvidence": [
    "asphalt road surface in good condition",
    "motorcycle rider traveling safely",
    "utility poles and trees along the roadside"
  ],
  "needsHumanReview": false,
  "source": "gemini_vision"
}
```

### Frontend Integration Instructions (For Future Frontend Agent)
1. When a citizen selects a photo in `Submit.jsx`, send `FormData` (`formData.append('image', file)`) to `POST ${VITE_API_URL}/ai/analyze-image`.
2. If `isCivicIssue === true` and `needsHumanReview === false`, pre-fill the category pill, priority, and suggested description; show `visualEvidence` chips.
3. If `isCivicIssue === false` or `needsHumanReview === true`, display a non-blocking warning (e.g., *"AI could not confirm a civic issue from this photo; you may still submit for manual review"*).

### Test Results (`geminiVision.test.js` + Full Suite)
- **Node Test Suite (`node --test tests/geminiService.test.js tests/geminiVision.test.js tests/backend.integration.test.js`):** **32/32 passed, 0 failed** (`4.29s`), including all 8 vision tests (pothole, garbage pile, water leakage, blocked drain, normal road, unrelated image, low-confidence human review, and `POST /ai/analyze-image` invalid/missing/unsupported image validation).
- **Live Gemini Vision Verification:** Executed directly against `gemini-3.5-flash-lite` with the configured `GEMINI_API_KEY` on `India_000000.jpg`, returning `"isCivicIssue": false` (`"Normal Road"`, confidence `0.95`).

### Cost, API-Key & Known Limitations
- **Model ID Requirement:** Google Gemini API returned `404 NOT_FOUND` for `gemini-2.5-flash` on this key; `DEFAULT_MODEL` has been updated to `gemini-3.5-flash-lite`. Ensure `GEMINI_MODEL=gemini-3.5-flash-lite` is set in `src/backend/.env` if `GEMINI_MODEL` is defined there.
- **Cost & Quotas:** Each `analyzeCivicImage` call consumes ~1 image input + ~350 prompt tokens on Gemini Flash-Lite. Free-tier rate limits (`429`) are handled with exponential backoff retries (`generateWithRetry`) and safe uncertain fallbacks (`needsHumanReview: true`).
- **No Bounding Boxes from Gemini Vision:** Gemini Vision returns semantic classification and `visualEvidence` strings; pixel-level bounding boxes still require `src/cv/` YOLO weights.
