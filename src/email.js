// Outgoing email. Uses Resend (https://resend.com) when RESEND_API_KEY is set;
// otherwise the message is written to the server log so an admin can pass it
// on by hand. EMAIL_FROM must be an address on a domain verified in Resend.
const API_KEY = process.env.RESEND_API_KEY;
const FROM = process.env.EMAIL_FROM || "FundFast AI <no-reply@fundfastai.ca>";

export const emailConfigured = () => Boolean(API_KEY);

export async function sendEmail({ to, subject, text }) {
  if (!API_KEY) {
    console.log(`[email not configured] To: ${to}\nSubject: ${subject}\n\n${text}\n`);
    return false;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, to: [to], subject, text }),
  });
  if (!res.ok) {
    console.error(`Email to ${to} failed (${res.status}): ${await res.text().catch(() => "")}`);
    return false;
  }
  return true;
}
