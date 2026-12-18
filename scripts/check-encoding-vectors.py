#!/usr/bin/env python3
# SPDX-License-Identifier: CC0-1.0
"""Re-derives assets/erc-9999/vectors/encoding-vectors.json with the Python client and reports any difference."""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "clients", "python"))
import sef_recompute as sef  # noqa: E402

ROOT = os.path.join(HERE, "..", "assets", "erc-9999")
vec = json.load(open(os.path.join(ROOT, "vectors", "encoding-vectors.json")))
descriptor = json.load(open(os.path.join(ROOT, "examples", "measure-reference-v1.json")))
fails = 0

def check(name, got, exp):
    global fails
    if got != exp:
        fails += 1
        print(f"FAIL {name}: {got} != {exp}")

for s, h in vec["domainTags"].items():
    check(f"tag {s}", sef.hex32(sef.tag(s)), h)
for s, h in {**vec["metricIds"], **vec["algorithmIds"]}.items():
    check(f"id {s}", sef.hex32(sef.tag(s)), h)
d_hash, mid = sef.measure_id(descriptor)
check("descriptorHash", sef.hex32(d_hash), vec["measure"]["descriptorHash"])
check("measureId", sef.hex32(mid), vec["measure"]["measureId"])
check("tableHashExample", sef.hex32(sef.table_hash("allocation", [("task", ["task-1", "task-2"]), ("role", ["role-1", "role-2", "role-3", "role-4"])], [2, 4], [3, 3, 3, 3, 4, 0, 0, 0], 16, 0)), vec["tableHashExample"]["value"])
check("emptyEvidence", sef.hex32(sef.evidence_commitment([])), vec["emptyEvidenceCommitment"])
check("emptyCounts", sef.hex32(sef.counts_commitment([])), vec["emptyCountsCommitment"])
for e in vec["manifests"]:
    r = sef.recompute(descriptor, json.load(open(os.path.join(ROOT, "examples", e["manifest"]))))
    for k in ("countsCommitment", "evidenceCommitment", "resultsCommitment", "values", "validity"):
        check(f"{e['manifest']}.{k}", r[k], e[k])
m = json.load(open(os.path.join(ROOT, "examples", "case-e-swarm-alpha.json")))
m["tables"][0]["counts"][0][0] = 2
check("negative.oneCellChanged", sef.recompute(descriptor, m)["countsCommitment"], vec["negative"]["oneCellChanged"]["countsCommitment"])
m = json.load(open(os.path.join(ROOT, "examples", "case-e-swarm-alpha.json")))
m["axes"]["role"] = list(reversed(m["axes"]["role"]))
m["tables"][0]["counts"] = [list(reversed(r)) for r in m["tables"][0]["counts"]]
check("negative.axisOrderSwapped", sef.recompute(descriptor, m)["countsCommitment"], vec["negative"]["axisOrderSwapped"]["countsCommitment"])
print("encoding vectors:", "all match" if fails == 0 else f"{fails} mismatches")
sys.exit(1 if fails else 0)
