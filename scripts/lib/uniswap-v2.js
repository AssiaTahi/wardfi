// Deploy Uniswap V2 from Uniswap's own published build (@uniswap/v2-core 1.0.1,
// GPL-3.0, unmodified bytecode) and create the WETH/USDC pair.
const { ethers } = require("ethers");
const FactoryBuild = require("@uniswap/v2-core/build/UniswapV2Factory.json");
const PairBuild = require("@uniswap/v2-core/build/UniswapV2Pair.json");

async function deployUniswapV2(signer, tokenA, tokenB, overrides = {}) {
  const F = new ethers.ContractFactory(FactoryBuild.abi, FactoryBuild.bytecode, signer);
  const factory = await F.deploy(await signer.getAddress(), overrides); // feeToSetter = owner (fees stay off)
  await factory.waitForDeployment();
  await (await factory.createPair(tokenA, tokenB, overrides)).wait();
  const pairAddr = await factory.getPair(tokenA, tokenB);
  return { factory, pair: new ethers.Contract(pairAddr, PairBuild.abi, signer) };
}

module.exports = { deployUniswapV2, PairAbi: PairBuild.abi };
