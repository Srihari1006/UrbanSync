from pathlib import Path
from typing import Any
from config import (
    DEFAULT_CONF_THRESHOLD,
    DEFAULT_IOU_THRESHOLD,
    FALLBACK_YOLO_MODEL,
    RDD2022_CLASS_MAP,
    ROAD_WEIGHTS_PATH,
    TRASH_CLASS_MAP,
    TRASH_WEIGHTS_PATH,
)
from preprocessing import InvalidImageError, load_and_preprocess_image


def map_label_to_civic_category(raw_label: str) -> tuple[str, str]:
    key = str(raw_label or "").strip().lower()
    if key in RDD2022_CLASS_MAP:
        return RDD2022_CLASS_MAP[key]
    if key in TRASH_CLASS_MAP:
        return TRASH_CLASS_MAP[key]
    return ("Other", raw_label)


class CivicVisionDetector:
    """
    Modular YOLOv8 detector supporting separate domain weights (road damage & trash)
    with graceful fallback when custom-trained weights are not yet present.
    """

    def __init__(
        self,
        road_weights: Path = ROAD_WEIGHTS_PATH,
        trash_weights: Path = TRASH_WEIGHTS_PATH,
        fallback_model: str = FALLBACK_YOLO_MODEL,
        conf_threshold: float = DEFAULT_CONF_THRESHOLD,
        iou_threshold: float = DEFAULT_IOU_THRESHOLD,
        model_loader: Any = None,
    ):
        self.road_weights = Path(road_weights)
        self.trash_weights = Path(trash_weights)
        self.fallback_model = fallback_model
        self.conf_threshold = conf_threshold
        self.iou_threshold = iou_threshold
        self._model_loader = model_loader
        self._models: dict[str, tuple[Any, str, bool]] = {}

    def _load_yolo(self, source: str):
        if self._model_loader is not None:
            return self._model_loader(source)
        from ultralytics import YOLO

        return YOLO(source)

    def get_models(self, target: str = "all") -> list[tuple[str, Any, str, bool]]:
        """
        Returns list of (domain_name, model_instance, model_source, is_custom_civic).
        """
        loaded = []

        if target in ("all", "road") and self.road_weights.exists():
            if "road" not in self._models:
                self._models["road"] = (
                    self._load_yolo(str(self.road_weights)),
                    f"custom:{self.road_weights.name}",
                    True,
                )
            loaded.append(("road", *self._models["road"]))

        if target in ("all", "trash") and self.trash_weights.exists():
            if "trash" not in self._models:
                self._models["trash"] = (
                    self._load_yolo(str(self.trash_weights)),
                    f"custom:{self.trash_weights.name}",
                    True,
                )
            loaded.append(("trash", *self._models["trash"]))

        if not loaded:
            if "fallback" not in self._models:
                self._models["fallback"] = (
                    self._load_yolo(self.fallback_model),
                    f"fallback:{self.fallback_model}",
                    False,
                )
            loaded.append(("fallback", *self._models["fallback"]))

        return loaded

    def detect(self, image_path: str | Path, target: str = "all") -> dict[str, Any]:
        """
        Runs YOLOv8 inference on an image and returns structured detections,
        confidence scores, bounding boxes, and civic category recommendation.
        """
        try:
            rgb_image = load_and_preprocess_image(image_path)
        except InvalidImageError as exc:
            return {
                "success": False,
                "error": str(exc),
                "imageSize": None,
                "predictedCategory": "Other",
                "confidence": 0.0,
                "needsHumanReview": True,
                "isCustomCivicModel": False,
                "modelsUsed": [],
                "detectionCount": 0,
                "detections": [],
            }

        try:
            models = self.get_models(target=target)
        except Exception as exc:
            return {
                "success": False,
                "error": f"Model loading failed: {exc}",
                "imageSize": {"width": rgb_image.width, "height": rgb_image.height},
                "predictedCategory": "Other",
                "confidence": 0.0,
                "needsHumanReview": True,
                "isCustomCivicModel": False,
                "modelsUsed": [],
                "detectionCount": 0,
                "detections": [],
            }

        detections = []
        models_used = []
        any_custom = False

        for domain, model, source, is_custom in models:
            models_used.append(source)
            if is_custom:
                any_custom = True

            try:
                results = model.predict(
                    source=rgb_image,
                    conf=self.conf_threshold,
                    iou=self.iou_threshold,
                    verbose=False,
                )
            except Exception as exc:
                return {
                    "success": False,
                    "error": f"Inference failed on {source}: {exc}",
                    "imageSize": {"width": rgb_image.width, "height": rgb_image.height},
                    "predictedCategory": "Other",
                    "confidence": 0.0,
                    "needsHumanReview": True,
                    "isCustomCivicModel": any_custom,
                    "modelsUsed": models_used,
                    "detectionCount": 0,
                    "detections": [],
                }

            for r in results:
                names = r.names or {}
                for box in r.boxes:
                    cls_id = int(box.cls[0])
                    conf = round(float(box.conf[0]), 4)
                    raw_label = str(names.get(cls_id, f"class_{cls_id}"))
                    civic_cat, display_label = map_label_to_civic_category(raw_label)
                    xyxy = [round(float(v), 2) for v in box.xyxy[0].tolist()]
                    detections.append(
                        {
                            "label": raw_label,
                            "displayLabel": display_label,
                            "civicCategory": civic_cat,
                            "confidence": conf,
                            "bbox": xyxy,  # [x1, y1, x2, y2] in preprocessed pixel space
                            "modelSource": source,
                            "domain": domain,
                        }
                    )

        detections.sort(key=lambda d: d["confidence"], reverse=True)
        top = detections[0] if detections else None
        top_cat = top["civicCategory"] if top else "Other"
        top_conf = top["confidence"] if top else 0.0

        return {
            "success": True,
            "imageSize": {"width": rgb_image.width, "height": rgb_image.height},
            "predictedCategory": top_cat,
            "confidence": top_conf,
            "needsHumanReview": (not any_custom) or (top is None) or (top_conf < 0.45),
            "isCustomCivicModel": any_custom,
            "modelsUsed": models_used,
            "detectionCount": len(detections),
            "detections": detections,
        }
