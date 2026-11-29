const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");

const source = readFileSync("supabase-adapter.js", "utf8");

function adapter(getSession, login) {
  let notify;
  let reloads = 0;
  const window = { LUMEN_CONFIG: { SUPABASE_URL: "https://test.invalid", SUPABASE_ANON_KEY: "test" } };
  const client = { auth: { getSession, onAuthStateChange: callback => { notify = callback; } } };
  vm.runInNewContext(source, {
    window, supabase: { createClient: () => client }, LumenLogin: { show: login },
    history: { replaceState() {} }, location: { reload: () => { reloads++; } },
    setTimeout: callback => callback(), clearTimeout,
  });
  return { window, notify, reloads: () => reloads };
}

const session = id => ({ user: { id } });
const response = value => ({ data: { session: value } });

test("rejects an in-flight session after sign-out", async () => {
  let resolve;
  const app = adapter(() => new Promise(done => { resolve = done; }));
  const user = app.window.claude.use("user");
  app.notify("SIGNED_OUT", null);
  resolve(response(session("old")));
  await assert.rejects(user, /Session changed/);
  assert.equal(app.reloads(), 1);
});

test("supports login from an empty initial session and reloads on account switch", async () => {
  const app = adapter(async () => response(null), async () => {
    app.notify("SIGNED_IN", session("first"));
    return session("first");
  });
  app.notify("INITIAL_SESSION", null);
  const user = await app.window.claude.use("user");
  assert.equal(await user.id(), "first");
  app.notify("TOKEN_REFRESHED", session("first"));
  assert.equal(app.reloads(), 0);
  app.notify("SIGNED_IN", session("second"));
  await assert.rejects(app.window.claude.use("user"), /Session changed/);
  assert.equal(app.reloads(), 1);
});
