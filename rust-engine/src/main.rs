use std::net::SocketAddr;

use mycasier_rust_engine::build_router;
use mycasier_rust_engine::config::AppConfig;
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let _ = dotenvy::dotenv();

    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("info,mycasier_rust_engine=debug")),
        )
        .init();

    let config = AppConfig::from_env()?;
    let addr: SocketAddr = config.bind_address().parse()?;

    tracing::info!("mycasier-rust-engine listening on http://{}", addr);

    let app = build_router(config);
    let listener = TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;

    Ok(())
}
