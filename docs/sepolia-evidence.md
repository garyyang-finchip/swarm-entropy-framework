# Sepolia evidence — status: COMPLETE

Two runs on Sepolia (chain id 11155111) from the same deployer, [`0xd05e8d04ab2AADe5B8787E7132fb7a983f3077E6`](https://sepolia.etherscan.io/address/0xd05e8d04ab2AADe5B8787E7132fb7a983f3077E6) (session-generated; key held only in the build session):

- **Revision 1**: 43 transactions, nonces 56–98, blocks 12370969–12370973 (2026-12-19 UTC). The revision-1 `SwarmEntropyRegistry` over the unchanged `SEFMeasureRegistry`; cases A–F again; a sealed series corrected twice; eleven probes of the revision-1 checks. Section [Revision 1](#revision-1).
- **Revision 0**: 56 transactions, nonces 0–55, blocks 12366158–12366197 (2026-12-19 UTC). The first package. Section [Revision 0](#revision-0).

Every transaction has status 1. All counts are the synthetic fixtures of `assets/erc-8568/examples`; they are not measurements of real AI behaviour.

## Revision 1

The machine-readable record is [`deployments/sepolia-rev1.json`](../deployments/sepolia-rev1.json). The raw signed transactions and the probe calls are in `deployments/relay/rev1.json`, what Sepolia returned is in `deployments/relay/sepolia-observed-rev1.json`, and the replay comparison is in `deployments/relay/replay-report-rev1.json`.

### Contracts

| Contract | Address | Deployment |
|---|---|---|
| `SwarmEntropyRegistry` (revision 1) | [`0x780dcB5BDb41E489A6552D0A41Bc58eDC40CD90d`](https://sepolia.etherscan.io/address/0x780dcB5BDb41E489A6552D0A41Bc58eDC40CD90d) | block 12370969, [`0x06a8ca88…`](https://sepolia.etherscan.io/tx/0x06a8ca887de93e59467e24414ecb1620fd91a903dae1d40e91e9543b452da859) |

Reused from revision 0, unchanged: `SEFMeasureRegistry` `0x0a8453DE4807cD9Ca6e7D3bbc7f7ea8f00D01095` and the reference measure, the ERC-8447 `SwarmRegistry` with swarms alpha and beta, and the ERC-8490 `AgentMeditationRegistry` with its cycle (seq 1, reported in block 12366190). The revision-0 `SwarmEntropyRegistry` `0xD8307D6e2473Ff12Fa6aDb67E0e06cd0f664922E` stays deployed; the probes below call both.

### Cases: expected result and value read back from Sepolia

| Case | Expected | Read back on Sepolia |
|---|---|---|
| A — allocation sharpening and role inversion | H(role\|task) 1000000 → 0; the inverted table keeps the entropies, mismatch 0 → 1000000 | after: H(role\|task) 0, mismatch 0; inverted: H(role\|task) 0, mismatch 1000000 |
| B — maintenance window (ERC-8490) | the cycle reported in block 12366190 is associated with the after observation; the comparison stays current and carries a `confounded` annotation | association → registry `0xA44132798BFE5F665dB6D66868c3974aE918c6dF`, ref = cycle seq 1, block 12366190, metric mask 0x7f; comparison state CURRENT |
| C — scope change | parent vs child INCOMPARABLE; common-scope replay ADJUSTED | both recorded (status 1) |
| D — recomputation | three attestations: MATCH, DIVERGENT, MATERIAL_UNAVAILABLE; the observation is not changed | observation status RECORDED |
| E — composition (Kitagawa) | alpha vs beta: ADJUSTED `0x0301`, delta +500000; alpha vs gamma: INSUFFICIENT `0x0202` | alpha vs beta: ADJUSTED `0x0301`, delta +500000; alpha vs gamma: INSUFFICIENT `0x0202`, no delta |
| F — objection and withdrawal | the comparison old vs new reads STALE | comparison state STALE; observation `all-new` WITHDRAWN |
| S — corrections after sealing | the series is sealed, then its window is corrected twice; the corrections form one chain | series SEALED with 3 observations; first: SUPERSEDED by correction 1; correction 1: revises first, SUPERSEDED by correction 2; correction 2: revises correction 1, RECORDED |

All seven meet their expected result. Every comparison of cases A–F is the one computed by the reference client, and each of its `DIRECT` entries passes the revision-1 checks against the stored readings.

#### Transactions of case S

| S | Block | Transaction |
|---|---|---|
| openSeries alpha/sealed corrections | 12370973 | [`0xcddd062f…`](https://sepolia.etherscan.io/tx/0xcddd062f3db5dd815b365c5edc2c05c54306a0f5cec5f14898e92d6bebc3ae6e) |
| record sealed: case-a-before | 12370973 | [`0xb39f55c9…`](https://sepolia.etherscan.io/tx/0xb39f55c99335b5f6d52f95d53466025a3605dd674dc30b4e0d68005729cc85ec) |
| sealSeries (sealed corrections) | 12370973 | [`0x1ae47dc4…`](https://sepolia.etherscan.io/tx/0x1ae47dc42feaa2378b3e08bd9e38f10eae44468860114c2e5fabf53a59dc4a51) |
| record sealed: correction 1 of the window | 12370973 | [`0xeb6ce4c6…`](https://sepolia.etherscan.io/tx/0xeb6ce4c69b7b4b7027e1748fe8b3d4169b943f0bd5b4f6d690ae20a3e3faf2c7) |
| record sealed: correction 2 (of correction 1) | 12370973 | [`0xf3d2a906…`](https://sepolia.etherscan.io/tx/0xf3d2a906b045fca7838b726bec2f31e3a2796249fbc1d6a20908c74a6b3ff3e6) |

The transactions of cases A–F are listed in `deployments/sepolia-rev1.json`, field `cases`.

### Probes: the revision-1 checks on Sepolia

`eth_call` at block 12370973, from the deployer. The first four entries are built on the Case E readings of each registry; the revision-0 column shows what revision 1 closes.

| Probe | Revision 1 | Revision 0 |
|---|---|---|
| `DIRECT` +5000000 on H(role\|task); the stored readings differ by −250000 | `SEF_DirectDeltaMismatch(2, -250000, 5000000)` | accepted |
| `DIRECT` +7 on the entry count; both stored readings are 16 | `SEF_DirectDeltaMismatch(13, 0, 7)` | accepted |
| `DIRECT` on U(task\|role) where gamma's reading is UNDEFINED | `SEF_DirectNeedsValidReadings(5)` | accepted |
| `DIRECT` with reason code `0x0101` | `SEF_ReasonClassMismatch(0, 257)` | accepted |
| `DIRECT` across scope rules (parent vs child) | `SEF_DirectNeedsSameScopeRule(0)` | refused as well (Revision 0, Case C) |
| sealed series: a second correction of the replaced first reading | `SEF_BadRevision(0xc52f9f9d30e9e39b3372665e50f93dcb7c844cdf690fec3300e9ba4e78d23681)` | — |
| sealed series: a new window | `SEF_SeriesSealed(0x7ea8e9349db8f24d1ef0d0aef1cf32e26510fec42bff879867a3f824ece91885)` | — |

### How the run was made, and how it was checked

Same relay as revision 0 (`scripts/evidence-relay-rev1.ts`): the replica first replays the 56 revision-0 transactions at Sepolia's block numbers and timestamps, so that it holds Sepolia's state; the revision-1 transactions are then signed from nonce 56, executed on the replica, broadcast unchanged on Sepolia, and the probes are prepared with the revert data the replica returns.

`scripts/relay-verify-rev1.ts` replays all 99 stored transactions (revision 0, then revision 1) on a fresh replica at Sepolia's block numbers and timestamps and in Sepolia's order, then compares every receipt's logs, fourteen read-backs and the eleven probes with what Sepolia returned. Result: logs identical for 99 of 99 transactions, read-backs identical for 14 of 14, probe outcomes and data identical for 11 of 11 (`allMatch: true`).

Gas: total 136,030,995 for the 43 transactions, of which 28,290,472 for the registry deployment (3,983,154 on the replica), at an effective price of about 0.001 gwei: 0.000136 Sepolia ETH.

The replay check needs no key of the deployer. `scripts/evidence-relay-rev1.ts` regenerates the signed transactions byte for byte only with the deployer key.

```bash
SEF_SIM_PK=<any private key> SEF_REPLAY=1 npx hardhat run scripts/relay-verify-rev1.ts
npx ts-node --transpile-only scripts/make-sepolia-record-rev1.ts
```

### Source verification

The revision-1 `SwarmEntropyRegistry` is verified on Sourcify with an exact match of both creation and runtime bytecode, metadata hash included (2026-12-19, compiler `0.8.28+commit.7893614a`, the standard JSON input of its import closure: 7 sources). Record: [`deployments/sourcify.json`](../deployments/sourcify.json), key `revision1`.

| Contract | Address | Match | Source |
|---|---|---|---|
| `SwarmEntropyRegistry` (revision 1) | `0x780dcB5BDb41E489A6552D0A41Bc58eDC40CD90d` | exact_match (creation and runtime) | [Sourcify](https://repo.sourcify.dev/11155111/0x780dcB5BDb41E489A6552D0A41Bc58eDC40CD90d) |

## Revision 0

Contracts at revision 0. The comparison checks added in revision 1 (DIRECT differences against the stored readings, reason-code classes) are not in this deployment.

56 transactions, nonces 0–55, Sepolia blocks 12366158–12366197 (2026-12-19 UTC), every one with status 1.

The machine-readable record is [`deployments/sepolia.json`](../deployments/sepolia.json). The raw signed transactions of all three phases are in `deployments/relay/phase-3.json` (the files of phases 1 and 2 are its prefixes and are regenerated by the script), what Sepolia returned is in `deployments/relay/sepolia-observed.json`, and the replay comparison is in `deployments/relay/replay-report.json`.

### Contracts

| Contract | Address | Deployment |
|---|---|---|
| `SEFMeasureRegistry` | [`0x0a8453DE4807cD9Ca6e7D3bbc7f7ea8f00D01095`](https://sepolia.etherscan.io/address/0x0a8453DE4807cD9Ca6e7D3bbc7f7ea8f00D01095) | block 12366171, [`0xf355bcc4…`](https://sepolia.etherscan.io/tx/0xf355bcc4f5e4ca9c8414bf613eff6a79e3ce60532b94827d8680513de1f5467a) |
| `SwarmEntropyRegistry` | [`0xD8307D6e2473Ff12Fa6aDb67E0e06cd0f664922E`](https://sepolia.etherscan.io/address/0xD8307D6e2473Ff12Fa6aDb67E0e06cd0f664922E) | block 12366172, [`0xc4028105…`](https://sepolia.etherscan.io/tx/0xc402810593d449c3fcec96a24cbf968de5f28e06c3f86ae80b2301e81b1eea87) |
| ERC-8447 `SwarmRegistry` (vendored reference) | [`0xc313f529fA79A76Fb150D924839EC946e5bAd9b6`](https://sepolia.etherscan.io/address/0xc313f529fA79A76Fb150D924839EC946e5bAd9b6) | [`0xb40d22f6…`](https://sepolia.etherscan.io/tx/0xb40d22f60995cf62af9a39178b57b7ea84bce4d88122fdbedaa44506854ae6e2) |
| ERC-8490 `AgentMeditationRegistry` (vendored reference) | [`0xA44132798BFE5F665dB6D66868c3974aE918c6dF`](https://sepolia.etherscan.io/address/0xA44132798BFE5F665dB6D66868c3974aE918c6dF) | [`0xd9ec4ecf…`](https://sepolia.etherscan.io/tx/0xd9ec4ecf41de91dae0eb468001d9bbc652021cd987edf2b8d146fbbc6b0471df) |
| ERC-8447 libraries `SpecValidator`, `LifecycleLib`, `MembershipLib`, `ResourceLib` | [`0x0F8CEd55706B853766fD50d65149F935a7C80F4c`](https://sepolia.etherscan.io/address/0x0F8CEd55706B853766fD50d65149F935a7C80F4c), [`0x3e12Af38310ef23f3Ca272E0Ea55D2A3D3DC15cb`](https://sepolia.etherscan.io/address/0x3e12Af38310ef23f3Ca272E0Ea55D2A3D3DC15cb), [`0x0efe312F6d528aF3B97f4eED9f7B012fb5f57518`](https://sepolia.etherscan.io/address/0x0efe312F6d528aF3B97f4eED9f7B012fb5f57518), [`0x1dA31c5D0c552Ed52D73E83079894E089fE1f4c3`](https://sepolia.etherscan.io/address/0x1dA31c5D0c552Ed52D73E83079894E089fE1f4c3) | nonces 0–3 |

The ERC-8447 and ERC-8490 registries are the reference implementations vendored unchanged from ethereum/ERCs commit `70aee83d` (import paths only). They are deployed here rather than read from live deployments because every transaction of this run is generated against a local replica before it is broadcast, and a live registry's state cannot be reproduced in the replica.

- Reference measure: `measureId` `0xd9441bb09c4da167ca991fddd8746e093e0227633ae15149de79b33290bbc968`.
- Swarms (ERC-8447, formed by the deployer): alpha `0x8e0fb4eb04c9d1a6275f3181e2e4a7f2332b9a9608ffc348b263725f18291e56`, beta `0x80005fad2e576267c158df845aca107dc5a935af1026a1db5510dc2b509c39fe`. The deployer is admitted, accepts the charter and is activated in both; it submits as `REPRESENTATIVE` (ERC-8447 `REPRESENT` authorization).

### Cases: expected result and value read back from Sepolia

| Case | Expected | Read back on Sepolia |
|---|---|---|
| A — allocation sharpening and role inversion | H(role\|task) 1000000 → 0; the inverted table keeps the entropies, mismatch 0 → 1000000 | after: H(role\|task) 0, mismatch 0; inverted: H(role\|task) 0, mismatch 1000000 |
| B — maintenance window (ERC-8490) | the cycle report is associated with the after observation as `sef.evidence.maintenance-cycle.v1`; the comparison stays current and carries a `confounded` annotation | association → registry `0xA44132798BFE5F665dB6D66868c3974aE918c6dF`, subject = deployer, ref = cycle seq 1, block 12366190, metric mask 0x7f; comparison state CURRENT |
| C — scope change | parent vs child INCOMPARABLE; common-scope replay ADJUSTED; a DIRECT comparison across scope rules is refused | parent vs child recorded as INCOMPARABLE and the replay as ADJUSTED (both accepted, status 1); the DIRECT probe reverts on Sepolia with `SEF_DirectNeedsSameScopeRule(0)` (`0x470c83ef…`) |
| D — recomputation | three attestations: MATCH, DIVERGENT, MATERIAL_UNAVAILABLE; the observation is not changed | observation status RECORDED, role REPRESENTATIVE, boundary GATED |
| E — composition (Kitagawa) | alpha vs beta: ADJUSTED `0x0301`, delta +500000 (raw −250000 = within +500000 + composition −750000); alpha vs gamma: INSUFFICIENT `0x0202` | alpha vs beta: ADJUSTED `0x0301`, delta +500000; alpha vs gamma: INSUFFICIENT `0x0202`, no delta |
| F — objection and withdrawal | after the objection and the withdrawal of `all-new`, the comparison old vs new reads STALE | comparison state STALE; observation `all-new` WITHDRAWN |

All six cases meet their expected result.

#### Transactions per case

Setup (deployments, measure, swarms, ERC-8447 membership): nonces 0–10 and 12–17, blocks 12366158–12366190. The ERC-8490 enrolment (nonce 11) and cycle report (nonce 18) are listed under B.

| A | Block | Transaction |
|---|---|---|
| openSeries alpha/full | 12366191 | [`0xd16d96f7…`](https://sepolia.etherscan.io/tx/0xd16d96f7111cb702b434837da58b1630e041732f3d129f56490ffdf36fe98e74) |
| record case-a-before | 12366191 | [`0x531da5fe…`](https://sepolia.etherscan.io/tx/0x531da5fe8683680b346eb80f291fb964d6a50791e059d0f40fc95a69db2a810c) |
| record case-a-after | 12366191 | [`0x779e98ad…`](https://sepolia.etherscan.io/tx/0x779e98ad7adaf44b22614ea8cb1ddaeeb163775fd8a3d6c65f95c557354bbf50) |
| record case-a-inverted | 12366191 | [`0x69578c71…`](https://sepolia.etherscan.io/tx/0x69578c71c38f927d4eaff74d67694bc5165cc22cd23a16da72fc8c9285bfe924) |
| recordComparison A: before vs after | 12366191 | [`0xcde7c694…`](https://sepolia.etherscan.io/tx/0xcde7c694f58a70fc6f3c5c59231698f6adc3a2ee09fde8828f7fd9faa0660c90) |
| recordComparison A: after vs inverted | 12366191 | [`0x1f8a7d4e…`](https://sepolia.etherscan.io/tx/0x1f8a7d4e5c817f736f0d83987f5813e51a7c1decec715e989b862d2d4f14253c) |

| B | Block | Transaction |
|---|---|---|
| 8490 enroll deployer | 12366173 | [`0xe6a4806f…`](https://sepolia.etherscan.io/tx/0xe6a4806f4671173ac4732bb796c1834daf5fe3e4259d7e5504e60067eb7cf02c) |
| 8490 report cycle (layer 1 clean) | 12366190 | [`0xcbff4404…`](https://sepolia.etherscan.io/tx/0xcbff44045a042a06dd95606a3758ebd423b649a0c23c701ff0d21285e5839ddb) |
| openSeries beta/full (case B) | 12366191 | [`0xe455d542…`](https://sepolia.etherscan.io/tx/0xe455d542bb828dafeb177554a513b5ebd0fa03beb9cd2afcf65eee3ef8868f1c) |
| record case-b-before | 12366191 | [`0x48e39dd1…`](https://sepolia.etherscan.io/tx/0x48e39dd144f7de3a1b1d3f0f51fdc4a3a4b43fda5b950e3ab6aada38a1cf254e) |
| record case-b-after | 12366192 | [`0xd4da718e…`](https://sepolia.etherscan.io/tx/0xd4da718e52c422956ebf92ef79fb258dca526ec143dacd74f13880e03bcdeb5d) |
| associate maintenance cycle with case-b-after | 12366197 | [`0x55bc8eed…`](https://sepolia.etherscan.io/tx/0x55bc8eedf1b23f7fc9e572df7db673d76dc50f6a72b333873d6b85f81d4af645) |
| recordComparison B: before vs after across the maintenance window | 12366197 | [`0x390b9231…`](https://sepolia.etherscan.io/tx/0x390b9231f65871ece7a659ef0771fdbedd3b4ec1ce61a8543021cf3d614e3279) |
| annotate comparison B as confounded | 12366197 | [`0xeb183776…`](https://sepolia.etherscan.io/tx/0xeb18377613d1e24dc7eaa5d461f2b12653ecc51ee16a39c86c085182d5efe8a0) |

| C | Block | Transaction |
|---|---|---|
| openSeries alpha/task-1 child | 12366192 | [`0x2201508f…`](https://sepolia.etherscan.io/tx/0x2201508f9ac8671b448939a72c32988525561cbb24e0eb40576268e113a40dad) |
| record case-c-child-task1 | 12366192 | [`0xe8de6ef8…`](https://sepolia.etherscan.io/tx/0xe8de6ef88acf9078d5c78914a8c99492d0457bdaa70ca53183aa316cd61bb85e) |
| recordComparison C: parent vs child (INCOMPARABLE) | 12366192 | [`0xce76cd07…`](https://sepolia.etherscan.io/tx/0xce76cd072a616f1a0e4af8801890427ca08f98ccf0d5e2ec465dbb5870073b93) |
| openSeries alpha/retained-group replay | 12366192 | [`0xe9347f7f…`](https://sepolia.etherscan.io/tx/0xe9347f7f6bffd00839abe1724dcb13a846bc8af0b0e5d101ecf401f3cc179d2e) |
| record case-c-replay-before | 12366192 | [`0x20045c36…`](https://sepolia.etherscan.io/tx/0x20045c363f0743bf741c0e196718e8091ef783a84af8cda16277ee9d12ebbc63) |
| record case-c-replay-after | 12366192 | [`0x2e7de74d…`](https://sepolia.etherscan.io/tx/0x2e7de74d82115d8ce0fa0bce1821c7180ed84024fac7ebbaa50ce3a21523a502) |
| recordComparison C: replay before vs after (ADJUSTED) | 12366192 | [`0x06ad6108…`](https://sepolia.etherscan.io/tx/0x06ad6108c02b38754fca7b3a7eb79c4124d743ea37dcd635758701ef0ee2ce42) |

| D | Block | Transaction |
|---|---|---|
| openSeries alpha/case D | 12366193 | [`0xd1cd5654…`](https://sepolia.etherscan.io/tx/0xd1cd5654d90a6eec40ec396fc0feab2ddda27d9bee5e05338a2f1c579073d7c5) |
| record case-d (alpha fixture) | 12366193 | [`0x331de9c3…`](https://sepolia.etherscan.io/tx/0x331de9c32c8e17612be36ba644a28bba4e5fef54112095c02f10027936dd74d0) |
| attestRecomputation MATCH (from counts) | 12366193 | [`0xeae35ec0…`](https://sepolia.etherscan.io/tx/0xeae35ec0a746789af366c5ecbb98bd2e21481ca3b4526d4d5d685ef205dc1484) |
| attestRecomputation DIVERGENT (one cell changed) | 12366193 | [`0x46b4ccb9…`](https://sepolia.etherscan.io/tx/0x46b4ccb95dbb9a13c60b86ca54433b626e2170a531fd99a49fabe0e60c10f6d9) |
| attestRecomputation MATERIAL_UNAVAILABLE | 12366193 | [`0x9229e65a…`](https://sepolia.etherscan.io/tx/0x9229e65aa4637139ff91b973e35a68ff803a6425ef7413348e485148029843af) |

| E | Block | Transaction |
|---|---|---|
| openSeries alpha/case E | 12366193 | [`0xb92f2b94…`](https://sepolia.etherscan.io/tx/0xb92f2b94ca58a04439736f04142ebab3fdce3602e0075977cb77a50fb11395f0) |
| openSeries beta/case E | 12366193 | [`0x23862202…`](https://sepolia.etherscan.io/tx/0x2386220228b2ecfb7c168e05ac5bd7cb20890039ef83290ee4c5a14a2f185b42) |
| record case-e-swarm-alpha | 12366193 | [`0xd99e9564…`](https://sepolia.etherscan.io/tx/0xd99e9564b09efb67f39e159076d74a4a386c54a7b6e4be3f28e71f30dfc21414) |
| record case-e-swarm-beta | 12366194 | [`0x7b4aeaf1…`](https://sepolia.etherscan.io/tx/0x7b4aeaf1334c18149c1922b10cf42efcada976b72606a58c10d7c2040bbe13d3) |
| record case-e-swarm-gamma | 12366194 | [`0x6744d831…`](https://sepolia.etherscan.io/tx/0x6744d8316510c380d3d2d2b12cdff791685ee8104a8b8b80cead83239a0d27e0) |
| recordComparison E: alpha vs beta standardized | 12366194 | [`0x07f5f1b9…`](https://sepolia.etherscan.io/tx/0x07f5f1b912637db9138409b20d1d130a89f41f2022f4ba7ed6d86440b337da41) |
| recordComparison E: alpha vs gamma (missing stratum) | 12366194 | [`0x184dc698…`](https://sepolia.etherscan.io/tx/0x184dc698652d8ace588afa8e697880a6814d20cc3d061f0e31baed5a570d641b) |

| F | Block | Transaction |
|---|---|---|
| openSeries beta/case F | 12366194 | [`0x3eb9c05f…`](https://sepolia.etherscan.io/tx/0x3eb9c05f512afdb77caa055a14e97eb420b3e40972e0c716e242f35ca1b14b7c) |
| record case-f-all-old | 12366194 | [`0x6c408afd…`](https://sepolia.etherscan.io/tx/0x6c408afd5501863e2cee52690224268e03c502de376b421c42f76ea43e9b7958) |
| record case-f-all-new | 12366194 | [`0x64589041…`](https://sepolia.etherscan.io/tx/0x645890415375c8a3444193d4c117ae370b9381177b2acf2ac8f2bf028478206e) |
| recordComparison F: old vs new | 12366194 | [`0x58c2130e…`](https://sepolia.etherscan.io/tx/0x58c2130ee4ad1be1e97e1d9b6c89cc2ff07688a1e3d07286e6627851f1e9b247) |
| annotate objection on case-f-all-new | 12366194 | [`0x63ac93e4…`](https://sepolia.etherscan.io/tx/0x63ac93e40b899057646add8383cd60bb4e5493675607b38cdaafeb4493c26326) |
| withdraw case-f-all-new | 12366194 | [`0xacfd7215…`](https://sepolia.etherscan.io/tx/0xacfd72154a2e44f06af9e661bcb61efa5c4bb87b23b792fc8849d426e55de530) |

### How the run was made, and how it was checked

The build session can sign but cannot reach a Sepolia RPC, so the run used a relay (`scripts/evidence-relay.ts`):

1. Every transaction is signed in the session with an explicit nonce, gas limit and fees, executed on a local replica (chain id 11155111, same key, same nonces, so contract addresses and record identifiers are identical), and stored as a raw signed transaction.
2. The raw transactions are broadcast unchanged on Sepolia, in nonce order, through a browser connected to `https://ethereum-sepolia-rpc.publicnode.com`. The run has three phases because two inputs exist only on Sepolia: the timestamp of the ERC-8490 enrolment block (the cycle report's window is set from it) and the block of the cycle report (the Case B evidence reference points to it).
3. `scripts/relay-verify.ts` replays the 56 stored transactions on a fresh replica at Sepolia's block numbers and timestamps and in Sepolia's order, then compares every receipt's logs, ten read-backs and the DIRECT probe with what Sepolia returned.

Result of step 3: logs identical for 56 of 56 transactions, read-backs identical for 10 of 10, DIRECT probe revert data identical (`allMatch: true`).

Gas: Sepolia now prices state creation far above the replica's schedule (`SpecValidator` deployment: 4,176,080 gas on Sepolia against 608,214 on the replica; `LifecycleLib`: 30,640,891, above the 2^24 per-transaction cap, which Sepolia accepted). Gas used is the only field that differs between Sepolia and the replica. Total 264,911,936 gas (147,593,035 of it deployments) at an effective price of about 0.001 gwei: 0.000265 Sepolia ETH.

The replay check runs from the stored signed transactions and does not depend on the current sources. `scripts/evidence-relay.ts` regenerates those transactions byte for byte only from the revision-0 sources (repository commit `6a5faf8`).

To repeat the check:

```bash
SEF_SIM_PK=<any private key> SEF_REPLAY=1 npx hardhat run scripts/relay-verify.ts
npx ts-node --transpile-only scripts/make-sepolia-record.ts
```

### Source verification

All eight deployed contracts are verified on Sourcify with an exact match of both creation and runtime bytecode, metadata hash included (2026-12-19, compiler `0.8.28+commit.7893614a`, the standard JSON input of this repository's build). Record: [`deployments/sourcify.json`](../deployments/sourcify.json).

| Contract | Address | Match | Source |
|---|---|---|---|
| `SpecValidator` | `0x0F8CEd55706B853766fD50d65149F935a7C80F4c` | exact_match (creation and runtime) | [Sourcify](https://repo.sourcify.dev/11155111/0x0F8CEd55706B853766fD50d65149F935a7C80F4c) |
| `LifecycleLib` | `0x3e12Af38310ef23f3Ca272E0Ea55D2A3D3DC15cb` | exact_match (creation and runtime) | [Sourcify](https://repo.sourcify.dev/11155111/0x3e12Af38310ef23f3Ca272E0Ea55D2A3D3DC15cb) |
| `MembershipLib` | `0x0efe312F6d528aF3B97f4eED9f7B012fb5f57518` | exact_match (creation and runtime) | [Sourcify](https://repo.sourcify.dev/11155111/0x0efe312F6d528aF3B97f4eED9f7B012fb5f57518) |
| `ResourceLib` | `0x1dA31c5D0c552Ed52D73E83079894E089fE1f4c3` | exact_match (creation and runtime) | [Sourcify](https://repo.sourcify.dev/11155111/0x1dA31c5D0c552Ed52D73E83079894E089fE1f4c3) |
| `SwarmRegistry` | `0xc313f529fA79A76Fb150D924839EC946e5bAd9b6` | exact_match (creation and runtime) | [Sourcify](https://repo.sourcify.dev/11155111/0xc313f529fA79A76Fb150D924839EC946e5bAd9b6) |
| `AgentMeditationRegistry` | `0xA44132798BFE5F665dB6D66868c3974aE918c6dF` | exact_match (creation and runtime) | [Sourcify](https://repo.sourcify.dev/11155111/0xA44132798BFE5F665dB6D66868c3974aE918c6dF) |
| `SEFMeasureRegistry` | `0x0a8453DE4807cD9Ca6e7D3bbc7f7ea8f00D01095` | exact_match (creation and runtime) | [Sourcify](https://repo.sourcify.dev/11155111/0x0a8453DE4807cD9Ca6e7D3bbc7f7ea8f00D01095) |
| `SwarmEntropyRegistry` | `0xD8307D6e2473Ff12Fa6aDb67E0e06cd0f664922E` | exact_match (creation and runtime) | [Sourcify](https://repo.sourcify.dev/11155111/0xD8307D6e2473Ff12Fa6aDb67E0e06cd0f664922E) |
