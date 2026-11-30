"""Train the v2 browser model and compare with the frozen v1 and a matching ablation."""
import json
from pathlib import Path
import subprocess
from collections import Counter

import numpy as np
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.metrics import confusion_matrix

ROOT = Path(__file__).resolve().parents[1]
BASE_FEATURES = 43
RATE = 0.09
ROUNDS = 75
THRESHOLD = 0.65


def train(x, y):
    model = GradientBoostingClassifier(
        n_estimators=ROUNDS, learning_rate=RATE, max_depth=3, subsample=0.86,
        min_samples_leaf=14, init="zero", random_state=2701,
    )
    model.fit(x, y)
    return model


def evaluate_export(model, features):
    scores = np.zeros((len(features), len(model["classes"])))
    for column, nodes in model["trees"]:
        for row, values in enumerate(features):
            node = nodes[0]
            while isinstance(node, list):
                feature, threshold, left, right = node
                node = nodes[left if values[feature] <= threshold else right]
            scores[row, column] += node
    values = np.exp(scores - scores.max(axis=1, keepdims=True))
    return values / values.sum(axis=1, keepdims=True)


def serialized_trees(model):
    for stage in model.estimators_:
        for column, estimator in enumerate(stage):
            tree = estimator.tree_
            yield [column, [
                round(float(tree.value[index, 0, 0] * RATE), 7) if feature < 0 else [
                    int(feature), float(tree.threshold[index]),
                    int(tree.children_left[index]), int(tree.children_right[index]),
                ]
                for index, feature in enumerate(tree.feature)
            ]]


def assess(probabilities, labels):
    needs_help = (labels != 0) & (labels != 4)
    offer = probabilities[:, [1, 2, 3, 5]].sum(axis=1) >= THRESHOLD
    return {
        "correctClass": int((probabilities.argmax(axis=1) == labels).sum()),
        "unwanted": int((~needs_help & offer).sum()),
        "missed": int((needs_help & ~offer).sum()),
        "helpCases": int(needs_help.sum()),
        "quietCases": int((~needs_help).sum()),
    }


def main():
    data = json.loads(subprocess.check_output(
        ["node", "training/extended-dataset.js"], cwd=ROOT, text=True
    ))
    train_rows = [row for row in data["rows"] if row["split"] == "train"]
    test_rows = [row for row in data["rows"] if row["split"] == "test"]
    groups = [{row["personId"] for row in rows} for rows in (train_rows, test_rows)]
    if groups[0] & groups[1]:
        raise ValueError("Evaluation profiles overlapped with training.")

    train_x, test_x = [np.array([row["x"] for row in rows], dtype=np.float32) for rows in (train_rows, test_rows)]
    train_y, test_y = [np.array([row["label"] for row in rows]) for rows in (train_rows, test_rows)]
    old = json.loads((ROOT / "model" / "interaction-friction.json").read_text())
    model = train(train_x, train_y)
    ablation = train(train_x[:, :BASE_FEATURES], train_y)
    exported = {
        "format": "interaction-friction-gbdt-v2", "classes": data["classes"],
        "features": data["features"], "windowMs": 8000, "stepMs": 250,
        "trees": list(serialized_trees(model)),
    }
    v2_scores = evaluate_export(exported, test_x)
    if not np.allclose(v2_scores, model.predict_proba(test_x), atol=5e-7):
        raise ValueError("Export probabilities disagree with the trained estimator.")
    scores = {
        "frozenV1": evaluate_export(old, test_x[:, :BASE_FEATURES]),
        "legacyInputsOnly": ablation.predict_proba(test_x[:, :BASE_FEATURES]),
        "v2": v2_scores,
    }

    families = [row["family"] for row in test_rows]
    report = {name: assess(prob, test_y) for name, prob in scores.items()}
    breakdown = {}
    for family in sorted(set(families)):
        mask = np.array([entry == family for entry in families])
        breakdown[family] = {name: assess(prob[mask], test_y[mask]) for name, prob in scores.items()}
    used = Counter(data["features"][node[0]].split(".")[0] for _, nodes in exported["trees"]
                   for node in nodes if isinstance(node, list) and node[0] >= BASE_FEATURES)
    for family in ("response", "keyboard", "keyIntent", "edits", "navigation", "pointer"):
        if not used[family]:
            raise ValueError(f"No split uses new features from {family}.")
    exported["evaluation"] = {
        "source": "Generated traces with both ordinary and friction cases",
        "trainProfiles": len(groups[0]), "testProfiles": len(groups[1]),
        "trainExamples": len(train_rows), "testExamples": len(test_rows),
        "threshold": THRESHOLD, "results": report, "families": breakdown,
        "matrix": confusion_matrix(test_y, v2_scores.argmax(axis=1)).tolist(),
        "newGroupSplitCounts": dict(sorted(used.items()))
    }
    (ROOT / "model" / "interaction-friction-v2.json").write_text(json.dumps(exported, separators=(",", ":")) + "\n")
    print(json.dumps(exported["evaluation"], indent=2))


if __name__ == "__main__":
    main()
