// The small pages a connector sign-in needs: sign in, choose a company, approve, and (step 7)
// accept an invitation. Text from other parties (an app's name, a company name) is only ever shown with
// textContent, never innerHTML.

import { SCOPES } from "./tool-rules";

const STYLE =
  "body{font:16px/1.5 system-ui,sans-serif;max-width:26rem;margin:3rem auto;padding:0 1rem;color:#1b1b1f}" +
  "input,button{font:inherit;padding:.6rem .8rem;margin:.25rem 0;width:100%;box-sizing:border-box}" +
  "button{cursor:pointer}#msg{color:#b00020;min-height:1.5rem}small{color:#555}" +
  "@media(prefers-color-scheme:dark){body{background:#16161a;color:#eee}input{background:#222;color:#eee}small{color:#aaa}}";

// Shared by all pages. The signed OAuth query (with its signature) rides along in the URL.
const PRELUDE = [
  "var next = new URLSearchParams(location.search).get('next') === 'billing' ? '/billing' : '/';",
  "var q = next === '/' ? location.search.slice(1) : '';",
  "function $(id) { return document.getElementById(id); }",
  "function say(m) { $('msg').textContent = m; }",
  "async function post(path, body) {",
  "  var res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) });",
  "  var data = {};",
  "  try { data = await res.json(); } catch (e) {}",
  "  return { ok: res.ok, data: data };",
  "}",
  "function go(d) { if (d && typeof d.url === 'string') { location.href = d.url; return true; } return false; }",
].join("\n");

export function render(title: string, body: string, script: string): Response {
  const nonce = btoa(crypto.randomUUID());
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<title>" + title + '</title><style nonce="' + nonce + '">' + STYLE + "</style></head><body>" +
    body + '<script nonce="' + nonce + '">' + PRELUDE + "\n" + script + "</script></body></html>";
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy":
        "default-src 'none'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce +
        "'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}

export function homePage(): Response {
  return render(
    "learn-mcp step 20",
    "<h1>learn-mcp step 20</h1><p>This is an MCP server. Add <code>/mcp</code> as a connector in Claude or ChatGPT.</p>",
    "",
  );
}

export function loginPage(): Response {
  const body =
    "<h1>Sign in</h1><p><small>Sign in to connect this app to your company's sales data.</small></p>" +
    '<form id="form"><input id="name" placeholder="Your name" autocomplete="name" hidden>' +
    '<input id="email" type="email" placeholder="Email" autocomplete="email" required>' +
    '<input id="password" type="password" placeholder="Password (10 or more characters)" autocomplete="current-password" minlength="10" required>' +
    '<button id="go" type="submit">Sign in</button></form><p id="msg"></p>' +
    '<p><small><a href="#" id="toggle">New here? Create an account</a></small></p>';
  const script = [
    "var signup = false;",
    "$('toggle').onclick = function (e) {",
    "  e.preventDefault(); signup = !signup;",
    "  $('name').hidden = !signup; $('name').required = signup;",
    "  $('go').textContent = signup ? 'Create account' : 'Sign in';",
    "  $('toggle').textContent = signup ? 'Have an account? Sign in' : 'New here? Create an account';",
    "};",
    "$('form').onsubmit = async function (e) {",
    "  e.preventDefault(); say('');",
    "  var body = { email: $('email').value, password: $('password').value };",
    "  if (q) body.oauth_query = q;",
    "  if (signup) body.name = $('name').value || $('email').value;",
    "  var r = await post(signup ? '/api/auth/sign-up/email' : '/api/auth/sign-in/email', body);",
    "  if (!r.ok) { say(r.data.message || 'Could not sign in.'); return; }",
    "  if (!go(r.data)) location.href = next;",
    "};",
  ].join("\n");
  return render("Sign in", body, script);
}

export function selectCompanyPage(): Response {
  const body =
    "<h1>Which company?</h1><p><small>This connection will only see the data of the company you choose.</small></p>" +
    '<div id="list"></div><p id="msg"></p>';
  const script = [
    "async function choose(id) {",
    "  var a = await post('/companies/select', { organizationId: id });",
    "  if (!a.ok) { say(a.data.message || 'Could not select that company.'); return; }",
    "  var r = await post('/api/auth/oauth2/continue', { postLogin: true, oauth_query: q });",
    "  if (!r.ok) { say(r.data.message || 'Could not continue.'); return; }",
    "  go(r.data);",
    "}",
    "(async function () {",
    "  var res = await fetch('/companies', { credentials: 'same-origin' });",
    "  if (!res.ok) { say('Please sign in again.'); return; }",
    "  var data = await res.json();",
    "  data.companies.forEach(function (c) {",
    "    var b = document.createElement('button');",
    "    b.textContent = c.name + ' (' + c.role + ')';",
    "    b.onclick = function () { choose(c.id); };",
    "    $('list').appendChild(b);",
    "  });",
    "})();",
  ].join("\n");
  return render("Choose a company", body, script);
}

// Says what each permission means, and where the answer is sent. An app gives its own name, so the address it
// sends people to is the part to trust. A program on the user's own computer cannot prove who it is at all.
export function consentPage(): Response {
  const body =
    "<h1>Allow access?</h1><p><b id=\"client\"></b> wants to use your company's data.</p>" +
    '<p>It asks to:</p><ul id="scopes"></ul>' +
    '<p><small>You will be sent back to <b id="where"></b>. <span id="local"></span></small></p>' +
    '<button id="yes">Allow</button><button id="no">Deny</button><p id="msg"></p>';
  const script = [
    "var sp = new URLSearchParams(location.search);",
    "var clientId = sp.get('client_id') || 'an app';",
    "$('client').textContent = clientId;",
    "var words = " + JSON.stringify({ ...SCOPES, openid: "Know which account is yours", profile: "See your name", email: "See your email address", offline_access: "Stay connected until you remove it" }) + ";",
    "(sp.get('scope') || '').split(' ').filter(Boolean).forEach(function (s) {",
    "  var li = document.createElement('li');",
    "  li.textContent = Object.prototype.hasOwnProperty.call(words, s) ? words[s] : s;",
    // The one permission that can be left out: the server then gives the app a token without it.
    "  if (s === 'company:admin') {",
    "    var label = document.createElement('label');",
    "    var box = document.createElement('input');",
    "    box.type = 'checkbox'; box.id = 'admin'; box.checked = true; box.style.width = 'auto';",
    "    label.append(box, ' ' + li.textContent);",
    "    li.replaceChildren(label);",
    "  }",
    "  $('scopes').appendChild(li);",
    "});",
    "var host = '';",
    "try { host = new URL(sp.get('redirect_uri') || '').hostname; } catch (e) {}",
    "$('where').textContent = host || 'an unknown address';",
    "if (!host || host === 'localhost' || host === '127.0.0.1' || host === '[::1]') {",
    "  $('local').textContent = 'That is a program on this computer, and this server cannot check which one. Allow it only if you started it yourself just now.';",
    "}",
    "fetch('/api/auth/oauth2/public-client?client_id=' + encodeURIComponent(clientId), { credentials: 'same-origin' })",
    "  .then(function (r) { return r.json(); })",
    "  .then(function (d) { if (d && typeof d.name === 'string') $('client').textContent = d.name + ' (' + clientId + ')'; })",
    "  .catch(function () {});",
    "async function answer(accept) {",
    "  var body = { accept: accept, oauth_query: q };",
    "  if (accept && sp.get('scope')) {",
    "    body.scope = sp.get('scope').split(' ').filter(function (s) { return s && (s !== 'company:admin' || $('admin').checked); }).join(' ');",
    "  }",
    "  var r = await post('/api/auth/oauth2/consent', body);",
    "  if (!r.ok) { say(r.data.message || 'Something went wrong.'); return; }",
    "  go(r.data);",
    "}",
    "$('yes').onclick = function () { answer(true); };",
    "$('no').onclick = function () { answer(false); };",
  ].join("\n");
  return render("Allow access", body, script);
}
// The page an invited person opens. They must already be signed in (with the invited email).
export function acceptInvitationPage(): Response {
  const body =
    "<h1>Join a company</h1><p><small>You were invited to a company. Sign in with the email address the invitation was written for, then accept.</small></p>" +
    '<button id="yes">Accept invitation</button><p id="msg"></p>' +
    '<p><small><a href="/login">Sign in or create an account</a></small></p>';
  const script = [
    "var id = new URLSearchParams(location.search).get('id') || '';",
    "$('yes').onclick = async function () {",
    "  say('');",
    "  var r = await post('/invitations/accept', { invitationId: id });",
    "  if (!r.ok) { say(r.data.message || 'Could not accept.'); return; }",
    "  $('yes').hidden = true;",
    "  $('msg').textContent = 'You joined the company. Disconnect and connect again in Claude or ChatGPT, then choose it.';",
    "};",
  ].join("\n");
  return render("Join a company", body, script);
}
