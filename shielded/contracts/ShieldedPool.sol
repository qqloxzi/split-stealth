// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

interface IPoseidon {
    function poseidon(uint256[2] calldata inputs) external pure returns (uint256);
}

interface ISpendVerifier {
    function verifyProof(
        uint256[2] calldata a,
        uint256[2][2] calldata b,
        uint256[2] calldata c,
        uint256[6] calldata inputs
    ) external view returns (bool);
}

/// @notice Experimental native-MON shielded pool for test networks.
contract ShieldedPool {
    uint256 public constant FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    uint256 public constant DEPTH = 16;
    uint256 public constant CIPHERTEXT_BYTES = 125;

    IPoseidon public immutable hasher;
    ISpendVerifier public immutable verifier;
    uint256 public nextIndex;
    uint256 public root;
    mapping(uint256 => bool) public knownRoots;
    mapping(uint256 => bool) public spent;
    uint256[DEPTH] private zeros;
    uint256[DEPTH] private frontier;

    struct Proof {
        uint256[2] a;
        uint256[2][2] b;
        uint256[2] c;
    }

    error InvalidDeposit();
    error InvalidOutput();
    error InvalidProof();
    error InvalidWithdrawal();
    error UnknownRoot();
    error AlreadySpent();
    error TreeFull();
    error PayoutFailed();

    event NoteInserted(uint256 indexed index, uint256 indexed commitment, bytes ciphertext);
    event Withdrawal(address indexed recipient, uint256 amount);

    constructor(IPoseidon hasher_, ISpendVerifier verifier_) {
        hasher = hasher_;
        verifier = verifier_;
        uint256 emptySubtree;
        for (uint256 i; i < DEPTH; ++i) {
            zeros[i] = emptySubtree;
            emptySubtree = _hash(emptySubtree, emptySubtree);
        }
    }

    function deposit(uint256 noteOwnerHash, bytes calldata ciphertext) external payable {
        if (
            msg.value == 0 || msg.value > type(uint96).max || noteOwnerHash >= FIELD ||
            ciphertext.length != CIPHERTEXT_BYTES
        ) revert InvalidDeposit();

        _insert(_hash(msg.value, noteOwnerHash), ciphertext);
    }

    function spend(
        Proof calldata proof,
        uint256 previousRoot,
        uint256 nullifier,
        uint256[2] calldata outputs,
        bytes[2] calldata ciphertexts,
        address payable recipient,
        uint256 withdrawal
    ) external {
        if (!knownRoots[previousRoot]) revert UnknownRoot();
        if (spent[nullifier]) revert AlreadySpent();
        if ((withdrawal == 0) != (recipient == address(0)) || recipient == address(this)) {
            revert InvalidWithdrawal();
        }
        for (uint256 i; i < 2; ++i) {
            if (
                outputs[i] >= FIELD ||
                ciphertexts[i].length != (outputs[i] == 0 ? 0 : CIPHERTEXT_BYTES)
            ) revert InvalidOutput();
        }

        uint256 context = uint256(keccak256(abi.encode(
            block.chainid, address(this), recipient, withdrawal,
            keccak256(ciphertexts[0]), keccak256(ciphertexts[1])
        ))) % FIELD;
        if (!verifier.verifyProof(proof.a, proof.b, proof.c, [
            previousRoot, nullifier, outputs[0], outputs[1], withdrawal, context
        ])) revert InvalidProof();

        spent[nullifier] = true;
        for (uint256 i; i < 2; ++i) {
            if (outputs[i] != 0) _insert(outputs[i], ciphertexts[i]);
        }

        if (withdrawal != 0) {
            (bool success,) = recipient.call{value: withdrawal}("");
            if (!success) revert PayoutFailed();
            emit Withdrawal(recipient, withdrawal);
        }
    }

    function _insert(uint256 commitment, bytes calldata ciphertext) private {
        uint256 index = nextIndex;
        if (index == 1 << DEPTH) revert TreeFull();
        nextIndex = index + 1;
        uint256 node = commitment;
        uint256 position = index;
        for (uint256 i; i < DEPTH; ++i) {
            if ((position & 1) == 0) {
                frontier[i] = node;
                node = _hash(node, zeros[i]);
            } else {
                node = _hash(frontier[i], node);
            }
            position >>= 1;
        }
        root = node;
        knownRoots[node] = true;
        emit NoteInserted(index, commitment, ciphertext);
    }

    function _hash(uint256 left, uint256 right) private view returns (uint256) {
        return hasher.poseidon([left, right]);
    }
}
