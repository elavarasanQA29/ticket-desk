import type { TestUser } from "./fixtures";

/** Where playwright.config.ts starts test/support/mail-server.mjs. */
const MAIL_SERVER = "http://localhost:5198";

export type SentMail = {
  authorization: string;
  body: {
    from: { address: string; name: string };
    to: { email_address: { address: string; name: string } }[];
    subject: string;
    htmlbody: string;
    textbody: string;
  };
};

/** Every email the app tried to send to `user`, oldest first. */
export async function mailsTo(user: TestUser): Promise<SentMail[]> {
  const res = await fetch(`${MAIL_SERVER}/sent?to=${encodeURIComponent(user.email)}`);
  return (await res.json()) as SentMail[];
}
