"""Real timed strokes from Quick, Draw!, the part of the public dataset this project needs.

Only the first megabytes of each category are read: the files hold several gigabytes.
Data by Google, under CC BY 4.0: https://github.com/googlecreativelab/quickdraw-dataset
"""

from __future__ import annotations

import json
import urllib.request
import zlib
from collections.abc import Iterator
from pathlib import Path

URL = "https://storage.googleapis.com/quickdraw_dataset/full/raw/{}.ndjson"
SHAPES = ("line", "circle", "square", "triangle", "zigzag", "squiggle")
BYTES = 25_000_000


def download(folder: Path, shape: str) -> Path:
    target = folder / f"{shape}.ndjson"
    if not target.exists():
        folder.mkdir(parents=True, exist_ok=True)
        request = urllib.request.Request(
            URL.format(shape), headers={"Range": f"bytes=0-{BYTES - 1}"}
        )
        with urllib.request.urlopen(request, timeout=120) as response:
            target.write_bytes(response.read())
    return target


def strokes(path: Path) -> Iterator[tuple[str, bool, list[list[float]]]]:
    """(key, recognised by the game, [[x], [y], [t]]) for the drawings made in a single stroke."""
    for line in path.read_bytes().split(b"\n"):
        try:
            drawing = json.loads(line)
        except ValueError:  # the last line is cut by the download
            continue
        if len(drawing["drawing"]) == 1 and len(drawing["drawing"][0][0]) >= 4:
            yield drawing["key_id"], drawing["recognized"], drawing["drawing"][0]


def is_test(key: str) -> bool:
    """One drawing in five, always the same ones."""
    return zlib.crc32(key.encode()) % 5 == 0
