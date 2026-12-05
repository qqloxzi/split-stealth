pragma circom 2.1.8;

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";

template Note() {
    signal input amount;
    signal input owner;
    signal input blinding;
    signal output commitment;

    component range = Num2Bits(96);
    range.in <== amount;
    signal inner <== Poseidon(2)([owner, blinding]);
    signal leaf <== Poseidon(2)([amount, inner]);
    signal empty <== IsZero()(amount);
    commitment <== (1 - empty) * leaf;
}

template Spend(depth) {
    signal input root;
    signal input nullifier;
    signal input outputCommitments[2];
    signal input withdrawal;
    signal input context;

    signal input spendingKey;
    signal input inputBlinding;
    signal input inputAmount;
    signal input index;
    signal input siblings[depth];
    signal input outputAmounts[2];
    signal input outputOwners[2];
    signal input outputBlindings[2];

    // Include the payout and both ciphertexts in the public statement via the
    // contract-computed context. The bit constraints bind it to the proof.
    component contextBits = Num2Bits_strict();
    contextBits.in <== context;
    component withdrawalBits = Num2Bits(96);
    withdrawalBits.in <== withdrawal;

    signal owner <== Poseidon(1)([spendingKey]);
    signal leaf <== Note()(inputAmount, owner, inputBlinding);
    signal inputEmpty <== IsZero()(inputAmount);
    inputEmpty === 0;
    signal expectedNullifier <== Poseidon(3)([spendingKey, inputBlinding, index]);
    nullifier === expectedNullifier;

    component direction = Num2Bits(depth);
    direction.in <== index;
    signal nodes[depth + 1];
    signal left[depth];
    signal right[depth];
    nodes[0] <== leaf;
    for (var level = 0; level < depth; level++) {
        left[level] <== nodes[level] + direction.out[level] * (siblings[level] - nodes[level]);
        right[level] <== siblings[level] + nodes[level] - left[level];
        nodes[level + 1] <== Poseidon(2)([left[level], right[level]]);
    }
    nodes[depth] === root;

    signal commitments[2];
    for (var i = 0; i < 2; i++) {
        commitments[i] <== Note()(outputAmounts[i], outputOwners[i], outputBlindings[i]);
        outputCommitments[i] === commitments[i];
    }
    inputAmount === outputAmounts[0] + outputAmounts[1] + withdrawal;
}

component main {public [root, nullifier, outputCommitments, withdrawal, context]} = Spend(16);
