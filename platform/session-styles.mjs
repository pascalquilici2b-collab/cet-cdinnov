import {readFile} from 'node:fs/promises';

// A stored session may already be expired when the entry script runs.
// Include the lock and dialog styles before first paint, even on a cold start.
export async function withSessionStyles(html) {
  const css = await readFile(new URL('./client/session-ui.css', import.meta.url), 'utf8');
  if (!html.includes('</head>')) throw new Error('Missing head for session styles');
  return html.replace(/<style id="cdi-session-style">[\s\S]*?<\/style>\n?/g, '')
    .replace('</head>', () => `<style id="cdi-session-style">\n${css}</style>\n</head>`);
}
