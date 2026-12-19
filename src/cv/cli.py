import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from detector import CivicVisionDetector


def main():
    parser = argparse.ArgumentParser(description="Urban Sync CV CLI Inference")
    parser.add_argument("--image", required=True, help="Path to input image")
    parser.add_argument("--target", choices=["all", "road", "trash"], default="all")
    parser.add_argument("--conf", type=float, default=0.25)
    args = parser.parse_args()

    detector = CivicVisionDetector(conf_threshold=args.conf)
    result = detector.detect(args.image, target=args.target)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
