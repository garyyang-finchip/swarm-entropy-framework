// SPDX-License-Identifier: CC0-1.0
import { expect } from "chai";
import { ethers } from "hardhat";
import { ZeroHash, ZeroAddress } from "ethers";
import { tag, b32, deploySEF, referenceMeasureInput, REFERENCE_MEASURE_ID, seriesInput, subjectExternal, observationInput, Validity, Verdict, DeltaValidity, SeriesStatus, ObsStatus, Unit, parseEvent, directAll } from "./helpers";

const VALS = [1000000, 1000000, 1000000, 1000000, 0, 0, 500000, 0, 0, 625000, 750000, 266667, 66667, 15];

describe("Lifecycle and failure semantics", () => {
  async function setup() {
    const [controller, other] = await ethers.getSigners();
    const { measures, registry } = await deploySEF();
    await measures.registerMeasure(referenceMeasureInput());
    const sIn = seriesInput(subjectExternal("ext"), REFERENCE_MEASURE_ID);
    const seriesId = await registry.openSeries.staticCall(sIn);
    await registry.openSeries(sIn);
    return { controller, other, measures, registry, seriesId, sIn };
  }

  it("a series is opened once per content and controller; a salt opens another", async () => {
    const { registry, sIn } = await setup();
    await expect(registry.openSeries(sIn)).to.be.revertedWithCustomError(registry, "SEF_AlreadyExists");
    await expect(registry.openSeries({ ...sIn, salt: b32("2") })).to.emit(registry, "SeriesOpened");
    await expect(registry.openSeries({ ...sIn, measureId: b32("ghost") })).to.be.revertedWithCustomError(registry, "SEF_UnknownMeasure");
    await expect(registry.openSeries({ ...sIn, scopeRuleHash: ZeroHash, salt: b32("3") })).to.be.revertedWithCustomError(registry, "SEF_BadInput").withArgs(4);
    await expect(registry.openSeries({ ...sIn, planHash: ZeroHash, salt: b32("4") })).to.be.revertedWithCustomError(registry, "SEF_BadInput").withArgs(5);
    await expect(registry.getSeries(b32("none"))).to.be.revertedWithCustomError(registry, "SEF_UnknownSeries");
  });

  it("only the controller writes; windows must be ordered; values must fit the measure", async () => {
    const { registry, other, seriesId } = await setup();
    await expect((registry.connect(other) as any).record(observationInput(seriesId, VALS))).to.be.revertedWithCustomError(registry, "SEF_NotController");
    await expect(registry.record(observationInput(seriesId, VALS, { window: { start: 10, end: 10 } }))).to.be.revertedWithCustomError(registry, "SEF_BadWindow");
    await expect(registry.record(observationInput(seriesId, VALS.slice(0, 13)))).to.be.revertedWithCustomError(registry, "SEF_BadMetrics").withArgs(13, 14);
    const tooBig = observationInput(seriesId, VALS); tooBig.values[5] = { value: 1000001, validity: Validity.VALID }; // PPM metric
    await expect(registry.record(tooBig)).to.be.revertedWithCustomError(registry, "SEF_BadInput").withArgs(14);
    const smuggled = observationInput(seriesId, VALS); smuggled.values[5] = { value: 7, validity: Validity.UNDEFINED };
    await expect(registry.record(smuggled)).to.be.revertedWithCustomError(registry, "SEF_BadValue").withArgs(5);
    const notReported = observationInput(seriesId, VALS); notReported.values[13] = { value: 0, validity: Validity.NOT_REPORTED };
    await expect(registry.record(notReported)).to.emit(registry, "ObservationRecorded");
    await expect(registry.record(notReported)).to.be.revertedWithCustomError(registry, "SEF_AlreadyExists");
  });

  it("sealing blocks new windows but still allows withdrawal and a correction of an existing window", async () => {
    const { registry, other, seriesId } = await setup();
    const o1 = await registry.record.staticCall(observationInput(seriesId, VALS));
    await registry.record(observationInput(seriesId, VALS));
    await expect((registry.connect(other) as any).sealSeries(seriesId)).to.be.revertedWithCustomError(registry, "SEF_NotController");
    await expect(registry.sealSeries(seriesId)).to.emit(registry, "SeriesSealed");
    expect((await registry.getSeries(seriesId)).status).to.equal(SeriesStatus.SEALED);
    await expect(registry.sealSeries(seriesId)).to.be.revertedWithCustomError(registry, "SEF_SeriesSealed");
    await expect(registry.record(observationInput(seriesId, VALS, { window: { start: 1766019600, end: 1766023200 } }))).to.be.revertedWithCustomError(registry, "SEF_SeriesSealed");
    // a correction keeps the window and the series (hence the measure and the scope rule)
    const fixed = observationInput(seriesId, VALS, { revises: o1, contextHash: b32("context: corrected") });
    const o2 = await registry.record.staticCall(fixed);
    await expect(registry.record(fixed)).to.emit(registry, "ObservationSuperseded").withArgs(o1, o2);
    expect((await registry.getObservation(o1)).status).to.equal(ObsStatus.SUPERSEDED);
    // a correction cannot change the window, nor revise a reading that is no longer current, nor a reading of another series
    await expect(registry.record(observationInput(seriesId, VALS, { revises: o2, window: { start: 1, end: 2 } }))).to.be.revertedWithCustomError(registry, "SEF_BadRevision");
    await expect(registry.record(observationInput(seriesId, VALS, { revises: o1, contextHash: b32("x") }))).to.be.revertedWithCustomError(registry, "SEF_BadRevision");
    const s2 = seriesInput(subjectExternal("ext"), REFERENCE_MEASURE_ID, { salt: b32("s2") });
    const seriesId2 = await registry.openSeries.staticCall(s2);
    await registry.openSeries(s2);
    await expect(registry.record(observationInput(seriesId2, VALS, { revises: o2 }))).to.be.revertedWithCustomError(registry, "SEF_BadRevision");
    // withdrawal still works on a sealed series; a withdrawn or superseded reading cannot be withdrawn again
    await expect(registry.withdraw(o2)).to.emit(registry, "ObservationWithdrawn");
    await expect(registry.withdraw(o2)).to.be.revertedWithCustomError(registry, "SEF_NotRecorded");
    await expect(registry.withdraw(o1)).to.be.revertedWithCustomError(registry, "SEF_NotRecorded");
    await expect(registry.withdraw(b32("none"))).to.be.revertedWithCustomError(registry, "SEF_UnknownObservation");
    expect((await registry.getSeries(seriesId)).observationCount).to.equal(2n);
  });

  it("comparisons need two current readings of one measure; a difference needs a verdict that admits one", async () => {
    const { registry, measures, seriesId } = await setup();
    const a = await registry.record.staticCall(observationInput(seriesId, VALS));
    await registry.record(observationInput(seriesId, VALS));
    const b = await registry.record.staticCall(observationInput(seriesId, VALS, { window: { start: 1766019600, end: 1766023200 } }));
    await registry.record(observationInput(seriesId, VALS, { window: { start: 1766019600, end: 1766023200 } }));
    const base = { left: a, right: b, questionHash: b32("q"), policyHash: b32("p"), resultCommitment: b32("r") };
    await expect(registry.recordComparison({ ...base, metrics: directAll(new Array(13).fill(0)) })).to.be.revertedWithCustomError(registry, "SEF_BadMetrics").withArgs(13, 14);
    const m = directAll(new Array(14).fill(0));
    m[3] = { verdict: Verdict.ADJUSTED, reasonCode: 0x0301, delta: 5n, deltaValidity: DeltaValidity.NONE, adjustmentHash: b32("weights") };
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_DeltaNotAllowed").withArgs(3);
    // the two readings are identical, so a DIRECT difference other than zero (within one microbit) is refused
    m[3] = { verdict: Verdict.DIRECT, reasonCode: 0, delta: -5n, deltaValidity: DeltaValidity.VALID, adjustmentHash: ZeroHash };
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_DirectDeltaMismatch").withArgs(3, 0, -5);
    m[3] = { verdict: Verdict.DIRECT, reasonCode: 0, delta: -1n, deltaValidity: DeltaValidity.VALID, adjustmentHash: ZeroHash };
    const cid = await registry.recordComparison.staticCall({ ...base, metrics: m });
    await expect(registry.recordComparison({ ...base, metrics: m })).to.emit(registry, "ComparisonRecorded");
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_AlreadyExists");
    expect((await registry.comparisonMetrics(cid))[3].delta).to.equal(-1n);
    await expect(registry.getComparison(b32("none"))).to.be.revertedWithCustomError(registry, "SEF_UnknownComparison");
    expect(await registry.comparisonState(b32("none"))).to.equal(0);
    // a reading of another measure cannot be compared with these
    const other = { ...referenceMeasureInput(), metrics: [{ metricId: tag("sef:x/other/v1"), algorithmId: tag("sef:joint-counts/v1"), unit: Unit.COUNT }] };
    const otherId = await measures.registerMeasure.staticCall(other);
    await measures.registerMeasure(other);
    const s2 = seriesInput(subjectExternal("ext"), otherId);
    const seriesId2 = await registry.openSeries.staticCall(s2);
    await registry.openSeries(s2);
    const c = await registry.record.staticCall(observationInput(seriesId2, [3]));
    await registry.record(observationInput(seriesId2, [3]));
    await expect(registry.recordComparison({ ...base, right: c, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_MeasureMismatch");
    await expect(registry.recordComparison({ ...base, right: b32("ghost"), metrics: m })).to.be.revertedWithCustomError(registry, "SEF_UnknownObservation");
  });

  it("associations and annotations are bounded, typed and de-duplicated", async () => {
    const { registry, seriesId, other } = await setup();
    const o = await registry.record.staticCall(observationInput(seriesId, VALS));
    await registry.record(observationInput(seriesId, VALS));
    const ref = (i: number, mask = 1) => ({ kind: tag("sef.evidence.custom.v1"), version: 1, chainId: 1n, registry: ZeroAddress, subject: b32("s"), ref: b32("r" + i), blockNumber: 0, detailHash: ZeroHash, metricMask: mask });
    await expect(registry.associate(o, [])).to.be.revertedWithCustomError(registry, "SEF_TooMany");
    await expect(registry.associate(o, Array.from({ length: 33 }, (_, i) => ref(i)))).to.be.revertedWithCustomError(registry, "SEF_TooMany");
    await expect(registry.associate(o, [{ ...ref(0), kind: ZeroHash }])).to.be.revertedWithCustomError(registry, "SEF_BadInput").withArgs(10);
    await expect(registry.associate(o, [ref(0, 1 << 14)])).to.be.revertedWithCustomError(registry, "SEF_BadInput").withArgs(11);
    await expect(registry.associate(o, [ref(0), ref(0)])).to.be.revertedWithCustomError(registry, "SEF_AlreadyExists");
    await expect(registry.associate(b32("none"), [ref(0)])).to.be.revertedWithCustomError(registry, "SEF_UnknownObservation");
    const tx = await registry.associate(o, [ref(0), ref(1)]);
    const ids = (await tx.wait())!.logs.map((l: any) => { try { return registry.interface.parseLog(l); } catch { return null; } }).filter((e: any) => e && e.name === "EvidenceAssociated");
    expect(ids.length).to.equal(2);
    await expect((registry.connect(other) as any).annotate(b32("none"), tag("sef.annotation.objection.v1"), b32("c"), "")).to.be.revertedWithCustomError(registry, "SEF_UnknownTarget");
    await expect((registry.connect(other) as any).annotate(o, ZeroHash, b32("c"), "")).to.be.revertedWithCustomError(registry, "SEF_BadInput").withArgs(12);
    await expect((registry.connect(other) as any).annotate(o, tag("sef.annotation.objection.v1"), b32("c"), "x".repeat(2049))).to.be.revertedWithCustomError(registry, "SEF_UriTooLong");
    const aid = await (registry.connect(other) as any).annotate.staticCall(o, tag("sef.annotation.objection.v1"), b32("c"), "ipfs://x");
    await (registry.connect(other) as any).annotate(o, tag("sef.annotation.objection.v1"), b32("c"), "ipfs://x");
    await expect((registry.connect(other) as any).annotate(o, tag("sef.annotation.objection.v1"), b32("c"), "ipfs://x")).to.be.revertedWithCustomError(registry, "SEF_AlreadyExists");
    expect((await registry.getAnnotation(aid)).issuer).to.equal(other.address);
    expect((await registry.getObservation(o)).status).to.equal(ObsStatus.RECORDED);
  });

  it("the plan precedes the window or the reading is retrospective", async () => {
    const { registry, seriesId } = await setup();
    const now = Number((await ethers.provider.getBlock("latest"))!.timestamp);
    const future = observationInput(seriesId, VALS, { window: { start: now + 3600, end: now + 7200 } });
    const id = await registry.record.staticCall(future);
    await registry.record(future);
    expect((await registry.getObservation(id)).retrospective).to.equal(false);
    const past = observationInput(seriesId, VALS, { window: { start: now - 7200, end: now - 3600 } });
    const id2 = await registry.record.staticCall(past);
    await registry.record(past);
    expect((await registry.getObservation(id2)).retrospective).to.equal(true);
  });
});
