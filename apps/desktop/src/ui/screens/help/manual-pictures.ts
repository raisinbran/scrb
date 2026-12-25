// Vite copies the User Manual's pictures into the app, so Help shows them without a network.
const PICTURES = import.meta.glob<string>('../../../../../../docs/user-manual/images/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
});

/** The address of one picture. Each picture exists in both themes. */
export function manualPicture(name: string, theme: 'light' | 'dark'): string {
  const address = PICTURES[`../../../../../../docs/user-manual/images/${name}-${theme}.png`];
  if (address === undefined) throw new Error(`Missing User Manual picture: ${name}-${theme}.png`);
  return address;
}
