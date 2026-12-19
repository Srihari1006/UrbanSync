from pathlib import Path
import os

CV_ROOT = Path(__file__).resolve().parent
WEIGHTS_DIR = CV_ROOT / "weights"
DATASETS_DIR = CV_ROOT / "datasets"
RUNS_DIR = CV_ROOT / "runs"

# Separate domain-specific YOLOv8 weights (recommended) with optional fallback
ROAD_WEIGHTS_PATH = Path(os.getenv("ROAD_YOLO_WEIGHTS", str(WEIGHTS_DIR / "rdd2022_road_yolov8.pt")))
TRASH_WEIGHTS_PATH = Path(os.getenv("TRASH_YOLO_WEIGHTS", str(WEIGHTS_DIR / "click_trash_yolov8.pt")))
FALLBACK_YOLO_MODEL = os.getenv("FALLBACK_YOLO_MODEL", "yolov8n.pt")

DEFAULT_CONF_THRESHOLD = float(os.getenv("CV_CONF_THRESHOLD", "0.25"))
DEFAULT_IOU_THRESHOLD = float(os.getenv("CV_IOU_THRESHOLD", "0.45"))
MAX_IMAGE_SIDE = int(os.getenv("CV_MAX_IMAGE_SIDE", "1280"))

# Mapping RDD2022 classes to Urban Sync controlled categories
RDD2022_CLASS_MAP = {
    "d00": ("Road Damage", "Longitudinal crack"),
    "d01": ("Road Damage", "Longitudinal crack (joint)"),
    "d0w0": ("Road Damage", "Road crack"),
    "d10": ("Road Damage", "Transverse crack"),
    "d11": ("Road Damage", "Transverse crack (joint)"),
    "d20": ("Road Damage", "Alligator crack"),
    "d40": ("Road Damage", "Pothole"),
    "d43": ("Road Damage", "Crosswalk blur"),
    "d44": ("Road Damage", "White line blur"),
    "d50": ("Road Damage", "Manhole / surface defect"),
    "repair": ("Road Damage", "Repaired pavement"),
}

# Mapping CLICK Trash classes to Urban Sync controlled categories
TRASH_CLASS_MAP = {
    "trash": ("Garbage & Sanitation", "Trash / Litter"),
    "bottle cap": ("Garbage & Sanitation", "Bottle Cap"),
    "cardboard": ("Garbage & Sanitation", "Cardboard"),
    "crumbled paper": ("Garbage & Sanitation", "Crumbled Paper"),
    "match box": ("Garbage & Sanitation", "Match Box"),
    "metal can": ("Garbage & Sanitation", "Metal Can"),
    "others": ("Garbage & Sanitation", "Other Trash"),
    "paper cup": ("Garbage & Sanitation", "Paper Cup"),
    "paper pack": ("Garbage & Sanitation", "Paper Pack"),
    "plastic bag": ("Garbage & Sanitation", "Plastic Bag"),
    "plastic bottle": ("Garbage & Sanitation", "Plastic Bottle"),
    "plastic packet": ("Garbage & Sanitation", "Plastic Packet"),
    "silver foil": ("Garbage & Sanitation", "Silver Foil"),
    "slippers": ("Garbage & Sanitation", "Slippers"),
}
