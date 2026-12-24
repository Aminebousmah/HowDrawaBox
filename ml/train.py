"""Train the shape classifier that runs in the browser, and export it without any dependency.

    pip install -r ml/requirements.txt
    python ml/train.py

A small 1D convolutional network reads 64 points spread evenly along the stroke. The weights are
stored on 8 bits, and every figure is measured on that stored version, the one users get.
"""

from __future__ import annotations

import argparse
import base64
import json
from pathlib import Path

import numpy as np
import torch
from torch import nn

from quickdraw import SHAPES, download, is_test, strokes

ROOT = Path(__file__).resolve().parents[1]
POINTS = 64  # K in src/validators/geometry.js
SEED = 42


def normalise(x: list[float], y: list[float]) -> np.ndarray | None:
    """Same steps as src/learn/shape.js: distinct points, even spacing, centred, unit size."""
    kept = [(x[0], y[0])]
    for p in zip(x[1:], y[1:], strict=True):
        if np.hypot(p[0] - kept[-1][0], p[1] - kept[-1][1]) > 0.01:
            kept.append(p)
    if len(kept) < 4:
        return None
    path = np.asarray(kept, dtype=np.float64)
    along = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(path, axis=0).T))])
    at = np.linspace(0, along[-1], POINTS)
    even = np.stack([np.interp(at, along, path[:, 0]), np.interp(at, along, path[:, 1])])
    low, high = even.min(axis=1), even.max(axis=1)
    return ((even - ((low + high) / 2)[:, None]) / max((high - low).max(), 1e-9)).astype(np.float32)


class Net(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.c1 = nn.Conv1d(2, 16, 5, stride=2, padding=2)
        self.c2 = nn.Conv1d(16, 32, 5, stride=2, padding=2)
        self.c3 = nn.Conv1d(32, 32, 3, stride=2, padding=1)
        self.out = nn.Linear(32 * 8, len(SHAPES))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        for layer in (self.c1, self.c2, self.c3):
            x = torch.relu(layer(x))
        return self.out(x.flatten(1))


def augment(x: torch.Tensor) -> torch.Tensor:
    """Turned by up to 25 degrees, and drawn in either direction."""
    angle = (torch.rand(len(x)) * 2 - 1) * np.pi * 25 / 180
    cos, sin = torch.cos(angle), torch.sin(angle)
    turned = torch.einsum("nij,njk->nik", torch.stack([cos, -sin, sin, cos], 1).view(-1, 2, 2), x)
    size = turned.amax(2) - turned.amin(2)
    centre = (turned.amax(2) + turned.amin(2)) / 2
    turned = (turned - centre[..., None]) / size.amax(1).clamp_min(1e-6)[:, None, None]
    backwards = torch.rand(len(x)) < 0.5
    turned[backwards] = turned[backwards].flip(2)
    return turned


def quantise(net: Net) -> dict:
    """8 bits per weight, one scale per tensor. The network is updated with the rounded values."""
    tensors = {}
    for name, value in net.state_dict().items():
        scale = float(value.abs().max()) / 127 or 1.0
        rounded = torch.round(value / scale).to(torch.int8)
        tensors[name] = {
            "shape": list(value.shape),
            "scale": scale,
            "data": base64.b64encode(rounded.numpy().tobytes()).decode(),
        }
        value.copy_(rounded.float() * scale)
    return tensors


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=ROOT / "ml" / "data")
    parser.add_argument("--epochs", type=int, default=12)
    args = parser.parse_args()
    torch.manual_seed(SEED)
    rows = []
    for label, shape in enumerate(SHAPES):
        for key, recognised, (x, y, _) in strokes(download(args.data, shape)):
            points = normalise(x, y)
            if points is not None:
                rows.append((points, label, is_test(key), recognised))
    X = torch.from_numpy(np.stack([r[0] for r in rows]))
    y = torch.tensor([r[1] for r in rows])
    test, known = (torch.tensor([r[i] for r in rows]) for i in (2, 3))
    # The game failed to recognise some drawings: often scribbles, so not a lesson to learn from
    train = torch.nonzero(~test & known).squeeze(1)
    weight = 1 / torch.bincount(y[train]).float()
    net = Net()
    optimiser = torch.optim.AdamW(net.parameters(), lr=3e-3, weight_decay=1e-3)
    steps = args.epochs * (len(train) // 256 + 1)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimiser, 3e-3, total_steps=steps)
    loss = nn.CrossEntropyLoss(weight=weight / weight.mean(), label_smoothing=0.02)
    for epoch in range(args.epochs):
        total = 0.0
        for batch in train[torch.randperm(len(train))].split(256):
            optimiser.zero_grad()
            value = loss(net(augment(X[batch])), y[batch])
            value.backward()
            optimiser.step()
            schedule.step()
            total += value.item() * len(batch)
        print(f"epoch {epoch + 1:2d}  loss {total / len(train):.4f}", flush=True)

    with torch.no_grad():
        tensors = quantise(net)
        probability = net(X[test]).softmax(1)
    confidence, predicted = probability.max(1)
    truth, seen = y[test], known[test]
    right = predicted == truth
    confusion = torch.zeros(len(SHAPES), len(SHAPES), dtype=torch.int64)
    for t, p in zip(truth[seen], predicted[seen], strict=True):
        confusion[t, p] += 1
    recall = confusion.diag() / confusion.sum(1)
    sure = confidence >= 0.8
    metrics = {
        "train": len(train),
        "test": int(seen.sum()),
        "parameters": sum(p.numel() for p in net.parameters()),
        "accuracy": round(float(right[seen].float().mean()), 4),
        "mean_recall": round(float(recall.mean()), 4),
        "recall": {s: round(float(r), 4) for s, r in zip(SHAPES, recall, strict=True)},
        "answered_at_0.8": round(float(sure[seen].float().mean()), 4),
        "accuracy_when_answered": round(float(right[seen & sure].float().mean()), 4),
        "accuracy_with_drawings_the_game_missed": round(float(right.float().mean()), 4),
        "confusion": confusion.tolist(),
    }
    print(json.dumps({k: v for k, v in metrics.items() if k != "confusion"}, indent=2))
    print(confusion.numpy())

    write = lambda path, value: (ROOT / path).write_text(json.dumps(value) + "\n", "utf-8", newline="\n")  # noqa: E731, E501
    write("src/learn/shape-model.json", {"shapes": SHAPES, "tensors": tensors})
    (ROOT / "ml/results.json").write_text(json.dumps(metrics, indent=2) + "\n", "utf-8", newline="\n")
    # A few raw test strokes with the expected answer: the JavaScript version must agree
    samples = []
    with torch.no_grad():
        for shape in SHAPES:
            chosen = [
                (x, y_) for k, ok, (x, y_, _) in strokes(download(args.data, shape))
                if ok and is_test(k) and normalise(x, y_) is not None
            ][:4]  # fmt: skip
            for x, y_ in chosen:
                logits = net(torch.from_numpy(normalise(x, y_))[None])[0]
                samples.append(
                    {"x": x, "y": y_, "logits": [round(v, 4) for v in logits.tolist()]}
                )
    write("src/learn/parity-samples.json", samples)


if __name__ == "__main__":
    main()
