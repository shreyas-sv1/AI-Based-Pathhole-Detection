from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from main import severity_from_score, severity_score


AREA_RATIOS = (0.0, 0.01, 0.05, 0.15)
CONFIDENCES = (0.3, 0.6, 0.9)
Y_CENTERS = (0.2, 0.6, 0.9)

print("area_ratio,confidence,y_center,score,label")
for area_ratio in AREA_RATIOS:
    for confidence in CONFIDENCES:
        for y_center in Y_CENTERS:
            score = severity_score(area_ratio, confidence, y_center)
            label = severity_from_score(score)
            print(f"{area_ratio:.2f},{confidence:.2f},{y_center:.2f},{score:.4f},{label}")
