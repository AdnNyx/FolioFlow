package jobs

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/pdf-saas/api/internal/entitlement"
)

var (
	ErrNotFound      = errors.New("job tidak ditemukan")
	ErrToolForbidden = errors.New("alat tidak tersedia pada paket aktif")
	ErrFileTooLarge  = errors.New("ukuran file melebihi batas paket")
)

type Job struct {
	ID             string     `json:"id"`
	IdempotencyKey string     `json:"idempotencyKey"`
	Tool           string     `json:"tool"`
	ExecutionTier  string     `json:"executionTier"`
	Status         string     `json:"status"`
	Region         string     `json:"region"`
	InputObjectKey string     `json:"inputObjectKey"`
	InputSizeBytes int64      `json:"inputSizeBytes"`
	ErrorCode      *string    `json:"errorCode"`
	ErrorMessage   *string    `json:"errorMessage"`
	ExpiresAt      time.Time  `json:"expiresAt"`
	CreatedAt      time.Time  `json:"createdAt"`
	CompletedAt    *time.Time `json:"completedAt"`
}

type CreateInput struct {
	IdempotencyKey string
	UserID         string
	Plan           entitlement.PlanTier
	Tool           string
	Region         string
	InputObjectKey string
	InputSizeBytes int64
}

func ResolveExecutionTier(tool string) string {
	switch tool {
	case "merge_pdf", "split_pdf", "rotate_pdf", "organize_pdf",
		"jpg_to_pdf", "watermark_pdf", "edit_pdf", "protect_pdf", "unlock_pdf":
		return "client_wasm"
	case "word_to_pdf", "ppt_to_pdf", "excel_to_pdf",
		"pdf_to_word", "pdf_to_ppt", "pdf_to_excel":
		return "heavy_queue"
	default:
		return "fast_queue"
	}
}

func IsValidRegion(region string) bool {
	return region == "ap-southeast" || region == "eu-central" || region == "us-east"
}

type Service struct {
	pool     *pgxpool.Pool
	entRepo  *entitlement.Repository
}

func NewService(pool *pgxpool.Pool, entRepo *entitlement.Repository) *Service {
	return &Service{pool: pool, entRepo: entRepo}
}

func (s *Service) Create(ctx context.Context, in CreateInput) (Job, bool, error) {
	// 1. Cek idempotency key terlebih dahulu
	existing, err := s.getByIdempotencyKey(ctx, in.IdempotencyKey, in.UserID)
	if err == nil {
		return existing, true, nil
	}
	if !errors.Is(err, ErrNotFound) {
		return Job{}, false, err
	}

	// 2. Validasi entitlement dari tabel PostgreSQL
	policy, err := s.entRepo.GetByPlan(ctx, in.Plan)
	if err != nil {
		return Job{}, false, err
	}
	if !slices.Contains(policy.AllowedTools, in.Tool) {
		return Job{}, false, ErrToolForbidden
	}
	maxBytes := int64(policy.MaxFileSizeMB) * 1024 * 1024
	if in.InputSizeBytes > maxBytes {
		return Job{}, false, ErrFileTooLarge
	}

	tier := ResolveExecutionTier(in.Tool)
	expiresAt := time.Now().UTC().Add(2 * time.Hour)

	const q = `
		INSERT INTO jobs (
			idempotency_key, user_id, tool, execution_tier, status,
			region, input_object_key, input_size_bytes, expires_at
		) VALUES ($1, $2, $3, $4, 'queued', $5, $6, $7, $8)
		RETURNING
			id::text, idempotency_key, tool, execution_tier, status,
			region, input_object_key, input_size_bytes, error_code,
			error_message, expires_at, created_at, completed_at
	`

	var j Job
	err = s.pool.QueryRow(ctx, q,
		in.IdempotencyKey, in.UserID, in.Tool, tier, in.Region,
		in.InputObjectKey, in.InputSizeBytes, expiresAt,
	).Scan(
		&j.ID, &j.IdempotencyKey, &j.Tool, &j.ExecutionTier, &j.Status,
		&j.Region, &j.InputObjectKey, &j.InputSizeBytes, &j.ErrorCode,
		&j.ErrorMessage, &j.ExpiresAt, &j.CreatedAt, &j.CompletedAt,
	)
	if err != nil {
		return Job{}, false, fmt.Errorf("insert job: %w", err)
	}
	return j, false, nil
}

func (s *Service) GetByID(ctx context.Context, jobID, userID string) (Job, error) {
	const q = `
		SELECT
			id::text, idempotency_key, tool, execution_tier, status,
			region, COALESCE(input_object_key, ''), input_size_bytes, error_code,
			error_message, expires_at, created_at, completed_at
		FROM jobs
		WHERE id = $1 AND user_id = $2
	`
	var j Job
	err := s.pool.QueryRow(ctx, q, jobID, userID).Scan(
		&j.ID, &j.IdempotencyKey, &j.Tool, &j.ExecutionTier, &j.Status,
		&j.Region, &j.InputObjectKey, &j.InputSizeBytes, &j.ErrorCode,
		&j.ErrorMessage, &j.ExpiresAt, &j.CreatedAt, &j.CompletedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Job{}, ErrNotFound
		}
		return Job{}, fmt.Errorf("query job: %w", err)
	}
	return j, nil
}

func (s *Service) getByIdempotencyKey(ctx context.Context, key, userID string) (Job, error) {
	const q = `
		SELECT
			id::text, idempotency_key, tool, execution_tier, status,
			region, COALESCE(input_object_key, ''), input_size_bytes, error_code,
			error_message, expires_at, created_at, completed_at
		FROM jobs
		WHERE idempotency_key = $1 AND user_id = $2
	`
	var j Job
	err := s.pool.QueryRow(ctx, q, key, userID).Scan(
		&j.ID, &j.IdempotencyKey, &j.Tool, &j.ExecutionTier, &j.Status,
		&j.Region, &j.InputObjectKey, &j.InputSizeBytes, &j.ErrorCode,
		&j.ErrorMessage, &j.ExpiresAt, &j.CreatedAt, &j.CompletedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Job{}, ErrNotFound
		}
		return Job{}, fmt.Errorf("query job by idempotency key: %w", err)
	}
	return j, nil
}
