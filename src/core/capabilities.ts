import type { HostingProvider } from "../commerce/hosting";
import type { PaymentsConfig } from "../payments/payments";
import { loadTemplateRegistry } from "../commerce/templates";
import { DOCUMENT_SCHEMA } from "../commerce/document";
import { FRAMEWORK_REGISTRY, type BuildMode } from "../commerce/design_engine";
import { ComponentRegistry } from "../framework/components";

export type CapabilityState = "available" | "demo" | "live" | "unavailable";

export interface DeploymentCapabilities {
  schema: "isymarket.capabilities/v1";
  payments: {
    provider: "pey";
    mode: PaymentsConfig["mode"];
    status: "unavailable" | "demo" | "live";
    methods: {
      codi_qr: CapabilityState;
      codi_pn: CapabilityState;
      payment_link: CapabilityState;
    };
    unsupported_gateways: readonly string[];
    notes: string;
  };
  hosting: {
    provider: string;
    status: "available" | "demo";
    custom_domains: "unavailable";
    free_subdomain_isymarket_mx: "unavailable";
    public_url_configured: boolean;
  };
  storefront: {
    multi_item_cart: "available";
    product_variants_selector: "available";
    shipping_and_delivery: "available";
    custom_palette: "available";
    scroll_animations: "available";
    server_side_pricing_mxn: "available";
    human_only_publish: true;
    logo_upload: "available";
  };
  catalog_and_assets: {
    licensed_asset_search: "available";
    rights_gate_enforced: true;
    chat_file_attachments: "available";
    asset_roles_supported: readonly string[];
    accounting_ledger_summary: "available";
  };
  template_library: {
    status: "available";
    schema: "isymarket.template-catalog/v1";
    published_templates: number;
    reserved_slots: number;
    technical_fixtures: number;
    draft_only_apply: true;
    preserves_commercial_data: true;
    discovery_tools: readonly string[];
  };
  visual_document_engine: {
    status: "available";
    schema: typeof DOCUMENT_SCHEMA;
    shared_human_agent_ops: readonly string[];
    undo_redo: "available";
    optimistic_concurrency: true;
    iframe_selection_bridge: "postMessage_nonce_sandboxed";
    not_yet_implemented: readonly string[];
  };
  framework: {
    version: string;
    profiles: readonly BuildMode[];
    registered_components: number;
    component_ids: readonly string[];
    commerce_mcp_endpoint: "/mcp/commerce";
    public_quote_endpoint: true;
    external_template_css: true;
  };
}

/**
 * Server-owned truth registry computed strictly from effective runtime config (zero secrets).
 * Both the Studio UI and the agent model consult this so unavailable gateways/domains/features
 * are never hallucinated.
 */
export function buildDeploymentCapabilities(opts: {
  payments: PaymentsConfig;
  hosting: HostingProvider;
  publicUrl?: string | null;
}): DeploymentCapabilities {
  const mode = opts.payments.mode;
  const payStatus = mode === "live" ? "live" : mode === "fixture" ? "demo" : "unavailable";
  const hasPublicHttps = Boolean(opts.publicUrl && (mode !== "live" || opts.publicUrl.startsWith("https://")));
  const methodState: CapabilityState = mode === "live" ? "live" : mode === "fixture" ? "demo" : "unavailable";
  const linkState: CapabilityState = mode === "off" ? "unavailable" : hasPublicHttps ? methodState : "unavailable";
  const tplCounts = loadTemplateRegistry().counts;

  return {
    schema: "isymarket.capabilities/v1",
    payments: {
      provider: "pey",
      mode,
      status: payStatus,
      methods: {
        codi_qr: methodState,
        codi_pn: methodState,
        payment_link: linkState,
      },
      unsupported_gateways: ["Stripe", "PayPal", "Mercado Pago", "Conekta", "Clip"],
      notes:
        mode === "live"
          ? "Cobros reales mediante pey (CoDi y Payment Link). Los pagos van directo a la cuenta verificada del comercio; ISyMarket no retiene fondos."
          : mode === "fixture"
            ? "Modo demostración (pey fixture): puedes probar el carrito, QR y recibos de prueba sin mover dinero real. Para cobrar de verdad se requiere cuenta pey activa."
            : "Los cobros están desactivados en este servidor.",
    },
    hosting: {
      provider: opts.hosting.name,
      status: opts.hosting.mock ? "demo" : "available",
      custom_domains: "unavailable",
      free_subdomain_isymarket_mx: "unavailable",
      public_url_configured: Boolean(opts.publicUrl),
    },
    storefront: {
      multi_item_cart: "available",
      product_variants_selector: "available",
      shipping_and_delivery: "available",
      custom_palette: "available",
      scroll_animations: "available",
      server_side_pricing_mxn: "available",
      human_only_publish: true,
      logo_upload: "available",
    },
    catalog_and_assets: {
      licensed_asset_search: "available",
      rights_gate_enforced: true,
      chat_file_attachments: "available",
      asset_roles_supported: ["hero", "lifestyle", "logo", "product", "decorative", "placeholder"],
      accounting_ledger_summary: "available",
    },
    template_library: {
      status: "available",
      schema: "isymarket.template-catalog/v1",
      published_templates: tplCounts.published,
      reserved_slots: tplCounts.reserved,
      technical_fixtures: tplCounts.technical_fixtures,
      draft_only_apply: true,
      preserves_commercial_data: true,
      discovery_tools: ["site_search_web_templates", "site_list_templates", "site_get_template", "site_preview_template", "site_apply_template"],
    },
    visual_document_engine: {
      status: "available",
      schema: DOCUMENT_SCHEMA,
      shared_human_agent_ops: [
        "node.insert",
        "node.remove",
        "node.duplicate",
        "node.move",
        "node.resize",
        "node.set_text",
        "node.set_style",
        "node.set_asset",
        "node.set_hidden",
        "node.set_custom_html",
        "layout.set_breakpoint",
        "tokens.set",
        "design.set",
        "framework.set",
      ],
      undo_redo: "available",
      optimistic_concurrency: true,
      iframe_selection_bridge: "postMessage_nonce_sandboxed",
      not_yet_implemented: ["drag_and_drop_canvas_reparenting", "freeform_vector_drawing"],
    },
    framework: {
      version: "0.2.0",
      profiles: Object.keys(FRAMEWORK_REGISTRY) as BuildMode[],
      registered_components: ComponentRegistry.list().length,
      component_ids: ComponentRegistry.list().map((c) => c.id),
      commerce_mcp_endpoint: "/mcp/commerce",
      public_quote_endpoint: true,
      external_template_css: true,
    },
  };
}
