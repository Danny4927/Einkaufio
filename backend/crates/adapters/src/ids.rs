//! Random identifiers for lists, items, households and invitations (roadmap A4).
//!
//! Identifiers are random (version 4) UUIDs in lowercase hyphenated form, as the OpenAPI
//! contract declares (`format: uuid`): 122 random bits from the operating system CSPRNG.
//! They are unguessable, so knowing one id reveals nothing about others, but they are not
//! secrets: authorization never depends on them (ADR 015).
//!
//! The ID-generator ports are infallible. If the random source fails, the generator returns
//! an empty string, which every use case rejects as an invalid generated id (`IdentifierError::
//! Empty`) before anything is written. A random-source failure therefore fails closed instead
//! of producing a predictable or duplicate id.

use einkaufio_application::{
    HouseholdIdGenerator, InvitationIdGenerator, ItemIdGenerator, ListIdGenerator,
};
use ring::rand::{SecureRandom, SystemRandom};

/// Bytes of a UUID; 6 bits are fixed by the version and variant fields.
pub const ID_BYTES: usize = 16;

/// Generates random identifiers for every aggregate; one instance can back all four ports.
pub struct RandomIdGenerator {
    random: SystemRandom,
}

impl RandomIdGenerator {
    pub fn new() -> Self {
        Self {
            random: SystemRandom::new(),
        }
    }

    fn random_id(&self) -> String {
        let mut bytes = [0_u8; ID_BYTES];
        match self.random.fill(&mut bytes) {
            Ok(()) => uuid_v4(bytes),
            // Rejected by the use cases as an invalid generated id (fail closed).
            Err(_) => String::new(),
        }
    }
}

/// Formats random bytes as an RFC 9562 version 4 UUID (`xxxxxxxx-xxxx-4xxx-Nxxx-xxxxxxxxxxxx`).
fn uuid_v4(mut bytes: [u8; ID_BYTES]) -> String {
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let mut formatted = String::with_capacity(36);
    for (index, byte) in bytes.iter().enumerate() {
        if matches!(index, 4 | 6 | 8 | 10) {
            formatted.push('-');
        }
        formatted.push_str(&format!("{byte:02x}"));
    }
    formatted
}

impl Default for RandomIdGenerator {
    fn default() -> Self {
        Self::new()
    }
}

impl ListIdGenerator for RandomIdGenerator {
    fn generate(&self) -> String {
        self.random_id()
    }
}

impl ItemIdGenerator for RandomIdGenerator {
    fn generate(&self) -> String {
        self.random_id()
    }
}

impl HouseholdIdGenerator for RandomIdGenerator {
    fn generate(&self) -> String {
        self.random_id()
    }
}

impl InvitationIdGenerator for RandomIdGenerator {
    fn generate(&self) -> String {
        self.random_id()
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use einkaufio_domain::{HouseholdId, InvitationId, ItemId, ListId};

    use super::*;

    fn is_uuid_v4(id: &str) -> bool {
        let groups: Vec<&str> = id.split('-').collect();
        groups.iter().map(|group| group.len()).eq([8, 4, 4, 4, 12])
            && groups
                .iter()
                .all(|group| group.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f')))
            && groups[2].starts_with('4')
            && groups[3].starts_with(['8', '9', 'a', 'b'])
    }

    #[test]
    fn formats_rfc_9562_version_4_uuids() {
        assert_eq!(
            uuid_v4([0; ID_BYTES]),
            "00000000-0000-4000-8000-000000000000"
        );
        assert_eq!(
            uuid_v4([0xff; ID_BYTES]),
            "ffffffff-ffff-4fff-bfff-ffffffffffff"
        );
    }

    #[test]
    fn identifiers_are_random_uuids_as_the_contract_declares() {
        let generator = RandomIdGenerator::new();
        for _ in 0..100 {
            let id = ListIdGenerator::generate(&generator);
            assert!(is_uuid_v4(&id), "{id}");
        }
    }

    #[test]
    fn identifiers_are_accepted_by_every_domain_identifier() {
        let generator = RandomIdGenerator::new();
        assert!(ListId::try_new(ListIdGenerator::generate(&generator)).is_ok());
        assert!(ItemId::try_new(ItemIdGenerator::generate(&generator)).is_ok());
        assert!(HouseholdId::try_new(HouseholdIdGenerator::generate(&generator)).is_ok());
        assert!(InvitationId::try_new(InvitationIdGenerator::generate(&generator)).is_ok());
    }

    #[test]
    fn identifiers_do_not_repeat() {
        let generator = RandomIdGenerator::new();
        let ids: HashSet<String> = (0..10_000)
            .map(|_| ItemIdGenerator::generate(&generator))
            .collect();
        assert_eq!(ids.len(), 10_000);
    }

    #[test]
    fn an_empty_id_from_a_failed_random_source_is_rejected_by_the_domain() {
        // The fallback value of `random_id` must never be a valid identifier.
        assert!(ListId::try_new(String::new()).is_err());
    }
}
