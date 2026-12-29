/**
 * Entry point loaded by backtest.ts and signals.ts. Mention counts are fetched
 * here, before the first bar, because buy() cannot wait for a request.
 */

import MentionFilter from './filter.ts'
import { loadMentions } from './mentions.ts'
import config from './config.json' with { type: 'json' }

const { days, ...options } = config.params

const load = () => loadMentions(config.symbols, days, process.env.ASSETFEED_API_KEY)
const history = await load()

// The live runner stays up for weeks, so refresh the counts once a day.
setInterval(() => {
  load()
    .then((fresh) => Object.assign(history, fresh))
    .catch((error) => console.log(`[!] ${(error as Error).message}`))
}, 24 * 60 * 60 * 1000).unref()

class Strategy extends MentionFilter {
  constructor (symbols: string[] = []) {
    super(symbols, history, options, config.historicBars)

    symbols.filter((symbol) => !history[symbol]).forEach((symbol) => {
      console.log(`[!] ${symbol} is not in mention-filter/config.json, so it will never buy`)
    })
  }
}

export default Strategy
