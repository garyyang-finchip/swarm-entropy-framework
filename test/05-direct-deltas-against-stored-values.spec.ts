// SPDX-License-Identifier: CC0-1.0
// The three refusals at the top of this file were reported by Ted (@haot3x) in pull request #1 of this
// repository and on the Ethereum Magicians thread, as tests showing that revision 0 accepted them.
import { expect } from "chai";
import { ethers } from "hardhat";
import { ZeroHash } from "ethers";
import { deploySEF, referenceMeasureInput, REFERENCE_MEASURE_ID, seriesInput, subjectExternal, observationInput, Verdict, DeltaValidity, metricCmp, directAll, b32, REASON } from "./helpers";

// Case E readings of H(A given T): alpha 1 500 000, beta 1 250 000 microbit (Test Cases). U is undefined on alpha.
const ALPHA = [1000000, 1000000, 1500000, 1000000, 0, null, 500000, 0, 0, 625000, 750000, 266667, 66667, 15];
const BETA = [1000000, 1000000, 1250000, 1000000, 0, 0, 500000, 0, 0, 625000, 750000, 266667, 66667, 15];
const H_ROLE_GIVEN_TASK = 2;   // MICROBIT
const U_TASK_FROM_ROLE = 5;    // PPM, UNDEFINED on alpha
const MISMATCH = 6;            // PPM
const ENTRIES = 13;            // COUNT

/// A DIRECT difference is "right minus left" of two readings the registry already holds (Section 8.1). Each stored
/// MICROBIT or PPM value is within 0.5 of its unrounded value and the difference is quantized once, so
/// |delta - (right - left)| <= 1; COUNT, BYTES and SECONDS are exact. Anyone may record a comparison, so the
/// registry checks this, together with VALID readings on both sides and the reason code's class (Section 8.3).
describe("DIRECT deltas against the stored readings, and reason-code classes", () => {
  async function setup() {
    const [controller, stranger] = await ethers.getSigners();
    const { measures, registry } = await deploySEF();
    await measures.registerMeasure(referenceMeasureInput());
    const sIn = seriesInput(subjectExternal("ext"), REFERENCE_MEASURE_ID);
    const seriesId = await registry.openSeries.staticCall(sIn);
    await registry.openSeries(sIn);
    const left = await registry.record.staticCall(observationInput(seriesId, ALPHA));
    await registry.record(observationInput(seriesId, ALPHA));
    const w2 = { window: { start: 1766019600, end: 1766023200 } };
    const right = await registry.record.staticCall(observationInput(seriesId, BETA, w2));
    await registry.record(observationInput(seriesId, BETA, w2));
    const base = { left, right, questionHash: b32("q"), policyHash: b32("p"), resultCommitment: b32("r") };
    return { registry, controller, stranger, base };
  }

  function honest() {
    const m = directAll(new Array(14).fill(0));
    m[H_ROLE_GIVEN_TASK] = metricCmp(Verdict.DIRECT, 0, -250000, DeltaValidity.VALID);
    m[U_TASK_FROM_ROLE] = metricCmp(Verdict.INSUFFICIENT, REASON.VALUE_UNDEFINED);
    return m;
  }

  it("a DIRECT delta that contradicts the stored readings is refused, from a stranger or anyone else", async () => {
    const { registry, stranger, base } = await setup();
    const m = honest();
    m[H_ROLE_GIVEN_TASK] = metricCmp(Verdict.DIRECT, 0, 5000000, DeltaValidity.VALID); // stored: 1 250 000 - 1 500 000
    await expect((registry.connect(stranger) as any).recordComparison({ ...base, metrics: m }))
      .to.be.revertedWithCustomError(registry, "SEF_DirectDeltaMismatch").withArgs(H_ROLE_GIVEN_TASK, -250000, 5000000);
    const c = honest();
    c[ENTRIES] = metricCmp(Verdict.DIRECT, 0, 7, DeltaValidity.VALID); // COUNT, stored: 15 - 15
    await expect(registry.recordComparison({ ...base, metrics: c }))
      .to.be.revertedWithCustomError(registry, "SEF_DirectDeltaMismatch").withArgs(ENTRIES, 0, 7);
  });

  it("a DIRECT delta where one side's stored value is UNDEFINED is refused; INSUFFICIENT 0x0207 is the entry", async () => {
    const { registry, base } = await setup();
    const m = honest();
    m[U_TASK_FROM_ROLE] = metricCmp(Verdict.DIRECT, 0, 123456, DeltaValidity.VALID);
    await expect(registry.recordComparison({ ...base, metrics: m }))
      .to.be.revertedWithCustomError(registry, "SEF_DirectNeedsValidReadings").withArgs(U_TASK_FROM_ROLE);
    await expect(registry.recordComparison({ ...base, metrics: honest() })).to.emit(registry, "ComparisonRecorded");
  });

  it("a reason code outside the verdict's class is refused", async () => {
    const { registry, base } = await setup();
    let m = honest();
    m[0] = metricCmp(Verdict.DIRECT, 0x0101, 0, DeltaValidity.VALID); // DIRECT carries zero
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_ReasonClassMismatch").withArgs(0, 0x0101);
    m = honest();
    m[1] = metricCmp(Verdict.ADJUSTED, 0, 0, DeltaValidity.VALID, b32("adj")); // ADJUSTED carries 0x03xx
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_ReasonRequired").withArgs(1);
    m = honest();
    m[1] = metricCmp(Verdict.ADJUSTED, REASON.NO_COMMON_STRATUM, 0, DeltaValidity.VALID, b32("adj"));
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_ReasonClassMismatch").withArgs(1, 0x0202);
    m = honest();
    m[4] = metricCmp(Verdict.INCOMPARABLE, REASON.STANDARDIZED_WEIGHTS); // INCOMPARABLE carries 0x01xx
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_ReasonClassMismatch").withArgs(4, 0x0301);
    m = honest();
    m[4] = metricCmp(Verdict.INSUFFICIENT, REASON.SCOPE_RULE_DIFFERS); // INSUFFICIENT carries 0x02xx
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_ReasonClassMismatch").withArgs(4, 0x0104);
  });

  it("the tolerance is one unit for MICROBIT and PPM and zero for COUNT; a DIRECT entry needs a difference", async () => {
    const { registry, base } = await setup();
    let m = honest();
    m[H_ROLE_GIVEN_TASK] = metricCmp(Verdict.DIRECT, 0, -250002, DeltaValidity.VALID);
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_DirectDeltaMismatch");
    m = honest();
    m[MISMATCH] = metricCmp(Verdict.DIRECT, 0, 2, DeltaValidity.VALID);
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_DirectDeltaMismatch").withArgs(MISMATCH, 0, 2);
    m = honest();
    m[ENTRIES] = metricCmp(Verdict.DIRECT, 0, 1, DeltaValidity.VALID);
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_DirectDeltaMismatch").withArgs(ENTRIES, 0, 1);
    m = honest();
    m[0] = metricCmp(Verdict.DIRECT, 0, 0, DeltaValidity.NONE);
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_DirectDeltaMismatch").withArgs(0, 0, 0);
    m = honest();
    m[H_ROLE_GIVEN_TASK] = metricCmp(Verdict.DIRECT, 0, -250002, DeltaValidity.INSUFFICIENT_PRECISION);
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_DirectDeltaMismatch");
    // within one unit on both sides of the stored difference; a difference formed from display values is flagged
    m = honest();
    m[H_ROLE_GIVEN_TASK] = metricCmp(Verdict.DIRECT, 0, -249999, DeltaValidity.VALID);
    m[MISMATCH] = metricCmp(Verdict.DIRECT, 0, -1, DeltaValidity.VALID);
    m[0] = metricCmp(Verdict.DIRECT, 0, 0, DeltaValidity.INSUFFICIENT_PRECISION);
    await expect(registry.recordComparison({ ...base, metrics: m })).to.emit(registry, "ComparisonRecorded");
    m[H_ROLE_GIVEN_TASK] = metricCmp(Verdict.DIRECT, 0, -250001, DeltaValidity.VALID);
    m[MISMATCH] = metricCmp(Verdict.DIRECT, 0, 1, DeltaValidity.VALID);
    await expect(registry.recordComparison({ ...base, metrics: m })).to.emit(registry, "ComparisonRecorded");
  });

  it("codes at or above 0x1000 are implementation-defined and accepted with any verdict but DIRECT; ADJUSTED stays unchecked beyond its class", async () => {
    const { registry, base } = await setup();
    let m = honest();
    m[4] = metricCmp(Verdict.INCOMPARABLE, 0x1000);
    m[7] = metricCmp(Verdict.INSUFFICIENT, 0x1fff);
    m[8] = metricCmp(Verdict.ADJUSTED, 0x2a01, 123, DeltaValidity.VALID, b32("custom adjustment"));
    m[H_ROLE_GIVEN_TASK] = metricCmp(Verdict.ADJUSTED, REASON.STANDARDIZED_WEIGHTS, 500000, DeltaValidity.VALID, b32("kitagawa"));
    await expect(registry.recordComparison({ ...base, metrics: m })).to.emit(registry, "ComparisonRecorded");
    m = honest();
    m[0] = metricCmp(Verdict.DIRECT, 0x1000, 0, DeltaValidity.VALID);
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_ReasonClassMismatch").withArgs(0, 0x1000);
    m = honest();
    m[1] = { verdict: Verdict.ADJUSTED, reasonCode: REASON.COMMON_SCOPE_REPLAY, delta: 0n, deltaValidity: DeltaValidity.NONE, adjustmentHash: ZeroHash };
    await expect(registry.recordComparison({ ...base, metrics: m })).to.be.revertedWithCustomError(registry, "SEF_AdjustmentMissing").withArgs(1);
  });
});
