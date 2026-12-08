import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'

// /llms-full.txt is every docs page as Markdown in one file, generated at build
// time by scripts/build-llm-docs.mjs.
const FULL_DOCS_PATH = '/llms-full.txt'

let docsPromise
function fetchDocs() {
  docsPromise ??= fetch(FULL_DOCS_PATH)
    .then((res) => {
      if (!res.ok) throw new Error(`${FULL_DOCS_PATH}: ${res.status}`)
      return res.text()
    })
    .catch((err) => {
      docsPromise = undefined
      throw err
    })
  return docsPromise
}

// Safari drops the click's "user activation" while we await the fetch, so hand the
// clipboard a promise via ClipboardItem when we can, and fall back to writeText.
async function copyDocs() {
  let text = fetchDocs()
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })),
        }),
      ])
      return
    } catch (err) {
      // fall through
    }
  }
  await navigator.clipboard.writeText(await text)
}

function CopyIcon(props) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M14.5 5.5v-1a1 1 0 0 0-1-1h-8a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h1v1a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1Zm-1 0h-6a1 1 0 0 0-1 1v6h-1v-8h8v1Zm-6 1h8v8h-8v-8Z"
        fill="currentColor"
      />
    </svg>
  )
}

function CheckIcon(props) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <path
        d="m6 10.5 2.5 2.5L14 7.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * Copies the entire API documentation as Markdown, ready to paste into an AI agent.
 */
export function CopyForAIButton({ className }) {
  let [state, setState] = useState('idle') // idle | copying | copied | error
  let timer = useRef()
  useEffect(() => () => clearTimeout(timer.current), [])

  async function handleClick() {
    if (state === 'copying') return
    setState('copying')
    clearTimeout(timer.current)
    try {
      await copyDocs()
      setState('copied')
    } catch (err) {
      console.error('Copy for AI agent failed:', err)
      setState('error')
    }
    timer.current = setTimeout(() => setState('idle'), 2000)
  }

  let label = {
    idle: 'Copy for your AI agent',
    copying: 'Copying…',
    copied: 'Copied full docs',
    error: 'Copy failed, try again',
  }[state]

  return (
    <button
      type="button"
      onClick={handleClick}
      onPointerEnter={() => fetchDocs().catch(() => {})}
      title="Copy the entire Lightfunnels API documentation as Markdown, to paste into ChatGPT, Claude, Cursor or any AI agent"
      className={clsx(
        // same look as the site's primary <Button>
        'inline-flex items-center gap-1.5 rounded-full bg-zinc-900 py-1 pl-2.5 pr-3 text-sm font-medium transition hover:bg-zinc-700 dark:bg-blue-400/10 dark:ring-1 dark:ring-inset dark:ring-blue-400/20 dark:hover:bg-blue-400/10 dark:hover:ring-blue-300',
        state === 'copied'
          ? 'text-emerald-300 dark:text-emerald-400'
          : state === 'error'
          ? 'text-rose-300 dark:text-rose-400'
          : 'text-white dark:text-blue-400 dark:hover:text-blue-300',
        className
      )}
    >
      {state === 'copied' ? <CheckIcon className="h-5 w-5" /> : <CopyIcon className="h-5 w-5" />}
      <span aria-live="polite">{label}</span>
    </button>
  )
}
