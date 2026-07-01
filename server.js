require('dotenv').config();
const http = require('http');
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_PASS
  }
});

const HTML = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');

// ─── LANGCHAIN RAG BRIDGE ─────────────────────────────────────────────────────
// Calls the Python FastAPI server (langchain_server.py). Falls back to the
// rule-based getBotReply() if it errors, times out, or returns nothing.
const LANGCHAIN_URL = process.env.LANGCHAIN_URL || 'http://127.0.0.1:8000/api/langchain';
const LANGCHAIN_TIMEOUT_MS = parseInt(process.env.LANGCHAIN_TIMEOUT_MS || '30000', 10);

async function getLangChainReply(message, user) {
  const controller = new AbortController();
  const timer = setTimeout(function() { controller.abort(); }, LANGCHAIN_TIMEOUT_MS);
  try {
    const r = await fetch(LANGCHAIN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: message, user: user }),
      signal: controller.signal
    });
    if (!r.ok) throw new Error('LangChain HTTP ' + r.status);
    const data = await r.json();
    if (!data || !data.reply) throw new Error('LangChain empty reply');
    return { reply: data.reply, suggestTicket: !!data.suggestTicket, source: 'langchain' };
  } finally {
    clearTimeout(timer);
  }
}

function getBotReply(message, user) {
  const msg = message.toLowerCase();
  const name = (user && user.name ? user.name : 'there').split(' ')[0];
  let reply = '', suggestTicket = false;

  // ── GREETINGS ──────────────────────────────────────────────────────────────
  if (/^(hi|hello|hey|good morning|good afternoon|good evening)\b/.test(msg)) {
    reply = 'Hey ' + name + '! How can I help you today?\n\nI can assist with:\n- Certificate downloads\n- Course access issues\n- Quiz or progress problems\n- Business dashboard & learner management\n- Billing and refunds\n\nOr use the Raise a Ticket button below to contact our support team.';

  // ── THANKS ─────────────────────────────────────────────────────────────────
  } else if (/thank|thanks|cheers|great|helpful|hooray/.test(msg)) {
    reply = 'You\'re welcome, ' + name + '! Feel free to come back if you need anything else.';

  // ── CERTIFICATE COST / BUSINESS CLIENT FREE CERT ───────────────────────────
  } else if (/certificate.*(cost|fee|charge|pay|price|expensive|free)|paid.*cert|cert.*£|why.*pay.*cert|cert.*free|cert.*cost|how much.*cert|cert.*price|certificate problem|certificate issue/.test(msg)) {
    reply = 'If you are a business or corporate client, your digital certificates are provided free of charge — please ignore any payment prompts you see.\n\nIf you are an individual learner, there is a £9.99 fee per certificate.\n\nIf you have already paid and believe you should not have, I can raise a ticket to request a refund.';
    suggestTicket = true;

  // ── CHARGED TWICE / DOUBLE PAYMENT ────────────────────────────────────────
  } else if (/charged twice|double charge|paid twice|charge twice|refund|second payment|overcharged|extra charge|wrong charge|billing issue|billing problem|payment issue|want.*refund|need.*refund/.test(msg)) {
    reply = 'I\'m sorry to hear you\'ve been charged twice. Our support team can process a refund for the duplicate charge.\n\nPlease raise a ticket and include:\n- Your order number\n- The email address used for purchase\n\nWe\'ll get this resolved for you quickly.';
    suggestTicket = true;

  // ── CERTIFICATE NOT DOWNLOADING / ASKING TO PAY AGAIN ─────────────────────
  } else if (/certificate.*(not|can.t|cannot|won.t|doesn.t).*(download|access|open|appear|work)|download.*cert|get.*cert|access.*cert|cert.*asking.*pay|cert.*download|cert.*not.*work|where.*cert|find.*cert|cert.*missing|cert.*problem|cert.*issue/.test(msg)) {
    reply = 'To download your certificate:\n1. Log in and go to My Courses\n2. Click the completed course\n3. Look for the Download Certificate button\n\nThe course must be 100% complete first.\n\nIf it is still asking you to pay or not showing the button, our team can send the PDF directly to your email — just raise a ticket.';
    suggestTicket = true;

  // ── TRANSCRIPT DOWNLOAD ISSUES ─────────────────────────────────────────────
  } else if (/transcript|download.*transcript|transcript.*not|transcript.*issue|transcript.*problem|get.*transcript|where.*transcript/.test(msg)) {
    reply = 'To download your transcript:\n1. Log in to your dashboard\n2. Go to My Transcript\n3. Click the download icon next to the course\n\nIf the download is not working, raise a ticket and our team will email the transcript PDF to you directly.';
    suggestTicket = true;

  // ── QUIZ STUCK / RETRY / GLITCH ────────────────────────────────────────────
  } else if (/quiz|assessment|test|retry|glitch|stuck|80%|keeps.*(fail|loop|retry)|submission|submit.*quiz|questionnaire|quiz.*problem|quiz.*issue|quiz.*not|quiz.*work|assessment.*problem|assessment.*issue|progress.*stuck|progress.*not|course.*stuck|score|result/.test(msg)) {
    reply = 'Quiz or assessment issues are usually a temporary system glitch. Here\'s what to try:\n1. Refresh the page and try submitting again\n2. Clear your browser cache (Ctrl+Shift+R)\n3. Try using Google Chrome if you\'re on another browser\n\nIf it keeps showing "Retry" or won\'t submit, raise a ticket and our team can manually update your progress.';
    suggestTicket = true;

  // ── 404 ERROR / PAGE NOT FOUND ─────────────────────────────────────────────
  } else if (/404|page not found|error.*page|broken.*link|technical issue|technical problem|not working|website.*issue|site.*down|page.*error|loading.*issue|won.t load|not loading/.test(msg)) {
    reply = 'A 404 error usually means the page link has changed or your session has timed out. Try:\n1. Log out and log back in\n2. Access the course from your dashboard directly rather than from an old link\n3. Clear your browser cache\n\nIf the issue persists, please raise a ticket and include a screenshot of the error.';
    suggestTicket = true;

  // ── COURSE ACCESS / LINK NOT WORKING ──────────────────────────────────────
  } else if (/can.t access|cannot access|link.*(not|doesn.t).work|course not.*(showing|appearing|visible)|can.t see.*course|course.*not.*dashboard|course.*access|access.*course|course.*problem|course.*issue/.test(msg)) {
    reply = 'If you can\'t see or access your course:\n1. Log out and log back in\n2. Go to My Courses in your dashboard\n3. Check your spam folder for the welcome or enrolment email\n\nIf the course still isn\'t showing, raise a ticket with your order number and email address and we\'ll investigate.';
    suggestTicket = true;

  // ── WELCOME EMAIL / LOGIN DETAILS NOT RECEIVED ─────────────────────────────
  } else if (/welcome email|login detail|no email|not received.*email|didn.t receive.*email|password.*email|haven.t got.*email|didn.t get.*email|never got.*email|not getting.*email|email.*not.*arrived|forgot.*password|reset.*password|password.*reset|no.*login|can.t.*login|login.*problem|login.*issue/.test(msg)) {
    reply = 'Login details are sent automatically when an account is created. Please:\n1. Check your spam or junk folder for an email with the subject: "Welcome to Care Skills Training"\n2. Make sure you\'re checking the correct email address\n\nIf you still can\'t find it, raise a ticket with your name and email address and we\'ll resend your login details.';
    suggestTicket = true;

  // ── BUSINESS DASHBOARD / ALLOCATING COURSES TO STAFF ──────────────────────
  } else if (/business dashboard|allocat|assign.*course|add.*learner|manage.*learner|staff.*course|colleague.*access|team.*training|how.*add.*staff|how.*assign|how.*manage|learner.*management|staff.*management|bulk.*enrol|enrol.*staff|multiple.*user|add.*employee/.test(msg)) {
    reply = 'To assign courses to your team members:\n1. Log in and click your name initials (top right)\n2. Select Business Dashboard\n3. Go to Manage Learners → All Learners → Add Learner\n4. Enter each learner\'s name and email address\n5. Go to Courses → Available Courses and assign the courses\n\nEach learner will receive a welcome email with their login details. If they don\'t receive it, ask them to check spam/junk.';

  // ── PRIME / SUBSCRIPTION ASKING FOR PAYMENT ────────────────────────────────
  } else if (/prime|subscription|membership|asking.*pay|charge.*subscription|upgrade|300 course|unlimited|subscription.*issue|subscription.*problem|membership.*issue|membership.*problem|still.*being charged|charged.*despite|paid.*membership|subscription.*not.*work/.test(msg)) {
    reply = 'If you have a Prime membership but are being asked to pay for a course:\n1. Log out and log back in to refresh your account\n2. Access courses from the dashboard, not from a direct link\n3. Check the email address — make sure you\'re logged in with the same email the subscription was purchased on\n\nIf the issue continues, raise a ticket with your order number and email address.';
    suggestTicket = true;

  // ── AUTO-RENEWAL CANCELLATION ──────────────────────────────────────────────
  } else if (/auto.renew|cancel.*renew|cancel.*subscription|stop.*renew|don.t want.*renew|turn off.*renew|disable.*renew|renewal.*cancel|stop.*subscription|end.*subscription/.test(msg)) {
    reply = 'To cancel your auto-renewal, please raise a ticket and our team will cancel it for you and confirm by email.\n\nPlease include:\n- Your account email address\n- Whether you want to cancel for yourself only or for multiple accounts';
    suggestTicket = true;

  // ── HARD COPY / PHYSICAL CERTIFICATE ──────────────────────────────────────
  } else if (/hard copy|physical cert|paper cert|postal|post.*cert|haven.t received.*cert|certificate.*not arrived|printed cert|print.*cert|cert.*post|cert.*deliver|cert.*in.*mail|cert.*by.*post|where.*my.*cert|not.*received.*cert/.test(msg)) {
    reply = 'Hard copy certificates are sent by post and can take up to 10 working days to arrive.\n\nIf it has been longer than 10 working days, please raise a ticket with:\n- Your full name and delivery address\n- The course name\n\nOur team will investigate and follow up with you.';
    suggestTicket = true;

  // ── COURSE EXPIRY / TIME LIMIT ─────────────────────────────────────────────
  } else if (/expire|expiry|time limit|how long.*complete|complete.*at my own|run out|course.*deadline|deadline.*course|how long.*access|access.*expire|when.*expire|course.*valid|validity/.test(msg)) {
    reply = 'Good news — your course access does not expire! You can complete it entirely at your own pace, with no time limit.\n\nIf you have a specific course you\'re unsure about, raise a ticket and we\'ll confirm the details for you.';

  // ── VAT RECEIPT / PAYMENT RECEIPT ─────────────────────────────────────────
  } else if (/vat receipt|payment receipt|invoice|receipt|proof.*payment|purchase.*receipt|order.*receipt|need.*receipt|send.*receipt/.test(msg)) {
    reply = 'Please note that we do not provide VAT receipts for certificate orders.\n\nFor course purchase receipts, please raise a ticket with your order number and email address and our team will assist you.';
    suggestTicket = true;

  // ── IN-PERSON TRAINING ─────────────────────────────────────────────────────
  } else if (/in.person|face.to.face|classroom|on.?site|trainer.*visit/.test(msg)) {
    reply = 'For information about in-person or on-site training options, please raise a ticket and our team will get back to you with availability and pricing.';
    suggestTicket = true;

  // ── LOGIN / PASSWORD / ACCOUNT ACCESS ─────────────────────────────────────
  } else if (/login|log in|sign in|password|forgot|locked out|can.t log|unable to log/.test(msg)) {
    reply = 'Having trouble logging in? Try these steps:\n1. Click "Forgot Password" on the login page\n2. Check your spam folder for the reset email\n3. Make sure you\'re using the email address registered with us\n\nIf you\'re still locked out, raise a ticket and we\'ll reset your access manually.';
    suggestTicket = true;

  // ── RAISE A TICKET (EXPLICIT) ──────────────────────────────────────────────
  } else if (/raise.*(ticket|issue)|support ticket|create.*ticket|report.*issue|contact.*support|speak.*someone|talk.*agent|human.*support|need.*help|get.*help|help.*please/.test(msg)) {
    reply = 'No problem! Click the "Raise a Ticket" button (top right) and enter your name, email, subject, and a short description of the issue. Our team will email you back with a reference number.';

  // ── FALLBACK ───────────────────────────────────────────────────────────────
  } else {
    reply = 'I\'m not sure about that, ' + name + '. I can help with:\n- Certificate downloads or costs\n- Course access problems\n- Quiz or progress issues\n- Business dashboard & staff management\n- Billing and refunds\n- Auto-renewal cancellation\n\nOr use the Raise a Ticket button below to contact our support team.';
    suggestTicket = true;
  }

  return { reply, suggestTicket };
}

// ─── EMAIL TEMPLATES ──────────────────────────────────────────────────────────
// Brand palette from careskillstraining.org:
//   Primary blue  #3F4D97  (buttons, links)
//   Dark navy     #2E4450  (headings, body text)
//   Teal accent   #45CEDD  (highlights, badges)
//   Light grey    #F6F6FA  (backgrounds)
//   Font: Lato, Arial, sans-serif
//
// To enable real email sending, install nodemailer and replace the mock below:
//   npm install nodemailer
//   const nodemailer = require('nodemailer');
//   const transporter = nodemailer.createTransport({ ... });
//   transporter.sendMail({ from, to, subject, html: generateLearnerEmail(...) });

function formatDateTime(d) {
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function generateLearnerEmail(ticketId, subject, description, user) {
  var name = user && user.name ? user.name.split(' ')[0] : 'there';
  var submitted = formatDateTime(new Date());
  return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>Support Ticket Confirmation</title></head>' +
    '<body style="margin:0;padding:0;background-color:#F6F6FA;font-family:Lato,Arial,sans-serif;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F6F6FA;padding:32px 16px;"><tr><td align="center">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">' +
    // Header
    '<tr><td style="background-color:#3F4D97;padding:28px 36px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>' +
    '<td><p style="margin:0;font-size:20px;font-weight:700;color:#fff;letter-spacing:0.3px;">Care Skills Training</p>' +
    '<p style="margin:4px 0 0;font-size:13px;"><a href="mailto:info@careskillstraining.org" style="color:rgba(255,255,255,0.75);text-decoration:none;">info@careskillstraining.org</a></p></td>' +
    '<td align="right"><span style="display:inline-block;background-color:#45CEDD;color:#fff;font-size:11px;font-weight:700;padding:5px 12px;border-radius:20px;letter-spacing:0.5px;text-transform:uppercase;">Support</span></td>' +
    '</tr></table></td></tr>' +
    // Accent bar
    '<tr><td style="height:4px;background:linear-gradient(90deg,#45CEDD 0%,#3F4D97 100%);"></td></tr>' +
    // Body
    '<tr><td style="padding:36px 36px 24px;">' +
    '<p style="margin:0 0 20px;font-size:16px;color:#2E4450;line-height:1.6;">Hi <strong>' + name + '</strong>,</p>' +
    '<p style="margin:0 0 24px;font-size:15px;color:#2E4450;line-height:1.6;">Thank you for reaching out to us. We\'ve received your support request and our team will be in touch shortly.</p>' +
    // Ticket ID line + Summary table
    '<p style="margin:0 0 20px;font-size:15px;color:#2E4450;line-height:1.6;">Your ticket ID is <strong>' + ticketId + '</strong> – please use this to reply to the same enquiry.</p>' +
    '<p style="margin:0 0 12px;font-size:13px;font-weight:700;color:#2E4450;text-transform:uppercase;letter-spacing:0.8px;">Ticket Summary</p>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E8E9F0;border-radius:6px;overflow:hidden;margin-bottom:28px;">' +
    '<tr><td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;background:#FAFAFA;width:35%;"><span style="font-size:12px;color:#73828A;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;">Subject</span></td>' +
    '<td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;"><span style="font-size:14px;color:#2E4450;">' + subject + '</span></td></tr>' +
    '<tr><td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;background:#FAFAFA;vertical-align:top;"><span style="font-size:12px;color:#73828A;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;">Description</span></td>' +
    '<td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;"><span style="font-size:14px;color:#2E4450;line-height:1.5;">' + description + '</span></td></tr>' +
    '<tr><td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;background:#FAFAFA;"><span style="font-size:12px;color:#73828A;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;">Submitted</span></td>' +
    '<td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;"><span style="font-size:14px;color:#2E4450;">' + submitted + '</span></td></tr>' +
    '<tr><td style="padding:14px 20px;background:#FAFAFA;"><span style="font-size:12px;color:#73828A;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;">Status</span></td>' +
    '<td style="padding:14px 20px;"><span style="display:inline-block;background-color:#E8F9FB;color:#45CEDD;font-size:12px;font-weight:700;padding:3px 12px;border-radius:20px;border:1px solid #45CEDD;">Open</span></td></tr>' +
    '</table>' +
    // Sign-off
    '<table role="presentation" cellpadding="0" cellspacing="0" style="border-top:1px solid #E8E9F0;padding-top:24px;width:100%;margin-top:8px;"><tr><td>' +
    '<p style="margin:0 0 4px;font-size:14px;color:#2E4450;font-weight:700;">Care Skills Training Support Team</p>' +
    '<p style="margin:0;font-size:13px;color:#73828A;"><a href="mailto:info@careskillstraining.org" style="color:#3F4D97;text-decoration:none;">info@careskillstraining.org</a></p>' +
    '</td></tr></table></td></tr>' +
    // Footer
    '<tr><td style="background-color:#F6F6FA;padding:20px 36px;text-align:center;border-top:1px solid #E8E9F0;">' +
    '<p style="margin:0;font-size:12px;color:#73828A;line-height:1.6;">&copy; 2026 Care Skills Training &nbsp;|&nbsp; 71-75 Shelton Street, London WC2H 9JQ<br>' +
    '<a href="https://careskillstraining.org" style="color:#3F4D97;text-decoration:none;">careskillstraining.org</a></p>' +
    '</td></tr></table></td></tr></table></body></html>';
}

function generateSupportEmail(ticketId, subject, description, user) {
  var learnerName = user && user.name ? user.name : 'Unknown';
  var learnerEmail = user && user.email ? user.email : '';
  var submitted = formatDateTime(new Date());
  return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>New Support Ticket</title></head>' +
    '<body style="margin:0;padding:0;background-color:#F6F6FA;font-family:Lato,Arial,sans-serif;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F6F6FA;padding:32px 16px;"><tr><td align="center">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">' +
    // Header
    '<tr><td style="background-color:#2E4450;padding:28px 36px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>' +
    '<td><p style="margin:0 0 2px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.6);text-transform:uppercase;letter-spacing:1px;">Care Skills Training</p>' +
    '<p style="margin:0;font-size:20px;font-weight:700;color:#fff;line-height:1.3;">New Support Ticket<br><span style="color:#45CEDD;">Action Required</span></p></td>' +
    '<td align="right" style="vertical-align:top;"><span style="display:inline-block;background-color:#45CEDD;color:#fff;font-size:11px;font-weight:700;padding:5px 12px;border-radius:20px;letter-spacing:0.5px;text-transform:uppercase;">Unresolved</span></td>' +
    '</tr></table></td></tr>' +
    // Accent bar
    '<tr><td style="height:4px;background:linear-gradient(90deg,#45CEDD 0%,#3F4D97 100%);"></td></tr>' +
    // Body
    '<tr><td style="padding:36px 36px 24px;">' +
    '<p style="margin:0 0 20px;font-size:16px;color:#2E4450;line-height:1.6;">Hi <strong>Support Team</strong>,</p>' +
    '<p style="margin:0 0 28px;font-size:15px;color:#2E4450;line-height:1.6;">A new support ticket has been submitted via the LMS chatbot. Please review the details below and respond to the learner.</p>' +
    // Ticket ID
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;"><tr>' +
    '<td style="background-color:#F6F6FA;border-left:4px solid #45CEDD;border-radius:4px;padding:16px 20px;">' +
    '<p style="margin:0 0 4px;font-size:12px;font-weight:700;color:#73828A;text-transform:uppercase;letter-spacing:0.8px;">Ticket Reference</p>' +
    '<p style="margin:0;font-size:22px;font-weight:700;color:#2E4450;letter-spacing:1px;">' + ticketId + '</p>' +
    '</td></tr></table>' +
    // Details table
    '<p style="margin:0 0 12px;font-size:13px;font-weight:700;color:#2E4450;text-transform:uppercase;letter-spacing:0.8px;">Ticket Details</p>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E8E9F0;border-radius:6px;overflow:hidden;margin-bottom:28px;">' +
    '<tr><td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;background:#FAFAFA;width:35%;"><span style="font-size:12px;color:#73828A;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;">Learner Name</span></td>' +
    '<td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;"><span style="font-size:14px;color:#2E4450;font-weight:600;">' + learnerName + '</span></td></tr>' +
    '<tr><td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;background:#FAFAFA;"><span style="font-size:12px;color:#73828A;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;">Learner Email</span></td>' +
    '<td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;"><a href="mailto:' + learnerEmail + '" style="font-size:14px;color:#3F4D97;text-decoration:none;">' + learnerEmail + '</a></td></tr>' +
    '<tr><td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;background:#FAFAFA;"><span style="font-size:12px;color:#73828A;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;">Subject</span></td>' +
    '<td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;"><span style="font-size:14px;color:#2E4450;">' + subject + '</span></td></tr>' +
    '<tr><td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;background:#FAFAFA;vertical-align:top;"><span style="font-size:12px;color:#73828A;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;">Description</span></td>' +
    '<td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;"><span style="font-size:14px;color:#2E4450;line-height:1.5;">' + description + '</span></td></tr>' +
    '<tr><td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;background:#FAFAFA;"><span style="font-size:12px;color:#73828A;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;">Submitted</span></td>' +
    '<td style="padding:14px 20px;border-bottom:1px solid #E8E9F0;"><span style="font-size:14px;color:#2E4450;">' + submitted + '</span></td></tr>' +
    '<tr><td style="padding:14px 20px;background:#FAFAFA;"><span style="font-size:12px;color:#73828A;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;">Status</span></td>' +
    '<td style="padding:14px 20px;"><span style="display:inline-block;background-color:#E8F9FB;color:#45CEDD;font-size:12px;font-weight:700;padding:3px 12px;border-radius:20px;border:1px solid #45CEDD;">Open</span></td></tr>' +
    '</table>' +
    // Reply CTA
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;"><tr>' +
    '<td style="background-color:#F0F1F8;border-radius:6px;padding:20px 24px;">' +
    '<p style="margin:0 0 12px;font-size:14px;color:#2E4450;font-weight:600;">Reply directly to the learner:</p>' +
    '<a href="mailto:' + learnerEmail + '?subject=Re:%20Your%20Support%20Ticket%20' + ticketId + '" style="display:inline-block;background-color:#3F4D97;color:#fff;font-size:14px;font-weight:700;padding:12px 24px;border-radius:4px;text-decoration:none;letter-spacing:0.3px;">Reply to Learner</a>' +
    '</td></tr></table>' +
    // Sign-off
    '<table role="presentation" cellpadding="0" cellspacing="0" style="border-top:1px solid #E8E9F0;padding-top:24px;width:100%;margin-top:8px;"><tr><td>' +
    '<p style="margin:0 0 4px;font-size:14px;color:#2E4450;font-weight:700;">Care Skills Training LMS</p>' +
    '<p style="margin:0;font-size:13px;color:#73828A;"><a href="mailto:info@careskillstraining.org" style="color:#3F4D97;text-decoration:none;">info@careskillstraining.org</a></p>' +
    '</td></tr></table></td></tr>' +
    // Footer
    '<tr><td style="background-color:#F6F6FA;padding:20px 36px;text-align:center;border-top:1px solid #E8E9F0;">' +
    '<p style="margin:0;font-size:12px;color:#73828A;line-height:1.6;">&copy; 2026 Care Skills Training &nbsp;|&nbsp; 71-75 Shelton Street, London WC2H 9JQ<br>' +
    '<a href="https://careskillstraining.org" style="color:#3F4D97;text-decoration:none;">careskillstraining.org</a></p>' +
    '</td></tr></table></td></tr></table></body></html>';
}

// ─── EMAIL SENDING ────────────────────────────────────────────────────────────
function sendEmails(ticketId, subject, description, user, attachment) {
  // Email to learner
  transporter.sendMail({
    from: '"Care Skills Training" <' + process.env.GMAIL_USER + '>',
    to: process.env.LEARNER_EMAIL || user.email,
    replyTo: 'info@careskillstraining.org',
    subject: 'Your Support Ticket Has Been Received – ' + ticketId,
    html: generateLearnerEmail(ticketId, subject, description, user)
  }, function(err) {
    if (err) console.log('[EMAIL ERROR] Learner email failed:', err.message);
    else console.log('[EMAIL] Learner confirmation sent → ' + user.email);
  });

  // Build support email with optional attachment
  var supportMail = {
    from: '"Care Skills Training LMS" <' + process.env.GMAIL_USER + '>',
    to: process.env.SUPPORT_EMAIL,
    replyTo: user.email,
    subject: 'New Support Ticket: ' + subject + ' [' + ticketId + ']',
    html: generateSupportEmail(ticketId, subject, description, user)
  };
  if (attachment && attachment.data) {
    supportMail.attachments = [{
      filename: attachment.name,
      content: Buffer.from(attachment.data, 'base64'),
      contentType: attachment.type
    }];
    console.log('[ATTACHMENT] ' + attachment.name + ' attached to support email');
  }

  transporter.sendMail(supportMail, function(err) {
    if (err) console.log('[EMAIL ERROR] Support email failed:', err.message);
    else console.log('[EMAIL] Support notification sent → shimul.sriar@gmail.com');
  });
}

// ─────────────────────────────────────────────────────────────────────────────

const server = http.createServer(function(req, res) {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(HTML);
  }

  if (req.method === 'POST' && (req.url === '/api/chat' || req.url === '/api/create-ticket')) {
    let body = '';
    req.on('data', function(chunk) { body += chunk; });
    req.on('end', function() {
      try {
        const data = JSON.parse(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });

        if (req.url === '/api/chat') {
          if (!data.message) return res.end(JSON.stringify({ error: 'Message required' }));
          // Ticket creation is an ACTION, not Q&A. Never let the LLM fabricate a ticket
          // (it hallucinates order numbers / claims emails were sent). Route ticket intent
          // straight to the rule-based guidance, which points the user at the ticket form.
          if (/\b(raise|create|open|submit|log|start)\b[\s\S]*\bticket\b|support ticket|new ticket|report.*(issue|problem)|contact.*support|speak.*(someone|agent|human)|talk.*(to.*)?(agent|human)|human.*support/i.test(data.message)) {
            return res.end(JSON.stringify(getBotReply(data.message, data.user)));
          }
          getLangChainReply(data.message, data.user)
            .then(function(result) {
              res.end(JSON.stringify(result));
            })
            .catch(function(err) {
              console.log('[LANGCHAIN fallback] ' + err.message + ' — using rule-based reply');
              res.end(JSON.stringify(getBotReply(data.message, data.user)));
            });
          return;
        }

        if (req.url === '/api/create-ticket') {
          const subject = data.subject, description = data.description, user = data.user, attachment = data.attachment || null;
          if (!subject || !description) return res.end(JSON.stringify({ error: 'Missing fields' }));
          const ticketId = 'TKT-' + Date.now().toString(36).toUpperCase();
          console.log('\n========== NEW SUPPORT TICKET ==========');
          console.log('Ticket ID  :', ticketId);
          console.log('Subject    :', subject);
          console.log('Description:', description);
          console.log('Learner    :', user ? user.name : '?', '<' + (user ? user.email : '?') + '>');
          if (attachment) console.log('Attachment :', attachment.name);
          console.log('=========================================\n');
          sendEmails(ticketId, subject, description, user, attachment);
          setTimeout(function() { res.end(JSON.stringify({ success: true, ticketId })); }, 800);
        }
      } catch(e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON' }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, function() {
  console.log('\n  Codezen LMS Chatbot running!');
  console.log('  Open: http://localhost:' + PORT + '\n');
});
