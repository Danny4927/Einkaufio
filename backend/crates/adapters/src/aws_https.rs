//! HTTPS client shared by the AWS SDK adapters (ADR 019, ADR 024).

use aws_smithy_http_client::tls;

/// The client type every AWS SDK crate accepts in `Config::builder().http_client(..)`.
pub use aws_smithy_runtime_api::client::http::SharedHttpClient;

/// HTTPS client for the SDKs: rustls 0.23 with the `ring` provider and the platform's root
/// certificates. The SDKs' own default client is disabled to keep aws-lc out of the
/// dependency graph (ADR 019), so every SDK client must be given this one.
pub fn https_client() -> SharedHttpClient {
    aws_smithy_http_client::Builder::new()
        .tls_provider(tls::Provider::Rustls(
            tls::rustls_provider::CryptoMode::Ring,
        ))
        .build_https()
}
