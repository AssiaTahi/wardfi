// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Toolchain smoke test: deploy, write, read on Hedera testnet.
contract Ping {
    uint256 public count;
    event Pinged(address indexed from, uint256 count);

    function ping() external {
        count += 1;
        emit Pinged(msg.sender, count);
    }
}
