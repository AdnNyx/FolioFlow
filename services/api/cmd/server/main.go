package main

import (
	"context"
	"errors"
	"log"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/cors"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/pdf-saas/api/internal/auth"
	"github.com/pdf-saas/api/internal/config"
	"github.com/pdf-saas/api/internal/entitlement"
	"github.com/pdf-saas/api/internal/jobs"
)

func main() {
	cfg := config.Load()
	if cfg.JWTIsDev {
		log.Println("PERINGATAN: JWT_SECRET kosong, memakai secret sementara untuk development lokal.")
	}

	var (
		pool     *pgxpool.Pool
		entRepo  *entitlement.Repository
		authSvc  *auth.Service
		jobSvc   *jobs.Service
		dbStatus = "disabled"
	)

	if cfg.DatabaseURL != "" {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()

		p, err := pgxpool.New(ctx, cfg.DatabaseURL)
		if err != nil {
			log.Fatalf("gagal membuat pool PostgreSQL: %v", err)
		}
		if err := p.Ping(ctx); err != nil {
			log.Fatalf("gagal ping PostgreSQL: %v", err)
		}

		pool = p
		entRepo = entitlement.NewRepository(pool)
		authSvc = auth.NewService(pool)
		jobSvc = jobs.NewService(pool, entRepo)
		dbStatus = "connected"
		defer pool.Close()
		log.Println("PostgreSQL terhubung (pgxpool siap).")
	} else {
		log.Println("PERINGATAN: DATABASE_URL kosong, endpoint auth & jobs memerlukan PostgreSQL.")
	}

	app := fiber.New(fiber.Config{
		AppName: "PDF SaaS Control Plane v0.2",
	})
	app.Use(cors.New())

	app.Get("/health", func(c *fiber.Ctx) error {
		return c.JSON(fiber.Map{
			"status":  "ok",
			"service": "control-plane",
			"db":      dbStatus,
		})
	})

	v1 := app.Group("/api/v1")

	// Public: Entitlements
	v1.Get("/entitlements", func(c *fiber.Ctx) error {
		if entRepo == nil {
			return c.JSON([]entitlement.Policy{
				entitlement.DefaultPolicy(entitlement.PlanFree),
				entitlement.DefaultPolicy(entitlement.PlanPremium),
				entitlement.DefaultPolicy(entitlement.PlanBusiness),
			})
		}
		ctx, cancel := context.WithTimeout(c.Context(), 3*time.Second)
		defer cancel()

		policies, err := entRepo.ListAll(ctx)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"code":    "DB_ERROR",
				"message": "Gagal membaca daftar entitlement.",
			})
		}
		return c.JSON(policies)
	})

	v1.Get("/entitlements/:plan", func(c *fiber.Ctx) error {
		plan := entitlement.PlanTier(c.Params("plan"))
		if !entitlement.IsValidPlan(plan) {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"code":    "INVALID_PLAN",
				"message": "Plan harus bernilai free, premium, atau business.",
			})
		}
		if entRepo == nil {
			return c.JSON(entitlement.DefaultPolicy(plan))
		}
		ctx, cancel := context.WithTimeout(c.Context(), 3*time.Second)
		defer cancel()

		policy, err := entRepo.GetByPlan(ctx, plan)
		if err != nil {
			if errors.Is(err, entitlement.ErrNotFound) {
				return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
					"code":    "NOT_FOUND",
					"message": "Entitlement plan tidak ditemukan.",
				})
			}
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"code":    "DB_ERROR",
				"message": "Gagal membaca entitlement.",
			})
		}
		return c.JSON(policy)
	})

	// Public: Auth (Register / Login)
	v1.Post("/auth/register", func(c *fiber.Ctx) error {
		if authSvc == nil {
			return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{
				"code":    "DB_UNAVAILABLE",
				"message": "PostgreSQL diperlukan untuk registrasi.",
			})
		}
		var req struct {
			Email    string `json:"email"`
			Password string `json:"password"`
			FullName string `json:"fullName"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"code":    "INVALID_BODY",
				"message": "Payload JSON tidak valid.",
			})
		}
		if !strings.Contains(req.Email, "@") || len(req.Password) < 8 || strings.TrimSpace(req.FullName) == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"code":    "VALIDATION_ERROR",
				"message": "Email valid, nama lengkap, dan kata sandi minimal 8 karakter wajib diisi.",
			})
		}

		ctx, cancel := context.WithTimeout(c.Context(), 5*time.Second)
		defer cancel()

		user, err := authSvc.Register(ctx, req.Email, req.Password, req.FullName)
		if err != nil {
			if errors.Is(err, auth.ErrEmailTaken) {
				return c.Status(fiber.StatusConflict).JSON(fiber.Map{
					"code":    "EMAIL_TAKEN",
					"message": "Email sudah terdaftar.",
				})
			}
			log.Printf("error Register: %v", err)
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"code":    "DB_ERROR",
				"message": "Gagal mendaftarkan pengguna.",
			})
		}

		token, err := auth.GenerateToken(cfg.JWTSecret, user.ID, user.Email, user.Plan, user.Role, 24*time.Hour)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"code":    "TOKEN_ERROR",
				"message": "Gagal membuat token akses.",
			})
		}

		return c.Status(fiber.StatusCreated).JSON(fiber.Map{
			"token": token,
			"user":  user,
		})
	})

	v1.Post("/auth/login", func(c *fiber.Ctx) error {
		if authSvc == nil {
			return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{
				"code":    "DB_UNAVAILABLE",
				"message": "PostgreSQL diperlukan untuk login.",
			})
		}
		var req struct {
			Email    string `json:"email"`
			Password string `json:"password"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"code":    "INVALID_BODY",
				"message": "Payload JSON tidak valid.",
			})
		}

		ctx, cancel := context.WithTimeout(c.Context(), 5*time.Second)
		defer cancel()

		user, err := authSvc.Login(ctx, req.Email, req.Password)
		if err != nil {
			if errors.Is(err, auth.ErrInvalidCredentials) {
				return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
					"code":    "INVALID_CREDENTIALS",
					"message": "Email atau kata sandi salah.",
				})
			}
			log.Printf("error Login: %v", err)
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"code":    "DB_ERROR",
				"message": "Gagal memproses login.",
			})
		}

		token, err := auth.GenerateToken(cfg.JWTSecret, user.ID, user.Email, user.Plan, user.Role, 24*time.Hour)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"code":    "TOKEN_ERROR",
				"message": "Gagal membuat token akses.",
			})
		}

		return c.JSON(fiber.Map{
			"token": token,
			"user":  user,
		})
	})

	// Protected routes (JWT required)
	protected := v1.Group("", auth.RequireAuth(cfg.JWTSecret))

	protected.Get("/me/entitlements", func(c *fiber.Ctx) error {
		plan := entitlement.PlanTier(c.Locals("plan").(string))
		if entRepo == nil {
			return c.JSON(entitlement.DefaultPolicy(plan))
		}
		ctx, cancel := context.WithTimeout(c.Context(), 3*time.Second)
		defer cancel()

		policy, err := entRepo.GetByPlan(ctx, plan)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"code":    "DB_ERROR",
				"message": "Gagal membaca entitlement pengguna.",
			})
		}
		return c.JSON(policy)
	})

	protected.Post("/jobs", func(c *fiber.Ctx) error {
		if jobSvc == nil {
			return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{
				"code":    "DB_UNAVAILABLE",
				"message": "PostgreSQL diperlukan untuk membuat job.",
			})
		}
		idemKey := strings.TrimSpace(c.Get("Idempotency-Key"))
		if idemKey == "" || len(idemKey) > 128 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"code":    "MISSING_IDEMPOTENCY_KEY",
				"message": "Header Idempotency-Key (1-128 karakter) wajib diisi.",
			})
		}

		var req struct {
			Tool           string `json:"tool"`
			Region         string `json:"region"`
			InputObjectKey string `json:"inputObjectKey"`
			InputSizeBytes int64  `json:"inputSizeBytes"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"code":    "INVALID_BODY",
				"message": "Payload JSON tidak valid.",
			})
		}
		if req.Tool == "" || !jobs.IsValidRegion(req.Region) || req.InputObjectKey == "" || req.InputSizeBytes <= 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"code":    "VALIDATION_ERROR",
				"message": "Field tool, region valid, inputObjectKey, dan inputSizeBytes (> 0) wajib diisi.",
			})
		}

		ctx, cancel := context.WithTimeout(c.Context(), 5*time.Second)
		defer cancel()

		job, replayed, err := jobSvc.Create(ctx, jobs.CreateInput{
			IdempotencyKey: idemKey,
			UserID:         c.Locals("userID").(string),
			Plan:           entitlement.PlanTier(c.Locals("plan").(string)),
			Tool:           req.Tool,
			Region:         req.Region,
			InputObjectKey: req.InputObjectKey,
			InputSizeBytes: req.InputSizeBytes,
		})
		if err != nil {
			if errors.Is(err, jobs.ErrToolForbidden) {
				return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
					"code":    "TOOL_FORBIDDEN",
					"message": "Alat ini tidak tersedia pada paket aktif Anda.",
				})
			}
			if errors.Is(err, jobs.ErrFileTooLarge) {
				return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
					"code":    "FILE_TOO_LARGE",
					"message": "Ukuran file melebihi batas paket aktif Anda.",
				})
			}
			log.Printf("error Create job: %v", err)
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"code":    "DB_ERROR",
				"message": "Gagal membuat job.",
			})
		}

		if replayed {
			c.Set("X-Idempotent-Replay", "true")
		}
		return c.Status(fiber.StatusAccepted).JSON(job)
	})

	protected.Get("/jobs/:jobId", func(c *fiber.Ctx) error {
		if jobSvc == nil {
			return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{
				"code":    "DB_UNAVAILABLE",
				"message": "PostgreSQL diperlukan untuk membaca job.",
			})
		}
		ctx, cancel := context.WithTimeout(c.Context(), 3*time.Second)
		defer cancel()

		job, err := jobSvc.GetByID(ctx, c.Params("jobId"), c.Locals("userID").(string))
		if err != nil {
			if errors.Is(err, jobs.ErrNotFound) {
				return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
					"code":    "NOT_FOUND",
					"message": "Job tidak ditemukan.",
				})
			}
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"code":    "DB_ERROR",
				"message": "Gagal membaca status job.",
			})
		}
		return c.JSON(job)
	})

	go func() {
		sigCh := make(chan os.Signal, 1)
		signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
		<-sigCh
		log.Println("Menutup server Control Plane...")
		_ = app.Shutdown()
	}()

	log.Printf("Control Plane berjalan di :%s (db=%s)", cfg.Port, dbStatus)
	if err := app.Listen(":" + cfg.Port); err != nil {
		log.Fatal(err)
	}
}
