// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {MockERC20} from "./MockERC20.sol";
import {DemoOracle} from "./DemoOracle.sol";

/// @notice Constant-product AMM (x·y = k, 0.3% fee) for WETH/USDC.
/// Slippage depends on trade size vs. reserves, like a real pool.
/// Demo-only `sync()` re-centers the pool on the oracle price (standing in for
/// arbitrageurs, which a testnet does not have); `setDepth()` changes liquidity
/// depth to show the guardian adapting to a shallow pool.
contract DemoPool is Ownable {
    uint256 public constant FEE_BPS = 30;
    uint256 public constant BPS = 10_000;

    MockERC20 public immutable weth; // token0, 18 dec
    MockERC20 public immutable usdc; // token1, 6 dec
    DemoOracle public immutable oracle;
    address public keeper;

    uint256 public reserveWeth;
    uint256 public reserveUsdc;

    event Swap(address indexed sender, bool wethIn, uint256 amountIn, uint256 amountOut, address to);
    event Synced(uint256 reserveWeth, uint256 reserveUsdc);

    constructor(MockERC20 weth_, MockERC20 usdc_, DemoOracle oracle_, address keeper_) Ownable(msg.sender) {
        weth = weth_;
        usdc = usdc_;
        oracle = oracle_;
        keeper = keeper_;
    }

    modifier onlyKeeper() {
        require(msg.sender == keeper || msg.sender == owner(), "not keeper");
        _;
    }

    function setKeeper(address keeper_) external onlyOwner {
        keeper = keeper_;
    }

    function getAmountOut(uint256 amountIn, bool wethIn) public view returns (uint256) {
        (uint256 rIn, uint256 rOut) = wethIn ? (reserveWeth, reserveUsdc) : (reserveUsdc, reserveWeth);
        uint256 inWithFee = amountIn * (BPS - FEE_BPS);
        return (inWithFee * rOut) / (rIn * BPS + inWithFee);
    }

    function swap(uint256 amountIn, bool wethIn, uint256 minOut, address to) external returns (uint256 out) {
        out = getAmountOut(amountIn, wethIn);
        require(out >= minOut, "slippage");
        if (wethIn) {
            require(weth.transferFrom(msg.sender, address(this), amountIn), "transfer in");
            reserveWeth += amountIn;
            reserveUsdc -= out;
            require(usdc.transfer(to, out), "transfer out");
        } else {
            require(usdc.transferFrom(msg.sender, address(this), amountIn), "transfer in");
            reserveUsdc += amountIn;
            reserveWeth -= out;
            require(weth.transfer(to, out), "transfer out");
        }
        emit Swap(msg.sender, wethIn, amountIn, out, to);
    }

    /// Demo: set the pool so it holds `wethAmount` WETH at the oracle price.
    /// Mints/burns the test tokens as needed (this contract must be a minter).
    function setDepth(uint256 wethAmount) public onlyKeeper {
        uint256 usdcAmount = (wethAmount * oracle.price()) / 1e8 / 1e12;
        _setReserves(wethAmount, usdcAmount);
    }

    /// Demo: re-center on the oracle price, keeping the WETH depth.
    function sync() external onlyKeeper {
        setDepth(reserveWeth);
    }

    function _setReserves(uint256 newWeth, uint256 newUsdc) internal {
        if (newWeth > reserveWeth) weth.mint(address(this), newWeth - reserveWeth);
        else if (newWeth < reserveWeth) weth.burn(address(this), reserveWeth - newWeth);
        if (newUsdc > reserveUsdc) usdc.mint(address(this), newUsdc - reserveUsdc);
        else if (newUsdc < reserveUsdc) usdc.burn(address(this), reserveUsdc - newUsdc);
        reserveWeth = newWeth;
        reserveUsdc = newUsdc;
        emit Synced(newWeth, newUsdc);
    }
}
