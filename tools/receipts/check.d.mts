export type ProofKind = "pixel" | "api" | "cli" | "docs";

export interface Proof {
  readonly proofKind: ProofKind | null;
  readonly proofTargets: string[];
}

export interface AuditRow extends Proof {
  readonly section: string;
  readonly capability: string;
  readonly label: string;
  readonly shipped: boolean;
  readonly slug: string;
}

export interface ReceiptValidationOptions {
  readonly repoRoot?: string;
  readonly minor?: string;
  readonly slug?: string;
}

export type LoadedReceipt = {
  readonly slug: string;
  readonly file: string;
  readonly version: string;
} & ({ readonly receipt: unknown } | { readonly parseError: string });

interface CheckedRow {
  readonly capability: string;
  readonly slug: string;
  readonly section: string;
  readonly kind: ProofKind | null;
}

export interface ReceiptReport {
  readonly version: string;
  readonly minor: string;
  readonly shippedRows: number;
  readonly covered: (CheckedRow & { kind: ProofKind; proof: string[] })[];
  readonly missing: (CheckedRow & { reason: string })[];
  readonly regenerate: { slug: string; latest: string; need: string }[];
  readonly invalid: { file: string; problems: string[] }[];
  readonly pass: boolean;
}

export function capabilitySlug(capability: string): string;
export function minorOf(version: string): string;
export function parseAuditRows(markdown: string): AuditRow[];
export function parseProof(cell?: string | null): Proof;
/** Accepts untrusted JSON and returns each schema, identity or file error. */
export function validateReceipt(receipt: unknown, options?: ReceiptValidationOptions): string[];
export function loadReceipts(receiptsDir: string): LoadedReceipt[];
export function checkReceipts(options?: {
  readonly repoRoot?: string;
  readonly audit?: string;
  readonly receipts?: string;
  readonly version?: string;
}): ReceiptReport;
