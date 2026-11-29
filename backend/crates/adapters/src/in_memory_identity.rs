//! In-memory identity provider for tests (ADR 024).
//!
//! Every principal has a sign-in identity until it is deleted; a deleted identity stays
//! deleted, so a repeated deletion answers `NotFound` like Cognito's `UserNotFoundException`.
//! An outage can be switched on to exercise the retry path. All state sits behind one
//! `Mutex`; a poisoned lock fails closed with `Unavailable`.

use std::collections::HashSet;
use std::sync::Mutex;

use einkaufio_application::{IdentityAccountDeleter, IdentityDeletion, IdentityProviderError};
use einkaufio_domain::UserId;

#[derive(Default)]
struct State {
    deleted: HashSet<UserId>,
    unavailable: bool,
}

#[derive(Default)]
pub struct InMemoryIdentityProvider {
    state: Mutex<State>,
}

impl InMemoryIdentityProvider {
    pub fn new() -> Self {
        Self::default()
    }

    /// While set, every deletion fails with `Unavailable` and changes nothing.
    pub fn set_unavailable(&self, unavailable: bool) {
        if let Ok(mut state) = self.state.lock() {
            state.unavailable = unavailable;
        }
    }

    /// Whether the identity of `principal` has been deleted.
    pub fn is_deleted(&self, principal: &str) -> bool {
        let Ok(principal) = UserId::try_new(principal) else {
            return false;
        };
        self.state
            .lock()
            .map(|state| state.deleted.contains(&principal))
            .unwrap_or(false)
    }

    fn delete(&self, principal: &UserId) -> Result<(), IdentityProviderError> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| IdentityProviderError::Unavailable)?;
        if state.unavailable {
            return Err(IdentityProviderError::Unavailable);
        }
        if state.deleted.insert(principal.clone()) {
            Ok(())
        } else {
            Err(IdentityProviderError::NotFound)
        }
    }
}

impl IdentityAccountDeleter for InMemoryIdentityProvider {
    fn delete_identity<'a>(&'a self, principal: &'a UserId) -> IdentityDeletion<'a> {
        let result = self.delete(principal);
        Box::pin(async move { result })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn user(value: &str) -> UserId {
        UserId::try_new(value).unwrap()
    }

    #[tokio::test]
    async fn deletes_once_then_reports_not_found() {
        let provider = InMemoryIdentityProvider::new();
        assert!(!provider.is_deleted("anna"));
        assert_eq!(provider.delete_identity(&user("anna")).await, Ok(()));
        assert!(provider.is_deleted("anna"));
        assert!(!provider.is_deleted("ben"));
        assert_eq!(
            provider.delete_identity(&user("anna")).await,
            Err(IdentityProviderError::NotFound)
        );
    }

    #[tokio::test]
    async fn an_outage_changes_nothing() {
        let provider = InMemoryIdentityProvider::new();
        provider.set_unavailable(true);
        assert_eq!(
            provider.delete_identity(&user("anna")).await,
            Err(IdentityProviderError::Unavailable)
        );
        assert!(!provider.is_deleted("anna"));
        provider.set_unavailable(false);
        assert_eq!(provider.delete_identity(&user("anna")).await, Ok(()));
    }
}
