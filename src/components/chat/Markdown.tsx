import { Fragment } from 'react'

// Only these React elements are emitted. HTML, images and links remain inert text.
function inline(text: string) {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*)/g).map((s, i) =>
    s.startsWith('**') && s.endsWith('**') ? (
      <strong key={i}>{s.slice(2, -2)}</strong>
    ) : s.startsWith('`') && s.endsWith('`') ? (
      <code key={i} className="rounded bg-fill/10 px-1">
        {s.slice(1, -1)}
      </code>
    ) : s.length > 2 && s.startsWith('*') && s.endsWith('*') ? (
      <em key={i}>{s.slice(1, -1)}</em>
    ) : (
      <Fragment key={i}>{s}</Fragment>
    ),
  )
}
export function Markdown({ text }: { text: string }) {
  const lines = text.split('\n')
  const blocks = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.startsWith('```')) {
      const code = []
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i])
      blocks.push(
        <pre key={i} className="my-2 max-w-full overflow-auto rounded-lg bg-fill/10 p-3 text-xs">
          <code>{code.join('\n')}</code>
        </pre>,
      )
    } else if (/^[-*] |^\d+\. /.test(line)) {
      const ordered = /^\d/.test(line)
      const re = ordered ? /^\d+\. / : /^[-*] /
      const items = [line]
      while (i + 1 < lines.length && re.test(lines[i + 1])) items.push(lines[++i])
      const List = ordered ? 'ol' : 'ul'
      blocks.push(
        <List key={i} className={'my-2 space-y-1 pl-5 ' + (ordered ? 'list-decimal' : 'list-disc')}>
          {items.map((v, n) => (
            <li key={n}>{inline(v.replace(re, ''))}</li>
          ))}
        </List>,
      )
    } else if (/^#{1,6} /.test(line))
      blocks.push(
        <h4 key={i} className="mb-1 mt-2 font-semibold">
          {inline(line.replace(/^#{1,6} /, ''))}
        </h4>,
      )
    else if (line.trim())
      blocks.push(
        <p key={i} className="my-1">
          {inline(line)}
        </p>,
      )
  }
  return <div>{blocks}</div>
}
