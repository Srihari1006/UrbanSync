from pathlib import Path
from PIL import Image, ImageOps, UnidentifiedImageError
from config import MAX_IMAGE_SIDE


class InvalidImageError(ValueError):
    """Raised when an image file is missing, unreadable, or corrupted."""


def load_and_preprocess_image(image_path: str | Path, max_side: int = MAX_IMAGE_SIDE) -> Image.Image:
    """
    Validates, EXIF-orients, converts to RGB, and resizes an image if larger than max_side.
    """
    path = Path(image_path)
    if not path.exists() or not path.is_file():
        raise InvalidImageError(f"Image file not found: {path}")

    try:
        with Image.open(path) as img:
            img.verify()
        with Image.open(path) as img:
            oriented = ImageOps.exif_transpose(img)
            rgb = oriented.convert("RGB")
            w, h = rgb.size
            if w <= 0 or h <= 0:
                raise InvalidImageError("Image has zero width or height.")
            if max(w, h) > max_side:
                scale = max_side / float(max(w, h))
                rgb = rgb.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.Resampling.LANCZOS)
            return rgb
    except InvalidImageError:
        raise
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise InvalidImageError(f"Corrupted or unsupported image '{path.name}': {exc}") from exc
