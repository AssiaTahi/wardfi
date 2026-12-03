// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @notice Test token (mock USDC / WETH). Plain ERC-20 on Hedera's EVM —
/// avoids HTS token association for the demo.
/// Minters: the owner and addresses it allows (the demo pool, to re-center
/// its reserves on the oracle price, standing in for arbitrageurs).
contract MockERC20 is ERC20, Ownable {
    uint8 private immutable _dec;
    mapping(address => bool) public isMinter;

    constructor(string memory name_, string memory symbol_, uint8 decimals_)
        ERC20(name_, symbol_)
        Ownable(msg.sender)
    {
        _dec = decimals_;
        isMinter[msg.sender] = true;
    }

    function decimals() public view override returns (uint8) {
        return _dec;
    }

    function setMinter(address who, bool allowed) external onlyOwner {
        isMinter[who] = allowed;
    }

    function mint(address to, uint256 amount) external {
        require(isMinter[msg.sender], "not minter");
        _mint(to, amount);
    }

    function burn(address from, uint256 amount) external {
        require(isMinter[msg.sender], "not minter");
        _burn(from, amount);
    }
}
