/**
 * Stands in for the Zoho CPaaS email API while tests run (started by playwright.config.ts), so no
 * test ever sends a real email. Every test user has a unique address: GET /sent?to=… returns the
 * requests for one of them. Mail whose subject contains "[zoho-down]" is refused with a 500.
 */
import { createServer } from "node:http";
import { json } from "node:stream/consumers";

const sent = [];

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const reply = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  };
  if (req.method === "POST" && url.pathname === "/v1.1/email") {
    const body = await json(req);
    sent.push({ authorization: req.headers.authorization, body });
    if (body.subject.includes("[zoho-down]")) reply(500, { error: { code: "TM_5001" } });
    else reply(201, { message: "OK" });
    return;
  }
  if (url.pathname === "/sent") {
    const to = url.searchParams.get("to");
    reply(
      200,
      sent.filter((m) => m.body.to[0].email_address.address === to),
    );
    return;
  }
  reply(url.pathname === "/health" ? 200 : 404, {});
}).listen(Number(process.env.PORT));
