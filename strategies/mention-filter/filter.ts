import BaseStrategy from '../../lib/BaseStrategy.ts'
import BollingerBands from '../../lib/BollingerBands.ts'
import * as utils from '../../lib/utils.ts'
import { busierThanUsual, type MentionHistory, type MentionOptions } from './mentions.ts'
import type { Bar, SignalCallback } from '../../lib/types.ts'

/**
 * The Bollinger rules of `example-strategy`, with one extra condition on BUY:
 * the symbol had to be talked about more than usual. SELL is never filtered.
 */
class MentionFilter extends BaseStrategy {
  history: Record<string, MentionHistory>
  options: MentionOptions
  historicBars: number

  constructor (symbols: string[], history: Record<string, MentionHistory>, options: MentionOptions, historicBars: number) {
    super(symbols)

    this.history = history
    this.options = options
    this.historicBars = historicBars

    symbols.forEach(symbol => {
      this.symbols[symbol].indicators['BollingerBands'] = new BollingerBands({ period: 20, stdDev: 2 })
    })
  }

  addBar (symbol: string, bar: Bar, callback?: SignalCallback) {
    this.symbols[symbol].indicators['BollingerBands'].nextValue(bar.close)

    super.addBar(symbol, bar, callback)
  }

  /** Was `symbol` busier than usual, as far as the latest bar could know? */
  busy (symbol: string) {
    const history = this.history[symbol]
    const times = this.symbols[symbol].times

    if (!history || times.length === 0) {
      return false
    }

    // `times` holds the bar start parsed in local time; read the date back the same way.
    const start = new Date(times[times.length - 1])
    const date = [start.getFullYear(), start.getMonth() + 1, start.getDate()]
      .map(part => String(part).padStart(2, '0'))
      .join('-')

    return busierThanUsual(history.series, date, history.weekdaysOnly, this.options)
  }

  buy (symbol: string) {
    const data = this.symbols[symbol]

    if (data.times.length < this.historicBars || data.bought === true) {
      return false
    }

    const lowerBand = (data.indicators['BollingerBands'] as BollingerBands).lowerBand
    const buySignal = utils.crossunderSeries(data.close, lowerBand) && this.busy(symbol)

    if (buySignal) {
      data.bought = true
    }

    return buySignal
  }

  sell (symbol: string) {
    const data = this.symbols[symbol]

    if (data.bought !== true) {
      return false
    }

    const sellSignal = utils.crossoverSeries(data.close, (data.indicators['BollingerBands'] as BollingerBands).upperBand)

    if (sellSignal) {
      data.bought = false
    }

    return sellSignal
  }
}

export default MentionFilter
