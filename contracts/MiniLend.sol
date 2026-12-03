// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {DemoOracle} from "./DemoOracle.sol";

interface IWithdrawCallback {
    /// Called by MiniLend after sending `amount` collateral to the caller.
    /// The caller must leave its position healthier than before.
    function onCollateralWithdrawn(uint256 amount, bytes calldata data) external;
}

/// @notice Minimal single-market lending protocol for the demo.
/// Collateral: WETH (18 dec). Debt: USDC (6 dec). Prices from DemoOracle (8 dec).
/// Health factor (HF, 1e18 = 1.0) = collateral value × liquidation threshold / debt.
/// Below HF 1.0 anyone can liquidate up to 50% of the debt and seize collateral
/// worth the repaid debt + an 8% penalty.
contract MiniLend {
    using SafeERC20 for IERC20;

    uint256 public constant BPS = 10_000;
    uint256 public constant LTV_BPS = 7_500; // max borrow at open: 75%
    uint256 public constant LT_BPS = 8_000; // liquidation threshold: 80%
    uint256 public constant PENALTY_BPS = 800; // liquidation penalty: 8%
    uint256 public constant CLOSE_FACTOR_BPS = 5_000; // max 50% of debt per liquidation

    IERC20 public immutable collateral;
    IERC20 public immutable debtToken;
    DemoOracle public immutable oracle;

    mapping(address => uint256) public collateralOf;
    mapping(address => uint256) public debtOf;

    bool private _inCallback;

    event Deposited(address indexed user, uint256 amount);
    event Withdrawn(address indexed user, uint256 amount);
    event Borrowed(address indexed user, uint256 amount);
    event Repaid(address indexed user, address indexed payer, uint256 amount);
    event Liquidated(
        address indexed user, address indexed liquidator, uint256 repaid, uint256 seized, uint256 penaltyUsd18
    );

    constructor(IERC20 collateral_, IERC20 debtToken_, DemoOracle oracle_) {
        collateral = collateral_;
        debtToken = debtToken_;
        oracle = oracle_;
    }

    // ------------------------------------------------------------------ views

    /// USD value with 18 decimals.
    function collateralValue(address user) public view returns (uint256) {
        return (collateralOf[user] * oracle.price()) / 1e8;
    }

    /// USD value with 18 decimals.
    function debtValue(address user) public view returns (uint256) {
        return debtOf[user] * 1e12;
    }

    function healthFactor(address user) public view returns (uint256) {
        uint256 d = debtValue(user);
        if (d == 0) return type(uint256).max;
        return (collateralValue(user) * LT_BPS * 1e18) / (BPS * d);
    }

    // ---------------------------------------------------------------- actions

    function deposit(uint256 amount) external {
        collateral.safeTransferFrom(msg.sender, address(this), amount);
        collateralOf[msg.sender] += amount;
        emit Deposited(msg.sender, amount);
    }

    function borrow(uint256 amount) external {
        debtOf[msg.sender] += amount;
        require(debtValue(msg.sender) * BPS <= collateralValue(msg.sender) * LTV_BPS, "LTV exceeded");
        debtToken.safeTransfer(msg.sender, amount);
        emit Borrowed(msg.sender, amount);
    }

    function withdraw(uint256 amount) external {
        collateralOf[msg.sender] -= amount;
        require(healthFactor(msg.sender) >= 1e18, "would be unhealthy");
        collateral.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    /// Deleverage helper (flash-withdraw pattern): sends collateral first, calls
    /// back the caller (who sells it and repays), then requires the position
    /// to be healthier than before.
    function withdrawWithCallback(uint256 amount, bytes calldata data) external {
        require(!_inCallback, "reentrant");
        uint256 hfBefore = healthFactor(msg.sender);
        collateralOf[msg.sender] -= amount;
        collateral.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);

        _inCallback = true;
        IWithdrawCallback(msg.sender).onCollateralWithdrawn(amount, data);
        _inCallback = false;

        uint256 hfAfter = healthFactor(msg.sender);
        require(hfAfter > hfBefore, "HF not improved");
    }

    /// Anyone can repay on behalf of `user`. Amount is capped at the debt.
    function repay(address user, uint256 amount) external returns (uint256 repaid) {
        repaid = amount > debtOf[user] ? debtOf[user] : amount;
        debtToken.safeTransferFrom(msg.sender, address(this), repaid);
        debtOf[user] -= repaid;
        emit Repaid(user, msg.sender, repaid);
    }

    function liquidate(address user, uint256 repayAmount) external returns (uint256 seized) {
        require(!_inCallback, "reentrant");
        require(healthFactor(user) < 1e18, "position healthy");
        uint256 maxRepay = (debtOf[user] * CLOSE_FACTOR_BPS) / BPS;
        if (repayAmount > maxRepay) repayAmount = maxRepay;

        // collateral worth repaid debt × (1 + penalty)
        uint256 repayUsd = repayAmount * 1e12;
        seized = (repayUsd * (BPS + PENALTY_BPS) * 1e8) / (BPS * oracle.price());
        if (seized > collateralOf[user]) seized = collateralOf[user];

        debtToken.safeTransferFrom(msg.sender, address(this), repayAmount);
        debtOf[user] -= repayAmount;
        collateralOf[user] -= seized;
        collateral.safeTransfer(msg.sender, seized);

        uint256 seizedUsd = (seized * oracle.price()) / 1e8;
        uint256 penaltyUsd = seizedUsd > repayUsd ? seizedUsd - repayUsd : 0;
        emit Liquidated(user, msg.sender, repayAmount, seized, penaltyUsd);
    }
}
