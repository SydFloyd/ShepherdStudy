#!/usr/bin/env python3
"""Build the small, runtime-only semantic index; no model weights are shipped.

Run with ../bible-discovery-browser/.venv-gemma2/bin/python scripts/build-semantic-assets.py.
Neighbors are exhaustive full-dimensional cosine results, not ANN or PCA results.
Binary integers are little-endian. Ties use the original row index. Q15 uses
round-to-nearest (ties to even); coordinates use centered PCA with fixed signs.
"""

import argparse
import json
import os
from pathlib import Path
import re
import struct
import time

# Pin BLAS threading before importing numpy for repeatable, bounded CPU builds.
for variable in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[variable] = "4"

import numpy as np  # noqa: E402

PROJECT = Path(__file__).resolve().parents[1]
COUNT, DIMENSIONS, K = 31_098, 768, 10
OSIS = "Gen Exod Lev Num Deut Josh Judg Ruth 1Sam 2Sam 1Kgs 2Kgs 1Chr 2Chr Ezra Neh Esth Job Ps Prov Eccl Song Isa Jer Lam Ezek Dan Hos Joel Amos Obad Jonah Mic Nah Hab Zeph Hag Zech Mal Matt Mark Luke John Acts Rom 1Cor 2Cor Gal Eph Phil Col 1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude Rev".split()


def write_json(destination, value):
    destination.write_text(json.dumps(value, separators=(",", ":"), ensure_ascii=False, allow_nan=False) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path("/home/admin/Projects/bible-discovery-browser"))
    parser.add_argument("--output", type=Path, default=PROJECT / "data/semantic")
    parser.add_argument("--block-size", type=int, default=512)
    args = parser.parse_args()
    if args.block_size < 1:
        parser.error("block-size must be positive")
    started = time.perf_counter()
    source = args.source / "data/encoded-gemma2/gemma2-focus-neighbors"
    rows = json.loads((source / "rows.json").read_text())
    tree = json.loads((args.source / "data/browser-assets-gemma2/knowledge-tree.json").read_text())
    # Read names directly from ShepherdStudy's canon to prevent naming drift.
    canon_source = (PROJECT / "lib/bible-books.ts").read_text().split("const BOOK_CHAPTERS:")[1].split("];", 1)[0]
    books = re.findall(r'\["([^"]+)",\s*\d+\]', canon_source)
    assert len(books) == len(OSIS) == 66
    book_indices = {code: index for index, code in enumerate(OSIS)}
    assert len(rows) == tree["verse_count"] == COUNT
    assert tree["model_id"] == "gemma2" and len(tree["nodes"]) == 363 and tree["build"]["dimensions"] == DIMENSIONS
    for node in tree["nodes"]:
        for exemplar in node["exemplars"]:
            assert rows[exemplar["index"]]["passage_id"] == exemplar["passage_id"], "Tree and matrix rows disagree"
    assert (source / "matrix.f32").stat().st_size == COUNT * DIMENSIONS * 4
    matrix = np.fromfile(source / "matrix.f32", dtype="<f4").reshape(COUNT, DIMENSIONS)
    norms = np.linalg.norm(matrix.astype(np.float64), axis=1)
    assert np.isfinite(matrix).all() and (norms > 0).all()
    matrix /= norms.astype(np.float32)[:, None]

    leaves = [node for node in tree["nodes"] if node["level"] == 3]
    assert len(leaves) == 279
    membership = np.full(COUNT, -1, dtype=np.int32)
    members = {}
    for leaf_index, node in enumerate(leaves):
        indices = np.asarray(node["verse_indices"], dtype=np.int32)
        assert len(indices) == len(np.unique(indices)) == node["verse_count"]
        assert ((indices >= 0) & (indices < COUNT)).all() and (membership[indices] == -1).all()
        membership[indices] = leaf_index
        members[node["id"]] = indices
    assert (membership >= 0).all()
    for node in sorted(tree["nodes"], key=lambda node: -node["level"]):
        if node["child_ids"]:
            members[node["id"]] = np.concatenate([members[child] for child in node["child_ids"]])
        assert len(members[node["id"]]) == node["verse_count"]
    verses = [[book_indices[row["book"]], row["chapter"], row["verse"]] for row in rows]
    assert len({tuple(verse) for verse in verses}) == COUNT
    assert all(row["passage_id"] == f'{row["book"]}.{row["chapter"]}.{row["verse"]}' for row in rows)
    args.output.mkdir(parents=True, exist_ok=True)
    write_json(args.output / "verse-meta.json", {
        "schemaVersion": 1, "modelId": "gemma2", "verseCount": COUNT, "k": K,
        "leafIds": [node["id"] for node in leaves], "books": books, "verses": verses,
    })

    record_type = np.dtype([("leaf", "<u2"), ("neighbors", [("target", "<u2"), ("score", "<i2")], (K,))])
    assert record_type.itemsize == 42
    records = np.empty(COUNT, dtype=record_type)
    records["leaf"] = membership
    for start in range(0, COUNT, args.block_size):
        end = min(start + args.block_size, COUNT)
        similarities = matrix[start:end] @ matrix.T
        similarities[np.arange(end - start), np.arange(start, end)] = -np.inf
        candidates = np.argpartition(similarities, -K, axis=1)[:, -K:]
        for offset, candidates_row in enumerate(candidates):
            scores = similarities[offset]
            cutoff = scores[candidates_row].min()
            # Include all equal cutoff candidates, then break ties by row index.
            selected = np.flatnonzero(scores >= cutoff)
            selected = selected[np.lexsort((selected, -scores[selected]))][:K]
            records["neighbors"][start + offset]["target"] = selected
            records["neighbors"][start + offset]["score"] = np.rint(np.clip(scores[selected], -1, 1).astype(np.float64) * 32767).astype("<i2")
    (args.output / "neighbors.bin").write_bytes(struct.pack("<4sHHII", b"SSNB", 1, K, COUNT, 0) + records.tobytes())

    # Equal weight per node, using all original members rather than exemplars.
    centroids = np.stack([matrix[members[node["id"]]].mean(axis=0, dtype=np.float64) for node in tree["nodes"]])
    centroids /= np.linalg.norm(centroids, axis=1, keepdims=True)
    centered = centroids - centroids.mean(axis=0)
    _, _, axes = np.linalg.svd(centered, full_matrices=False)
    for axis in axes[:2]:
        if axis[np.argmax(np.abs(axis))] < 0:
            axis *= -1
    coords = centered @ axes[:2].T
    coords /= np.abs(coords).max()  # Common scale preserves PCA geometry.
    write_json(args.output / "tree-coords.json", {
        "schemaVersion": 1, "modelId": "gemma2", "projection": "pca-normalized-node-centroids",
        "nodes": [{"id": node["id"], "x": round(float(xy[0]), 6), "y": round(float(xy[1]), 6)} for node, xy in zip(tree["nodes"], coords)],
    })
    total = 0
    for filename in ("neighbors.bin", "verse-meta.json", "tree-coords.json"):
        size = (args.output / filename).stat().st_size
        total += size
        print(f"{filename}: {size:,} bytes")
    assert 1.5 * 1024**2 <= total <= 2.2 * 1024**2
    print(f"Total: {total:,} bytes ({total / 1024**2:.3f} MiB); elapsed {time.perf_counter() - started:.2f}s")
    for passage in ("John.3.16", "Ps.23.1", "Rom.8.28"):
        index = next(index for index, row in enumerate(rows) if row["passage_id"] == passage)
        print(passage, [(rows[int(neighbor["target"])]["passage_id"], round(int(neighbor["score"]) / 32767, 5)) for neighbor in records["neighbors"][index]])


if __name__ == "__main__":
    main()
