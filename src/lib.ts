import {
  AmmoraV4LaunchCurveClient,
  assertAmmoraV4Config,
  buildCreateAmmoraV4Launch,
  classifyAmmoraV4ExactInputFill,
  getAmmoraV4ConfigAtBlock,
  getAmmoraV4PredictedLaunchAtBlock,
  giwaSepoliaAutoRouteDeployment,
  parseAmmoraV4ConfigCreatedReceipt,
  parseAmmoraV4LaunchCreatedReceipt,
  parseAmmoraV4MigratedReceipt,
  parseAmmoraV4SwapReceipt,
  planCreateAmmoraV4Config,
  planERC20Approvals,
  verifyAmmoraV4CoreAtBlock,
  type AmmoraTransaction,
  type AmmoraV4Config,
  type AmmoraV4ConfigSnapshot,
  type AmmoraV4LaunchCurveState,
} from '@ammora-protocol/sdk';
import {
  createPublicClient,
  createWalletClient,
  custom,
  defineChain,
  erc20Abi,
  formatUnits,
  http,
  isAddress,
  parseAbi,
  parseUnits,
  type Address,
  type Hash,
  type PublicClient,
  type WalletClient,
} from 'viem';

export const deployment = giwaSepoliaAutoRouteDeployment;
export const CHAIN_ID = 91342;
export const TEMPLATE_CONFIG_ID = 177n;
export const PREFERRED_OWNER_FEE_BPS = 150;
/**
 * Fee presets observed on enabled WETH configs in the pinned auto-route
 * registry and re-simulated successfully against that registry on
 * 2026-12-31. The UI never offers a fee outside this list.
 */
export const SUPPORTED_OWNER_FEE_PRESETS_BPS = [50, 85, 100, 125, 150, 200, 250] as const;

export const giwaSepolia = defineChain({
  id: CHAIN_ID,
  name: deployment.chain.name,
  nativeCurrency: deployment.chain.nativeCurrency,
  rpcUrls: { default: { http: [import.meta.env.VITE_GIWA_RPC_URL || deployment.chain.rpcUrls[0]] } },
  blockExplorers: { default: { name: 'GIWA Sepolia Explorer', url: deployment.chain.blockExplorerUrl } },
  testnet: true,
});

export const publicClient: PublicClient = createPublicClient({ chain: giwaSepolia, transport: http() });

export type TxPlan = {
  title: string;
  summary: string[];
  transactions: AmmoraTransaction[];
  expectedFees: string[];
  warnings?: string[];
  onConfirmed?: (hashes: Hash[]) => Promise<string>;
};

export function assertSupportedFeeBps(feeBps: number): void {
  if (!(SUPPORTED_OWNER_FEE_PRESETS_BPS as readonly number[]).includes(feeBps)) {
    throw new Error(`Unsupported owner fee ${feeBps} bps. Choose a supported preset.`);
  }
}
export const feePercent = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;
export const short = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—');
export const fmt = (v: bigint, decimals = 18, max = 8) => {
  const s = formatUnits(v, decimals);
  const [w, f = ''] = s.split('.');
  return f ? `${w}.${f.slice(0, max).replace(/0+$/, '')}`.replace(/\.$/, '') : w;
};

export async function verifyDeployment() {
  const blockNumber = await publicClient.getBlockNumber();
  await verifyAmmoraV4CoreAtBlock(publicClient, {
    configRegistry: deployment.contracts.launch.configRegistry,
    launchFactory: deployment.contracts.launch.factory,
    graduationAdapter: deployment.contracts.launch.graduationAdapter,
    feePolicy: deployment.contracts.launch.feePolicy,
  }, blockNumber);
  return blockNumber;
}

export async function loadConfig(configId: bigint): Promise<AmmoraV4ConfigSnapshot> {
  const block = await publicClient.getBlockNumber();
  const snap = await getAmmoraV4ConfigAtBlock(publicClient, deployment.contracts.launch.configRegistry, configId, block);
  if (!snap.enabled) throw new Error(`Config ${configId} is disabled`);
  if (snap.config.quoteToken.toLowerCase() !== deployment.contracts.tokens.wrappedNative.toLowerCase()) {
    throw new Error('Only the pinned WETH quote configuration is supported by this app');
  }
  assertSupportedFeeBps(snap.config.cliffFeeBps);
  return snap;
}

/** Clone the reviewed template policy, point every operator recipient at the connected wallet, set a supported fee, simulate. */
export async function planOperatorConfig(operator: Address, feeBps: number): Promise<TxPlan> {
  assertSupportedFeeBps(feeBps);
  const block = await publicClient.getBlockNumber();
  const template = await getAmmoraV4ConfigAtBlock(publicClient, deployment.contracts.launch.configRegistry, TEMPLATE_CONFIG_ID, block);
  const config: AmmoraV4Config = {
    ...template.config,
    cliffFeeBps: feeBps,
    partnerRecipient: operator,
    leftoverReceiver: operator,
    liquidityDistribution: { ...template.config.liquidityDistribution, partner: operator },
  };
  assertAmmoraV4Config(config, template.segments);
  const plan = await planCreateAmmoraV4Config(publicClient, deployment.contracts.launch.configRegistry, config, template.segments, operator, operator);
  return {
    title: 'Register GIWA PUMP launch Config',
    summary: [
      `Template Config #${TEMPLATE_CONFIG_ID} cloned at block ${block}`,
      `Owner / Partner / leftover / LP partner: ${operator}`,
      `Expected Config ID: ${plan.expectedConfigId} (receipt is final)`,
      `Simulated Config hash: ${plan.simulatedConfigHash}`,
      `Graduation threshold: ${fmt(config.migrationQuoteThreshold)} WETH`,
      `Token decimals / supply: ${config.tokenDecimals} / ${fmt(config.totalSupply, config.tokenDecimals, 2)}`,
    ],
    transactions: [plan.transaction],
    expectedFees: [
      `Bonding-curve trade fee: ${feePercent(feeBps)} (${feeBps} bps)`,
      `Creator share of non-protocol fees: ${feePercent(config.creatorShareOfNonProtocolBps)}; remainder to Partner/operator`,
      `Pool creation fee charged to creators: ${fmt(config.poolCreationFee)} ETH`,
      'Plus GIWA Sepolia testnet gas',
    ],
    onConfirmed: async ([hash]) => {
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const created = parseAmmoraV4ConfigCreatedReceipt(receipt, deployment.contracts.launch.configRegistry);
      localStorage.setItem('giwa-pump:configId', created.configId.toString());
      return `Config #${created.configId} registered. Hash ${created.configHash}`;
    },
  };
}

export async function planTokenCreation(creator: Address, snap: AmmoraV4ConfigSnapshot, name: string, symbol: string, metadataURI: string): Promise<TxPlan> {
  if (!name.trim() || !symbol.trim() || !metadataURI.trim()) throw new Error('Name, symbol and metadata URI are required');
  const block = await publicClient.getBlockNumber();
  const predicted = await getAmmoraV4PredictedLaunchAtBlock(publicClient, deployment.contracts.launch.factory, creator, snap.configId, metadataURI, block);
  const built = buildCreateAmmoraV4Launch(
    { name: name.trim(), symbol: symbol.trim().toUpperCase(), metadataURI: metadataURI.trim(), creatorMetadataURI: metadataURI.trim(), tokenDecimals: snap.config.tokenDecimals },
    snap.configId,
    snap.config.poolCreationFee,
  );
  return {
    title: `Create ${symbol.toUpperCase()} on GIWA PUMP`,
    summary: [
      `Config #${snap.configId} (${snap.configHash})`,
      `Creator: ${creator}`,
      `Predicted token: ${predicted.token}`,
      `Predicted bonding curve: ${predicted.curve}`,
      'Prediction is nonce-sensitive; the LaunchCreated receipt is final.',
    ],
    transactions: [{ to: deployment.contracts.launch.factory, data: built.data, value: built.value }],
    expectedFees: [
      `Pool creation fee: ${fmt(snap.config.poolCreationFee)} ETH`,
      `Future bonding-curve trade fee: ${feePercent(snap.config.cliffFeeBps)}`,
      'Plus GIWA Sepolia testnet gas',
    ],
    onConfirmed: async ([hash]) => {
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const launch = parseAmmoraV4LaunchCreatedReceipt(receipt, deployment.contracts.launch.factory);
      localStorage.setItem('giwa-pump:curve', launch.curve);
      localStorage.setItem('giwa-pump:token', launch.token);
      return `Token ${launch.token} · Curve ${launch.curve}`;
    },
  };
}

export type Market = {
  state: AmmoraV4LaunchCurveState;
  baseSymbol: string;
  baseDecimals: number;
  quoteSymbol: string;
  quoteDecimals: number;
  progressBps: number;
  migrated: boolean;
  ready: boolean;
};

export function curveClient(curve: Address) {
  return new AmmoraV4LaunchCurveClient(publicClient, curve, {
    launchFactory: deployment.contracts.launch.factory,
    feePolicy: deployment.contracts.launch.feePolicy,
  });
}

export async function loadMarket(curve: Address): Promise<Market> {
  const client = curveClient(curve);
  const block = await publicClient.getBlockNumber();
  const [state, progress] = await Promise.all([client.getStateAtBlock(block), client.getMigrationProgressAtBlock(block)]);
  const read = (token: Address, fn: 'symbol' | 'decimals') => publicClient.readContract({ address: token, abi: erc20Abi, functionName: fn, blockNumber: block });
  const [baseSymbol, baseDecimals, quoteSymbol, quoteDecimals] = await Promise.all([
    read(state.baseToken, 'symbol'), read(state.baseToken, 'decimals'), read(state.quoteToken, 'symbol'), read(state.quoteToken, 'decimals'),
  ]);
  return { state, baseSymbol: String(baseSymbol), baseDecimals: Number(baseDecimals), quoteSymbol: String(quoteSymbol), quoteDecimals: Number(quoteDecimals), progressBps: progress.progressBps, migrated: progress.migrated, ready: progress.ready };
}

export type TradePreview = { plan: TxPlan; amountOut: bigint; fee: bigint; minimumOut: bigint; fillKind: string; warnings: string[] };

export async function planTrade(args: {
  curve: Address; account: Address; side: 'buy' | 'sell'; amount: string; slippageBps: number; market: Market;
}): Promise<TradePreview> {
  const { curve, account, side, market } = args;
  if (market.state.status !== 1) throw new Error(`Curve status is ${market.state.status}; bonding-curve trading requires Active (1)`);
  const inDecimals = side === 'buy' ? market.quoteDecimals : market.baseDecimals;
  const outDecimals = side === 'buy' ? market.baseDecimals : market.quoteDecimals;
  const inSymbol = side === 'buy' ? market.quoteSymbol : market.baseSymbol;
  const outSymbol = side === 'buy' ? market.baseSymbol : market.quoteSymbol;
  const amountIn = parseUnits(args.amount || '0', inDecimals);
  if (amountIn <= 0n) throw new Error('Amount must be positive');
  const baseForQuote = side === 'sell';
  const client = curveClient(curve);
  const block = await publicClient.getBlockNumber();
  const quote = await client.quoteExactInputAtBlock(amountIn, baseForQuote, block);
  const fill = classifyAmmoraV4ExactInputFill(quote, baseForQuote);
  const warnings: string[] = [];
  if (fill.kind === 'terminal-dust') throw new Error('Terminal-dust quote: output would be zero. Do not approve; choose another amount.');
  if (fill.kind === 'partial') throw new Error('Partial sell quote: reduce the amount or refresh. Partial execution stays disabled.');
  if (fill.kind === 'graduation-boundary') warnings.push(`Graduation boundary: ${fmt(fill.consumedAmountIn, inDecimals)} ${inSymbol} consumed, ${fmt(fill.refundableAmountIn, inDecimals)} ${inSymbol} unused/refundable. Migration is a separate transaction after confirmation.`);
  const planned = await client.planSwapExactInput({
    includedAmountIn: amountIn,
    baseForQuote,
    allowPartialFill: fill.allowPartialFill,
    slippageBps: args.slippageBps,
    recipient: account,
    deadline: BigInt(Math.floor(Date.now() / 1000) + 20 * 60),
  });
  const approvals = await planERC20Approvals(publicClient, account, planned.approvalRequirements);
  const approvalTxs = approvals.flatMap((a) => a.transactions);
  const transactions = [...approvalTxs, planned.transaction];
  return {
    amountOut: planned.quote.amountOut,
    fee: planned.quote.fee,
    minimumOut: planned.quote.minimumAmountOut,
    fillKind: fill.kind,
    warnings,
    plan: {
      title: `${side === 'buy' ? 'Buy' : 'Sell'} ${market.baseSymbol} on bonding curve`,
      summary: [
        `Input: ${fmt(amountIn, inDecimals)} ${inSymbol} (exact-input, fee included)`,
        `Quoted output: ${fmt(planned.quote.amountOut, outDecimals)} ${outSymbol}`,
        `Minimum output after ${args.slippageBps} bps slippage: ${fmt(planned.quote.minimumAmountOut, outDecimals)} ${outSymbol}`,
        `Fill: ${fill.kind}; quote block ${planned.quote.asOfBlock}`,
        approvalTxs.length ? `${approvalTxs.length} exact ERC-20 approval transaction(s) first` : 'No ERC-20 approval needed',
        `Curve: ${curve}`,
      ],
      transactions,
      expectedFees: [
        `Curve fee in quote: ${fmt(planned.quote.fee, inDecimals)} ${inSymbol} (${feePercent(market.state.currentFeeBps)} current fee)`,
        'Plus GIWA Sepolia testnet gas for each transaction',
      ],
      warnings,
      onConfirmed: async (hashes) => {
        const receipt = await publicClient.waitForTransactionReceipt({ hash: hashes[hashes.length - 1] });
        const swap = parseAmmoraV4SwapReceipt(receipt, curve, { trader: account, recipient: account, baseForQuote, requestedAmountIn: amountIn, minimumAmountOut: planned.quote.minimumAmountOut });
        return `Swap confirmed: consumed ${fmt(swap.consumedAmountIn, inDecimals)} ${inSymbol}, received ${fmt(swap.amountOut, outDecimals)} ${outSymbol}, fee ${fmt(swap.fee, inDecimals)} ${inSymbol}`;
      },
    },
  };
}

export async function planWrap(account: Address, amount: string): Promise<TxPlan> {
  const value = parseUnits(amount || '0', 18);
  if (value <= 0n) throw new Error('Wrap amount must be positive');
  const abi = parseAbi(['function deposit() payable']);
  // Encode through viem simulation-free builder path: wallet sends deposit() with value.
  const { encodeFunctionData } = await import('viem');
  return {
    title: 'Wrap test ETH to WETH',
    summary: [`Wrap ${fmt(value)} ETH → ${fmt(value)} WETH for ${account}`, 'Keep separate ETH for gas.'],
    transactions: [{ to: deployment.contracts.tokens.wrappedNative, data: encodeFunctionData({ abi, functionName: 'deposit' }), value }],
    expectedFees: ['No protocol fee; GIWA Sepolia testnet gas only'],
  };
}

export async function planMigration(curve: Address, market: Market): Promise<TxPlan> {
  if (market.state.status !== 2) throw new Error('Migration preview is available only when status is ReadyToMigrate (2)');
  const block = await publicClient.getBlockNumber();
  const planned = await curveClient(curve).planMigrateAtBlock(block);
  return {
    title: 'Graduate: migrate curve to liquidity pool',
    summary: [`Curve: ${curve}`, `Quote reserve: ${fmt(market.state.quoteReserve, market.quoteDecimals)} ${market.quoteSymbol}`, `Threshold: ${fmt(market.state.migrationQuoteThreshold, market.quoteDecimals)} ${market.quoteSymbol}`, `Plan block: ${planned.asOfBlock}`],
    transactions: [planned.transaction],
    expectedFees: ['Migration fee is encoded in the Config; plus GIWA Sepolia testnet gas'],
    onConfirmed: async ([hash]) => {
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const migrated = parseAmmoraV4MigratedReceipt(receipt, curve);
      return `Graduated. Canonical pool: ${migrated.canonicalPool}`;
    },
  };
}

export function walletFromInjected(): WalletClient {
  const eth = (window as any).ethereum;
  if (!eth) throw new Error('No injected wallet found. Install MetaMask or another EVM wallet.');
  return createWalletClient({ chain: giwaSepolia, transport: custom(eth) });
}

export async function connectWallet(): Promise<{ account: Address; chainId: number }> {
  const eth = (window as any).ethereum;
  if (!eth) throw new Error('No injected wallet found. Install MetaMask or another EVM wallet.');
  const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as Address[];
  let chainId = Number(await eth.request({ method: 'eth_chainId' }));
  if (chainId !== CHAIN_ID) {
    try {
      await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: `0x${CHAIN_ID.toString(16)}` }] });
    } catch (e: any) {
      if (e?.code !== 4902) throw e;
      await eth.request({ method: 'wallet_addEthereumChain', params: [{ chainId: `0x${CHAIN_ID.toString(16)}`, chainName: 'GIWA Sepolia', nativeCurrency: deployment.chain.nativeCurrency, rpcUrls: [deployment.chain.rpcUrls[0]], blockExplorerUrls: [deployment.chain.blockExplorerUrl] }] });
    }
    chainId = Number(await eth.request({ method: 'eth_chainId' }));
  }
  if (!accounts[0] || !isAddress(accounts[0])) throw new Error('Wallet returned no valid account');
  return { account: accounts[0], chainId };
}

export async function executePlan(plan: TxPlan, account: Address): Promise<string> {
  const { chainId } = await connectWallet();
  if (chainId !== CHAIN_ID) throw new Error(`Wrong chain ${chainId}; GIWA Sepolia ${CHAIN_ID} required`);
  const wallet = walletFromInjected();
  const hashes: Hash[] = [];
  for (const tx of plan.transactions) {
    const hash = await wallet.sendTransaction({ account, chain: giwaSepolia, to: tx.to, data: tx.data, value: tx.value ?? 0n });
    hashes.push(hash);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`Transaction reverted: ${hash}`);
  }
  return plan.onConfirmed ? plan.onConfirmed(hashes) : `Confirmed: ${hashes.join(', ')}`;
}
