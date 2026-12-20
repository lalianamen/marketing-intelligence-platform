import { escapeHtml } from "../email/resend";

/** Letter to the business owner: a company is being handed over to them (English + Russian). */
export function transferEmail(appUrl: string, company: string, fromEmail: string): { subject: string; text: string; html: string } {
  const base = appUrl.replace(/\/+$/, "");
  const link = `${base}/app/companies`;
  const signup = `${base}/signup`;
  const from = fromEmail || "Your marketing partner";
  const subject = `${company}: your marketing dashboard is being handed over to you`;
  const en =
    `${from} is handing the company "${company}" over to you on the marketing platform: its numbers, dashboard, connections and settings.\n\n` +
    `Sign in (or create an account) with this email address, then press "Accept" on the Companies page. The company will be yours.`;
  const ru =
    `${from} передаёт вам компанию «${company}» на маркетинговой платформе: цифры, дашборд, подключения и настройки.\n\n` +
    `Войдите (или зарегистрируйтесь) с этим адресом почты и нажмите «Принять» на странице «Компании». Компания станет вашей.`;
  const text = `${en}\n\n${link}\nNew here? ${signup}\n\n---\n\n${ru}\n\n${link}`;
  const html = `<p>${escapeHtml(en).replace(/\n\n/g, "</p><p>")}</p>
<p><a href="${escapeHtml(link)}">Open the Companies page</a> · <a href="${escapeHtml(signup)}">Create an account</a></p>
<hr/>
<p>${escapeHtml(ru).replace(/\n\n/g, "</p><p>")}</p>
<p><a href="${escapeHtml(link)}">Открыть «Компании»</a> · <a href="${escapeHtml(signup)}">Зарегистрироваться</a></p>`;
  return { subject, text, html };
}
