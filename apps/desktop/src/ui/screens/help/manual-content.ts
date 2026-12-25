import manualMarkdown from '../../../../../../docs/user-manual/README.md?raw';
import knownIssuesMarkdown from '../../../../../../docs/user-manual/known-issues.md?raw';

export interface ManualSection {
  id: string;
  title: string;
  content: string;
}

// Vite embeds both source documents in the UI bundle. There is no network or filesystem lookup
// when an installed copy of Scribe opens Help.
export function manualSections(manual: string, knownIssues: string): ManualSection[] {
  const [intro = '', ...chapters] = unixLines(manual)
    .trim()
    .split(/\n(?=## )/);
  return [
    {
      id: 'overview',
      title: 'Overview',
      content: intro.replace(/^# [^\n]+\n/, '').trim(),
    },
    ...chapters.map((chapter) => {
      const heading = /^## ([^\n]+)\n?/.exec(chapter);
      const title = heading?.[1];
      if (!heading || !title) throw new Error('Unexpected User Manual heading');
      const number = /^(\d+)\. /.exec(title)?.[1];
      return {
        id: number ? 'section-' + number : title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        title,
        content: chapter.slice((heading[0] ?? '').length).trim(),
      };
    }),
    {
      id: 'known-issues',
      title: 'Known issues',
      content: unixLines(knownIssues)
        .replace(/^# [^\n]+\n/, '')
        .trim(),
    },
  ];
}

/** Git on Windows can check these files out with \r\n, which would leave a \r on every title. */
function unixLines(text: string): string {
  return text.replaceAll('\r\n', '\n');
}

export const MANUAL_SECTIONS = manualSections(manualMarkdown, knownIssuesMarkdown);

export const numberedManualSections = MANUAL_SECTIONS.filter((section) =>
  /^section-\d+$/.test(section.id),
);
