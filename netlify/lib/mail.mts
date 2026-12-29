// Invite mails, sent over any SMTP account (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM).
import nodemailer from 'nodemailer'

export type Lang = 'en' | 'es'
type InviteMail = { to: string; lang: Lang; link: string; inviter: string; group: string | null; days: number }

export const mailConfigured = () => Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS)

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function inviteMail({ lang, link, inviter, group, days }: Omit<InviteMail, 'to'>) {
  const es = lang === 'es'
  const subject = group
    ? es ? `${inviter} te invita a «${group}» en Odyssey` : `${inviter} invited you to "${group}" on Odyssey`
    : es ? `${inviter} te invita a probar Odyssey` : `${inviter} invited you to try Odyssey`
  const intro = group
    ? es
      ? `${inviter} te invita a formar parte del grupo «${group}» en Odyssey, donde sus miembros comparten sus viajes por carretera en un mapa.`
      : `${inviter} invited you to join the group "${group}" on Odyssey, where its members share their road trips on one map.`
    : es
      ? `${inviter} te invita a probar la beta de Odyssey: tus viajes por carretera, en un mapa. Crea tu cuenta, tu propio grupo y suma a tu gente.`
      : `${inviter} invited you to the Odyssey beta: your road trips, on one map. Create your account, start your own group and add your people.`
  const button = es ? 'Abrir la invitación' : 'Open the invite'
  const note = es
    ? `El enlace es personal y vale ${days} días. Si no esperabas este correo, puedes ignorarlo.`
    : `The link is personal and works for ${days} days. If you weren't expecting this email, you can ignore it.`
  return {
    subject,
    text: `${intro}\n\n${button}: ${link}\n\n${note}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f3347">
<h1 style="font-family:Georgia,serif;font-size:24px;color:#163e60;margin:0 0 16px">Odyssey</h1>
<p style="font-size:16px;line-height:1.5">${escapeHtml(intro)}</p>
<p style="margin:24px 0"><a href="${escapeHtml(link)}" style="background:#163e60;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block;font-weight:bold">${button}</a></p>
<p style="font-size:13px;line-height:1.5;color:#5b7083">${note}</p>
</div>`,
  }
}

export async function sendInviteMail({ to, ...rest }: InviteMail) {
  const port = Number(process.env.SMTP_PORT || 465)
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    // Functions have about 10 s in all.
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 7000,
  })
  await transport.sendMail({ from: process.env.MAIL_FROM || `Odyssey <${process.env.SMTP_USER}>`, to, ...inviteMail(rest) })
}
