//! Account deletion for the verified principal (roadmap D2, ADR 018).
//!
//! Policy:
//! - A household the principal owns **together with other active members** blocks the
//!   deletion (`OwnerMustTransferOwnership`) before anything is removed. The owner first
//!   transfers ownership or deletes the household; other members never lose shared data as a
//!   side effect of someone else's account deletion.
//! - A household in which the principal is the only member is deleted with its lists, items
//!   and invitations.
//! - Memberships in other households end (the principal leaves).
//! - Personal lists are deleted with their items.
//! - Invitations the principal created are removed in every household.
//! - The profile is removed after the application data, so an interrupted data deletion
//!   stays visible and can be retried.
//! - The sign-in identity (Cognito user) is deleted last, only after every data step
//!   succeeded (ADR 024): while it exists the principal can repeat the request, and a
//!   provider outage (`IdentityProviderUnavailable`) leaves only steps that are already done.
//!   An identity that no longer exists counts as deleted.
//!
//! Every step is one atomic port operation guarded by the current expected version; steps
//! are idempotent (`NotFound` for an already removed record counts as done), so a deletion
//! interrupted by an outage or a concurrent change is completed by repeating the request.
//! Items the principal added to household lists stay with the household (shared content).

use einkaufio_domain::{
    Household, HouseholdOperation, HouseholdRole, ListOperation, ShoppingList, UserId,
};

use crate::household_ports::{
    HouseholdAccessRequest, HouseholdRepository, HouseholdRepositoryError, HouseholdSummary,
    InvitationRepository,
};
use crate::identity::{IdentityAccountDeleter, IdentityProviderError};
use crate::ports::{
    ListAccessRequest, ProfileRepository, RepositoryError, ShoppingItemRepository,
    ShoppingListRepository,
};

/// Errors of the account deletion and data export use cases.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AccountDataError {
    InvalidPrincipal,
    /// The principal owns a household that has other active members. Nothing was deleted.
    OwnerMustTransferOwnership,
    /// A record changed concurrently; repeating the request completes the deletion.
    Conflict,
    PersistenceUnavailable,
    /// Every data step succeeded but the identity provider could not delete the sign-in
    /// identity; repeating the request completes the deletion.
    IdentityProviderUnavailable,
    RepositoryInvariantViolation,
}

pub(crate) fn account_principal(value: String) -> Result<UserId, AccountDataError> {
    UserId::try_new(value).map_err(|_| AccountDataError::InvalidPrincipal)
}

pub(crate) fn map_list_error(error: RepositoryError) -> AccountDataError {
    match error {
        RepositoryError::Unavailable => AccountDataError::PersistenceUnavailable,
        RepositoryError::Conflict | RepositoryError::VersionExhausted => AccountDataError::Conflict,
        RepositoryError::NotFound
        | RepositoryError::Forbidden
        | RepositoryError::AlreadyExists
        | RepositoryError::ItemLimitReached
        | RepositoryError::InvalidCursor => AccountDataError::RepositoryInvariantViolation,
    }
}

pub(crate) fn map_household_error(error: HouseholdRepositoryError) -> AccountDataError {
    match error {
        HouseholdRepositoryError::Unavailable => AccountDataError::PersistenceUnavailable,
        // The principal's role or the household changed between reading and writing.
        HouseholdRepositoryError::Conflict
        | HouseholdRepositoryError::VersionExhausted
        | HouseholdRepositoryError::Forbidden
        | HouseholdRepositoryError::OwnerMustTransferOwnership => AccountDataError::Conflict,
        HouseholdRepositoryError::AlreadyExists
        | HouseholdRepositoryError::NotFound
        | HouseholdRepositoryError::InvalidRequest
        | HouseholdRepositoryError::HouseholdLimitReached
        | HouseholdRepositoryError::MemberLimitReached
        | HouseholdRepositoryError::ListLimitReached
        | HouseholdRepositoryError::InvitationLimitReached
        | HouseholdRepositoryError::InvitationUnavailable
        | HouseholdRepositoryError::AlreadyMember => AccountDataError::RepositoryInvariantViolation,
    }
}

/// Treats an already removed record as a completed step.
fn ignore_not_found<E: PartialEq>(result: Result<(), E>, not_found: E) -> Result<(), E> {
    match result {
        Err(error) if error == not_found => Ok(()),
        other => other,
    }
}

/// What a completed account deletion removed.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct AccountDeletion {
    pub deleted_households: usize,
    pub left_households: usize,
    pub deleted_lists: usize,
}

/// Ports the account use cases need; satisfied by one persistence adapter.
pub trait AccountRepositories:
    ShoppingListRepository
    + ShoppingItemRepository
    + ProfileRepository
    + HouseholdRepository
    + InvitationRepository
{
}

impl<T> AccountRepositories for T where
    T: ShoppingListRepository
        + ShoppingItemRepository
        + ProfileRepository
        + HouseholdRepository
        + InvitationRepository
{
}

pub struct DeleteAccount<'a, R> {
    repository: &'a R,
    identity: &'a dyn IdentityAccountDeleter,
}

impl<'a, R: AccountRepositories> DeleteAccount<'a, R> {
    pub fn new(repository: &'a R, identity: &'a dyn IdentityAccountDeleter) -> Self {
        Self {
            repository,
            identity,
        }
    }

    pub async fn execute(&self, principal_id: String) -> Result<AccountDeletion, AccountDataError> {
        let principal = account_principal(principal_id)?;
        let households = self
            .repository
            .list_households(&principal)
            .await
            .map_err(map_household_error)?;
        let owned = self
            .owned_sole_member_households(&principal, &households)
            .await?;

        let mut deletion = AccountDeletion::default();
        let administer =
            HouseholdAccessRequest::for_operation(principal.clone(), HouseholdOperation::Delete);
        for household in &owned {
            ignore_not_found(
                self.repository
                    .delete_household(&administer, household.id(), household.version())
                    .await,
                HouseholdRepositoryError::NotFound,
            )
            .map_err(map_household_error)?;
            deletion.deleted_households += 1;
        }
        for summary in households
            .iter()
            .filter(|summary| summary.role == HouseholdRole::Member)
        {
            ignore_not_found(
                self.repository
                    .leave_household(&principal, summary.household.id())
                    .await
                    .map(|_| ()),
                HouseholdRepositoryError::NotFound,
            )
            .map_err(map_household_error)?;
            deletion.left_households += 1;
        }
        deletion.deleted_lists = self.delete_personal_lists(&principal).await?;
        self.repository
            .delete_invitations_created_by(&principal)
            .await
            .map_err(map_household_error)?;
        ignore_not_found(
            self.repository.delete_profile(&principal).await,
            RepositoryError::NotFound,
        )
        .map_err(map_list_error)?;
        ignore_not_found(
            self.identity.delete_identity(&principal).await,
            IdentityProviderError::NotFound,
        )
        .map_err(|_| AccountDataError::IdentityProviderUnavailable)?;
        Ok(deletion)
    }

    /// Checks every owned household before anything is deleted: any owned household with
    /// other active members blocks the deletion.
    async fn owned_sole_member_households(
        &self,
        principal: &UserId,
        households: &[HouseholdSummary],
    ) -> Result<Vec<Household>, AccountDataError> {
        let view =
            HouseholdAccessRequest::for_operation(principal.clone(), HouseholdOperation::View);
        let mut owned = Vec::new();
        for summary in households
            .iter()
            .filter(|summary| summary.role == HouseholdRole::Owner)
        {
            let details = self
                .repository
                .get_household(&view, summary.household.id())
                .await
                .map_err(map_household_error)?;
            if details.household.owner_id() != principal {
                return Err(AccountDataError::Conflict);
            }
            if details
                .members
                .iter()
                .any(|member| &member.user_id != principal)
            {
                return Err(AccountDataError::OwnerMustTransferOwnership);
            }
            owned.push(details.household);
        }
        Ok(owned)
    }

    async fn delete_personal_lists(&self, principal: &UserId) -> Result<usize, AccountDataError> {
        let lists: Vec<ShoppingList> = self
            .repository
            .list_accessible(principal)
            .await
            .map_err(map_list_error)?
            .into_iter()
            .filter(|list| list.personal_owner() == Some(principal))
            .collect();
        let access = ListAccessRequest::for_operation(principal.clone(), ListOperation::Delete);
        for list in &lists {
            ignore_not_found(
                self.repository
                    .delete_list(&access, list.id(), list.aggregate_version())
                    .await,
                RepositoryError::NotFound,
            )
            .map_err(map_list_error)?;
        }
        Ok(lists.len())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use einkaufio_domain::UserProfile;

    use super::*;
    use crate::identity::IdentityDeletion;
    use crate::test_support::BlockOn;

    /// Repository and identity provider in one fake. Without `empty_account` every port
    /// keeps its fail-closed default; with it the principal has no data and every data step
    /// succeeds. Calls of the last two steps are recorded in order.
    struct Fake {
        empty_account: bool,
        identity: Mutex<Result<(), IdentityProviderError>>,
        calls: Mutex<Vec<&'static str>>,
    }

    impl Fake {
        fn new(empty_account: bool, identity: Result<(), IdentityProviderError>) -> Self {
            Self {
                empty_account,
                identity: Mutex::new(identity),
                calls: Mutex::new(Vec::new()),
            }
        }

        fn record(&self, call: &'static str) {
            self.calls.lock().unwrap().push(call);
        }

        fn calls(&self) -> Vec<&'static str> {
            self.calls.lock().unwrap().clone()
        }

        fn data_step<E>(&self, unavailable: E) -> Result<(), E> {
            if self.empty_account {
                Ok(())
            } else {
                Err(unavailable)
            }
        }
    }

    impl ShoppingListRepository for Fake {
        async fn create_personal(&self, _: ShoppingList) -> Result<(), RepositoryError> {
            Err(RepositoryError::Unavailable)
        }
        async fn list_accessible(&self, _: &UserId) -> Result<Vec<ShoppingList>, RepositoryError> {
            self.data_step(RepositoryError::Unavailable)
                .map(|()| Vec::new())
        }
    }

    impl ShoppingItemRepository for Fake {
        async fn add_item(
            &self,
            _: &ListAccessRequest,
            _: &einkaufio_domain::ListId,
            _: einkaufio_domain::AggregateVersion,
            _: einkaufio_domain::ShoppingItem,
        ) -> Result<einkaufio_domain::AggregateVersion, RepositoryError> {
            Err(RepositoryError::Unavailable)
        }
        async fn set_item_checked(
            &self,
            _: &ListAccessRequest,
            _: &einkaufio_domain::ListId,
            _: &einkaufio_domain::ItemId,
            _: u64,
            _: bool,
        ) -> Result<
            (
                einkaufio_domain::ShoppingItem,
                einkaufio_domain::AggregateVersion,
            ),
            RepositoryError,
        > {
            Err(RepositoryError::Unavailable)
        }
        async fn delete_item(
            &self,
            _: &ListAccessRequest,
            _: &einkaufio_domain::ListId,
            _: &einkaufio_domain::ItemId,
            _: u64,
        ) -> Result<einkaufio_domain::AggregateVersion, RepositoryError> {
            Err(RepositoryError::Unavailable)
        }
    }

    impl ProfileRepository for Fake {
        async fn create_profile(&self, _: UserProfile) -> Result<(), RepositoryError> {
            Err(RepositoryError::Unavailable)
        }
        async fn get_profile(&self, _: &UserId) -> Result<UserProfile, RepositoryError> {
            Err(RepositoryError::Unavailable)
        }
        async fn update_profile(
            &self,
            _: &UserId,
            _: einkaufio_domain::AggregateVersion,
            _: einkaufio_domain::DisplayName,
        ) -> Result<UserProfile, RepositoryError> {
            Err(RepositoryError::Unavailable)
        }
        async fn delete_profile(&self, _: &UserId) -> Result<(), RepositoryError> {
            self.data_step(RepositoryError::Unavailable)?;
            self.record("delete_profile");
            // A repeated deletion finds no profile any more.
            Err(RepositoryError::NotFound)
        }
    }

    impl HouseholdRepository for Fake {
        async fn list_households(
            &self,
            _: &UserId,
        ) -> Result<Vec<HouseholdSummary>, HouseholdRepositoryError> {
            self.data_step(HouseholdRepositoryError::Unavailable)
                .map(|()| Vec::new())
        }
    }

    impl InvitationRepository for Fake {
        async fn delete_invitations_created_by(
            &self,
            _: &UserId,
        ) -> Result<(), HouseholdRepositoryError> {
            self.data_step(HouseholdRepositoryError::Unavailable)
        }
    }

    impl IdentityAccountDeleter for Fake {
        fn delete_identity<'a>(&'a self, _: &'a UserId) -> IdentityDeletion<'a> {
            Box::pin(async move {
                self.record("delete_identity");
                *self.identity.lock().unwrap()
            })
        }
    }

    /// An identity provider without an implementation (fail-closed default).
    struct NoIdentityProvider;

    impl IdentityAccountDeleter for NoIdentityProvider {}

    fn delete(
        fake: &Fake,
        identity: &dyn IdentityAccountDeleter,
        principal: &str,
    ) -> Result<AccountDeletion, AccountDataError> {
        DeleteAccount::new(fake, identity)
            .execute(principal.to_owned())
            .block_on()
    }

    #[test]
    fn deletion_fails_closed_on_default_ports() {
        let fake = Fake::new(false, Ok(()));
        assert_eq!(
            delete(&fake, &NoIdentityProvider, "user"),
            Err(AccountDataError::PersistenceUnavailable)
        );
    }

    #[test]
    fn deletion_rejects_an_invalid_principal_before_any_port_call() {
        let fake = Fake::new(true, Ok(()));
        assert_eq!(
            delete(&fake, &fake, " "),
            Err(AccountDataError::InvalidPrincipal)
        );
        assert!(fake.calls().is_empty());
    }

    #[test]
    fn the_identity_is_deleted_last_after_every_data_step() {
        let fake = Fake::new(true, Ok(()));
        assert_eq!(delete(&fake, &fake, "user"), Ok(AccountDeletion::default()));
        assert_eq!(fake.calls(), ["delete_profile", "delete_identity"]);
    }

    #[test]
    fn the_identity_is_kept_when_a_data_step_fails() {
        let fake = Fake::new(false, Ok(()));
        assert_eq!(
            delete(&fake, &fake, "user"),
            Err(AccountDataError::PersistenceUnavailable)
        );
        assert!(fake.calls().is_empty(), "{:?}", fake.calls());
    }

    #[test]
    fn an_already_deleted_identity_counts_as_deleted() {
        let fake = Fake::new(true, Err(IdentityProviderError::NotFound));
        assert_eq!(delete(&fake, &fake, "user"), Ok(AccountDeletion::default()));
    }

    #[test]
    fn an_identity_provider_outage_is_retryable_and_a_repeat_completes() {
        let fake = Fake::new(true, Err(IdentityProviderError::Unavailable));
        assert_eq!(
            delete(&fake, &fake, "user"),
            Err(AccountDataError::IdentityProviderUnavailable)
        );
        *fake.identity.lock().unwrap() = Ok(());
        assert_eq!(delete(&fake, &fake, "user"), Ok(AccountDeletion::default()));
        assert_eq!(
            fake.calls(),
            [
                "delete_profile",
                "delete_identity",
                "delete_profile",
                "delete_identity"
            ]
        );
    }

    #[test]
    fn a_missing_identity_adapter_fails_closed_after_the_data_steps() {
        let fake = Fake::new(true, Ok(()));
        assert_eq!(
            delete(&fake, &NoIdentityProvider, "user"),
            Err(AccountDataError::IdentityProviderUnavailable)
        );
    }

    #[test]
    fn repository_errors_map_to_retryable_or_invariant_errors() {
        assert_eq!(
            map_household_error(HouseholdRepositoryError::OwnerMustTransferOwnership),
            AccountDataError::Conflict
        );
        assert_eq!(
            map_household_error(HouseholdRepositoryError::AlreadyMember),
            AccountDataError::RepositoryInvariantViolation
        );
        assert_eq!(
            map_list_error(RepositoryError::VersionExhausted),
            AccountDataError::Conflict
        );
        assert_eq!(
            map_list_error(RepositoryError::Forbidden),
            AccountDataError::RepositoryInvariantViolation
        );
        assert_eq!(ignore_not_found(Err(1), 1), Ok(()));
        assert_eq!(ignore_not_found(Err(2), 1), Err(2));
    }
}
