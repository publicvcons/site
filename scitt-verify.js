// Dependency-free SCITT chain verifier — runs in the browser and in
// Node (>=20, Web Crypto Ed25519). Parity with
// scitt/cli/pvcons_scitt.py: same canonical JSON, leaf/node hashing,
// inclusion-proof walk and signature checks.
//
// Canonical bytes MUST match Python json.dumps(obj, sort_keys=True,
// separators=(",",":")). Our statements/receipts are ASCII, so sorted
// keys + JSON.stringify string escaping reproduces it exactly.

export function canonical(obj) {
  if (obj === null || typeof obj !== "object")
    return JSON.stringify(obj);
  if (Array.isArray(obj))
    return "[" + obj.map(canonical).join(",") + "]";
  const keys = Object.keys(obj).sort();
  return "{" + keys.map(k =>
    JSON.stringify(k) + ":" + canonical(obj[k])).join(",") + "}";
}

const te = new TextEncoder();

function b64uToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64u(b) {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function sha256(...chunks) {
  let n = 0;
  for (const c of chunks) n += c.length;
  const buf = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
}

async function ed25519Verify(pubRaw, sig, msg) {
  try {
    const key = await crypto.subtle.importKey(
      "raw", pubRaw, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, sig, msg);
  } catch (e) {
    return false;            // unsupported / malformed
  }
}

const LEAF = new Uint8Array([0]);
const NODE = new Uint8Array([1]);

async function recomputeRoot(leaf, index, treeSize, proof) {
  let h = leaf, idx = index, size = treeSize, pi = 0;
  while (size > 1) {
    const last = size - 1;
    if (idx === last && size % 2 === 1) {
      idx = Math.floor(idx / 2);
      size = Math.floor((size + 1) / 2);
      continue;
    }
    const sib = b64uToBytes(proof[pi++]);
    h = (idx % 2 === 0) ? await sha256(NODE, h, sib)
                        : await sha256(NODE, sib, h);
    idx = Math.floor(idx / 2);
    size = Math.floor((size + 1) / 2);
  }
  return h;
}

// Verify one (statement, receipt) pair. Returns {ok, stage, error}.
export async function verifyPair(statement, receipt) {
  try {
    const body = receipt.receipt;
    // 1. service countersignature over canonical(receipt body)
    const svcOk = await ed25519Verify(
      b64uToBytes(receipt.service_kid),
      b64uToBytes(receipt.service_signature),
      te.encode(canonical(body)));
    if (!svcOk) throw new Error("service signature invalid");
    // 2. inclusion proof re-derives the logged root
    const leaf = b64uToBytes(body.leaf_hash);
    const root = await recomputeRoot(
      leaf, body.leaf_index, body.tree_size,
      receipt.inclusion_proof);
    if (bytesToB64u(root) !== body.root)
      throw new Error("inclusion proof does not reproduce root");
    // 3. statement hashes to the logged leaf
    const computed = await sha256(
      LEAF, te.encode(canonical(statement)));
    if (bytesToB64u(computed) !== bytesToB64u(leaf))
      throw new Error("statement does not hash to logged leaf");
    // 4. issuer statement signature
    const issOk = await ed25519Verify(
      b64uToBytes(statement.protected.kid),
      b64uToBytes(statement.signature),
      te.encode(canonical(statement.payload)));
    if (!issOk) throw new Error("issuer statement signature invalid");
    return { ok: true, stage: body.stage };
  } catch (e) {
    return { ok: false, stage: (receipt.receipt || {}).stage,
             error: e.message };
  }
}

// Verify a whole chain given parallel arrays of statements+receipts.
export async function verifyChain(pairs) {
  const results = [];
  for (const { statement, receipt } of pairs)
    results.push(await verifyPair(statement, receipt));
  return {
    ok: results.every(r => r.ok),
    results,
  };
}
