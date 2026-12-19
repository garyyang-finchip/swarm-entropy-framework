# ERC-8568: Swarm Entropy Framework (SEF)

Reproducible entropy measurements and comparison rules for swarm organization, diversity and information propagation.

- ERC draft: [`ERCS/erc-8568.md`](ERCS/erc-8568.md) (number ERC-8568 assigned on PR #2399, 2026-12-19)
- Discussion: [Ethereum Magicians topic 30836](https://ethereum-magicians.org/t/erc-8568-swarm-entropy-framework/30836)
- Filing: [ethereum/ERCs PR #2399](https://github.com/ethereum/ERCs/pull/2399)
- Requires: ERC-165, ERC-8447 (native subjects are ERC-8447 swarms). ERC-8490 maintenance cycles and ERC-8489 information-flow records are reached through typed evidence references, not dependencies.

## What it is

A **measure** is an immutable, content-addressed measurement rule (metrics, algorithms, units; axes, classification, strata, exclusions, evidence requirements in a descriptor document). A **series** is one controller's plan to observe one subject under one measure and one scope rule. An **observation** commits the integer joint tables of one window, the evidence set and the results, and records the issuer's standing toward the subject at submission. A **comparison** answers a stated question under a stated policy with one verdict per metric — DIRECT, ADJUSTED, INCOMPARABLE or INSUFFICIENT — and a difference only where the verdict admits one.

Counts are primary and everything else is recomputable; an entropy change proves neither improvement nor cause; a restriction is not an improvement; a withdrawn reading makes every comparison over it stale.

## Layout

```
ERCS/erc-8568.md                     the ERC text
assets/erc-8568/
  contracts/                         SEFMeasureRegistry, SwarmEntropyRegistry, SEFTypes, SEFErrors, interfaces/, upstream/erc8447 (vendored interface)
  clients/python/sef_recompute.py    recomputation client A (40-digit decimal arithmetic, eth-abi + pycryptodome)
  clients/ts/sef-recompute.ts        recomputation client B (IEEE doubles, ethers v6) — independent of A
  schemas/                           measure descriptor, observation manifest, comparison policy
  examples/                          reference measure, manifests of cases A-F, comparison policies (synthetic fixtures)
  vectors/                           math-vectors.json, encoding-vectors.json, interface-ids.json
contracts/                           Hardhat sources: the SEF contracts plus test fixtures (vendored ERC-8447 and ERC-8490 reference registries)
test/                                32 tests: identifiers, identity against the real ERC-8447 registry, cases A-F, lifecycle and failure semantics, DIRECT differences and reason codes, corrections
scripts/                             example generator, encoding-vector generator and checker, filing-package builder, Sepolia evidence run (direct and relayed), replay check
docs/                                design notes, Magicians first post, filing steps, Sepolia evidence
deployments/                         local rehearsal, Sepolia records (revisions 0 and 1), relay transactions and replay reports
```

`assets/erc-8568/contracts` is the filing copy of `contracts/` without the test fixtures; `scripts/make-filing-package.py` rebuilds `ercs-pr-package/` from the sources.

## Reproduce

```bash
npm install                                   # Hardhat 2, ethers v6, solc-js 0.8.28 (no compiler download needed)
npx hardhat test                              # 32 tests, cases A-F against the vendored ERC-8447 / ERC-8490 registries
pip install eth-abi pycryptodome
python3 -I clients/python/sef_recompute.py vectors assets/erc-8568/vectors/math-vectors.json      # 90 checks
npx ts-node --transpile-only clients/ts/sef-recompute.ts vectors assets/erc-8568/vectors/math-vectors.json
python3 -I scripts/check-encoding-vectors.py  # Python re-derives every byte-level vector the TypeScript client wrote
```

Recompute an observation and compare two:

```bash
M=assets/erc-8568/examples/measure-reference-v1.json
E=assets/erc-8568/examples
python3 -I clients/python/sef_recompute.py recompute --measure $M --manifest $E/case-e-swarm-alpha.json
npx ts-node --transpile-only clients/ts/sef-recompute.ts compare --measure $M --left $E/case-e-swarm-alpha.json --right $E/case-e-swarm-beta.json --policy $E/policy-case-e-standardized.json
```

The Case E comparison shows the raw H(role | task) difference of −0.25 bit decomposed into +0.50 bit within task classes and −0.75 bit of task composition, and the standardized (ADJUSTED) difference of +0.50 bit.

## Revisions

- **Revision 1 (2026-12-20).** A `DIRECT` comparison entry is checked against the two stored readings: both `VALID`, a difference present and within one unit of the stored difference (exact for counts, bytes and seconds); reason codes must belong to their verdict's class. The text states that corrections remain possible after sealing and form one chain per window. Function signatures, events and interface identifiers are unchanged. Details: `docs/design-notes.md` Section 8.
- **Revision 0 (2026-12-18).** First package.

## Deployments

Sepolia (chain id 11155111), 2026-12-19, revision 1 registry over the revision-0 measure registry: cases A-F again, a sealed series corrected twice, every expected result met; the revision-1 checks refuse the four inconsistent `DIRECT` entries that the revision-0 registry accepts:

| Contract | Address |
|---|---|
| `SwarmEntropyRegistry` (revision 1) | `0x780dcB5BDb41E489A6552D0A41Bc58eDC40CD90d` |

Verified on Sourcify with an exact match (`deployments/sourcify.json`, key `revision1`). Record: [`deployments/sepolia-rev1.json`](deployments/sepolia-rev1.json).

Sepolia (chain id 11155111), 2026-12-19, revision 0 contracts, cases A-F run end to end, every expected result met:

| Contract | Address |
|---|---|
| `SEFMeasureRegistry` | `0x0a8453DE4807cD9Ca6e7D3bbc7f7ea8f00D01095` |
| `SwarmEntropyRegistry` | `0xD8307D6e2473Ff12Fa6aDb67E0e06cd0f664922E` |
| ERC-8447 `SwarmRegistry` (vendored reference) | `0xc313f529fA79A76Fb150D924839EC946e5bAd9b6` |
| ERC-8490 `AgentMeditationRegistry` (vendored reference) | `0xA44132798BFE5F665dB6D66868c3974aE918c6dF` |

All eight deployed contracts are verified on Sourcify with an exact match (`deployments/sourcify.json`).

Transactions, blocks, expected results next to the values read back, and the replay check: [`docs/sepolia-evidence.md`](docs/sepolia-evidence.md) and [`deployments/sepolia.json`](deployments/sepolia.json). The local rehearsal is `deployments/hardhat.json`.

## License

CC0-1.0. Files under `contracts/upstream/` and `contracts/fixtures/` are vendored unchanged (except import paths) from ethereum/ERCs commit 70aee83d1dbde33f42263f0260279782dc0906e1 and keep their CC0 license.
