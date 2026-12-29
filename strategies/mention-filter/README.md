# mention-filter

The Bollinger rules of `example-strategy`, plus one gate: `buy()` only fires if the symbol was talked about more than usual. It is an example of a supplemental data source, not advice about what to trade.

The data is the number of public posts per day that mention an asset, from the [AssetFeed API](https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=grandmaster). There are no prices in it. Your bars still come from the importers.

## Run it

Add your key to `.env`:

```
ASSETFEED_API_KEY=your-key
```

Import bars for the symbols in `config.json` as usual, then:

```shell
$ node backtest.ts -s mention-filter -v
```

Use `-v`: without it the backtester cannot print an empty result, and a gated strategy often has no trades.

## The rule

For a bar dated D, only days up to D-2 are used, because the newest counts arrive late. The latest of those days must be at least `minRatio` times the median of the days before it (at most six days back, at least `minDays` of them).

For stocks, ETFs, forex and commodities, Saturdays and Sundays are left out on both sides, so a Monday or Tuesday bar is judged on Friday. Crypto counts every day. Days with no value are skipped, not read as zero. Market holidays are not treated specially.

## What to expect from a backtest

The strategy asks for the last 7 days of counts. The gate can therefore open only for bars from the last few days, and every older bar is blocked. Import recent bars if you want to see it do anything.

## Config

Each symbol takes a `class` (`stock`, `etf`, `crypto`, `forex`, `commodity`; default `stock`) and an `identifier` (ticker, coin or commodity slug, or forex pair such as `EUR-USD`; default is the symbol name):

```json
"BTCUSD": { "class": "crypto", "identifier": "bitcoin" }
```

`params`: `days` of history to request, `lagDays`, `minRatio`, `minDays`.

One request is made per symbol at start-up and once a day while `signals.ts` keeps running. A missing key or a refused request stops the run with a message.
