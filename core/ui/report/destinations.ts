// Where a report can go, from the window: the clipboard, a file, a GitHub issue. In the app the
// main process copies and shows the save dialog; in a browser on a headless host the browser
// does it itself (the host's clipboard and dialogs are refused there, and wouldn't help anyone
// at the browser). Nothing here sends anything: the person pastes, saves or submits.
// No Node in here (core/ui/windowBundle.test.ts).

import { newIssueLink } from '../../../shared/report/report'

export const inBrowser = (): boolean => !!window.hub?.platform?.remote

// the browser's own clipboard; the old way when the page isn't https (no navigator.clipboard)
async function browserCopy(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text)
    return
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  const ok = document.execCommand('copy')
  area.remove()
  if (!ok) throw new Error("The browser didn't allow copying. Select the text under \"See what's included\" and copy it by hand.")
}

export async function copyReport(text: string): Promise<void> {
  if (inBrowser()) return browserCopy(text)
  const r = await window.hub.report.copy(text)
  if (!r.success) throw new Error(r.message || "Couldn't copy the report.")
}

// null: the person closed the dialog without saving
export async function saveReport(text: string, fileName: string): Promise<string | null> {
  if (inBrowser()) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    return fileName
  }
  const r = await window.hub.report.save(text, fileName)
  if (!r.success) throw new Error(r.message)
  return r.saved ? r.name || fileName : null
}

// Opens the prefilled new-issue page in the browser. A report too long for a link goes on the
// clipboard first, and the page asks to paste it. null: the project isn't public yet
// text: the scrubbed report; a link too long for GitHub keeps its "What happened" part from it
export async function openIssue(o: { title: string; text: string }): Promise<{ pasted: boolean } | null> {
  const link = newIssueLink({ title: o.title, report: o.text })
  if (!link) return null
  if (!link.fullReport) await copyReport(o.text)
  if (inBrowser()) window.open(link.url, '_blank', 'noopener,noreferrer')
  else window.hub.shell.openExternal(link.url)
  return { pasted: !link.fullReport }
}
