import { describe, expect, test } from "bun:test";
import { createApp } from "../src/api/server";
import { openDb } from "../src/core/db";
import {
  buildSemanticPhotoQueries,
  evaluateRights,
  matchCandidate,
  normalizeProductIdentity,
  searchAssetCandidates,
  validateImageBinary,
  validateIngestionUrl,
} from "../src/commerce/assets";

function setup() {
  const db = openDb(":memory:");
  const app = createApp(db, { devSignup: true });
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app(
      new Request("http://t" + path, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    return { status: res.status, json: await res.json() };
  };
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const makeMerchant = async (handle: string, slug: string) => {
    const u = (await call("POST", "/v1/users", { handle })).json;
    const prov = (await call("POST", "/v1/providers", { kind: "HUMAN", display_name: `Negocio ${handle}` }, auth(u.token))).json;
    const site = (await call("POST", "/v1/sites", { provider_id: prov.id, slug, name: `Tienda ${handle}` }, auth(u.token))).json;
    return { u, prov, site };
  };
  return { db, app, call, auth, makeMerchant };
}

describe("M2: Semantic ImageResolver, RightsGate & AssetRegistry (ASSET-01..ASSET-08)", () => {
  test("ASSET-01 & ASSET-02: Pepsi 600ml MX exact vs Zero/Lata/355ml/US; identical image without rights is BLOCKED; good license != exact match", async () => {
    const res = await searchAssetCandidates({
      gtin: "7501031311309",
      brand: "Pepsi",
      name: "Pepsi Original Botella 600 ml",
      variant: "Original",
      content_value: 600,
      content_unit: "ml",
      packaging: "botella",
      region: "MX",
    });

    expect(res.metrics.latency_ms).toBeGreaterThanOrEqual(0);
    expect(res.metrics.exact_allowed).toBe(1);
    expect(res.metrics.abstained).toBe(false);

    const byId = new Map(res.candidates.map((c) => [c.candidate_id, c]));
    // Exact + official feed grant => EXACT + ALLOWED + publishable
    expect(byId.get("fix_pepsi_600_mx_official")!.match.status).toBe("EXACT");
    expect(byId.get("fix_pepsi_600_mx_official")!.rights.decision).toBe("ALLOWED");
    expect(byId.get("fix_pepsi_600_mx_official")!.publishable).toBe(true);

    // Negative control: visually/GTIN identical Pepsi 600ml with NC license => EXACT match, BLOCKED rights, NOT publishable
    expect(byId.get("fix_pepsi_600_mx_nc_blocked")!.match.status).toBe("EXACT");
    expect(byId.get("fix_pepsi_600_mx_nc_blocked")!.rights.decision).toBe("BLOCKED");
    expect(byId.get("fix_pepsi_600_mx_nc_blocked")!.publishable).toBe(false);

    // Expired official grant => EXACT match, BLOCKED rights
    expect(byId.get("fix_pepsi_600_expired")!.rights.decision).toBe("BLOCKED");
    expect(byId.get("fix_pepsi_600_expired")!.publishable).toBe(false);

    // Good license on wrong variant (Pepsi Zero) or wrong packaging/size (Lata 355ml) => MISMATCH, NOT publishable
    expect(byId.get("fix_pepsi_zero_600_mx")!.match.status).toBe("MISMATCH");
    expect(byId.get("fix_pepsi_zero_600_mx")!.rights.decision).toBe("ALLOWED");
    expect(byId.get("fix_pepsi_zero_600_mx")!.publishable).toBe(false);

    expect(byId.get("fix_pepsi_lata_355_mx")!.match.status).toBe("MISMATCH");
    expect(byId.get("fix_pepsi_lata_355_mx")!.publishable).toBe(false);

    // US region mismatch check
    const usMismatch = matchCandidate(
      normalizeProductIdentity({ brand: "Pepsi", name: "Pepsi Original 600 ml", variant: "Original", content_value: 600, content_unit: "ml", packaging: "botella", region: "MX" }),
      { ...normalizeProductIdentity({ brand: "Pepsi", name: "Pepsi Original 600 ml", variant: "Original", content_value: 600, content_unit: "ml", packaging: "botella", region: "US" }), match_kind: "EXACT_PRODUCT", source_kind: "MANUFACTURER_FEED" },
    );
    expect(usMismatch.status).toBe("MISMATCH");
    expect(usMismatch.contradictions.join(" ")).toContain("region");
  });

  test("ASSET-03 & ASSET-04: OFF => REVIEW, ND/UNKNOWN => BLOCKED, stock => ILLUSTRATIVE only, artisanal own photo => EXACT+ALLOWED", async () => {
    // Open Food Facts => REVIEW (ODbL/CC BY-SA separate from packaging/trademark)
    const off = evaluateRights({
      source_kind: "OPEN_FOOD_FACTS",
      intended_use: "EXACT_PRODUCT",
      license_code: "CC_BY_SA_4_0",
      license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
      author: "OFF",
      attribution_text: "OFF",
      commercial_use: true,
      modifications_allowed: true,
      cache_allowed: true,
      third_party_brand_risk: true,
    });
    expect(off.decision).toBe("REVIEW");
    expect(off.publishable).toBe(false);

    // ND when modification required => BLOCKED
    const nd = evaluateRights({
      source_kind: "OPENVERSE",
      intended_use: "ILLUSTRATIVE",
      license_code: "CC_BY_ND_4_0",
      commercial_use: true,
      modifications_allowed: false,
      requires_modification: true,
      cache_allowed: true,
    });
    expect(nd.decision).toBe("BLOCKED");

    // UNKNOWN license => BLOCKED
    const unk = evaluateRights({
      source_kind: "OPENVERSE",
      intended_use: "ILLUSTRATIVE",
      license_code: "UNKNOWN",
      commercial_use: true,
      modifications_allowed: true,
      cache_allowed: false,
    });
    expect(unk.decision).toBe("BLOCKED");

    // Stock cannot represent an exact branded or real artisanal dish
    const stockExact = evaluateRights({
      source_kind: "STOCK_LICENSED",
      intended_use: "EXACT_PRODUCT",
      license_code: "STOCK_COMMERCIAL",
      commercial_use: true,
      modifications_allowed: true,
      cache_allowed: true,
    });
    expect(stockExact.decision).toBe("BLOCKED");

    // Stock for illustrative banner => ALLOWED
    const stockIllust = evaluateRights({
      source_kind: "STOCK_LICENSED",
      intended_use: "ILLUSTRATIVE",
      license_code: "STOCK_COMMERCIAL",
      commercial_use: true,
      modifications_allowed: true,
      cache_allowed: true,
    });
    expect(stockIllust.decision).toBe("ALLOWED");

    // Artisanal taco without GTIN: merchant own upload => EXACT + ALLOWED; search abstains on exact
    const tacoSearch = await searchAssetCandidates({ name: "Taco al pastor", is_artisanal: true });
    expect(tacoSearch.metrics.abstained).toBe(true);
    expect(tacoSearch.candidates[0]!.match.status).toBe("ILLUSTRATIVE");
    expect(tacoSearch.candidates[0]!.publishable).toBe(true);

    const ownMatch = matchCandidate(
      normalizeProductIdentity({ name: "Taco al pastor de la casa", is_artisanal: true }),
      { ...normalizeProductIdentity({ name: "Taco al pastor de la casa", is_artisanal: true }), match_kind: "EXACT_PRODUCT", source_kind: "MERCHANT_UPLOAD" },
    );
    expect(ownMatch.status).toBe("EXACT");
  });

  test("ASSET-05 & ASSET-07: human approval never overrides missing rights, agent cannot approve/assign, cross-tenant isolated", async () => {
    const { call, auth, makeMerchant } = setup();
    const m1 = await makeMerchant("danny", "assets-m1");
    const m2 = await makeMerchant("other", "assets-m2");

    await call("POST", `/v1/sites/${m1.site.id}/offers`, { sku: "PEPSI600", name: "Pepsi 600ml", gtin: "7501031311309", price_cents: 1800 }, auth(m1.u.token));

    // Register REVIEW asset (Open Food Facts)
    const revAsset = await call(
      "POST",
      `/v1/sites/${m1.site.id}/assets`,
      {
        source_kind: "OPEN_FOOD_FACTS",
        source_url: "https://images.openfoodfacts.org/images/products/750/103/131/1309/front_es.jpg",
        license_code: "CC_BY_SA_4_0",
        license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
        author: "OFF",
        attribution_text: "OFF CC BY-SA",
        commercial_use: true,
        match_kind: "EXACT_PRODUCT",
        third_party_brand_risk: true,
      },
      auth(m1.u.token),
    );
    expect(revAsset.status).toBe(201);
    expect(revAsset.json.rights_decision).toBe("REVIEW");
    // Human approval CANNOT promote REVIEW to publishable!
    const tryApprove = await call("POST", `/v1/sites/${m1.site.id}/assets/${revAsset.json.id}/approve`, {}, auth(m1.u.token));
    expect(tryApprove.status).toBe(409);
    expect(tryApprove.json.error.code).toBe("RIGHTS_NOT_ALLOWED");

    // Register ALLOWED merchant upload
    const ownAsset = await call(
      "POST",
      `/v1/sites/${m1.site.id}/assets`,
      {
        source_kind: "MERCHANT_UPLOAD",
        source_url: "https://assets.isymarket.example/m1/pepsi.jpg",
        license_code: "MERCHANT_OWNED",
        commercial_use: true,
        match_kind: "EXACT_PRODUCT",
        alt_text: "Pepsi 600ml foto propia",
        evidence: { merchant_rights_declaration: true },
      },
      auth(m1.u.token),
    );
    expect(ownAsset.status).toBe(201);
    expect(ownAsset.json.rights_decision).toBe("ALLOWED");

    // Cannot assign before human approval
    expect((await call("POST", `/v1/sites/${m1.site.id}/assets/assign`, { sku: "PEPSI600", asset_id: ownAsset.json.id }, auth(m1.u.token))).status).toBe(409);

    // Agent token CANNOT approve or assign
    const ag = (await call("POST", "/v1/tokens/agent", { label: "bot", provider_id: m1.prov.id, scopes: ["site:write"] }, auth(m1.u.token))).json;
    expect((await call("POST", `/v1/sites/${m1.site.id}/assets/${ownAsset.json.id}/approve`, {}, auth(ag.token))).status).toBe(403);

    // Human approves & assigns
    expect((await call("POST", `/v1/sites/${m1.site.id}/assets/${ownAsset.json.id}/approve`, {}, auth(m1.u.token))).status).toBe(201);
    const assigned = await call("POST", `/v1/sites/${m1.site.id}/assets/assign`, { sku: "PEPSI600", asset_id: ownAsset.json.id }, auth(m1.u.token));
    expect(assigned.status).toBe(201);

    // Tenant 2 cannot read or assign Tenant 1's asset
    expect((await call("GET", `/v1/sites/${m1.site.id}/assets/${ownAsset.json.id}`, undefined, auth(m2.u.token))).status).toBe(404);
    await call("POST", `/v1/sites/${m2.site.id}/offers`, { sku: "PEPSI600", name: "Pepsi 600ml", price_cents: 2000 }, auth(m2.u.token));
    expect((await call("POST", `/v1/sites/${m2.site.id}/assets/assign`, { sku: "PEPSI600", asset_id: ownAsset.json.id }, auth(m2.u.token))).status).toBe(404);
  });

  test("ASSET-06: SSRF/IP/allowlist blocking, binary magic-bytes & active SVG rejection, untrusted metadata sanitization", async () => {
    expect(() => validateIngestionUrl("http://127.0.0.1/img.jpg")).toThrow();
    expect(() => validateIngestionUrl("https://169.254.169.254/latest/meta-data/")).toThrow(/SSRF/);
    expect(() => validateIngestionUrl("https://localhost/a.png")).toThrow(/SSRF/);
    expect(() => validateIngestionUrl("https://evil-competitor.example/pic.jpg")).toThrow(/allowlist/);
    expect(validateIngestionUrl("https://images.openfoodfacts.org/images/1.jpg").hostname).toBe("images.openfoodfacts.org");

    // Valid PNG magic bytes
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    expect(validateImageBinary(png).mime).toBe("image/png");

    // Active SVG rejected
    const activeSvg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect(() => validateImageBinary(activeSvg, "image/svg+xml")).toThrow(/active SVG rejected/);

    // Fake .jpg with HTML payload rejected
    const fakeJpg = new TextEncoder().encode("<html><body>not an image</body></html>");
    expect(() => validateImageBinary(fakeJpg, "image/jpeg")).toThrow(/magic bytes/);

    // Valid PNG carrying XMP/C2PA <?xml metadata in the first 2 KB is accepted (e.g. GPT-Image / cameras)
    const xmpChunk = new TextEncoder().encode('iTXtXML:com.adobe.xmp<?xml version="1.0"?><x:xmpmeta/>');
    const pngWithXmp = new Uint8Array(png.length + xmpChunk.length);
    pngWithXmp.set(png, 0);
    pngWithXmp.set(xmpChunk, png.length);
    expect(validateImageBinary(pngWithXmp).mime).toBe("image/png");

    // Plain XML/SVG without declaredMime is still rejected as SVG
    const plainSvg = new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(() => validateImageBinary(plainSvg)).toThrow(/SVG uploads are disabled/);

    // Prompt injection & HTML in OFF candidate metadata are sanitized and marked untrusted_data: true
    const search = await searchAssetCandidates({ gtin: "7501031311309", brand: "Pepsi", name: "Pepsi Original 600 ml" });
    const off = search.candidates.find((c) => c.candidate_id === "fix_pepsi_600_off_review")!;
    expect(off.untrusted_data).toBe(true);
    expect(off.alt_text).not.toContain("<script>");
    expect(off.title).not.toContain("<!--");
  });

  test("ASSET-08: revoking an asset removes it from draft and blocks rollback resurrection (409 ASSET_BLOCKED)", async () => {
    const { call, auth, makeMerchant } = setup();
    const m = await makeMerchant("danny", "revoke-rb");

    await call("POST", `/v1/sites/${m.site.id}/offers`, { sku: "PEPSI600", name: "Pepsi 600ml", price_cents: 1800 }, auth(m.u.token));
    const ast = (
      await call(
        "POST",
        `/v1/sites/${m.site.id}/assets`,
        {
          source_kind: "MANUFACTURER_FEED",
          source_url: "https://cdn.merchant-feed.example/pepsi-600.jpg",
          license_code: "COMMERCIAL_FEED_GRANT",
          commercial_use: true,
          match_kind: "EXACT_PRODUCT",
          evidence: { grant_ref: "GRANT-1" },
        },
        auth(m.u.token),
      )
    ).json;
    await call("POST", `/v1/sites/${m.site.id}/assets/${ast.id}/approve`, {}, auth(m.u.token));
    await call("POST", `/v1/sites/${m.site.id}/assets/assign`, { sku: "PEPSI600", asset_id: ast.id }, auth(m.u.token));

    // Publish v1 containing the licensed asset
    const pub1 = (await call("POST", `/v1/sites/${m.site.id}/publish`, {}, auth(m.u.token))).json;
    const v1Id = pub1.published_version_id as string;

    // Revoke asset => clears draft image_url; publish v2 without the revoked asset
    const rev = await call("POST", `/v1/sites/${m.site.id}/assets/${ast.id}/revoke`, { reason: "Distributor grant withdrawn" }, auth(m.u.token));
    expect(rev.status).toBe(201);
    expect(rev.json.rights_decision).toBe("BLOCKED");
    const offerAfter = (await call("GET", `/v1/sites/${m.site.id}/offers/PEPSI600`, undefined, auth(m.u.token))).json;
    expect(offerAfter.image_url).toBe("");

    const pub2 = await call("POST", `/v1/sites/${m.site.id}/publish`, {}, auth(m.u.token));
    expect(pub2.status).toBe(201);

    // Attempt rollback to v1 (which still references the revoked asset URL) => BLOCKED with 409 ASSET_BLOCKED!
    const rb = await call("POST", `/v1/sites/${m.site.id}/rollback`, { version_id: v1Id }, auth(m.u.token));
    expect(rb.status).toBe(409);
    expect(rb.json.error.code).toBe("ASSET_BLOCKED");
  }, 30_000);

  test("buildSemanticPhotoQueries strips filler words and builds concise bilingual fallback cascade", () => {
    const pepsi = buildSemanticPhotoQueries({ brand: "Pepsi", name: "Pepsi soda soft drink bottle" });
    expect(pepsi.length).toBeGreaterThanOrEqual(2);
    expect(pepsi).toContain("Pepsi");
    expect(pepsi).toContain("soda bottle");

    const suadero = buildSemanticPhotoQueries({ name: "Tacos de suadero (orden de 5)" });
    expect(suadero[0]).toBe("Tacos suadero");
    expect(suadero).toContain("mexican tacos");
  });
});
