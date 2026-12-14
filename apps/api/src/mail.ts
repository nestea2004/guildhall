import { config } from './config.js';

type Transport = { sendMail(opts: { from: string; to: string; subject: string; text: string }): Promise<unknown> };
let transport: Transport | null = null;

async function getTransport(): Promise<Transport | null> {
  if (!config.mail.smtpUrl) return null;
  if (!transport) {
    const nodemailer = await import('nodemailer');
    transport = nodemailer.createTransport(config.mail.smtpUrl) as Transport;
  }
  return transport;
}

/**
 * Sends an email. Without SMTP_URL set, the message is written to the API's log
 * instead, so the site owner can still pass on a reset link while testing.
 */
export async function sendMail(to: string, subject: string, text: string) {
  const t = await getTransport();
  if (!t) {
    console.warn(`[mail] SMTP_URL is not set; this email was not sent.\nTo: ${to}\nSubject: ${subject}\n\n${text}\n`);
    return;
  }
  try {
    await t.sendMail({ from: config.mail.from, to, subject, text });
  } catch (e) {
    console.error(`[mail] sending to ${to} failed:`, (e as Error).message);
  }
}
