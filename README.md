# PermitLedger

Normalized US municipal building permits & active-project lead API, MCP server, and Apify Pay-Per-Event Actor across **23 live-verified US metros**.

## Local Commands

```bash
npm run typecheck    # Strict TypeScript check
npm test             # Unit tests (classifier, normalization, billing, MCP)
npm run test:live    # Live integration tests against all 23 municipal portals + local HTTP/MCP server
npm run dev          # Start local REST + MCP + landing server on :3000
npm run actor:local  # Run Apify PPE Actor locally and write normalized permits to storage/datasets/default
```

Repository: https://github.com/vibepicks-dev/permitledger · Live API: https://permitledger-lemon.vercel.app
