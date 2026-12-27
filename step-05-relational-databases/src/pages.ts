// Minimal sign-in, company and consent pages. Better Auth's OAuth provider sends users
// here with the original authorization query in the URL; the scripts pass it back on.
const page = (title: string, body: string) => `<!doctype html>
<html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:system-ui;max-width:360px;margin:4rem auto;padding:0 1rem}input,button{display:block;width:100%;margin:.5rem 0;padding:.6rem;font-size:1rem}</style>
</head><body><h1>${title}</h1>${body}</body></html>`;

export const signInPage = () =>
	page(
		"Sign in to Learn MCP Sales",
		`<form id="f"><input name="email" type="email" placeholder="Email" required>
<input name="password" type="password" placeholder="Password" required>
<button>Sign in</button></form>
<h2 style="font-size:1.1rem">New here?</h2>
<form id="s"><input name="name" placeholder="Name" required>
<input name="email" type="email" placeholder="Email" required>
<input name="password" type="password" placeholder="Password (8+ characters)" minlength="8" required>
<button>Create account</button></form><p id="err"></p>
<script>
// Both forms end the same way: the account is signed in, then the pending authorization continues.
async function finish(res, failure) {
  if (!res.ok) { document.getElementById("err").textContent = failure; return; }
  const cont = await fetch("/api/auth/oauth2/continue", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ oauth_query: location.search.slice(1) }),
  });
  const next = await cont.json();
  location.href = next.url ?? "/";
}
const post = (path, body) => fetch(path, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});
document.getElementById("f").onsubmit = async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  const res = await post("/api/auth/sign-in/email", { email: form.get("email"), password: form.get("password") });
  await finish(res, "Sign-in failed. Check your email and password.");
};
document.getElementById("s").onsubmit = async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  const res = await post("/api/auth/sign-up/email", { name: form.get("name"), email: form.get("email"), password: form.get("password") });
  await finish(res, "Could not create the account. The email may already be in use, or the password is shorter than 8 characters.");
};
</script>`,
	);

export const companyPage = () =>
	page(
		"Choose your company",
		`<p>Pick the company this connection should use. Sales data and member lists stay inside it.</p>
<div id="list"></div>
<form id="new"><input name="name" placeholder="New company name" required>
<button>Create and use</button></form><p id="err"></p>
<script>
const err = (m) => (document.getElementById("err").textContent = m);
const json = { "content-type": "application/json" };
const use = async (organizationId) => {
  const set = await fetch("/api/auth/organization/set-active", {
    method: "POST", headers: json, body: JSON.stringify({ organizationId }),
  });
  if (!set.ok) return err("Could not select that company (" + set.status + ").");
  const cont = await fetch("/api/auth/oauth2/continue", {
    method: "POST", headers: json,
    body: JSON.stringify({ postLogin: true, oauth_query: location.search.slice(1) }),
  });
  const data = await cont.json();
  if (!cont.ok) return err(data.message ?? "Could not continue (" + cont.status + ").");
  location.href = data.url ?? "/";
};
const load = async () => {
  const res = await fetch("/api/auth/organization/list");
  const orgs = await res.json();
  const list = document.getElementById("list");
  for (const org of orgs) {
    const b = document.createElement("button");
    b.textContent = org.name;
    b.onclick = () => use(org.id);
    list.appendChild(b);
  }
};
document.getElementById("new").onsubmit = async (e) => {
  e.preventDefault();
  const name = String(new FormData(e.target).get("name"));
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + crypto.randomUUID().slice(0, 6);
  const res = await fetch("/api/auth/organization/create", {
    method: "POST", headers: json, body: JSON.stringify({ name, slug }),
  });
  const org = await res.json();
  if (!res.ok) return err(org.message ?? "Could not create the company.");
  await use(org.id);
};
load();
</script>`,
	);

export const consentPage = () =>
	page(
		"Allow access to your sales data?",
		`<p>An app is asking to read sales data in the company you chose.</p>
<button id="yes">Allow</button><button id="no">Deny</button>
<script>
const send = async (accept) => {
  const res = await fetch("/api/auth/oauth2/consent", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ accept, oauth_query: location.search.slice(1) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { document.body.insertAdjacentText("beforeend", "Consent failed (" + res.status + ")."); return; }
  location.href = data.url ?? "/";
};
document.getElementById("yes").onclick = () => send(true);
document.getElementById("no").onclick = () => send(false);
</script>`,
	);
