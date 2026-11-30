import { useEffect, useState } from 'react'
import { parseProgress, progressKey } from '../data/lesson_progress'
import { backfillFinishedLessons, clayBalance, clayChangedEvent, clayKey, readLedger, saveLedger } from '../data/clay'

function readSavedProgress() {
  try { return parseProgress(localStorage.getItem(progressKey)) } catch { return {} }
}

// Done while reading the first balance, not in an effect, so credit for lessons finished
// before clay existed is simply there, without a "+30" pop. It runs once per device.
function balanceAfterBackfill() {
  const ledger = readLedger()
  const filled = backfillFinishedLessons(ledger, readSavedProgress(), new Date())
  if (filled !== ledger) saveLedger(filled)
  return clayBalance(filled)
}

export default function useClay() {
  const [balance, setBalance] = useState(balanceAfterBackfill)
  useEffect(() => {
    function refresh() { setBalance(clayBalance(readLedger())) }
    window.addEventListener(clayChangedEvent, refresh)
    // Leaving the lesson summary before its clay balls land still shows the new total.
    window.addEventListener('hashchange', refresh)
    // Other tabs: the browser fires "storage" when they save.
    function refreshFromOtherTab(event: StorageEvent) { if (event.key === clayKey) refresh() }
    window.addEventListener('storage', refreshFromOtherTab)
    return () => {
      window.removeEventListener(clayChangedEvent, refresh)
      window.removeEventListener('hashchange', refresh)
      window.removeEventListener('storage', refreshFromOtherTab)
    }
  }, [])
  return balance
}
