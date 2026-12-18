// SPDX-License-Identifier: CC0-1.0
// Cases A-F of the first package, run against the vendored ERC-8447 and ERC-8490 reference registries.
import { expect } from "chai";
import { ethers } from "hardhat";
import { keccak256, sha256, toUtf8Bytes, ZeroHash, ZeroAddress, zeroPadValue, toBeHex } from "ethers";
import * as fs from "fs";
import * as path from "path";
import { coder, tag, b32, deploySEF, deploySwarmRegistry8447, deployMeditation8490, formActiveSwarm, referenceMeasureInput, REFERENCE_MEASURE_ID,
         seriesInput, subjectNative, observationInput, Role, Verdict, DeltaValidity, Validity, Level, Outcome, ObsStatus, CmpState, REASON, chainId, parseEvent, metricCmp, directAll } from "./helpers";
import { recompute, compare, jcs } from "../clients/ts/sef-recompute";

const EX = path.join(__dirname, "..", "assets", "erc-8568", "examples");
const load = (f: string) => JSON.parse(fs.readFileSync(path.join(EX, f), "utf8"));
const DESCRIPTOR = load("measure-reference-v1.json");

/** Builds an ObservationInput from an example manifest through the TypeScript client. */
function fromManifest(seriesId: string, file: string, over: Partial<any> = {}) {
  const m = load(file);
  const r = recompute(DESCRIPTOR, m);
  const vals = r.results.map((x: any) => (x.validity === "VALID" ? x.value : null));
  return observationInput(seriesId, vals, {
    window: m.window,
    contextHash: m.contextHash,
    commitments: { counts: r.countsCommitment, evidence: r.evidenceCommitment, results: r.resultsCommitment },
    ...over,
  });
}

/** Maps a client comparison result to the on-chain MetricComparison array. */
function toOnchain(result: any) {
  const V: Record<string, number> = { INCOMPARABLE: 0, INSUFFICIENT: 1, DIRECT: 2, ADJUSTED: 3 };
  return {
    metrics: result.metrics.map((m: any) => ({
      verdict: V[m.verdict],
      reasonCode: m.reasonCode,
      delta: m.deltaValidity === "VALID" ? BigInt(m.delta) : 0n,
      deltaValidity: m.deltaValidity === "VALID" ? DeltaValidity.VALID : DeltaValidity.NONE,
      adjustmentHash: m.verdict === "ADJUSTED" ? sha256(toUtf8Bytes(jcs(m.adjustment))) : ZeroHash,
    })),
    policyHash: result.policyHash,
    resultCommitment: sha256(toUtf8Bytes(jcs(result.metrics))),
  };
}

describe("Cases A-F", () => {
  async function setup() {
    const signers = await ethers.getSigners();
    const [initiator, memberA, memberB, attester, stranger] = signers;
    const { measures, registry } = await deploySEF();
    await measures.registerMeasure(referenceMeasureInput());
    const swarms = await deploySwarmRegistry8447();
    const cid = await chainId();
    return { initiator, memberA, memberB, attester, stranger, measures, registry, swarms, cid };
  }

  async function openSeriesAs(registry: any, signer: any, input: any) {
    const tx = await (registry.connect(signer) as any).openSeries(input);
    return parseEvent(registry, await tx.wait(), "SeriesOpened").args.seriesId as string;
  }
  async function recordAs(registry: any, signer: any, input: any) {
    const tx = await (registry.connect(signer) as any).record(input);
    return parseEvent(registry, await tx.wait(), "ObservationRecorded").args.observationId as string;
  }
  async function compareAs(registry: any, signer: any, left: string, right: string, oc: any, question = "q") {
    const tx = await (registry.connect(signer) as any).recordComparison({ left, right, questionHash: b32(question), policyHash: oc.policyHash, resultCommitment: oc.resultCommitment, metrics: oc.metrics });
    return parseEvent(registry, await tx.wait(), "ComparisonRecorded").args.comparisonId as string;
  }

  it("Case A: [[2,2],[2,2]] -> [[4,0],[0,4]] lowers H(role|task) from 1 to 0 bit with no attribution; the full inversion keeps every entropy and flips the mismatch", async () => {
    const { initiator, memberA, registry, swarms, cid } = await setup();
    const { swarmId } = await formActiveSwarm(swarms, initiator, [memberA], "A");
    const subject = subjectNative(await swarms.getAddress(), swarmId, cid);
    const seriesId = await openSeriesAs(registry, initiator, seriesInput(subject, REFERENCE_MEASURE_ID, { scopeRuleHash: load("case-a-before.json").scopeRuleHash }));
    const before = await recordAs(registry, initiator, fromManifest(seriesId, "case-a-before.json", { role: Role.REPRESENTATIVE }));
    const after = await recordAs(registry, initiator, fromManifest(seriesId, "case-a-after.json", { role: Role.REPRESENTATIVE }));
    const inverted = await recordAs(registry, initiator, fromManifest(seriesId, "case-a-inverted.json", { role: Role.REPRESENTATIVE }));
    const vb = await registry.observationValues(before), va = await registry.observationValues(after), vi = await registry.observationValues(inverted);
    expect(vb[2].value).to.equal(1000000n); expect(va[2].value).to.equal(0n);            // H(role|task)
    expect(va[6].value).to.equal(0n); expect(vi[6].value).to.equal(1000000n);            // mismatch
    for (const i of [0, 1, 2, 3, 4, 5]) expect(va[i].value).to.equal(vi[i].value);        // same entropies

    const r1 = toOnchain(compare(DESCRIPTOR, load("case-a-before.json"), load("case-a-after.json"), load("policy-direct.json")));
    expect(r1.metrics[2].verdict).to.equal(Verdict.DIRECT); expect(r1.metrics[2].delta).to.equal(-1000000n);
    const c1 = await compareAs(registry, initiator, before, after, r1, "did allocation crispness change");
    expect(await registry.comparisonState(c1)).to.equal(CmpState.CURRENT);
    const r2 = toOnchain(compare(DESCRIPTOR, load("case-a-after.json"), load("case-a-inverted.json"), load("policy-direct.json")));
    expect(r2.metrics[2].delta).to.equal(0n); expect(r2.metrics[6].delta).to.equal(1000000n);
    await compareAs(registry, initiator, after, inverted, r2, "same entropy different mismatch");
    // no association was needed for a valid decrease to be registered
    expect((await registry.getObservation(after)).status).to.equal(ObsStatus.RECORDED);
  });

  it("Case B: an ERC-8490 maintenance cycle and an ERC-8447 seat change are associated with the same observation; neither yields a magnitude, and the confounding is kept", async () => {
    const { initiator, memberA, memberB, registry, swarms, cid } = await setup();
    const meditation = await deployMeditation8490();
    const { swarmId } = await formActiveSwarm(swarms, initiator, [memberA, memberB], "B");
    const subject = subjectNative(await swarms.getAddress(), swarmId, cid);

    // the agent (memberA) enrolls and reports one maintenance cycle on the real ERC-8490 registry
    const policy = { policyHash: ZeroHash, policyURI: "", supportedLayers: 0x0f, requiredLayers: 0, allowedTriggers: 0x0f, disclosure: 0, dueWindow: 0, pulseInterval: 0, maxInterval: [0, 0, 0, 0] };
    const baseline = [b32("l0"), b32("l1"), b32("l2"), b32("l3")];
    await (meditation.connect(memberA) as any).enroll(baseline, policy, ZeroAddress, 0);
    const head0 = await meditation.headOf(memberA.address);
    await ethers.provider.send("evm_increaseTime", [300]);
    await ethers.provider.send("evm_mine", []);
    const now = Number((await ethers.provider.getBlock("latest"))!.timestamp);
    const report = {
      baseVersion: head0.stateVersion, preRoot: head0.root,
      postCommitments: [baseline[0], b32("l1-after-clean"), baseline[2], baseline[3]],
      layerMask: 0x02, completedLayers: 0x02, opsMask: 0x0010, outcome: 0, trigger: 3, policyVersion: 1,
      reportedStartedAt: now - 100, reportedEndedAt: now - 50, completedAt: [0, now - 60, 0, 0], nextPlannedAt: 0, restoresVersion: 0,
      recordHash: b32("cycle-record"), recordURI: "",
    };
    const repTx = await (meditation.connect(memberA) as any).report(memberA.address, report);
    const repRc = await repTx.wait();
    const cycle = parseEvent(meditation as any, repRc, "CycleRecorded");
    const seq: bigint = cycle.args.seq;
    expect(cycle.args.changedLayers).to.equal(2);

    // memberB leaves: a seat change on the ERC-8447 ledger in the same window
    const leaveTx = await (swarms.connect(memberB) as any).leave(swarmId);
    const leaveRc = await leaveTx.wait();
    const exited = parseEvent(swarms as any, leaveRc, "MemberExited");
    const changed = parseEvent(swarms as any, leaveRc, "Changed");

    const seriesId = await openSeriesAs(registry, initiator, seriesInput(subject, REFERENCE_MEASURE_ID, { scopeRuleHash: load("case-a-before.json").scopeRuleHash }));
    const before = await recordAs(registry, initiator, fromManifest(seriesId, "case-a-before.json", { role: Role.REPRESENTATIVE }));
    const after = await recordAs(registry, initiator, fromManifest(seriesId, "case-a-after.json", { role: Role.REPRESENTATIVE }));

    const refs = [
      { kind: tag("sef.evidence.maintenance-cycle.v1"), version: 1, chainId: cid, registry: await meditation.getAddress(),
        subject: zeroPadValue(memberA.address, 32), ref: zeroPadValue(toBeHex(seq), 32), blockNumber: repRc.blockNumber,
        detailHash: keccak256(coder.encode(["uint64", "uint64", "uint8", "bytes32"], [cycle.args.baseVersion, cycle.args.newVersion, cycle.args.changedLayers, report.recordHash])),
        metricMask: 0x7f },
      { kind: tag("sef.evidence.member-change.v1"), version: 1, chainId: cid, registry: await swarms.getAddress(),
        subject: swarmId, ref: keccak256(coder.encode(["address", "uint64"], [memberB.address, changed.args.revision])), blockNumber: leaveRc.blockNumber,
        detailHash: keccak256(coder.encode(["uint8", "bool"], [exited.args.reason, exited.args.onAmendment])), metricMask: 0x7f },
    ];
    const valuesBefore = await registry.observationValues(after);
    const tx = await (registry.connect(initiator) as any).associate(after, refs);
    const rc = await tx.wait();
    const ids = rc.logs.map((l: any) => { try { return registry.interface.parseLog(l); } catch { return null; } }).filter((e: any) => e && e.name === "EvidenceAssociated").map((e: any) => e.args.associationId);
    expect(ids.length).to.equal(2);
    const a0 = await registry.getAssociation(ids[0]);
    expect(a0.ref.registry).to.equal(await meditation.getAddress());
    expect(a0.ref.ref).to.equal(zeroPadValue(toBeHex(seq), 32));
    // association changes nothing about the observation: same values, same status, no magnitude anywhere
    const valuesAfter = await registry.observationValues(after);
    for (let i = 0; i < 14; i++) expect(valuesAfter[i].value).to.equal(valuesBefore[i].value);
    expect((await registry.getObservation(after)).status).to.equal(ObsStatus.RECORDED);
    // the same reference cannot be associated twice
    await expect((registry.connect(initiator) as any).associate(after, [refs[0]])).to.be.revertedWithCustomError(registry, "SEF_AlreadyExists");
    // a stranger cannot attach references to someone else's observation
    await expect((registry.connect(memberB) as any).associate(after, [refs[0]])).to.be.revertedWithCustomError(registry, "SEF_NotController");
    // the comparison is recorded from the counts alone; its deltas do not depend on the references
    const r = toOnchain(compare(DESCRIPTOR, load("case-a-before.json"), load("case-a-after.json"), load("policy-direct.json")));
    const cmp = await compareAs(registry, initiator, before, after, r, "did H(role|task) fall across the maintenance window");
    const cm = await registry.comparisonMetrics(cmp);
    expect(cm[2].delta).to.equal(-1000000n);
    // the confounding (maintenance and seat change in one window) is recorded as an annotation, not resolved
    await expect((registry.connect(initiator) as any).annotate(cmp, tag("sef.annotation.confounded.v1"), b32("maintenance and seat change overlap"), "")).to.emit(registry, "Annotated");
  });

  it("Case C: a restriction cannot be compared DIRECT with its parent; U is undefined when H(task) = 0; a common-scope replay is ADJUSTED", async () => {
    const { initiator, memberA, registry, swarms, cid } = await setup();
    const { swarmId } = await formActiveSwarm(swarms, initiator, [memberA], "C");
    const subject = subjectNative(await swarms.getAddress(), swarmId, cid);
    const full = load("case-a-before.json"), child = load("case-c-child-task1.json");
    const parentId = await openSeriesAs(registry, initiator, seriesInput(subject, REFERENCE_MEASURE_ID, { scopeRuleHash: full.scopeRuleHash }));
    const childId = await openSeriesAs(registry, initiator, seriesInput(subject, REFERENCE_MEASURE_ID, { scopeRuleHash: child.scopeRuleHash, parentSeriesId: parentId, selectionHash: b32("selection: task-1 items only") }));
    const pObs = await recordAs(registry, initiator, fromManifest(parentId, "case-a-before.json", { role: Role.REPRESENTATIVE }));
    const cObs = await recordAs(registry, initiator, fromManifest(childId, "case-c-child-task1.json", { role: Role.REPRESENTATIVE }));
    const cv = await registry.observationValues(cObs);
    expect(cv[5].validity).to.equal(Validity.UNDEFINED); // U = I/H(task), H(task) = 0
    expect(cv[0].value).to.equal(0n);

    // claiming the parent improved by pointing at the child: DIRECT is refused by the registry
    const direct = directAll(new Array(14).fill(0));
    await expect((registry.connect(initiator) as any).recordComparison({ left: pObs, right: cObs, questionHash: b32("q"), policyHash: ZeroHash, resultCommitment: ZeroHash, metrics: direct }))
      .to.be.revertedWithCustomError(registry, "SEF_DirectNeedsSameScopeRule").withArgs(0);
    // the client reaches the same conclusion metric by metric
    const r = toOnchain(compare(DESCRIPTOR, full, child, load("policy-direct.json")));
    expect(r.metrics[0].verdict).to.equal(Verdict.INCOMPARABLE); expect(r.metrics[0].reasonCode).to.equal(REASON.SCOPE_RULE_DIFFERS);
    expect(r.metrics[5].verdict).to.equal(Verdict.INSUFFICIENT); expect(r.metrics[5].reasonCode).to.equal(REASON.VALUE_UNDEFINED);
    const cmp = await compareAs(registry, initiator, pObs, cObs, r, "is the parent better than its restriction");
    expect((await registry.comparisonMetrics(cmp)).every((m: any) => m.deltaValidity === 0n)).to.equal(true);

    // replay: the same retained group reconstructed in the old window, then compared with its new window
    const replay = load("case-c-replay-before.json");
    const replayId = await openSeriesAs(registry, initiator, seriesInput(subject, REFERENCE_MEASURE_ID, { scopeRuleHash: replay.scopeRuleHash, parentSeriesId: parentId, selectionHash: b32("selection: retained group") }));
    const rb = await recordAs(registry, initiator, fromManifest(replayId, "case-c-replay-before.json", { role: Role.REPRESENTATIVE }));
    const ra = await recordAs(registry, initiator, fromManifest(replayId, "case-c-replay-after.json", { role: Role.REPRESENTATIVE }));
    const rr = toOnchain(compare(DESCRIPTOR, load("case-c-replay-before.json"), load("case-c-replay-after.json"), load("policy-case-c-replay.json")));
    expect(rr.metrics[2].verdict).to.equal(Verdict.ADJUSTED); expect(rr.metrics[2].reasonCode).to.equal(REASON.COMMON_SCOPE_REPLAY); expect(rr.metrics[2].delta).to.equal(-1000000n);
    expect(rr.metrics[7].verdict).to.equal(Verdict.INCOMPARABLE); // excluded by the policy's question
    const c2 = await compareAs(registry, initiator, rb, ra, rr, "did the retained group become crisper");
    expect(await registry.comparisonState(c2)).to.equal(CmpState.CURRENT);
    // an ADJUSTED entry without an adjustment commitment is refused
    const bad = rr.metrics.map((m: any) => ({ ...m, adjustmentHash: ZeroHash }));
    await expect((registry.connect(initiator) as any).recordComparison({ left: rb, right: ra, questionHash: b32("q2"), policyHash: ZeroHash, resultCommitment: ZeroHash, metrics: bad }))
      .to.be.revertedWithCustomError(registry, "SEF_AdjustmentMissing").withArgs(0);
  });

  it("Case D: independent recomputation — MATCH, DIVERGENT on one changed cell or a swapped axis order, MATERIAL_UNAVAILABLE; repeating a hash upgrades nothing", async () => {
    const { initiator, memberA, attester, stranger, registry, swarms, cid } = await setup();
    const { swarmId } = await formActiveSwarm(swarms, initiator, [memberA], "D");
    const subject = subjectNative(await swarms.getAddress(), swarmId, cid);
    const seriesId = await openSeriesAs(registry, initiator, seriesInput(subject, REFERENCE_MEASURE_ID));
    const manifest = load("case-e-swarm-alpha.json");
    const obs = await recordAs(registry, initiator, fromManifest(seriesId, "case-e-swarm-alpha.json", { role: Role.REPRESENTATIVE }));
    const original = recompute(DESCRIPTOR, manifest);

    // an independent party rebuilds the joint tables from the same raw manifest and matches
    const again = recompute(DESCRIPTOR, JSON.parse(JSON.stringify(manifest)));
    expect(again.countsCommitment).to.equal(original.countsCommitment);
    expect(again.resultsCommitment).to.equal(original.resultsCommitment);
    const match = { observationId: obs, methodHash: b32("sef-recompute.ts v0.1.0"), commitments: { counts: again.countsCommitment, evidence: again.evidenceCommitment, results: again.resultsCommitment }, level: Level.FROM_COUNTS, outcome: Outcome.MATCH, values: [] as any[] };
    await expect((registry.connect(attester) as any).attestRecomputation(match)).to.emit(registry, "RecomputationAttested");

    // one non-zero cell changed: the counts commitment and the values both move
    const altered = JSON.parse(JSON.stringify(manifest));
    altered.tables[0].counts[0][0] = 2; // was 3
    const div = recompute(DESCRIPTOR, altered);
    expect(div.countsCommitment).to.not.equal(original.countsCommitment);
    expect(div.values[2]).to.not.equal(original.values[2]);
    const divergent = { observationId: obs, methodHash: b32("sef-recompute.ts v0.1.0"), commitments: { counts: div.countsCommitment, evidence: div.evidenceCommitment, results: div.resultsCommitment }, level: Level.FROM_COUNTS, outcome: Outcome.DIVERGENT,
      values: div.results.map((x: any) => ({ value: x.validity === "VALID" ? x.value : 0, validity: x.validity === "VALID" ? Validity.VALID : Validity.UNDEFINED })) };
    const tx = await (registry.connect(attester) as any).attestRecomputation(divergent);
    const rid = parseEvent(registry as any, await tx.wait(), "RecomputationAttested").args.recomputationId;
    expect((await registry.getRecomputation(rid)).outcome).to.equal(Outcome.DIVERGENT);
    expect((await registry.recomputationValues(rid)).length).to.equal(14);

    // swapped axis order is a different table, hence a different commitment, even with the same numbers
    const swapped = JSON.parse(JSON.stringify(manifest));
    swapped.axes = { ...swapped.axes, role: [...swapped.axes.role].reverse() };
    swapped.tables[0].counts = swapped.tables[0].counts.map((r: number[]) => [...r].reverse());
    expect(recompute(DESCRIPTOR, swapped).countsCommitment).to.not.equal(original.countsCommitment);

    // material unavailable: commitment-only attestation; and a second address repeating the same hashes is just another record
    const unavailable = { observationId: obs, methodHash: b32("manual"), commitments: { counts: ZeroHash, evidence: ZeroHash, results: ZeroHash }, level: Level.COMMITMENT_ONLY, outcome: Outcome.MATERIAL_UNAVAILABLE, values: [] as any[] };
    await expect((registry.connect(stranger) as any).attestRecomputation(unavailable)).to.emit(registry, "RecomputationAttested");
    await expect((registry.connect(stranger) as any).attestRecomputation(match)).to.emit(registry, "RecomputationAttested");
    await expect((registry.connect(stranger) as any).attestRecomputation(match)).to.be.revertedWithCustomError(registry, "SEF_AlreadyExists");
    const o = await registry.getObservation(obs);
    expect(o.status).to.equal(ObsStatus.RECORDED);
    expect(o.commitments.counts).to.equal(original.countsCommitment); // the observation itself is untouched by any attestation
    // a recomputation with a wrong number of values is refused
    await expect((registry.connect(attester) as any).attestRecomputation({ ...divergent, values: divergent.values.slice(0, 3) })).to.be.revertedWithCustomError(registry, "SEF_BadMetrics");
  });

  it("Case E: two swarms, same measure, same scope rule — the raw H(role|task) falls by 0.25 bit while the within-task term rises by 0.50 bit (ADJUSTED); a missing stratum is INSUFFICIENT", async () => {
    const { initiator, memberA, memberB, registry, swarms, cid } = await setup();
    const alpha = await formActiveSwarm(swarms, initiator, [memberA], "alpha");
    const beta = await formActiveSwarm(swarms, initiator, [memberB], "beta");
    expect(alpha.swarmId).to.not.equal(beta.swarmId);
    const mA = load("case-e-swarm-alpha.json"), mB = load("case-e-swarm-beta.json"), mG = load("case-e-swarm-gamma-missing-stratum.json");
    const sA = await openSeriesAs(registry, initiator, seriesInput(subjectNative(await swarms.getAddress(), alpha.swarmId, cid), REFERENCE_MEASURE_ID, { scopeRuleHash: mA.scopeRuleHash }));
    const sB = await openSeriesAs(registry, initiator, seriesInput(subjectNative(await swarms.getAddress(), beta.swarmId, cid), REFERENCE_MEASURE_ID, { scopeRuleHash: mB.scopeRuleHash }));
    const oA = await recordAs(registry, initiator, fromManifest(sA, "case-e-swarm-alpha.json", { role: Role.REPRESENTATIVE }));
    const oB = await recordAs(registry, initiator, fromManifest(sB, "case-e-swarm-beta.json", { role: Role.REPRESENTATIVE }));
    const oG = await recordAs(registry, initiator, fromManifest(sB, "case-e-swarm-gamma-missing-stratum.json", { role: Role.REPRESENTATIVE, window: { start: 1766019600, end: 1766023200 } }));
    const vA = await registry.observationValues(oA), vB = await registry.observationValues(oB);
    expect(vA[2].value).to.equal(1500000n); expect(vB[2].value).to.equal(1250000n);
    expect((await registry.getObservation(oA)).scopeInstanceHash).to.equal((await registry.getObservation(oB)).scopeInstanceHash); // same instance label is fine: the identity is the observationId
    expect(oA).to.not.equal(oB);

    const res = compare(DESCRIPTOR, mA, mB, load("policy-case-e-standardized.json"));
    const adj = res.metrics[2].adjustment.decomposition;
    expect(adj.rawDelta).to.equal(-250000); expect(adj.within).to.equal(500000); expect(adj.composition).to.equal(-750000);
    expect(adj.standard0).to.equal(1000000); expect(adj.standard1).to.equal(1500000); expect(adj.standardDelta).to.equal(500000);
    expect(adj.within + adj.composition).to.equal(adj.rawDelta);
    const oc = toOnchain(res);
    expect(oc.metrics[2].verdict).to.equal(Verdict.ADJUSTED); expect(oc.metrics[2].delta).to.equal(500000n);
    const cmp = await compareAs(registry, initiator, oA, oB, oc, "which swarm assigns more crisply within task classes");
    const stored = await registry.comparisonMetrics(cmp);
    expect(stored[2].verdict).to.equal(Verdict.ADJUSTED); expect(stored[2].reasonCode).to.equal(REASON.STANDARDIZED_WEIGHTS);
    expect(stored[2].delta).to.equal(500000n);
    expect(stored[2].adjustmentHash).to.not.equal(ZeroHash);
    expect((await registry.getComparison(cmp)).measureId).to.equal(REFERENCE_MEASURE_ID);

    // gamma shares the comparability class and the scope rule but has no task-2 items: the standardized comparison is INSUFFICIENT
    const resG = compare(DESCRIPTOR, mA, mG, load("policy-case-e-standardized.json"));
    expect(resG.metrics[2].verdict).to.equal("INSUFFICIENT"); expect(resG.metrics[2].reasonCode).to.equal(REASON.NO_COMMON_STRATUM);
    expect(resG.metrics[5].verdict).to.equal("INSUFFICIENT"); expect(resG.metrics[5].reasonCode).to.equal(REASON.VALUE_UNDEFINED);
    const ocG = toOnchain(resG);
    await compareAs(registry, initiator, oA, oG, ocG, "alpha vs gamma");
    // putting a difference into an INSUFFICIENT entry is refused
    const forged = ocG.metrics.map((m: any, i: number) => (i === 2 ? { ...m, delta: -500000n, deltaValidity: DeltaValidity.VALID } : m));
    await expect((registry.connect(initiator) as any).recordComparison({ left: oA, right: oG, questionHash: b32("forged"), policyHash: ZeroHash, resultCommitment: ZeroHash, metrics: forged }))
      .to.be.revertedWithCustomError(registry, "SEF_DeltaNotAllowed").withArgs(2);
    // an INCOMPARABLE entry without a reason is refused
    const noReason = ocG.metrics.map((m: any, i: number) => (i === 2 ? { ...m, verdict: Verdict.INCOMPARABLE, reasonCode: 0 } : m));
    await expect((registry.connect(initiator) as any).recordComparison({ left: oA, right: oG, questionHash: b32("nr"), policyHash: ZeroHash, resultCommitment: ZeroHash, metrics: noReason }))
      .to.be.revertedWithCustomError(registry, "SEF_ReasonRequired").withArgs(2);
    // the same observation on both sides is refused
    await expect((registry.connect(initiator) as any).recordComparison({ left: oA, right: oA, questionHash: b32("x"), policyHash: ZeroHash, resultCommitment: ZeroHash, metrics: oc.metrics }))
      .to.be.revertedWithCustomError(registry, "SEF_BadInput").withArgs(13);
  });

  it("Case F: version propagation — all-old and all-new both have H(version) = 0 with coverage 0% and 100%; a withdrawal makes the comparison STALE; an objection voids nothing", async () => {
    const { initiator, memberA, stranger, registry, swarms, cid } = await setup();
    const { swarmId } = await formActiveSwarm(swarms, initiator, [memberA], "F");
    const subject = subjectNative(await swarms.getAddress(), swarmId, cid);
    const seriesId = await openSeriesAs(registry, initiator, seriesInput(subject, REFERENCE_MEASURE_ID, { scopeRuleHash: load("case-f-all-old.json").scopeRuleHash }));
    const old = await recordAs(registry, initiator, fromManifest(seriesId, "case-f-all-old.json", { role: Role.REPRESENTATIVE }));
    const neu = await recordAs(registry, initiator, fromManifest(seriesId, "case-f-all-new.json", { role: Role.REPRESENTATIVE }));
    const vo = await registry.observationValues(old), vn = await registry.observationValues(neu);
    expect(vo[7].value).to.equal(0n); expect(vn[7].value).to.equal(0n);           // H(version)
    expect(vo[8].value).to.equal(0n); expect(vn[8].value).to.equal(1000000n);     // target coverage
    expect(vo[9].value).to.equal(625000n); expect(vo[10].value).to.equal(750000n); // on-time bounds 62.5% .. 75%
    const r = toOnchain(compare(DESCRIPTOR, load("case-f-all-old.json"), load("case-f-all-new.json"), load("policy-direct.json")));
    expect(r.metrics[7].delta).to.equal(0n); expect(r.metrics[8].delta).to.equal(1000000n);
    const cmp = await compareAs(registry, initiator, old, neu, r, "did the new version propagate");
    expect(await registry.comparisonState(cmp)).to.equal(CmpState.CURRENT);

    // a stranger's objection is an annotation: the observation stays RECORDED and the comparison CURRENT
    await expect((registry.connect(stranger) as any).annotate(neu, tag("sef.annotation.objection.v1"), b32("I disagree"), "ipfs://objection")).to.emit(registry, "Annotated");
    expect((await registry.getObservation(neu)).status).to.equal(ObsStatus.RECORDED);
    expect(await registry.comparisonState(cmp)).to.equal(CmpState.CURRENT);
    // a stranger cannot withdraw or correct someone else's observation
    await expect((registry.connect(stranger) as any).withdraw(neu)).to.be.revertedWithCustomError(registry, "SEF_NotController");
    // the issuer withdraws the erroneous reading: the old comparison is STALE but still readable
    await expect((registry.connect(initiator) as any).withdraw(neu)).to.emit(registry, "ObservationWithdrawn");
    expect(await registry.comparisonState(cmp)).to.equal(CmpState.STALE);
    expect((await registry.comparisonMetrics(cmp)).length).to.equal(14);
    // a withdrawn reading cannot feed a new comparison
    await expect((registry.connect(initiator) as any).recordComparison({ left: old, right: neu, questionHash: b32("again"), policyHash: ZeroHash, resultCommitment: ZeroHash, metrics: r.metrics }))
      .to.be.revertedWithCustomError(registry, "SEF_InputNotCurrent").withArgs(neu);
    // a correction of the old reading supersedes it; comparisons over the superseded reading are STALE too
    const corrected = await recordAs(registry, initiator, fromManifest(seriesId, "case-f-all-old.json", { role: Role.REPRESENTATIVE, revises: old, contextHash: b32("context: corrected") }));
    expect((await registry.getObservation(old)).status).to.equal(ObsStatus.SUPERSEDED);
    expect((await registry.getObservation(old)).supersededBy).to.equal(corrected);
    expect((await registry.getObservation(corrected)).revises).to.equal(old);
    expect(await registry.comparisonState(cmp)).to.equal(CmpState.STALE);
    expect(await registry.isCurrent(corrected)).to.equal(true);
  });
});
