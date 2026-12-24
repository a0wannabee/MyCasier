FROM rust:1.85-slim AS builder

WORKDIR /app
COPY Cargo.toml ./
RUN mkdir -p src && echo "fn main() {}" > src/main.rs
RUN cargo fetch

COPY src ./src
RUN cargo build --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /app/target/release/mycasier-rust-engine /usr/local/bin/mycasier-rust-engine

EXPOSE 8081
CMD ["mycasier-rust-engine"]
