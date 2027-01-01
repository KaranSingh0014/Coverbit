# Coverbit desk

UI for Coverbit. See the repository README for architecture, setup, demo instructions, and testnet notes.

```bash
cp .env.example .env
npm install
npm test
npm run dev
```

Production needs `VITE_WALLETCONNECT_PROJECT_ID` before WalletConnect can open. Do not invent a project ID. MetaMask, Binance Wallet, and Coinbase Wallet work without it.

