import argparse
import json
import platform
import time
from pathlib import Path

import torch
import yaml
from ultralytics import YOLO


def parse_condition(value: str) -> tuple[str, Path]:
    name, separator, dataset = value.partition("=")
    if not separator or not name.strip() or not dataset.strip():
        raise argparse.ArgumentTypeError("Conditions must use NAME=DATASET_YAML.")
    return name.strip(), Path(dataset.strip())


def evaluate_condition(model: YOLO, name: str, dataset: Path, args) -> dict:
    if not dataset.is_file():
        raise FileNotFoundError(f"Dataset YAML not found for condition '{name}': {dataset}")
    dataset_config = yaml.safe_load(dataset.read_text(encoding="utf-8"))
    if not isinstance(dataset_config, dict) or not dataset_config.get("test"):
        raise ValueError(f"Dataset YAML must define a separate test split: {dataset}")

    metrics = model.val(
        data=str(dataset),
        split="test",
        imgsz=args.image_size,
        device=args.device,
        plots=False,
        verbose=False,
    )
    confusion = getattr(getattr(metrics, "confusion_matrix", None), "matrix", None)
    return {
        "condition": name,
        "dataset_yaml": str(dataset.resolve()),
        "metrics": {key: float(value) for key, value in metrics.results_dict.items()},
        "speed_ms_per_image": {
            key: float(value) for key, value in metrics.speed.items()
        },
        "confusion_matrix": confusion.tolist() if confusion is not None else None,
    }


def benchmark_images(model: YOLO, image_directory: Path, args) -> dict:
    if not image_directory.is_dir():
        raise FileNotFoundError(f"Image benchmark directory not found: {image_directory}")

    count = 0
    start = time.perf_counter()
    for _ in model.predict(
        source=str(image_directory),
        imgsz=args.image_size,
        device=args.device,
        stream=True,
        verbose=False,
    ):
        count += 1
    elapsed = time.perf_counter() - start
    return {
        "directory": str(image_directory.resolve()),
        "images_processed": count,
        "wall_time_seconds": round(elapsed, 4),
        "average_wall_time_ms_per_image": round(elapsed * 1000 / count, 3) if count else None,
        "images_per_second": round(count / elapsed, 3) if elapsed else None,
        "note": "End-to-end stream timing; includes decoding and runtime overhead.",
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Evaluate an Ultralytics checkpoint on labeled test dataset YAML files."
    )
    parser.add_argument("--model", type=Path, default=Path("best.pt"))
    parser.add_argument("--data", type=Path, help="Primary dataset YAML with a test split.")
    parser.add_argument(
        "--condition",
        action="append",
        type=parse_condition,
        default=[],
        metavar="NAME=DATASET_YAML",
        help="Evaluate a separate held-out condition; may be supplied multiple times.",
    )
    parser.add_argument("--image-benchmark", type=Path, help="Optional directory of real images for timing.")
    parser.add_argument("--image-size", type=int, default=640)
    parser.add_argument("--device", default="cpu", help="Ultralytics device, e.g. cpu, 0.")
    parser.add_argument("--output", type=Path, help="Optional path for the measured JSON report.")
    args = parser.parse_args()

    if not args.model.is_file():
        parser.error(f"Model checkpoint not found: {args.model}")
    conditions = list(args.condition)
    if args.data:
        conditions.insert(0, ("overall", args.data))
    if not conditions:
        parser.error("Provide --data or at least one --condition NAME=DATASET_YAML.")
    if args.image_size < 32:
        parser.error("--image-size must be at least 32.")

    model = YOLO(str(args.model))
    report = {
        "model": str(args.model.resolve()),
        "runtime": {
            "python": platform.python_version(),
            "platform": platform.platform(),
            "ultralytics": __import__("ultralytics").__version__,
            "torch": torch.__version__,
            "device": args.device,
            "cuda_available": torch.cuda.is_available(),
            "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else None,
        },
        "evaluations": [
            evaluate_condition(model, name, dataset, args)
            for name, dataset in conditions
        ],
    }
    if args.image_benchmark:
        report["image_benchmark"] = benchmark_images(model, args.image_benchmark, args)

    rendered = json.dumps(report, indent=2, default=str)
    print(rendered)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
