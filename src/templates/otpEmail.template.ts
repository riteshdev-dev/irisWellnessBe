export const OTP_EMAIL_LOGO_CID = "irish-wellness-logo@irishwellness.co";

export interface OtpEmailTemplateInput {
  recipientName: string;
  code: string;
  expiresMinutes: number;
  hasInlineLogo: boolean;
  copyrightYear?: number;
}

const BRAND_URL = "https://irishwellness.co";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatExpiryDuration(minutes: number): string {
  const normalized = Number.isFinite(minutes) && minutes > 0 ? Math.floor(minutes) : 5;
  return `${normalized} ${normalized === 1 ? "minute" : "minutes"}`;
}

export function buildOtpEmailText(recipientName: string, code: string, expiresMinutes: number): string {
  const safeName = recipientName.trim() || "Learner";
  const expiryLabel = formatExpiryDuration(expiresMinutes);
  return [
    `Hello ${safeName},`,
    "",
    `Your IRISH Wellness verification code is ${code}. It expires in ${expiryLabel}. Do not share this code.`,
    "",
    "Never share this verification code with anyone.",
    "If you did not request this code, please ignore this email.",
    "",
    "Best regards,",
    "IRISH Wellness Team",
    BRAND_URL,
  ].join("\n");
}

/**
 * Renders the table-based, inline-styled HTML verification email for IRISH Wellness.
 * Uses CID-embedded logo so rendering does not rely on external or localhost URLs.
 */
export function buildOtpEmailHtml(input: OtpEmailTemplateInput): string {
  const safeName = escapeHtml(input.recipientName.trim() || "Learner");
  const safeCode = escapeHtml(input.code.trim());
  const safeExpiry = escapeHtml(formatExpiryDuration(input.expiresMinutes));
  const copyrightYear = input.copyrightYear ?? new Date().getFullYear();

  const logoMarkup = input.hasInlineLogo
    ? `<img src="cid:${OTP_EMAIL_LOGO_CID}" alt="IRISH Wellness" width="136" height="80" style="display:block; margin:0 auto; width:136px; height:auto; max-width:100%; border:0; outline:none; text-decoration:none;" />`
    : `<span style="display:inline-block; font-family:Georgia, 'Times New Roman', serif; font-size:24px; font-weight:700; letter-spacing:2px; color:#1e463c;">IRISH WELLNESS</span>`;

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="x-apple-disable-message-reformatting" content="yes" />
  <title>Verify Your Identity — IRISH Wellness</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
  <style type="text/css">
    body, table, td, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
    table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
    img { -ms-interpolation-mode: bicubic; border: 0; height: auto; line-height: 100%; outline: none; text-decoration: none; }
    @media only screen and (max-width: 600px) {
      .email-outer { padding: 16px 8px !important; }
      .email-card { border-radius: 10px !important; }
      .email-pad { padding-left: 20px !important; padding-right: 20px !important; }
      .otp-box-pad { padding: 20px 14px !important; }
      .otp-code { font-size: 28px !important; letter-spacing: 6px !important; }
      .hero-title { font-size: 20px !important; }
    }
  </style>
</head>
<body style="margin:0; padding:0; background-color:#f3f6f4; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color:#243530;">
  <!-- Inbox preview text -->
  <div style="display:none; font-size:1px; line-height:1px; max-height:0px; max-width:0px; opacity:0; overflow:hidden; mso-hide:all;">
    Use your IRISH Wellness verification code to securely verify your identity. Expires in ${safeExpiry}.
  </div>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f3f6f4" style="background-color:#f3f6f4; width:100%;">
    <tr>
      <td align="center" class="email-outer" style="padding:28px 14px;">
        <!--[if mso]>
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center">
        <tr><td>
        <![endif]-->
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="email-card" style="width:100%; max-width:600px; background-color:#ffffff; border:1px solid #dfe7e3; border-radius:14px; overflow:hidden;">
          <!-- Top dark green accent bar -->
          <tr>
            <td bgcolor="#1e463c" style="background-color:#1e463c; height:6px; font-size:0; line-height:0;">&nbsp;</td>
          </tr>

          <!-- Header with centered official logo -->
          <tr>
            <td align="center" bgcolor="#ffffff" class="email-pad" style="background-color:#ffffff; padding:26px 32px 20px 32px; text-align:center;">
              ${logoMarkup}
              <p style="margin:12px 0 0 0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:11px; font-weight:700; letter-spacing:1.8px; text-transform:uppercase; color:#1e463c; line-height:1.4;">
                Professional Training &amp; Certification
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:12px auto 0 auto;">
                <tr>
                  <td width="56" height="2" bgcolor="#cbb17b" style="background-color:#cbb17b; width:56px; height:2px; font-size:0; line-height:0;">&nbsp;</td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Identity Verification Banner -->
          <tr>
            <td align="center" bgcolor="#1e463c" class="email-pad" style="background-color:#1e463c; padding:22px 32px; text-align:center; border-bottom:3px solid #cbb17b;">
              <h1 class="hero-title" style="margin:0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:22px; font-weight:700; color:#ffffff; letter-spacing:-0.2px; line-height:1.3;">
                Verify Your Identity
              </h1>
              <p style="margin:6px 0 0 0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:13px; font-weight:500; color:#cbb17b; line-height:1.4;">
                Secure access to your account
              </p>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td bgcolor="#ffffff" class="email-pad" style="background-color:#ffffff; padding:30px 32px 26px 32px;">
              <p style="margin:0 0 12px 0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:16px; font-weight:700; color:#1e463c; line-height:1.4;">
                Hello ${safeName},
              </p>
              <p style="margin:0 0 24px 0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:14px; font-weight:400; color:#3d4f4a; line-height:1.65;">
                Please use the verification code below to securely access your IRISH Wellness account.
              </p>

              <!-- Light Green OTP Container -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; background-color:#eef6f2; border:1px solid #c9dfd4; border-radius:12px;">
                <tr>
                  <td align="center" class="otp-box-pad" style="padding:24px 20px; text-align:center;">
                    <p style="margin:0 0 8px 0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:11px; font-weight:700; letter-spacing:1.8px; text-transform:uppercase; color:#1e463c; line-height:1.4;">
                      YOUR VERIFICATION CODE
                    </p>
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto 14px auto;">
                      <tr>
                        <td width="44" height="2" bgcolor="#cbb17b" style="background-color:#cbb17b; width:44px; height:2px; font-size:0; line-height:0;">&nbsp;</td>
                      </tr>
                    </table>
                    <p class="otp-code" style="margin:0 0 12px 0; font-family:'Courier New', Consolas, ui-monospace, monospace; font-size:34px; font-weight:700; letter-spacing:8px; color:#1e463c; line-height:1.2; white-space:nowrap;">
                      ${safeCode}
                    </p>
                    <p style="margin:0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:13px; font-weight:600; color:#2b594d; line-height:1.45;">
                      This code expires in <span style="color:#1e463c; font-weight:700;">${safeExpiry}</span>.
                    </p>
                  </td>
                </tr>
              </table>

              <!-- Security Notice -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; margin-top:22px; background-color:#faf8f3; border:1px solid #ebe1c8; border-left:4px solid #cbb17b; border-radius:8px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <p style="margin:0 0 6px 0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:13px; font-weight:700; color:#1e463c; line-height:1.45;">
                      Security Notice
                    </p>
                    <p style="margin:0 0 4px 0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:13px; color:#4b5a55; line-height:1.5;">
                      &bull; Never share this verification code with anyone.
                    </p>
                    <p style="margin:0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:13px; color:#4b5a55; line-height:1.5;">
                      &bull; If you did not request this code, please ignore this email.
                    </p>
                  </td>
                </tr>
              </table>

              <!-- Closing -->
              <p style="margin:24px 0 0 0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:14px; color:#3d4f4a; line-height:1.6;">
                Best regards,<br />
                <strong style="color:#1e463c;">IRISH Wellness Team</strong>
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td align="center" bgcolor="#1e463c" class="email-pad" style="background-color:#1e463c; padding:20px 32px; text-align:center;">
              <p style="margin:0 0 4px 0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:13px; font-weight:700; color:#ffffff; line-height:1.4;">
                IRISH Wellness
              </p>
              <p style="margin:0 0 10px 0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:12px; line-height:1.4;">
                <a href="${BRAND_URL}" target="_blank" rel="noopener noreferrer" style="color:#cbb17b; text-decoration:none; font-weight:600;">${BRAND_URL}</a>
              </p>
              <p style="margin:0 0 4px 0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:11px; color:#d2deda; line-height:1.4;">
                This is an automated email. Please do not reply.
              </p>
              <p style="margin:0; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:11px; color:#b3c4bf; line-height:1.4;">
                &copy; ${copyrightYear} IRISH Wellness. All rights reserved.
              </p>
            </td>
          </tr>
        </table>
        <!--[if mso]>
        </td></tr></table>
        <![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`;
}
