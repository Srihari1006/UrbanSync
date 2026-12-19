import argparse
from pathlib import Path
from config import DATASETS_DIR, RUNS_DIR, WEIGHTS_DIR


def train_yolo_model(
    data_yaml: Path,
    output_weight_path: Path,
    base_model: str = "yolov8n.pt",
    epochs: int = 25,
    imgsz: int = 640,
    batch: int = 16,
    device: str = "cpu",
):
    from ultralytics import YOLO

    if not Path(data_yaml).exists():
        raise FileNotFoundError(f"Dataset YAML not found: {data_yaml}")

    WEIGHTS_DIR.mkdir(parents=True, exist_ok=True)
    model = YOLO(base_model)
    results = model.train(
        data=str(data_yaml),
        epochs=epochs,
        imgsz=imgsz,
        batch=batch,
        device=device,
        project=str(RUNS_DIR),
        name=output_weight_path.stem,
        exist_ok=True,
    )

    best_pt = Path(results.save_dir) / "weights" / "best.pt"
    if best_pt.exists():
        output_weight_path.write_bytes(best_pt.read_bytes())
    return {"saveDir": str(results.save_dir), "exportedWeights": str(output_weight_path)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Train Urban Sync YOLOv8 civic detectors")
    parser.add_argument("--task", choices=["road", "trash"], required=True)
    parser.add_argument("--data", type=str, default=None, help="Path to data.yaml")
    parser.add_argument("--epochs", type=int, default=25)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--device", type=str, default="cpu")
    args = parser.parse_args()

    default_yaml = (
        DATASETS_DIR / "rdd2022_sample" / "India" / "data.yaml"
        if args.task == "road"
        else DATASETS_DIR / "click_trash" / "single class" / "data.yaml"
    )
    out_name = "rdd2022_road_yolov8.pt" if args.task == "road" else "click_trash_yolov8.pt"

    info = train_yolo_model(
        data_yaml=Path(args.data or default_yaml),
        output_weight_path=WEIGHTS_DIR / out_name,
        epochs=args.epochs,
        imgsz=args.imgsz,
        device=args.device,
    )
    print("Training complete:", info)
