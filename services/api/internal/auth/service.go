package auth

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

var (
	ErrEmailTaken         = errors.New("email sudah terdaftar")
	ErrInvalidCredentials = errors.New("email atau kata sandi salah")
)

type UserRecord struct {
	ID              string `json:"id"`
	Email           string `json:"email"`
	FullName        string `json:"fullName"`
	Role            string `json:"role"`
	PreferredRegion string `json:"preferredRegion"`
	Plan            string `json:"plan"`
}

type Service struct {
	pool *pgxpool.Pool
}

func NewService(pool *pgxpool.Pool) *Service {
	return &Service{pool: pool}
}

func (s *Service) Register(ctx context.Context, email, password, fullName string) (UserRecord, error) {
	email = strings.TrimSpace(strings.ToLower(email))
	fullName = strings.TrimSpace(fullName)

	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return UserRecord{}, fmt.Errorf("hash password: %w", err)
	}

	const q = `
		INSERT INTO users (email, password_hash, full_name, role, preferred_region)
		VALUES ($1, $2, $3, 'member', 'ap-southeast')
		RETURNING id::text, email, full_name, role, preferred_region
	`

	var u UserRecord
	err = s.pool.QueryRow(ctx, q, email, string(hash), fullName).Scan(
		&u.ID, &u.Email, &u.FullName, &u.Role, &u.PreferredRegion,
	)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return UserRecord{}, ErrEmailTaken
		}
		return UserRecord{}, fmt.Errorf("insert user: %w", err)
	}
	u.Plan = "free"
	return u, nil
}

func (s *Service) Login(ctx context.Context, email, password string) (UserRecord, error) {
	email = strings.TrimSpace(strings.ToLower(email))

	const q = `
		SELECT
			u.id::text,
			u.email,
			u.full_name,
			u.role,
			u.preferred_region,
			COALESCE(u.password_hash, ''),
			COALESCE(
				(SELECT sub.plan FROM subscriptions sub
				 WHERE sub.user_id = u.id AND sub.status IN ('active', 'trialing')
				 ORDER BY sub.current_period_end DESC LIMIT 1),
				'free'
			) AS active_plan
		FROM users u
		WHERE u.email = $1 AND u.is_active = TRUE
	`

	var u UserRecord
	var hash string
	err := s.pool.QueryRow(ctx, q, email).Scan(
		&u.ID, &u.Email, &u.FullName, &u.Role, &u.PreferredRegion, &hash, &u.Plan,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return UserRecord{}, ErrInvalidCredentials
		}
		return UserRecord{}, fmt.Errorf("query user login: %w", err)
	}

	if hash == "" || bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) != nil {
		return UserRecord{}, ErrInvalidCredentials
	}
	return u, nil
}
