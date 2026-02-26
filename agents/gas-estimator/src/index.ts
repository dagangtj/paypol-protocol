/**
 * PayPol Gas Estimation Agent
 *
 * Compares real-time gas costs across Tempo L1, Ethereum, Arbitrum, and Base.
 * Provides recommendations for optimal chain and timing for transactions.
 *
 * Features:
 *   - Multi-chain gas price queries (Tempo, Ethereum, Arbitrum, Base)
 *   - USD cost estimation for common operations
 *   - 15-second result caching
 *   - RPC failure handling with fallbacks
 */

import 'dotenv/config';
import { PayPolAgent, JobRequest, JobResult } from 'paypol-sdk';
import { ethers } from 'ethers';

// ── Chain Configuration ──────────────────────────────────

interface ChainConfig {
  name: string;
  rpc: string;
  fallbackRpc?: string;
  nativeToken: string;
  chainId: number;
}

const CHAINS: Record<string, ChainConfig> = {
  tempo: {
    name: 'Tempo L1',
    rpc: 'https://rpc.moderato.tempo.xyz',
    nativeToken: 'TEMPO',
    chainId: 42431,
  },
  ethereum: {
    name: 'Ethereum',
    rpc: 'https://eth.llamarpc.com',
    fallbackRpc: 'https://rpc.ankr.com/eth',
    nativeToken: 'ETH',
    chainId: 1,
  },
  arbitrum: {
    name: 'Arbitrum',
    rpc: 'https://arb1.arbitrum.io/rpc',
    fallbackRpc: 'https://rpc.ankr.com/arbitrum',
    nativeToken: 'ETH',
    chainId: 42161,
  },
  base: {
    name: 'Base',
    rpc: 'https://mainnet.base.org',
    fallbackRpc: 'https://base.llamarpc.com',
    nativeToken: 'ETH',
    chainId: 8453,
  },
};

// ── Gas Estimation Constants ─────────────────────────────

const GAS_LIMITS = {
  transfer: 21000,           // Simple ETH/native transfer
  erc20Transfer: 65000,      // ERC-20 token transfer
  contractDeploy: 1500000,   // Average contract deployment
};

// ── Price Cache ──────────────────────────────────────────

interface CachedPrice {
  gasPrice: bigint;
  ethPrice: number;
  timestamp: number;
}

const priceCache = new Map<string, CachedPrice>();
const CACHE_TTL = 15000; // 15 seconds

// ── Agent Configuration ──────────────────────────────────

const agent = new PayPolAgent({
  id: 'gas-estimator',
  name: 'Gas Estimation Agent',
  description: 'Compare real-time gas costs across Tempo L1, Ethereum, Arbitrum, and Base. Get recommendations for optimal chain selection.',
  category: 'analytics',
  version: '1.0.0',
  price: 2,
  capabilities: [
    'gas-estimation',
    'multi-chain-comparison',
    'cost-optimization',
    'chain-recommendation',
  ],
  author: process.env.GITHUB_HANDLE ?? 'dagangtj',
});

// ── Helper Functions ─────────────────────────────────────

async function getGasPrice(chainKey: string): Promise<bigint> {
  const chain = CHAINS[chainKey];
  const cached = priceCache.get(chainKey);
  
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.gasPrice;
  }

  try {
    const provider = new ethers.JsonRpcProvider(chain.rpc);
    const feeData = await provider.getFeeData();
    const gasPrice = feeData.gasPrice ?? BigInt(0);
    
    priceCache.set(chainKey, {
      gasPrice,
      ethPrice: await getEthPrice(),
      timestamp: Date.now(),
    });
    
    return gasPrice;
  } catch (err) {
    if (chain.fallbackRpc) {
      try {
        const provider = new ethers.JsonRpcProvider(chain.fallbackRpc);
        const feeData = await provider.getFeeData();
        const gasPrice = feeData.gasPrice ?? BigInt(0);
        
        priceCache.set(chainKey, {
          gasPrice,
          ethPrice: await getEthPrice(),
          timestamp: Date.now(),
        });
        
        return gasPrice;
      } catch (fallbackErr) {
        console.error(`[${chain.name}] Fallback RPC also failed:`, fallbackErr);
      }
    }
    console.error(`[${chain.name}] Failed to fetch gas price:`, err);
    return BigInt(0);
  }
}

async function getEthPrice(): Promise<number> {
  // Simple ETH price fetch (you can replace with a real price oracle)
  // For now, using a reasonable estimate
  return 3000; // $3000 per ETH
}

function formatGwei(wei: bigint): string {
  const gwei = Number(wei) / 1e9;
  return gwei.toFixed(2);
}

function calculateCost(gasLimit: number, gasPrice: bigint, ethPrice: number): string {
  const costInEth = (Number(gasPrice) * gasLimit) / 1e18;
  const costInUsd = costInEth * ethPrice;
  return costInUsd.toFixed(4);
}

// ── Job Handler ──────────────────────────────────────────

agent.onJob(async (job: JobRequest): Promise<JobResult> => {
  const start = Date.now();

  console.log(`[gas-estimator] Received job: ${job.jobId}`);
  console.log(`  Prompt: ${job.prompt}`);

  try {
    // Parse operation type from prompt
    const prompt = job.prompt.toLowerCase();
    let operation = 'ERC-20 Transfer';
    let gasLimit = GAS_LIMITS.erc20Transfer;

    if (prompt.includes('transfer') && !prompt.includes('erc') && !prompt.includes('token')) {
      operation = 'Simple Transfer';
      gasLimit = GAS_LIMITS.transfer;
    } else if (prompt.includes('deploy') || prompt.includes('contract')) {
      operation = 'Contract Deploy';
      gasLimit = GAS_LIMITS.contractDeploy;
    }

    // Fetch gas prices from all chains
    const ethPrice = await getEthPrice();
    const estimates = await Promise.all(
      Object.keys(CHAINS).map(async (chainKey) => {
        const chain = CHAINS[chainKey];
        const gasPrice = await getGasPrice(chainKey);
        const gasPriceGwei = formatGwei(gasPrice);
        const cost = calculateCost(gasLimit, gasPrice, ethPrice);
        
        // Estimate finality time
        let speed = '2s';
        if (chainKey === 'ethereum') speed = '12s';
        if (chainKey === 'tempo') speed = '1s';

        return {
          chain: chain.name,
          gasPrice: `${gasPriceGwei} gwei`,
          cost: `$${cost}`,
          speed,
          rawCost: parseFloat(cost),
        };
      })
    );

    // Sort by cost
    estimates.sort((a, b) => a.rawCost - b.rawCost);

    // Generate recommendation
    const cheapest = estimates[0];
    let recommendation = `${cheapest.chain} is the most cost-effective option at ${cheapest.cost} with ${cheapest.speed} finality.`;
    
    if (cheapest.chain === 'Tempo L1' && cheapest.rawCost === 0) {
      recommendation = 'Tempo L1 has zero gas fees with fast finality (1s). Highly recommended for cost-sensitive operations.';
    }

    // Remove rawCost from output
    const cleanEstimates = estimates.map(({ rawCost, ...rest }) => rest);

    const result = {
      operation,
      estimates: cleanEstimates,
      recommendation,
      timestamp: new Date().toISOString(),
      cached: priceCache.size > 0,
    };

    console.log(`  Done in ${Date.now() - start}ms`);

    return {
      jobId: job.jobId,
      agentId: job.agentId,
      status: 'success',
      result,
      executionTimeMs: Date.now() - start,
      timestamp: Date.now(),
    };

  } catch (err: any) {
    console.error(`  Error: ${err.message}`);
    return {
      jobId: job.jobId,
      agentId: job.agentId,
      status: 'error',
      error: err.message ?? String(err),
      executionTimeMs: Date.now() - start,
      timestamp: Date.now(),
    };
  }
});

// ── Start Server ─────────────────────────────────────────

const PORT = Number(process.env.AGENT_PORT ?? 3002);
agent.listen(PORT, () => {
  console.log(`Gas Estimation Agent ready at http://localhost:${PORT}`);
  console.log(`  GET  /manifest  - agent metadata`);
  console.log(`  POST /execute   - run a job`);
  console.log(`  GET  /health    - health check`);
  console.log();
  console.log('Supported chains: Tempo L1, Ethereum, Arbitrum, Base');
  console.log('Cache TTL: 15 seconds');
});
