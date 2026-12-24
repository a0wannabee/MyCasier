use std::env;
use std::path::PathBuf;

use crate::error::AppError;

#[derive(Clone, Debug)]
pub struct AppConfig {
    pub host: String,
    pub port: u16,
    pub internal_token: String,
    pub storage_base_path: PathBuf,
}

impl AppConfig {
    pub fn from_env() -> Result<Self, AppError> {
        let host = env::var("RUST_ENGINE_HOST").unwrap_or_else(|_| "127.0.0.1".to_string());
        let port = env::var("RUST_ENGINE_PORT")
            .unwrap_or_else(|_| "8081".to_string())
            .parse::<u16>()
            .map_err(|_| AppError::Config("RUST_ENGINE_PORT harus berupa angka port valid".into()))?;

        let internal_token = env::var("RUST_INTERNAL_TOKEN").unwrap_or_default();
        if internal_token.trim().len() < 16 {
            return Err(AppError::Config(
                "RUST_INTERNAL_TOKEN wajib diisi minimal 16 karakter".into(),
            ));
        }

        let storage_base_path = PathBuf::from(
            env::var("STORAGE_BASE_PATH").unwrap_or_else(|_| "../web/storage/app/private".into()),
        );

        Ok(Self {
            host,
            port,
            internal_token,
            storage_base_path,
        })
    }

    pub fn bind_address(&self) -> String {
        format!("{}:{}", self.host, self.port)
    }
}
