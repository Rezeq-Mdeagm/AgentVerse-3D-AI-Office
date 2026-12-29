import { cx } from './kit.tsx';

/** A name badge: the A sits at its desk. */
export const Wordmark = ({ className }: { className?: string }) => (
  <span className={cx('inline-flex items-center gap-[0.35em] font-head font-bold leading-none', className)}>
    <svg viewBox="0 0 32 32" className="size-[1.25em]" aria-hidden>
      <rect width="32" height="32" rx="7" fill="#2b59c3" />
      <circle cx="16" cy="9.500" r="4.200" fill="#fff" />
      <path d="M8.500 20c0-4 3.200-5.800 7.500-5.800s7.500 1.800 7.500 5.800z" fill="#fff" />
      <path d="M5 21.500h22M8 21.500V27M24 21.500V27" stroke="#ffd23f" strokeWidth="2.600" strokeLinecap="round" />
    </svg>
    AgentVerse
  </span>
);
