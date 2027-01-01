# Coverbit walkthrough script

Target length: about 3 minutes. Hosted desk: https://coverbit.vercel.app

1. Open the desk. Read the hero line: Coverbit lets BNB Chain treasuries and market makers prove hedge, leverage, and drawdown limits to a lender without revealing the book.
2. Read the Judge path. The hosted site can run the labeled local demo today.
3. Stay on Local demo. Load the labeled healthy sample, record the book, permit decrypt, then request public bits. The attestation should read Pass / Pass / Pass.
4. Switch to Lender view. Inventory, hedge, entry, and liquidation stay hidden. The three bits are the product.
5. Load the labeled breach sample and request bits again. The broken checks should read Fail.
6. Switch to BSC testnet. If CoverbitBook and CoverbitMarkOracle are unset, the desk says the addresses are missing. It does not invent them.
7. Open Connect wallet. MetaMask, Binance Wallet, Coinbase Wallet, and WalletConnect are listed. WalletConnect stays off until a real `VITE_WALLETCONNECT_PROJECT_ID` is configured.
8. Recheck the Zama relayer on the dashboard. The labeled local demo does not call the relayer. A live encrypt would.
9. Read the privacy model: what stays encrypted, who can decrypt, and the remaining leaks.

The same script is on the site under Walkthrough, with the recorded video and English captions when `web/public/walkthrough.mp4` and `web/public/walkthrough.vtt` are present.
