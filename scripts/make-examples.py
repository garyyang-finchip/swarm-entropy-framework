#!/usr/bin/env python3
# SPDX-License-Identifier: CC0-1.0
"""Writes the example observation manifests and comparison policies under assets/erc-9999/examples/.
All counts are synthetic design fixtures (they are not measurements of any real swarm)."""
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "assets", "erc-9999", "examples")
MEASURE_ID = "0xd9441bb09c4da167ca991fddd8746e093e0227633ae15149de79b33290bbc968"


def jcs(o):
    return json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def h(o):
    return "0x" + hashlib.sha256(jcs(o)).hexdigest()


SCOPE_FULL = h({"format": "sef:scope-rule/v1", "members": "all ACTIVE seats of the swarm", "items": "every work item assigned in the window", "sampling": "census"})
SCOPE_TASK1 = h({"format": "sef:scope-rule/v1", "members": "all ACTIVE seats of the swarm", "items": "work items of class task-1 only", "sampling": "census"})
SCOPE_RETAINED = h({"format": "sef:scope-rule/v1", "members": "the retained group listed in selection", "items": "every work item assigned in the window", "sampling": "census"})

AXES = {
    "task": ["task-1", "task-2"],
    "role": ["role-1", "role-2", "role-3", "role-4"],
    "version": ["v1", "v2"],
    "timeliness": ["onTime", "confirmedFirstLate", "confirmedMissed", "unknown"],
    "entry": ["unique", "duplicate", "conflicting"],
}


def manifest(name, allocation, versions, timeliness, entries, scope=SCOPE_FULL, context="baseline", window=(1766016000, 1766019600), due=None, note=None):
    t_unknown = 0
    timeliness_counts = timeliness
    doc = {
        "format": "sef:observation-manifest/v1",
        "synthetic": True,
        "note": note or "Synthetic design fixture; counts do not describe any real swarm.",
        "measureId": MEASURE_ID,
        "scopeRuleHash": scope,
        "contextHash": h({"format": "sef:context/v1", "label": context}),
        "window": {"start": window[0], "end": window[1]},
        "axes": AXES,
        "tables": [
            {"name": "allocation", "axes": ["task", "role"], "counts": allocation, "target": "diagonal", "unknown": 0},
            {"name": "versions", "axes": ["version"], "counts": versions, "unknown": 0},
            {"name": "timeliness", "axes": ["timeliness"], "counts": timeliness_counts, "unknown": t_unknown, "eligible": sum(timeliness_counts)},
            {"name": "entries", "axes": ["entry"], "counts": entries, "unknown": 0},
        ],
        "evidence": [
            {"kind": "sef.evidence.assignment-log.v1", "digest": h({"fixture": name, "part": "assignments"})},
            {"kind": "sef.evidence.version-attestations.v1", "digest": h({"fixture": name, "part": "versions"})},
        ],
    }
    return doc


FILES = {
    # Case A: same swarm, same scope; allocation [[2,2],[2,2]] -> [[4,0],[0,4]]; then the full inversion [[0,4],[4,0]]
    "case-a-before.json": manifest("a0", [[2, 2, 0, 0], [2, 2, 0, 0]], [4, 0], [5, 1, 1, 1], [10, 4, 1], context="case-a"),
    "case-a-after.json": manifest("a1", [[4, 0, 0, 0], [0, 4, 0, 0]], [4, 0], [5, 1, 1, 1], [10, 4, 1], context="case-a", window=(1766019600, 1766023200)),
    "case-a-inverted.json": manifest("a2", [[0, 4, 0, 0], [4, 0, 0, 0]], [4, 0], [5, 1, 1, 1], [10, 4, 1], context="case-a", window=(1766023200, 1766026800)),
    # Case C: child series restricted to task-1 (task-2 row empty -> H(T) = 0 -> U undefined)
    "case-c-child-task1.json": manifest("c1", [[4, 0, 0, 0], [0, 0, 0, 0]], [4, 0], [5, 1, 1, 1], [10, 4, 1], scope=SCOPE_TASK1, context="case-c"),
    "case-c-replay-before.json": manifest("c2", [[2, 2, 0, 0], [1, 1, 0, 0]], [3, 0], [3, 0, 0, 0], [8, 2, 0], scope=SCOPE_RETAINED, context="case-c"),
    "case-c-replay-after.json": manifest("c3", [[4, 0, 0, 0], [0, 2, 0, 0]], [3, 0], [3, 0, 0, 0], [8, 2, 0], scope=SCOPE_RETAINED, context="case-c", window=(1766019600, 1766023200)),
    # Case E: two swarms, same measure and scope rule, different task composition
    "case-e-swarm-alpha.json": manifest("e-alpha", [[3, 3, 3, 3], [4, 0, 0, 0]], [6, 2], [6, 1, 0, 1], [12, 3, 1], context="case-e"),
    "case-e-swarm-beta.json": manifest("e-beta", [[1, 1, 1, 1], [6, 6, 0, 0]], [2, 6], [7, 0, 1, 0], [9, 6, 1], context="case-e"),
    "case-e-swarm-gamma-missing-stratum.json": manifest("e-gamma", [[4, 4, 4, 4], [0, 0, 0, 0]], [4, 4], [8, 0, 0, 0], [16, 0, 0], context="case-e"),
    # Case F: version propagation before and after a release
    "case-f-all-old.json": manifest("f0", [[4, 0, 0, 0], [0, 4, 0, 0]], [4, 0], [5, 1, 1, 1], [10, 4, 1], context="case-f"),
    "case-f-all-new.json": manifest("f1", [[4, 0, 0, 0], [0, 4, 0, 0]], [0, 4], [5, 1, 1, 1], [10, 4, 1], context="case-f", window=(1766019600, 1766023200)),
}

POLICIES = {
    "policy-direct.json": {
        "format": "sef:comparison-policy/v1",
        "question": "Did the quantities change between two windows of the same scope rule?",
        "allowedToChange": ["window", "instance"],
        "controls": ["measure", "scopeRule"],
        "defaultMode": "DIRECT",
    },
    "policy-case-e-standardized.json": {
        "format": "sef:comparison-policy/v1",
        "question": "Which swarm assigns work more crisply within task classes, holding task composition fixed at 50/50?",
        "allowedToChange": ["subject", "instance", "composition"],
        "controls": ["measure", "scopeRule"],
        "defaultMode": "DIRECT",
        "perMetric": {
            "sef:allocation/h-role-given-task/v1": {"mode": "ADJUSTED", "adjustment": {"kind": "standardized-weights", "weights": [1, 1]}}
        },
    },
    "policy-case-c-replay.json": {
        "format": "sef:comparison-policy/v1",
        "question": "Did the retained group become more crisply assigned, comparing the same group before and after?",
        "allowedToChange": ["window"],
        "controls": ["measure", "scopeRule", "selection"],
        "defaultMode": "ADJUSTED",
        "perMetric": {
            "sef:allocation/h-task/v1": {"mode": "ADJUSTED", "adjustment": {"kind": "common-scope-replay", "replayRef": "case-c-replay"}},
            "sef:allocation/h-role/v1": {"mode": "ADJUSTED", "adjustment": {"kind": "common-scope-replay", "replayRef": "case-c-replay"}},
            "sef:allocation/h-role-given-task/v1": {"mode": "ADJUSTED", "adjustment": {"kind": "common-scope-replay", "replayRef": "case-c-replay"}},
            "sef:allocation/h-task-given-role/v1": {"mode": "ADJUSTED", "adjustment": {"kind": "common-scope-replay", "replayRef": "case-c-replay"}},
            "sef:allocation/mi-task-role/v1": {"mode": "ADJUSTED", "adjustment": {"kind": "common-scope-replay", "replayRef": "case-c-replay"}},
            "sef:allocation/u-task-from-role/v1": {"mode": "ADJUSTED", "adjustment": {"kind": "common-scope-replay", "replayRef": "case-c-replay"}},
            "sef:allocation/mismatch/v1": {"mode": "ADJUSTED", "adjustment": {"kind": "common-scope-replay", "replayRef": "case-c-replay"}},
            "sef:propagation/h-version/v1": {"mode": "EXCLUDE"},
            "sef:propagation/target-coverage/v1": {"mode": "EXCLUDE"},
            "sef:propagation/on-time-lower/v1": {"mode": "EXCLUDE"},
            "sef:propagation/on-time-upper/v1": {"mode": "EXCLUDE"},
            "sef:knowledge/duplicate-share/v1": {"mode": "EXCLUDE"},
            "sef:knowledge/conflict-share/v1": {"mode": "EXCLUDE"},
            "sef:knowledge/entries/v1": {"mode": "EXCLUDE"},
        },
    },
}


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, doc in {**FILES, **POLICIES}.items():
        with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
            json.dump(doc, f, indent=2)
            f.write("\n")
    print(f"wrote {len(FILES) + len(POLICIES)} files to {os.path.relpath(OUT)}")
    print("scopeRuleHash full/task1/retained:", SCOPE_FULL, SCOPE_TASK1, SCOPE_RETAINED)


if __name__ == "__main__":
    sys.exit(main())
