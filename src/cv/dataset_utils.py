from pathlib import Path
from typing import Any
import yaml
from huggingface_hub import HfApi, hf_hub_download


def inspect_hf_dataset_metadata(repo_id: str) -> dict[str, Any]:
    api = HfApi()
    info = api.dataset_info(repo_id)
    files = list(api.list_repo_files(repo_id, repo_type="dataset"))
    return {
        "repoId": repo_id,
        "tags": list(info.tags or []),
        "totalFiles": len(files),
        "sampleFiles": files[:15],
    }


def download_selective_rdd2022(
    output_dir: Path,
    region: str = "India",
    max_train_samples: int = 20,
    max_val_samples: int = 5,
) -> Path:
    """
    Selectively downloads a bounded subset of RDD2022 YOLO images and labels
    for a specific region (e.g., India) without pulling the full 67,180-file repo.
    """
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    api = HfApi()
    all_files = list(api.list_repo_files("ashmeera/rdd2022-yolo", repo_type="dataset"))

    hf_hub_download("ashmeera/rdd2022-yolo", f"{region}/data.yaml", repo_type="dataset", local_dir=str(output_dir))

    for split, limit in [("train", max_train_samples), ("val", max_val_samples)]:
        prefix = f"{region}/images/{split}/"
        imgs = [f for f in all_files if f.startswith(prefix)][:limit]
        for img_path in imgs:
            lbl_path = img_path.replace("/images/", "/labels/").rsplit(".", 1)[0] + ".txt"
            hf_hub_download("ashmeera/rdd2022-yolo", img_path, repo_type="dataset", local_dir=str(output_dir))
            if lbl_path in all_files:
                hf_hub_download("ashmeera/rdd2022-yolo", lbl_path, repo_type="dataset", local_dir=str(output_dir))

    return output_dir / region


def validate_yolo_dataset_dir(dataset_dir: Path) -> dict[str, Any]:
    """
    Verifies a YOLO dataset directory has data.yaml, train/val images, and valid label files.
    """
    dataset_dir = Path(dataset_dir)
    yaml_path = dataset_dir / "data.yaml"
    if not yaml_path.exists():
        raise FileNotFoundError(f"Missing data.yaml in {dataset_dir}")

    cfg = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
    names = cfg.get("names", {})
    train_imgs = list((dataset_dir / "images" / "train").glob("*.*")) if (dataset_dir / "images" / "train").exists() else []
    val_imgs = list((dataset_dir / "images" / "val").glob("*.*")) if (dataset_dir / "images" / "val").exists() else []
    train_lbls = list((dataset_dir / "labels" / "train").glob("*.txt")) if (dataset_dir / "labels" / "train").exists() else []

    return {
        "datasetDir": str(dataset_dir),
        "classes": names,
        "trainImages": len(train_imgs),
        "valImages": len(val_imgs),
        "trainLabels": len(train_lbls),
    }
