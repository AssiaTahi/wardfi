// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

interface ISyncable {
    function sync() external;
}

/// @notice Single price source shared by the lending protocol, the guardian
/// and the liquidator. Demo oracle only — in production WardFi reads the
/// lending protocol's own oracle.
/// price = USD per 1 WETH, 8 decimals.
contract DemoOracle is Ownable {
    uint8 public constant MODE_LIVE = 0; // real ETH/USD price pushed by a feeder
    uint8 public constant MODE_SCRIPTED = 1; // replayable crash scenario

    address public feeder;
    uint256 public price;
    uint256 public updatedAt;
    uint8 public mode;
    /// Demo pool re-centred in the same transaction as each price update,
    /// so readers never see the oracle and the pool out of step.
    address public syncTarget;

    event FeederSet(address feeder);
    event SyncTargetSet(address target);
    event PriceUpdated(uint256 price, uint8 mode, uint256 updatedAt);

    constructor(address feeder_, uint256 initialPrice) Ownable(msg.sender) {
        feeder = feeder_;
        _set(initialPrice, MODE_LIVE);
    }

    function setFeeder(address feeder_) external onlyOwner {
        feeder = feeder_;
        emit FeederSet(feeder_);
    }

    function setSyncTarget(address target) external onlyOwner {
        syncTarget = target;
        emit SyncTargetSet(target);
    }

    function setPrice(uint256 newPrice, uint8 newMode) external {
        require(msg.sender == feeder || msg.sender == owner(), "not feeder");
        require(newMode <= MODE_SCRIPTED, "bad mode");
        _set(newPrice, newMode);
    }

    function _set(uint256 newPrice, uint8 newMode) internal {
        require(newPrice > 0, "zero price");
        price = newPrice;
        mode = newMode;
        updatedAt = block.timestamp;
        emit PriceUpdated(newPrice, newMode, block.timestamp);
        if (syncTarget != address(0)) ISyncable(syncTarget).sync();
    }
}
