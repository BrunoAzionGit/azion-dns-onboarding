// Cabeçalho e rodapé no padrão do Azion Community (community.azion.app).
// O rodapé traz o aviso legal exigido pela Azion. Dentro do portal SE Tools (iframe), o portal já mostra
// a marca e o aviso, então aqui ficam só o nome do app e nenhum rodapé.
export const EMBEDDED = typeof window !== 'undefined' && window.self !== window.top;

const LOGO_PATHS = [
  'M86.637 0L85.1445 7.79033L87.861 11.1671L90 0H86.637ZM72.5099 0L69.1465 17.561H72.5111L74.8163 5.52224L84.5333 17.561H86.637L87.0518 15.4112L74.6131 0H72.5099Z',
  'M51.6563 0L48.293 17.561H65.7833L69.1466 0H51.6563ZM54.3884 3.31794H65.1392L63.0467 14.243H52.296L54.3884 3.31794Z',
  'M45.0001 0L41.707 17.561H44.9994L48.2924 0H45.0001Z',
  'M24.217 0L23.5814 3.31801H35.1962L21.3511 14.9756L20.8535 17.561H38.3437L38.9793 14.243H27.3646L41.2126 2.58289L41.7072 0H24.217Z',
  'M18.2868 0L0.490892 14.9821L0 17.561H2.5639L16.349 5.96141L14.1271 17.561H17.4898L20.8537 0H18.2868Z',
];

export function CommunityBrand({ appName, children }) {
  if (EMBEDDED) {
    return (
      <div className="flex items-center gap-2.5 text-[15px] font-semibold">
        {appName}
        {children}
      </div>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-3">
      <a href="https://community.azion.app/" target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-zinc-50" title="Azion Community">
        <svg width="72" height="14" viewBox="0 0 90 18" fill="none" role="img" aria-label="Azion">
          {LOGO_PATHS.map((d) => (
            <path key={d} fillRule="evenodd" clipRule="evenodd" d={d} fill="currentColor" />
          ))}
        </svg>
        <span className="text-sm font-medium tracking-[0.01em] text-brand">community</span>
      </a>
      <span className="select-none text-xl leading-none text-header-border" aria-hidden="true">
        |
      </span>
      <span className="truncate text-sm font-medium text-zinc-50">{appName}</span>
      {children}
    </div>
  );
}

const LINKS = [
  ['Community apps', 'https://community.azion.app/'],
  ['Azion Console', 'https://console.azion.com/'],
  ['Platform status', 'https://status.azion.com/'],
];

// Texto legal em inglês, igual ao dos apps do Azion Community.
export function CommunityFooter({ repository }) {
  if (EMBEDDED) return null;
  const links = repository ? [...LINKS, ['Source code', repository]] : LINKS;
  return (
    <footer className="mt-auto border-t border-ink-600 bg-ink-800 text-xs text-zinc-400">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 sm:px-8">
        <div className="flex flex-wrap gap-2">
          <span>© {new Date().getFullYear()} Azion Community.</span>
          <span>Built on the Azion Platform. Not maintained or supported by Azion.</span>
        </div>
        <nav aria-label="Footer" className="flex flex-wrap gap-4">
          {links.map(([label, href]) => (
            <a key={label} href={href} target="_blank" rel="noopener noreferrer" className="text-zinc-400 hover:text-zinc-100 hover:underline">
              {label}
            </a>
          ))}
        </nav>
      </div>
    </footer>
  );
}
