# Magicians first post (draft)

**Title (after number assignment):** ERC-8568: Swarm Entropy Framework

**Original title:** [DRAFT ERC] Swarm Entropy Framework — reproducible entropy measurements and comparison rules for swarm organization, diversity and information propagation

**Category:** ERCs

---

**Swarm Entropy Framework (SEF)** defines a registry and a measurement format for comparing how swarms allocate work, maintain diversity and propagate information. Each observation binds a versioned measurement rule to a specific scope, time window and evidence set. Comparisons identify which quantities can be compared directly, which require a declared adjustment and which lack sufficient evidence. Changes in entropy, related interventions and task outcomes are reported separately.

- Draft text and reference implementation: https://github.com/garyyang-finchip/swarm-entropy-framework
- ethereum/ERCs PR: https://github.com/ethereum/ERCs/pull/2399
- Requires: ERC-165, ERC-8447. ERC-8490 maintenance cycles and ERC-8489 information-flow records are reached through typed evidence references; they are not dependencies.

**Why a measurement layer.** The same organizational entropy reading can correspond to completely different divisions of labour and propagation outcomes. Eight items split four to one role and four to another have the same role entropy whether every item went to the right role or every item went to the wrong one; a swarm in which one agent does everything has zero allocation entropy; a group whose task mix shifted toward routine work shows a lower conditional entropy without having organized anything better. SEF lets two mutually distrusting implementations recover the observed objects and their joint distribution, decide item by item whether two observations support a stated conclusion, and recognize an apparent entropy decrease that is really a change of task composition.

**Four records, three attachments.**

| Record | Holds |
| --- | --- |
| Measure | an immutable, content-addressed measurement rule: metrics, algorithms, units on-chain; axes, classification, strata, exclusions, evidence requirements in a descriptor committed by hash |
| Series | one controller's plan over one subject (an ERC-8447 swarm, checked, or an external reference, unverified), one measure, one scope rule; child series record a restriction and its basis |
| Observation | one window: committed integer joint tables, evidence and results; per-metric values with validity; the issuer's standing toward the swarm at submission (`EXTERNAL`, `SWARM_ACCOUNT`, `REPRESENTATIVE`, `MEMBER`, read from the ERC-8447 ledger); declared flow coverage per direction |
| Comparison | two observations, a question, a policy, and per metric `DIRECT`, `ADJUSTED`, `INCOMPARABLE` or `INSUFFICIENT`, with a difference only under the first two |
| Recomputation / Association / Annotation | what a third party found when it recomputed; a typed reference to a seat change, a maintenance cycle, an information flow, a selection, a resource change; a note or objection — none of them changes any record |

**Rules the registry enforces.** Only the controller writes to its series. Every observation is bound to one measure, one scope rule, one window and three commitments. A difference is recorded only where the verdict admits one. A `DIRECT` verdict needs the same scope rule on both sides, so a restriction never answers "did the parent improve" directly; the permitted route is a replay of the same retained group. A `DIRECT` difference must also agree with the two stored readings — both `VALID`, within one unit for microbits and ppm, exact for counts — and every reason code must belong to its verdict's class (revision 1). A correction supersedes the reading it names, so each window's corrections form one chain, also after the series is sealed. A withdrawn or superseded observation makes every comparison over it `STALE` at read time. Identity is checked at submission and never remembered.

**Two sentences from the specification.** An implementation MUST NOT infer task improvement solely from a decrease in an entropy metric. An intervention reference alone MUST NOT be treated as evidence of the magnitude, direction or causal effect of a change.

**Mathematics.** Discrete Shannon entropy in base 2 over integer counts; normalization by the pre-declared category count; values quantized once to microbits / ppm with ties to even; differences formed before rounding. Two optional, exact decompositions: the Kitagawa symmetric decomposition of a stratified conditional entropy into within-stratum and composition change, and the paired-state decomposition `H(X1|C) − H(X0|C) = H(X1|X0,C) − H(X0|X1,C)`. Worked case: two swarms with the same measure and scope rule where the raw H(role | task) falls by 0.25 bit while the within-task term rises by 0.50 bit and task composition accounts for −0.75 bit — the standardized comparison is `ADJUSTED`, the raw difference is descriptive, and no efficiency claim follows.

**What is not claimed.** No closed-boundary law of monotone entropy, no universal diversity bound, no five-term entropy balance, no organicity or efficiency score. The design notes in the repository list the statements removed from the first draft and why.

**Reference package.** Two registries (Solidity 0.8.28); two independent recomputation clients (Python, decimal arithmetic; TypeScript, doubles) that agree on 90 arithmetic checks and on every byte of the encoding vectors; 32 tests that run cases A–F against the vendored ERC-8447 and ERC-8490 reference registries rather than mocks; JSON schemas for the descriptor, manifest and policy. Sepolia evidence (2026-12-19, revision 0 contracts): `SEFMeasureRegistry` `0x0a8453DE4807cD9Ca6e7D3bbc7f7ea8f00D01095` and `SwarmEntropyRegistry` `0xD8307D6e2473Ff12Fa6aDb67E0e06cd0f664922E`, over the vendored ERC-8447 and ERC-8490 reference registries; cases A–F run end to end in 56 transactions (blocks 12366158–12366197) and every expected result is met. Case E reads `ADJUSTED` `0x0301` with +500000 microbits against the other swarm and `INSUFFICIENT` `0x0202` against the swarm with a missing stratum; the cross-scope `DIRECT` probe reverts with `SEF_DirectNeedsSameScopeRule`; the Case F comparison reads `STALE` after the withdrawal. A block-exact local replay reproduces every log and read-back. Transactions and values: [docs/sepolia-evidence.md](https://github.com/garyyang-finchip/swarm-entropy-framework/blob/main/docs/sepolia-evidence.md).

**Review focus.** (1) Case E — does the protocol identify the direction reversal caused by task composition? (2) Case B — can a maintenance registration be mistaken for an improvement? (3) Case F — does a withdrawn reading leave any usable stale comparison? Comments on the per-metric verdict table, the reason codes and the evidence-reference kinds are welcome.
