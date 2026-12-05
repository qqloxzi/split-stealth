// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

/// @notice Distributes native MON and emits ERC-5564-shaped announcements.
/// @dev This router emits its own logs. It has no storage, admin, or custody.
contract SplitStealth {
    struct Payment {
        address payable recipient;
        uint256 amount;
        bytes ephemeralPubKey;
        bytes1 viewTag;
    }

    event Announcement(
        uint256 indexed schemeId,
        address indexed stealthAddress,
        address indexed caller,
        bytes ephemeralPubKey,
        bytes metadata
    );

    error InvalidCount();
    error InvalidPayment();
    error IncorrectValue();
    error TransferFailed(address recipient);

    function sendPayments(Payment[] calldata payments) external payable {
        uint256 count = payments.length;
        if (count != 1 && (count < 8 || count > 10)) revert InvalidCount();

        uint256 total;
        for (uint256 i; i < count; ++i) {
            Payment calldata payment = payments[i];
            if (
                payment.recipient == address(0) || payment.amount == 0 ||
                payment.ephemeralPubKey.length != 33 ||
                (payment.ephemeralPubKey[0] != 0x02 && payment.ephemeralPubKey[0] != 0x03)
            ) revert InvalidPayment();
            total += payment.amount;
        }
        if (total != msg.value) revert IncorrectValue();

        for (uint256 i; i < count; ++i) {
            Payment calldata payment = payments[i];
            (bool success,) = payment.recipient.call{value: payment.amount}("");
            if (!success) revert TransferFailed(payment.recipient);

            emit Announcement(
                1,
                payment.recipient,
                msg.sender,
                payment.ephemeralPubKey,
                abi.encodePacked(payment.viewTag)
            );
        }
    }
}
