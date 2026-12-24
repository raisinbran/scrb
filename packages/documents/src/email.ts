import PostalMime from 'postal-mime';
import { htmlText } from './html.ts';

/** The body of a saved email. Its formatted version keeps lists that the plain one often loses. */
export async function emailText(bytes: Uint8Array): Promise<string> {
  const { html, text } = await PostalMime.parse(bytes);
  return (html && htmlText(html)) || text || '';
}
