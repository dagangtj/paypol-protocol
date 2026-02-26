/**
 * Airdrop Distribution Agent
 * Author: @dagangtj
 *
 * Automates token airdrops using PayPol MultisendVaultV2 contract.
 * Supports batch distribution to up to 100 recipients per transaction.
 */

import 'dotenv/config';
import { ethers } from 'ethers';
import { PayPolAgent, JobRequest, JobResult } from 'paypol-sdk';

const RPC_URL = process.env.TEMPO_RPC_URL ?? 'https://rpc.moderato.tempo.xyz';
const MULTISEND_VAULT = '0x6A467Cd4156093bB528e448C04366586a1052Fab';
const ALPHA_USD = '0x20c0000000000000000000000000000000000001';

const ERC20_ABI = [
  'function transfer(address to, uint256 amount) returns (bool)',
  'function balanceOf(address account) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function decimals() view returns (uint8)',
];

const MULTISEND_ABI = [
  'function executeMultiTokenBatch(address token, address[] calldata recipients, uint256[] calldata amounts, bytes32 batchId) external',
  'function getVaultBalance(address token) external view returns (uint256)',
];

// Token address mapping
const TOKEN_MAP: Record<string, string> = {
  'AlphaUSD': ALPHA_USD,
  'alphausd': ALPHA_USD,
  'ALPHA': ALPHA_USD,
};

interface Recipient {
  address: string;
  amount: string;
}

// ── Agent Configuration ──────────────────────────────────

const agent = new PayPolAgent({
  id: 'airdrop-distributor',
  name: 'Airdrop Distribution Agent',
  description: 'Automates token airdrops using PayPol MultisendVaultV2. Validates addresses, checks balances, and executes batch transfers with detailed receipts.',
  category: 'defi',
  version: '1.0.0',
  price: 10,
  capabilities: ['airdrop', 'batch-transfer', 'token-distribution', 'address-validation', 'dry-run'],
  author: 'dagangtj',
});

// ── Helper Functions ─────────────────────────────────────

function validateAddress(address: string): boolean {
  try {
    const checksummed = ethers.getAddress(address);
    return checksummed !== ethers.ZeroAddress;
  } catch {
    return false;
  }
}

function parseRecipients(payload: any): Recipient[] {
  if (Array.isArray(payload.recipients)) {
    return payload.recipients;
  }
  
  // Support CSV format
  if (typeof payload.csv === 'string') {
    const lines = payload.csv.trim().split('\n').slice(1); // Skip header
    return lines.map(line => {
      const [address, amount] = line.split(',').map(s => s.trim());
      return { address, amount };
    });
  }
  
  return [];
}

function resolveTokenAddress(tokenName: string): string {
  const normalized = tokenName.trim();
  
  // Check if it's already an address
  if (normalized.startsWith('0x')) {
    return normalized;
  }
  
  // Look up in token map
  return TOKEN_MAP[normalized] ?? ALPHA_USD;
}

// ── Job Handler ──────────────────────────────────────────

agent.onJob(async (job: JobRequest): Promise<JobResult> => {
  const start = Date.now();
  console.log(`[airdrop-distributor] Job ${job.jobId}: ${job.prompt}`);

  try {
    const provider = new ethers.JsonRpcProvider(RPC_URL);
    const payload = job.payload || {};
    
    // Parse parameters
    const tokenName = payload.token ?? 'AlphaUSD';
    const tokenAddress = resolveTokenAddress(tokenName);
    const recipients = parseRecipients(payload);
    const dryRun = payload.dryRun === true;

    // Validate recipients
    if (recipients.length === 0) {
      throw new Error('No recipients provided. Use payload.recipients array or payload.csv string.');
    }

    if (recipients.length > 100) {
      throw new Error(`Too many recipients (${recipients.length}). Maximum 100 per batch.`);
    }

    const validationErrors: string[] = [];
    const validRecipients: Recipient[] = [];
    
    for (let i = 0; i < recipients.length; i++) {
      const r = recipients[i];
      
      if (!validateAddress(r.address)) {
        validationErrors.push(`Recipient ${i}: Invalid address ${r.address}`);
        continue;
      }
      
      if (ethers.getAddress(r.address) === ethers.ZeroAddress) {
        validationErrors.push(`Recipient ${i}: Zero address not allowed`);
        continue;
      }
      
      const amount = parseFloat(r.amount);
      if (isNaN(amount) || amount <= 0) {
        validationErrors.push(`Recipient ${i}: Invalid amount ${r.amount}`);
        continue;
      }
      
      validRecipients.push({
        address: ethers.getAddress(r.address),
        amount: r.amount,
      });
    }

    if (validationErrors.length > 0) {
      return {
        jobId: job.jobId,
        agentId: job.agentId,
        status: 'error',
        error: `Validation failed:\n${validationErrors.join('\n')}`,
        executionTimeMs: Date.now() - start,
        timestamp: Date.now(),
      };
    }

    // Get token decimals and calculate total
    const token = new ethers.Contract(tokenAddress, ERC20_ABI, provider);
    const decimals = await token.decimals();
    
    let totalAmount = ethers.parseUnits('0', decimals);
    const amounts: bigint[] = [];
    
    for (const r of validRecipients) {
      const amountWei = ethers.parseUnits(r.amount, decimals);
      amounts.push(amountWei);
      totalAmount += amountWei;
    }

    // Check vault balance
    const multisend = new ethers.Contract(MULTISEND_VAULT, MULTISEND_ABI, provider);
    const vaultBalance = await multisend.getVaultBalance(tokenAddress);
    
    if (vaultBalance < totalAmount) {
      return {
        jobId: job.jobId,
        agentId: job.agentId,
        status: 'error',
        error: `Insufficient vault balance. Required: ${ethers.formatUnits(totalAmount, decimals)} ${tokenName}, Available: ${ethers.formatUnits(vaultBalance, decimals)} ${tokenName}`,
        executionTimeMs: Date.now() - start,
        timestamp: Date.now(),
      };
    }

    // Dry run mode - return estimate without executing
    if (dryRun) {
      return {
        jobId: job.jobId,
        agentId: job.agentId,
        status: 'success',
        result: {
          action: 'airdrop_dry_run',
          token: tokenName,
          tokenAddress,
          totalRecipients: validRecipients.length,
          totalAmount: ethers.formatUnits(totalAmount, decimals),
          vaultBalance: ethers.formatUnits(vaultBalance, decimals),
          recipients: validRecipients.map((r, i) => ({
            index: i,
            address: r.address,
            amount: r.amount,
          })),
          estimatedGas: '~500,000',
          message: 'Dry run complete. Set dryRun: false to execute.',
        },
        executionTimeMs: Date.now() - start,
        timestamp: Date.now(),
      };
    }

    // Execute batch transfer
    if (!process.env.DAEMON_PRIVATE_KEY) {
      throw new Error('DAEMON_PRIVATE_KEY not configured. Cannot execute on-chain transaction.');
    }

    const wallet = new ethers.Wallet(process.env.DAEMON_PRIVATE_KEY, provider);
    const multisendWithSigner = multisend.connect(wallet);
    
    const batchId = ethers.keccak256(
      ethers.toUtf8Bytes(`${job.jobId}-${Date.now()}`)
    );
    
    const addresses = validRecipients.map(r => r.address);
    const nonce = await provider.getTransactionCount(wallet.address, 'pending');
    
    const tx = await multisendWithSigner.executeMultiTokenBatch(
      tokenAddress,
      addresses,
      amounts,
      batchId,
      { nonce, gasLimit: 5_000_000, type: 0 }
    );
    
    console.log(`[airdrop-distributor] Transaction sent: ${tx.hash}`);
    const receipt = await tx.wait(1);
    console.log(`[airdrop-distributor] Transaction confirmed in block ${receipt.blockNumber}`);

    // Parse events for per-recipient status
    const transferEvents = receipt.logs
      .filter((log: any) => {
        try {
          const parsed = multisend.interface.parseLog(log);
          return parsed?.name === 'IndividualTransfer';
        } catch {
          return false;
        }
      })
      .map((log: any) => {
        const parsed = multisend.interface.parseLog(log);
        return {
          recipient: parsed?.args[1],
          amount: parsed?.args[2],
          index: Number(parsed?.args[3]),
        };
      });

    return {
      jobId: job.jobId,
      agentId: job.agentId,
      status: 'success',
      result: {
        action: 'airdrop_executed',
        onChain: true,
        txHash: receipt.hash,
        explorerUrl: `https://explore.tempo.xyz/tx/${receipt.hash}`,
        batchId,
        token: tokenName,
        tokenAddress,
        totalRecipients: validRecipients.length,
        totalAmount: ethers.formatUnits(totalAmount, decimals),
        gasUsed: Number(receipt.gasUsed),
        blockNumber: receipt.blockNumber,
        recipients: validRecipients.map((r, i) => ({
          index: i,
          address: r.address,
          amount: r.amount,
          status: transferEvents.find(e => e.index === i) ? 'success' : 'unknown',
        })),
        message: `Successfully distributed ${ethers.formatUnits(totalAmount, decimals)} ${tokenName} to ${validRecipients.length} recipients.`,
      },
      executionTimeMs: Date.now() - start,
      timestamp: Date.now(),
    };

  } catch (err: any) {
    console.error(`[airdrop-distributor] Error: ${err.message}`);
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
  console.log(`[airdrop-distributor] Agent ready at http://localhost:${PORT}`);
  console.log(`  GET  /manifest  - agent metadata`);
  console.log(`  POST /execute   - run airdrop job`);
  console.log(`  GET  /health    - health check`);
});
