# =============================================================================
# Multi-stage Dockerfile for any v2 Rust Microservice
# =============================================================================
# SYNTAX: `ARG SERVICE` lets us build any of the 5 microservices from one clean
# Dockerfile without duplicating Dockerfiles per service.
# BUSINESS LOGIC: Produces slim (~25MB) Debian runtime images with zero dev
# toolchain bloat and strict isolation between services.
# =============================================================================

FROM rust:slim-bookworm AS builder
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends pkg-config ca-certificates && rm -rf /var/lib/apt/lists/*

COPY Cargo.toml ./
COPY crates ./crates
COPY services ./services

ARG SERVICE=bff-gateway
RUN cargo build --release --bin "${SERVICE}" && cp "/app/target/release/${SERVICE}" /app/service-bin

FROM debian:bookworm-slim AS runtime
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/service-bin /usr/local/bin/service-bin

ENV RUST_LOG=info
CMD ["/usr/local/bin/service-bin"]
