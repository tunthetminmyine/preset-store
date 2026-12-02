import { useI18n } from '../lib/i18n';

export type InfoPageKey = 'about' | 'howToBuy' | 'faq' | 'terms' | 'privacy' | 'refund' | 'contact';

const legal: InfoPageKey[] = ['terms', 'privacy', 'refund'];

export function InfoPage({ page }: { page: InfoPageKey }) {
  const { t, tr } = useI18n();
  const title = t(`pages.${page}.title`);

  return (
    <article className="mx-auto max-w-2xl px-5 pt-14">
      <h1 className="font-display text-4xl text-paper sm:text-5xl">{title}</h1>
      {legal.includes(page) && <p className="mt-4 rounded-xl bg-amber/10 p-3 text-xs text-amber">{t('common.draftNotice')}</p>}

      {page === 'faq' ? (
        <div className="mt-10 divide-y divide-line border-y border-line">
          {tr<{ q: string; a: string }[]>('pages.faq.items').map((item) => (
            <details key={item.q} className="group py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium text-paper">
                {item.q}
                <span className="text-xl text-mute transition-transform group-open:rotate-45" aria-hidden="true">+</span>
              </summary>
              <p className="mt-3 text-mute">{item.a}</p>
            </details>
          ))}
        </div>
      ) : (
        <div className="mt-10 space-y-5 leading-relaxed text-paper/85">
          {tr<string[]>(`pages.${page}.body`).map((para) => (
            <p key={para}>{para}</p>
          ))}
        </div>
      )}
    </article>
  );
}
