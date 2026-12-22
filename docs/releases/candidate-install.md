<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# Verify a published candidate

Before candidate publication, capture the stable tag, GitHub release and npm
`latest`. Dispatch the Release workflow on the candidate branch with its rc
tag. After it finishes, record the repository, PR, checked head SHA, immutable
candidate tag, exact rc version, registry and dist-tag. Verify that the run's
full checks passed for that SHA. Match the publisher run and npm provenance to
the same source and trusted workflow. Verify the candidate dist-tag points to
the rc version. Compare `latest`, the stable tag and the GitHub release with
the recorded values.

For each consumer, set `package` to its published name and `version` to its
exact `MAJOR.MINOR.PATCH-rc.N`, and `registry` to the publisher's npm
registry URL. Use a fresh
directory outside every checkout. Install only the consumer named in the
acceptance record. The following commands exercise a local production prefix.

```sh
prefix=$(mktemp -d)
cd "$prefix"
printf '%s\n' '{"private":true}' > package.json
export npm_config_registry="$registry"
npm view "$package@$version" version dist.integrity dist.attestations --json
npm install --global=false --prefix "$prefix" --package-lock=true \
  --save-exact --omit=dev --include=prod --include=peer \
  --include=optional --ignore-scripts=false --legacy-peer-deps=false \
  "$package@$version"
npm ls --all --omit=dev --json
```

Compare the installed versions, resolved registry URLs and integrity hashes
in `package-lock.json` with the intended transitive candidate set. Reject
checkout paths and workspace links. Identify which peers the published
dependency graph supplies. From the installed consumer, resolve its own copy
of Cligent and call `getAgentRuntimeReadiness` for Claude, Codex and OpenCode
(use external mode for the OpenCode SDK). Match each supplied SDK and version
authority to its installed tree. For Cligent installed alone, all three SDKs
must be absent. For a consumer that declares an SDK, check its adapter through
that consumer. A repair command or extra SDK installation would change the
graph being verified.

Save the publisher run, registry metadata, dependency tree, lockfile and
readiness results with the acceptance record. Record failed and skipped
checks explicitly. Remove the temporary prefix after saving the evidence.
Repeat affected checks on a new candidate after source or packaged-code
changes. Stable publication follows its own gates. See
[the release specification](../../specs/packages/release.md#release-23).
