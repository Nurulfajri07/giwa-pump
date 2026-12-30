import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Address } from 'viem';
import { isAddress } from 'viem';
import type { AmmoraV4ConfigSnapshot } from '@ammora-protocol/sdk';
import {
  CHAIN_ID, PREFERRED_OWNER_FEE_BPS, SUPPORTED_OWNER_FEE_PRESETS_BPS, TEMPLATE_CONFIG_ID,
  connectWallet, deployment, executePlan, feePercent, fmt, loadConfig, loadMarket,
  planMigration, planOperatorConfig, planTokenCreation, planTrade, planWrap, short,
  verifyDeployment, type Market, type TradePreview, type TxPlan,
} from './lib';
import './style.css';

const statusName = ['Uninitialized', 'Active — bonding curve', 'ReadyToMigrate', 'Migrated — graduated'];

function PlanBox({ plan, account, onDone }: { plan: TxPlan | null; account: Address | null; onDone: (msg: string) => void }) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setConfirmed(false), [plan]);
  if (!plan) return <div className="plan empty">Preview a transaction to see its plan and expected fees. Nothing is signed from a preview.</div>;
  return <div className="plan">
    <h3>Transaction plan — preview only</h3>
    <strong>{plan.title}</strong>
    <ul>{plan.summary.map((s) => <li key={s}>{s}</li>)}</ul>
    <h4>Expected fees</h4>
    <ul>{plan.expectedFees.map((s) => <li key={s}>{s}</li>)}</ul>
    {plan.warnings?.map((w) => <p className="warn" key={w}>⚠ {w}</p>)}
    <details><summary>{plan.transactions.length} unsigned transaction(s)</summary>
      {plan.transactions.map((tx, i) => <pre key={i}>{i + 1}. to {tx.to}\nvalue {tx.value?.toString() ?? '0'} wei\ndata {tx.data.slice(0, 66)}…</pre>)}
    </details>
    <label className="check"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> I reviewed this plan and explicitly confirm requesting a wallet signature on GIWA Sepolia testnet.</label>
    <button disabled={!account || !confirmed || busy} onClick={async () => {
      if (!account) return; setBusy(true);
      try { onDone(await executePlan(plan, account)); } catch (e: any) { onDone(`Error: ${e.shortMessage || e.message}`); } finally { setBusy(false); }
    }}>{busy ? 'Waiting for wallet / receipt…' : account ? 'Confirm & request wallet signature' : 'Connect wallet first'}</button>
  </div>;
}

function App() {
  const [account, setAccount] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [msg, setMsg] = useState('Testnet only. No mainnet, no real funds.');
  const [verifiedBlock, setVerifiedBlock] = useState<string>('checking…');
  const [feeBps, setFeeBps] = useState(PREFERRED_OWNER_FEE_BPS);
  const [configId, setConfigId] = useState(import.meta.env.VITE_AMMORA_CONFIG_ID || localStorage.getItem('giwa-pump:configId') || '');
  const [config, setConfig] = useState<AmmoraV4ConfigSnapshot | null>(null);
  const [name, setName] = useState('GIWA PUMP Test Token');
  const [symbol, setSymbol] = useState('GPUMP');
  const [metadata, setMetadata] = useState('ipfs://example/giwa-pump/metadata.json');
  const [curve, setCurve] = useState(localStorage.getItem('giwa-pump:curve') || '');
  const [market, setMarket] = useState<Market | null>(null);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('0.001');
  const [slippage, setSlippage] = useState(100);
  const [wrapAmount, setWrapAmount] = useState('0.01');
  const [trade, setTrade] = useState<TradePreview | null>(null);
  const [plan, setPlan] = useState<TxPlan | null>(null);

  useEffect(() => { verifyDeployment().then((b) => setVerifiedBlock(`verified at block ${b}`)).catch((e) => setVerifiedBlock(`verification failed: ${e.shortMessage || e.message}`)); }, []);
  const run = async (fn: () => Promise<void>) => { try { await fn(); } catch (e: any) { setMsg(`Error: ${e.shortMessage || e.message}`); } };

  return <main>
    <header>
      <div><h1>GIWA PUMP</h1><p>Ammora bonding-curve launchpad · GIWA Sepolia · chain {CHAIN_ID}</p></div>
      <button onClick={() => run(async () => { const w = await connectWallet(); setAccount(w.account); setChainId(w.chainId); setMsg(`Connected ${w.account} on chain ${w.chainId}`); })}>
        {account ? `${short(account)} · chain ${chainId}` : 'Connect wallet'}
      </button>
    </header>
    <p className="banner">{msg}</p>

    <section>
      <h2>Pinned deployment catalog</h2>
      <p>SDK <code>@ammora-protocol/sdk@0.4.4</code> · slot <code>{deployment.slot}</code> · {verifiedBlock}</p>
      <div className="grid">
        <span>Registry</span><code>{deployment.contracts.launch.configRegistry}</code>
        <span>LaunchFactory</span><code>{deployment.contracts.launch.factory}</code>
        <span>FeePolicy</span><code>{deployment.contracts.launch.feePolicy}</code>
        <span>WETH quote</span><code>{deployment.contracts.tokens.wrappedNative}</code>
      </div>
    </section>

    <section>
      <h2>1 · Operator launch Config</h2>
      <p>Preferred owner fee is <strong>1.5%</strong> and is supported. Only supported presets can be selected; unsupported fees are never encoded.</p>
      <label>Owner / bonding-curve fee preset
        <select value={feeBps} onChange={(e) => setFeeBps(Number(e.target.value))}>
          {SUPPORTED_OWNER_FEE_PRESETS_BPS.map((f) => <option key={f} value={f}>{feePercent(f)} ({f} bps){f === PREFERRED_OWNER_FEE_BPS ? ' — preferred' : ''}</option>)}
        </select>
      </label>
      <p>Clones reviewed template Config #{TEMPLATE_CONFIG_ID.toString()}, points Partner/leftover/LP recipients at your connected wallet, simulates registration, then shows the plan.</p>
      <button disabled={!account} onClick={() => run(async () => { if (account) { setPlan(await planOperatorConfig(account, feeBps)); setMsg('Config plan preview ready. Review fees, then explicitly confirm.'); } })}>Preview Config registration</button>
      <hr />
      <label>Or load an existing Config ID <input value={configId} onChange={(e) => setConfigId(e.target.value)} placeholder="e.g. 331" /></label>
      <button onClick={() => run(async () => { const c = await loadConfig(BigInt(configId)); setConfig(c); setMsg(`Loaded Config #${c.configId}: fee ${feePercent(c.config.cliffFeeBps)}, threshold ${fmt(c.config.migrationQuoteThreshold)} WETH`); })}>Load Config</button>
      {config && <p>Config #{config.configId.toString()} · fee {feePercent(config.config.cliffFeeBps)} · creator share {feePercent(config.config.creatorShareOfNonProtocolBps)} · creation fee {fmt(config.config.poolCreationFee)} ETH · graduation {fmt(config.config.migrationQuoteThreshold)} WETH</p>}
    </section>

    <section>
      <h2>2 · Create token</h2>
      <label>Token name <input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label>Symbol <input value={symbol} onChange={(e) => setSymbol(e.target.value)} /></label>
      <label>Metadata URI <input value={metadata} onChange={(e) => setMetadata(e.target.value)} /></label>
      <button disabled={!account || !config} onClick={() => run(async () => { if (account && config) { setPlan(await planTokenCreation(account, config, name, symbol, metadata)); setMsg('Token creation preview ready.'); } })}>Preview token creation</button>
      {!config && <p>Load or register a Config first. After registering, load its confirmed ID above.</p>}
    </section>

    <section>
      <h2>3 · Bonding-curve market & graduation</h2>
      <label>Curve address <input value={curve} onChange={(e) => setCurve(e.target.value)} placeholder="0x…" /></label>
      <button onClick={() => run(async () => { if (!isAddress(curve)) throw new Error('Invalid curve address'); const m = await loadMarket(curve); setMarket(m); localStorage.setItem('giwa-pump:curve', curve); setMsg(`Market loaded: ${m.baseSymbol}/${m.quoteSymbol}, ${statusName[m.state.status]}`); })}>Load market</button>
      {market && <div>
        <p><strong>{market.baseSymbol}/{market.quoteSymbol}</strong> · {statusName[market.state.status]} · Config #{market.state.configId.toString()}</p>
        <p>Reserves: {fmt(market.state.baseReserve, market.baseDecimals)} {market.baseSymbol} · {fmt(market.state.quoteReserve, market.quoteDecimals)} {market.quoteSymbol}</p>
        <p>Current fee: {feePercent(market.state.currentFeeBps)} · Creator {short(market.state.creator)} · Partner {short(market.state.partnerRecipient)}</p>
        <div className="progress"><div style={{ width: `${Math.min(100, market.progressBps / 100)}%` }} /></div>
        <p>Graduation progress: {(market.progressBps / 100).toFixed(2)}% of {fmt(market.state.migrationQuoteThreshold, market.quoteDecimals)} {market.quoteSymbol} threshold</p>
        {market.state.status === 3 && <p>Graduated. Canonical pool: <code>{market.state.canonicalPool}</code>. Bonding-curve trading is closed; trade the confirmed pool in Ammora.</p>}
        {market.state.status === 2 && <button onClick={() => run(async () => { if (isAddress(curve)) setPlan(await planMigration(curve, market)); })}>Preview graduation migration</button>}
      </div>}
    </section>

    <section>
      <h2>4 · Quote, buy & sell</h2>
      <p>Buys spend WETH (wrap test ETH first if needed). Sells spend the launch token. Quotes are exact-input and fee-included.</p>
      <label>Wrap test ETH → WETH <input value={wrapAmount} onChange={(e) => setWrapAmount(e.target.value)} /></label>
      <button disabled={!account} onClick={() => run(async () => { if (account) setPlan(await planWrap(account, wrapAmount)); })}>Preview wrap</button>
      <div className="row">
        <button className={side === 'buy' ? 'active' : ''} onClick={() => setSide('buy')}>Buy</button>
        <button className={side === 'sell' ? 'active' : ''} onClick={() => setSide('sell')}>Sell</button>
      </div>
      <label>Amount ({side === 'buy' ? market?.quoteSymbol || 'WETH' : market?.baseSymbol || 'token'}) <input value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label>Slippage bps <input type="number" min="0" max="5000" value={slippage} onChange={(e) => setSlippage(Number(e.target.value))} /></label>
      <button disabled={!account || !market || !isAddress(curve)} onClick={() => run(async () => {
        if (account && market && isAddress(curve)) { const t = await planTrade({ curve, account, side, amount, slippageBps: slippage, market }); setTrade(t); setPlan(t.plan); setMsg(`Quote: ${t.fillKind}. Review the plan and expected fees before confirming.`); }
      })}>Quote & preview {side}</button>
      {trade && market && <p>Quoted output {fmt(trade.amountOut, side === 'buy' ? market.baseDecimals : market.quoteDecimals)} · minimum {fmt(trade.minimumOut, side === 'buy' ? market.baseDecimals : market.quoteDecimals)} · fee {fmt(trade.fee, side === 'buy' ? market.quoteDecimals : market.baseDecimals)}</p>}
    </section>

    <PlanBox plan={plan} account={account} onDone={setMsg} />
    <footer>GIWA Sepolia testnet only · <a href="https://faucet.giwa.io" target="_blank" rel="noreferrer">GIWA faucet</a> · <a href="https://docs.ammora.org/guides/launchpad" target="_blank" rel="noreferrer">Ammora launchpad guide</a></footer>
  </main>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
