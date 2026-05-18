// Node parity test for scitt-verify.js against the committed corpus.
// Confirms the in-browser verifier agrees with pvcons_scitt.py:
// all 5 receipts OK, and tampering is caught.
//
//   node seed/site/test_scitt_verify.mjs
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { verifyChain, verifyPair } from "./scitt-verify.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SC = join(HERE, "..", "vcons",
  "2010/05/25/ia_gov_house/4c724522-adfa-4275-9633-a66ec3157c5e",
  "scitt");

const stages = ["01_imported", "02_normalized", "03_transcribed",
                "04_analyzed", "05_published"];
const pairs = stages.map(s => ({
  statement: JSON.parse(readFileSync(join(SC, `${s}.scitt.json`))),
  receipt: JSON.parse(
    readFileSync(join(SC, `${s}.scitt-receipt.json`))),
}));

let fail = false;
const chain = await verifyChain(pairs);
console.log("chain:", chain.results.map(
  r => `${r.stage}:${r.ok ? "OK" : "BAD(" + r.error + ")"}`).join(" "));
if (!chain.ok || chain.results.length !== 5) {
  console.log("FAIL: clean chain did not fully verify"); fail = true;
}

// negative: tamper a statement payload
const bad1 = JSON.parse(JSON.stringify(pairs[2]));
bad1.statement.payload.stage = "HACKED";
const r1 = await verifyPair(bad1.statement, bad1.receipt);
console.log("tamper statement ->", r1.ok ? "FAIL(not caught)"
  : "caught: " + r1.error);
if (r1.ok) fail = true;

// negative: tamper a receipt root
const bad2 = JSON.parse(JSON.stringify(pairs[4]));
bad2.receipt.receipt.root = "AAAA" + bad2.receipt.receipt.root.slice(4);
const r2 = await verifyPair(bad2.statement, bad2.receipt);
console.log("tamper receipt root ->", r2.ok ? "FAIL(not caught)"
  : "caught: " + r2.error);
if (r2.ok) fail = true;

console.log(fail ? "\nPARITY TEST: FAIL"
  : "\nPARITY TEST: PASS (5/5 verify in-browser logic; tamper caught)");
process.exit(fail ? 1 : 0);
