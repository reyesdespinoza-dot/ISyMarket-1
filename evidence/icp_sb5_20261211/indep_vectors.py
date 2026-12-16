# Independent check (Python 'cryptography', not WebCrypto/Bun) of the ICP golden vectors.
import json, base64, hashlib, sys
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
V = sys.argv[1]
def b64u(s): return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
def jcs(v):  # RFC 8785 subset: ints/strings/objects/arrays/bool/null; keys sorted by UTF-16 code units
    if v is None: return "null"
    if v is True: return "true"
    if v is False: return "false"
    if isinstance(v, int): return str(v)
    if isinstance(v, str): return json.dumps(v, ensure_ascii=False)
    if isinstance(v, list): return "[" + ",".join(jcs(x) for x in v) + "]"
    if isinstance(v, dict):
        ks = sorted(v.keys(), key=lambda k: k.encode("utf-16-be"))
        return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + jcs(v[k]) for k in ks) + "}"
    raise TypeError(type(v))
ok = 0; bad = 0
for t in json.load(open(f"{V}/ed25519_rfc8032.json")):
    sk = Ed25519PrivateKey.from_private_bytes(bytes.fromhex(t["secret_key"]))
    pk = sk.public_key().public_bytes_raw().hex()
    sig = sk.sign(bytes.fromhex(t["message"])).hex()
    r = pk == t["public_key"] and sig == t["signature"]
    print(("OK " if r else "BAD ") + t["name"]); ok += r; bad += not r
d = json.load(open(f"{V}/flow_v0.json"))
for name in ["grant", "submit", "receipt"]:
    e = d[name]["envelope"]
    unsigned = {k: e[k] for k in ["v", "type", "key_id", "body"]}
    si = (f"{e['v']}/{e['type']}\n" + jcs(unsigned)).encode()
    same_si = si.hex() == d[name]["signing_input_hex"]
    pub = Ed25519PublicKey.from_public_bytes(b64u(d["keys"][e["key_id"]]["public_key_b64u"]))
    try: pub.verify(b64u(e["sig"]), si); sv = True
    except Exception: sv = False
    # cross-type: same bytes under another domain must NOT verify
    other = ("grant" if e["type"] != "grant" else "receipt")
    si2 = (f"{e['v']}/{other}\n" + jcs(unsigned)).encode()
    try: pub.verify(b64u(e["sig"]), si2); cross = True
    except Exception: cross = False
    r = same_si and sv and not cross
    print(f"{'OK ' if r else 'BAD '}flow {name}: signing_input_matches={same_si} sig_valid={sv} verifies_under_other_domain={cross}")
    ok += r; bad += not r
    if name == "submit":
        rd = "sha256:" + hashlib.sha256(jcs(e["body"]).encode()).hexdigest()
        print(f"{'OK ' if rd == d['submit']['request_digest'] else 'BAD '}submit request_digest recomputed"); ok += rd == d['submit']['request_digest']
# nested grant inside submit verifies too
g = d["submit"]["envelope"]["body"]["grant"]
print("nested grant == grant vector:", g == d["grant"]["envelope"])
print(f"ok={ok} bad={bad}")
