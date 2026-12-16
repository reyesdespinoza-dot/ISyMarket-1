import subprocess, sys, re, os
W = sys.argv[1]
M = [
 ("json duplicate key accepted", "src/icp/json.ts", 'if (seen.has(k)) this.fail("duplicate_key"', 'if (false) this.fail("duplicate_key"'),
 ("json lone surrogate accepted", "src/icp/json.ts", 'if (!(n >= 0xdc00 && n <= 0xdfff)) this.fail("lone_surrogate", "unpaired surrogate");', ''),
 ("json depth limit off", "src/icp/json.ts", 'if (depth > this.lim.maxDepth) this.fail("too_deep", `depth > ${this.lim.maxDepth}`);\n    this.i++;\n    const out: { [k: string]: Json }', 'this.i++;\n    const out: { [k: string]: Json }'),
 ("json size checked after parse (no pre-check on bytes)", "src/icp/json.ts", 'if (input.byteLength > limits.maxBytes)\n      throw', 'if (false)\n      throw'),
 ("json floats allowed", "src/icp/json.ts", 'if (this.lim.integersOnly && (m[2] !== undefined || m[3] !== undefined))', 'if (false)'),
 ("json BOM allowed", "src/icp/json.ts", 'if (text.charCodeAt(0) === 0xfeff) throw', 'if (false) throw'),
 ("signature without domain prefix (type)", "src/icp/crypto.ts", 'new TextEncoder().encode(`${PROTOCOL}/${type}\\n`)', 'new TextEncoder().encode(`${PROTOCOL}/\\n`)'),
 ("key role (types) not enforced", "src/icp/envelope.ts", 'if (!k.types.includes(env.type)) throw', 'if (false) throw'),
 ("revoked key accepted", "src/icp/envelope.ts", 'if (k.revoked) throw', 'if (false) throw'),
 ("non-canonical base64url sig accepted", "src/icp/crypto.ts", 'return b64uEncode(b) === s ? b : null;', 'return b;'),
 ("schema unknown body field accepted", "src/icp/schema.ts", 'for (const k of Object.keys(o)) if (!(k in fields)) throw', 'for (const k of Object.keys(o)) if (false) throw'),
 ("schema expires<=issued accepted", "src/icp/schema.ts", 'if ("issued_at" in b && "expires_at" in b && (b.expires_at as number) <= (b.issued_at as number))', 'if (false)'),
 ("submit input_digest not checked", "src/icp/provider.ts", 'if ((await textDigest(input)) !== b.input_digest) return deny("input_digest_mismatch");', ''),
 ("submit signer!=buyer accepted", "src/icp/provider.ts", 'if (signer.ownerId !== buyer) return deny("buyer_key_mismatch");', ''),
 ("grant issuer key mismatch accepted", "src/icp/provider.ts", 'if (signer.ownerId !== g.issuer_id) return deny("grant_issuer_key_mismatch");', ''),
 ("grant expiry ignored", "src/icp/provider.ts", 'if (now >= expires) return "expired";', ''),
 ("grant lifetime cap ignored", "src/icp/provider.ts", 'if (expires - issued > maxLife) return "lifetime_too_long";', ''),
 ("grant policy digest ignored", "src/icp/provider.ts", 'if (g.policy_digest !== this.cfg.policyDigest) return deny("grant_wrong_policy");', ''),
 ("grant not bound to buyer", "src/icp/provider.ts", 'if (g.buyer_id !== buyer) return deny("grant_not_for_buyer");', ''),
 ("grant scope (model) not compared", "src/icp/provider.ts", 'if (g.operation !== b.operation || g.model_id !== b.model_id || g.model_digest !== b.model_digest)\n      return deny("grant_scope_mismatch");', ''),
 ("output tokens over grant accepted", "src/icp/provider.ts", 'if ((b.max_output_tokens as number) > (g.max_output_tokens as number)) return deny("output_tokens_exceed_grant");', ''),
 ("input bytes over grant accepted", "src/icp/provider.ts", 'if (new TextEncoder().encode(input).byteLength > (g.max_total_bytes as number)) return deny("input_too_large");', ''),
 ("cost charged on FAILED", "src/icp/provider.ts", 'cost_minor: succeeded ? Math.min(g.price_minor as number, g.max_cost_minor as number) : 0,', 'cost_minor: Math.min(g.price_minor as number, g.max_cost_minor as number),'),
 ("cost not capped by max_cost", "src/icp/provider.ts", 'if ((g.price_minor as number) > (g.max_cost_minor as number)) return deny("grant_price_exceeds_max_cost");', ''),
 ("cancel re-check after await removed (SB3 fix)", "src/icp/provider.ts", 'if (!TERMINAL.includes(j.state)) await this.transition(j, "CANCELLED"); // runNext may have won the race', 'await this.transition(j, "CANCELLED");'),
 ("tick re-check after await removed (SB3 fix)", "src/icp/provider.ts", 'if (!TERMINAL.includes(j.state)) await this.transition(j, "EXPIRED");', 'await this.transition(j, "EXPIRED");'),
 ("stale runner result committed (fence)", "src/icp/provider.ts", 'if (j.fence !== fence) return j.job_id; // cancelled/expired meanwhile', 'if (false) return j.job_id;'),
 ("cancel replay with different body accepted", "src/icp/provider.ts", 'if (seen && seen.digest !== digest) return deny("replay");', ''),
 ("cancel: other tenant job allowed", "src/icp/provider.ts", 'if (!j || j.buyer_id !== b.buyer_id || j.request_id !== b.request_id) return deny("job_not_found");', 'if (!j) return deny("job_not_found");'),
 ("broker: input bytes over lease accepted", "src/icp/broker.ts", 'if (Buffer.byteLength(r.input) > l.max_input_bytes) return deny("input_too_large");', ''),
 ("broker: lease deadline ignored", "src/icp/broker.ts", 'if (this.clock() >= s.lease.deadline) return deny("lease_expired");', ''),
 ("broker: runtime result not validated", "src/icp/broker.ts", 'if (!validResult(r, req.max_output_tokens)) return deny("runtime_error");', ''),
 ("broker: cache evicts other tenants", "src/icp/broker.ts", 'const mine = [...this.m.entries()].filter(([, v]) => v.tenant === tenant);', 'const mine = [...this.m.entries()];'),
 ("broker: TTL ignored", "src/icp/broker.ts", 'if (e.expires <= this.clock()) {\n          this.m.delete(k(p));\n          return undefined;\n        }', ''),
 ("broker: inflight duplicate with other digest allowed", "src/icp/broker.ts", 'if (s.inflight.digest !== d) return deny("lease_exhausted");', ''),
 ("personality: unknown accepted", "src/icp/qemu_backend.ts", 'if (this.o.personality !== undefined && !PERSONALITIES.includes(this.o.personality)) throw new Error("personality");', ''),
]
tests = sorted("tests/"+f for f in os.listdir(W+"/tests") if f.startswith("icp_") and f.endswith(".test.ts"))
env = dict(os.environ, PEY_MODE="fixture")
for k in ["ICP_SB1","ICP_SB2","ICP_SB3","ICP_SB4","ICP_SB5_VM"]: env.pop(k, None)
det = 0
for name, f, a, b in M:
    p = os.path.join(W, f); src = open(p).read()
    n = src.count(a)
    if n != 1:
        print(f"SKIP(count={n}) {name}"); continue
    open(p, "w").write(src.replace(a, b))
    r = subprocess.run(["bun", "test", *tests], cwd=W, env=env, capture_output=True, text=True, timeout=600)
    open(p, "w").write(src)
    out = r.stdout + r.stderr
    fails = re.search(r"(\d+) fail", out); passes = re.search(r"(\d+) pass", out)
    nf = int(fails.group(1)) if fails else -1
    first = next((l.strip() for l in out.splitlines() if l.strip().startswith("(fail)")), "")
    tag = "DETECTED" if (nf > 0 or r.returncode != 0) else "SURVIVED"
    det += tag == "DETECTED"
    print(f"{tag} {name}: rc={r.returncode} pass={passes.group(1) if passes else '?'} fail={nf} {first[:140]}")
print(f"{det}/{len(M)} detected")
