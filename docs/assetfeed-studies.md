# AssetFeed mentions and sentiment studies

Two optional studies show what public posts said about the chart's coin, one value per UTC day:

| Study | Pane | Value |
| --- | --- | --- |
| AssetFeed Mentions | bars | number of mentions of the coin |
| AssetFeed Sentiment | line | sentiment index from 0 (very bearish) to 100 (very bullish) |

They are two studies because a chart pane has one price axis, and the two values have different scales.

## Setup

1. Get an API key: see the [AssetFeed Market Data API](https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=open-tradingview).
2. Set `ASSETFEED_API_KEY` in the environment or in a local `.env` file.
3. Start `pnpm dev` or `pnpm preview`, open a Binance, OKX or Coinbase chart on **1D**, and add the studies from **Indicators & Strategies**.

## What to expect

- The studies ask for the last 7 days. If your key allows a longer history, set `ASSETFEED_DAYS` to 14, 30, 90, 180 or 365 and restart the server. A rejected key, a window the key does not allow or a spent request limit is shown as a warning on the study, and the server waits 10 minutes before asking again. Depending on the key, the latest day may be the day before yesterday. Candles without a value stay empty.
- A day with too few posts has no sentiment value. It is left empty, not drawn as zero.
- The key is read by the local Node server only (`server/assetfeed.ts`); the page calls `/api/assetfeed/daily`. A static `dist/` deployment has no such route.
- Each coin is loaded at most once an hour (three API requests).
- The ticker of the chart symbol is resolved with `get_crypto_details`; if the API answers with a different ticker, nothing is drawn.
