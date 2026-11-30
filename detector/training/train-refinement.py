"""Fit the browser calibration on scripted training traces and simulated hard negatives."""
from collections import Counter
import json
from pathlib import Path
import subprocess

from sklearn.linear_model import LogisticRegression

ROOT = Path(__file__).resolve().parents[1]


def main():
    data = json.loads(subprocess.check_output(
        ["node", "training/refinement-data.js"], cwd=ROOT, text=True))
    model = {
        "format": "interaction-friction-refinement-v3",
        "source": "Scripted browser pilot and paired synthetic interactions",
        "reservedSites": data["reservedSites"],
    }
    report = {}
    for group in ["navigation", "keyboard"]:
        rows = [row for row in data["rows"] if row["group"] == group]
        fit = LogisticRegression(C=0.8, max_iter=1200)
        fit.fit([row["x"] for row in rows], [row["label"] for row in rows],
                sample_weight=[row["weight"] for row in rows])
        model[group] = {
            "intercept": round(float(fit.intercept_[0]), 8),
            "weights": [round(float(coef), 8) for coef in fit.coef_[0]],
        }
        report[group] = dict(sorted(Counter(
            row["source"] + ("-help" if row["label"] else "-quiet") for row in rows
        ).items()))
    model["fitRows"] = report
    (ROOT / "model" / "interaction-friction-v3.json").write_text(json.dumps(model, indent=2) + "\n")
    print(json.dumps(model, indent=2))


if __name__ == "__main__":
    main()
