const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const ITALIC = '\x1b[3m';
const UNDERLINE = '\x1b[4m';
const STRIKE = '\x1b[9m';

/**
 * Scalattice brand — galaxy / seal / sunny (matches scalattice.com brand.css).
 * Accent is sunny orange, used sparingly. Body text is seal on dark terminals.
 */
const TEXT = '\x1b[38;2;203;207;210m'; // seal #CBCFD2
const MUTED = '\x1b[38;2;123;126;128m'; // seal @ ~58%
const BORDER = '\x1b[38;2;44;45;46m'; // seal @ ~14%
const ACCENT = '\x1b[38;2;247;75;1m'; // sunny #F74B01
const ACCENT_SOFT = '\x1b[38;2;200;90;40m'; // softened sunny for H3 / soft chrome
const THINK = ACCENT_SOFT;
const THINK_DIM = '\x1b[38;2;140;70;35m';
const CODE = '\x1b[38;2;220;224;226m'; // seal-light
const RED = '\x1b[38;2;255;69;58m'; // #FF453A
const SUCCESS = '\x1b[38;2;48;209;88m'; // #30D158
const WARN = '\x1b[38;2;232;192;122m'; // #E8C07A
const LINK = '\x1b[38;2;79;140;255m'; // #4F8CFF
/** Mark SVG is white on dark; keep logo near-white. */
const LOGO = '\x1b[38;2;245;245;245m';

/** Bold for TTY table headers; plain text when not a TTY. */
export function boldText(s) {
  const t = String(s ?? '');
  if (!t || !process.stdout.isTTY) return t;
  return `${BOLD}${t}${RESET}`;
}

function visibleLen(s) {
  return String(s || '').replace(/\x1b\[[0-9;]*m/g, '').length;
}

/** Bold header + hairline rule before rows. */
export function tableHeader(line) {
  const plain = String(line ?? '');
  const width = Math.max(8, visibleLen(plain));
  const lead = plain.match(/^\s*/)?.[0] || '';
  const rule = `${lead}${'─'.repeat(Math.max(4, width - lead.length))}`;
  return [boldText(plain), rule];
}

export {
  RESET,
  BOLD,
  DIM,
  ITALIC,
  UNDERLINE,
  STRIKE,
  TEXT,
  MUTED,
  BORDER,
  ACCENT,
  ACCENT_SOFT,
  THINK,
  THINK_DIM,
  CODE,
  RED,
  SUCCESS,
  WARN,
  LINK,
  LOGO,
};
