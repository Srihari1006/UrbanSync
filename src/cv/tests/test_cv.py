import sys
from pathlib import Path
import pytest
from PIL import Image
from fastapi.testclient import TestClient

CV_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(CV_DIR))

from config import DATASETS_DIR  # noqa: E402
from dataset_utils import validate_yolo_dataset_dir  # noqa: E402
from detector import CivicVisionDetector, map_label_to_civic_category  # noqa: E402
from preprocessing import InvalidImageError, load_and_preprocess_image  # noqa: E402
from server import app  # noqa: E402


# ── Helpers for Mocked YOLO Tests ──
class _MockScalar:
    def __init__(self, v):
        self._v = v

    def __float__(self):
        return float(self._v)

    def __int__(self):
        return int(self._v)


class _MockTensor1D:
    def __init__(self, vals):
        self._vals = vals

    def tolist(self):
        return list(self._vals)


class _MockBox:
    def __init__(self, cls_id, conf, xyxy):
        self.cls = [_MockScalar(cls_id)]
        self.conf = [_MockScalar(conf)]
        self.xyxy = [_MockTensor1D(xyxy)]


class _MockResult:
    def __init__(self, names, boxes):
        self.names = names
        self.boxes = boxes


class _MockYoloModel:
    def __init__(self, names, boxes):
        self._names = names
        self._boxes = boxes

    def predict(self, **kwargs):
        return [_MockResult(self._names, self._boxes)]


def test_dataset_validation_on_selective_rdd2022_sample():
    india_dir = DATASETS_DIR / "rdd2022_sample" / "India"
    if not (india_dir / "data.yaml").exists():
        pytest.skip("Selective RDD2022 India sample not present")

    info = validate_yolo_dataset_dir(india_dir)
    assert info["classes"][6] == "D40"
    assert info["trainImages"] >= 1
    assert info["trainLabels"] >= 1


def test_dataset_validation_missing_yaml(tmp_path):
    with pytest.raises(FileNotFoundError):
        validate_yolo_dataset_dir(tmp_path)


def test_image_preprocessing_resize_and_invalid(tmp_path):
    large_img = tmp_path / "large.png"
    Image.new("RGBA", (2400, 1200), color=(120, 80, 40, 255)).save(large_img)

    processed = load_and_preprocess_image(large_img, max_side=1280)
    assert processed.mode == "RGB"
    assert max(processed.size) == 1280
    assert processed.size == (1280, 640)

    bad_file = tmp_path / "corrupt.jpg"
    bad_file.write_bytes(b"not-a-valid-image")
    with pytest.raises(InvalidImageError):
        load_and_preprocess_image(bad_file)

    with pytest.raises(InvalidImageError):
        load_and_preprocess_image(tmp_path / "missing.jpg")


def test_label_mapping_for_rdd2022_and_click_trash():
    assert map_label_to_civic_category("D40") == ("Road Damage", "Pothole")
    assert map_label_to_civic_category("D20") == ("Road Damage", "Alligator crack")
    assert map_label_to_civic_category("trash") == ("Garbage & Sanitation", "Trash / Litter")
    assert map_label_to_civic_category("Plastic Bottle") == ("Garbage & Sanitation", "Plastic Bottle")


def test_mocked_multi_object_detection_and_sorting(tmp_path):
    img_path = tmp_path / "street.jpg"
    Image.new("RGB", (640, 480), color=(50, 50, 50)).save(img_path)

    road_weights = tmp_path / "rdd2022_road_yolov8.pt"
    road_weights.write_bytes(b"mock-weights")
    trash_weights = tmp_path / "click_trash_yolov8.pt"
    trash_weights.write_bytes(b"mock-weights")

    def fake_loader(source):
        if "rdd2022" in source:
            return _MockYoloModel(
                {0: "D00", 6: "D40"},
                [
                    _MockBox(0, 0.62, [10.0, 20.0, 120.0, 90.0]),
                    _MockBox(6, 0.91, [200.0, 220.0, 380.0, 340.0]),
                ],
            )
        return _MockYoloModel({0: "trash"}, [_MockBox(0, 0.77, [400.0, 300.0, 520.0, 420.0])])

    detector = CivicVisionDetector(
        road_weights=road_weights,
        trash_weights=trash_weights,
        model_loader=fake_loader,
    )
    res = detector.detect(img_path)

    assert res["success"] is True
    assert res["isCustomCivicModel"] is True
    assert res["needsHumanReview"] is False
    assert res["detectionCount"] == 3
    assert res["predictedCategory"] == "Road Damage"
    assert res["confidence"] == 0.91
    assert res["detections"][0]["displayLabel"] == "Pothole"
    assert res["detections"][0]["bbox"] == [200.0, 220.0, 380.0, 340.0]


def test_invalid_image_returns_structured_error(tmp_path):
    bad = tmp_path / "bad.png"
    bad.write_text("corrupted", encoding="utf-8")

    detector = CivicVisionDetector()
    res = detector.detect(bad)
    assert res["success"] is False
    assert res["needsHumanReview"] is True
    assert res["detectionCount"] == 0
    assert "Corrupted" in res["error"] or "unsupported" in res["error"].lower()


def test_real_yolov8_inference_on_downloaded_sample():
    """
    Runs REAL Ultralytics YOLOv8n inference (COCO fallback weights, NOT custom-trained
    civic weights) on the selectively downloaded RDD2022 India sample image.
    """
    sample_img = DATASETS_DIR / "rdd2022_sample" / "India" / "images" / "train" / "India_000000.jpg"
    if not sample_img.exists():
        pytest.skip("Sample RDD2022 image not present")

    detector = CivicVisionDetector()
    res = detector.detect(sample_img)

    assert res["success"] is True
    assert res["isCustomCivicModel"] is False
    assert res["needsHumanReview"] is True
    assert any("fallback:yolov8n.pt" in m for m in res["modelsUsed"])
    assert res["imageSize"]["width"] > 0


def test_fastapi_health_and_detect_endpoints(tmp_path):
    client = TestClient(app)
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    img_path = tmp_path / "api_test.jpg"
    Image.new("RGB", (320, 240), color=(100, 100, 100)).save(img_path)
    with img_path.open("rb") as f:
        resp = client.post("/detect", files={"file": ("api_test.jpg", f, "image/jpeg")})
    assert resp.status_code == 200
    assert resp.json()["success"] is True
