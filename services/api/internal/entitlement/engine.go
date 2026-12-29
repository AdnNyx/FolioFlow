package entitlement

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type PlanTier string

const (
	PlanFree     PlanTier = "free"
	PlanPremium  PlanTier = "premium"
	PlanBusiness PlanTier = "business"
)

var ErrNotFound = errors.New("entitlement plan tidak ditemukan")

func IsValidPlan(plan PlanTier) bool {
	return plan == PlanFree || plan == PlanPremium || plan == PlanBusiness
}

type Policy struct {
	Plan                 PlanTier `json:"plan"`
	MaxFileSizeMB        int      `json:"maxFileSizeMB"`
	MaxDailyDocs         *int     `json:"maxDailyDocs"` // nil = FUP-based unlimited
	MaxBatchFiles        int      `json:"maxBatchFiles"`
	MaxConcurrentJobs    int      `json:"maxConcurrentJobs"`
	AllowWorkflows       bool     `json:"allowWorkflows"`
	AllowRegionSelection bool     `json:"allowRegionSelection"`
	AllowAdFree          bool     `json:"allowAdFree"`
	AllowSSO             bool     `json:"allowSSO"`
	AllowedTools         []string `json:"allowedTools"`
}

func intPtr(v int) *int { return &v }

// DefaultPolicy digunakan sebagai referensi seed / fallback bila DATABASE_URL tidak disetel.
func DefaultPolicy(plan PlanTier) Policy {
	switch plan {
	case PlanPremium:
		return Policy{
			Plan:                 PlanPremium,
			MaxFileSizeMB:        200,
			MaxDailyDocs:         nil,
			MaxBatchFiles:        20,
			MaxConcurrentJobs:    3,
			AllowWorkflows:       true,
			AllowRegionSelection: true,
			AllowAdFree:          true,
			AllowSSO:             false,
			AllowedTools: []string{
				"merge_pdf", "split_pdf", "compress_pdf", "pdf_to_word", "pdf_to_ppt",
				"pdf_to_excel", "word_to_pdf", "ppt_to_pdf", "excel_to_pdf", "edit_pdf",
				"pdf_to_jpg", "jpg_to_pdf", "sign_pdf", "watermark_pdf", "rotate_pdf",
				"html_to_pdf", "unlock_pdf", "protect_pdf", "organize_pdf", "pdf_to_pdfa",
			},
		}
	case PlanBusiness:
		return Policy{
			Plan:                 PlanBusiness,
			MaxFileSizeMB:        500,
			MaxDailyDocs:         nil,
			MaxBatchFiles:        100,
			MaxConcurrentJobs:    15,
			AllowWorkflows:       true,
			AllowRegionSelection: true,
			AllowAdFree:          true,
			AllowSSO:             true,
			AllowedTools: []string{
				"merge_pdf", "split_pdf", "compress_pdf", "pdf_to_word", "pdf_to_ppt",
				"pdf_to_excel", "word_to_pdf", "ppt_to_pdf", "excel_to_pdf", "edit_pdf",
				"pdf_to_jpg", "jpg_to_pdf", "sign_pdf", "watermark_pdf", "rotate_pdf",
				"html_to_pdf", "unlock_pdf", "protect_pdf", "organize_pdf", "pdf_to_pdfa",
			},
		}
	default:
		return Policy{
			Plan:                 PlanFree,
			MaxFileSizeMB:        25,
			MaxDailyDocs:         intPtr(5),
			MaxBatchFiles:        2,
			MaxConcurrentJobs:    1,
			AllowWorkflows:       false,
			AllowRegionSelection: false,
			AllowAdFree:          false,
			AllowSSO:             false,
			AllowedTools: []string{
				"merge_pdf", "split_pdf", "compress_pdf", "rotate_pdf",
				"organize_pdf", "jpg_to_pdf", "pdf_to_jpg",
			},
		}
	}
}

type Repository struct {
	pool *pgxpool.Pool
}

func NewRepository(pool *pgxpool.Pool) *Repository {
	return &Repository{pool: pool}
}

func (r *Repository) GetByPlan(ctx context.Context, plan PlanTier) (Policy, error) {
	const query = `
		SELECT
			plan,
			max_file_size_mb,
			max_daily_docs,
			max_batch_files,
			max_concurrent_jobs,
			allow_workflows,
			allow_region_selection,
			allow_ad_free,
			allow_sso,
			allowed_tools
		FROM entitlements
		WHERE plan = $1
	`

	var p Policy
	var toolsRaw []byte
	err := r.pool.QueryRow(ctx, query, string(plan)).Scan(
		&p.Plan,
		&p.MaxFileSizeMB,
		&p.MaxDailyDocs,
		&p.MaxBatchFiles,
		&p.MaxConcurrentJobs,
		&p.AllowWorkflows,
		&p.AllowRegionSelection,
		&p.AllowAdFree,
		&p.AllowSSO,
		&toolsRaw,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Policy{}, ErrNotFound
		}
		return Policy{}, fmt.Errorf("query entitlement %q: %w", plan, err)
	}

	if err := json.Unmarshal(toolsRaw, &p.AllowedTools); err != nil {
		return Policy{}, fmt.Errorf("decode allowed_tools for %q: %w", plan, err)
	}
	return p, nil
}

func (r *Repository) ListAll(ctx context.Context) ([]Policy, error) {
	const query = `
		SELECT
			plan,
			max_file_size_mb,
			max_daily_docs,
			max_batch_files,
			max_concurrent_jobs,
			allow_workflows,
			allow_region_selection,
			allow_ad_free,
			allow_sso,
			allowed_tools
		FROM entitlements
		ORDER BY max_file_size_mb ASC
	`

	rows, err := r.pool.Query(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("list entitlements: %w", err)
	}
	defer rows.Close()

	var result []Policy
	for rows.Next() {
		var p Policy
		var toolsRaw []byte
		if err := rows.Scan(
			&p.Plan,
			&p.MaxFileSizeMB,
			&p.MaxDailyDocs,
			&p.MaxBatchFiles,
			&p.MaxConcurrentJobs,
			&p.AllowWorkflows,
			&p.AllowRegionSelection,
			&p.AllowAdFree,
			&p.AllowSSO,
			&toolsRaw,
		); err != nil {
			return nil, fmt.Errorf("scan entitlement row: %w", err)
		}
		if err := json.Unmarshal(toolsRaw, &p.AllowedTools); err != nil {
			return nil, fmt.Errorf("decode allowed_tools for %q: %w", p.Plan, err)
		}
		result = append(result, p)
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate entitlements: %w", err)
	}
	return result, nil
}
