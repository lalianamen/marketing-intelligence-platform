import { Fragment, type ReactNode } from "react";

/**
 * Renders translated text that keeps light formatting inside one sentence, so a
 * translator can move words around freely:
 *   **bold**, `code`, [link text](https://…)  (external links open in a new tab).
 */
export function Rich({ text, linkClassName = "font-medium text-brand-700 underline" }: { text: string; linkClassName?: string }) {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|`(.+?)`|\[(.+?)\]\((\S+?)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(<Fragment key={i++}>{text.slice(last, m.index)}</Fragment>);
    if (m[1] !== undefined) out.push(<strong key={i++}>{m[1]}</strong>);
    else if (m[2] !== undefined) out.push(<code key={i++}>{m[2]}</code>);
    else {
      const href = m[4]!;
      const external = /^https?:/.test(href);
      out.push(
        <a key={i++} className={linkClassName} href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
          {m[3]}
        </a>,
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(<Fragment key={i++}>{text.slice(last)}</Fragment>);
  return <>{out}</>;
}
