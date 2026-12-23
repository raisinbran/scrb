import type { ReactNode } from 'react';
import { manualPicture } from './manual-pictures.ts';
import styles from './ManualText.module.css';

interface Props {
  content: string;
  onNavigate(id: string): void;
}

function inline(text: string, onNavigate: Props['onNavigate']): ReactNode[] {
  const pieces: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|\x60[^\x60]+\x60|\[[^\]]+\]\([^)]+\))/g;
  let position = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? position;
    if (start > position) pieces.push(text.slice(position, start));
    const token = match[0] ?? '';
    const key = start;
    if (token.startsWith('**')) {
      pieces.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('\x60')) {
      pieces.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      const id =
        link?.[2] === 'known-issues.md'
          ? 'known-issues'
          : link?.[2] === 'README.md'
            ? 'overview'
            : null;
      pieces.push(
        id ? (
          <a
            key={key}
            href={'#manual-' + id}
            onClick={(event) => {
              event.preventDefault();
              onNavigate(id);
            }}
          >
            {link?.[1]}
          </a>
        ) : (
          (link?.[1] ?? token)
        ),
      );
    }
    position = start + token.length;
  }
  if (position < text.length) pieces.push(text.slice(position));
  return pieces;
}

/** A short bold label that opens a paragraph or list item, such as "**Live text.** Text appears…". */
const LEAD = /^\*\*([^*:.()]{1,40})[.:]\*\* (?=\S)/;
/** The same label further into a paragraph: the text there starts a paragraph of its own. */
const INNER_LEAD = / (?=\*\*[^*:.()]{1,40}[.:]\*\* \S)/;

/** Puts an opening label on its own line as a small heading, so long text is easy to scan. */
function withLead(text: string, onNavigate: Props['onNavigate']): ReactNode {
  const lead = LEAD.exec(text);
  if (!lead) return inline(text, onNavigate);
  return (
    <>
      <strong className={styles.lead}>{lead[1]}</strong>
      {inline(text.slice(lead[0].length), onNavigate)}
    </>
  );
}

function cells(row: string): string[] {
  return row
    .split('|')
    .slice(1, -1)
    .map((part) => part.trim());
}

/** Render only the Markdown constructs used by the two bundled, trusted manual documents. */
export function ManualText({ content, onNavigate }: Props) {
  const blocks = content.trim().split(/\n\s*\n/);
  return (
    <div className={styles.text}>
      {blocks.map((block, index) => {
        const lines = block.trim().split(/\r?\n/);
        const first = lines[0] ?? '';
        if (first.startsWith('## ')) {
          return <h4 key={index}>{first.slice(3)}</h4>;
        }
        if (first.startsWith('### ')) {
          return <h5 key={index}>{first.slice(4)}</h5>;
        }
        const picture = /^!\[([^\]]+)\]\(images\/([a-z-]+)-light\.png\)$/.exec(first);
        if (picture) {
          const [, alt = '', name = ''] = picture;
          return (
            <figure key={index} className={styles.picture}>
              <img className={styles.onLight} src={manualPicture(name, 'light')} alt={alt} />
              <img className={styles.onDark} src={manualPicture(name, 'dark')} alt={alt} />
            </figure>
          );
        }
        if (first.startsWith('|') && lines.length >= 3) {
          const [head = '', , ...rows] = lines;
          return (
            <table key={index}>
              <thead>
                <tr>
                  {cells(head).map((cell, column) => (
                    <th key={column} scope="col">
                      {inline(cell, onNavigate)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {cells(row).map((cell, column) => (
                      <td key={column}>{inline(cell, onNavigate)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          );
        }
        if (first.startsWith('- ') || /^\d+\. /.test(first)) {
          const ordered = !first.startsWith('- ');
          const items = lines.map((line) => line.replace(ordered ? /^\d+\. / : /^- /, ''));
          const children = items.map((item, position) => (
            <li key={position}>{withLead(item, onNavigate)}</li>
          ));
          return ordered ? <ol key={index}>{children}</ol> : <ul key={index}>{children}</ul>;
        }
        return lines
          .join(' ')
          .split(INNER_LEAD)
          .map((text, part) => <p key={`${index}-${part}`}>{withLead(text, onNavigate)}</p>);
      })}
    </div>
  );
}
