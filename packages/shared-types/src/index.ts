export type PlanTier = "free" | "premium" | "business";

export type PdfTool =
  | "merge_pdf"
  | "split_pdf"
  | "rotate_pdf"
  | "organize_pdf"
  | "jpg_to_pdf"
  | "watermark_pdf"
  | "edit_pdf"
  | "protect_pdf"
  | "unlock_pdf"
  | "compress_pdf"
  | "pdf_to_jpg"
  | "pdf_to_pdfa"
  | "html_to_pdf"
  | "sign_pdf"
  | "word_to_pdf"
  | "ppt_to_pdf"
  | "excel_to_pdf"
  | "pdf_to_word"
  | "pdf_to_ppt"
  | "pdf_to_excel";

export interface EntitlementPolicy {
  plan: PlanTier;
  maxFileSizeMB: number;
  maxDailyDocs: number | null; // null = FUP-based unlimited
  maxBatchFiles: number;
  maxConcurrentJobs: number;
  allowWorkflows: boolean;
  allowRegionSelection: boolean;
  allowAdFree: boolean;
  allowSSO: boolean;
}

export interface WorkflowStep {
  id: string;
  tool: PdfTool;
  needs?: string[];
  params?: Record<string, unknown>;
}

export interface WorkflowDefinition {
  name: string;
  region: "ap-southeast" | "eu-central" | "us-east";
  steps: WorkflowStep[];
}
