import type { Category, Subcategory } from "./taxonomy.js";

export interface WizardOption {
  id: string;
  label: string;
}

export const CUSTOMER_OPTIONS: Array<WizardOption & { match: RegExp }>;
export function parseCustomers(text: string): string[];
export function spokenConfirmation(text: string): "yes" | "no" | null;

export interface WizardQuestion {
  id: string;
  title: string;
  help: string;
  kind: "what" | "slogan" | "name" | "zone" | "customers" | "payments" | "multi";
  magic?: string;
  options?: WizardOption[];
  required: boolean;
}

export interface WizardEntry {
  again: string;
}

export interface Zone {
  cp: string; // cinco dígitos, con ceros iniciales; "" si se eligió por estado/municipio
  municipio: string;
  estado: string;
}

export interface WizardAnswers {
  what?: string;
  sloganText?: string;
  sloganSource?: "" | "user" | "codia";
  name?: string;
  // Legado (borradores antiguos): se conservan, no se reasignan.
  place?: string;
  delivery?: string;
  customers?: string[];
  focus?: string;
  // Actuales.
  zone?: Zone | null;
  customersText?: string;
  customersDesired?: boolean;
  payments?: string[];
  goals?: string[];
  goalsNote?: string;
}

export interface CategoryOverride {
  categoryId: string;
  subcategoryId?: string | null;
}

export interface QueueDecision {
  categoryId?: string | null;
  subcategoryId?: string | null;
  new_label?: string | null;
}

export interface GiroClassification {
  exact: boolean;
  category: Category;
  subcategory: Subcategory | null;
}

export interface ProposalSummaryRow {
  k: string;
  v?: string;
  lines?: string[];
  note?: string;
  help?: string;
  pending?: boolean;
  entregaLocal?: string;
  payoutNote?: string;
}

export interface ProposalDraft {
  presetId: string;
  name: string;
  tagline: string;
  about: string;
  theme: string;
  accent: string;
  buttonSize: string;
  promoBanner: string;
  logo_url: string;
  cover_url: string;
  contact: { whatsapp: string; address: string; hours: string; email: string };
  faq: Array<{ q: string; a: string }>;
  products: Array<{
    name: string;
    price_cents: number;
    category: string;
    description: string;
    variants: Array<{ label: string; options: string[] }>;
    shippable: boolean;
    active?: boolean;
  }>;
}

export interface Proposal {
  draft: ProposalDraft;
  summary: ProposalSummaryRow[];
  category: Category | null;
  subcategory: Subcategory | null;
  suggestion: { categoryId: string; subcategoryId: string | null; label: string; exact: boolean } | null;
  ideas: { template: string; products: string[] } | null;
}

export declare const WIZARD_ENTRY: WizardEntry;
export declare const WIZARD_QUESTIONS: WizardQuestion[];
export declare const PROPOSAL_TITLE: string;
export declare const PROPOSAL_NOTE: string;
export declare const CREATE_CTA: string;
export declare const CREATE_ACCOUNT_CTA: string;
export declare const RETRY_CTA: string;
export declare const CREATE_ERROR: string;
export declare const CREATED_TEXT: string;
export declare const EDIT_CTA: string;
export declare const EDIT_PROFILE_CTA: string;
export declare const EDIT_PRODUCTS_CTA: string;
export declare const EDIT_CHARGES_CTA: string;
export declare const CONTACT_HELP: string;
export declare const CONTACT_ERROR: string;
export declare const TRANSCRIBE_NOTE: string;
export declare const PROHIBITED_REPLY: string;
export declare const MIN_CHARS_REPLY: string;
export declare const SUGGESTION_TAG: string;
export declare const PENDING_CLASSIFICATION: string;
export declare const SUGGEST_CHIPS_TITLE: string;
export declare const CP_CONFIRM_HELP: string;
export declare const LOCAL_DELIVERY_NOTE: string;
export declare const PEY_COBROS_TITLE: string;
export declare const PEY_COBROS_HELP: string;
export declare const PAYOUT_PENDING_NOTE: string;
export declare const UNIFORM_THEME: string;
export declare const UNIFORM_ACCENT: string;
export declare const UNIFORM_TAGLINE: string;
export declare const DESIRED_QUESTION: string;
export declare const CHANNEL_PREFIX: string;

export declare function norm(value: unknown): string;
export declare function stripLeadingArticle(text: string): string;
export declare function whatEcho(text: string): string;
export declare function sloganEcho(text: string): string;
export declare function zoneEchoCp(cp: string, municipio: string, estado: string): string;
export declare function zoneEchoAlt(municipio: string, estado: string): string;
export declare function customersEcho(text: string, desired?: boolean): string;
export declare function channelOnly(text: string): string | null;
export declare function notSelling(text: string): boolean;
export declare function needsHelp(text: string): boolean;
export declare function customerExamples(what: string): string[];
export declare function parsePayments(text: string): string[] | null;
export declare function parseGoals(text: string): string[];
export declare function paymentsEcho(ids: string[]): string;
export declare function parseCp(text: string): string | null;
export declare function isValidCp(cp: string): boolean;
export declare function validEmail(value: string): boolean;
export declare function phoneDigits(value: string): string;
export declare function validPhoneMx(value: string): boolean;
export declare function zoneDisplay(zone: Zone | null | undefined): string;
export declare function classifyGiro(text: string): GiroClassification | null;
export declare function classificationLabel(resolved: GiroClassification | { category: Category; subcategory: Subcategory | null } | null): string;
export declare function nameProposals(answers: WizardAnswers): string[];
export declare function sloganProposal(what: string): string;
export declare function buildProposal(answers: WizardAnswers, override?: CategoryOverride | null, queueDecision?: QueueDecision | null): Proposal;

export declare const LEGACY_QUESTION_IDS: string[];
export declare function newAnswers(): Required<Omit<WizardAnswers, "zone">> & { zone: Zone | null };
export declare function migrateQIndex(oldIndex: number): number;
export declare function migrateAnswers(raw: unknown): Required<Omit<WizardAnswers, "zone">> & { zone: Zone | null };
export declare function readyForSummary(answers: WizardAnswers): boolean;
export declare function validateQuestion(q: WizardQuestion, answers: WizardAnswers, resolvedWhat: CategoryOverride | null, showChoices: boolean): { ok: boolean; error?: string };
export declare function questionSpeech(q: WizardQuestion, answers?: WizardAnswers): string;

export interface CreateAccount { handle: string; name: string; token: string; providerId: string }
export interface CreateAttempt {
  v: 1; id: string;
  user: { handle: string; name: string; token: string } | null;
  account: CreateAccount | null;
  slug: string | null; siteId: string | null; productsKey: string | null; patched: boolean; giroRequested: boolean;
}
export interface CreateDeps {
  api(method: string, path: string, body: unknown, token: string, idempotencyKey?: string): Promise<any>;
  save(attempt: CreateAttempt): void;
  existingAccount: CreateAccount | null;
  signup: boolean;
  createUser(): Promise<{ handle: string; name: string; token: string }>;
  provider: { display_name: string; kind: string; capabilities: string[] };
  makeSlug(): string;
  spec: Record<string, unknown>;
  products: unknown[];
  patch?(siteId: string, token: string): Promise<void>;
  giroRequest?: { giro: string };
}
export declare function shortHash(value: unknown): string;
export declare function newCreateAttempt(id: string): CreateAttempt;
export declare function runCreateAttempt(attempt: CreateAttempt, deps: CreateDeps): Promise<{ siteId: string | null; slug: string | null; account: CreateAccount | null }>;
