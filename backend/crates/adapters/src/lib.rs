//! Outbound adapters implementing application-owned ports.
//!
//! Test-only adapters and reusable contracts are available under `cfg(test)` or the
//! explicit `test-support` feature; they are not part of the production library API.

#[cfg(any(feature = "dynamodb", feature = "cognito"))]
pub mod aws_https;
#[cfg(feature = "cognito")]
pub mod cognito;
#[cfg(feature = "dynamodb")]
pub mod dynamodb;
pub mod ids;
#[cfg(any(test, feature = "test-support"))]
pub mod in_memory;
#[cfg(any(test, feature = "test-support"))]
pub mod in_memory_identity;
pub mod invitation_tokens;
#[cfg(any(test, feature = "test-support"))]
pub mod repository_contracts;
pub mod token_bucket;
