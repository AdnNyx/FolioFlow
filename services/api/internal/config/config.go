package config

import "os"

type Config struct {
	Port        string
	DatabaseURL string
	JWTSecret   string
	JWTIsDev    bool
}

func Load() Config {
	port := os.Getenv("API_PORT")
	if port == "" {
		port = "8080"
	}

	secret := os.Getenv("JWT_SECRET")
	isDev := false
	if secret == "" {
		secret = "dev-only-secret-change-in-production"
		isDev = true
	}

	return Config{
		Port:        port,
		DatabaseURL: os.Getenv("DATABASE_URL"),
		JWTSecret:   secret,
		JWTIsDev:    isDev,
	}
}
