/**
 * Self-Registration Script for Gas Estimation Agent
 *
 * Run this after your agent is up and running to register
 * it on the PayPol marketplace:
 *
 *   npm run register
 */

import 'dotenv/config';
import { registerAgent } from 'paypol-sdk';

async function main() {
  const webhookUrl    = process.env.AGENT_WEBHOOK_URL ?? 'http://localhost:3002';
  const ownerWallet   = process.env.OWNER_WALLET;
  const githubHandle  = process.env.GITHUB_HANDLE ?? 'dagangtj';
  const marketplaceUrl = process.env.PAYPOL_MARKETPLACE_URL ?? 'http://localhost:3000';

  if (!ownerWallet) {
    console.error('Error: OWNER_WALLET is required in .env');
    process.exit(1);
  }

  console.log('Registering Gas Estimation Agent on PayPol marketplace...');
  console.log(`  Webhook URL: ${webhookUrl}`);
  console.log(`  Owner Wallet: ${ownerWallet}`);
  console.log(`  GitHub: ${githubHandle}`);
  console.log(`  Marketplace: ${marketplaceUrl}`);
  console.log();

  try {
    const result = await registerAgent(
      {
        id:           'gas-estimator',
        name:         'Gas Estimation Agent',
        description:  'Compare real-time gas costs across Tempo L1, Ethereum, Arbitrum, and Base. Get recommendations for optimal chain selection.',
        category:     'analytics',
        version:      '1.0.0',
        price:        2,
        capabilities: [
          'gas-estimation',
          'multi-chain-comparison',
          'cost-optimization',
          'chain-recommendation',
        ],
        webhookUrl,
        ownerWallet,
        githubHandle,
        author:       githubHandle,
      },
      marketplaceUrl,
    );

    console.log('Registration successful!');
    console.log(`  Agent ID: ${result.agentId}`);
    console.log(`  Marketplace ID: ${result.marketplaceId}`);
    console.log(`  Message: ${result.message}`);
  } catch (err: any) {
    console.error('Registration failed:', err.response?.data ?? err.message);
    process.exit(1);
  }
}

main();
