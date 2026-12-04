//! Personal data export for the verified principal (roadmap D2, ADR 018).
//!
//! The export contains the profile (if any), the principal's household memberships and every
//! list the principal can currently access (personal and household lists) with its items.
//! Lists and items are read through the same access-scoped ports as every other request, so
//! the export never contains data the principal could not read anyway. The export is not one
//! consistent snapshot: it is assembled from several reads, and a list whose access ends
//! between the reads is left out.

use einkaufio_domain::{ListOperation, ShoppingItem, ShoppingList, UserId, UserProfile};

use crate::delete_account::{
    AccountDataError, AccountRepositories, account_principal, map_household_error, map_list_error,
};
use crate::household_ports::HouseholdSummary;
use crate::ports::{ListAccessRequest, RepositoryError};

/// One accessible list with its items in position order.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ExportedList {
    pub list: ShoppingList,
    pub items: Vec<ShoppingItem>,
}

/// Everything the service stores about or for the principal.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AccountDataExport {
    pub principal: UserId,
    pub profile: Option<UserProfile>,
    /// Memberships, ordered by household id.
    pub households: Vec<HouseholdSummary>,
    /// Accessible lists, ordered by list id.
    pub lists: Vec<ExportedList>,
}

pub struct ExportAccountData<'a, R> {
    repository: &'a R,
}

impl<'a, R: AccountRepositories> ExportAccountData<'a, R> {
    pub fn new(repository: &'a R) -> Self {
        Self { repository }
    }

    pub async fn execute(
        &self,
        principal_id: String,
    ) -> Result<AccountDataExport, AccountDataError> {
        let principal = account_principal(principal_id)?;
        let profile = match self.repository.get_profile(&principal).await {
            Ok(profile) if profile.user_id() == &principal => Some(profile),
            Ok(_) => return Err(AccountDataError::RepositoryInvariantViolation),
            Err(RepositoryError::NotFound) => None,
            Err(error) => return Err(map_list_error(error)),
        };
        let mut households = self
            .repository
            .list_households(&principal)
            .await
            .map_err(map_household_error)?;
        households.sort_by(|left, right| {
            left.household
                .id()
                .as_str()
                .cmp(right.household.id().as_str())
        });
        let mut accessible = self
            .repository
            .list_accessible(&principal)
            .await
            .map_err(map_list_error)?;
        accessible.sort_by(|left, right| left.id().as_str().cmp(right.id().as_str()));

        let reader = ListAccessRequest::for_operation(principal.clone(), ListOperation::ReadItems);
        let mut lists = Vec::with_capacity(accessible.len());
        for list in accessible {
            match self.repository.list_items(&reader, list.id()).await {
                Ok(items) => lists.push(ExportedList { list, items }),
                // Access ended after the listing: the list is no longer the principal's data.
                Err(RepositoryError::NotFound) => {}
                Err(error) => return Err(map_list_error(error)),
            }
        }
        Ok(AccountDataExport {
            principal,
            profile,
            households,
            lists,
        })
    }
}

#[cfg(test)]
mod tests {
    use einkaufio_domain::{AggregateVersion, DisplayName, ItemId, ListId};

    use super::*;
    use crate::household_ports::{
        HouseholdRepository, HouseholdRepositoryError, InvitationRepository,
    };
    use crate::ports::{ProfileRepository, ShoppingItemRepository, ShoppingListRepository};
    use crate::test_support::BlockOn;

    /// An account without households or lists whose stored profile belongs to `owner`.
    struct Fake {
        owner: &'static str,
    }

    impl ShoppingListRepository for Fake {
        async fn create_personal(&self, _: ShoppingList) -> Result<(), RepositoryError> {
            Err(RepositoryError::Unavailable)
        }
        async fn list_accessible(&self, _: &UserId) -> Result<Vec<ShoppingList>, RepositoryError> {
            Ok(Vec::new())
        }
    }

    impl ShoppingItemRepository for Fake {
        async fn add_item(
            &self,
            _: &ListAccessRequest,
            _: &ListId,
            _: AggregateVersion,
            _: ShoppingItem,
        ) -> Result<AggregateVersion, RepositoryError> {
            Err(RepositoryError::Unavailable)
        }
        async fn set_item_checked(
            &self,
            _: &ListAccessRequest,
            _: &ListId,
            _: &ItemId,
            _: u64,
            _: bool,
        ) -> Result<(ShoppingItem, AggregateVersion), RepositoryError> {
            Err(RepositoryError::Unavailable)
        }
        async fn delete_item(
            &self,
            _: &ListAccessRequest,
            _: &ListId,
            _: &ItemId,
            _: u64,
        ) -> Result<AggregateVersion, RepositoryError> {
            Err(RepositoryError::Unavailable)
        }
    }

    impl ProfileRepository for Fake {
        async fn create_profile(&self, _: UserProfile) -> Result<(), RepositoryError> {
            Err(RepositoryError::Unavailable)
        }
        async fn get_profile(&self, _: &UserId) -> Result<UserProfile, RepositoryError> {
            Ok(UserProfile::new(
                UserId::try_new(self.owner).unwrap(),
                DisplayName::try_new("Name").unwrap(),
            ))
        }
        async fn update_profile(
            &self,
            _: &UserId,
            _: AggregateVersion,
            _: DisplayName,
        ) -> Result<UserProfile, RepositoryError> {
            Err(RepositoryError::Unavailable)
        }
    }

    impl HouseholdRepository for Fake {
        async fn list_households(
            &self,
            _: &UserId,
        ) -> Result<Vec<HouseholdSummary>, HouseholdRepositoryError> {
            Ok(Vec::new())
        }
    }

    impl InvitationRepository for Fake {}

    fn export(owner: &'static str) -> Result<AccountDataExport, AccountDataError> {
        ExportAccountData::new(&Fake { owner })
            .execute("user".to_owned())
            .block_on()
    }

    #[test]
    fn the_export_contains_the_principals_own_profile() {
        let export = export("user").unwrap();
        assert_eq!(
            export
                .profile
                .map(|profile| profile.user_id().as_str().to_owned()),
            Some("user".to_owned())
        );
    }

    #[test]
    fn a_profile_of_another_user_is_never_exported() {
        assert_eq!(
            export("someone"),
            Err(AccountDataError::RepositoryInvariantViolation)
        );
    }
}
