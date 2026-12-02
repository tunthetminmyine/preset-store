import type { Platform } from '../../shared/types';
import { useI18n } from '../lib/i18n';

export function PlatformTag({ platform }: { platform: Platform }) {
  const { t } = useI18n();
  const color = platform === 'lightroom' ? 'bg-amber' : 'bg-teal';
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-mute">
      <span className={`h-1.5 w-1.5 rounded-full ${color}`} aria-hidden="true" />
      {platform === 'lightroom' ? t('nav.lightroom') : t('nav.resolve')}
    </span>
  );
}
