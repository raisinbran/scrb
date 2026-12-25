import { useOpenHelp } from '../lib/navigation.tsx';
import { IconButton } from './IconButton.tsx';

/** The "?" beside a screen's title. Opens Help at that screen's chapter of the User Manual. */
export function HelpLink({ screen, chapter }: { screen: string; chapter: number }) {
  const openHelp = useOpenHelp();
  // No shell is mounted in isolated tests, so there is no Help to open.
  if (!openHelp) return null;
  return <IconButton label={`Help with ${screen}`} icon="help" onClick={() => openHelp(chapter)} />;
}
