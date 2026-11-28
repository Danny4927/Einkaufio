//! Identity-provider port: removing the principal's sign-in identity (roadmap D2, ADR 024).
//!
//! The identity provider (Cognito in production) is not persistence, so it is a port of its
//! own. It is object safe (hand-written boxed future, ADR 024 amends ADR 014 for this port):
//! it is called once per account deletion, so the allocation is irrelevant, and the HTTP
//! state can hold it as `Arc<dyn IdentityAccountDeleter>` without becoming generic over a
//! second adapter type.

use std::future::Future;
use std::pin::Pin;

use einkaufio_domain::UserId;

/// Failure of the identity provider.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum IdentityProviderError {
    /// No identity exists for the principal (for example already deleted).
    NotFound,
    /// The provider could not be reached or refused the call (outage, throttling, missing
    /// permission or misconfiguration). The caller must fail and may retry.
    Unavailable,
}

/// Future returned by [`IdentityAccountDeleter::delete_identity`].
pub type IdentityDeletion<'a> =
    Pin<Box<dyn Future<Output = Result<(), IdentityProviderError>> + Send + 'a>>;

/// Deletes the sign-in identity of a verified principal.
pub trait IdentityAccountDeleter: Send + Sync {
    /// Deletes the identity whose subject is `principal` (the verified Cognito `sub`).
    ///
    /// `NotFound` when no such identity exists. Implementations must address the identity
    /// only through the verified subject, never through client input, and must not log it.
    /// The fail-closed default refuses until an adapter implements the operation.
    fn delete_identity<'a>(&'a self, _principal: &'a UserId) -> IdentityDeletion<'a> {
        Box::pin(async { Err(IdentityProviderError::Unavailable) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::BlockOn;

    struct Unimplemented;

    impl IdentityAccountDeleter for Unimplemented {}

    #[test]
    fn the_default_fails_closed() {
        let principal = UserId::try_new("user").unwrap();
        assert_eq!(
            Unimplemented.delete_identity(&principal).block_on(),
            Err(IdentityProviderError::Unavailable)
        );
    }
}
