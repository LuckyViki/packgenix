/**
 * Packgenix Pages Worker (Advanced mode, _worker.js).
 * Handles every request: the inquiry form API + the /home redirect,
 * everything else falls through to the static assets.
 *
 * POST /api/contact — JSON or form-encoded inquiry, sends to
 * export@packgenix.com via Resend (needs the RESEND_API_KEY secret and
 * the send.packgenix.com domain verified in Resend).
 * POST /contact — no-JS fallback for the contact page form, returns a
 * thank-you HTML page.
 * /home or /home/ — 301 to / (Pages _redirects is not applied in
 * Advanced mode, so the rule lives here).
 */

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "Content-Type": "application/json" },
  });
}

function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function readInquiry(request) {
  const data = {};
  const ct = request.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    Object.assign(data, await request.json());
  } else {
    const fd = await request.formData();
    fd.forEach((v, k) => {
      data[k] = v;
    });
  }
  return {
    name: String(data.name || "").trim().slice(0, 100),
    email: String(data.email || "").trim().slice(0, 200),
    phone: String(data.phone || "").trim().slice(0, 50),
    message: String(data.message || "").trim().slice(0, 5000),
    page: String(data.page || "").slice(0, 300),
    product: String(data.product || "").slice(0, 300),
  };
}

// Bot spam filter (2026-12-14: link-injection submission with an HTML
// anchor in the Name field). Real buyers never put a URL or HTML tag in
// their name; an HTML anchor in the message is likewise a bot signature.
// Matching submissions are silently dropped with a fake success response
// so the bot gets no signal to adapt.
function isSpam(inq) {
  const name = inq.name.toLowerCase();
  const message = inq.message.toLowerCase();
  if (name.includes("http://") || name.includes("https://") ||
      name.includes("www.") || name.includes("<a") ||
      name.includes("href=") || name.includes("***")) {
    return true;
  }
  if (message.includes("<a href") || message.includes("[/url]")) {
    return true;
  }
  return false;
}

function validate(inq) {
  if (!inq.name || !inq.email || !inq.message) {
    return "Name, email and message are required.";
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inq.email)) {
    return "Please enter a valid email address.";
  }
  return null;
}

async function sendInquiry(env, inq) {
  if (!env.RESEND_API_KEY) {
    return { ok: false, status: 503, error: "Email service is not configured yet." };
  }
  const subject = "New inquiry from " + inq.name + " — Packgenix website";
  const textLines = [
    "New inquiry from the Packgenix website.",
    "",
    "Name: " + inq.name,
    "Email: " + inq.email,
    "Phone: " + (inq.phone || "-"),
    "Page: " + (inq.page || "-"),
    "Product / page title: " + (inq.product || "-"),
    "",
    "Message:",
    inq.message,
  ];
  const html =
    "<h2>New inquiry from the Packgenix website</h2>" +
    "<p><strong>Name:</strong> " + esc(inq.name) + "<br>" +
    "<strong>Email:</strong> " + esc(inq.email) + "<br>" +
    "<strong>Phone:</strong> " + esc(inq.phone || "-") + "<br>" +
    "<strong>Page:</strong> " + esc(inq.page || "-") + "<br>" +
    "<strong>Product / page title:</strong> " + esc(inq.product || "-") + "</p>" +
    "<p><strong>Message:</strong></p><p>" + esc(inq.message).replace(/\n/g, "<br>") + "</p>";

  let res;
  try {
    res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.RESEND_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "Packgenix Website <website@send.packgenix.com>",
        to: ["export@packgenix.com"],
        reply_to: inq.email,
        subject: subject,
        text: textLines.join("\n"),
        html: html,
      }),
    });
  } catch (e) {
    return { ok: false, status: 502, error: "Could not reach the email service. Please try again or email export@packgenix.com directly." };
  }
  if (!res.ok) {
    return { ok: false, status: 502, error: "Email send failed. Please try again or email export@packgenix.com directly." };
  }
  return { ok: true, status: 200 };
}

function thanksPage() {
  return new Response(
    "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\">" +
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
    "<title>Thank You | Packgenix</title>" +
    "<style>body{margin:0;font-family:Arial,Helvetica,sans-serif;background:#FFF;color:#475569;}" +
    ".wrap{max-width:720px;margin:0 auto;padding:96px 24px;text-align:center;}" +
    "h1{color:#0F172A;font-size:32px;margin:0 0 16px;}p{font-size:16px;line-height:1.6;margin:0 0 32px;}" +
    "a.btn{display:inline-block;background:#2563EB;color:#FFF;text-decoration:none;padding:12px 28px;border-radius:6px;font-size:16px;margin:0 8px;}" +
    "a.link{color:#2563EB;}</style></head><body><div class=\"wrap\">" +
    "<h1>Thank You! Your inquiry has been sent.</h1>" +
    "<p>Our team will get back to you shortly. If you need an urgent reply, email us directly at " +
    "<a class=\"link\" href=\"mailto:export@packgenix.com\">export@packgenix.com</a>.</p>" +
    "<a class=\"btn\" href=\"/\">Back to Homepage</a>" +
    "<a class=\"btn\" href=\"/products/\">Browse Products</a>" +
    "</div></body></html>",
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
  );
}

function errorPage(message) {
  return new Response(
    "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\">" +
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
    "<title>Submission Failed | Packgenix</title>" +
    "<style>body{margin:0;font-family:Arial,Helvetica,sans-serif;background:#FFF;color:#475569;}" +
    ".wrap{max-width:720px;margin:0 auto;padding:96px 24px;text-align:center;}" +
    "h1{color:#0F172A;font-size:28px;margin:0 0 16px;}p{font-size:16px;line-height:1.6;margin:0 0 32px;}" +
    "a.btn{display:inline-block;background:#2563EB;color:#FFF;text-decoration:none;padding:12px 28px;border-radius:6px;font-size:16px;margin:0 8px;}" +
    "a.link{color:#2563EB;}</style></head><body><div class=\"wrap\">" +
    "<h1>Submission Failed</h1><p>" + esc(message) + "</p>" +
    "<p>Please try again, or email us directly at " +
    "<a class=\"link\" href=\"mailto:export@packgenix.com\">export@packgenix.com</a>.</p>" +
    "<a class=\"btn\" href=\"/contact/\">Back to Contact</a>" +
    "</div></body></html>",
    { status: 502, headers: { "Content-Type": "text/html; charset=utf-8" } }
  );
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    // Tolerate copied URLs with trailing CJK punctuation, e.g. /products/。
    let decodedPath = path;
    try { decodedPath = decodeURIComponent(path); } catch (e) {}
    const cleanedPath = decodedPath.replace(/[。．，、；：]+$/u, "");
    if (cleanedPath !== decodedPath) {
      let targetPath = cleanedPath === "" ? "/" : cleanedPath;
      if (targetPath !== "/" && !targetPath.endsWith("/") && !/\.[a-z0-9]+$/i.test(targetPath)) targetPath += "/";
      return Response.redirect(url.origin + encodeURI(targetPath) + url.search, 301);
    }

    // Retired pre-launch product URL (paint/coatings film wrapper): gone for good
    if (path.replace(/\/+$/, "") === "/products/chemical-packaging-film-wrapping-machine-for-paint-coatings-and-adhesives") {
      return new Response("Gone", { status: 410, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }

    // Apex -> www in one hop, straight to the canonical trailing-slash URL
    if (url.hostname === "packgenix.com") {
      let target = path;
      if (target !== "/" && !target.endsWith("/") && !/\.[a-z0-9]+$/i.test(target)) target += "/";
      return Response.redirect("https://www.packgenix.com" + target + url.search, 301);
    }

    // /home -> / (Pages _redirects is not applied in Advanced mode)
    if (path === "/home" || path === "/home/") {
      return Response.redirect(url.origin + "/", 301);
    }

    // Legacy pre-launch paths with a current equivalent -> 301
    const legacy = {
      "/film-wrapping-machines": "/products/film-wrapping-machines/",
      "/sachet-packaging-machines": "/products/sachet-packaging-machines/",
      "/vertical-form-fill-seal-machines": "/products/vffs-packaging-machines/",
      "/about-us": "/about/",
      "/blog/packaging-machine-quote-information": "/contact/",
      "/applications/contract-packaging": "/applications/",
      "/packaging-machines": "/products/",
    };
    const legacyTarget = legacy[path.replace(/\/+$/, "")];
    if (legacyTarget) {
      return Response.redirect(url.origin + legacyTarget, 301);
    }

    if (path === "/api/contact") {
      if (request.method !== "POST") {
        return json({ ok: false, error: "Method not allowed." }, 405);
      }
      let inq;
      try {
        inq = await readInquiry(request);
      } catch (e) {
        return json({ ok: false, error: "Invalid request body." }, 400);
      }
      const err = validate(inq);
      if (err) return json({ ok: false, error: err }, 400);
      if (isSpam(inq)) return json({ ok: true });
      const result = await sendInquiry(env, inq);
      if (!result.ok) return json({ ok: false, error: result.error }, result.status);
      return json({ ok: true });
    }

    // No-JS fallback: the contact page form posts here as plain form data.
    if ((path === "/contact" || path === "/contact/") && request.method === "POST") {
      let inq;
      try {
        inq = await readInquiry(request);
      } catch (e) {
        return errorPage("Invalid request. Please try again.");
      }
      const err = validate(inq);
      if (err) return errorPage(err);
      if (isSpam(inq)) return thanksPage();
      const result = await sendInquiry(env, inq);
      if (!result.ok) return errorPage(result.error);
      return thanksPage();
    }

    const response = await env.ASSETS.fetch(request);

    // Inject Google Tag Manager (GTM-5V9PQ3L3) into every HTML page so
    // GA4 (G-C40XV06CHP, configured inside GTM) collects site data.
    const contentType = response.headers.get("content-type") || "";
    if (request.method === "GET" && response.status === 200 && contentType.includes("text/html")) {
      const gtmHead =
        "<!-- Google Tag Manager -->" +
        "<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':" +
        "new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0]," +
        "j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=" +
        "'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);" +
        "})(window,document,'script','dataLayer','GTM-5V9PQ3L3');</script>" +
        "<!-- End Google Tag Manager -->";
      const gtmBody =
        "<!-- Google Tag Manager (noscript) -->" +
        "<noscript><iframe src=\"https://www.googletagmanager.com/ns.html?id=GTM-5V9PQ3L3\" " +
        "height=\"0\" width=\"0\" style=\"display:none;visibility:hidden\"></iframe></noscript>" +
        "<!-- End Google Tag Manager (noscript) -->";
      // Brand logo (user-supplied 2026-12-09): PG icon in the header next
      // to the existing brand text, full logo in the footer, plus favicon.
      const faviconLinks =
        "<link rel=\"icon\" type=\"image/png\" sizes=\"512x512\" href=\"/assets/favicon.png\">" +
        "<link rel=\"apple-touch-icon\" sizes=\"180x180\" href=\"/assets/apple-touch-icon.png\">";
      const headerLogo =
        "<img src=\"/assets/packgenix-logo-icon.png\" alt=\"Packgenix logo\" " +
        "style=\"height:56px;width:auto;display:block;flex:none;\">";
      const footerLogo =
        "<img src=\"/assets/packgenix-logo.png\" alt=\"Packgenix logo\" " +
        "style=\"height:96px;width:auto;display:block;margin-bottom:16px;\">";
      let headerLogoDone = false;
      let footerLogoDone = false;
      return new HTMLRewriter()
        .on("head", {
          element(el) {
            el.append(gtmHead + faviconLinks, { html: true });
          },
        })
        .on("body", {
          element(el) {
            el.prepend(gtmBody, { html: true });
          },
        })
        .on('header a[href="/"]', {
          element(el) {
            if (headerLogoDone) return;
            headerLogoDone = true;
            el.prepend(headerLogo, { html: true });
          },
        })
        .on("footer h2", {
          element(el) {
            if (footerLogoDone) return;
            footerLogoDone = true;
            el.before(footerLogo, { html: true });
          },
        })
        .transform(response);
    }

    return response;
  },
};
