# Design notes — Swarm Entropy Framework v0.1.0

These notes record the reasoning behind the ERC text, the statements that were removed from earlier drafts and why, the exact mathematics of the optional decompositions, and the worked examples. They are explanatory; the ERC text is normative.

## 1. Three objects of study

Earlier drafts spoke of "the entropy of a swarm". There is no such single quantity. Three different objects are worth measuring and must not be confused:

| Object | What it describes | Monotone? |
| --- | --- | --- |
| history joint entropy `H(X_0, …, X_t)` | the uncertainty of the complete iteration process | non-decreasing in `t` by the chain rule, for open and closed processes alike |
| state entropy `H(X_t)` under a partition | the current distribution of organization or behaviour | no: it rises, falls or stays |
| task-relevant conditional entropy `H(Y | M_t)` | how far the held information `M_t` is from determining the task target `Y` | no, and this is the object a working group wants to drive down |

Closure of the boundary says nothing about the direction of the state entropy: deterministic copying and vote convergence lower it inside a fixed boundary; drift and duplication raise it. A group can also redistribute information it already holds. Two agents each hold one random bit and must say whether the bits are equal; the deciding agent goes from 1 bit of uncertainty to 0 once the other sends its bit, the sender stays at 1, and an observer who holds both stays at 0 throughout. No external input entered, and the group's working ability rose.

## 2. Statements removed from the first draft

1. *"Without additional reorganization, every internal iteration of a closed swarm increases its entropy."* Removed: see Section 1. The ERC says that a closed condition does not guarantee monotone state entropy and keeps the conditional examples.
2. *"On the allocation, propagation and version axes, lower is more ordered."* Removed: directed hand-offs, open broadcast and parallel review need different dispersions, and a low entropy accommodates uniform correctness, uniform error and a single point of failure alike. The table `[[0,4],[4,0]]` (every item to the wrong role) has exactly the entropies of `[[4,0],[0,4]]`.
3. *"The required capability diversity has a universal lower bound given by the task environment's entropy."* Removed: without a model of disturbances, available responses, constraints and tolerable loss, no such bound follows from skill labels; neither thermodynamics, requisite variety nor the information-erasure principle converts one business event into a number of bits.
4. *"An event can quantitatively attribute an entropy decrease."* Removed. The proposed identity `ΔS = σ + ν − ρ − ι − ε` is unmeasurable: adding any non-negative amount to both `σ` and `ρ` leaves it true, so one maintenance record is consistent with infinitely many attributions; the steady-state inequality derived from it omitted `ν`, and an average net difference of zero would not show a stable distribution anyway. Nothing about the frequency of maintenance follows from it.

What remains is an accounting idea with a defined domain: readings, typed references to events, and two exact decompositions that describe but do not attribute.

## 3. The two decompositions

### 3.1 Composition (Kitagawa symmetric) decomposition

Let the task classes be the strata `s`, `p_{ts}` the share of task `s` in window `t`, `h_{ts}` the within-task allocation entropy. The conditional entropy `H_t = H_t(A | T) = Σ_s p_{ts} h_{ts}` is a weighted average, and

```
H_1 − H_0 = Σ_s (p_{1s} + p_{0s})/2 · (h_{1s} − h_{0s})   +   Σ_s (h_{1s} + h_{0s})/2 · (p_{1s} − p_{0s})
            └──────── within-stratum change ────────┘       └──────── composition change ────────┘
```

Both terms are exact (their sum is the raw difference) and symmetric in the two windows. Conditions: a common stratum definition and a within-stratum value on both sides. A stratum present on one side only cannot be filled with zero; the decomposition is then INSUFFICIENT (code 0x0202). The formula does not apply to a marginal entropy, a mutual information or a normalized ratio, which are not stratified weighted averages.

Worked example (Case E):

| swarm | task 1 | task 2 | task shares | within-task entropies |
| --- | --- | --- | --- | --- |
| alpha | `[3,3,3,3]` | `[4,0,0,0]` | 75% / 25% | 2 / 0 bit |
| beta | `[1,1,1,1]` | `[6,6,0,0]` | 25% / 75% | 2 / 1 bit |

| reading | alpha | beta | beta − alpha |
| --- | ---: | ---: | ---: |
| raw `H(A | T)` under each swarm's own composition | 1.50 | 1.25 | −0.25 bit |
| standardized at 50% / 50% | 1.00 | 1.50 | +0.50 bit |

Within-stratum change +0.50 bit, composition change −0.75 bit, raw difference −0.25 bit. The raw reading suggests that beta is "more ordered"; the decomposition shows that beta assigns task 2 *less* crisply than alpha and that the whole raw decrease comes from beta doing more routine work. The standardized comparison is ADJUSTED (0x0301); the raw difference is descriptive; no efficiency claim follows.

### 3.2 Paired-state decomposition

With observation units paired across the two windows and a common condition `C`:

```
H(X_1 | C) − H(X_0 | C) = H(X_1 | X_0, C) − H(X_0 | X_1, C)
```

The paired table `[[2,0],[0,2]]` (every unit kept its state) gives `0 − 0`; `[[1,1],[1,1]]` (every unit re-drawn) gives `1 − 1`. The net change is the same, the update relation is not, and without pairing neither term can be recovered from the marginals. The two decompositions are not added, and neither is called entropy production or export.

### 3.3 Task information (reserved extension)

For an independent task target `Y`, information `M` before an intervention, `E` an input and `M'` the state after:

```
ΔH_Y = H(Y | M') − H(Y | M) = I(Y ; M | M', C) − I(Y ; M' | M, C)
```

With `E` separated, the right-hand side reads "task information not retained minus task information newly added" only when `I(Y ; M' | M, E, C) = 0`. Three interventions on a representation holding useful information `Y` and independent noise `N`:

| intervention | representation entropy | remaining task uncertainty |
| --- | --- | --- |
| delete `N`, keep `Y` | 2 → 1 | 0 → 0 |
| delete `Y` by mistake, keep `N` | 2 → 1 | 0 → 1 |
| replace `N` with correct evidence | 1 → 1 | 1 → 0 |

The first two halve the representation entropy with opposite results. A maintenance record of ERC-8490 says a cycle ran and which layers changed; it does not say which row of this table happened. The extension is reported only where `Y` and a paired sample exist; otherwise it stays empty.

### 3.4 A conditional relation between misassignment and entropy

When every task has one correct role among `K`, the misassignment rate is `e` and errors are spread evenly, Fano's inequality gives `H(A | T, C) ≤ h_2(e) + e · log2(K − 1)` with equality, and the relation between `e` and the conditional entropy is monotone in the better-than-random regime: for `K = 2`, 10%, 25% and 50% give 0.469, 0.811 and 1.000 bit. The conditions are the point: outside them the inequality is a bound, not a value, which is why mismatch is a metric of its own.

## 4. Why these on-chain rules and no others

The registry can check: who controls a series; that an observation is bound to one measure, one scope rule, one window and three commitments; that values fit the measure (count, PPM range, zero outside VALID); that an issuer's claimed standing holds on the ERC-8447 ledger at submission; that a correction keeps its window and series; that a comparison names two current readings of one measure; that a difference appears only under DIRECT or ADJUSTED; that DIRECT has the same scope rule and VALID readings on both sides and a difference within one unit of the stored readings' difference (exact for counts, bytes and seconds); that a reason code belongs to its verdict's class; that ADJUSTED declares its adjustment; that references and annotations are typed, bounded and de-duplicated.

The registry cannot check: that a table is a faithful count, that an entropy was computed correctly, that an evidence reference is real, that a question is well posed, that an adjustment is appropriate, that an objection is justified. Those stay with recomputation clients, policies and readers. The registry's events are named accordingly (`EvidenceAssociated`, `RecomputationAttested`) and never claim verification.

Equal `comparabilityClass` keys select candidates for comparison. They skip nothing: two swarms in one class can still be incomparable on a metric and insufficient on another.

## 5. Standing and boundaries, against the actual ERC-8447 text

- Swarm identifiers are `bytes32`; the subject anchor is `(chainId, registry, bytes32 swarmId)`.
- `isAuthorized(swarmId, REPRESENT, caller)` is the representation check; it says the caller may act for the swarm at that moment, not that the swarm approved the report.
- `memberStatus` is read for `ACTIVE`, `seatEpochOf` is stored; historical roles need their own evidence.
- A `CLOSED` phase constrains regular admission; substitution, departure and external contributions remain possible, and events alone do not show information isolation. The registry snapshots the rule and lets the issuer declare per-direction coverage; a violation claim is an annotation.
- Roster-wide exits (`NOT_CARRIED`, `SWARM_DISSOLVED`) may be lazy: a reader combines phase rules, carried members and `memberStatus` instead of counting `MemberExited` events.
- The reference tests run against the vendored ERC-8447 and ERC-8490 reference registries (ethereum/ERCs @ 70aee83d), not against mocks, for the role checks and the Case B associations.

## 6. Precision and reproducibility

Values are quantized once at the end (×10^6, round half to even). The Python client computes in 40-digit decimal arithmetic; the TypeScript client in IEEE doubles with explicit tie handling. They agree on all 90 checks of the arithmetic vectors and on every byte of the encoding vectors; the Hardhat tests derive the same `measureId`, `seriesId` and `observationId` on-chain. Differences are formed from unrounded operands; a client with only display values reports INSUFFICIENT_PRECISION.

## 7. Scope of the first package

Normative: the four objects, the identifiers, the canonical encodings, `sef:joint-counts/v1`, `sef:share/v1`, the verdict table and reason codes, the lifecycle, the two interfaces. Normative-optional: the two decompositions, the evidence kinds, the band profile. Reserved: task uncertainty and operational efficiency. Not in this version: signed off-chain observations, cross-measure mappings on-chain, any deposit, allowlist or arbitration dependency.

## 8. Revision 1 (2026-12-20)

Two reviews on the Ethereum Magicians thread.

- **DIRECT differences against the stored readings.** Revision 0 stored both readings and their validity but did not check a `DIRECT` entry against them, so anyone could record a `DIRECT` difference that contradicted them (+5 000 000 where the stored difference is −250 000), a `DIRECT` difference over an `UNDEFINED` value, and reason codes of the wrong class. Revision 1 refuses all three: both readings `VALID`, a difference present and within one unit of the stored difference for `MICROBIT` and `PPM` (each stored value is within 0.5 of its unrounded value and the difference is quantized once), exact for `COUNT`, `BYTES` and `SECONDS`; a reason code of the verdict's class below `0x1000`, zero only with `DIRECT`. New errors: `SEF_DirectNeedsValidReadings`, `SEF_DirectDeltaMismatch`, `SEF_ReasonClassMismatch`. `ADJUSTED` differences stay unchecked against the readings; `adjustmentHash` commits to what a recomputation needs. Function signatures, events and interface identifiers are unchanged.
- **Corrections after sealing.** Intended and unchanged: sealing closes a series to new windows, and a correction of an existing window stays possible so that a known error can be fixed in the open. A correction names a `RECORDED` observation and turns it `SUPERSEDED` in the same call, so an observation is corrected at most once and a window's corrections form one chain. The text now says so (Section 4.3), and `test/06-corrections-form-one-chain.spec.ts` pins it.
- **Sepolia.** The revision-1 `SwarmEntropyRegistry` is deployed at `0x780dcB5BDb41E489A6552D0A41Bc58eDC40CD90d` over the unchanged revision-0 measure registry, swarms and ERC-8490 cycle. Cases A–F were run again, a sealed series was corrected twice, and the four inconsistent `DIRECT` entries above were probed on both registries: revision 1 refuses them, revision 0 accepts them. Details: `docs/sepolia-evidence.md`, Revision 1.
