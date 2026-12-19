// SPDX-License-Identifier: CC0-1.0
import { expect } from "chai";
import { ethers } from "hardhat";
import { deploySEF, referenceMeasureInput, REFERENCE_MEASURE_ID, seriesInput, subjectExternal, observationInput, Verdict, DeltaValidity, metricCmp, directAll, b32, REASON } from "./helpers";

// Case E readings of H(A given T): alpha 1 500 000, beta 1 250 000 microbit (Test Cases). U is undefined on alpha.
const ALPHA = [1000000, 1000000, 1500000, 1000000, 0, null, 500000, 0, 0, 625000, 750000, 266667, 66667, 15];
const BETA = [1000000, 1000000, 1250000, 1000000, 0, 0, 500000, 0, 0, 625000, 750000, 266667, 66667, 15];
const H_ROLE_GIVEN_TASK = 2;
const U_TASK_FROM_ROLE = 5;
const ENTRIES = 13;

/// A DIRECT difference is "right minus left" of two readings the registry already holds. For MICROBIT and PPM
/// each stored value is within 0.5 of the unrounded one, so |delta - (right - left)| <= 1; for COUNT, BYTES and
/// SECONDS the delta is exact. None of this is checked today, and anyone may record a comparison.
describe("DIRECT deltas against the stored readings", () => {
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
    return { registry, stranger, base };
  }

  function honest() {
    const m = directAll(new Array(14).fill(0));
    m[H_ROLE_GIVEN_TASK] = metricCmp(Verdict.DIRECT, 0, -250000, DeltaValidity.VALID);
    m[U_TASK_FROM_ROLE] = metricCmp(Verdict.INSUFFICIENT, REASON.VALUE_UNDEFINED);
    return m;
  }

  it("a stranger records a DIRECT delta that contradicts both stored readings", async () => {
    const { registry, stranger, base } = await setup();
    const m = honest();
    m[H_ROLE_GIVEN_TASK] = metricCmp(Verdict.DIRECT, 0, 5000000, DeltaValidity.VALID); // stored: 1 250 000 - 1 500 000
    m[ENTRIES] = metricCmp(Verdict.DIRECT, 0, 7, DeltaValidity.VALID); // COUNT, stored: 15 - 15
    const cid = await (registry.connect(stranger) as any).recordComparison.staticCall({ ...base, metrics: m });
    await (registry.connect(stranger) as any).recordComparison({ ...base, metrics: m });
    expect(await registry.comparisonState(cid)).to.equal(1); // CURRENT
    expect((await registry.comparisonMetrics(cid))[H_ROLE_GIVEN_TASK].delta).to.equal(5000000n);
  });

  it("a DIRECT delta is accepted where one side's stored value is UNDEFINED", async () => {
    const { registry, base } = await setup();
    const m = honest();
    m[U_TASK_FROM_ROLE] = metricCmp(Verdict.DIRECT, 0, 123456, DeltaValidity.VALID); // spec: INSUFFICIENT, 0x0207
    await expect(registry.recordComparison({ ...base, metrics: m })).to.emit(registry, "ComparisonRecorded");
  });

  it("reason codes are not checked against the verdict's class", async () => {
    const { registry, base } = await setup();
    const m = honest();
    m[0] = metricCmp(Verdict.DIRECT, 0x0101, 0, DeltaValidity.VALID); // DIRECT carries zero
    m[1] = metricCmp(Verdict.ADJUSTED, 0, 0, DeltaValidity.VALID, b32("adj")); // ADJUSTED carries 0x03xx
    m[4] = metricCmp(Verdict.INCOMPARABLE, REASON.STANDARDIZED_WEIGHTS); // INCOMPARABLE carries 0x01xx
    await expect(registry.recordComparison({ ...base, metrics: m })).to.emit(registry, "ComparisonRecorded");
  });
});
