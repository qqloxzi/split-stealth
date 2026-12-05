#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

artifacts=shielded/artifacts
mkdir -p "$artifacts"
bin=node_modules/.bin
"$bin/circom2" shielded/circuits/spend.circom --O2 --r1cs --wasm -l node_modules -o "$artifacts"

if [[ -z ${SHIELDED_PTAU:-} ]]; then
  # Local ceremony for development only.
  if [[ ! -s "$artifacts/test14-phase2.ptau" ]]; then
    "$bin/snarkjs" powersoftau new bn128 14 "$artifacts/test14-phase1-initial.ptau"
    "$bin/snarkjs" powersoftau contribute "$artifacts/test14-phase1-initial.ptau" \
      "$artifacts/test14-phase1.ptau" --name="Local demo" -e="$(openssl rand -hex 64)"
    "$bin/snarkjs" powersoftau prepare phase2 "$artifacts/test14-phase1.ptau" "$artifacts/test14-phase2.ptau"
  fi
  SHIELDED_PTAU="$artifacts/test14-phase2.ptau"
fi
"$bin/snarkjs" groth16 setup "$artifacts/spend.r1cs" "$SHIELDED_PTAU" "$artifacts/spend-initial.zkey"
"$bin/snarkjs" zkey contribute "$artifacts/spend-initial.zkey" "$artifacts/spend.zkey" \
  --name="Local demo" -e="$(openssl rand -hex 64)"
"$bin/snarkjs" zkey export solidityverifier "$artifacts/spend.zkey" "$artifacts/SpendVerifier.sol"
