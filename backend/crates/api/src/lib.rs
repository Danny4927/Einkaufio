//! Inbound HTTP/Lambda adapter and composition root.
//!
//! Axum handlers, Lambda entry points, transport DTO mapping and dependency
//! wiring belong here. Business rules stay in domain/application.

pub mod auth;
pub mod composition;
pub mod config;
pub mod cors;
pub mod http;
