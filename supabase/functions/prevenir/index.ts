// Fonction Supabase « prevenir » : envoie les notifications « C'est à toi de choisir ! » et « Tu es invité ».
// À coller dans Supabase > Edge Functions > Deploy a new function > Via Editor, sous le nom : prevenir
// Option « Verify JWT » à désactiver : la fonction ne reçoit qu'un code de lobby et ne prévient chaque joueur
// qu'une fois par tour, quel que soit l'appelant. Elle ne renvoie aucune donnée.
import postgres from "npm:postgres@3.4.5";

const SITE = "https://cyclingfantasy.github.io/Fantasy-Cycling/";
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1, idle_timeout: 20 });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };
const enc = new TextEncoder();
const EC = { name: "ECDSA", namedCurve: "P-256" }, DH = { name: "ECDH", namedCurve: "P-256" };

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const raw = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const join = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };

// Clés du site : créées une seule fois et gardées dans la base
async function keys() {
  let [k] = await sql`select publique, privee from cyclofantasy.cles`;
  if (!k) {
    const p = await crypto.subtle.generateKey(EC, true, ["sign", "verify"]) as CryptoKeyPair;
    const pub = b64(await crypto.subtle.exportKey("raw", p.publicKey)), priv = await crypto.subtle.exportKey("jwk", p.privateKey);
    await sql`insert into cyclofantasy.cles (publique, privee) values (${pub}, ${sql.json(priv as never)}) on conflict do nothing`;
    [k] = await sql`select publique, privee from cyclofantasy.cles`;
  }
  return { pub: k.publique as string, priv: await crypto.subtle.importKey("jwk", k.privee, EC, false, ["sign"]) };
}

async function hkdf(salt: Uint8Array, key: Uint8Array, info: Uint8Array, n: number) {
  const k = await crypto.subtle.importKey("raw", key as BufferSource, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource }, k, n * 8));
}

// Chiffrement standard des notifications web (RFC 8291) : seul le navigateur du destinataire peut lire le message
async function seal(text: string, p256dh: string, auth: string) {
  const ua = raw(p256dh), me = await crypto.subtle.generateKey(DH, true, ["deriveBits"]) as CryptoKeyPair;
  const mine = new Uint8Array(await crypto.subtle.exportKey("raw", me.publicKey)), salt = crypto.getRandomValues(new Uint8Array(16));
  const theirs = await crypto.subtle.importKey("raw", ua, DH, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, me.privateKey, 256));
  const ikm = await hkdf(raw(auth), shared, join(enc.encode("WebPush: info\0"), ua, mine), 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16), iv = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const k = await crypto.subtle.importKey("raw", cek as BufferSource, "AES-GCM", false, ["encrypt"]);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, k, join(enc.encode(text), new Uint8Array([2])) as BufferSource));
  return join(salt, new Uint8Array([0, 0, 16, 0, mine.length]), mine, body);
}

async function send(k: Awaited<ReturnType<typeof keys>>, r: Record<string, string>) {
  const head = b64(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claim = b64(enc.encode(JSON.stringify({ aud: new URL(r.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: SITE })));
  const sig = b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k.priv, enc.encode(head + "." + claim)));
  const res = await fetch(r.endpoint, {
    method: "POST", signal: AbortSignal.timeout(8000),
    headers: { Authorization: `vapid t=${head}.${claim}.${sig}, k=${k.pub}`, "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "43200", Urgency: "high" },
    body: await seal(JSON.stringify({ t: r.titre, m: r.message, c: r.code }), r.p256dh, r.auth) as BodyInit,
  });
  await res.body?.cancel();
  if (res.status === 404 || res.status === 410) await sql`delete from cyclofantasy.appareils where endpoint = ${r.endpoint}`;      // appareil désabonné
  else if (!res.ok) console.error("notification refusée", res.status, new URL(r.endpoint).host);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const k = await keys(), { code } = await req.json().catch(() => ({ code: "" }));
    if (/^[A-Za-z0-9]{6}$/.test(code || "")) {
      const list = await sql`select * from cyclofantasy.a_prevenir(${code})`;
      await Promise.allSettled(list.map((r) => send(k, r as unknown as Record<string, string>)));
    }
    return Response.json({ ok: true }, { headers: CORS });
  } catch (e) {
    console.error(e);
    return Response.json({ ok: false }, { status: 500, headers: CORS });
  }
});
