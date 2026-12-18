# Filing steps

Status 2026-12-19: repository up, Magicians topic 30836 posted, PR ethereum/ERCs#2399 open, number **ERC-8568** assigned; the rename package (`ERCS/erc-8568.md`, `assets/erc-8568/`) replaces the placeholder files on the branch and in the repository.

Order used for the earlier proposals of this line: public repository → Magicians thread → `discussions-to` → fork branch cut from `ethereum/ERCs` master → PR → PR link into the first post → number assignment → rename package.

## 1. Public repository

Create `github.com/garyyang-finchip/swarm-entropy-framework` (public, CC0-1.0 via the license picker) and upload the repository package through the web UI. Nested dotfiles are dropped by folder uploads; this package has none below the root (`.gitignore` only).

Verify after upload:

```bash
git clone https://github.com/garyyang-finchip/swarm-entropy-framework
cd swarm-entropy-framework && npm install && npx hardhat test
python3 -I clients/python/sef_recompute.py vectors assets/erc-8568/vectors/math-vectors.json
```

## 2. Magicians thread

Post `docs/magicians-post.md` in the ERCs category. Send the topic URL back; it becomes `discussions-to` in the ERC text (repository and filing package), replacing `https://ethereum-magicians.org/t/placeholder`. Done 2026-12-19: topic 30836, PR #2399.

## 3. Fork branch and PR

1. On `ethereum/ERCs` master open `ERCS/`, choose **Add file → Create new file**, name it `ERCS/erc-8568.md`, paste the ERC text, choose **Create a new branch for this commit and start a pull request**, name the branch `add-erc-swarm-entropy-framework`, commit. Do not open the PR yet.
2. Check the branch: `https://github.com/ethereum/ERCs/compare/master...garyyang-finchip:ERCs:add-erc-swarm-entropy-framework` must show one file.
3. Upload the folder `ercs-pr-package/assets/erc-8568/` onto the branch at `assets/erc-8568/` (web UI, a few files per commit). The branch must then equal upstream master plus exactly the files of `ercs-pr-package/`.
4. Open the PR from `add-erc-swarm-entropy-framework` to `ethereum/ERCs:master`, title **Add ERC: Swarm Entropy Framework**, body:

```
Reproducible entropy measurements and comparison rules for swarm organization, diversity and information propagation.

Discussion: <Magicians topic URL>
Reference implementation and tests: https://github.com/garyyang-finchip/swarm-entropy-framework
Requires: 165, 8447
```

5. Add the PR link to the Magicians first post. CI: eipw, Markdown Linter, HTMLProofer must be green; the "Markdown Linter" annotation noise seen on every ERC PR is not a failure.

## 4. Number assignment

The editor assigns a number in a review conversation on the ERC file. Answer inside that conversation after CI is green and resolve it. Then run

```bash
python3 scripts/make-filing-package.py --number N
```

and upload the renamed package (`ERCS/erc-N.md`, `assets/erc-N/`, links `../assets/eip-N/`, `discussions-to` updated to the renamed topic) to the branch, deleting the placeholder files; apply the same rename to the repository. For ERC-8568 this was done with the v0.2.0 delta.

## 5. Sepolia evidence

Independent of filing. Deployer `0xd05e8d04ab2AADe5B8787E7132fb7a983f3077E6`; see `docs/sepolia-evidence.md`.
