// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {MiniLend, IWithdrawCallback} from "./MiniLend.sol";
import {IUniswapV2Pair} from "./interfaces/IUniswapV2Pair.sol";
import {DemoOracle} from "./DemoOracle.sol";

/// @title WardFi Policy Vault
/// @notice Holds the owner's lending position and a pre-approved rescue budget.
/// The AI agent can act for the position, but only within limits enforced here:
///  - the agent can only call `rescueRepay` and `rescueDeleverage`;
///  - funds never leave to another address — only the owner withdraws;
///  - repay is capped at what reaches the target HF, and at 20% of the debt
///    per day unless HF < 1.05 (emergency);
///  - deleverage is allowed only below HF 1.05, must not overshoot the target,
///    sells only in the Uniswap V2 pair fixed at deployment, and the minimum price is
///    computed here from the oracle (max slippage = liquidation penalty − 1%).
/// A stolen agent key therefore cannot withdraw, force a loss-making sale,
/// or route a trade through another pool.
contract PolicyVault is IWithdrawCallback {
    using SafeERC20 for IERC20;

    uint256 public constant BPS = 10_000;
    uint256 public constant EMERGENCY_HF = 1.05e18;
    uint256 public constant TARGET_HF = 1.40e18;
    uint256 public constant TARGET_TOLERANCE = 0.02e18;
    uint256 public constant DAILY_CAP_BPS = 2_000; // 20% of debt per day

    address public immutable owner;
    MiniLend public immutable lend;
    IUniswapV2Pair public immutable pool; // Uniswap V2 WETH/USDC pair
    bool private immutable _wethIsToken0;
    DemoOracle public immutable oracle;
    IERC20 public immutable weth;
    IERC20 public immutable usdc;
    uint256 public immutable maxSlippageBps;

    address public agent;
    bool public paused;

    uint256 public currentDay;
    uint256 public spentToday;

    bool private _deleveraging;

    event AgentSet(address agent);
    event Paused(bool paused);
    event BudgetFunded(address indexed from, uint256 amount);
    event BudgetWithdrawn(uint256 amount);
    event RescueRepay(address indexed caller, uint256 amount, uint256 hfBefore, uint256 hfAfter, bool emergency);
    event RescueDeleverage(
        address indexed caller, uint256 collateralSold, uint256 usdcReceived, uint256 minOut, uint256 hfBefore, uint256 hfAfter
    );

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    modifier onlyGuardian() {
        require(msg.sender == agent || msg.sender == owner, "not agent");
        require(!paused, "paused");
        _;
    }

    constructor(address owner_, MiniLend lend_, IUniswapV2Pair pool_) {
        owner = owner_;
        lend = lend_;
        pool = pool_;
        oracle = lend_.oracle();
        weth = lend_.collateral();
        usdc = lend_.debtToken();
        address t0 = pool_.token0();
        address t1 = pool_.token1();
        require(
            (t0 == address(weth) && t1 == address(usdc)) || (t0 == address(usdc) && t1 == address(weth)),
            "pool mismatch"
        );
        _wethIsToken0 = t0 == address(weth);
        maxSlippageBps = lend_.PENALTY_BPS() - 100;
    }

    // ------------------------------------------------------------- owner only

    function setAgent(address agent_) external onlyOwner {
        agent = agent_;
        emit AgentSet(agent_);
    }

    function setPaused(bool p) external onlyOwner {
        paused = p;
        emit Paused(p);
    }

    function depositCollateral(uint256 amount) external onlyOwner {
        weth.safeTransferFrom(msg.sender, address(this), amount);
        weth.forceApprove(address(lend), amount);
        lend.deposit(amount);
    }

    function borrow(uint256 amount) external onlyOwner {
        lend.borrow(amount);
        usdc.safeTransfer(owner, amount);
    }

    function withdrawCollateral(uint256 amount) external onlyOwner {
        lend.withdraw(amount);
        weth.safeTransfer(owner, amount);
    }

    function withdrawBudget(uint256 amount) external onlyOwner {
        usdc.safeTransfer(owner, amount);
        emit BudgetWithdrawn(amount);
    }

    /// Anyone may top up the rescue budget (it can only be spent on this position).
    function fundBudget(uint256 amount) external {
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        emit BudgetFunded(msg.sender, amount);
    }

    // ----------------------------------------------------------------- views

    function healthFactor() public view returns (uint256) {
        return lend.healthFactor(address(this));
    }

    function budget() public view returns (uint256) {
        return usdc.balanceOf(address(this));
    }

    function debt() public view returns (uint256) {
        return lend.debtOf(address(this));
    }

    function collateral() public view returns (uint256) {
        return lend.collateralOf(address(this));
    }

    /// USDC needed to bring HF back to TARGET_HF by repaying.
    function repayNeededForTarget() public view returns (uint256) {
        uint256 debtUsd = lend.debtValue(address(this));
        uint256 targetDebtUsd = (lend.collateralValue(address(this)) * lend.LT_BPS() * 1e18) / (BPS * TARGET_HF);
        if (debtUsd <= targetDebtUsd) return 0;
        uint256 needed = (debtUsd - targetDebtUsd) / 1e12 + 1;
        uint256 d = debt();
        return needed > d ? d : needed;
    }

    /// Remaining non-emergency allowance for today.
    function dailyAllowance() public view returns (uint256) {
        uint256 cap = (debt() * DAILY_CAP_BPS) / BPS;
        uint256 spent = (block.timestamp / 1 days == currentDay) ? spentToday : 0;
        return spent >= cap ? 0 : cap - spent;
    }

    /// Minimum USDC accepted for selling `wethAmount`, from the oracle price.
    function minOutFor(uint256 wethAmount) public view returns (uint256) {
        uint256 fair = (wethAmount * oracle.price()) / 1e8 / 1e12;
        return (fair * (BPS - maxSlippageBps)) / BPS;
    }

    // ------------------------------------------------------- guardian actions

    /// Repay debt from the rescue budget. Amount is trimmed to what reaches the
    /// target HF and to the budget; outside emergency, capped at 20% of debt/day.
    function rescueRepay(uint256 amount) external onlyGuardian returns (uint256 repaid) {
        uint256 hfBefore = healthFactor();
        require(hfBefore < TARGET_HF, "already at target");

        uint256 needed = repayNeededForTarget();
        if (amount > needed) amount = needed;
        uint256 b = budget();
        if (amount > b) amount = b;

        bool emergency = hfBefore < EMERGENCY_HF;
        if (!emergency) {
            uint256 allowance = dailyAllowance();
            if (amount > allowance) amount = allowance;
        }
        require(amount > 0, "nothing to repay");
        uint256 today = block.timestamp / 1 days;
        if (today != currentDay) {
            currentDay = today;
            spentToday = 0;
        }
        spentToday += amount;

        usdc.forceApprove(address(lend), amount);
        repaid = lend.repay(address(this), amount);
        emit RescueRepay(msg.sender, repaid, hfBefore, healthFactor(), emergency);
    }

    /// Emergency only (HF < 1.05): sell `wethAmount` collateral in the fixed
    /// pool at no worse than the oracle price minus max slippage, repay debt.
    function rescueDeleverage(uint256 wethAmount) external onlyGuardian {
        uint256 hfBefore = healthFactor();
        require(hfBefore < EMERGENCY_HF, "not emergency");

        uint256 usdcBefore = budget();
        _deleveraging = true;
        lend.withdrawWithCallback(wethAmount, "");
        _deleveraging = false;

        uint256 hfAfter = healthFactor();
        require(hfAfter <= TARGET_HF + TARGET_TOLERANCE, "oversell");
        emit RescueDeleverage(
            msg.sender, wethAmount, _lastOut, minOutFor(wethAmount), hfBefore, hfAfter
        );
        // budget must not decrease through a deleverage
        require(budget() >= usdcBefore, "budget used");
    }

    uint256 private _lastOut;

    function onCollateralWithdrawn(uint256 amount, bytes calldata) external override {
        require(msg.sender == address(lend) && _deleveraging, "unauthorized");
        uint256 minOut = minOutFor(amount);
        // Uniswap V2 swap: quote on the pair's reserves (0.3% fee), send WETH in, take USDC out.
        (uint112 r0, uint112 r1,) = pool.getReserves();
        (uint256 rIn, uint256 rOut) = _wethIsToken0 ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
        uint256 inWithFee = amount * 997;
        uint256 out = (inWithFee * rOut) / (rIn * 1000 + inWithFee);
        require(out >= minOut, "slippage");
        weth.safeTransfer(address(pool), amount);
        pool.swap(_wethIsToken0 ? 0 : out, _wethIsToken0 ? out : 0, address(this), "");
        _lastOut = out;
        usdc.forceApprove(address(lend), out);
        lend.repay(address(this), out);
    }
}
