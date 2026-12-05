// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {MockERC20} from "./MockERC20.sol";
import {DemoOracle} from "./DemoOracle.sol";
import {IUniswapV2Pair} from "./interfaces/IUniswapV2Pair.sol";

/// @notice Demo-only keeper for a real Uniswap V2 WETH/USDC pair on Hedera testnet.
/// A testnet has no arbitrageurs, so after each oracle update this contract
/// re-centres the pair on the oracle price: it mints or burns the test tokens
/// held by the pair, then calls `pair.sync()`, in the same transaction as the
/// price update (the oracle calls `sync()` here). Trades themselves go through
/// the pair's own `swap()`, with Uniswap V2's math and 0.3% fee.
/// `setDepth()` changes liquidity depth to show the guardian adapting to a shallow pool.
contract V2PoolKeeper is Ownable {
    IUniswapV2Pair public immutable pair;
    MockERC20 public immutable weth; // 18 dec
    MockERC20 public immutable usdc; // 6 dec
    DemoOracle public immutable oracle;
    bool public immutable wethIsToken0;
    address public keeper;

    event Synced(uint256 reserveWeth, uint256 reserveUsdc);

    constructor(IUniswapV2Pair pair_, MockERC20 weth_, MockERC20 usdc_, DemoOracle oracle_, address keeper_)
        Ownable(msg.sender)
    {
        address t0 = pair_.token0();
        address t1 = pair_.token1();
        require(
            (t0 == address(weth_) && t1 == address(usdc_)) || (t0 == address(usdc_) && t1 == address(weth_)),
            "pair mismatch"
        );
        pair = pair_;
        weth = weth_;
        usdc = usdc_;
        oracle = oracle_;
        keeper = keeper_;
        wethIsToken0 = t0 == address(weth_);
    }

    modifier onlyKeeper() {
        require(msg.sender == keeper || msg.sender == owner(), "not keeper");
        _;
    }

    function setKeeper(address keeper_) external onlyOwner {
        keeper = keeper_;
    }

    function reserves() public view returns (uint256 rWeth, uint256 rUsdc) {
        (uint112 r0, uint112 r1,) = pair.getReserves();
        (rWeth, rUsdc) = wethIsToken0 ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
    }

    function reserveWeth() external view returns (uint256 r) {
        (r,) = reserves();
    }

    function reserveUsdc() external view returns (uint256 r) {
        (, r) = reserves();
    }

    /// Uniswap V2's getAmountOut (0.3% fee), on the pair's current reserves.
    function getAmountOut(uint256 amountIn, bool wethIn) external view returns (uint256) {
        (uint256 rW, uint256 rU) = reserves();
        (uint256 rIn, uint256 rOut) = wethIn ? (rW, rU) : (rU, rW);
        uint256 inWithFee = amountIn * 997;
        return (inWithFee * rOut) / (rIn * 1000 + inWithFee);
    }

    /// Demo: make the pair hold `wethAmount` WETH at the oracle price.
    /// The first call seeds the pair through `pair.mint` (LP tokens to the owner).
    function setDepth(uint256 wethAmount) public onlyKeeper {
        uint256 usdcAmount = (wethAmount * oracle.price()) / 1e8 / 1e12;
        _setBalance(weth, wethAmount);
        _setBalance(usdc, usdcAmount);
        if (pair.totalSupply() == 0) pair.mint(owner());
        else pair.sync();
        emit Synced(wethAmount, usdcAmount);
    }

    /// Re-centre on the oracle price, keeping the WETH depth. Called by the oracle.
    function sync() external onlyKeeper {
        (uint256 rW,) = reserves();
        setDepth(rW);
    }

    function _setBalance(MockERC20 token, uint256 target) internal {
        uint256 bal = token.balanceOf(address(pair));
        if (target > bal) token.mint(address(pair), target - bal);
        else if (target < bal) token.burn(address(pair), bal - target);
    }
}
