#!/usr/bin/env python3
"""Build ranked OpenBible.info cross-references (CC-BY) with standard Python."""

import argparse
import csv
from io import TextIOWrapper
import json
from pathlib import Path
import re
import struct
from zipfile import ZipFile

PROJECT = Path(__file__).resolve().parents[1]
VERSE_COUNT = 31_098
MAX_RANGE_VERSES = 200
UINT16_MAX = 65_535
HEADER = struct.Struct("<4sHHIHH")
OFFSET = struct.Struct("<I")
EDGE = struct.Struct("<HHH")

# Verse metadata numbers these books in canonical order, independent of row order.
OSIS_BOOKS = """
Gen Exod Lev Num Deut Josh Judg Ruth 1Sam 2Sam 1Kgs 2Kgs 1Chr 2Chr Ezra Neh Esth
Job Ps Prov Eccl Song Isa Jer Lam Ezek Dan Hos Joel Amos Obad Jonah Mic Nah Hab
Zeph Hag Zech Mal Matt Mark Luke John Acts Rom 1Cor 2Cor Gal Eph Phil Col 1Thess
2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude Rev
""".split()


def read_references(stream, by_osis, verses, reading_order):
    rows = csv.reader(stream, delimiter="\t")
    header = next(rows, [])
    source = re.fullmatch(r"#www\.openbible\.info CC-BY (\d{4}-\d{2}-\d{2})", header[3]) if len(header) == 4 else None
    if header[:3] != ["From Verse", "To Verse", "Votes"] or not source:
        raise ValueError("Expected a dated OpenBible.info CC-BY TSV header")

    outgoing = [{} for _ in verses]
    for row in rows:
        if len(row) != 3:
            continue
        origin, destination, raw_votes = row
        try:
            votes = int(raw_votes)
        except ValueError:
            continue
        if votes <= 0:
            continue

        start, separator, end = destination.partition("-")
        from_index = by_osis.get(origin)
        start_index = by_osis.get(start)
        end_index = by_osis.get(end) if separator else start_index
        if from_index is None or start_index is None or end_index is None:
            continue
        length = reading_order[end_index] - reading_order[start_index] + 1
        if verses[start_index][0] != verses[end_index][0] or not 1 <= length <= MAX_RANGE_VERSES:
            continue
        edge = (start_index, end_index)
        outgoing[from_index][edge] = max(votes, outgoing[from_index].get(edge, 0))

    return source.group(1), outgoing


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=Path("/tmp/openbible-cross-references.zip"))
    parser.add_argument("--output", type=Path, default=PROJECT / "data/crossrefs")
    parser.add_argument("--max-per-verse", type=int, default=20)
    args = parser.parse_args()
    if not 1 <= args.max_per_verse <= UINT16_MAX:
        parser.error("--max-per-verse must be between 1 and 65535")

    meta = json.loads((PROJECT / "data/semantic/verse-meta.json").read_text(encoding="utf-8"))
    verses = meta["verses"]
    if meta["verseCount"] != VERSE_COUNT or len(verses) != VERSE_COUNT or len(meta["books"]) != len(OSIS_BOOKS):
        raise ValueError("Unexpected shared verse metadata")
    by_osis = {f"{OSIS_BOOKS[book]}.{chapter}.{verse}": index for index, (book, chapter, verse) in enumerate(verses)}
    if len(by_osis) != VERSE_COUNT:
        raise ValueError("Duplicate verse metadata")
    reading_order = [0] * VERSE_COUNT
    for position, index in enumerate(sorted(range(VERSE_COUNT), key=verses.__getitem__)):
        reading_order[index] = position

    if args.input.suffix.lower() == ".zip":
        with ZipFile(args.input) as archive, TextIOWrapper(archive.open("cross_references.txt"), encoding="utf-8-sig", newline="") as stream:
            source_date, outgoing = read_references(stream, by_osis, verses, reading_order)
    else:
        with args.input.open(encoding="utf-8-sig", newline="") as stream:
            source_date, outgoing = read_references(stream, by_osis, verses, reading_order)

    offsets = bytearray(OFFSET.pack(0))
    edges = bytearray()
    covered = 0
    for references in outgoing:
        ranked = sorted(references.items(), key=lambda entry: (-entry[1], *entry[0]))
        for (start, end), votes in ranked[:args.max_per_verse]:
            edges.extend(EDGE.pack(start, end, min(votes, UINT16_MAX)))
        offsets.extend(OFFSET.pack(len(edges) // EDGE.size))
        covered += bool(ranked)

    edge_count = len(edges) // EDGE.size
    header = HEADER.pack(b"SSXR", 1, VERSE_COUNT, edge_count, args.max_per_verse, 0)
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / "crossrefs.bin").write_bytes(header + offsets + edges)
    (args.output / "meta.json").write_text(json.dumps({
        "schemaVersion": 1,
        "source": "OpenBible.info (Treasury of Scripture Knowledge)",
        "license": "CC-BY",
        "sourceDate": source_date,
        "verseCount": VERSE_COUNT,
        "coveredVerseCount": covered,
        "edgeCount": edge_count,
        "maxPerVerse": args.max_per_verse,
    }, indent=2) + "\n", encoding="utf-8", newline="\n")
    size = len(header) + len(offsets) + len(edges)
    print(f"{edge_count:,} edges across {covered:,}/{VERSE_COUNT:,} verses, {size:,} bytes ({size / 1024**2:.3f} MiB)")


if __name__ == "__main__":
    main()
