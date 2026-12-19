// SPDX-License-Identifier: CC0-1.0
import { expect } from "chai";
import { ethers } from "hardhat";
import { deploySEF, referenceMeasureInput, REFERENCE_MEASURE_ID, seriesInput, subjectExternal, observationInput, directAll, b32, ObsStatus, SeriesStatus } from "./helpers";

const VALS = [1000000, 1000000, 1500000, 1000000, 0, 0, 500000, 0, 0, 625000, 750000, 266667, 66667, 15];
const W2 = { window: { start: 1766019600, end: 1766023200 } };

/// Section 10: sealing closes a series to new windows; a correction (`revises`) of an existing window stays
/// possible, so that a known error in a sealed series can be fixed in the open. A correction supersedes the record
/// it names, and only a RECORDED record can be named, so each window's corrections form one chain: no record is
/// corrected twice and no competing corrections of one record can coexist.
describe("Corrections after sealing form one chain per window", () => {
  async function setup() {
    const [controller, other] = await ethers.getSigners();
    const { measures, registry } = await deploySEF();
    await measures.registerMeasure(referenceMeasureInput());
    const sIn = seriesInput(subjectExternal("ext"), REFERENCE_MEASURE_ID);
    const seriesId = await registry.openSeries.staticCall(sIn);
    await registry.openSeries(sIn);
    return { registry, controller, other, seriesId };
  }

  async function rec(registry: any, input: any) {
    const id = await registry.record.staticCall(input);
    await registry.record(input);
    return id as string;
  }

  it("after sealSeries: a correction is accepted, a second correction of the same record is refused, the chain continues from its head", async () => {
    const { registry, other, seriesId } = await setup();
    const o1 = await rec(registry, observationInput(seriesId, VALS));
    const p = await rec(registry, observationInput(seriesId, VALS, W2));
    const cmp = { left: o1, right: p, questionHash: b32("q"), policyHash: b32("p"), resultCommitment: b32("r"), metrics: directAll(new Array(14).fill(0)) };
    const c1 = await registry.recordComparison.staticCall(cmp);
    await registry.recordComparison(cmp);
    await registry.sealSeries(seriesId);
    expect((await registry.getSeries(seriesId)).status).to.equal(SeriesStatus.SEALED);

    // a new window is refused; a correction of the existing one is accepted and supersedes it
    await expect(registry.record(observationInput(seriesId, VALS, { window: { start: 1766023200, end: 1766026800 } })))
      .to.be.revertedWithCustomError(registry, "SEF_SeriesSealed");
    const o2 = await rec(registry, observationInput(seriesId, VALS, { revises: o1, contextHash: b32("erratum 1") }));
    const g1 = await registry.getObservation(o1);
    expect(g1.status).to.equal(ObsStatus.SUPERSEDED);
    expect(g1.supersededBy).to.equal(o2);
    expect(await registry.comparisonState(c1)).to.equal(2); // STALE

    // no competing correction of o1: it is no longer RECORDED
    await expect(registry.record(observationInput(seriesId, VALS, { revises: o1, contextHash: b32("competing erratum") })))
      .to.be.revertedWithCustomError(registry, "SEF_BadRevision").withArgs(o1);

    // the chain continues from its head only
    const o3 = await rec(registry, observationInput(seriesId, VALS, { revises: o2, contextHash: b32("erratum 2") }));
    expect((await registry.getObservation(o2)).supersededBy).to.equal(o3);
    await expect(registry.record(observationInput(seriesId, VALS, { revises: o2, contextHash: b32("late erratum") })))
      .to.be.revertedWithCustomError(registry, "SEF_BadRevision").withArgs(o2);
    expect(await registry.isCurrent(o3)).to.equal(true);
    expect(await registry.isCurrent(o1)).to.equal(false);
    expect(await registry.isCurrent(o2)).to.equal(false);

    // only the controller corrects, and a withdrawn head ends the chain
    await expect((registry.connect(other) as any).record(observationInput(seriesId, VALS, { revises: o3, contextHash: b32("x") })))
      .to.be.revertedWithCustomError(registry, "SEF_NotController");
    await registry.withdraw(o3);
    await expect(registry.record(observationInput(seriesId, VALS, { revises: o3, contextHash: b32("after withdrawal") })))
      .to.be.revertedWithCustomError(registry, "SEF_BadRevision").withArgs(o3);
    expect((await registry.getSeries(seriesId)).observationCount).to.equal(4n);
  });
});
